import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ConsoleClientUsage, UsageHistoryResponse, UsageStatusResponse } from '@dealflow/types';
import { ConsoleUsageService } from '../src/operator/console-usage.service';
import type { OperatorContext } from '../src/operator/operator-auth';
import { PasswordService } from '../src/auth/password.service';
import { api, appClient, asTenant, ORIGIN, ownerClient, registerUser, startApp, type TestUser, workspacePerson } from './helpers';

const OP_SECRET = 'operator-secret-that-is-at-least-32-chars';

/**
 * Usage limits (ADR 0140): the Console limits counted actions per plan, per client and per workspace. A counted action
 * is refused once a limit is used up, failures are not counted, and GET /usage tells the app what is left and when
 * the locked button opens again.
 */
describe('usage limits', () => {
  let app: INestApplication;
  let admin: ReturnType<typeof request.agent>;
  let owner: TestUser;
  const adminEmail = `ops-${randomUUID().slice(0, 8)}@platform.test`;
  const password = 'operator-password-1';
  const op = {
    get: (url: string) => admin.get(`/api/v1/operator${url}`),
    put: (url: string, body: object) => admin.put(`/api/v1/operator${url}`).set('origin', ORIGIN).send(body),
    patch: (url: string, body: object) => admin.patch(`/api/v1/operator${url}`).set('origin', ORIGIN).send(body),
    post: (url: string, body: object) => admin.post(`/api/v1/operator${url}`).set('origin', ORIGIN).send(body),
    del: (url: string, body: object) => admin.delete(`/api/v1/operator${url}`).set('origin', ORIGIN).send(body),
  };

  async function company(name: string): Promise<string> {
    const created = (await api(owner).post('/companies', { name, website: `${name.toLowerCase().replace(/\s+/g, '-')}.example` }).expect(201)).body as { id: string };
    // The automatic fill of a new company is not counted; close it so Enrich can run now.
    await asTenant(owner.tenantId, (tx) => tx.companyEnrichment.updateMany({ where: { companyId: created.id }, data: { status: 'FAILED', error: 'closed by test', finishedAt: new Date(Date.now() - 120_000) } }));
    return created.id;
  }
  const status = async (u: TestUser) => (await api(u).get('/usage').expect(200)).body as UsageStatusResponse;
  const meter = (s: UsageStatusResponse, m: string) => s.meters.find((x) => x.meter === m)!;

  beforeAll(async () => {
    process.env.OPERATOR_JWT_SECRET = OP_SECRET;
    app = await startApp();
    const db = appClient();
    await db.platformOperator.create({ data: { email: adminEmail, name: 'Ada Ops', passwordHash: await new PasswordService().hash(password), role: 'ADMIN' } });
    await db.$disconnect();
    owner = await registerUser(app, 'Usage Limits Ltd');
    admin = request.agent(app.getHttpServer());
    await admin.post('/api/v1/operator/login').set('origin', ORIGIN).send({ email: adminEmail, password }).expect(200);
  });
  afterAll(async () => {
    await app.close();
    delete process.env.OPERATOR_JWT_SECRET;
  });

  it('has no limits until the Console sets them', async () => {
    const s = await status(owner);
    expect(s.timeZone).toBeTruthy();
    expect(meter(s, 'company_autofill')).toMatchObject({ organisation: [], workspace: [], blocked: false, remaining: null });
  });

  it('refuses auto-fill once the client’s daily limit is used, counts only successes, and says when it opens again', async () => {
    const set = await op.put(`/usage-limits/clients/${owner.tenantId}`, { override: { company_autofill: { day: 2 } }, reason: 'Two a day for this client' }).expect(200);
    expect((set.body as ConsoleClientUsage).effective).toEqual({ company_autofill: { day: 2 } });

    // A failed press (no such company) is given back.
    await api(owner).post(`/companies/${randomUUID()}/enrich`).expect(404);
    expect(meter(await status(owner), 'company_autofill').organisation[0]).toMatchObject({ period: 'day', limit: 2, used: 0, remaining: 2, source: 'client' });

    const a = await company('Limit Alpha');
    const b = await company('Limit Beta');
    const c = await company('Limit Gamma');
    await api(owner).post(`/companies/${a}/enrich`).expect(202);
    await api(owner).post(`/companies/${b}/enrich`).expect(202);
    const refused = await api(owner).post(`/companies/${c}/enrich`).expect(429);
    expect(refused.body.error.code).toBe('USAGE_LIMIT_REACHED');
    const detail = JSON.parse(refused.body.error.details[0].message) as { meter: string; period: string; limit: number; resetsAt: string };
    expect(detail).toMatchObject({ meter: 'company_autofill', period: 'day', limit: 2, scope: 'organisation' });

    const m = meter(await status(owner), 'company_autofill');
    expect(m).toMatchObject({ blocked: true, remaining: 0 });
    expect(new Date(m.unlocksAt!).getTime()).toBeGreaterThan(Date.now());
    expect(m.unlocksAt).toBe(detail.resetsAt);
    // Find people is its own counter.
    expect(meter(await status(owner), 'people_finder').blocked).toBe(false);
  });

  it('opens again when the day turns', async () => {
    // Move today's count to yesterday, as the next day would.
    await asTenant(owner.tenantId, (tx) => tx.usageCounter.updateMany({ where: { tenantId: owner.tenantId, meter: 'company_autofill', period: { startsWith: 'D' } }, data: { period: 'D2000-01-01' } }));
    expect(meter(await status(owner), 'company_autofill')).toMatchObject({ blocked: false, remaining: 2 });
  });

  it('offers the plans that allow more when the plan’s own limit is used up', async () => {
    const plans = (await op.get('/console-plans').expect(200)).body as { code: string; name: string }[];
    await op.patch('/console-plans/enterprise_plus', { usage: { discovery_searches: { day: 0 } }, reason: 'Test: no searches on this plan' }).expect(200);
    try {
      await op.put(`/usage-limits/clients/${owner.tenantId}`, { override: null, reason: 'Back to the plan' }).expect(200);
      const m = meter(await status(owner), 'discovery_searches');
      expect(m.blocked).toBe(true);
      expect(m.organisation[0]).toMatchObject({ source: 'plan', limit: 0 });
      expect(m.upgrade.length).toBeGreaterThan(0);
      expect(m.upgrade.every((u) => u.limit === null || u.limit > 0)).toBe(true);
      expect(plans.some((p) => p.code === m.upgrade[0]!.code)).toBe(true);
      const refused = await api(owner).post(`/company-discovery/profiles/${randomUUID()}/search`).expect(429);
      expect(refused.body.error.code).toBe('USAGE_LIMIT_REACHED');
    } finally {
      await op.patch('/console-plans/enterprise_plus', { usage: {}, reason: 'Test: put the plan back' }).expect(200);
    }
  });

  it('limits one Manager Workspace on its own, on top of the organisation', async () => {
    const manager = await workspacePerson(app, owner, 'MANAGER', 'Lena Limits');
    const set = await op.put(`/usage-limits/clients/${owner.tenantId}/workspaces/${manager.workspaceId}`, { override: { discovery_companies: { day: 0 } }, reason: 'This team adds none' }).expect(200);
    expect((set.body as ConsoleClientUsage).workspaces.find((w) => w.id === manager.workspaceId)!.override).toEqual({ discovery_companies: { day: 0 } });
    const mine = meter(await status(manager), 'discovery_companies');
    expect(mine).toMatchObject({ blocked: true, organisation: [] });
    expect(mine.workspace[0]).toMatchObject({ source: 'workspace', limit: 0 });
    // The organisation's other people are not limited by it.
    expect(meter(await status(owner), 'discovery_companies').blocked).toBe(false);
    // The Super Workspace takes the client's limits, not a workspace override.
    const root = (set.body as ConsoleClientUsage).workspaces.find((w) => w.level === 'SUPER');
    if (root) await op.put(`/usage-limits/clients/${owner.tenantId}/workspaces/${root.id}`, { override: { company_autofill: { day: 1 } }, reason: 'Not allowed' }).expect(400);
  });

  it('records every Console change with before and after', async () => {
    const db = ownerClient();
    try {
      const entries = await db.platformAuditLog.findMany({ where: { targetTenantId: owner.tenantId, action: { in: ['tenant.usage_limits_changed', 'workspace.usage_limits_changed'] } }, orderBy: { createdAt: 'asc' } });
      expect(entries.length).toBeGreaterThanOrEqual(3);
      expect(entries[0]!.after).toEqual({ company_autofill: { day: 2 } });
    } finally {
      await db.$disconnect();
    }
  });

  it('gives the organisation’s daily usage for a range, every day filled in', async () => {
    // The 'opens again' test moved two auto-fills to 1 January 2000.
    const h = (await api(owner).get('/usage/history?meter=company_autofill&from=1999-12-31&to=2000-01-02').expect(200)).body as UsageHistoryResponse;
    expect(h.meters).toHaveLength(1);
    expect(h.meters[0]).toEqual({ meter: 'company_autofill', total: 2, days: [{ day: '1999-12-31', used: 0 }, { day: '2000-01-01', used: 2 }, { day: '2000-01-02', used: 0 }] });
    await api(owner).get('/usage/history?from=2000-01-02&to=2000-01-01').expect(400);
    await api(owner).get('/usage/history?from=2000-01-01&to=2002-01-01').expect(400);
  });

  it('changes some of a client’s limits for Billing and keeps the rest, audited', async () => {
    const db = appClient();
    const opRow = await db.platformOperator.findFirstOrThrow({ where: { email: adminEmail } });
    await db.$disconnect();
    const svc = app.get(ConsoleUsageService);
    const opCtx = { id: opRow.id, email: adminEmail, name: 'Ada Ops', role: 'ADMIN' } as unknown as OperatorContext;
    await svc.setClientUsageLimits(opCtx, owner.tenantId, [{ meter: 'company_autofill', period: 'day', limit: 10 }, { meter: 'people_finder', period: 'month', limit: null }], 'Billing request approved', null);
    let out = await svc.setClientUsageLimits(opCtx, owner.tenantId, [{ meter: 'company_autofill', period: 'month', limit: 200 }], 'Billing request approved', null);
    expect(out.override).toEqual({ company_autofill: { day: 10, month: 200 }, people_finder: { month: null } });
    out = await svc.setClientUsageLimits(opCtx, owner.tenantId, [{ meter: 'company_autofill', period: 'day', limit: 'plan' }, { meter: 'company_autofill', period: 'month', limit: 'plan' }, { meter: 'people_finder', period: 'month', limit: 'plan' }], 'Back to the plan', null);
    expect(out.override).toBeNull();
  });

  it('duplicates a plan with its usage limits and deletes Console-made plans nobody is on', async () => {
    type Row = { code: string; name: string; custom: boolean; usage: object; terms: { available: boolean; upgradeTo: string[] }; clients: number };
    const tag = randomUUID().slice(0, 4);
    const limits = { maxUsers: null, maxPipelines: null, monthlyAiCredits: 100, automationRunsPerMonth: 100, maxManagerWorkspaces: 2, maxExecutiveWorkspaces: 10 };
    const terms = { description: null, priceCents: 1000, currency: 'USD', billingFrequency: 'MONTH', supportLevel: 'STANDARD', durationMonths: 12, autoRenew: true, upgradeTo: [], available: true };
    const made = (await op.post('/console-plans', { name: `Research ${tag}`, features: ['company_enrichment'], limits, usage: { company_autofill: { day: 10 } }, terms, reason: 'Ten a day plan' }).expect(201)).body as Row[];
    const source = made.find((p) => p.name === `Research ${tag}`)!;
    const copied = (await op.post(`/console-plans/${source.code}/duplicate`, { name: `Research ${tag} copy`, reason: 'Variant for a partner' }).expect(201)).body as Row[];
    const copy = copied.find((p) => p.name === `Research ${tag} copy`)!;
    expect(copy).toMatchObject({ custom: true, usage: { company_autofill: { day: 10 } }, terms: { available: false } });
    // The source lists the copy as an upgrade; deleting the copy takes it out of that list.
    await op.patch(`/console-plans/${source.code}`, { terms: { upgradeTo: [copy.code] }, reason: 'Upgrade path' }).expect(200);
    await op.del('/console-plans/enterprise_plus', { reason: 'Not allowed' }).expect(400);
    const sub = await asTenant(owner.tenantId, (tx) => tx.subscription.findFirstOrThrow({ where: { tenantId: owner.tenantId }, select: { planCode: true } }));
    await asTenant(owner.tenantId, (tx) => tx.subscription.update({ where: { tenantId: owner.tenantId }, data: { planCode: source.code } }));
    try {
      const refused = await op.del(`/console-plans/${source.code}`, { reason: 'Clients still on it' }).expect(409);
      expect(refused.body.error.code).toBe('PLAN_IN_USE');
    } finally {
      await asTenant(owner.tenantId, (tx) => tx.subscription.update({ where: { tenantId: owner.tenantId }, data: { planCode: sub.planCode } }));
    }
    const after = (await op.del(`/console-plans/${copy.code}`, { reason: 'Not needed after all' }).expect(200)).body as Row[];
    expect(after.some((p) => p.code === copy.code)).toBe(false);
    expect(after.find((p) => p.code === source.code)!.terms.upgradeTo).toEqual([]);
    await op.del(`/console-plans/${source.code}`, { reason: 'Clean up the test plan' }).expect(200);
    const db = ownerClient();
    try {
      expect(await db.platformAuditLog.count({ where: { action: 'plan.deleted' } })).toBeGreaterThanOrEqual(2);
    } finally {
      await db.$disconnect();
    }
  });
});
