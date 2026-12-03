import { createServer as createHttpServer, type Server as HttpServer } from 'node:http';
import { createServer, type Server, type Socket } from 'node:net';
import type { AddressInfo } from 'node:net';

/**
 * A stand-in email service for tests: a minimal SMTP server that accepts every message and keeps it in memory,
 * plus a small HTTP endpoint (GET /messages, DELETE /messages) so browser tests can read what was sent.
 * Plain SMTP without TLS or authentication: never use it outside tests.
 */
export interface CapturedMail {
  from: string;
  to: string[];
  /** Raw message: headers and body. */
  raw: string;
  subject: string;
  /** The decoded text body. */
  text: string;
}

export interface SmtpFixture {
  url: string;
  port: number;
  messages: CapturedMail[];
  /** Sign-ins the server accepted (AUTH PLAIN / LOGIN / XOAUTH2), as "user" or "user:bearer". */
  logins: string[];
  close(): Promise<void>;
}

function decode(raw: string): { subject: string; text: string } {
  const [head = '', ...rest] = raw.split(/\r?\n\r?\n/);
  const headers = head.replace(/\r?\n[ \t]+/g, ' ');
  const subjectLine = /^Subject: (.*)$/im.exec(headers)?.[1] ?? '';
  // RFC 2047: whitespace between two encoded words is dropped, and each word's bytes are UTF-8.
  const subject = subjectLine.replace(/\?=\s+=\?/g, '?==?').replace(/=\?utf-8\?([BQ])\?(.*?)\?=/gi, (_, enc: string, data: string) =>
    enc.toUpperCase() === 'B'
      ? Buffer.from(data, 'base64').toString()
      : Buffer.from(data.replace(/_/g, ' ').replace(/=([0-9A-F]{2})/gi, (_m, h: string) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8'),
  );
  let body = rest.join('\n\n');
  const encoding = /^Content-Transfer-Encoding: (.*)$/im.exec(headers)?.[1]?.trim().toLowerCase();
  if (encoding === 'base64') body = Buffer.from(body.replace(/\s+/g, ''), 'base64').toString();
  else if (encoding === 'quoted-printable') {
    body = Buffer.from(body.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/gi, (_m, h: string) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8');
  }
  return { subject, text: body.replace(/\r\n/g, '\n').replace(/\n$/, '') };
}

/** With `auth`, AUTH must match it (XOAUTH2 accepts any token in `tokens`); without it, any sign-in is accepted. */
export interface SmtpAuthRule {
  user: string;
  pass?: string;
  tokens?: Set<string>;
  /** XOAUTH2 tokens starting with this are accepted too (set it during a test to switch sign-in on). */
  tokenPrefix?: string | null;
}

function session(socket: Socket, store: CapturedMail[], logins: string[], auth: SmtpAuthRule | null): void {
  let from = '';
  let pendingAuth: 'LOGIN_USER' | 'LOGIN_PASS' | null = null;
  let loginUser = '';
  const accept = (user: string, secret: string, bearer: boolean): boolean => {
    if (auth && (user !== auth.user || (bearer ? !(auth.tokens?.has(secret) || (!!auth.tokenPrefix && secret.startsWith(auth.tokenPrefix))) : secret !== auth.pass))) return false;
    logins.push(bearer ? `${user}:bearer` : user);
    return true;
  };
  let to: string[] = [];
  let data: string[] | null = null;
  let buffer = '';
  const reply = (line: string) => socket.write(`${line}\r\n`);
  reply('220 smtp-fixture ESMTP');
  socket.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    let at: number;
    while ((at = buffer.indexOf('\r\n')) >= 0) {
      const line = buffer.slice(0, at);
      buffer = buffer.slice(at + 2);
      if (pendingAuth === 'LOGIN_USER') {
        loginUser = Buffer.from(line, 'base64').toString();
        pendingAuth = 'LOGIN_PASS';
        reply('334 UGFzc3dvcmQ6');
        continue;
      }
      if (pendingAuth === 'LOGIN_PASS') {
        pendingAuth = null;
        reply(accept(loginUser, Buffer.from(line, 'base64').toString(), false) ? '235 2.7.0 Authenticated' : '535 5.7.8 Authentication failed');
        continue;
      }
      if (data) {
        if (line === '.') {
          const raw = data.join('\r\n');
          store.push({ from, to, raw, ...decode(raw) });
          data = null;
          from = '';
          to = [];
          reply('250 2.0.0 Accepted');
        } else data.push(line.startsWith('..') ? line.slice(1) : line);
        continue;
      }
      const cmd = line.slice(0, 4).toUpperCase();
      if (cmd === 'EHLO') socket.write('250-smtp-fixture\r\n250-8BITMIME\r\n250-AUTH PLAIN LOGIN XOAUTH2\r\n250 SMTPUTF8\r\n');
      else if (cmd === 'AUTH') {
        const [, mech = '', initial] = line.split(' ');
        if (mech.toUpperCase() === 'LOGIN') {
          pendingAuth = 'LOGIN_USER';
          reply('334 VXNlcm5hbWU6');
        } else if (mech.toUpperCase() === 'PLAIN') {
          const [, user = '', pass = ''] = Buffer.from(initial ?? '', 'base64').toString().split('\u0000');
          reply(accept(user, pass, false) ? '235 2.7.0 Authenticated' : '535 5.7.8 Authentication failed');
        } else if (mech.toUpperCase() === 'XOAUTH2') {
          // eslint-disable-next-line no-control-regex -- XOAUTH2 separates fields with \x01
          const m = /^user=([^\u0001]*)\u0001auth=Bearer ([^\u0001]*)\u0001\u0001$/.exec(Buffer.from(initial ?? '', 'base64').toString());
          reply(m && accept(m[1]!, m[2]!, true) ? '235 2.7.0 Authenticated' : '535 5.7.8 Authentication failed');
        } else reply('504 5.5.4 Unrecognized authentication type');
      }
      else if (cmd === 'HELO') reply('250 smtp-fixture');
      else if (cmd === 'MAIL') { from = /<(.*)>/.exec(line)?.[1] ?? ''; reply('250 2.1.0 OK'); }
      else if (cmd === 'RCPT') { to.push(/<(.*)>/.exec(line)?.[1] ?? ''); reply('250 2.1.5 OK'); }
      else if (cmd === 'DATA') { data = []; reply('354 End data with <CR><LF>.<CR><LF>'); }
      else if (cmd === 'RSET') { from = ''; to = []; reply('250 OK'); }
      else if (cmd === 'NOOP') reply('250 OK');
      else if (cmd === 'QUIT') { reply('221 Bye'); socket.end(); }
      else reply('502 Command not implemented');
    }
  });
  socket.on('error', () => undefined);
}

export async function startSmtpFixture(port = 0, auth: SmtpAuthRule | null = null): Promise<SmtpFixture> {
  const messages: CapturedMail[] = [];
  const logins: string[] = [];
  const server: Server = createServer((s) => session(s, messages, logins, auth));
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  const { port: actual } = server.address() as AddressInfo;
  return {
    url: `smtp://127.0.0.1:${actual}`,
    port: actual,
    messages,
    logins,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

/** Runs standalone for Playwright: SMTP on SMTP_FIXTURE_PORT (default 4400), HTTP inspection one port above. */
if (require.main === module) {
  void (async () => {
    const port = Number(process.env.SMTP_FIXTURE_PORT ?? 4400);
    const smtp = await startSmtpFixture(port);
    const http: HttpServer = createHttpServer((req, res) => {
      if (req.url === '/health') return res.end('ok');
      if (req.url === '/messages' && req.method === 'DELETE') {
        smtp.messages.length = 0;
        return res.end('[]');
      }
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(smtp.messages.map(({ from, to, subject, text, raw }) => ({ from, to, subject, text, raw }))));
    });
    http.listen(port + 1, '127.0.0.1', () => process.stdout.write(`SMTP fixture on ${smtp.url}, messages on http://127.0.0.1:${port + 1}/messages\n`));
  })();
}
