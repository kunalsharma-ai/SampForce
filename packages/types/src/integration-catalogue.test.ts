import { describe, expect, it } from 'vitest';
import {
  buildTestRequest,
  consolePermission,
  OFFERED_BY_DEFAULT,
  plansIncluding,
  DEFAULT_INTEGRATION_SETTINGS,
  fillUrl,
  INTEGRATION_BY_KEY,
  INTEGRATION_CATALOGUE,
  INTEGRATION_CATEGORIES,
  integrationAvailability,
  IntegrationTemplateError,
  parseHeaderLines,
  readPath,
  tierIncludes,
} from './integration-catalogue';
import { FEATURE_KEYS } from './features';

const placeholders = (s: string | undefined) => [...(s ?? '').matchAll(/\{(\w+)\}/g)].map((m) => m[1]!);

describe('the integration catalogue', () => {
  it('has unique keys, known categories and over a hundred entries', () => {
    const keys = INTEGRATION_CATALOGUE.map((e) => e.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.length).toBeGreaterThanOrEqual(100);
    for (const e of INTEGRATION_CATALOGUE) expect(INTEGRATION_CATEGORIES).toContain(e.category);
    for (const c of INTEGRATION_CATEGORIES) expect(INTEGRATION_CATALOGUE.some((e) => e.category === c), c).toBe(true);
  });

  it('gives every connect entry a test, and every placeholder a field', () => {
    for (const e of INTEGRATION_CATALOGUE.filter((x) => x.status === 'connect' && x.auth?.type !== 'oauth2')) {
      expect(e.test, e.key).toBeDefined();
      expect(e.baseUrl, e.key).toBeDefined();
      const fields = new Set((e.fields ?? []).map((x) => x.key));
      const auth = e.auth && e.auth.type !== 'none' && e.auth.type !== 'custom' ? Object.values(e.auth).join(' ') : '';
      for (const p of [...placeholders(e.baseUrl), ...placeholders(e.test?.path), ...placeholders(auth), ...Object.values(e.test?.headers ?? {}).flatMap(placeholders)]) expect(fields.has(p), `${e.key}: {${p}}`).toBe(true);
      expect(e.setup?.length, e.key).toBeGreaterThan(0);
    }
  });

  it('points built-in entries at a screen and a real plan feature', () => {
    for (const e of INTEGRATION_CATALOGUE.filter((x) => x.status === 'built_in')) {
      expect(e.builtIn?.href, e.key).toMatch(/^\/app\//);
      if (e.builtIn?.feature) expect(FEATURE_KEYS, e.key).toContain(e.builtIn.feature);
    }
  });

  it('connects Microsoft 365 and Google Workspace by signing in, with the company\'s own app optional (ADR 0105)', () => {
    const signIn = INTEGRATION_CATALOGUE.filter((x) => x.auth?.type === 'oauth2');
    expect(signIn.map((e) => e.key).sort()).toEqual(['google_workspace', 'microsoft_365']);
    for (const e of signIn) {
      expect(e.status, e.key).toBe('connect');
      expect((e.fields ?? []).every((f) => !f.required), e.key).toBe(true);
      expect(e.setup?.length, e.key).toBeGreaterThan(0);
      expect(e.afterConnect?.href, e.key).toMatch(/^\/app\//);
    }
  });

  it('builds a test request for every connect entry from made-up values', () => {
    for (const e of INTEGRATION_CATALOGUE.filter((x) => x.status === 'connect' && x.auth?.type !== 'oauth2')) {
      const values = Object.fromEntries((e.fields ?? []).map((x) => [x.key, x.kind === 'url' ? 'https://example.com' : x.options?.[0] ?? 'abc123']));
      const req = buildTestRequest(e, values);
      expect(req, e.key).not.toBeNull();
      expect(new URL(req!.url).protocol, e.key).toBe('https:');
    }
  });
});

describe('filling addresses', () => {
  it('signs in the way each provider expects', () => {
    const hub = buildTestRequest(INTEGRATION_BY_KEY.hubspot!, { access_token: 'pat-1' })!;
    expect(hub).toMatchObject({ method: 'GET', url: 'https://api.hubapi.com/account-info/v3/details' });
    expect(hub.headers.Authorization).toBe('Bearer pat-1');
    const pd = buildTestRequest(INTEGRATION_BY_KEY.pipedrive!, { api_key: 'k&1' })!;
    expect(pd.url).toBe('https://api.pipedrive.com/v1/users/me?api_token=k%261');
    const jira = buildTestRequest(INTEGRATION_BY_KEY.jira!, { site: 'Acme', email: 'a@b.co', api_key: 't' })!;
    expect(jira.url).toBe('https://acme.atlassian.net/rest/api/3/myself');
    expect(jira.headers.Authorization).toBe(`Basic ${Buffer.from('a@b.co:t').toString('base64')}`);
  });

  it('refuses values that would move the request to another server', () => {
    expect(() => fillUrl('https://{site}.atlassian.net/x', { site: 'evil.com/' })).toThrow(IntegrationTemplateError);
    expect(() => fillUrl('https://{site}.atlassian.net/x', { site: 'a@b' })).toThrow(IntegrationTemplateError);
    expect(() => fillUrl('{base_url}/api', { base_url: 'javascript:alert(1)' })).toThrow(IntegrationTemplateError);
    expect(fillUrl('https://h.io/u/{id}', { id: '../../admin' })).toBe('https://h.io/u/..%2F..%2Fadmin');
  });

  it('builds a custom REST request from the organisation’s own choices', () => {
    const e = INTEGRATION_BY_KEY.custom_rest!;
    const req = buildTestRequest(e, { base_url: 'https://api.acme.io/v2/', auth_type: 'header', auth_name: 'X-Token', secret: 's3', headers: 'X-Tenant: 7; Accept-Language: en', test_path: '/me' })!;
    expect(req.url).toBe('https://api.acme.io/v2/me');
    expect(req.headers).toMatchObject({ 'X-Token': 's3', 'X-Tenant': '7', 'Accept-Language': 'en' });
    expect(buildTestRequest(e, { base_url: 'https://api.acme.io', auth_type: 'none' })).toBeNull();
    expect(() => buildTestRequest(e, { base_url: 'https://api.acme.io', auth_type: 'none', test_path: 'https://other.io/x' })).toThrow(IntegrationTemplateError);
    expect(() => parseHeaderLines('Bad header')).toThrow(IntegrationTemplateError);
    expect(readPath({ a: { b: 1 } }, 'a.b')).toBe(1);
  });
});

describe('availability', () => {
  // A key offered to every client, so the tier still decides until the Console picks plans.
  const entry = { key: 'sampconnect', status: 'connect' as const, tier: 'growth' as const };
  const s = DEFAULT_INTEGRATION_SETTINGS;
  it('follows the tier until the Console picks plans, and its own plans always include it', () => {
    expect(tierIncludes('growth', 'launch')).toBe(false);
    expect(tierIncludes('growth', 'growth')).toBe(true);
    expect(tierIncludes('business', 'custom_acme')).toBe(true);
    expect(integrationAvailability(entry, s, null, 'launch').state).toBe('not_in_plan');
    expect(integrationAvailability(entry, { ...s, plans: ['launch'] }, null, 'launch')).toMatchObject({ state: 'available', via: 'plan' });
  });

  it('puts SampForce’s switch and the client block before everything, and add-ons after', () => {
    expect(integrationAvailability(entry, { ...s, enabled: false }, { mode: 'allow', addOn: true, maxConnections: null, monthlyCalls: null, note: null }, 'growth').state).toBe('off');
    expect(integrationAvailability(entry, s, { mode: 'block', addOn: false, maxConnections: null, monthlyCalls: null, note: null }, 'growth').state).toBe('blocked');
    expect(integrationAvailability(entry, { ...s, addOn: true }, null, 'growth').state).toBe('add_on');
    expect(integrationAvailability(entry, { ...s, addOn: true }, { mode: 'default', addOn: true, maxConnections: 2, monthlyCalls: null, note: null }, 'growth')).toMatchObject({ state: 'available', via: 'add_on', maxConnections: 2 });
    expect(integrationAvailability({ key: 'x', status: 'coming_soon', tier: 'all' }, s, { mode: 'allow', addOn: false, maxConnections: null, monthlyCalls: null, note: null }, 'growth').state).toBe('coming_soon');
    expect(integrationAvailability({ key: 'sampbidx', status: 'built_in', tier: 'all' }, s, null, 'growth', false).state).toBe('not_in_plan');
  });

  it('offers only SampBidx, SampConnect, its calendar and Email (SMTP) until the Console gives more (ADR 0137)', () => {
    const allow = { mode: 'allow' as const, addOn: false, maxConnections: null, monthlyCalls: null, note: null };
    for (const key of OFFERED_BY_DEFAULT) {
      const e = INTEGRATION_CATALOGUE.find((x) => x.key === key);
      if (e) expect(integrationAvailability(e, s, null, 'launch')).toMatchObject({ state: 'available', via: 'plan' });
    }
    const hubspot = INTEGRATION_CATALOGUE.find((x) => x.key === 'hubspot')!;
    expect(integrationAvailability(hubspot, s, null, 'enterprise').state).toBe('not_offered');
    expect(integrationAvailability(hubspot, s, allow, 'launch')).toMatchObject({ state: 'available', via: 'client' });
    expect(integrationAvailability(hubspot, { ...s, plans: ['growth'] }, null, 'growth')).toMatchObject({ state: 'available', via: 'plan' });
    expect(integrationAvailability(hubspot, { ...s, plans: ['growth'] }, null, 'launch').state).toBe('not_in_plan');
    // Connected before: keeps working; an explicit Disabled or block still wins.
    expect(integrationAvailability(hubspot, s, null, 'launch', true, true)).toMatchObject({ state: 'available', via: 'kept' });
    expect(integrationAvailability(hubspot, { ...s, enabled: false }, null, 'launch', true, true).state).toBe('off');
    expect(integrationAvailability(hubspot, s, { ...allow, mode: 'block' }, 'launch', true, true).state).toBe('blocked');
    expect(consolePermission(hubspot, s, ['launch', 'growth'])).toBe('chosen_companies');
    expect(plansIncluding(hubspot, s, ['launch', 'growth'])).toEqual([]);
    expect(INTEGRATION_CATALOGUE.find((x) => x.key === 'sampconnect')?.status).toBe('connect');
  });
});
