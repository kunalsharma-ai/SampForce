import { Prisma } from '@dealflow/database';
import { describe, expect, it } from 'vitest';
import { explainImapError } from '../src/integrations/mail/mail-connection';

const settings = { imap: { host: 'imap.example.test', port: 993, security: 'tls' }, auth: 'password', preset: 'other' } as never;

describe('Mail sync error text', () => {
  it('does not call a database failure an IMAP refusal', () => {
    const err = new Prisma.PrismaClientUnknownRequestError(
      'Invalid `prisma.mailMessage.create()` invocation:\n\n\nTransaction API error: Transaction with { txnNumber: 1696 } has been aborted.',
      { clientVersion: '6' },
    );
    const text = explainImapError(err, settings);
    expect(text).not.toMatch(/IMAP server refused/);
    expect(text).not.toMatch(/prisma\.mailMessage/);
    expect(text).toMatch(/could not save the new mail/);
    expect(text).toMatch(/Transaction with \{ txnNumber: 1696 \} has been aborted/);
  });

  it('still explains a real IMAP refusal', () => {
    expect(explainImapError(Object.assign(new Error('Command failed'), { responseText: 'Server busy' }), settings)).toMatch(/^The IMAP server refused the connection: Server busy/);
  });
});
