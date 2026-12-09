import { connect, type Socket } from 'node:net';

/*
 * A minimal SMTP conversation that asks a mail server about mailboxes without sending anything (ADR 0110):
 *
 *   220 greeting · EHLO · MAIL FROM · RCPT TO (each address) · QUIT
 *
 * There is no DATA command, so no message is ever delivered. Each reply is returned as the server gave it.
 */

export interface SmtpReply {
  code: number;
  text: string;
}

export interface ProbeResult {
  /** Whether a TCP connection and a 2xx greeting were made. */
  connected: boolean;
  /** Why the conversation stopped early (connection refused, time-out, refused greeting or sender). */
  failure: string | null;
  /** A reply that applies to every address (refused greeting, refused EHLO or MAIL FROM). */
  sessionReply: SmtpReply | null;
  rcpt: Map<string, SmtpReply>;
}

export interface ProbeOptions {
  host: string;
  /** The address to connect to (already checked to be public). */
  address: string;
  port: number;
  helo: string;
  from: string;
  rcpts: string[];
  timeoutMs: number;
  /** How long to wait for the connection itself (default: timeoutMs). */
  connectTimeoutMs?: number;
}

class Conversation {
  private buf = '';
  private lines: string[] = [];
  private waiter: ((r: SmtpReply | Error) => void) | null = null;
  /** Replies that arrived before anyone asked for them. */
  private ready: SmtpReply[] = [];
  private closed: Error | null = null;

  constructor(private readonly socket: Socket) {
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => {
      this.buf += chunk;
      // A server that never ends a line is not answering; stop reading after 64 KB.
      if (this.buf.length > 65_536) return this.fail(new Error('Reply too long'));
      let nl: number;
      while ((nl = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, nl).replace(/\r$/, '');
        this.buf = this.buf.slice(nl + 1);
        this.lines.push(line);
        // The last line of a reply is "250 text" (a space, or nothing, after the code); "250-text" continues it.
        if (/^\d{3}(?: |$)/.test(line)) this.finish();
      }
    });
    socket.on('error', (e) => this.fail(e));
    socket.on('close', () => this.fail(new Error('Connection closed')));
    socket.on('timeout', () => {
      this.fail(new Error('Timed out'));
      socket.destroy();
    });
  }

  private finish() {
    const lines = this.lines;
    this.lines = [];
    const code = Number(lines[lines.length - 1]!.slice(0, 3));
    const text = lines.map((l) => l.slice(4)).join(' ').trim().slice(0, 500);
    const w = this.waiter;
    this.waiter = null;
    if (w) w({ code, text });
    else this.ready.push({ code, text });
  }

  private fail(e: Error) {
    if (!this.closed) this.closed = e;
    const w = this.waiter;
    this.waiter = null;
    w?.(e);
  }

  reply(): Promise<SmtpReply> {
    const early = this.ready.shift();
    if (early) return Promise.resolve(early);
    return new Promise((resolve, reject) => {
      if (this.closed) return reject(this.closed);
      this.waiter = (r) => (r instanceof Error ? reject(r) : resolve(r));
    });
  }

  async send(line: string): Promise<SmtpReply> {
    if (this.closed) throw this.closed;
    const next = this.reply();
    this.socket.write(`${line}\r\n`);
    return next;
  }
}

const ok = (r: SmtpReply) => r.code >= 200 && r.code < 300;

export async function smtpProbe(o: ProbeOptions): Promise<ProbeResult> {
  const out: ProbeResult = { connected: false, failure: null, sessionReply: null, rcpt: new Map() };
  let socket: Socket | null = null;
  try {
    socket = await new Promise<Socket>((resolve, reject) => {
      const s = connect({ host: o.address, port: o.port });
      const timer = setTimeout(() => {
        s.destroy();
        reject(new Error('Connection timed out'));
      }, o.connectTimeoutMs ?? o.timeoutMs);
      s.once('connect', () => {
        clearTimeout(timer);
        resolve(s);
      });
      s.once('error', (e) => {
        clearTimeout(timer);
        reject(e);
      });
    });
    socket.setTimeout(o.timeoutMs);
    const talk = new Conversation(socket);
    const greeting = await talk.reply();
    if (!ok(greeting)) {
      out.sessionReply = greeting;
      out.failure = 'greeting';
      return out;
    }
    out.connected = true;
    let hello = await talk.send(`EHLO ${o.helo}`);
    if (!ok(hello)) hello = await talk.send(`HELO ${o.helo}`);
    if (!ok(hello)) {
      out.sessionReply = hello;
      out.failure = 'helo';
      return out;
    }
    const from = await talk.send(`MAIL FROM:<${o.from}>`);
    if (!ok(from)) {
      out.sessionReply = from;
      out.failure = 'mail_from';
      return out;
    }
    for (const rcpt of o.rcpts) {
      const r = await talk.send(`RCPT TO:<${rcpt}>`);
      out.rcpt.set(rcpt, r);
      // 421: the server is closing the conversation; the rest stay unanswered.
      if (r.code === 421) break;
    }
    await talk.send('QUIT').catch(() => null);
  } catch (e) {
    out.failure = e instanceof Error ? e.message : String(e);
  } finally {
    socket?.destroy();
  }
  return out;
}
