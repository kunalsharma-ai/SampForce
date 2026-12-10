import type { INestApplication } from '@nestjs/common';
import type { EmailCampaignAudience, EmailCampaignDetail, EmailCampaignEmailRow, EmailCampaignSender, EmailCampaignTimeline, FirstEmailList, Plan } from '@dealflow/types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CampaignSender } from '../src/email-campaigns/campaign-sender.service';
import { providerEnv, type ProviderFixture, startProviderFixture } from './fixtures/provider-fixture';
import { type SmtpFixture, startSmtpFixture } from './fixtures/smtp-fixture';
import { api, asTenant, registerUser, startApp, type TestUser } from './helpers';

const MIN = 60_000;

/*
 * Email campaigns in batches (ADR 0132), end to end against the local SMTP stand-in and the Microsoft Graph stand-in:
 * audience with exclusions, batch plan (5 x 2 with gaps), launch, the worker sending one email at a time at the
 * planned pace, pause / resume / batch cancel, no duplicate campaigns to one person, first email leaving Fresh,
 * SMTP failures (retry, then failed), the one-click Outlook method, and export.
 */
describe('Email campaigns', () => {
  let app: INestApplication;
  let smtp: SmtpFixture;
  let graph: ProviderFixture;
  let user: TestUser;
  let http: ReturnType<typeof api>;
  let sender: CampaignSender;
  let accountId: string;
  let companyId: string;
  const people: Record<string, string> = {};
  const saved: Record<string, string | undefined> = {};

  const plan = (over: Record<string, unknown> = {}) => ({
    mode: 'size',
    batchSize: 2,
    emailIntervalMin: 2,
    batchIntervalMin: 10,
    startAt: new Date(Date.now() + MIN).toISOString(),
    timezone: 'UTC',
    window: null,
    days: [0, 1, 2, 3, 4, 5, 6],
    dailyLimit: 500,
    hourlyLimit: 100,
    ...over,
  });
  const emails = async (campaignId: string, extra = '') => (await http.get(`/email-campaigns/emails?campaignId=${campaignId}${extra}`).expect(200)).body.rows as EmailCampaignEmailRow[];
  const detail = async (id: string) => (await http.get(`/email-campaigns/${id}`).expect(200)).body as EmailCampaignDetail;
  /** Runs the worker at each due email's planned time, in order, until nothing is due before `until`. */
  const runUntil = async (campaignId: string, until: number) => {
    let sent = 0;
    for (let i = 0; i < 40; i++) {
      const due = (await emails(campaignId)).filter((e) => (e.status === 'SCHEDULED' || e.status === 'RETRY') && e.scheduledAt && Date.parse(e.scheduledAt) <= until);
      if (!due.length) break;
      const at = Math.max(...[Date.now(), Math.min(...due.map((e) => Date.parse(e.scheduledAt!)))]);
      const n = await sender.runDue(25, new Date(at));
      sent += n;
      if (!n) break;
    }
    return sent;
  };

  beforeAll(async () => {
    smtp = await startSmtpFixture(0, { user: 'outreach@seller.test', pass: 'outreach-password' });
    graph = await startProviderFixture();
    for (const [k, v] of Object.entries(providerEnv(graph.url))) {
      saved[k] = process.env[k];
      process.env[k] = v;
    }
    app = await startApp();
    sender = app.get(CampaignSender);
    user = await registerUser(app, 'Campaign Senders');
    http = api(user);
    const conn = (
      await http
        .post('/communication-settings/smtp', { name: 'Outreach', address: 'outreach@seller.test', provider: 'custom', host: '127.0.0.1', port: smtp.port, security: 'none', username: 'outreach@seller.test', password: 'outreach-password' })
        .expect(201)
    ).body;
    accountId = (await http.post('/communication-settings/accounts', { name: 'Outreach', address: 'outreach@seller.test', smtpId: conn.id }).expect(201)).body.id;
    // Sending from a shared account needs the send permission on it, even for the person who set it up (ADR 0116).
    const me = (await http.get('/auth/me').expect(200)).body.user.id as string;
    await http.put(`/communication-settings/accounts/${accountId}/access`, { userId: me, permissions: ['send'] }).expect(200);
    companyId = (await http.post('/companies', { name: 'Binary Labs', industry: 'Market research' }).expect(201)).body.id;
    const add = async (key: string, firstName: string, email: string | null, extra: Record<string, unknown> = {}) => {
      people[key] = (await http.post('/contacts', { firstName, lastName: 'Buyer', ...(email ? { email } : {}), companyId, jobTitle: 'Research Manager', department: 'Research', ...extra }).expect(201)).body.id;
    };
    for (const [i, n] of ['Asha', 'Ben', 'Chen', 'Dina', 'Eli', 'Farah', 'Gus', 'Hana', 'Ivan', 'Jia'].entries()) await add(`p${i}`, n, `${n.toLowerCase()}@binary.example`);
    await add('noEmail', 'Nomail', null);
    await add('invalid', 'Inva', 'inva@binary.example');
    await add('optedOut', 'Opal', 'opal@binary.example');
    await add('unsub', 'Uma', 'uma@binary.example');
    await add('sales', 'Sam', 'sam@binary.example', { department: 'Sales', jobTitle: 'Sales Director' });
    await asTenant(user.tenantId, async (tx) => {
      await tx.contact.update({ where: { id: people.invalid }, data: { emailStatus: 'invalid' } });
      await tx.contact.update({ where: { id: people.optedOut }, data: { marketingConsent: 'OPTED_OUT' } });
      await tx.emailSuppression.create({ data: { tenantId: user.tenantId, email: 'uma@binary.example', reason: 'UNSUBSCRIBED' } });
    });
  });

  afterAll(async () => {
    await app.close();
    await smtp.close();
    await graph.close();
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it('lists the SMTP account as a ready sender with its limits', async () => {
    const senders = (await http.get('/email-campaigns/senders').expect(200)).body as EmailCampaignSender[];
    expect(senders.find((s) => s.id === accountId)).toMatchObject({ kind: 'SMTP', address: 'outreach@seller.test', ready: true });
  });

  it('builds the audience from a company, leaving out people who cannot be emailed, and filters by department', async () => {
    const aud = (await http.post('/email-campaigns/audience', { companyIds: [companyId] }).expect(200)).body as EmailCampaignAudience;
    expect(aud.rows).toHaveLength(15);
    expect(aud.eligible).toBe(11);
    const reason = (id: string) => aud.rows.find((r) => r.contactId === id)?.skipReason;
    expect(reason(people.noEmail!)).toBe('no_email');
    expect(reason(people.invalid!)).toBe('invalid_email');
    expect(reason(people.optedOut!)).toBe('opted_out');
    expect(reason(people.unsub!)).toBe('unsubscribed');
    expect(aud.facets.departments).toEqual(['Research', 'Sales']);
    const research = (await http.post('/email-campaigns/audience', { companyIds: [companyId], departments: ['Research'] }).expect(200)).body as EmailCampaignAudience;
    expect(research.rows.find((r) => r.contactId === people.sales)).toBeUndefined();
    expect(research.eligible).toBe(10);
  });

  it('previews 10 emails as 5 batches of 2, 2 minutes apart with 10 minutes between batches', async () => {
    const p = (await http.post('/email-campaigns/preview', { plan: plan(), count: 10, provider: 'custom' }).expect(200)).body as Plan;
    expect(p.batches.map((b) => b.size)).toEqual([2, 2, 2, 2, 2]);
    const at = p.emails.map((e) => Date.parse(e.at));
    expect(at[1]! - at[0]!).toBe(2 * MIN);
    expect(at[2]! - at[1]!).toBe(10 * MIN);
    const four = (await http.post('/email-campaigns/preview', { plan: plan({ mode: 'manual', sizes: [4, 3, 3] }), count: 10 }).expect(200)).body as Plan;
    expect(four.batches.map((b) => b.size)).toEqual([4, 3, 3]);
    const tooFast = (await http.post('/email-campaigns/preview', { plan: plan({ emailIntervalMin: 0.5 }), count: 10 }).expect(200)).body as Plan;
    expect(tooFast.issues.some((i) => i.level === 'error')).toBe(true);
  });

  let first: EmailCampaignDetail;

  it('creates a draft, sends a test, launches, and the worker sends at the planned pace', async () => {
    const contactIds = [...Array.from({ length: 10 }, (_, i) => people[`p${i}`]!), people.invalid!];
    first = (
      await http
        .post('/email-campaigns', { name: 'December intro', method: 'SMTP', emailAccountId: accountId, subject: 'Hello {{first_name}}', body: 'Hi {{first_name}},\n\nA quick introduction.', contactIds, plan: plan() })
        .expect((r) => { if (r.status !== 201) throw new Error(JSON.stringify(r.body)); })
    ).body;
    expect(first).toMatchObject({ status: 'DRAFT', counts: { total: 11, skipped: 1 } });
    expect(first.plannedPreview?.batches.map((b) => b.size)).toEqual([2, 2, 2, 2, 2]);

    await http.post(`/email-campaigns/${first.id}/test`, { to: 'me@seller.test' }).expect(200);
    expect(smtp.messages.at(-1)).toMatchObject({ subject: '[Test] Hello Asha', to: ['me@seller.test'] });
    smtp.messages.length = 0;

    const launched = (await http.post(`/email-campaigns/${first.id}/launch`).expect(200)).body as EmailCampaignDetail;
    expect(launched.status).toBe('SCHEDULED');
    expect(launched.batches.map((b) => b.size)).toEqual([2, 2, 2, 2, 2]);
    await http.post(`/email-campaigns/${first.id}/launch`).expect(409);
    const rows = (await emails(first.id)).filter((e) => e.status === 'SCHEDULED').sort((a, b) => a.position - b.position);
    const t = rows.map((r) => Date.parse(r.scheduledAt!));
    expect(t[1]! - t[0]!).toBe(2 * MIN);
    expect(t[2]! - t[1]!).toBe(10 * MIN);

    // Nothing is due yet.
    expect(await sender.runDue(25, new Date())).toBe(0);
    // At the first email's time: exactly one goes, and running again at the same moment sends nothing more.
    expect(await sender.runDue(25, new Date(t[0]!))).toBe(1);
    expect(await sender.runDue(25, new Date(t[0]!))).toBe(0);
    // Even when the worker is late, the next email waits for the gap after the last one.
    expect(await sender.runDue(25, new Date(t[0]! + 30_000))).toBe(0);
    expect(await sender.runDue(25, new Date(t[1]!))).toBe(1);
    expect(smtp.messages.map((m) => m.subject)).toEqual(['Hello Asha', 'Hello Ben']);
    const raw = smtp.messages[0]!.raw;
    expect(raw).toMatch(/^Message-ID: <campaign-[0-9a-f-]+@/im);
    expect(raw).toMatch(/^List-Unsubscribe: /im);
    expect(raw).toMatch(/^X-SampForce-Ref: /im);

    const sent = await emails(first.id, '&view=sent');
    expect(sent).toHaveLength(2);
    expect(sent[0]).toMatchObject({ status: 'SENT', sentVia: 'SMTP', batchNo: 1 });
    expect((await detail(first.id)).status).toBe('RUNNING');
  });

  it('moves the emailed people out of First Email Pending as sent in a campaign', async () => {
    const list = (await http.get('/follow-ups/first-email?scope=mine&tz=UTC&status=SENT').expect(200)).body as FirstEmailList;
    const asha = list.rows.find((r) => r.contactId === people.p0);
    expect(asha).toBeTruthy();
    expect(JSON.stringify(asha)).toContain('CAMPAIGN');
    const contact = await asTenant(user.tenantId, (tx) => tx.contact.findUniqueOrThrow({ where: { id: people.p0! } }));
    expect(contact.initialEmailAt).toBeTruthy();
  });

  it('shows one email’s timeline', async () => {
    const [row] = await emails(first.id, '&view=sent');
    const tl = (await http.get(`/email-campaigns/emails/${row!.id}/timeline`).expect(200)).body as EmailCampaignTimeline;
    expect(tl.subject).toMatch(/^Hello /);
    expect(tl.events.map((e) => e.type)).toEqual(expect.arrayContaining(['sending', 'sent']));
  });

  it('pauses and resumes without a burst, and pauses or cancels one batch', async () => {
    await http.post(`/email-campaigns/${first.id}/pause`).expect(200);
    expect(await sender.runDue(25, new Date(Date.now() + 2 * 60 * MIN))).toBe(0);
    const resumed = (await http.post(`/email-campaigns/${first.id}/resume`).expect(200)).body as EmailCampaignDetail;
    expect(resumed.status).toBe('RUNNING');
    const left = (await emails(first.id)).filter((e) => e.status === 'SCHEDULED').sort((a, b) => Date.parse(a.scheduledAt!) - Date.parse(b.scheduledAt!));
    expect(left).toHaveLength(8);
    // Re-planned from now with the same gaps: never two emails closer than 2 minutes.
    for (let i = 1; i < left.length; i++) expect(Date.parse(left[i]!.scheduledAt!) - Date.parse(left[i - 1]!.scheduledAt!)).toBeGreaterThanOrEqual(2 * MIN);

    await http.post(`/email-campaigns/${first.id}/batches/5`, { action: 'cancel' }).expect(200);
    await http.post(`/email-campaigns/${first.id}/batches/4`, { action: 'pause' }).expect(200);
    const d = await detail(first.id);
    expect(d.batches.find((b) => b.no === 5)?.state).toBe('CANCELLED');
    expect(d.batches.find((b) => b.no === 4)?.state).toBe('PAUSED');

    const sent = await runUntil(first.id, Date.now() + 24 * 60 * MIN);
    expect(sent).toBe(4);
    const all = await emails(first.id, '&limit=100');
    expect(all.filter((e) => e.status === 'SENT')).toHaveLength(6);
    expect(all.filter((e) => e.batchNo === 4).map((e) => e.status)).toEqual(['PAUSED', 'PAUSED']);
    // No one got the campaign twice.
    const to = smtp.messages.flatMap((m) => m.to);
    expect(new Set(to).size).toBe(to.length);

    await http.post(`/email-campaigns/${first.id}/batches/4`, { action: 'resume' }).expect(200);
    expect(await runUntil(first.id, Date.now() + 24 * 60 * MIN)).toBe(2);
    const done = await detail(first.id);
    expect(done.status).toBe('COMPLETED');
    expect(done.counts).toMatchObject({ sent: 8, cancelled: 2, skipped: 1 });
  });

  it('leaves out people already in another campaign', async () => {
    const aud = (await http.post('/email-campaigns/audience', { contactIds: [people.p0!, people.sales!] }).expect(200)).body as EmailCampaignAudience;
    const asha = aud.rows.find((r) => r.contactId === people.p0);
    expect(asha?.skipReason).toBe('already_emailed');
    expect(asha?.previous[0]).toMatchObject({ name: 'December intro' });
    expect(aud.rows.find((r) => r.contactId === people.sales)?.skipReason).toBeNull();
  });

  it('stops before launch when a merge field has no value', async () => {
    const c = (
      await http
        .post('/email-campaigns', { name: 'Needs a field', method: 'SMTP', emailAccountId: accountId, subject: 'Hi {{first_name}}', body: 'About {{custom.budget_line}}', contactIds: [people.sales!], plan: plan() })
        .expect(201)
    ).body as EmailCampaignDetail;
    const res = await http.post(`/email-campaigns/${c.id}/launch`).expect(409);
    expect(res.body.error.code).toBe('MERGE_MISSING');
    await http.del(`/email-campaigns/${c.id}`).expect(204);
  });

  it('tries again after a temporary failure, then marks the email failed', async () => {
    const c = (
      await http
        .post('/email-campaigns', { name: 'Server down', method: 'SMTP', emailAccountId: accountId, subject: 'Hi {{first_name}}', body: 'Hello', contactIds: [people.sales!], plan: plan(), safety: { maxRetries: 1, retryDelayMin: 1 } })
        .expect(201)
    ).body as EmailCampaignDetail;
    await http.post(`/email-campaigns/${c.id}/launch`).expect(200);
    const port = smtp.port;
    await smtp.close();
    const [row] = await emails(c.id);
    expect(await sender.runDue(25, new Date(Date.parse(row!.scheduledAt!)))).toBe(0);
    const retry = (await emails(c.id))[0]!;
    expect(retry.status).toBe('RETRY');
    expect(retry.lastError).toBeTruthy();
    expect(await sender.runDue(25, new Date(Date.parse(retry.scheduledAt!)))).toBe(0);
    const failed = (await emails(c.id))[0]!;
    expect(failed.status).toBe('FAILED');
    expect(failed.attempts).toBe(2);
    smtp = await startSmtpFixture(port, { user: 'outreach@seller.test', pass: 'outreach-password' });
    // Send it again by hand once the server is back.
    await http.post(`/email-campaigns/emails/${failed.id}/retry`).expect(200);
    const again = (await emails(c.id))[0]!;
    expect(again.status).toBe('RETRY');
    await sender.runDue(25, new Date(Math.max(Date.now(), Date.parse(again.scheduledAt!))));
    expect((await emails(c.id))[0]!.status).toBe('SENT');
  });

  it('sends with one click through Outlook, shown as Sent via Outlook, and the Sent Items copy is not stored twice', async () => {
    const { url } = (await http.post('/integrations/microsoft/connect').expect(200)).body;
    const state = new URL(url).searchParams.get('state')!;
    await http.get(`/integrations/microsoft/callback?code=good-code&state=${encodeURIComponent(state)}`).expect(302);
    const senders = (await http.get('/email-campaigns/senders').expect(200)).body as EmailCampaignSender[];
    const outlook = senders.find((s) => s.kind === 'MAILBOX');
    expect(outlook).toMatchObject({ ready: true, provider: 'microsoft365' });
    const c = (
      await http
        .post('/email-campaigns', { name: 'Outlook intro', method: 'MAILBOX', emailAccountId: outlook!.id, subject: 'Hi {{first_name}}', body: 'Hello from Outlook', contactIds: [people.p0!], plan: plan(), safety: { allowRepeat: true } })
        .expect(201)
    ).body as EmailCampaignDetail;
    expect(c.counts.skipped).toBe(0);
    await http.post(`/email-campaigns/${c.id}/launch`).expect(200);
    const [row] = await emails(c.id);
    expect(await sender.runDue(25, new Date(Date.parse(row!.scheduledAt!)))).toBe(1);
    expect((await emails(c.id))[0]).toMatchObject({ status: 'SENT', sentVia: 'OUTLOOK' });
    expect(graph.state.graphSent.at(-1)).toMatchObject({ subject: 'Hi Asha' });
    const before = await asTenant(user.tenantId, (tx) => tx.emailMessage.count({ where: { contactId: people.p0! } }));
    await http.post('/integrations/microsoft/sync').expect(200);
    const after = await asTenant(user.tenantId, (tx) => tx.emailMessage.count({ where: { contactId: people.p0! } }));
    expect(after).toBe(before);
  });

  it('exports the campaign emails to Excel and CSV', async () => {
    const csv = await http.get(`/email-campaigns/emails/export?campaignId=${first.id}&format=csv`).expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text.split('\n')[0]).toContain('Campaign');
    expect(csv.text).toContain('asha@binary.example');
    const xlsx = await http.get(`/email-campaigns/emails/export?campaignId=${first.id}&format=xlsx`).buffer(true).expect(200);
    expect(xlsx.headers['content-type']).toContain('spreadsheetml');
  });

  it('shows the dashboard numbers and keeps Campaign Settings for managers', async () => {
    const o = (await http.get('/email-campaigns/overview?tz=UTC').expect(200)).body;
    expect(o.campaigns.completed).toBeGreaterThanOrEqual(1);
    expect(o.emails.sent).toBeGreaterThanOrEqual(10);
    const s = (await http.get('/email-campaigns/settings').expect(200)).body;
    const changed = (await http.put('/email-campaigns/settings', { ...s, emailIntervalMin: 3, holidays: ['2026-12-25'] }).expect(200)).body;
    expect(changed).toMatchObject({ emailIntervalMin: 3, holidays: ['2026-12-25'] });
  });
});
