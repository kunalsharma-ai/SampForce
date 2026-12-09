import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PasswordService } from '../src/auth/password.service';
import { api, appClient, asTenant, inviteMember, ORIGIN, registerUser, startApp, type TestUser } from './helpers';

const OP_SECRET = 'operator-secret-that-is-at-least-32-chars';
const DAY = 86_400_000;
const day = (offset = 0) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);

/**
 * Billing requests (ADR 0141): a Super Workspace asks Sampledge for more, gets a quotation, accepts it, reports its
 * payment, the billing team verifies it and applies the change; the Billing dashboard shows the result.
 */
describe('billing requests and the billing dashboard', () => {
  let app: INestApplication;
  let owner: TestUser;
  let member: TestUser;
  let other: TestUser;
  let admin: ReturnType<typeof request.agent>;
  let support: ReturnType<typeof request.agent>;
  const saved: Record<string, string | undefined> = {};
  const password = 'operator-password-1';
  const adminEmail = `bops-${randomUUID().slice(0, 8)}@platform.test`;
  const supportEmail = `bsup-${randomUUID().slice(0, 8)}@platform.test`;
  const op = (agent: ReturnType<typeof request.agent>) => ({
    get: (url: string) => agent.get(`/api/v1/operator${url}`),
    post: (url: string, body: object) => agent.post(`/api/v1/operator${url}`).set('origin', ORIGIN).send(body),
    put: (url: string, body: object) => agent.put(`/api/v1/operator${url}`).set('origin', ORIGIN).send(body),
  });
  const sub = () => asTenant(owner.tenantId, (tx) => tx.subscription.findUniqueOrThrow({ where: { tenantId: owner.tenantId } }));
  let requestId = '';
  let invoiceId = '';

  beforeAll(async () => {
    for (const [k, v] of Object.entries({ OPERATOR_JWT_SECRET: OP_SECRET, OFFLINE_PAYMENT_INSTRUCTIONS: '' })) {
      saved[k] = process.env[k];
      process.env[k] = v;
    }
    app = await startApp();
    const db = appClient();
    const passwordHash = await new PasswordService().hash(password);
    await db.platformSetting.deleteMany({ where: { key: { in: ['billing_policies', 'billing_payment_methods', 'offline_payment_instructions'] } } });
    await db.platformOperator.createMany({ data: [{ email: adminEmail, name: 'Bea Billing', passwordHash, role: 'ADMIN' }, { email: supportEmail, name: 'Sid Support', passwordHash, role: 'SUPPORT' }] });
    await db.$disconnect();
    owner = await registerUser(app, 'Quota Hungry Ltd', { plan: 'launch' });
    member = await inviteMember(app, owner, 'member');
    other = await registerUser(app, 'Someone Else Ltd', { plan: 'launch' });
    admin = request.agent(app.getHttpServer());
    support = request.agent(app.getHttpServer());
    await op(admin).post('/login', { email: adminEmail, password }).expect(200);
    await op(support).post('/login', { email: supportEmail, password }).expect(200);
  });
  afterAll(async () => {
    await app.close();
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it('shows the plan, every feature, the limits, workspaces and nothing the Console did not write', async () => {
    const d = (await api(owner).get('/billing/dashboard').expect(200)).body;
    expect(d.subscription).toMatchObject({ planCode: 'launch', planName: 'SampForce Launch' });
    expect(d.organisation.name).toBe('Quota Hungry Ltd');
    // Every catalogue feature is listed, with what the plan gives and which plans would add the rest.
    const territories = d.features.find((f: { key: string }) => f.key === 'territories');
    expect(territories).toMatchObject({ access: 'not_in_plan', href: '/app/settings/territories' });
    expect(territories.inPlans.length).toBeGreaterThan(0);
    expect(d.features.find((f: { key: string }) => f.key === 'rfqs').access).toBe('enabled');
    // Built-in plan limits are real counts.
    const seats = d.meters.find((m: { key: string }) => m.key === 'seats');
    expect(seats.periods[0]).toMatchObject({ period: 'total', used: 2 });
    expect(d.workspaces.manager).toMatchObject({ allowed: 3, created: 0, remaining: 3, source: 'plan' });
    // No policy text and no payment method until the Console writes them.
    expect(d.policies.sections).toEqual([]);
    expect(d.paymentMethods).toEqual([]);
    expect(d.plans.some((p: { current: boolean; code: string }) => p.current && p.code === 'launch')).toBe(true);
    expect(d.canManage).toBe(true);
    // People without billing rights do not see billing at all.
    await api(member).get('/billing/dashboard').expect(403);
  });

  it('shows the Console’s policies and payment methods once written, and logs the change', async () => {
    await op(support).put('/billing/settings/policies', { sections: { refunds: 'No refunds.' }, agreementUrl: null }).expect(403);
    await op(admin).put('/billing/settings/policies', { sections: { refunds: 'Refunds within 14 days of payment.', renewal: '  ' }, agreementUrl: 'https://example.test/terms' }).expect(200);
    await op(admin).put('/billing/settings/payment-methods', { methods: [{ id: 'bank', channel: 'BANK_TRANSFER', label: 'Bank transfer', details: 'Bank: Test Bank\nIBAN: XX00', enabled: true }, { id: 'cash', channel: 'CASH', label: 'Cash', details: 'At the office', enabled: false }] }).expect(200);
    const d = (await api(owner).get('/billing/dashboard').expect(200)).body;
    expect(d.policies.sections).toEqual([{ key: 'refunds', title: 'Refunds and adjustments', body: 'Refunds within 14 days of payment.' }]);
    expect(d.policies.agreementUrl).toBe('https://example.test/terms');
    expect(d.paymentMethods.map((m: { id: string }) => m.id)).toEqual(['bank']);
    const log = (await op(admin).get('/audit-log').expect(200)).body as { action: string }[];
    expect(log.some((l) => l.action === 'settings.payment_methods_updated')).toBe(true);
  });

  it('lets billing managers ask for more, and refuses what makes no sense', async () => {
    await api(member).post('/billing/requests', { kind: 'ADD_WORKSPACES', extraManagerWorkspaces: 2 }).expect(403);
    expect((await api(owner).post('/billing/requests', { kind: 'UPGRADE_PLAN', planCode: 'launch' }).expect(400)).body.error.code).toBe('SAME_PLAN');
    expect((await api(owner).post('/billing/requests', { kind: 'UPGRADE_PLAN', planCode: 'no_such_plan' }).expect(400)).body.error.code).toBe('UNKNOWN_PLAN');
    await api(owner).post('/billing/requests', { kind: 'ADD_FEATURE', features: [] }).expect(400);
    expect((await api(owner).post('/billing/requests', { kind: 'EXTEND_LIMIT', limits: [{ meter: 'no_such_meter', period: 'day', requested: 50 }] }).expect(400)).body.error.code).toBe('UNKNOWN_METER');

    const r = (await api(owner).post('/billing/requests', { kind: 'ADD_WORKSPACES', extraManagerWorkspaces: 2, extraExecutiveWorkspaces: 5, message: 'Two new regional teams' }).expect(201)).body;
    expect(r).toMatchObject({ status: 'SUBMITTED', title: 'Add 2 Manager and 5 Executive Workspaces', paymentStatus: 'NOT_INITIATED' });
    expect(r.number).toMatch(/^BR-\d{6}$/);
    requestId = r.id;
    // Another client never sees it.
    await api(other).get(`/billing/requests/${r.id}`).expect(404);
    expect((await api(other).get('/billing/requests').expect(200)).body).toEqual([]);
    // It reaches the Console's queue, and the billing team is notified.
    const list = (await op(admin).get('/billing/requests?status=open').expect(200)).body as { id: string; tenant: { name: string } }[];
    expect(list.find((x) => x.id === r.id)?.tenant.name).toBe('Quota Hungry Ltd');
    await op(support).get('/billing/requests').expect(403);
    const notes = (await op(admin).get('/me/notifications').expect(200)).body;
    expect(JSON.stringify(notes)).toContain('Add 2 Manager and 5 Executive Workspaces');
  });

  it('quotes, lets the client accept, and issues an invoice with the quoted lines, tax and discount', async () => {
    await op(admin).post(`/billing/requests/${requestId}/review`, {}).expect(200);
    await op(admin).post(`/billing/requests/${requestId}/notes`, { body: 'Checked the hierarchy', internal: true }).expect(200);
    await op(admin).post(`/billing/requests/${requestId}/quotation`, { lines: [{ label: 'x', quantity: 1, unitCents: 100 }], currency: 'USD', validUntil: day(-1), changes: {} }).expect(400);
    const quoted = (await op(admin)
      .post(`/billing/requests/${requestId}/quotation`, {
        lines: [{ label: 'Manager Workspace', quantity: 2, unitCents: 5_000 }, { label: 'Executive Workspace', quantity: 5, unitCents: 1_000 }],
        currency: 'USD', discountCents: 1_000, taxBasisPoints: 1_800, taxLabel: 'GST 18%', validUntil: day(10), paymentDueDays: 7, notes: 'Thanks',
        changes: { maxManagerWorkspaces: 5, maxExecutiveWorkspaces: 15 },
      })
      .expect(200)).body;
    // (10000 + 5000 - 1000) = 14000, tax 18% = 2520, total 16520.
    expect(quoted.quotation).toMatchObject({ version: 1, subtotalCents: 15_000, discountCents: 1_000, taxCents: 2_520, totalCents: 16_520 });
    expect(quoted.status).toBe('QUOTATION_SHARED');

    const seen = (await api(owner).get(`/billing/requests/${requestId}`).expect(200)).body;
    // The Console's internal note never reaches the client.
    expect(seen.events.some((e: { body: string | null }) => e.body === 'Checked the hierarchy')).toBe(false);
    expect((await api(owner).post(`/billing/requests/${requestId}/quotation/seen`, {}).expect(200)).body.status).toBe('AWAITING_CUSTOMER_APPROVAL');
    const accepted = (await api(owner).post(`/billing/requests/${requestId}/quotation/accept`, {}).expect(200)).body;
    expect(accepted).toMatchObject({ status: 'PAYMENT_PENDING', paymentStatus: 'REQUESTED' });
    expect(accepted.invoiceNumber).toMatch(/^DF-\d{6}$/);
    invoiceId = accepted.invoiceId;
    const doc = (await api(owner).get(`/billing/invoices/${invoiceId}/document`).expect(200)).body;
    expect(doc).toMatchObject({ status: 'OPEN', subtotalCents: 15_000, discountCents: 1_000, taxCents: 2_520, totalCents: 16_520, outstandingCents: 16_520, taxLabel: 'GST 18%', requestNumber: accepted.number });
    expect(doc.lines).toEqual([{ label: 'Manager Workspace', quantity: 2, unitCents: 5_000, amountCents: 10_000 }, { label: 'Executive Workspace', quantity: 5, unitCents: 1_000, amountCents: 5_000 }]);
    await api(other).get(`/billing/invoices/${invoiceId}/document`).expect(404);
    expect((await api(owner).get('/billing/dashboard').expect(200)).body.outstanding).toMatchObject({ totalCents: 16_520, openInvoices: 1 });
    // A second accept is refused.
    expect((await api(owner).post(`/billing/requests/${requestId}/quotation/accept`, {}).expect(409)).body.error.code).toBe('BILLING_REQUEST_STATUS');
  });

  it('never treats a reported payment as paid; the billing team verifies it, approves and applies the change', async () => {
    await api(owner).post(`/billing/invoices/${invoiceId}/payments`, { channel: 'GATEWAY', reference: 'X1', paidOn: day() }).expect(400);
    await api(owner).post(`/billing/invoices/${invoiceId}/payments`, { channel: 'BANK_TRANSFER', reference: 'UTR-1', paidOn: day(1) }).expect(400);
    const p = (await api(owner).post(`/billing/invoices/${invoiceId}/payments`, { channel: 'BANK_TRANSFER', reference: 'UTR-1', paidOn: day() }).expect(201)).body;
    expect(p).toMatchObject({ status: 'UNDER_VERIFICATION', amountCents: 16_520, gateway: 'MANUAL' });
    const r = (await api(owner).get(`/billing/requests/${requestId}`).expect(200)).body;
    expect(r).toMatchObject({ status: 'PAYMENT_PENDING', paymentStatus: 'UNDER_VERIFICATION' });
    const inv = await asTenant(owner.tenantId, (tx) => tx.invoice.findUniqueOrThrow({ where: { id: invoiceId } }));
    expect(inv).toMatchObject({ status: 'OPEN', amountPaidCents: 0 });
    // Only after the payment is received can it be approved.
    expect((await op(admin).post(`/billing/requests/${requestId}/approve`, {}).expect(409)).body.error.code).toBe('BILLING_REQUEST_STATUS');

    const queue = (await op(admin).get('/billing/payments').expect(200)).body as { id: string }[];
    expect(queue.some((x) => x.id === p.id)).toBe(true);
    await op(support).post(`/billing/payments/${p.id}/verify`, { reference: 'UTR-1', receivedOn: day() }).expect(403);
    const verified = (await op(admin).post(`/billing/payments/${p.id}/verify`, { reference: 'UTR-1', receivedOn: day() }).expect(200)).body;
    expect(verified).toMatchObject({ status: 'PAYMENT_RECEIVED', paymentStatus: 'SUCCESSFUL' });
    expect((await asTenant(owner.tenantId, (tx) => tx.invoice.findUniqueOrThrow({ where: { id: invoiceId } })))).toMatchObject({ status: 'PAID', amountPaidCents: 16_520 });

    expect((await op(admin).post(`/billing/requests/${requestId}/apply`, {}).expect(409)).body.error.code).toBe('BILLING_REQUEST_STATUS');
    expect((await op(admin).post(`/billing/requests/${requestId}/approve`, {}).expect(200)).body.status).toBe('APPROVED');
    const done = (await op(admin).post(`/billing/requests/${requestId}/apply`, {}).expect(200)).body;
    expect(done.status).toBe('COMPLETED');
    expect(done.appliedChanges).toEqual(['Manager Workspaces allowed: 5', 'Executive Workspaces allowed: 15']);
    expect(await sub()).toMatchObject({ maxManagerWorkspaces: 5, maxExecutiveWorkspaces: 15 });

    // The dashboard follows the Console, with no page change.
    const d = (await api(owner).get('/billing/dashboard').expect(200)).body;
    expect(d.workspaces.manager).toMatchObject({ allowed: 5, remaining: 5, source: 'client' });
    expect(d.workspaces.executive).toMatchObject({ allowed: 15, source: 'client' });
    expect(d.outstanding.totalCents).toBe(0);
    expect(d.history[0].reason).toMatch(/^Billing request BR-/);
    const events = (await api(owner).get(`/billing/requests/${requestId}`).expect(200)).body.events.map((e: { status: string | null }) => e.status).filter(Boolean);
    expect(events).toEqual(['SUBMITTED', 'UNDER_REVIEW', 'QUOTATION_SHARED', 'AWAITING_CUSTOMER_APPROVAL', 'PAYMENT_PENDING', 'PAYMENT_RECEIVED', 'APPROVED', 'COMPLETED']);
    const notes = (await api(owner).get('/notifications').expect(200)).body;
    expect(JSON.stringify(notes)).toContain('Your plan was updated');
    const platform = (await op(admin).get(`/audit-log?tenantId=${owner.tenantId}`).expect(200)).body as { action: string }[];
    expect(platform.map((l) => l.action)).toEqual(expect.arrayContaining(['billing_request.quotation_shared', 'billing.payment_verified', 'billing_request.applied']));
  });

  it('upgrades a plan and adds a feature, and lets a client withdraw or be rejected', async () => {
    const up = (await api(owner).post('/billing/requests', { kind: 'UPGRADE_PLAN', planCode: 'growth', interval: 'YEAR' }).expect(201)).body;
    expect(up.title).toBe('Upgrade to SampForce Growth (yearly)');
    await op(admin).post(`/billing/requests/${up.id}/quotation`, { lines: [{ label: 'Growth, 12 months', quantity: 1, unitCents: 50_000 }], currency: 'USD', validUntil: day(5), changes: { planCode: 'growth', interval: 'YEAR', enableFeatures: ['territories'] } }).expect(200);
    // The client asks for changes; it goes back to review.
    expect((await api(owner).post(`/billing/requests/${up.id}/quotation/changes`, { reason: 'Can we get a discount?' }).expect(200)).body.status).toBe('UNDER_REVIEW');
    await op(admin).post(`/billing/requests/${up.id}/quotation`, { lines: [{ label: 'Growth, 12 months', quantity: 1, unitCents: 50_000 }], discountCents: 5_000, currency: 'USD', validUntil: day(5), changes: { planCode: 'growth', interval: 'YEAR' } }).expect(200);
    const acc = (await api(owner).post(`/billing/requests/${up.id}/quotation/accept`, {}).expect(200)).body;
    // The billing team records a payment it received directly.
    await op(admin).post(`/billing/requests/${up.id}/payments`, { channel: 'UPI', reference: 'UPI-9', receivedOn: day() }).expect(200);
    await op(admin).post(`/billing/requests/${up.id}/approve`, {}).expect(200);
    const done = (await op(admin).post(`/billing/requests/${up.id}/apply`, {}).expect(200)).body;
    expect(done.appliedChanges[0]).toBe('Plan: SampForce Launch → SampForce Growth');
    const s = await sub();
    expect(s).toMatchObject({ planCode: 'growth', billingInterval: 'YEAR', status: 'ACTIVE', paymentStatus: 'PAID' });
    expect(Math.round((s.currentPeriodEnd!.getTime() - s.currentPeriodStart.getTime()) / DAY)).toBeGreaterThanOrEqual(365);
    const d = (await api(owner).get('/billing/dashboard').expect(200)).body;
    expect(d.subscription).toMatchObject({ planCode: 'growth', billingCycle: 'YEAR' });
    expect(d.features.find((f: { key: string }) => f.key === 'territories').access).toBe('enabled');
    expect(acc.invoiceId).toBeTruthy();

    const w = (await api(owner).post('/billing/requests', { kind: 'OTHER', message: 'We would like a dedicated account manager.' }).expect(201)).body;
    await op(admin).post(`/billing/requests/${w.id}/quotation`, { lines: [{ label: 'Dedicated manager', quantity: 1, unitCents: 20_000 }], currency: 'USD', validUntil: day(5), changes: {} }).expect(200);
    await api(owner).post(`/billing/requests/${w.id}/quotation/accept`, {}).expect(200);
    const withdrawn = (await api(owner).post(`/billing/requests/${w.id}/withdraw`, { reason: 'Not now' }).expect(200)).body;
    expect(withdrawn.status).toBe('WITHDRAWN');
    expect((await asTenant(owner.tenantId, (tx) => tx.invoice.findUniqueOrThrow({ where: { id: withdrawn.invoiceId } }))).status).toBe('VOID');

    const x = (await api(owner).post('/billing/requests', { kind: 'ADD_FEATURE', features: ['contracts'] }).expect(201)).body;
    const rejected = (await op(admin).post(`/billing/requests/${x.id}/reject`, { reason: 'Not sold separately' }).expect(200)).body;
    expect(rejected).toMatchObject({ status: 'REJECTED', rejectionReason: 'Not sold separately' });
    await api(owner).post(`/billing/requests/${x.id}/withdraw`, {}).expect(409);
  });

  it('marks a payment that did not arrive as failed and lets the client try again', async () => {
    const r = (await api(owner).post('/billing/requests', { kind: 'RENEWAL' }).expect(201)).body;
    await op(admin).post(`/billing/requests/${r.id}/quotation`, { lines: [{ label: 'Renewal', quantity: 1, unitCents: 10_000 }], currency: 'USD', validUntil: day(3), changes: { periodMonths: 12 } }).expect(200);
    const acc = (await api(owner).post(`/billing/requests/${r.id}/quotation/accept`, {}).expect(200)).body;
    const p = (await api(owner).post(`/billing/invoices/${acc.invoiceId}/payments`, { channel: 'CHEQUE', reference: 'CHQ-1', paidOn: day() }).expect(201)).body;
    expect((await api(owner).post(`/billing/invoices/${acc.invoiceId}/payments`, { channel: 'CHEQUE', reference: 'CHQ-2', paidOn: day() }).expect(409)).body.error.code).toBe('PAYMENT_UNDER_VERIFICATION');
    await op(admin).post(`/billing/payments/${p.id}/fail`, { reason: 'Cheque bounced' }).expect(200);
    expect((await api(owner).get(`/billing/requests/${r.id}`).expect(200)).body).toMatchObject({ status: 'PAYMENT_PENDING', paymentStatus: 'FAILED' });
    const again = (await api(owner).post(`/billing/invoices/${acc.invoiceId}/payments`, { channel: 'BANK_TRANSFER', reference: 'UTR-2', paidOn: day() }).expect(201)).body;
    expect(again.status).toBe('UNDER_VERIFICATION');
    const history = (await api(owner).get('/billing/payments').expect(200)).body.map((x: { status: string }) => x.status);
    expect(history).toEqual(expect.arrayContaining(['FAILED', 'UNDER_VERIFICATION']));
  });

  it('raises a Console limit through the limits engine and shows it, with usage history, on the dashboard', async () => {
    // The Console gives this client 5 Company Discovery searches a day; the dashboard shows it as set for them.
    await op(admin).put(`/usage-limits/clients/${owner.tenantId}`, { override: { discovery_searches: { day: 5 } }, reason: 'Trial allowance' }).expect(200);
    let d = (await api(owner).get('/billing/dashboard').expect(200)).body;
    const meter = d.meters.find((m: { key: string }) => m.key === 'discovery_searches');
    expect(meter.periods).toEqual([expect.objectContaining({ period: 'day', limit: 5, used: 0, remaining: 5, source: 'client' })]);
    expect(d.metersFromEngine).toBe(true);

    const r = (await api(owner).post('/billing/requests', { kind: 'EXTEND_LIMIT', limits: [{ meter: 'discovery_searches', period: 'day', requested: 50 }] }).expect(201)).body;
    expect(r.title).toBe('Raise Company Discovery searches to 50 per day');
    // A quotation may only set the engine's meters.
    await op(admin).post(`/billing/requests/${r.id}/quotation`, { lines: [{ label: 'More searches', quantity: 1, unitCents: 0 }], currency: 'USD', validUntil: day(3), changes: { limits: [{ meter: 'seats', period: 'total', limit: 9 }] } }).expect(400);
    await op(admin).post(`/billing/requests/${r.id}/quotation`, { lines: [{ label: 'More searches', quantity: 1, unitCents: 0 }], currency: 'USD', validUntil: day(3), changes: { limits: [{ meter: 'discovery_searches', period: 'day', limit: 50 }, { meter: 'discovery_searches', period: 'month', limit: 1000 }] } }).expect(200);
    // A free quotation needs no payment: accepting it goes straight to payment received.
    expect((await api(owner).post(`/billing/requests/${r.id}/quotation/accept`, {}).expect(200)).body.status).toBe('PAYMENT_RECEIVED');
    await op(admin).post(`/billing/requests/${r.id}/approve`, {}).expect(200);
    await op(admin).post(`/billing/requests/${r.id}/apply`, {}).expect(200);

    d = (await api(owner).get('/billing/dashboard').expect(200)).body;
    const raised = d.meters.find((m: { key: string }) => m.key === 'discovery_searches');
    expect(raised.periods.map((p: { period: string; limit: number }) => [p.period, p.limit])).toEqual([['day', 50], ['month', 1000]]);
    // The engine audited the change with the request number.
    const platform = (await op(admin).get(`/audit-log?tenantId=${owner.tenantId}`).expect(200)).body as { action: string; metadata: unknown }[];
    expect(JSON.stringify(platform.filter((l) => l.action === 'tenant.usage_limits_changed'))).toContain(r.number);

    // Usage history: one value per day, engine meters plus AI credits and automation runs.
    const h = (await api(owner).get(`/billing/usage-history?from=${day(-6)}&to=${day()}`).expect(200)).body;
    expect(h.days).toHaveLength(7);
    expect(h.series.map((x: { key: string }) => x.key)).toEqual(expect.arrayContaining(['discovery_searches', 'ai_credits', 'automation_runs']));
    expect(h.series.every((x: { daily: number[] }) => x.daily.length === 7)).toBe(true);
    await api(owner).get(`/billing/usage-history?from=${day()}&to=${day(-1)}`).expect(400);
    await api(member).get(`/billing/usage-history?from=${day()}&to=${day()}`).expect(403);
  });
});
