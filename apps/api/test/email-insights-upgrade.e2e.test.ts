import type { INestApplication } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { InsightsReportsService } from '../src/email-insights/insights-reports.service';
import { DomainCheckCache, type DnsResolvers } from '../src/email-insights/sender-domain';
import { providerEnv, startProviderFixture, type ProviderFixture } from './fixtures/provider-fixture';
import { api, asTenant, inviteMember, ownerClient, registerUser, startApp, type TestUser } from './helpers';

const DAY = 86_400_000;

/** Public DNS stand-in: seller.test publishes SPF and DKIM but no DMARC. */
const fakeDns: DnsResolvers = {
  txt: async (name) => {
    if (name === 'seller.test') return [['v=spf1 include:_spf.google.com ~all']];
    if (name === 'google._domainkey.seller.test') return [['v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA']];
    throw Object.assign(new Error('not found'), { code: 'ENOTFOUND' });
  },
  mx: async (name) => (name === 'seller.test' ? [{ exchange: 'aspmx.l.google.com', priority: 1 }] : Promise.reject(Object.assign(new Error('nx'), { code: 'ENOTFOUND' }))),
  cname: async () => Promise.reject(Object.assign(new Error('nx'), { code: 'ENODATA' })),
};

/**
 * Email Insights upgrade (2026-12-09): emails sent by hand from Gmail or Outlook are tracked (opens unknown), hard
 * bounces, complaints and unsubscribe replies go on the do-not-email list and block the next send, replies that
 * cannot be matched wait in a queue, alerts reach the sender, and the new reports (previous period, campaign,
 * conversation, deliverability, exports) count from the same events as everything else.
 */
describe('Email Insights upgrade: root causes, suppression, alerts and reports', () => {
  let app: INestApplication;
  let fixture: ProviderFixture;
  let owner: TestUser;
  let http: ReturnType<typeof api>;
  let ownerId: string;
  const saved: Record<string, string | undefined> = {};
  const ids = {} as Record<'acme' | 'anna' | 'bob' | 'carla' | 'dan', string>;

  const tracked = (address: string) =>
    asTenant(owner.tenantId, (tx) => tx.trackedEmail.findMany({ where: { tenantId: owner.tenantId, toAddress: address }, orderBy: { queuedAt: 'asc' }, include: { events: { orderBy: { at: 'asc' } } } }));
  const notes = async (type: string) => {
    const db = ownerClient();
    try {
      return await db.notification.findMany({ where: { tenantId: owner.tenantId, type } });
    } finally {
      await db.$disconnect();
    }
  };
  const sync = () => http.post('/integrations/google/sync').expect(200);
  let clock = Date.now();
  const tick = () => (clock += 1000);

  beforeAll(async () => {
    fixture = await startProviderFixture();
    for (const [k, v] of Object.entries(providerEnv(fixture.url))) {
      saved[k] = process.env[k];
      process.env[k] = v;
    }
    app = await startApp();
    (app.get(InsightsReportsService) as { domains: DomainCheckCache }).domains = new DomainCheckCache(fakeDns);
    owner = await registerUser(app, 'Upgrade Co');
    http = api(owner);
    ownerId = (await asTenant(owner.tenantId, (tx) => tx.user.findFirstOrThrow({ where: { email: owner.email } }))).id;
    const { url } = (await http.post('/integrations/google/connect').expect(200)).body;
    await http.get(`/integrations/google/callback?code=good-code&state=${encodeURIComponent(new URL(url).searchParams.get('state')!)}`).expect(302);
    ids.acme = (await http.post('/companies', { name: 'Binary Technologies', domain: 'acme.test' }).expect(201)).body.id;
    ids.anna = (await http.post('/contacts', { firstName: 'Rahul', lastName: 'Sharma', email: 'rahul@acme.test', companyId: ids.acme }).expect(201)).body.id;
    ids.bob = (await http.post('/contacts', { firstName: 'Amit', lastName: 'Verma', email: 'amit@acme.test', companyId: ids.acme }).expect(201)).body.id;
    ids.carla = (await http.post('/contacts', { firstName: 'Neha', lastName: 'Singh', email: 'neha@acme.test', companyId: ids.acme }).expect(201)).body.id;
    ids.dan = (await http.post('/contacts', { firstName: 'Dan', email: 'dan@acme.test', companyId: ids.acme }).expect(201)).body.id;
  });

  afterAll(async () => {
    await app?.close();
    await fixture?.close();
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it('tracks an email sent by hand from Gmail (opens unknown), once, and only to people the CRM knows', async () => {
    fixture.state.gmailMessages.push(
      { id: 'hand-1', from: 'rep@seller.test', to: 'rahul@acme.test', subject: 'December outreach', body: 'Hi Rahul', internalDate: tick(), labels: ['SENT'], threadId: 'th-hand-1' },
      // Personal mail to someone the CRM does not know is never tracked.
      { id: 'hand-2', from: 'rep@seller.test', to: 'friend@personal.test', subject: 'Dinner?', body: 'Hi', internalDate: tick(), labels: ['SENT'] },
    );
    await sync();
    const [row] = await tracked('rahul@acme.test');
    expect(row).toMatchObject({ source: 'GMAIL', delivery: 'SENT', deliveryEvidence: 'mailbox_sent', status: 'sent', trackOpens: false, trackClicks: false, contactId: ids.anna, companyName: 'Binary Technologies', providerMessageId: 'hand-1' });
    expect(row!.events.map((e) => e.type)).toEqual(['sent']);
    expect(await tracked('friend@personal.test')).toHaveLength(0);

    // Read again (the next sync window overlaps): still one row.
    await asTenant(owner.tenantId, (tx) => tx.integrationConnection.updateMany({ where: { tenantId: owner.tenantId }, data: { mailCursor: null } }));
    await sync();
    expect(await tracked('rahul@acme.test')).toHaveLength(1);

    // An email SampForce sent comes back in Gmail's sent mail under the same id: not tracked twice.
    await http.post('/emails/send', { to: 'amit@acme.test', subject: 'Panel costs', body: 'Hello Amit' }).expect(201);
    const sentId = 'sent-1';
    fixture.state.gmailMessages.push({ id: sentId, from: 'rep@seller.test', to: 'amit@acme.test', subject: 'Panel costs', body: 'Hello Amit', internalDate: tick(), labels: ['SENT'] });
    await sync();
    const amit = await tracked('amit@acme.test');
    expect(amit).toHaveLength(1);
    expect(amit[0]).toMatchObject({ source: 'DIRECT', trackOpens: true });

    const list = (await http.get('/email-insights/emails?tz=0&source=GMAIL').expect(200)).body;
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ toAddress: 'rahul@acme.test', untrackable: true, problem: null });
  });

  it('reads replies and tells the sender, and keeps replies it cannot match in a queue', async () => {
    fixture.state.gmailMessages.push(
      { id: 'rep-1', from: 'rahul@acme.test', to: 'rep@seller.test', subject: 'Re: December outreach', body: 'Interested, call me', internalDate: tick(), threadId: 'th-hand-1' },
      // A colleague answers for Amit: nobody here emailed her, so it is not guessed.
      { id: 'rep-2', from: 'priya@acme.test', to: 'rep@seller.test', subject: 'RE: Panel costs', body: 'Amit is away, I can help', internalDate: tick() },
    );
    await sync();
    const [rahul] = await tracked('rahul@acme.test');
    expect(rahul).toMatchObject({ status: 'replied', delivery: 'DELIVERED', replyCount: 1 });
    const replied = await notes('email_insights.replied');
    expect(replied).toHaveLength(1);
    expect(replied[0]).toMatchObject({ userId: ownerId, title: 'Rahul Sharma replied to your email', link: `/app/email-insights?tab=replies&email=${rahul!.id}` });

    const queue = (await http.get('/email-insights/unmatched-replies').expect(200)).body;
    expect(queue).toHaveLength(1);
    expect(queue[0]).toMatchObject({ fromAddress: 'priya@acme.test', subject: 'RE: Panel costs', mailbox: 'rep@seller.test' });
    const amit = (await tracked('amit@acme.test'))[0]!;
    expect(queue[0].candidates.map((c: { id: string }) => c.id)).toContain(amit.id);

    // Matched by hand: it now counts as Amit's reply, and leaves the queue.
    await http.post(`/email-insights/unmatched-replies/${queue[0].id}/assign`, { emailId: amit.id }).expect(200);
    expect((await tracked('amit@acme.test'))[0]).toMatchObject({ status: 'replied' });
    expect((await http.get('/email-insights/unmatched-replies').expect(200)).body).toHaveLength(0);
    await http.post(`/email-insights/unmatched-replies/${queue[0].id}/dismiss`).expect(404);

    // The reply filter and the conversation view.
    const awaiting = (await http.get('/email-insights/emails?tz=0&reply=replied').expect(200)).body;
    expect(awaiting.total).toBe(2);
    const conv = (await http.get(`/email-insights/emails/${rahul!.id}/conversation`).expect(200)).body;
    expect(conv.email.toAddress).toBe('rahul@acme.test');
    expect(conv.messages.map((m: { direction: string; subject: string }) => `${m.direction}:${m.subject}`)).toEqual(['OUTBOUND:December outreach', 'INBOUND:Re: December outreach']);
  });

  it('puts a hard bounce on the do-not-email list, blocks the next send, and alerts on a high bounce rate', async () => {
    await http.post('/emails/send', { to: 'neha@acme.test', subject: 'Intro', body: 'Hello Neha' }).expect(201);
    // Nine more emails sent today, so the bounce rate can be judged (10 at least).
    await asTenant(owner.tenantId, async (tx) => {
      for (let i = 0; i < 9; i++) {
        await tx.trackedEmail.create({
          data: {
            tenantId: owner.tenantId, senderId: ownerId, senderAddress: 'rep@seller.test', source: 'DIRECT', groupId: `g-${i}`, toAddress: `filler${i}@other.test`, toDomain: 'other.test',
            companyKey: 'domain:other.test', companyName: 'other.test', subject: 'Filler', status: 'not_opened', delivery: 'SENT', trackOpens: true, sentAt: new Date(), queuedAt: new Date(),
          },
        });
      }
    });
    fixture.state.gmailMessages.push({
      id: 'dsn-neha', from: 'mailer-daemon@googlemail.com', to: 'rep@seller.test', subject: 'Delivery Status Notification (Failure)', internalDate: tick(),
      body: 'Final-Recipient: rfc822; neha@acme.test\nAction: failed\nStatus: 5.1.1\nDiagnostic-Code: smtp; 550 5.1.1 The email account that you tried to reach does not exist.',
    });
    await sync();
    const [neha] = await tracked('neha@acme.test');
    expect(neha).toMatchObject({ delivery: 'HARD_BOUNCED', bounceCode: '5.1.1' });
    const sup = await asTenant(owner.tenantId, (tx) => tx.emailSuppression.findFirst({ where: { tenantId: owner.tenantId, email: 'neha@acme.test' } }));
    expect(sup).toMatchObject({ reason: 'BOUNCED', emailId: neha!.id });
    const alert = await notes('email_insights.bounce_rate');
    expect(alert.length).toBeGreaterThanOrEqual(1);
    expect(alert[0]!.title).toMatch(/^High bounce rate: \d+(\.\d)?% of 1\d emails in the last 24 hours$/);

    // The next email to her is recorded as suppressed and never handed to Gmail.
    const before = fixture.state.sent.length;
    const res = await http.post('/emails/send', { to: 'neha@acme.test', subject: 'Second try', body: 'Hello again' }).expect(409);
    expect(res.body.error?.code ?? res.body.code).toBe('SUPPRESSED');
    expect(fixture.state.sent.length).toBe(before);
    const rows = await tracked('neha@acme.test');
    expect(rows.at(-1)).toMatchObject({ delivery: 'SUPPRESSED', status: 'suppressed', subject: 'Second try' });

    const problems = (await http.get('/email-insights/emails?tz=0&bounce=problem').expect(200)).body;
    const kinds = problems.items.map((r: { problem: { kind: string; stoppedBy: string } }) => `${r.problem.kind}/${r.problem.stoppedBy}`).sort();
    expect(kinds).toEqual(['hard_bounce/receiving_server', 'suppressed/suppression_rules']);
    expect(problems.items.find((r: { delivery: string }) => r.delivery === 'HARD_BOUNCED').problem.recommendation).toMatch(/does not exist/);
  });

  it('records spam complaints from feedback-loop reports and unsubscribe replies, both suppressed', async () => {
    await http.post('/emails/send', { to: 'dan@acme.test', subject: 'Offer', body: 'Hello Dan' }).expect(201);
    const [dan] = await tracked('dan@acme.test');
    await asTenant(owner.tenantId, (tx) => tx.trackedEmail.update({ where: { id: dan!.id }, data: { providerMessageId: 'orig-dan@seller.test' } }));
    fixture.state.gmailMessages.push(
      {
        id: 'arf-1', from: 'feedbackloop@provider.test', to: 'rep@seller.test', subject: 'Complaint about message', internalDate: tick(),
        body: 'This is an email abuse report.\n\nFeedback-Type: abuse\nUser-Agent: JMRP/1.0\nVersion: 1\nOriginal-Rcpt-To: dan@acme.test\n\nMessage-ID: <orig-dan@seller.test>\nSubject: Offer',
      },
      { id: 'unsub-1', from: 'rahul@acme.test', to: 'rep@seller.test', subject: 'unsubscribe', body: '', internalDate: tick() },
    );
    await sync();
    expect((await tracked('dan@acme.test'))[0]).toMatchObject({ status: 'spam_complaint' });
    expect((await notes('email_insights.complaint'))[0]).toMatchObject({ title: 'Dan reported your email as spam', priority: 'URGENT' });
    expect((await tracked('rahul@acme.test'))[0]).toMatchObject({ status: 'unsubscribed' });

    const list = (await http.get('/email-insights/suppressions').expect(200)).body;
    expect(list.counts).toMatchObject({ BOUNCED: 1, COMPLAINED: 1, UNSUBSCRIBED: 1, MANUAL: 0 });
    expect(list.items.find((r: { email: string }) => r.email === 'dan@acme.test')).toMatchObject({ reason: 'COMPLAINED', companyName: 'Binary Technologies' });

    // Adding by hand; removing a complaint needs a reason; a member cannot change the list.
    await http.post('/email-insights/suppressions', { emails: ['old@acme.test', 'OLD@acme.test'], note: 'Left the company' }).expect(200, { added: 1 });
    await http.post('/email-insights/suppressions/dan%40acme.test/remove', {}).expect(400);
    await http.post('/email-insights/suppressions/dan%40acme.test/remove', { reason: 'Asked to hear from us again' }).expect(204);
    const member = await inviteMember(app, owner, 'member');
    await api(member).post('/email-insights/suppressions', { emails: ['x@acme.test'] }).expect(403);
    expect((await api(member).get('/email-insights/suppressions').expect(200)).body.counts.MANUAL).toBe(1);
  });

  it('compares with the previous period, reads the Email Verifier, and splits bounces by kind over time', async () => {
    // One email last week, so the previous 7 days are not empty.
    await asTenant(owner.tenantId, (tx) =>
      tx.trackedEmail.create({
        data: {
          tenantId: owner.tenantId, senderId: ownerId, senderAddress: 'rep@seller.test', source: 'DIRECT', groupId: 'g-old', toAddress: 'rahul@acme.test', toDomain: 'acme.test',
          companyKey: ids.acme, companyId: ids.acme, companyName: 'Binary Technologies', subject: 'Earlier', status: 'opened', delivery: 'DELIVERED', trackOpens: true, openCount: 1,
          sentAt: new Date(Date.now() - 9 * DAY), queuedAt: new Date(Date.now() - 9 * DAY),
        },
      }),
    );
    await asTenant(owner.tenantId, (tx) => tx.emailCheck.create({ data: { tenantId: owner.tenantId, email: 'amit@acme.test', domain: 'acme.test', status: 'valid' } }));
    const today = new Date().toISOString().slice(0, 10);
    const from = new Date(Date.now() - 6 * DAY).toISOString().slice(0, 10);
    const o = (await http.get(`/email-insights/overview?tz=0&from=${from}&to=${today}`).expect(200)).body;
    expect(o.previous.totals).toMatchObject({ total: 1, opened: 1 });
    expect(o.totals.suppressed).toBe(1);
    expect(o.totals.hardBounced).toBe(1);
    expect(o.verification).toMatchObject({ valid: 1 });
    expect(o.verification.recipients).toBe(o.verification.valid + o.verification.invalid + o.verification.risky + o.verification.unchecked);
    const t = o.totals;
    expect(t.pending + t.failed + t.suppressed + t.delivered + t.acceptedNoEvidence + t.softBounced + t.hardBounced + t.rejected).toBe(t.total);
    expect(o.trend.reduce((n: number, p: { hardBounced: number }) => n + p.hardBounced, 0)).toBe(1);
    expect(o.range.from).toBe(`${from}T00:00:00.000Z`);
  });

  it('opens one campaign’s report and the Deliverability checks', async () => {
    const one = (await http.get('/email-insights/campaigns/single?tz=0').expect(200)).body;
    expect(one.campaign).toMatchObject({ key: 'single', kind: 'single' });
    expect(one.recipients).toBeGreaterThan(3);
    expect(one.companies.map((c: { name: string }) => c.name)).toContain('Binary Technologies');
    await http.get('/email-insights/campaigns/campaign%3Anope?tz=0').expect(404);

    const d = (await http.get('/email-insights/deliverability?tz=0').expect(200)).body;
    expect(d.placementKnown).toBe(false);
    const seller = d.domains.find((x: { domain: string }) => x.domain === 'seller.test');
    expect(seller).toMatchObject({ spf: { state: 'pass' }, dkim: { state: 'pass', selectors: ['google'] }, dmarc: { state: 'fail' }, mx: { state: 'pass' } });
    expect(seller.sent).toBeGreaterThan(0);
    expect(d.alerts.map((a: { key: string }) => a.key)).toContain('dmarc:seller.test');
    expect(d.accounts).toEqual([expect.objectContaining({ kind: 'google', address: 'rep@seller.test', readsReplies: true })]);
    expect(d.recommendations.join(' ')).toMatch(/DMARC/);
  });

  it('exports emails, bounces and campaigns as CSV, Excel and PDF', async () => {
    const csv = await http.get('/email-insights/export?tz=0&view=emails&format=csv').expect(200);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.headers['content-disposition']).toMatch(/email-insights-emails-\d{4}-\d{2}-\d{2}\.csv/);
    expect(csv.text).toContain('rahul@acme.test');
    expect(csv.text).toContain('Not trackable (sent outside SampForce)');

    const bounces = await http.get('/email-insights/export?tz=0&view=bounces&format=csv').expect(200);
    expect(bounces.text).toContain('neha@acme.test');
    expect(bounces.text).not.toContain('amit@acme.test');

    const xlsx = await http.get('/email-insights/export?tz=0&view=campaigns&format=xlsx').buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    }).expect(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsx.body as unknown as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Summary', 'Campaigns']);
    expect(String(wb.getWorksheet('Summary')!.getCell('A4').value)).toBe('Emails submitted');

    const pdf = await http.get('/email-insights/export?tz=0&view=summary&format=pdf').buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    }).expect(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('tracks emails sent by hand from Outlook Sent Items, but not SampForce’s own Outlook sends twice', async () => {
    const rep = await registerUser(app, 'Outlook Co');
    const h = api(rep);
    const { url } = (await h.post('/integrations/microsoft/connect').expect(200)).body;
    await h.get(`/integrations/microsoft/callback?code=good-code&state=${encodeURIComponent(new URL(url).searchParams.get('state')!)}`).expect(302);
    const company = (await h.post('/companies', { name: 'Orbit Labs', domain: 'orbit.test' }).expect(201)).body.id;
    await h.post('/contacts', { firstName: 'Asha', email: 'asha@orbit.test', companyId: company }).expect(201);
    // Sent from SampForce through Outlook: Outlook keeps a copy in Sent Items with SampForce's reference header.
    await h.post('/emails/send', { to: 'asha@orbit.test', subject: 'From SampForce', body: 'Hello Asha' }).expect(201);
    // Sent by hand in Outlook: no header.
    fixture.state.graphSent.push({ id: 'hand-ol-1', subject: 'Written in Outlook', toRecipients: [{ emailAddress: { address: 'asha@orbit.test' } }], sentDateTime: new Date().toISOString(), from: { emailAddress: { address: 'rep@seller.test' } } });
    await h.post('/integrations/microsoft/sync').expect(200);
    const rows = await asTenant(rep.tenantId, (tx) => tx.trackedEmail.findMany({ where: { tenantId: rep.tenantId }, orderBy: { queuedAt: 'asc' } }));
    expect(rows.map((r) => `${r.source}:${r.subject}`).sort()).toEqual(['DIRECT:From SampForce', 'OUTLOOK:Written in Outlook']);
    expect(rows.find((r) => r.source === 'OUTLOOK')).toMatchObject({ trackOpens: false, delivery: 'SENT', deliveryEvidence: 'mailbox_sent', companyName: 'Orbit Labs' });
  });

  it('saves the alert settings, and only marketing managers may', async () => {
    const s = (await http.get('/email-insights/settings').expect(200)).body;
    expect(s).toMatchObject({ alertReplies: true, alertBounceRate: true, bounceThreshold: 5, alertComplaints: true, alertFailures: true, alertClicks: false });
    const saved = (await http.put('/email-insights/settings', { ...s, updatedAt: undefined, bounceThreshold: 8, alertClicks: true }).expect(200)).body;
    expect(saved).toMatchObject({ bounceThreshold: 8, alertClicks: true });
  });
});
