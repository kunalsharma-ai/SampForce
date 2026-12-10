import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PasswordService } from '../src/auth/password.service';
import { api, appClient, asTenant, ORIGIN, ownerClient, registerUser, setPlan, startApp, type TestUser, workspacePerson } from './helpers';

/**
 * API & Integrations (ADR 0104, simplified by ADR 0105): each organisation's Super Workspace connects, tests and
 * disconnects its own integrations; the Console only grants the permission (on/off, which plans, a company override),
 * sets limits apart from it, and sees connections and their history read-only (Kunal, 2026-11-30).
 */

/** A stand-in provider: GET /me answers 200 for the right token, 401 otherwise. */
function provider() {
  const state = { token: 'good-token-1234', calls: 0, lastAuth: '' as string | undefined };
  const server: Server = createServer((req, res) => {
    state.calls++;
    state.lastAuth = req.headers['x-token'] as string | undefined;
    res.setHeader('content-type', 'application/json');
    if (req.url?.startsWith('/v1/me')) {
      if (req.headers['x-token'] === state.token) return void res.end(JSON.stringify({ name: 'Acme Ops' }));
      res.statusCode = 401;
      return void res.end(JSON.stringify({ message: 'Invalid token' }));
    }
    res.statusCode = 404;
    res.end('{}');
  });
  return { state, server };
}

describe('API & Integrations (ADR 0104)', () => {
  let app: INestApplication;
  let owner: TestUser;
  let other: TestUser;
  let base: string;
  const fx = provider();
  let op: { get: (p: string) => request.Test; put: (p: string, b: object) => request.Test; post: (p: string, b: object) => request.Test; del: (p: string) => request.Test };
  const opEmail = `int-${randomUUID().slice(0, 8)}@platform.test`;
  const h = () => api(owner);
  const custom = (secret: string) => ({ base_url: base, auth_type: 'header', auth_name: 'X-Token', secret, test_path: '/me' });

  beforeAll(async () => {
    await new Promise<void>((r) => fx.server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(fx.server.address() as AddressInfo).port}/v1`;
    process.env.OPERATOR_JWT_SECRET = 'operator-secret-that-is-at-least-32-chars';
    const db = appClient();
    await db.platformOperator.create({ data: { email: opEmail, name: 'Integrations Ops', passwordHash: await new PasswordService().hash('operator-password-1'), role: 'ADMIN' } });
    await db.$disconnect();
    const owners = ownerClient();
    await owners.platformIntegration.deleteMany({});
    await owners.$disconnect();
    app = await startApp();
    const agent = request.agent(app.getHttpServer());
    await agent.post('/api/v1/operator/login').set('origin', ORIGIN).send({ email: opEmail, password: 'operator-password-1' }).expect(200);
    op = {
      get: (p) => agent.get(`/api/v1/operator${p}`),
      put: (p, b) => agent.put(`/api/v1/operator${p}`).set('origin', ORIGIN).send(b),
      post: (p, b) => agent.post(`/api/v1/operator${p}`).set('origin', ORIGIN).send(b),
      del: (p) => agent.delete(`/api/v1/operator${p}`).set('origin', ORIGIN),
    };
    owner = await registerUser(app, 'Integrations Co');
    other = await registerUser(app, 'Other Co');
  });

  afterAll(async () => {
    await app?.close();
    const owners = ownerClient();
    await owners.platformIntegration.deleteMany({});
    await owners.$disconnect();
    await new Promise<void>((r) => fx.server.close(() => r()));
  });

  it('offers only SampBidx, SampConnect and Email (SMTP) until the Console gives more (ADR 0142)', async () => {
    const rows = (await h().get('/org-integrations/catalogue').expect(200)).body as { key: string; status: string; availability: { state: string; via: string | null } }[];
    expect(rows.length).toBeGreaterThanOrEqual(100);
    const available = rows.filter((r) => r.availability.state === 'available').map((r) => r.key).sort();
    expect(available).toEqual(expect.arrayContaining(['sampbidx', 'sampconnect', 'smtp']));
    // Everything else is not given (Website enquiries joined the offered list, ADR 0149); the company dialer stays offered because it is set up in Calls.
    expect(available.filter((k) => !['sampbidx', 'sampconnect', 'sampconnect_calendar', 'smtp', 'website_enquiries', 'cloud_dialer'].includes(k))).toEqual([]);
    expect(rows.find((r) => r.key === 'hubspot')?.availability.state).toBe('not_offered');
    expect(rows.find((r) => r.key === 'microsoft_365')?.availability.state).toBe('not_offered');
    expect(rows.find((r) => r.key === 'sampconnect')).toMatchObject({ status: 'connect', availability: { state: 'available', via: 'plan' } });
    const refused = await h().post('/org-integrations/check', { key: 'custom_rest', values: custom('x') }).expect(403);
    expect(refused.body.error.message).toContain('has not been given to your organisation');

    // The Console gives custom APIs to this company only.
    const given = (await op.put(`/clients/${owner.tenantId}/integrations/custom_rest`, { mode: 'allow' }).expect(200)).body;
    expect(given).toMatchObject({ offeredByDefault: false, availability: { state: 'available', via: 'client' } });
    const list = (await op.get('/integrations/custom_rest/clients').expect(200)).body as { tenantId: string; mode: string; state: string }[];
    expect(list.find((c) => c.tenantId === owner.tenantId)).toMatchObject({ mode: 'allow', state: 'available' });
    expect(list.find((c) => c.tenantId === other.tenantId)).toMatchObject({ mode: 'default', state: 'not_offered' });
    expect(((await api(other).get('/org-integrations/catalogue').expect(200)).body as typeof rows).find((r) => r.key === 'custom_rest')?.availability.state).toBe('not_offered');
    expect(rows.find((r) => r.key === 'quickbooks')?.availability.state).toBe('coming_soon');
    expect(rows.find((r) => r.key === 'website_enquiries')).toMatchObject({ status: 'connect', category: 'leads' });
    expect(rows.find((r) => r.key === 'microsoft_365')).toMatchObject({ status: 'connect', auth: { type: 'oauth2', provider: 'microsoft' } });
    expect(rows.find((r) => r.key === 'cloud_dialer')).toMatchObject({ status: 'built_in', name: 'Dialer' });
    await setPlan(owner.tenantId, 'launch');
    const launch = (await h().get('/org-integrations/catalogue').expect(200)).body as { key: string; availability: { state: string } }[];
    expect(launch.find((r) => r.key === 'hubspot')?.availability.state).toBe('not_offered');
    expect(launch.find((r) => r.key === 'custom_rest')?.availability.state).toBe('available');
    expect(launch.find((r) => r.key === 'sampbidx')?.availability.state).toBe('available');
    await setPlan(owner.tenantId, 'enterprise_plus');
  });

  let connId = '';
  it('tests before saving, never saves keys that fail, and keeps keys sealed', async () => {
    const wrong = (await h().post('/org-integrations/check', { key: 'custom_rest', values: custom('nope') }).expect(200)).body;
    expect(wrong).toMatchObject({ ok: false, status: 401 });
    expect(wrong.message).toContain('Invalid token');
    const refused = await h().post('/org-integrations', { key: 'custom_rest', label: 'Acme ERP', values: custom('nope') }).expect(400);
    expect(refused.body.error.code).toBe('TEST_FAILED');
    expect((await h().get('/org-integrations').expect(200)).body).toHaveLength(0);

    const made = (await h().post('/org-integrations', { key: 'custom_rest', label: 'Acme ERP', values: custom(fx.state.token) }).expect(201)).body;
    connId = made.id;
    expect(made).toMatchObject({ state: 'connected', account: null, label: 'Acme ERP', callsThisMonth: 1 });
    expect(made.secretHints.secret).toBe('••••1234');
    expect(JSON.stringify(made)).not.toContain(fx.state.token);
    expect(made.events[0]).toMatchObject({ kind: 'connected', ok: true });
    const stored = await asTenant(owner.tenantId, (tx) => tx.orgIntegration.findFirst({ where: { id: connId } }));
    expect(stored!.credentialsEncrypted).toBeTruthy();
    expect(stored!.credentialsEncrypted).not.toContain(fx.state.token);
    expect(JSON.stringify(stored!.config)).not.toContain(fx.state.token);
  });

  it('shows a failing test as needing attention, and keeps the saved key when a change leaves it empty', async () => {
    fx.state.token = 'rotated-token-9999';
    const t = (await h().post(`/org-integrations/${connId}/test`).expect(200)).body;
    expect(t.ok).toBe(false);
    let d = (await h().get(`/org-integrations/${connId}`).expect(200)).body;
    expect(d.state).toBe('error');
    expect(d.lastError).toContain('refused the keys');
    expect(d.events[0]).toMatchObject({ kind: 'test_failed', ok: false });
    // A change without the secret keeps the old (now wrong) one, so it fails and nothing changes.
    await h().patch(`/org-integrations/${connId}`, { label: 'Acme ERP (live)', values: { ...custom(''), secret: '' } }).expect(400);
    d = (await h().patch(`/org-integrations/${connId}`, { label: 'Acme ERP (live)', values: custom('rotated-token-9999') }).expect(200)).body;
    expect(d).toMatchObject({ state: 'connected', label: 'Acme ERP (live)', secretHints: { secret: '••••9999' } });
    expect(d.usage[0].calls).toBeGreaterThanOrEqual(3);
    expect(d.usage[0].failures).toBeGreaterThanOrEqual(1);
  });

  it('keeps each organisation’s connections to itself and to its Super Workspace', async () => {
    await api(other).get(`/org-integrations/${connId}`).expect(404);
    expect((await api(other).get('/org-integrations').expect(200)).body).toHaveLength(0);
    const manager = await workspacePerson(app, owner, 'MANAGER', 'Mona Manager');
    await api(manager).get('/org-integrations').expect(403);
  });

  it('asks for the password to disconnect, then removes the keys and keeps the history', async () => {
    await h().post(`/org-integrations/${connId}/disconnect`).expect(403);
    const d = (await h().postConfirmed(`/org-integrations/${connId}/disconnect`).expect(200)).body;
    expect(d.state).toBe('disconnected');
    expect(d.secretHints).toEqual({});
    expect(d.events[0].kind).toBe('disconnected');
    const stored = await asTenant(owner.tenantId, (tx) => tx.orgIntegration.findFirst({ where: { id: connId } }));
    expect(stored!.credentialsEncrypted).toBeNull();
    await h().post(`/org-integrations/${connId}/test`).expect(409);
  });

  it('lets the Console grant the permission per plan and per company, with limits set apart', async () => {
    // The permission asks two things only: on or off, and which plans.
    await op.put('/integrations/hubspot/permission', { enabled: true, plans: ['enterprise'], maxConnections: 2 }).expect(400);
    await op.put('/integrations/hubspot/permission', { enabled: true, plans: ['enterprise'] }).expect(200);
    let row = ((await h().get('/org-integrations/catalogue').expect(200)).body as { key: string; availability: { state: string } }[]).find((r) => r.key === 'hubspot')!;
    expect(row.availability.state).toBe('not_in_plan');
    const refused = await h().post('/org-integrations', { key: 'hubspot', label: 'HubSpot', values: { access_token: 'pat-x' } }).expect(403);
    expect(refused.body.error.code).toBe('INTEGRATION_NOT_AVAILABLE');
    expect(refused.body.error.message).toContain('Contact your administrator');

    // One click in the plan matrix adds the client's plan.
    const toggled = (await op.put('/integrations/hubspot/plans/enterprise_plus', { included: true }).expect(200)).body;
    expect(toggled.plansIncluded).toEqual(expect.arrayContaining(['enterprise', 'enterprise_plus']));
    expect(toggled.permission).toBe('selected_plans');
    row = ((await h().get('/org-integrations/catalogue').expect(200)).body as typeof row[]).find((r) => r.key === 'hubspot')!;
    expect(row.availability.state).toBe('available');
    await op.put('/integrations/hubspot/plans/nope', { included: true }).expect(400);

    // A company override: Enabled for this company even when the plan leaves it out, or Disabled.
    await op.put('/integrations/hubspot/plans/enterprise_plus', { included: false }).expect(200);
    const access = (await op.put(`/clients/${owner.tenantId}/integrations/hubspot`, { mode: 'allow', note: 'Agreed with the Q4 renewal' }).expect(200)).body;
    expect(access.availability.state).toBe('available');
    expect(access.access).toMatchObject({ mode: 'allow', note: 'Agreed with the Q4 renewal' });

    // Limits live apart from the permission: one for every plan, or per plan.
    await op.put('/integrations/custom_rest/limits', { maxConnections: null, monthlyCalls: null, planLimits: { enterprise_plus: { maxConnections: 1, monthlyCalls: null } } }).expect(200);
    await h().post('/org-integrations', { key: 'custom_rest', label: 'Second', values: custom(fx.state.token) }).expect(201);
    const limited = await h().post('/org-integrations', { key: 'custom_rest', label: 'Third', values: custom(fx.state.token) }).expect(403);
    expect(limited.body.error.code).toBe('INTEGRATION_LIMIT');
    await op.put('/integrations/custom_rest/limits', { maxConnections: null, monthlyCalls: null, planLimits: { nope: { maxConnections: 1, monthlyCalls: null } } }).expect(400);
    await op.put('/integrations/custom_rest/limits', { maxConnections: null, monthlyCalls: null, planLimits: {} }).expect(200);

    await op.put(`/clients/${owner.tenantId}/integrations/custom_rest`, { mode: 'block', note: 'Security review' }).expect(200);
    expect((await h().post('/org-integrations/check', { key: 'custom_rest', values: custom(fx.state.token) }).expect(403)).body.error.code).toBe('INTEGRATION_NOT_AVAILABLE');
    await op.put(`/clients/${owner.tenantId}/integrations/custom_rest`, { mode: 'default', note: null }).expect(200);

    const off = (await op.put('/integrations/telegram/permission', { enabled: false, plans: null }).expect(200)).body;
    expect(off.permission).toBe('disabled');
    expect(((await api(other).get('/org-integrations/catalogue').expect(200)).body as { key: string; availability: { state: string } }[]).find((r) => r.key === 'telegram')!.availability.state).toBe('off');
    await op.put('/integrations/quickbooks/permission', { enabled: true, plans: null }).expect(400);

    const cat = (await op.get('/integrations').expect(200)).body as { key: string; clients: number; connections: number; permission: string; overrides: { allowed: number; blocked: number } }[];
    expect(cat.find((r) => r.key === 'custom_rest')).toMatchObject({ clients: 1, connections: 1, permission: 'chosen_companies', offeredByDefault: false });
    expect(cat.find((r) => r.key === 'sampbidx')).toMatchObject({ permission: 'enabled', offeredByDefault: true });
    // Back to the default after the block: the company had already connected it, so it keeps working.
    const kept = ((await h().get('/org-integrations/catalogue').expect(200)).body as { key: string; availability: { state: string; via: string | null } }[]).find((r) => r.key === 'custom_rest')!;
    expect(kept.availability).toMatchObject({ state: 'available', via: 'kept' });
    expect(cat.find((r) => r.key === 'hubspot')).toMatchObject({ permission: 'selected_plans', overrides: { allowed: 1, blocked: 0 } });
  });

  it('shows the Console every company’s connections and the audit log, without keys', async () => {
    const rows = (await op.get('/integrations/connections').expect(200)).body as { tenantId: string; client: string; key: string; state: string; connectedBy: string | null; permission: string }[];
    const mine = rows.filter((r) => r.tenantId === owner.tenantId);
    expect(mine.length).toBeGreaterThanOrEqual(2);
    expect(mine.find((r) => r.key === 'custom_rest' && r.state === 'connected')).toMatchObject({ client: 'Integrations Co', permission: 'available' });
    expect(mine.some((r) => r.state === 'disconnected')).toBe(true);
    expect(JSON.stringify(rows)).not.toContain(fx.state.token);
    expect(JSON.stringify(rows)).not.toContain('credentials');

    const log = (await op.get(`/integrations/activity?client=${owner.tenantId}`).expect(200)).body as { source: string; action: string; summary: string; client: string | null }[];
    expect(log.some((e) => e.source === 'console' && e.summary.includes('HubSpot'))).toBe(true);
    expect(log.some((e) => e.source === 'workspace')).toBe(true);
    expect(log.every((e) => e.client === null || e.client === 'Integrations Co')).toBe(true);
    expect(JSON.stringify(log)).not.toContain(fx.state.token);
    const all = (await op.get('/integrations/activity').expect(200)).body as unknown[];
    expect(all.length).toBeGreaterThanOrEqual(log.length);
  });

  it('lets the Console add a connection type that only the client connects', async () => {
    const type = {
      name: 'Acme Panel', category: 'research', description: 'Acme’s own panel platform.', baseUrl: base,
      auth: { type: 'header', header: 'X-Token', value: '{api_key}' },
      fields: [{ key: 'region', label: 'Region', kind: 'select', options: ['eu', 'us'] }, { key: 'api_key', label: 'API key', kind: 'secret' }],
      test: { method: 'GET', path: '/me', accountPath: 'name' }, setup: ['Ask Acme for a key.'], docsUrl: null, tier: 'all',
    };
    await op.post('/integrations/types', { ...type, baseUrl: `${base}/{missing}` }).expect(400);
    const made = (await op.post('/integrations/types', type).expect(201)).body;
    expect(made).toMatchObject({ key: 'console_acme_panel', permission: 'chosen_companies' });
    // Nobody sees a new tool until the Console gives it to them.
    type Row = { key: string; consoleMade?: boolean; availability: { state: string } };
    expect(((await h().get('/org-integrations/catalogue').expect(200)).body as Row[]).find((r) => r.key === made.key)).toMatchObject({ consoleMade: true, availability: { state: 'not_offered' } });
    await h().post('/org-integrations', { key: made.key, label: 'Too early', values: { region: 'eu', api_key: fx.state.token } }).expect(403);
    await op.put(`/clients/${owner.tenantId}/integrations/${made.key}`, { mode: 'allow' }).expect(200);
    expect(((await h().get('/org-integrations/catalogue').expect(200)).body as Row[]).find((r) => r.key === made.key)?.availability.state).toBe('available');
    expect(((await api(other).get('/org-integrations/catalogue').expect(200)).body as Row[]).find((r) => r.key === made.key)?.availability.state).toBe('not_offered');

    const on = (await h().post('/org-integrations', { key: made.key, label: 'Acme Panel EU', values: { region: 'eu', api_key: fx.state.token } }).expect(201)).body;
    expect(on).toMatchObject({ state: 'connected', account: 'Acme Ops', label: 'Acme Panel EU' });
    expect(fx.state.lastAuth).toBe(fx.state.token);

    const seen = ((await op.get(`/clients/${owner.tenantId}/integrations`).expect(200)).body as { key: string; connections: Record<string, unknown>[] }[]).find((r) => r.key === made.key)!;
    expect(seen.connections[0]).toMatchObject({ state: 'connected', account: 'Acme Ops', label: 'Acme Panel EU' });
    expect(Object.keys(seen.connections[0]!)).not.toContain('values');
    expect(JSON.stringify(seen)).not.toContain(fx.state.token);
    expect((await op.del(`/integrations/types/${made.key}`).expect(409)).body.error.code).toBe('IN_USE');

    // Taking it away to the default keeps the company's connection working; a block stops it.
    await op.put(`/clients/${owner.tenantId}/integrations/${made.key}`, { mode: 'default' }).expect(200);
    expect((await h().post(`/org-integrations/${on.id}/test`).expect(200)).body.ok).toBe(true);
    await op.put(`/clients/${owner.tenantId}/integrations/${made.key}`, { mode: 'block' }).expect(200);
    expect((await h().post(`/org-integrations/${on.id}/test`).expect(403)).body.error.code).toBe('INTEGRATION_NOT_AVAILABLE');
    const log = (await op.get(`/integrations/activity?client=${owner.tenantId}`).expect(200)).body as { summary: string }[];
    expect(log.some((e) => e.summary === 'Acme Panel: Given to this company')).toBe(true);
  });

  it('has no Console route that adds keys, prepares or switches a client connection on', async () => {
    for (const path of [
      `/clients/${owner.tenantId}/integrations/prepared`,
      `/clients/${owner.tenantId}/integrations/prepared/${connId}/activate`,
      `/clients/${owner.tenantId}/integrations/${connId}/test`,
      `/clients/${owner.tenantId}/integrations/${connId}/connect`,
    ]) {
      const res = await op.post(path, { key: 'custom_rest', label: 'x', values: { secret: 'sneaky' } });
      expect([404, 405]).toContain(res.status);
    }
    expect([404, 405]).toContain((await op.put('/integrations/hubspot/settings', { enabled: true, plans: null, addOn: true }).expect((r) => r)).status);
  });
});
