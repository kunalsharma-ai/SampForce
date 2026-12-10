import type { INestApplication } from '@nestjs/common';
import type { FirstEmailList } from '@dealflow/types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { providerEnv, type ProviderFixture, startProviderFixture } from './fixtures/provider-fixture';
import { api, asTenant, registerUser, startApp, type TestUser } from './helpers';

const MIN = 60_000;
const DAY = 86_400_000;

/*
 * Emails sent by hand from Outlook (2026-12-09): the Microsoft 365 sync read only the Inbox, so a contact emailed from
 * Outlook stayed in First Email Pending. The sync now reads Sent Items too, with its own cursor, matches the email to
 * the contact by address and marks the first email "Sent via Outlook". SampForce's own sends through Graph come back
 * from Sent Items as well and must be linked, not stored twice. Runs the real Graph adapter against the local fixture.
 */
describe('Outlook Sent Items sync', () => {
  let app: INestApplication;
  let fixture: ProviderFixture;
  let user: TestUser;
  let http: ReturnType<typeof api>;
  const saved: Record<string, string | undefined> = {};
  const ids: Record<string, string> = {};
  const firstEmail = async () => (await http.get('/follow-ups/first-email?scope=mine&tz=UTC').expect(200)).body as FirstEmailList;
  const row = async (contactId: string) => {
    const pending = await firstEmail();
    const sent = (await http.get('/follow-ups/first-email?scope=mine&tz=UTC&status=SENT').expect(200)).body as FirstEmailList;
    return [...pending.rows, ...sent.rows].find((r) => r.contactId === contactId);
  };
  const sync = async () => (await http.post('/integrations/microsoft/sync').expect(200)).body as { emails: number; meetings: number };
  const stored = (contactId: string) => asTenant(user.tenantId, (tx) => tx.emailMessage.findMany({ where: { contactId } }));
  const outlookSent = (id: string, to: string, subject: string, at: number, headers: { name: string; value: string }[] = []) =>
    fixture.state.graphSent.push({
      id,
      conversationId: `conv-${id}`,
      subject,
      bodyPreview: 'Hello from Outlook',
      from: { emailAddress: { address: 'rep@seller.test' } },
      toRecipients: [{ emailAddress: { address: to } }],
      sentDateTime: new Date(at).toISOString(),
      internetMessageHeaders: headers,
    });

  beforeAll(async () => {
    fixture = await startProviderFixture();
    for (const [k, v] of Object.entries(providerEnv(fixture.url))) {
      saved[k] = process.env[k];
      process.env[k] = v;
    }
    app = await startApp();
    user = await registerUser(app, 'Outlook Senders');
    http = api(user);
    const contact = async (firstName: string, email: string) =>
      (await http.post('/contacts', { firstName, lastName: 'Buyer', email }).expect(201)).body.id as string;
    ids.priya = await contact('Priya', 'priya@binary.example');
    ids.omar = await contact('Omar', 'omar@binary.example');
    ids.lena = await contact('Lena', 'lena@binary.example');
    ids.old = await contact('Olga', 'olga@binary.example');
    // An email sent from Outlook 40 days ago, before the 30-day first read: left alone.
    outlookSent('ancient', 'olga@binary.example', 'Long ago', Date.now() - 40 * DAY);
    // Priya was emailed by hand from Outlook before the mailbox was connected (within the first 30 days read).
    outlookSent('manual-1', 'priya@binary.example', 'Introduction from Frequent Research', Date.now() - 3 * DAY);
    // Mail to someone who is not in the CRM never enters it.
    outlookSent('private-1', 'friend@personal.example', 'Dinner?', Date.now() - 2 * DAY);

    const { url } = (await http.post('/integrations/microsoft/connect').expect(200)).body;
    const state = new URL(url).searchParams.get('state')!;
    await http.get(`/integrations/microsoft/callback?code=good-code&state=${encodeURIComponent(state)}`).expect(302);
  });

  afterAll(async () => {
    await app.close();
    await fixture.close();
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it('starts with every contact in First Email Pending', async () => {
    const list = await firstEmail();
    expect(list.counts.PENDING).toBe(4);
    expect((await row(ids.priya!))?.status).toBe('PENDING');
  });

  it('reads Sent Items: an email sent by hand from Outlook takes the contact out of pending, marked Sent via Outlook', async () => {
    expect(await sync()).toEqual({ emails: 1, meetings: 0 });
    // Graph was asked for Sent Items, not only the Inbox.
    expect(fixture.state.requests.some((r) => r.path === '/v1.0/me/mailFolders/sentitems/messages')).toBe(true);

    const priya = await row(ids.priya!);
    expect(priya).toMatchObject({ status: 'SENT', sentSource: 'OUTLOOK' });
    expect(new Date(priya!.sentAt!).getTime()).toBeCloseTo(Date.now() - 3 * DAY, -5);
    const list = await firstEmail();
    expect(list.counts.PENDING).toBe(3);
    expect(list.rows.some((r) => r.contactId === ids.priya)).toBe(false);

    // The email is on Priya's record as an outbound email from the Outlook mailbox.
    const emails = await stored(ids.priya!);
    expect(emails).toHaveLength(1);
    expect(emails[0]).toMatchObject({ direction: 'OUTBOUND', providerMessageId: 'manual-1', toAddresses: ['priya@binary.example'] });
    // Nothing for the 40-day-old email or the private one.
    expect((await row(ids.old!))?.status).toBe('PENDING');
    const all = await asTenant(user.tenantId, (tx) => tx.emailMessage.count({ where: { tenantId: user.tenantId } }));
    expect(all).toBe(1);
  });

  it('does not record the same Outlook email twice when the sync runs again', async () => {
    expect(await sync()).toEqual({ emails: 0, meetings: 0 });
    expect(await sync()).toEqual({ emails: 0, meetings: 0 });
    expect(await stored(ids.priya!)).toHaveLength(1);
    const conn = await asTenant(user.tenantId, (tx) => tx.integrationConnection.findFirstOrThrow({ where: { provider: 'MICROSOFT' } }));
    // The Sent Items cursor moved to the newest sent email; the inbox cursor is separate.
    expect(Number(conn.sentCursor)).toBeGreaterThan(Date.now() - 3 * DAY - MIN);
  });

  it('links an email SampForce sent through Outlook to its copy in Sent Items instead of storing it again', async () => {
    await http.post('/emails/send', { to: 'omar@binary.example', subject: 'Panel quote', body: 'Hi Omar', contactId: ids.omar }).expect(201);
    expect((await row(ids.omar!))).toMatchObject({ status: 'SENT', sentSource: 'SENT' });
    const sentCopy = fixture.state.graphSent.at(-1)!;
    // SampForce put its reference header on the email; Outlook keeps it on the Sent Items copy.
    expect(sentCopy.internetMessageHeaders?.find((h) => h.name === 'X-SampForce-Ref')?.value).toMatch(/^[0-9a-f-]{36}$/);

    expect(await sync()).toEqual({ emails: 0, meetings: 0 });
    const emails = await stored(ids.omar!);
    expect(emails).toHaveLength(1);
    // Now carries Outlook's own id, so later syncs see it as already stored.
    expect(emails[0]!.providerMessageId).toBe(sentCopy.id);
    expect(await sync()).toEqual({ emails: 0, meetings: 0 });
    expect(await stored(ids.omar!)).toHaveLength(1);
  });

  it('links its own send by recipient, subject and time when Outlook drops the reference header', async () => {
    await http.post('/emails/send', { to: 'lena@binary.example', subject: 'Survey panel', body: 'Hi Lena', contactId: ids.lena }).expect(201);
    fixture.state.graphSent.at(-1)!.internetMessageHeaders = [];
    expect(await sync()).toEqual({ emails: 0, meetings: 0 });
    expect(await stored(ids.lena!)).toHaveLength(1);
    // A second, later email by hand from Outlook to Lena is a new email (not her first).
    outlookSent('manual-2', 'lena@binary.example', 'Survey panel', Date.now() + 20 * MIN);
    expect(await sync()).toEqual({ emails: 1, meetings: 0 });
    expect(await stored(ids.lena!)).toHaveLength(2);
    expect((await row(ids.lena!))?.sentSource).toBe('SENT');
  });

  it('keeps Sent Items of one workspace out of another', async () => {
    const other = await registerUser(app, 'Outlook Outsiders');
    expect((await api(other).get('/emails').expect(200)).body).toEqual([]);
  });
});
