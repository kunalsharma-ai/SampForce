import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PasswordService } from '../src/auth/password.service';
import { api, appClient, asTenant, ORIGIN, ownerClient, registerUser, setPlan, startApp, type TestUser, workspacePerson } from './helpers';

/**
 * API & Integrations (ADR 0104): each organisation's Super Workspace connects, tests and disconnects its own
 * integrations; the Console controls the catalogue, availability, add-ons and limits, and can prepare a connection
 * but never add keys or switch one on (Kunal, 2026-11-28).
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

  it('lists the whole catalogue with what this organisation may use', async () => {
    const rows = (await h().get('/org-integrations/catalogue').expect(200)).body as { key: string; status: string; availability: { state: string } }[];
    expect(rows.length).toBeGreaterThanOrEqual(100);
    expect(rows.find((r) => r.key === 'hubspot')?.availability.state).toBe('available');
    expect(rows.find((r) => r.key === 'quickbooks')?.availability.state).toBe('coming_soon');
    expect(rows.find((r) => r.key === 'website_enquiries')?.status).toBe('built_in');
    await setPlan(owner.tenantId, 'launch');
    const launch = (await h().get('/org-integrations/catalogue').expect(200)).body as { key: string; availability: { state: string } }[];
    expect(launch.find((r) => r.key === 'hubspot')?.availability.state).toBe('not_in_plan');
    expect(launch.find((r) => r.key === 'custom_rest')?.availability.state).toBe('available');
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

  it('lets the Console control availability, add-ons and limits for each client', async () => {
    const settings = { enabled: true, plans: null, addOn: true, addOnNote: '₹2,000 a month', maxConnections: null, monthlyCalls: 5000, shareDown: true };
    await op.put('/integrations/hubspot/settings', settings).expect(200);
    let row = ((await h().get('/org-integrations/catalogue').expect(200)).body as { key: string; availability: { state: string }; addOnNote: string }[]).find((r) => r.key === 'hubspot')!;
    expect(row.availability.state).toBe('add_on');
    expect(row.addOnNote).toBe('₹2,000 a month');
    const refused = await h().post('/org-integrations', { key: 'hubspot', label: 'HubSpot', values: { access_token: 'pat-x' } }).expect(403);
    expect(refused.body.error.code).toBe('INTEGRATION_NOT_AVAILABLE');

    const access = (await op.put(`/clients/${owner.tenantId}/integrations/hubspot`, { mode: 'default', addOn: true, maxConnections: 1, monthlyCalls: null, note: 'Bought with the Q4 renewal' }).expect(200)).body;
    expect(access.availability).toMatchObject({ state: 'available', via: 'add_on', maxConnections: 1, monthlyCalls: 5000 });
    const history = await asTenant(owner.tenantId, (tx) => tx.subscriptionEvent.findMany({ where: { tenantId: owner.tenantId } }));
    expect(history.some((e) => (e.changes as string[]).some((c) => c.includes('Add-on HubSpot: added')))).toBe(true);
    row = ((await h().get('/org-integrations/catalogue').expect(200)).body as typeof row[]).find((r) => r.key === 'hubspot')!;
    expect(row.availability.state).toBe('available');

    await op.put(`/clients/${owner.tenantId}/integrations/custom_rest`, { mode: 'default', addOn: false, maxConnections: 1, monthlyCalls: null, note: null }).expect(200);
    await h().post('/org-integrations', { key: 'custom_rest', label: 'Second', values: custom(fx.state.token) }).expect(201);
    const limited = await h().post('/org-integrations', { key: 'custom_rest', label: 'Third', values: custom(fx.state.token) }).expect(403);
    expect(limited.body.error.code).toBe('INTEGRATION_LIMIT');

    await op.put(`/clients/${owner.tenantId}/integrations/custom_rest`, { mode: 'block', addOn: false, maxConnections: null, monthlyCalls: null, note: 'Security review' }).expect(200);
    expect((await h().post('/org-integrations/check', { key: 'custom_rest', values: custom(fx.state.token) }).expect(403)).body.error.code).toBe('INTEGRATION_NOT_AVAILABLE');
    await op.put(`/clients/${owner.tenantId}/integrations/custom_rest`, { mode: 'default', addOn: false, maxConnections: null, monthlyCalls: null, note: null }).expect(200);

    await op.put('/integrations/telegram/settings', { ...settings, enabled: false, addOn: false, addOnNote: null }).expect(200);
    expect(((await api(other).get('/org-integrations/catalogue').expect(200)).body as { key: string; availability: { state: string } }[]).find((r) => r.key === 'telegram')!.availability.state).toBe('off');
    const cat = (await op.get('/integrations').expect(200)).body as { key: string; clients: number; connections: number }[];
    expect(cat.find((r) => r.key === 'custom_rest')).toMatchObject({ clients: 1, connections: 1 });
  });

  it('lets the Console add a connection type and prepare it for a client, which only the client switches on', async () => {
    const type = {
      name: 'Acme Panel', category: 'research', description: 'Acme’s own panel platform.', baseUrl: base,
      auth: { type: 'header', header: 'X-Token', value: '{api_key}' },
      fields: [{ key: 'region', label: 'Region', kind: 'select', options: ['eu', 'us'] }, { key: 'api_key', label: 'API key', kind: 'secret' }],
      test: { method: 'GET', path: '/me', accountPath: 'name' }, setup: ['Ask Acme for a key.'], docsUrl: null, tier: 'all',
    };
    await op.post('/integrations/types', { ...type, baseUrl: `${base}/{missing}` }).expect(400);
    const made = (await op.post('/integrations/types', type).expect(201)).body;
    expect(made.key).toBe('console_acme_panel');
    expect(((await h().get('/org-integrations/catalogue').expect(200)).body as { key: string; consoleMade?: boolean }[]).find((r) => r.key === made.key)?.consoleMade).toBe(true);

    const keyRefused = await op.post(`/clients/${owner.tenantId}/integrations/prepared`, { key: made.key, label: 'Acme Panel', values: { region: 'eu', api_key: 'sneaky' } }).expect(400);
    expect(keyRefused.body.error.message).toContain('never enters');
    const prepared = (await op.post(`/clients/${owner.tenantId}/integrations/prepared`, { key: made.key, label: 'Acme Panel EU', values: { region: 'eu' }, note: 'Agreed on the call' }).expect(201)).body;
    const pid = prepared.connections[0].id as string;
    expect(prepared.connections[0]).toMatchObject({ state: 'prepared', prepared: true, values: { region: 'eu' } });

    let mine = (await h().get('/org-integrations').expect(200)).body as { id: string; state: string; preparedBy: string; config: Record<string, string> }[];
    expect(mine.find((c) => c.id === pid)).toMatchObject({ state: 'prepared', preparedBy: 'Integrations Ops', config: { region: 'eu' } });
    await h().post(`/org-integrations/${pid}/test`).expect(409);
    await op.put(`/clients/${owner.tenantId}/integrations/prepared/${pid}`, { key: made.key, label: 'Acme Panel (EU)', values: { region: 'eu' } }).expect(200);

    const on = (await h().patch(`/org-integrations/${pid}`, { values: { region: 'eu', api_key: fx.state.token } }).expect(200)).body;
    expect(on).toMatchObject({ state: 'connected', account: 'Acme Ops', label: 'Acme Panel (EU)' });
    expect(on.events.map((e: { kind: string }) => e.kind)).toEqual(expect.arrayContaining(['prepared', 'activated']));
    expect(fx.state.lastAuth).toBe(fx.state.token);

    // Once the client switched it on, the Console can neither change nor withdraw it, and sees its status only.
    expect((await op.put(`/clients/${owner.tenantId}/integrations/prepared/${pid}`, { key: made.key, label: 'x', values: {} }).expect(409)).body.error.code).toBe('NOT_PREPARED');
    await op.del(`/clients/${owner.tenantId}/integrations/prepared/${pid}`).expect(409);
    const seen = ((await op.get(`/clients/${owner.tenantId}/integrations`).expect(200)).body as { key: string; connections: { id: string; values: unknown; state: string }[] }[]).find((r) => r.key === made.key)!;
    expect(seen.connections[0]).toMatchObject({ state: 'connected', values: null });
    expect(JSON.stringify(seen)).not.toContain(fx.state.token);
    expect((await op.del(`/integrations/types/${made.key}`).expect(409)).body.error.code).toBe('IN_USE');

    // A prepared connection the client never switched on can be withdrawn.
    const again = (await op.post(`/clients/${other.tenantId}/integrations/prepared`, { key: made.key, label: 'For Other', values: {} }).expect(201)).body;
    await op.del(`/clients/${other.tenantId}/integrations/prepared/${again.connections[0].id}`).expect(204);
    mine = (await api(other).get('/org-integrations').expect(200)).body;
    expect(mine).toHaveLength(0);
  });

  it('has no Console route that adds keys or switches a client connection on', async () => {
    for (const path of [`/clients/${owner.tenantId}/integrations/prepared/${connId}/activate`, `/clients/${owner.tenantId}/integrations/${connId}/test`]) {
      const res = await op.post(path, {});
      expect([404, 405]).toContain(res.status);
    }
  });
});
