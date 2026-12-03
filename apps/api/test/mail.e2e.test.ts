import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MailSyncService } from '../src/integrations/mail/mail-sync.service';
import { type ImapFixture, startImapFixture, testMail } from './fixtures/imap-fixture';
import { providerEnv, startProviderFixture, type ProviderFixture } from './fixtures/provider-fixture';
import { type SmtpFixture, startSmtpFixture } from './fixtures/smtp-fixture';
import { api, asTenant, inviteMember, registerUser, startApp, type TestUser } from './helpers';

/**
 * A person's own mailbox over IMAP and SMTP (ADR 0111): connect with a password or Microsoft sign-in, read every
 * folder, keep read/flag/deleted changes in step with the server, compose, reply, forward with attachments, file a
 * copy in Sent, and pass mail with known contacts to the CRM. Runs against local stand-in IMAP and SMTP servers.
 */
describe('Mail: own mailbox over IMAP and SMTP (ADR 0111)', () => {
  let app: INestApplication;
  let imap: ImapFixture;
  let smtp: SmtpFixture;
  const smtpAuth = { user: '', pass: '', tokens: new Set<string>(), tokenPrefix: null as string | null };
  let provider: ProviderFixture;
  let u: TestUser;
  let http: ReturnType<typeof api>;
  let contactId: string;
  const saved: Record<string, string | undefined> = {};
  const BUYER = 'buyer@client.test';

  const connectBody = (over: Record<string, unknown> = {}) => ({
    preset: 'other',
    email: imap.user,
    displayName: 'Rep Example',
    password: imap.password,
    imap: { host: '127.0.0.1', port: imap.port, security: 'none' },
    smtp: { host: '127.0.0.1', port: smtp.port, security: 'none' },
    ...over,
  });
  const folders = async (h = http) => (await h.get('/mail/folders').expect(200)).body as { id: string; role: string; name: string; unread: number; total: number; complete: boolean }[];
  const folderId = async (role: string) => (await folders()).find((f) => f.role === role)!.id;
  const list = async (role: string, q = '') => (await http.get(`/mail/messages?folderId=${await folderId(role)}${q}`).expect(200)).body as { items: { id: string; subject: string; seen: boolean; flagged: boolean; answered: boolean; hasAttachments: boolean; person: { kind: string; id: string } | null }[] };

  beforeAll(async () => {
    imap = await startImapFixture();
    Object.assign(smtpAuth, { user: imap.user, pass: imap.password });
    smtp = await startSmtpFixture(0, smtpAuth);
    provider = await startProviderFixture();
    const env = { ...providerEnv(provider.url), MICROSOFT_IMAP_SERVER: `127.0.0.1:${imap.port}:none`, MICROSOFT_SMTP_SERVER: `127.0.0.1:${smtp.port}:none` };
    for (const [k, v] of Object.entries(env)) {
      saved[k] = process.env[k];
      process.env[k] = v;
    }
    app = await startApp();
    u = await registerUser(app, 'Mail Co');
    http = api(u);
    contactId = (await http.post('/contacts', { firstName: 'Bea', lastName: 'Buyer', email: BUYER }).expect(201)).body.id;
  });

  afterAll(async () => {
    await app?.close();
    await imap?.close();
    await smtp?.close();
    await provider?.close();
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it('starts with no mailbox and refuses a wrong password, naming the problem', async () => {
    const s = (await http.get('/mail/status').expect(200)).body;
    expect(s).toMatchObject({ allowed: true, account: null, microsoftAvailable: true });
    await http.get('/mail/folders').expect(409);
    const bad = await http.post('/mail/connect', connectBody({ password: 'wrong' })).expect(400);
    expect(bad.body.error.code).toBe('MAIL_CHECK_FAILED');
    expect(bad.body.error.message).toMatch(/refused the user name or password/);
    // Microsoft switched off passwords for IMAP: its presets must use Microsoft sign-in.
    const ms = await http.post('/mail/connect', connectBody({ preset: 'microsoft365' })).expect(400);
    expect(ms.body.error.message).toMatch(/Sign in with Microsoft/);
  });

  it('connects after checking IMAP and SMTP, and never returns or stores the password in clear', async () => {
    const s = (await http.post('/mail/connect', connectBody()).expect(200)).body;
    expect(s.account).toMatchObject({ email: imap.user, state: 'CONNECTED', hasPassword: true, displayName: 'Rep Example' });
    expect(s.account.settings).toMatchObject({ auth: 'password', preset: 'other', imap: { host: '127.0.0.1', port: imap.port }, smtp: { port: smtp.port }, username: imap.user });
    expect(s.account.settings.imapOkAt).toBeTruthy();
    expect(JSON.stringify(s)).not.toContain(imap.password);
    const row = await asTenant(u.tenantId, (tx) => tx.integrationConnection.findFirstOrThrow({ where: { tenantId: u.tenantId, provider: 'IMAP' } }));
    expect(row.credentialsEncrypted).not.toContain(imap.password);
    const test = (await http.post('/mail/test').expect(200)).body;
    expect(test.ok).toBe(true);
    expect(test.steps.map((x: { step: string }) => x.step)).toEqual(['imap', 'smtp']);
  });

  it('syncs folders and every new email; only mail with a known contact reaches the CRM', async () => {
    imap.deliver(testMail({ from: `Bea Buyer <${BUYER}>`, to: imap.user, subject: 'Quote for the panel study', text: 'Can you send the quote?', messageId: 'q1@client.test', attachment: { filename: 'brief.txt', content: 'study brief' } }));
    imap.deliver(testMail({ from: 'news@shop.test', to: imap.user, subject: 'Weekly offers', text: 'Sale', html: '<p onclick="x()">Sale<script>alert(1)</script><img src="https://tracker.test/p.gif"></p>' }), { flags: ['\\Seen'] });
    const r = (await http.post('/mail/sync', {}).expect(200)).body;
    expect(r).toMatchObject({ newMessages: 2, crmEmails: 1 });
    const f = await folders();
    expect(f.map((x) => x.role)).toEqual(['INBOX', 'SENT', 'DRAFTS', 'ARCHIVE', 'TRASH']);
    expect(f[0]).toMatchObject({ name: 'Inbox', total: 2, unread: 1 });
    const inbox = await list('INBOX');
    expect(inbox.items.map((m) => m.subject).sort()).toEqual(['Quote for the panel study', 'Weekly offers']);
    const quote = inbox.items.find((m) => m.subject.startsWith('Quote'))!;
    expect(quote).toMatchObject({ seen: false, hasAttachments: true, person: { kind: 'contact', id: contactId } });
    expect(inbox.items.find((m) => m.subject === 'Weekly offers')!.person).toBeNull();
    // The CRM got the contact's email (team inbox, timeline, cadence), not the newsletter.
    const crm = await asTenant(u.tenantId, (tx) => tx.emailMessage.findMany({ where: { tenantId: u.tenantId } }));
    expect(crm).toHaveLength(1);
    expect(crm[0]).toMatchObject({ contactId, direction: 'INBOUND', providerMessageId: 'q1@client.test' });
    const events = await asTenant(u.tenantId, (tx) => tx.domainEvent.findMany({ where: { tenantId: u.tenantId, type: 'email.received' } }));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ entityType: 'contact', entityId: contactId });
    // A second sync adds nothing.
    expect((await http.post('/mail/sync', {}).expect(200)).body.newMessages).toBe(0);
  });

  it('opens an email safely: cleaned HTML in a sandboxed page, attachments on demand', async () => {
    const news = (await list('INBOX')).items.find((m) => m.subject === 'Weekly offers')!;
    const d = (await http.get(`/mail/messages/${news.id}`).expect(200)).body;
    expect(d.bodyHtml).not.toMatch(/script|onclick/i);
    expect(d.hasRemoteImages).toBe(true);
    const page = await http.get(`/mail/messages/${news.id}/body`).expect(200);
    expect(page.headers['content-security-policy']).toMatch(/sandbox/);
    expect(page.headers['content-security-policy']).toMatch(/img-src data:;/);
    expect(page.text).not.toMatch(/<script/i);
    const withImages = await http.get(`/mail/messages/${news.id}/body?images=1`).expect(200);
    expect(withImages.headers['content-security-policy']).toMatch(/img-src data: https: http:/);
    const quote = (await list('INBOX')).items.find((m) => m.subject.startsWith('Quote'))!;
    const qd = (await http.get(`/mail/messages/${quote.id}`).expect(200)).body;
    expect(qd.bodyText).toContain('send the quote');
    expect(qd.attachments).toEqual([expect.objectContaining({ filename: 'brief.txt', size: 11 })]);
    const file = await http.get(`/mail/messages/${quote.id}/attachments/${qd.attachments[0].index}`).expect(200);
    expect(file.headers['content-disposition']).toMatch(/brief\.txt/);
    expect(file.text).toBe('study brief');
  });

  it('marks read and flagged on the server, and picks up changes made in another mail app', async () => {
    const quote = (await list('INBOX')).items.find((m) => m.subject.startsWith('Quote'))!;
    const row = (await http.patch(`/mail/messages/${quote.id}`, { seen: true, flagged: true }).expect(200)).body;
    expect(row).toMatchObject({ seen: true, flagged: true });
    const server = imap.folders.get('INBOX')!.messages.find((m) => m.uid === 1)!;
    expect([...server.flags]).toEqual(expect.arrayContaining(['\\Seen', '\\Flagged']));
    // Outlook on a phone marks it unread and deletes the newsletter.
    server.flags.delete('\\Seen');
    imap.folders.get('INBOX')!.messages.splice(1, 1);
    await http.post('/mail/sync', {}).expect(200);
    const after = await list('INBOX');
    expect(after.items).toHaveLength(1);
    expect(after.items[0]).toMatchObject({ seen: false, flagged: true });
    expect((await list('INBOX', '&filter=flagged')).items).toHaveLength(1);
    expect((await list('INBOX', '&q=panel')).items).toHaveLength(1);
    expect((await list('INBOX', '&q=nothing-like-this')).items).toHaveLength(0);
  });

  it('composes with an attachment over SMTP, files a copy in Sent and logs it on the contact', async () => {
    const before = smtp.messages.length;
    const res = (await http.post('/mail/send', {
      to: [BUYER], cc: ['colleague@seller.test'], bcc: ['boss@seller.test'], subject: 'Your quote', body: 'Please find the quote attached.',
      attachments: [{ filename: 'quote.txt', contentType: 'text/plain', content: Buffer.from('total 4,000').toString('base64') }],
    }).expect(200)).body;
    expect(res.savedToSent).toBe(true);
    const sent = smtp.messages.slice(before);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to.sort()).toEqual([BUYER, 'boss@seller.test', 'colleague@seller.test'].sort());
    expect(sent[0]!.raw).toMatch(/^From: "?Rep Example"? <rep@mail\.test>/m);
    expect(sent[0]!.raw).not.toMatch(/^Bcc:/m);
    expect(sent[0]!.raw).toContain('quote.txt');
    expect(smtp.logins).toContain(imap.user);
    // The server has no automatic Sent copy for this preset, so SampForce filed one.
    expect(imap.folders.get('Sent')!.messages).toHaveLength(1);
    const sentList = await list('SENT');
    expect(sentList.items[0]).toMatchObject({ subject: 'Your quote', person: { kind: 'contact', id: contactId } });
    const out = await asTenant(u.tenantId, (tx) => tx.emailMessage.findMany({ where: { tenantId: u.tenantId, direction: 'OUTBOUND' } }));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ contactId, providerMessageId: res.messageId });
    const ev = await asTenant(u.tenantId, (tx) => tx.domainEvent.findMany({ where: { tenantId: u.tenantId, type: 'email.sent' } }));
    expect(ev.some((e) => (e.payload as { source?: string }).source === 'mail')).toBe(true);
  });

  it('replies in the conversation and forwards with the original attachment', async () => {
    const quote = (await list('INBOX')).items.find((m) => m.subject.startsWith('Quote'))!;
    const before = smtp.messages.length;
    await http.post('/mail/send', { to: [BUYER], subject: 'Re: Quote for the panel study', body: 'Sending it today.', inReplyToId: quote.id }).expect(200);
    const reply = smtp.messages[before]!;
    expect(reply.raw).toMatch(/^In-Reply-To: <q1@client\.test>/m);
    expect(reply.raw).toMatch(/^References: <q1@client\.test>/m);
    expect([...imap.folders.get('INBOX')!.messages[0]!.flags]).toContain('\\Answered');
    expect((await list('INBOX')).items[0]!.answered).toBe(true);
    const detail = (await http.get(`/mail/messages/${quote.id}`).expect(200)).body;
    expect(detail.thread.map((t: { subject: string }) => t.subject)).toContain('Re: Quote for the panel study');

    await http.post('/mail/send', { to: ['partner@agency.test'], subject: 'Fwd: Quote for the panel study', body: 'FYI', forwardOfId: quote.id }).expect(200);
    const fwd = smtp.messages[before + 1]!;
    expect(fwd.raw).toContain('brief.txt');
    // Validation: a recipient is needed.
    expect((await http.post('/mail/send', { to: [], subject: 'x', body: 'y' }).expect(400)).body.error.code).toBe('VALIDATION_FAILED');
  });

  it('deletes to Deleted Items, then for good from there; moves between folders', async () => {
    imap.deliver(testMail({ from: 'old@x.test', to: imap.user, subject: 'Delete me', text: 'bye' }));
    await http.post('/mail/sync', {}).expect(200);
    const victim = (await list('INBOX')).items.find((m) => m.subject === 'Delete me')!;
    expect((await http.del(`/mail/messages/${victim.id}`).expect(200)).body).toEqual({ permanently: false });
    expect(imap.folders.get('Trash')!.messages).toHaveLength(1);
    const trashed = (await list('TRASH')).items.find((m) => m.subject === 'Delete me')!;
    expect((await http.del(`/mail/messages/${trashed.id}`).expect(200)).body).toEqual({ permanently: true });
    expect(imap.folders.get('Trash')!.messages).toHaveLength(0);

    const quote = (await list('INBOX')).items.find((m) => m.subject.startsWith('Quote'))!;
    await http.patch(`/mail/messages/${quote.id}`, { folderId: await folderId('ARCHIVE') }).expect(200);
    expect(imap.folders.get('Archive')!.messages).toHaveLength(1);
    expect((await list('ARCHIVE')).items.map((m) => m.subject)).toEqual(['Quote for the panel study']);
    expect((await list('INBOX')).items.find((m) => m.subject.startsWith('Quote'))).toBeUndefined();
  });

  it('fetches the newest 200 of a big folder first and older mail on request', async () => {
    for (let i = 0; i < 215; i++) imap.deliver(testMail({ from: 'bulk@x.test', to: imap.user, subject: `Bulk ${i}`, text: `n ${i}`, date: new Date(Date.UTC(2025, 0, 1, 0, i)) }), { folder: 'Drafts', flags: ['\\Seen'] });
    const drafts = await folderId('DRAFTS');
    await http.post('/mail/sync', { folderId: drafts }).expect(200);
    let f = (await folders()).find((x) => x.id === drafts)!;
    expect(f).toMatchObject({ total: 215, complete: false });
    expect(await asTenant(u.tenantId, (tx) => tx.mailMessage.count({ where: { folderId: drafts } }))).toBe(200);
    const older = (await http.post(`/mail/folders/${drafts}/older`).expect(200)).body;
    expect(older.newMessages).toBe(15);
    f = (await folders()).find((x) => x.id === drafts)!;
    expect(f.complete).toBe(true);
    const page = (await http.get(`/mail/messages?folderId=${drafts}&limit=50`).expect(200)).body;
    expect(page.items).toHaveLength(50);
    expect(page.items[0].subject).toBe('Bulk 214');
    const next = (await http.get(`/mail/messages?folderId=${drafts}&limit=50&cursor=${encodeURIComponent(page.nextCursor)}`).expect(200)).body;
    expect(next.items[0].subject).toBe('Bulk 164');
  });

  it('marks a whole folder read and keeps checking for new mail in the background', async () => {
    imap.deliver(testMail({ from: `Bea Buyer <${BUYER}>`, to: imap.user, subject: 'One more thing', text: 'And the timeline?' }));
    await asTenant(u.tenantId, (tx) => tx.integrationConnection.updateMany({ where: { tenantId: u.tenantId, provider: 'IMAP' }, data: { nextSyncAt: new Date(Date.now() - 1000) } }));
    expect(await app.get(MailSyncService).syncDue()).toBeGreaterThanOrEqual(1);
    const inbox = await list('INBOX');
    expect(inbox.items.map((m) => m.subject)).toContain('One more thing');
    await http.post(`/mail/folders/${await folderId('INBOX')}/read-all`).expect(200);
    expect((await list('INBOX', '&filter=unread')).items).toHaveLength(0);
    expect(imap.folders.get('INBOX')!.messages.every((m) => m.flags.has('\\Seen'))).toBe(true);
  });

  it('finishes a sync that stopped part-way, and two syncs at once never abort the database transaction', async () => {
    // Regression: on MongoDB a duplicate key aborts the whole transaction it happens in. A sync that had saved part of
    // a batch before stopping then failed for good on the next try with "Transaction ... has been aborted", shown as
    // "The IMAP server refused the connection".
    const inboxId = await folderId('INBOX');
    const uids = [0, 1, 2].map((i) => imap.deliver(testMail({ from: i === 1 ? `Bea Buyer <${BUYER}>` : 'team@x.test', to: imap.user, subject: `Part-way ${i}`, text: `m ${i}`, messageId: `partway-${i}@x.test` })));
    // An earlier sync saved the first one but never got as far as moving the folder on.
    await asTenant(u.tenantId, async (tx) => {
      const conn = await tx.integrationConnection.findFirstOrThrow({ where: { tenantId: u.tenantId, provider: 'IMAP' } });
      await tx.mailMessage.create({ data: { tenantId: u.tenantId, connectionId: conn.id, userId: conn.userId!, folderId: inboxId, uid: uids[0]!, threadKey: 'partway-0@x.test', messageId: 'partway-0@x.test', subject: 'Part-way 0', snippet: 'm 0', date: new Date(), fromAddress: 'team@x.test', to: [] as never, cc: [] as never, attachments: [] as never } });
    });
    const conn = await asTenant(u.tenantId, (tx) => tx.integrationConnection.findFirstOrThrow({ where: { tenantId: u.tenantId, provider: 'IMAP' } }));
    const svc = app.get(MailSyncService);
    // Two syncs of the inbox at the same moment, as when the worker's check and the Refresh button overlap.
    const [a, b] = await Promise.all([svc.sync(conn.id, u.tenantId, { trigger: 'manual' }), svc.sync(conn.id, u.tenantId, { trigger: 'manual', folderId: inboxId })]);
    expect(a.newMessages + b.newMessages).toBe(2);
    expect(a.crmEmails + b.crmEmails).toBe(1);
    const rows = await asTenant(u.tenantId, (tx) => tx.mailMessage.findMany({ where: { folderId: inboxId, uid: { in: uids } }, select: { uid: true } }));
    expect(rows.map((r) => r.uid).sort((x, y) => x - y)).toEqual(uids);
    expect(await asTenant(u.tenantId, (tx) => tx.emailMessage.count({ where: { tenantId: u.tenantId, providerMessageId: 'partway-1@x.test' } }))).toBe(1);
    const s = (await http.get('/mail/status').expect(200)).body;
    expect(s.account).toMatchObject({ state: 'CONNECTED' });
    expect(s.account.lastError ?? null).toBeNull();
    expect((await list('INBOX')).items.map((m) => m.subject)).toEqual(expect.arrayContaining(['Part-way 0', 'Part-way 1', 'Part-way 2']));
  });

  it('sends the CRM’s one-off emails through the same mailbox', async () => {
    const before = smtp.messages.length;
    await http.post('/emails/send', { to: BUYER, subject: 'From the contact page', body: 'Hello from SampForce', contactId }).expect(201);
    expect(smtp.messages[before]!.subject).toBe('From the contact page');
    const row = await asTenant(u.tenantId, (tx) => tx.emailMessage.findFirstOrThrow({ where: { tenantId: u.tenantId, subject: 'From the contact page' } }));
    expect(row).toMatchObject({ direction: 'OUTBOUND', contactId });
  });

  it('keeps each person’s mail private, even from admins', async () => {
    const admin = await inviteMember(app, u, 'admin');
    const quote = (await list('ARCHIVE')).items[0]!;
    const other = api(admin);
    expect((await other.get('/mail/status').expect(200)).body.account).toBeNull();
    await other.get(`/mail/messages/${quote.id}`).expect(409);
    // Even with a mailbox of their own, another person's message is not found.
    await other.post('/mail/connect', connectBody()).expect(200);
    await other.get(`/mail/messages/${quote.id}`).expect(404);
    await other.get(`/mail/messages?folderId=${await folderId('INBOX')}`).expect(404);
  });

  it('signs in with Microsoft (XOAUTH2 for IMAP and SMTP) and asks again when the sign-in is refused', async () => {
    const ms = await registerUser(app, 'Outlook Co');
    const h = api(ms);
    const { url } = (await h.post('/mail/microsoft/start', { preset: 'microsoft365', email: imap.user }).expect(200)).body;
    const auth = new URL(url);
    expect(auth.searchParams.get('scope')).toContain('https://outlook.office.com/IMAP.AccessAsUser.All');
    expect(auth.searchParams.get('scope')).toContain('https://outlook.office.com/SMTP.Send');
    expect(auth.searchParams.get('login_hint')).toBe(imap.user);
    expect(auth.searchParams.get('redirect_uri')).toBe('http://localhost:3000/api/v1/integrations/microsoft/callback');
    const state = auth.searchParams.get('state')!;

    // IMAP refuses the token until the fixture accepts Microsoft's tokens: shown on the connect page.
    const refused = await h.get(`/integrations/microsoft/callback?code=good-code&state=${encodeURIComponent(state)}`).expect(302);
    expect(refused.headers.location).toMatch(/\/app\/mail\/connect\?error=imap_failed&message=.*IMAP/);

    // Reading works but the admin left Authenticated SMTP off: connected, with the reason sending is blocked.
    imap.tokenPrefix = 'at-';
    const ok = await h.get(`/integrations/microsoft/callback?code=good-code&state=${encodeURIComponent(state)}`).expect(302);
    expect(ok.headers.location).toBe('http://localhost:3000/app/mail/connect?connected=1&smtp=blocked');
    let s = (await h.get('/mail/status').expect(200)).body;
    expect(s.account).toMatchObject({ email: imap.user, state: 'CONNECTED', settings: { auth: 'microsoft', preset: 'microsoft365' } });
    expect(s.account.settings.smtpError).toMatch(/Authenticated SMTP/);
    // The admin switches it on; the test button confirms.
    smtpAuth.tokenPrefix = 'at-';
    expect((await h.post('/mail/test').expect(200)).body.ok).toBe(true);
    s = (await h.get('/mail/status').expect(200)).body;
    expect(s.account.settings.smtpError).toBeNull();
    await h.post('/mail/sync', {}).expect(200);
    const before = smtp.messages.length;
    const loginsBefore = smtp.logins.length;
    await h.post('/mail/send', { to: ['someone@x.test'], subject: 'Via Microsoft', body: 'hi' }).expect(200);
    expect(smtp.messages.length).toBe(before + 1);
    expect(smtp.logins.slice(loginsBefore)).toContain(`${imap.user}:bearer`);
    // Microsoft files sent mail itself, so SampForce adds no second copy.
    expect(imap.folders.get('Sent')!.messages.filter((m) => m.raw.toString().includes('Via Microsoft'))).toHaveLength(0);

    // A state from another person is refused.
    const { url: url2 } = (await h.post('/mail/microsoft/start', { preset: 'outlook', email: imap.user }).expect(200)).body;
    const st2 = new URL(url2).searchParams.get('state')!;
    const stolen = await http.get(`/integrations/microsoft/callback?code=good-code&state=${encodeURIComponent(st2)}`).expect(302);
    expect(stolen.headers.location).toMatch(/error=oauth_state_invalid/);
  });

  it('signs out: removes the password and synced copies, keeps emails logged on contacts', async () => {
    const crmBefore = await asTenant(u.tenantId, (tx) => tx.emailMessage.count({ where: { tenantId: u.tenantId } }));
    const s = (await http.del('/mail/connection').expect(200)).body;
    expect(s.account).toBeNull();
    const conn = await asTenant(u.tenantId, (tx) => tx.integrationConnection.findFirstOrThrow({ where: { tenantId: u.tenantId, provider: 'IMAP', status: 'DISCONNECTED' } }));
    expect(conn.credentialsEncrypted).toBe('');
    expect(await asTenant(u.tenantId, (tx) => tx.mailMessage.count({ where: { connectionId: conn.id } }))).toBe(0);
    expect(await asTenant(u.tenantId, (tx) => tx.emailMessage.count({ where: { tenantId: u.tenantId } }))).toBe(crmBefore);
  });
});
