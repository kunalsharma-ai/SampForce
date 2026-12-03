import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SequenceRunner } from '../src/sequences/sequence-runner.service';
import { providerEnv, startProviderFixture, type ProviderFixture } from './fixtures/provider-fixture';
import { api, asTenant, inviteMember, registerUser, startApp, type TestUser } from './helpers';

const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const APPLE_PROXY = 'Mozilla/5.0';

/** The HTML part of the last email the Gmail stand-in received. */
function lastSent(fixture: ProviderFixture): { mime: string; html: string } {
  const mime = Buffer.from((JSON.parse(fixture.state.sent.at(-1)!.body) as { raw: string }).raw, 'base64url').toString();
  const m = /Content-Type: text\/html; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n([A-Za-z0-9+/=\r\n]+)/.exec(mime);
  return { mime, html: m ? Buffer.from(m[1]!.replace(/\r\n/g, ''), 'base64').toString() : '' };
}

/**
 * Email Insights (ADR 0115): every email sent is tracked per recipient, with honest statuses (accepted is not
 * delivered, privacy-proxy and scanner opens are uncertain), bounces and replies read from the synced mailbox, and
 * reports by company, person and campaign without double counting.
 */
describe('Email Insights: tracking and reports (ADR 0115)', () => {
  let app: INestApplication;
  let fixture: ProviderFixture;
  let owner: TestUser;
  let http: ReturnType<typeof api>;
  const saved: Record<string, string | undefined> = {};
  const ids = {} as Record<'acme' | 'anna' | 'bob' | 'zeta' | 'zed', string>;
  const pixel: Record<string, string> = {};
  const link: Record<string, string> = {};

  const tracked = (address: string) => asTenant(owner.tenantId, (tx) => tx.trackedEmail.findFirstOrThrow({ where: { tenantId: owner.tenantId, toAddress: address }, orderBy: { queuedAt: 'desc' }, include: { events: { orderBy: { at: 'asc' } } } }));
  /** Moves an email's send time back, so hits are not "within seconds of sending". */
  const age = (address: string) => asTenant(owner.tenantId, (tx) => tx.trackedEmail.updateMany({ where: { tenantId: owner.tenantId, toAddress: address }, data: { sentAt: new Date(Date.now() - 120_000), queuedAt: new Date(Date.now() - 120_000) } }));
  const path = (url: string) => new URL(url).pathname.replace(/^\/api\/v1/, '') + new URL(url).search;
  const publicGet = (url: string, ua: string) => request(app.getHttpServer()).get(`/api/v1${path(url)}`).set('user-agent', ua);

  async function sendTo(to: string, subject: string, body = 'Hello,\n\nOur panel book: https://example.com/panel-book\n\nRep') {
    await http.post('/emails/send', { to, subject, body }).expect(201);
    const { html } = lastSent(fixture);
    pixel[to] = /src="([^"]+\/t\/m\/o\/[^"]+)"/.exec(html)?.[1]?.replace(/&amp;/g, '&') ?? '';
    link[to] = /href="([^"]+\/t\/m\/c\/[^"]+)"/.exec(html)?.[1]?.replace(/&amp;/g, '&') ?? '';
  }

  beforeAll(async () => {
    fixture = await startProviderFixture();
    for (const [k, v] of Object.entries(providerEnv(fixture.url))) {
      saved[k] = process.env[k];
      process.env[k] = v;
    }
    app = await startApp();
    owner = await registerUser(app, 'Insights Co');
    http = api(owner);
    const { url } = (await http.post('/integrations/google/connect').expect(200)).body;
    await http.get(`/integrations/google/callback?code=good-code&state=${encodeURIComponent(new URL(url).searchParams.get('state')!)}`).expect(302);
    ids.acme = (await http.post('/companies', { name: 'Acme Panels', domain: 'acme.test' }).expect(201)).body.id;
    ids.zeta = (await http.post('/companies', { name: 'Zeta Research', domain: 'zeta.test' }).expect(201)).body.id;
    ids.anna = (await http.post('/contacts', { firstName: 'Anna', lastName: 'Analyst', email: 'anna@acme.test', jobTitle: 'Head of Research', companyId: ids.acme }).expect(201)).body.id;
    ids.bob = (await http.post('/contacts', { firstName: 'Bob', lastName: 'Buyer', email: 'bob@acme.test', companyId: ids.acme }).expect(201)).body.id;
    ids.zed = (await http.post('/contacts', { firstName: 'Zed', email: 'zed@zeta.test', companyId: ids.zeta }).expect(201)).body.id;
  });

  afterAll(async () => {
    await app?.close();
    await fixture?.close();
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it('tracks each one-off email per recipient, with company and designation copied, as Sent (not Delivered)', async () => {
    await sendTo('anna@acme.test', 'Panel costs for Q1');
    await sendTo('bob@acme.test', 'Panel costs for Q1');
    await sendTo('zed@zeta.test', 'Survey programming');
    await sendTo('pat@nocrm.test', 'Survey programming');

    const { mime, html } = lastSent(fixture);
    // The text part stays as written; the HTML part carries the open image and the tracked link.
    expect(mime).toContain('text/plain');
    expect(html).toMatch(/\/api\/v1\/t\/m\/o\/[^"]+\.gif/);
    expect(html).toMatch(/\/api\/v1\/t\/m\/c\/[^"]+\?u=https%3A%2F%2Fexample\.com%2Fpanel-book/);
    expect(html).not.toMatch(/unsubscribe/i);

    const anna = await tracked('anna@acme.test');
    expect(anna).toMatchObject({
      source: 'DIRECT', status: 'not_opened', delivery: 'SENT', deliveryEvidence: 'api_accepted', toName: 'Anna Analyst', designation: 'Head of Research',
      contactId: ids.anna, companyId: ids.acme, companyKey: ids.acme, companyName: 'Acme Panels', subject: 'Panel costs for Q1', trackOpens: true, trackClicks: true, sharedTracking: false,
    });
    expect(anna.emailMessageId).toBeTruthy();
    expect(anna.events.map((e) => e.type)).toEqual(['sent', 'accepted']);
    expect(anna.events[1]).toMatchObject({ certainty: 'verified', source: 'api' });
    // Not in the CRM: grouped by the address's domain.
    expect(await tracked('pat@nocrm.test')).toMatchObject({ companyId: null, companyKey: 'domain:nocrm.test', companyName: 'nocrm.test' });
  });

  it('counts a person’s open, but keeps Apple privacy, scanner and too-soon opens apart as uncertain', async () => {
    // Within seconds of sending: a mail server checking the email.
    await publicGet(pixel['anna@acme.test']!, CHROME).expect(200).expect('content-type', /image\/gif/);
    let anna = await tracked('anna@acme.test');
    expect(anna).toMatchObject({ openCount: 0, uncertainOpenCount: 1, status: 'not_opened' });
    expect(anna.events.at(-1)).toMatchObject({ type: 'opened', certainty: 'uncertain', reason: 'too_soon' });

    await age('anna@acme.test');
    await age('bob@acme.test');
    await age('zed@zeta.test');
    await age('pat@nocrm.test');
    await publicGet(pixel['anna@acme.test']!, CHROME).expect(200);
    await publicGet(pixel['anna@acme.test']!, CHROME).expect(200);
    anna = await tracked('anna@acme.test');
    expect(anna).toMatchObject({ openCount: 2, status: 'opened', delivery: 'DELIVERED', deliveryEvidence: 'recipient_activity' });
    expect(anna.firstOpenedAt).toBeTruthy();
    expect(anna.lastOpenedAt!.getTime()).toBeGreaterThanOrEqual(anna.firstOpenedAt!.getTime());

    await publicGet(pixel['bob@acme.test']!, APPLE_PROXY).expect(200);
    const bob = await tracked('bob@acme.test');
    expect(bob).toMatchObject({ openCount: 0, uncertainOpenCount: 1, status: 'not_opened', delivery: 'SENT' });
    expect(bob.events.at(-1)).toMatchObject({ certainty: 'uncertain', reason: 'apple_privacy' });

    // A security scanner following the link is not a click; a person is, and lands on the page.
    await publicGet(link['zed@zeta.test']!, 'Mimecast URL Protect').expect(302);
    expect(await tracked('zed@zeta.test')).toMatchObject({ clickCount: 0, uncertainClickCount: 1, status: 'not_opened' });
    const res = await publicGet(link['zed@zeta.test']!, CHROME).expect(302);
    expect(res.headers.location).toBe('https://example.com/panel-book');
    expect(await tracked('zed@zeta.test')).toMatchObject({ clickCount: 1, status: 'clicked', delivery: 'DELIVERED' });

    // A forged link is refused rather than redirecting anywhere.
    await request(app.getHttpServer()).get(`/api/v1${path(link['zed@zeta.test']!).replace('panel-book', 'evil')}`).expect(400);
    // Nothing about the reader's device or network is stored.
    expect(JSON.stringify((await tracked('zed@zeta.test')).events)).not.toContain('Mimecast');
  });

  it('reads replies, automatic replies and bounce reports from the synced mailbox', async () => {
    const now = Date.now();
    fixture.state.gmailMessages.push(
      { id: 'r1', from: 'anna@acme.test', to: 'rep@seller.test', subject: 'Re: Panel costs for Q1', body: 'Thanks, can we talk Tuesday?', internalDate: now + 1000 },
      { id: 'ooo', from: 'pat@nocrm.test', to: 'rep@seller.test', subject: 'Automatic reply: Survey programming', body: 'Away until Monday', internalDate: now + 1500 },
      {
        id: 'dsn', from: 'mailer-daemon@googlemail.com', to: 'rep@seller.test', subject: 'Delivery Status Notification (Failure)', internalDate: now + 2000,
        body: 'Delivery to the following recipient failed permanently:\n\n     bob@acme.test\n\nFinal-Recipient: rfc822; bob@acme.test\nAction: failed\nStatus: 5.1.1\nDiagnostic-Code: smtp; 550 5.1.1 The email account that you tried to reach does not exist.',
      },
    );
    await http.post('/integrations/google/sync').expect(200);

    const anna = await tracked('anna@acme.test');
    expect(anna).toMatchObject({ status: 'replied', replyCount: 1 });
    expect(anna.events.at(-1)).toMatchObject({ type: 'replied', certainty: 'verified', source: 'mailbox' });

    const pat = await tracked('pat@nocrm.test');
    expect(pat).toMatchObject({ status: 'delivered', delivery: 'DELIVERED', deliveryEvidence: 'recipient_activity', repliedAt: null });
    expect(pat.events.at(-1)).toMatchObject({ type: 'auto_reply' });

    const bob = await tracked('bob@acme.test');
    expect(bob).toMatchObject({ status: 'hard_bounced', delivery: 'HARD_BOUNCED', bounceCode: '5.1.1' });
    expect(bob.bounceReason).toMatch(/does not exist/);
  });

  it('reports the overview without double counting, by company and by person', async () => {
    const o = (await http.get('/email-insights/overview?tz=0').expect(200)).body;
    expect(o.scope).toBe('team');
    expect(o.totals).toMatchObject({
      total: 4, sent: 4, pending: 0, failed: 0, delivered: 3, acceptedNoEvidence: 0, hardBounced: 1, softBounced: 0, rejected: 0,
      opened: 2, openedUncertain: 0, notOpened: 1, openUnknown: 0, clicked: 1, replied: 1, people: 4, peopleOpened: 2, peopleBounced: 1, companies: 3,
    });
    // Every delivery bucket adds up to the whole; every open bucket adds up to what reached someone.
    const t = o.totals;
    expect(t.pending + t.failed + t.delivered + t.acceptedNoEvidence + t.softBounced + t.hardBounced + t.rejected).toBe(t.total);
    expect(t.opened + t.openedUncertain + t.notOpened + t.openUnknown).toBe(t.delivered + t.acceptedNoEvidence);
    expect(o.rates).toMatchObject({ open: 50, reply: 25, bounce: 25, deliveredConfirmed: 75 });
    expect(o.trend.reduce((n: number, p: { sent: number }) => n + p.sent, 0)).toBe(4);

    const companies = (await http.get('/email-insights/companies?tz=0').expect(200)).body;
    const acme = companies.items.find((c: { key: string }) => c.key === ids.acme);
    expect(acme).toMatchObject({ name: 'Acme Panels', inCrm: true, totals: { total: 2, people: 2, opened: 1, replied: 1, hardBounced: 1 } });

    const detail = (await http.get(`/email-insights/companies/${ids.acme}?tz=0`).expect(200)).body;
    expect(detail.people.map((p: { address: string }) => p.address).sort()).toEqual(['anna@acme.test', 'bob@acme.test']);
    expect(detail.people.find((p: { address: string }) => p.address === 'anna@acme.test')).toMatchObject({ name: 'Anna Analyst', designation: 'Head of Research', emails: 1, opened: 1, replied: 1, totalOpens: 2, latestStatus: 'replied' });

    const person = (await http.get('/email-insights/person?address=anna@acme.test').expect(200)).body;
    expect(person).toMatchObject({ name: 'Anna Analyst', companyName: 'Acme Panels', totals: { total: 1, opened: 1 } });
    expect(person.timeline.map((e: { type: string }) => e.type).reverse()).toEqual(['sent', 'accepted', 'opened', 'opened', 'opened', 'replied']);

    // Filters: one row per email, with the status and exact times.
    const bounced = (await http.get('/email-insights/emails?tz=0&bounce=any').expect(200)).body;
    expect(bounced.items.map((r: { toAddress: string }) => r.toAddress)).toEqual(['bob@acme.test']);
    const notOpened = (await http.get('/email-insights/emails?tz=0&open=not_opened').expect(200)).body;
    expect(notOpened.items.map((r: { toAddress: string }) => r.toAddress)).toEqual(['pat@nocrm.test']);
    const search = (await http.get('/email-insights/emails?tz=0&q=analyst').expect(200)).body;
    expect(search.items).toHaveLength(1);
    const one = (await http.get(`/email-insights/emails/${search.items[0].id}`).expect(200)).body;
    expect(one.events.map((e: { type: string }) => e.type)).toContain('replied');
    // A date range before anything was sent is empty.
    expect((await http.get('/email-insights/overview?tz=0&from=2020-01-01&to=2020-01-31').expect(200)).body.totals.total).toBe(0);
  });

  it('shows people only their own emails, and only marketing managers change tracking', async () => {
    const member = await inviteMember(app, owner, 'member');
    const m = api(member);
    const o = (await m.get('/email-insights/overview').expect(200)).body;
    expect(o).toMatchObject({ scope: 'own', totals: { total: 0 } });
    const anna = await tracked('anna@acme.test');
    await m.get(`/email-insights/emails/${anna.id}`).expect(404);
    await m.put('/email-insights/settings', { trackOpens: false, trackClicks: false, skipInternal: true }).expect(403);
  });

  it('follows the workspace settings: tracking off sends plain text, colleagues are left out', async () => {
    await http.put('/email-insights/settings', { trackOpens: false, trackClicks: false, skipInternal: true }).expect(200);
    await sendTo('zed@zeta.test', 'No tracking please');
    expect(lastSent(fixture).html).toBe('');
    expect(await tracked('zed@zeta.test')).toMatchObject({ subject: 'No tracking please', trackOpens: false, status: 'sent' });

    await http.post('/emails/send', { to: 'boss@seller.test', subject: 'Internal', body: 'Lunch?' }).expect(201);
    const internal = await asTenant(owner.tenantId, (tx) => tx.trackedEmail.count({ where: { tenantId: owner.tenantId, toAddress: 'boss@seller.test' } }));
    expect(internal).toBe(0);
    await http.put('/email-insights/settings', { trackOpens: true, trackClicks: true, skipInternal: true }).expect(200);
    expect((await http.get('/email-insights/settings').expect(200)).body).toMatchObject({ trackOpens: true, trackClicks: true, skipInternal: true });
  });

  it('tracks sequence emails too, mirroring their own open image', async () => {
    const lead = (await http.post('/leads', { fullName: 'Quinn Quant', email: 'quinn@acme.test', companyName: 'Acme Panels', jobTitle: 'Quant Lead' }).expect(201)).body.lead.id;
    const seq = (await http.post('/sequences', {
      name: 'Acme outreach',
      steps: [{ id: 'one', type: 'email', delayDays: 0, subject: 'Hello {{first_name|there}}', body: 'A quick note.' }],
      settings: { sendDays: [0, 1, 2, 3, 4, 5, 6], sendStart: '00:00', sendEnd: '23:59', timezone: 'UTC', dailyLimit: 50, trackOpens: true, trackClicks: true },
    }).expect(201)).body;
    await http.post(`/sequences/${seq.id}/status`, { status: 'ACTIVE' }).expect(200);
    await http.post(`/sequences/${seq.id}/enroll`, { leadIds: [lead] }).expect(200);
    await asTenant(owner.tenantId, (tx) => tx.sequenceEnrollment.updateMany({ where: { sequenceId: seq.id }, data: { nextRunAt: new Date(Date.now() - 1000) } }));
    await app.get(SequenceRunner).runDue(50);

    const row = await tracked('quinn@acme.test');
    expect(row).toMatchObject({ source: 'SEQUENCE', sequenceId: seq.id, sequenceName: 'Acme outreach', stepLabel: 'Step 1', companyKey: ids.acme, leadId: lead, designation: 'Quant Lead', delivery: 'SENT' });
    // The sequence's own image (ADR 0014), not a second one.
    const { html } = lastSent(fixture);
    expect(html).not.toContain('/t/m/o/');
    const seqPixel = /src="([^"]+\/t\/o\/[^"]+)"/.exec(html)![1]!.replace(/&amp;/g, '&');
    await asTenant(owner.tenantId, (tx) => tx.trackedEmail.update({ where: { id: row.id }, data: { sentAt: new Date(Date.now() - 60_000) } }));
    await publicGet(seqPixel, CHROME).expect(200);
    expect(await tracked('quinn@acme.test')).toMatchObject({ openCount: 1, status: 'opened' });

    const campaigns = (await http.get('/email-insights/campaigns?tz=0').expect(200)).body.items;
    expect(campaigns.find((c: { key: string }) => c.key === `sequence:${seq.id}`)).toMatchObject({ kind: 'sequence', name: 'Acme outreach', totals: { total: 1, opened: 1 } });
    expect(campaigns.find((c: { key: string }) => c.key === 'single')).toMatchObject({ name: 'One-off emails' });
  });
});
