import { createServer as createHttpServer, type Server as HttpServer } from 'node:http';
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';

/**
 * A stand-in IMAP server for tests (ADR 0111): folders with UIDs and flags kept in memory, enough of IMAP4rev1 for
 * ImapFlow (LOGIN, AUTHENTICATE PLAIN / XOAUTH2, LIST, SELECT/EXAMINE, SEARCH, FETCH with partial bodies, STORE,
 * MOVE, EXPUNGE, APPEND, CREATE). Plain IMAP without TLS: never use it outside tests.
 */
export interface FixtureMessage {
  uid: number;
  flags: Set<string>;
  internalDate: Date;
  raw: Buffer;
}

export interface FixtureFolder {
  path: string;
  specialUse: string | null;
  uidValidity: number;
  uidNext: number;
  messages: FixtureMessage[];
}

export interface ImapFixture {
  host: string;
  port: number;
  user: string;
  password: string;
  /** XOAUTH2 tokens accepted (any of them), and any token starting with `tokenPrefix` when it is set. */
  tokens: Set<string>;
  tokenPrefix: string | null;
  folders: Map<string, FixtureFolder>;
  /** Adds a message to a folder (INBOX by default) and returns its UID. */
  deliver(raw: string | Buffer, opts?: { folder?: string; flags?: string[]; date?: Date }): number;
  /** Commands received, for assertions ("UID MOVE", "APPEND"...). */
  log: string[];
  close(): Promise<void>;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const imapDate = (d: Date) =>
  `${String(d.getUTCDate()).padStart(2, '0')}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}:${String(d.getUTCSeconds()).padStart(2, '0')} +0000`;

type Token = string | Token[] | { literal: Buffer };

/** Splits IMAP arguments: atoms, "quoted strings", (lists), literals and BODY[...]<...> sections. */
function tokenize(input: string, literals: Buffer[]): Token[] {
  const out: Token[] = [];
  const stack: Token[][] = [out];
  let i = 0;
  while (i < input.length) {
    const c = input[i]!;
    if (c === ' ') {
      i++;
    } else if (c === '(') {
      const list: Token[] = [];
      stack.at(-1)!.push(list);
      stack.push(list);
      i++;
    } else if (c === ')') {
      stack.pop();
      i++;
    } else if (c === '"') {
      let s = '';
      i++;
      while (i < input.length && input[i] !== '"') {
        if (input[i] === '\\') i++;
        s += input[i];
        i++;
      }
      i++;
      stack.at(-1)!.push(s);
    } else if (c === '\u0000') {
      stack.at(-1)!.push({ literal: literals.shift()! });
      i++;
    } else {
      let s = '';
      let depth = 0;
      while (i < input.length) {
        const ch = input[i]!;
        if (ch === '[') depth++;
        if (ch === ']') depth--;
        if (depth === 0 && (ch === ' ' || ch === ')' || ch === '(')) break;
        s += ch;
        i++;
      }
      stack.at(-1)!.push(s);
    }
  }
  return out;
}

function parseSet(set: string, max: number): (n: number) => boolean {
  const parts = set.split(',').map((p) => {
    const [a, b] = p.split(':');
    const lo = a === '*' ? max : Number(a);
    const hi = b === undefined ? lo : b === '*' ? max : Number(b);
    return [Math.min(lo, hi), Math.max(lo, hi)] as const;
  });
  return (n) => parts.some(([lo, hi]) => n >= lo && n <= hi);
}

const quote = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

function session(socket: Socket, fx: ImapFixture): void {
  let buffer = Buffer.alloc(0);
  let pendingLine = '';
  const literals: Buffer[] = [];
  let need = 0;
  let authed = false;
  let selected: FixtureFolder | null = null;
  let readOnly = false;
  let saslTag: string | null = null;
  let saslMech = '';
  const write = (s: string | Buffer) => socket.write(s);
  write('* OK [CAPABILITY IMAP4rev1 AUTH=PLAIN AUTH=XOAUTH2 SASL-IR UIDPLUS MOVE SPECIAL-USE] imap-fixture ready\r\n');

  const caps = '* CAPABILITY IMAP4rev1 AUTH=PLAIN AUTH=XOAUTH2 SASL-IR UIDPLUS MOVE SPECIAL-USE\r\n';

  const checkSasl = (mech: string, b64: string): boolean => {
    const text = Buffer.from(b64, 'base64').toString('utf8');
    if (mech === 'PLAIN') {
      const [, user, pass] = text.split('\u0000');
      return user === fx.user && pass === fx.password;
    }
    // eslint-disable-next-line no-control-regex -- XOAUTH2 separates fields with \x01
    const m = /^user=([^\u0001]*)\u0001auth=Bearer ([^\u0001]*)\u0001\u0001$/.exec(text);
    return !!m && m[1] === fx.user && (fx.tokens.has(m[2]!) || (!!fx.tokenPrefix && m[2]!.startsWith(fx.tokenPrefix)));
  };

  const seqOf = (f: FixtureFolder, m: FixtureMessage) => f.messages.indexOf(m) + 1;

  const expunge = (f: FixtureFolder, gone: FixtureMessage[]) => {
    // Highest sequence numbers first, so earlier ones stay valid while reporting.
    const seqs = gone.map((m) => seqOf(f, m)).sort((a, b) => b - a);
    for (const s of seqs) {
      f.messages.splice(s - 1, 1);
      write(`* ${s} EXPUNGE\r\n`);
    }
  };

  const pick = (f: FixtureFolder, set: string, uid: boolean): FixtureMessage[] => {
    const max = uid ? (f.messages.at(-1)?.uid ?? 0) : f.messages.length;
    const has = parseSet(set, max);
    const out = f.messages.filter((m, i) => has(uid ? m.uid : i + 1));
    // "n:*" always includes the last message, as in RFC 3501.
    if (!out.length && /\*/.test(set) && f.messages.length) out.push(f.messages.at(-1)!);
    return out;
  };

  const search = (f: FixtureFolder, args: Token[], uid: boolean): number[] => {
    let list = [...f.messages];
    for (let i = 0; i < args.length; i++) {
      const a = String(args[i]).toUpperCase();
      if (a === 'ALL') continue;
      if (a === 'UNSEEN') list = list.filter((m) => !m.flags.has('\\Seen'));
      else if (a === 'SEEN') list = list.filter((m) => m.flags.has('\\Seen'));
      else if (a === 'FLAGGED') list = list.filter((m) => m.flags.has('\\Flagged'));
      else if (a === 'UID') {
        const allowed = new Set(pick(f, String(args[++i]), true));
        list = list.filter((m) => allowed.has(m));
      } else if (/^[\d*:,]+$/.test(a)) {
        const allowed = new Set(pick(f, a, false));
        list = list.filter((m) => allowed.has(m));
      }
    }
    return list.map((m) => (uid ? m.uid : seqOf(f, m)));
  };

  const fetch = (tag: string, f: FixtureFolder, set: string, items: Token, uid: boolean) => {
    const wanted = (Array.isArray(items) ? items : [items]).map((x) => String(x).toUpperCase());
    for (const m of pick(f, set, uid)) {
      const parts: string[] = [];
      const bodies: Buffer[] = [];
      if (uid || wanted.includes('UID')) parts.push(`UID ${m.uid}`);
      if (wanted.includes('FLAGS')) parts.push(`FLAGS (${[...m.flags].join(' ')})`);
      if (wanted.includes('INTERNALDATE')) parts.push(`INTERNALDATE ${quote(imapDate(m.internalDate))}`);
      if (wanted.includes('RFC822.SIZE')) parts.push(`RFC822.SIZE ${m.raw.length}`);
      const body = wanted.find((w) => /^BODY(\.PEEK)?\[\]/.test(w));
      if (body) {
        const partial = /<(\d+)\.(\d+)>$/.exec(body);
        const start = partial ? Number(partial[1]) : 0;
        const chunk = partial ? m.raw.subarray(start, start + Number(partial[2])) : m.raw;
        parts.push(`BODY[]${partial ? `<${start}>` : ''} {${chunk.length}}\r\n\u0000`);
        bodies.push(chunk);
        if (!/PEEK/.test(body) && !readOnly) m.flags.add('\\Seen');
      }
      const line = `* ${seqOf(f, m)} FETCH (${parts.join(' ')})\r\n`;
      const [head, tail] = line.split('\u0000');
      write(head!);
      if (bodies[0]) {
        write(bodies[0]);
        write(tail!);
      }
    }
    write(`${tag} OK FETCH completed\r\n`);
  };

  const run = (line: string) => {
    if (saslTag) {
      const tag = saslTag;
      saslTag = null;
      if (line === '*') return write(`${tag} BAD Cancelled\r\n`);
      if (checkSasl(saslMech, line)) {
        authed = true;
        return write(`${tag} OK [CAPABILITY IMAP4rev1 UIDPLUS MOVE SPECIAL-USE] Authenticated\r\n`);
      }
      return write(`${tag} NO [AUTHENTICATIONFAILED] Invalid credentials\r\n`);
    }
    const tokens = tokenize(line, literals);
    const tag = String(tokens[0]);
    let cmd = String(tokens[1] ?? '').toUpperCase();
    let args = tokens.slice(2);
    let uid = false;
    if (cmd === 'UID') {
      uid = true;
      cmd = String(args[0]).toUpperCase();
      args = args.slice(1);
    }
    fx.log.push(`${uid ? 'UID ' : ''}${cmd}`);
    const ok = (text = `${cmd} completed`) => write(`${tag} OK ${text}\r\n`);
    const no = (text: string) => write(`${tag} NO ${text}\r\n`);
    const folderArg = (t: Token | undefined) => {
      const name = typeof t === 'object' && !Array.isArray(t) && t ? t.literal.toString() : String(t ?? '');
      return name.toUpperCase() === 'INBOX' ? 'INBOX' : name;
    };
    switch (cmd) {
      case 'CAPABILITY':
        write(caps);
        return ok();
      case 'NOOP':
      case 'CHECK':
        return ok();
      case 'LOGOUT':
        write('* BYE logging out\r\n');
        ok();
        socket.end();
        return;
      case 'LOGIN': {
        const [user, pass] = args.map(String);
        if (user === fx.user && pass === fx.password) {
          authed = true;
          return ok('[CAPABILITY IMAP4rev1 UIDPLUS MOVE SPECIAL-USE] Logged in');
        }
        return no('[AUTHENTICATIONFAILED] Invalid credentials');
      }
      case 'AUTHENTICATE': {
        const mech = String(args[0]).toUpperCase();
        if (mech !== 'PLAIN' && mech !== 'XOAUTH2') return no('Unsupported mechanism');
        if (args[1] !== undefined) {
          if (checkSasl(mech, String(args[1]))) {
            authed = true;
            return ok('[CAPABILITY IMAP4rev1 UIDPLUS MOVE SPECIAL-USE] Authenticated');
          }
          return no('[AUTHENTICATIONFAILED] Invalid credentials');
        }
        saslTag = tag;
        saslMech = mech;
        return write('+ \r\n');
      }
    }
    if (!authed) return write(`${tag} BAD Log in first\r\n`);
    switch (cmd) {
      case 'LIST':
      case 'LSUB': {
        // LIST "" "" asks for the hierarchy delimiter only.
        if (String(args[1] ?? '') === '') {
          write(`* ${cmd} (\\Noselect) "/" ""\r\n`);
          return ok();
        }
        for (const f of fx.folders.values()) {
          const flags = ['\\HasNoChildren', ...(f.specialUse ? [f.specialUse] : [])];
          write(`* ${cmd} (${flags.join(' ')}) "/" ${quote(f.path)}\r\n`);
        }
        return ok();
      }
      case 'CREATE': {
        const path = folderArg(args[0]);
        if (fx.folders.has(path)) return no('[ALREADYEXISTS] Folder exists');
        fx.folders.set(path, { path, specialUse: null, uidValidity: Date.now() % 1_000_000, uidNext: 1, messages: [] });
        return ok();
      }
      case 'SELECT':
      case 'EXAMINE': {
        const f = fx.folders.get(folderArg(args[0]));
        if (!f) return no('[NONEXISTENT] No such folder');
        selected = f;
        readOnly = cmd === 'EXAMINE';
        write('* FLAGS (\\Answered \\Flagged \\Deleted \\Seen \\Draft)\r\n');
        write('* OK [PERMANENTFLAGS (\\Answered \\Flagged \\Deleted \\Seen \\Draft \\*)] Flags permitted\r\n');
        write(`* ${f.messages.length} EXISTS\r\n* 0 RECENT\r\n`);
        write(`* OK [UIDVALIDITY ${f.uidValidity}] UIDs valid\r\n* OK [UIDNEXT ${f.uidNext}] Predicted next UID\r\n`);
        return ok(`[${readOnly ? 'READ-ONLY' : 'READ-WRITE'}] ${cmd} completed`);
      }
      case 'STATUS': {
        const f = fx.folders.get(folderArg(args[0]));
        if (!f) return no('[NONEXISTENT] No such folder');
        write(`* STATUS ${quote(f.path)} (MESSAGES ${f.messages.length} UIDNEXT ${f.uidNext} UIDVALIDITY ${f.uidValidity} UNSEEN ${f.messages.filter((m) => !m.flags.has('\\Seen')).length})\r\n`);
        return ok();
      }
      case 'APPEND': {
        const f = fx.folders.get(folderArg(args[0]));
        if (!f) return no('[TRYCREATE] No such folder');
        const rest = args.slice(1);
        const flags = Array.isArray(rest[0]) ? (rest.shift() as Token[]).map(String) : [];
        if (typeof rest[0] === 'string') rest.shift();
        const lit = rest[0] as { literal: Buffer };
        const u = fx.deliver(lit.literal, { folder: f.path, flags });
        return ok(`[APPENDUID ${f.uidValidity} ${u}] APPEND completed`);
      }
    }
    if (!selected) return write(`${tag} BAD Select a folder first\r\n`);
    const f = selected;
    switch (cmd) {
      case 'CLOSE':
      case 'UNSELECT':
        selected = null;
        return ok();
      case 'SEARCH': {
        const found = search(f, args.filter((a) => String(a).toUpperCase() !== 'CHARSET' && String(a).toUpperCase() !== 'UTF-8'), uid);
        write(`* SEARCH${found.length ? ` ${found.join(' ')}` : ''}\r\n`);
        return ok();
      }
      case 'FETCH':
        return fetch(tag, f, String(args[0]), args[1]!, uid);
      case 'STORE': {
        if (readOnly) return no('Folder is read-only');
        const op = String(args[1]).toUpperCase();
        const flags = (Array.isArray(args[2]) ? args[2] : [args[2]]).map(String);
        for (const m of pick(f, String(args[0]), uid)) {
          if (op.startsWith('+')) flags.forEach((x) => m.flags.add(x));
          else if (op.startsWith('-')) flags.forEach((x) => m.flags.delete(x));
          else m.flags = new Set(flags);
          if (!op.endsWith('.SILENT')) write(`* ${seqOf(f, m)} FETCH (UID ${m.uid} FLAGS (${[...m.flags].join(' ')}))\r\n`);
        }
        return ok();
      }
      case 'MOVE':
      case 'COPY': {
        const dest = fx.folders.get(folderArg(args[1]));
        if (!dest) return no('[TRYCREATE] No such folder');
        const list = pick(f, String(args[0]), uid);
        const from: number[] = [];
        const to: number[] = [];
        for (const m of list) {
          from.push(m.uid);
          to.push(fx.deliver(m.raw, { folder: dest.path, flags: [...m.flags], date: m.internalDate }));
        }
        write(`* OK [COPYUID ${dest.uidValidity} ${from.join(',')} ${to.join(',')}] Copied\r\n`);
        if (cmd === 'MOVE') expunge(f, list);
        return ok();
      }
      case 'EXPUNGE': {
        if (readOnly) return no('Folder is read-only');
        const allowed = uid ? new Set(pick(f, String(args[0]), true)) : null;
        expunge(f, f.messages.filter((m) => m.flags.has('\\Deleted') && (!allowed || allowed.has(m))));
        return ok();
      }
      default:
        return write(`${tag} BAD Unknown command ${cmd}\r\n`);
    }
  };

  socket.on('data', (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      if (need > 0) {
        if (buffer.length < need) return;
        literals.push(buffer.subarray(0, need));
        buffer = buffer.subarray(need);
        need = 0;
        pendingLine += '\u0000';
        continue;
      }
      const at = buffer.indexOf('\r\n');
      if (at < 0) return;
      const line = buffer.subarray(0, at).toString('utf8');
      buffer = buffer.subarray(at + 2);
      const lit = /\{(\d+)(\+?)\}$/.exec(line);
      if (lit) {
        pendingLine += line.slice(0, lit.index);
        need = Number(lit[1]);
        if (!lit[2]) write('+ Ready for literal data\r\n');
        continue;
      }
      const full = pendingLine + line;
      pendingLine = '';
      try {
        run(full);
      } catch (err) {
        write(`${String(full.split(' ')[0])} BAD ${(err as Error).message}\r\n`);
      }
      literals.length = 0;
    }
  });
  socket.on('error', () => undefined);
}

export async function startImapFixture(opts: { user?: string; password?: string; port?: number } = {}): Promise<ImapFixture> {
  const folders = new Map<string, FixtureFolder>();
  const add = (path: string, specialUse: string | null) => folders.set(path, { path, specialUse, uidValidity: 1000 + folders.size, uidNext: 1, messages: [] });
  add('INBOX', null);
  add('Sent', '\\Sent');
  add('Drafts', '\\Drafts');
  add('Trash', '\\Trash');
  add('Archive', '\\Archive');
  const fx: ImapFixture = {
    host: '127.0.0.1',
    port: 0,
    user: opts.user ?? 'rep@mail.test',
    password: opts.password ?? 'app-password',
    tokens: new Set(),
    tokenPrefix: null,
    folders,
    log: [],
    deliver(raw, o = {}) {
      const f = folders.get(o.folder ?? 'INBOX');
      if (!f) throw new Error(`No folder ${o.folder}`);
      const uid = f.uidNext++;
      f.messages.push({ uid, flags: new Set(o.flags ?? []), internalDate: o.date ?? new Date(), raw: Buffer.isBuffer(raw) ? raw : Buffer.from(raw.replace(/\r?\n/g, '\r\n')) });
      return uid;
    },
    close: () => Promise.resolve(),
  };
  const sockets = new Set<Socket>();
  const server: Server = createServer((s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
    session(s, fx);
  });
  await new Promise<void>((resolve) => server.listen(opts.port ?? 0, '127.0.0.1', resolve));
  fx.port = (server.address() as AddressInfo).port;
  fx.close = () =>
    new Promise((resolve) => {
      for (const s of sockets) s.destroy();
      server.close(() => resolve());
    });
  return fx;
}

/** A plain RFC 5322 message for tests. */
export function testMail(m: { from: string; to: string; subject: string; text: string; date?: Date; messageId?: string; inReplyTo?: string; html?: string; attachment?: { filename: string; content: string } }): string {
  const id = m.messageId ?? `${Math.random().toString(36).slice(2)}@mail.test`;
  const head = [
    `From: ${m.from}`,
    `To: ${m.to}`,
    `Subject: ${m.subject}`,
    `Date: ${(m.date ?? new Date()).toUTCString()}`,
    `Message-ID: <${id}>`,
    ...(m.inReplyTo ? [`In-Reply-To: <${m.inReplyTo}>`, `References: <${m.inReplyTo}>`] : []),
    'MIME-Version: 1.0',
  ];
  if (!m.html && !m.attachment) return [...head, 'Content-Type: text/plain; charset=utf-8', '', m.text].join('\r\n');
  const b = 'fixture-boundary';
  const parts = [`--${b}`, 'Content-Type: text/plain; charset=utf-8', '', m.text];
  if (m.html) parts.push(`--${b}`, 'Content-Type: text/html; charset=utf-8', '', m.html);
  if (m.attachment) {
    parts.push(`--${b}`, `Content-Type: application/octet-stream; name="${m.attachment.filename}"`, `Content-Disposition: attachment; filename="${m.attachment.filename}"`, 'Content-Transfer-Encoding: base64', '', Buffer.from(m.attachment.content).toString('base64'));
  }
  parts.push(`--${b}--`);
  return [...head, `Content-Type: multipart/mixed; boundary="${b}"`, '', ...parts].join('\r\n');
}

/**
 * Runs standalone for Playwright: IMAP on IMAP_FIXTURE_PORT (default 4410), and HTTP one port above to add mail
 * (POST /deliver {from,to,subject,text,folder?}) and read what is there (GET /folders).
 */
if (require.main === module) {
  void (async () => {
    const port = Number(process.env.IMAP_FIXTURE_PORT ?? 4410);
    const fx = await startImapFixture({ port, user: process.env.IMAP_FIXTURE_USER, password: process.env.IMAP_FIXTURE_PASSWORD });
    const http: HttpServer = createHttpServer((req, res) => {
      if (req.url === '/health') return res.end('ok');
      if (req.url === '/deliver' && req.method === 'POST') {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          const m = JSON.parse(body) as Parameters<typeof testMail>[0] & { folder?: string; seen?: boolean };
          const uid = fx.deliver(testMail(m), { folder: m.folder, flags: m.seen ? ['\\Seen'] : [] });
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify({ uid }));
        });
        return;
      }
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify([...fx.folders.values()].map((f) => ({ path: f.path, messages: f.messages.map((m) => ({ uid: m.uid, flags: [...m.flags], size: m.raw.length })) }))));
    });
    http.listen(port + 1, '127.0.0.1', () => process.stdout.write(`IMAP fixture on 127.0.0.1:${port} (${fx.user}), control on http://127.0.0.1:${port + 1}\n`));
  })();
}
