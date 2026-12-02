import { createServer, type Server, type Socket } from 'node:net';
import type { AddressInfo } from 'node:net';

/**
 * A stand-in mail server for the Email Verifier tests (ADR 0110). It speaks just enough SMTP for a mailbox check and
 * records every command, so tests can prove nothing is ever sent (no DATA). Behaviour per domain:
 *  - acme.test: knows the mailboxes in `mailboxes`, refuses the rest with 550 5.1.1;
 *  - catchall.test: accepts every address;
 *  - greylist.test: answers 451 (try again later);
 *  - blocked.test: refuses with a block-list message (5.7.1);
 *  - full.test: 552 mailbox full.
 */
export interface MxFixture {
  port: number;
  commands: string[];
  mailboxes: Set<string>;
  close(): Promise<void>;
}

export async function startMxFixture(port = 0): Promise<MxFixture> {
  const commands: string[] = [];
  const mailboxes = new Set<string>();
  const sockets = new Set<Socket>();
  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.setEncoding('utf8');
    const say = (line: string) => socket.write(`${line}\r\n`);
    say('220 mx.fixture.test ESMTP ready');
    let buf = '';
    socket.on('data', (chunk: string) => {
      buf += chunk;
      let nl: number;
      while ((nl = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 2);
        commands.push(line);
        const upper = line.toUpperCase();
        if (upper.startsWith('EHLO')) {
          say('250-mx.fixture.test greets you');
          say('250-SIZE 35882577');
          say('250 8BITMIME');
        } else if (upper.startsWith('MAIL FROM')) say('250 2.1.0 OK');
        else if (upper.startsWith('RCPT TO')) {
          const addr = /<([^>]*)>/.exec(line)?.[1]?.toLowerCase() ?? '';
          const domain = addr.split('@')[1];
          if (domain === 'catchall.test') say('250 2.1.5 OK');
          else if (domain === 'greylist.test') say('451 4.7.1 Greylisted, please try again later');
          else if (domain === 'blocked.test') say('550 5.7.1 Service unavailable; client host blocked using Spamhaus');
          else if (domain === 'full.test') say('552 5.2.2 Mailbox full, over quota');
          else if (mailboxes.has(addr)) say('250 2.1.5 OK');
          else say('550 5.1.1 The email account that you tried to reach does not exist');
        } else if (upper.startsWith('QUIT')) {
          say('221 2.0.0 Bye');
          socket.end();
        } else say('502 5.5.2 Command not recognised');
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  return {
    port: (server.address() as AddressInfo).port,
    commands,
    mailboxes,
    close: () =>
      new Promise<void>((resolve) => {
        for (const s of sockets) s.destroy();
        server.close(() => resolve());
      }),
  };
}

/** Runs standalone for Playwright: a mail server on MX_FIXTURE_PORT (default 4410), plus GET /health one port above. */
if (require.main === module) {
  void (async () => {
    const { createServer: createHttpServer } = await import('node:http');
    const port = Number(process.env.MX_FIXTURE_PORT ?? 4410);
    const mx = await startMxFixture(port);
    for (const m of (process.env.MX_FIXTURE_MAILBOXES ?? 'jane.doe@acme.test,ravi.kumar@acme.test').split(',')) mx.mailboxes.add(m.trim().toLowerCase());
    createHttpServer((_req, res) => res.end('ok')).listen(port + 1, '127.0.0.1', () => process.stdout.write(`MX fixture on 127.0.0.1:${mx.port}\n`));
  })();
}
