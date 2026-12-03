import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EMAIL_PERMISSION_PRESETS } from '@dealflow/types';
import { type ImapFixture, startImapFixture, testMail } from './fixtures/imap-fixture';
import { type SmtpFixture, startSmtpFixture } from './fixtures/smtp-fixture';
import { api, asTenant, registerUser, startApp, type TestUser, workspacePerson } from './helpers';

type Person = TestUser & { userId: string; workspaceId: string };
interface Folder { id: string; role: string }
interface Row { id: string; subject: string; hasAttachments: boolean }

/**
 * Mail on a shared email account (ADR 0116): one mailbox, one sealed sign-in, several people, and every Mail action
 * checked on the server against the permissions on each person's access row. Read-only people can open mail but
 * cannot reply, send, forward, move, mark or delete, even by calling the API directly.
 */
describe('Mail on shared email accounts: permissions enforced on the server (ADR 0116)', () => {
  let app: INestApplication;
  let sales: ImapFixture;
  let smtp: SmtpFixture;
  let owner: TestUser;
  let manager: Person;
  let reader: Person;
  let replier: Person;
  let outsider: Person;
  let account: string;
  let inbox: string;
  let rfq: Row;
  let quote: Row;
  const q = () => `account=${account}`;

  beforeAll(async () => {
    sales = await startImapFixture({ user: 'sales@company.test', password: 'sales-app-password' });
    smtp = await startSmtpFixture(0, { user: 'sales@company.test', pass: 'sales-app-password' });
    app = await startApp();
    owner = await registerUser(app, 'Shared Inbox Co');
    manager = await workspacePerson(app, owner, 'MANAGER', 'Sales Manager');
    await api(owner).put(`/workspaces/${manager.workspaceId}/permissions`, { canCreateExecutives: true }).expect(200);
    reader = await workspacePerson(app, manager, 'EXECUTIVE', 'Read Only Rita');
    replier = await workspacePerson(app, manager, 'EXECUTIVE', 'Reply Ravi');
    outsider = await workspacePerson(app, manager, 'EXECUTIVE', 'Not Given');

    sales.deliver(testMail({ from: 'buyer@client.test', to: sales.user, subject: 'RFQ: 500 completes in Germany', text: 'Please quote by Friday.' }));
    sales.deliver(testMail({ from: 'ops@client.test', to: sales.user, subject: 'Quote attached', text: 'See the file.', attachment: { filename: 'quote.pdf', content: 'PDF-BYTES' } }));
    const res = (
      await api(owner)
        .post('/communication-settings/wizard', {
          provider: 'custom', name: 'Sales team', address: sales.user, displayName: 'Sales Team', password: sales.password,
          smtp: { host: '127.0.0.1', port: smtp.port, security: 'none' },
          imap: { host: '127.0.0.1', port: sales.port, security: 'none', syncMinutes: 15 },
          sharing: 'SHARED',
          access: [
            { userId: manager.userId, permissions: [...EMAIL_PERMISSION_PRESETS.full] },
            { userId: reader.userId, permissions: [...EMAIL_PERMISSION_PRESETS.read_only] },
            { userId: replier.userId, permissions: [...EMAIL_PERMISSION_PRESETS.read_reply] },
          ],
        })
        .expect(201)
    ).body;
    account = res.account.id;
    await api(owner).post(`/communication-settings/connections/${res.account.imap.id}/sync`).expect(200);
  }, 90_000);

  afterAll(async () => {
    await app?.close();
    await sales?.close();
    await smtp?.close();
  });

  it('lets a read-only person view and open mail, and nothing else', async () => {
    const folders = (await api(reader).get(`/mail/folders?${q()}`).expect(200)).body as Folder[];
    // No "view sent items": the Sent folder is not shown, and cannot be opened by id.
    expect(folders.map((f) => f.role)).not.toContain('SENT');
    inbox = folders.find((f) => f.role === 'INBOX')!.id;
    const list = (await api(reader).get(`/mail/messages?folderId=${inbox}&${q()}`).expect(200)).body.items as Row[];
    rfq = list.find((m) => m.subject.startsWith('RFQ'))!;
    quote = list.find((m) => m.subject === 'Quote attached')!;
    expect(rfq).toBeTruthy();
    expect(quote.hasAttachments).toBe(true);
    expect((await api(reader).get(`/mail/messages/${rfq.id}?${q()}`).expect(200)).body.bodyText).toMatch(/Please quote/);
    await api(reader).get(`/mail/messages/${rfq.id}/body?${q()}`).expect(200);

    const no = async (res: { body: { error: { code: string; message: string } } }, what: RegExp) => {
      expect(res.body.error.code).toBe('MAIL_PERMISSION');
      expect(res.body.error.message).toMatch(what);
    };
    await no(await api(reader).get(`/mail/messages/${quote.id}/attachments/0?${q()}`).expect(403), /download attachments/);
    await no(await api(reader).patch(`/mail/messages/${rfq.id}?${q()}`, { seen: true }).expect(403), /manage folders/);
    await no(await api(reader).post(`/mail/folders/${inbox}/read-all?${q()}`).expect(403), /manage folders/);
    await no(await api(reader).del(`/mail/messages/${rfq.id}?${q()}`).expect(403), /delete emails/);
    await no(await api(reader).post(`/mail/send?${q()}`, { to: ['buyer@client.test'], subject: 'Re: RFQ', body: 'Hi', inReplyToId: rfq.id }).expect(403), /reply/);
    await no(await api(reader).post(`/mail/send?${q()}`, { to: ['someone@client.test'], subject: 'Hello', body: 'Hi' }).expect(403), /send emails/);
    await no(await api(reader).post(`/mail/send?${q()}`, { to: ['someone@client.test'], subject: 'Fwd', body: '', forwardOfId: quote.id }).expect(403), /forward/);
    expect(smtp.messages).toHaveLength(0);
    // Still there, untouched.
    const still = await asTenant(owner.tenantId, (tx) => tx.mailMessage.findFirstOrThrow({ where: { id: rfq.id } }));
    expect(still.answered).toBe(false);
  });

  it('opens the shared account by default for someone without a mailbox of their own', async () => {
    const folders = (await api(reader).get('/mail/folders').expect(200)).body as Folder[];
    expect(folders.map((f) => f.id)).toContain(inbox);
  });

  it('lets "read + reply" answer the sender from the shared address, but not reply all, compose or forward', async () => {
    await api(replier).post(`/mail/send?${q()}`, { to: ['buyer@client.test', 'boss@client.test'], subject: 'Re: RFQ', body: 'Hi all', inReplyToId: rfq.id }).expect(403);
    await api(replier).post(`/mail/send?${q()}`, { to: ['new@client.test'], subject: 'Hello', body: 'Hi' }).expect(403);
    await api(replier).post(`/mail/send?${q()}`, { to: ['new@client.test'], subject: 'Fwd', body: '', forwardOfId: quote.id }).expect(403);
    const sent = (await api(replier).post(`/mail/send?${q()}`, { to: ['buyer@client.test'], subject: 'Re: RFQ: 500 completes in Germany', body: 'We will quote today.', inReplyToId: rfq.id }).expect(200)).body;
    expect(sent.savedToSent).toBe(true);
    expect(smtp.messages).toHaveLength(1);
    expect(smtp.messages[0]!.from).toBe(sales.user);
    expect(smtp.messages[0]!.to).toEqual(['buyer@client.test']);
    const row = await asTenant(owner.tenantId, (tx) => tx.mailMessage.findFirstOrThrow({ where: { id: rfq.id } }));
    expect(row.answered).toBe(true);
    // "Read + reply" includes Sent items.
    const folders = (await api(replier).get(`/mail/folders?${q()}`).expect(200)).body as Folder[];
    expect(folders.map((f) => f.role)).toContain('SENT');
    // The send shows in the account's activity log with who sent it.
    const log = (await api(owner).get(`/communication-settings/events?accountId=${account}`).expect(200)).body.items as { kind: string; actor: string | null; summary: string }[];
    expect(log.find((e) => e.kind === 'send')).toMatchObject({ actor: 'Reply Ravi' });
  });

  it('lets full access forward with attachments, download, mark and delete', async () => {
    const file = await api(manager).get(`/mail/messages/${quote.id}/attachments/0?${q()}`).expect(200);
    expect(Buffer.from(file.body as Buffer).toString()).toBe('PDF-BYTES');
    await api(manager).post(`/mail/send?${q()}`, { to: ['finance@company.test'], subject: 'Fwd: Quote attached', body: 'FYI', forwardOfId: quote.id }).expect(200);
    expect(smtp.messages.at(-1)!.subject).toBe('Fwd: Quote attached');
    await api(manager).patch(`/mail/messages/${quote.id}?${q()}`, { flagged: true }).expect(200);
    expect((await api(manager).del(`/mail/messages/${quote.id}?${q()}`).expect(200)).body).toMatchObject({ permanently: expect.any(Boolean) });
  });

  it('refuses people the account was never given to, and stops at once when access is removed', async () => {
    expect((await api(outsider).get(`/mail/folders?${q()}`).expect(404)).body.error.message).toMatch(/not shared with you/);
    await api(outsider).get(`/mail/messages/${rfq.id}?${q()}`).expect(404);
    await api(owner).del(`/communication-settings/accounts/${account}/access/${replier.userId}`).expect(200);
    await api(replier).get(`/mail/folders?${q()}`).expect(404);
    await api(replier).post(`/mail/send?${q()}`, { to: ['buyer@client.test'], subject: 'Re', body: 'x', inReplyToId: rfq.id }).expect(404);
  });

  it('stops sending for everyone when the Super Workspace suspends the SMTP connection', async () => {
    const a = (await api(owner).get(`/communication-settings/accounts/${account}`).expect(200)).body;
    await api(owner).post(`/communication-settings/connections/${a.smtp.id}/status`, { status: 'SUSPENDED' }).expect(200);
    const res = await api(manager).post(`/mail/send?${q()}`, { to: ['x@client.test'], subject: 'Hello', body: 'Hi' }).expect(409);
    expect(res.body.error.code).toBe('ACCOUNT_OFF');
    // Reading still works: SMTP and IMAP are separate.
    await api(manager).get(`/mail/folders?${q()}`).expect(200);
    await api(owner).post(`/communication-settings/connections/${a.smtp.id}/status`, { status: 'ACTIVE' }).expect(200);
  });
});
