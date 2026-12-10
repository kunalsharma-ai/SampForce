import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { providerEnv, type ProviderFixture, startProviderFixture } from './fixtures/provider-fixture';
import { api, asTenant, giveIntegrations, registerUser, startApp, type TestUser, workspacePerson } from './helpers';

/**
 * Microsoft 365 and Google Workspace as company connections (ADR 0105): SampForce's Console grants the integration;
 * the client's Super Workspace admin presses Connect, signs in with the company account, and the connection shows as
 * Connected. This is the bug Kunal hit: Microsoft 365 enabled in the Console but nowhere for Frequent Research to
 * connect it. Runs the real Microsoft and Google adapters against the local provider stand-in.
 */
describe('company sign-in connections (Microsoft 365, Google Workspace)', () => {
  let app: INestApplication;
  let fixture: ProviderFixture;
  let owner: TestUser;
  const saved: Record<string, string | undefined> = {};
  const h = () => api(owner);

  beforeAll(async () => {
    fixture = await startProviderFixture();
    for (const [k, v] of Object.entries(providerEnv(fixture.url))) {
      saved[k] = process.env[k];
      process.env[k] = v;
    }
    app = await startApp();
    owner = await registerUser(app, 'Frequent Research');
    // ADR 0142: Microsoft 365 and Google Workspace reach a company only when the Console gives them.
    await giveIntegrations(owner.tenantId, 'microsoft_365', 'google_workspace');
  });

  afterAll(async () => {
    await app.close();
    await fixture.close();
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  /** What the browser does: open the sign-in address, the provider sends it back to the callback with a code. */
  async function signIn(url: string, code = 'good-code') {
    const auth = new URL(url);
    const provider = auth.pathname.includes('/ms/') ? 'microsoft' : 'google';
    expect(auth.searchParams.get('redirect_uri')).toBe(`http://localhost:3000/api/v1/integrations/${provider}/callback`);
    const res = await h().get(`/integrations/${provider}/callback?code=${code}&state=${encodeURIComponent(auth.searchParams.get('state')!)}`).expect(302);
    return { auth, location: res.headers.location as string };
  }

  let msId = '';
  it('connects Microsoft 365 for the whole company by signing in, and never shows the tokens', async () => {
    const cat = (await h().get('/org-integrations/catalogue').expect(200)).body as { key: string; availability: { state: string } }[];
    expect(cat.find((r) => r.key === 'microsoft_365')?.availability.state).toBe('available');
    // Keys cannot be typed in for a sign-in connection.
    expect((await h().post('/org-integrations', { key: 'microsoft_365', label: 'Microsoft 365', values: {} }).expect(400)).body.error.code).toBe('SIGN_IN_REQUIRED');

    const started = (await h().post('/org-integrations/oauth/start', { key: 'microsoft_365', label: 'Microsoft 365' }).expect(200)).body as { id: string; url: string };
    msId = started.id;
    expect((await h().get(`/org-integrations/${msId}`).expect(200)).body.state).toBe('connecting');
    const { auth, location } = await signIn(started.url);
    expect(auth.searchParams.get('client_id')).toBe('fixture-ms-client');
    expect(auth.searchParams.get('prompt')).toBe('select_account');
    expect(location).toBe(`http://localhost:3000/app/integrations?open=org:${msId}&connected=1`);

    const d = (await h().get(`/org-integrations/${msId}`).expect(200)).body;
    expect(d).toMatchObject({ key: 'microsoft_365', state: 'connected', account: 'Frequent Research (rep@seller.test)', oauth: true });
    expect(d.events.map((e: { kind: string }) => e.kind)).toEqual(expect.arrayContaining(['connecting', 'connected']));
    expect(JSON.stringify(d)).not.toMatch(/at-\d+|rt-1/);
    const stored = await asTenant(owner.tenantId, (tx) => tx.orgIntegration.findFirstOrThrow({ where: { id: msId } }));
    expect(stored.credentialsEncrypted).toMatch(/^v1\./);
    expect(stored.credentialsEncrypted).not.toContain('rt-1');

    const t = (await h().post(`/org-integrations/${msId}/test`).expect(200)).body;
    expect(t).toMatchObject({ ok: true, account: 'Frequent Research (rep@seller.test)' });
  });

  it('only lets the Super Workspace admin connect, and refuses a sign-in that is not theirs', async () => {
    const manager = await workspacePerson(app, owner, 'MANAGER', 'Mo Manager');
    await api(manager).post('/org-integrations/oauth/start', { key: 'microsoft_365', label: 'Mine' }).expect(403);
    const other = await registerUser(app, 'Someone Else');
    const started = (await h().post('/org-integrations/oauth/start', { key: 'google_workspace', label: 'Google Workspace' }).expect(200)).body as { id: string; url: string };
    const state = new URL(started.url).searchParams.get('state')!;
    const stolen = await api(other).get(`/integrations/google/callback?code=good-code&state=${encodeURIComponent(state)}`).expect(302);
    expect(stolen.headers.location).toContain('error=oauth_state_invalid');
    // Cancelling at Google marks the new connection as failed, with the reason.
    const cancelled = await h().get(`/integrations/google/callback?error=access_denied&state=${encodeURIComponent(state)}`).expect(302);
    expect(cancelled.headers.location).toBe(`http://localhost:3000/app/integrations?open=org:${started.id}&error=access_denied`);
    const d = (await h().get(`/org-integrations/${started.id}`).expect(200)).body;
    expect(d.state).toBe('error');
    expect(d.lastError).toContain('cancelled');
    // Signing in again from the same connection works.
    const again = (await h().post('/org-integrations/oauth/start', { key: 'google_workspace', label: 'Google Workspace', id: started.id }).expect(200)).body as { id: string; url: string };
    expect(again.id).toBe(started.id);
    await signIn(again.url);
    expect((await h().get(`/org-integrations/${started.id}`).expect(200)).body).toMatchObject({ state: 'connected', account: 'rep@seller.test' });
  });

  it('can use the company’s own Microsoft Entra app, which people’s mailboxes then use too', async () => {
    const half = await h().post('/org-integrations/oauth/start', { key: 'microsoft_365', label: 'Microsoft 365', id: msId, values: { client_id: 'frequent-entra-app' } }).expect(400);
    expect(half.body.error.message).toContain('client secret');
    const started = (await h().post('/org-integrations/oauth/start', { key: 'microsoft_365', label: 'Microsoft 365', id: msId, values: { client_id: 'frequent-entra-app', client_secret: 'own-app-secret-5678', directory: 'frequentresearch.onmicrosoft.com' } }).expect(200)).body as { id: string; url: string };
    const { auth } = await signIn(started.url);
    expect(auth.searchParams.get('client_id')).toBe('frequent-entra-app');
    expect(auth.pathname).toContain('/frequentresearch.onmicrosoft.com/');
    const token = fixture.state.requests.filter((r) => r.path.endsWith('/oauth2/v2.0/token')).at(-1)!;
    expect(new URLSearchParams(token.body).get('client_id')).toBe('frequent-entra-app');
    const d = (await h().get(`/org-integrations/${msId}`).expect(200)).body;
    expect(d).toMatchObject({ state: 'connected', config: { client_id: 'frequent-entra-app' }, secretHints: { client_secret: '••••5678' } });
    expect(d.events.some((e: { kind: string }) => e.kind === 'reconnected')).toBe(true);
    expect(JSON.stringify(d)).not.toContain('own-app-secret-5678');

    // A person linking their own mailbox now signs in through the company's app.
    const { url } = (await h().post('/integrations/microsoft/connect').expect(200)).body as { url: string };
    expect(new URL(url).searchParams.get('client_id')).toBe('frequent-entra-app');
  });

  it('asks to sign in again when Microsoft no longer accepts the saved sign-in', async () => {
    fixture.state.revoked = true;
    try {
      const t = (await h().post(`/org-integrations/${msId}/test`).expect(200)).body;
      expect(t.ok).toBe(false);
      expect(t.message).toContain('Reconnect');
      expect((await h().get(`/org-integrations/${msId}`).expect(200)).body.state).toBe('reauth');
    } finally {
      fixture.state.revoked = false;
    }
  });

  it('is refused when SampForce has not granted Microsoft 365 to the company', async () => {
    await asTenant(owner.tenantId, (tx) => tx.tenantIntegrationAccess.update({ where: { tenantId_key: { tenantId: owner.tenantId, key: 'microsoft_365' } }, data: { mode: 'block' } }));
    try {
      const res = await h().post('/org-integrations/oauth/start', { key: 'microsoft_365', label: 'Microsoft 365' }).expect(403);
      expect(res.body.error.code).toBe('INTEGRATION_NOT_AVAILABLE');
      expect(res.body.error.message).toContain('Contact your administrator');
    } finally {
      await giveIntegrations(owner.tenantId, 'microsoft_365');
    }
  });
});
