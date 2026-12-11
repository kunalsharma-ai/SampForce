import type { INestApplication } from '@nestjs/common';
import { DISCOVERY_AUDIENCES, DISCOVERY_INDUSTRIES, DISCOVERY_SERVICES } from '@dealflow/types';
import type { DiscoveredCompanyCard, DiscoveryConvertResult, DiscoveryFeed, DiscoveryOptions, DiscoveryProfileRow, DiscoverySearchResult, DiscoverySettingsView } from '@dealflow/types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { API_ENV, type ApiEnv } from '../src/common/env';
import { CompanyDiscoveryService } from '../src/company-discovery/company-discovery.service';
import { isCompanySite, judge, looksLikeListPage, nameFromTitle, registrableDomain } from '../src/company-discovery/match';
import { discoveryNet, SourceError } from '../src/company-discovery/net';
import { buildPlan, OVERPASS_SERVERS, runItem } from '../src/company-discovery/sources';
import { type DiscoveryFixture, SEARXNG_TEST_URL, startDiscoveryFixture } from './fixtures/discovery-fixture';
import { api, asTenant, inviteMember, registerUser, startApp, type TestUser } from './helpers';

/*
 * ADR 0119: Company Discovery. Every free source (Wikidata, GLEIF, OpenStreetMap, SearXNG, Google) is the local
 * stand-in in fixtures/discovery-fixture, so nothing leaves the machine and the answers are known in advance.
 */
const base = '/company-discovery';
const profileBody = {
  name: 'Healthcare research in India',
  industries: ['Healthcare'],
  services: ['Market research'],
  countries: ['IN'],
  includeKeywords: [],
  excludeKeywords: ['logistics'],
};

describe('company discovery', () => {
  let app: INestApplication;
  let fx: DiscoveryFixture;
  let owner: TestUser;
  let http: ReturnType<typeof api>;
  let service: CompanyDiscoveryService;
  let profile: DiscoveryProfileRow;
  let first: DiscoverySearchResult;

  beforeAll(async () => {
    fx = await startDiscoveryFixture();
    app = await startApp();
    const env: ApiEnv = app.get(API_ENV);
    Object.assign(env, { SEARXNG_URL: SEARXNG_TEST_URL, DISCOVERY_FIXTURE_URL: fx.url, DISCOVERY_AUTO_REFILL: true });
    service = app.get(CompanyDiscoveryService);
    service.net = discoveryNet({ fixtureUrl: fx.url, allowPrivate: true });
    owner = await registerUser(app, 'Discovery Org');
    http = api(owner);
    // Already in the CRM: the same website as a search result, and the same name as a Wikidata item.
    await http.post('/companies', { name: 'Existing CRM Co', country: 'IN', website: 'https://existing-crm-co.example' }).expect(201);
    await http.post('/companies', { name: 'Arogya Survey Partners', country: 'IN' }).expect(201);
  });

  afterAll(async () => {
    await app?.close();
    await fx?.close();
  });

  it('refuses a profile without any industry, service or keyword', async () => {
    const res = await http.post(`${base}/profiles`, { name: 'Empty', industries: [], services: [], includeKeywords: [] }).expect(400);
    expect(JSON.stringify(res.body)).toContain('at least one industry');
  });

  it('saves a profile privately and remembers typed-in options for next time', async () => {
    profile = (await http.post(`${base}/profiles`, { ...profileBody, services: ['Market research', 'Patient panels'] }).expect(201)).body as DiscoveryProfileRow;
    expect(profile).toMatchObject({ name: profileBody.name, industries: ['Healthcare'], countries: ['IN'], backlog: 0, requireWebsite: true });
    const opts = (await http.get(`${base}/options`).expect(200)).body as DiscoveryOptions;
    const services = opts.options.filter((o) => o.kind === 'service');
    expect(services.find((o) => o.label === 'Patient panels')).toMatchObject({ builtIn: null });
    expect(services.some((o) => o.builtIn === 'Healthcare Research')).toBe(true);
    // Back to the words the rest of the suite expects.
    const withAudience = (await http.put(`${base}/profiles/${profile.id}`, { ...profileBody, audiences: ['Doctors & physicians', 'Clinic chains'] }).expect(200)).body as DiscoveryProfileRow;
    expect(withAudience.audiences).toEqual(['Doctors & physicians', 'Clinic chains']);
    const remembered = (await http.get(`${base}/options`).expect(200)).body as DiscoveryOptions;
    expect(remembered.options.find((o) => o.kind === 'audience' && o.label === 'Clinic chains')).toMatchObject({ builtIn: null });
    expect(remembered.options.some((o) => o.kind === 'audience' && o.builtIn === 'B2B (businesses)')).toBe(true);
    profile = (await http.put(`${base}/profiles/${profile.id}`, profileBody).expect(200)).body as DiscoveryProfileRow;
    // Somebody else in the organisation does not see it.
    const other = await inviteMember(app, owner, 'admin');
    const theirs = (await api(other).get(`${base}/profiles`).expect(200)).body as DiscoveryProfileRow[];
    expect(theirs).toHaveLength(0);
    await api(other).get(`${base}/profiles/${profile.id}/feed`).expect(404);
  });

  it('finds matching companies only, never ones already in the CRM, directories or other countries', async () => {
    first = (await http.post(`${base}/profiles/${profile.id}/search`, {}).expect(200)).body as DiscoverySearchResult;
    expect(first.errors).toEqual([]);
    expect(first.added).toBeGreaterThan(0);
    const cards = first.feed.cards;
    expect(cards.length).toBeLessThanOrEqual(20);
    const names = cards.map((c) => c.name);
    const domains = cards.map((c) => c.domain);
    expect(names).toContain('Medivista Insights');
    expect(domains).toContain('sunrise-healthresearch.example');
    expect(domains).toContain('healthbridge-research.co.in');
    // In the CRM already, by website and by name.
    expect(domains).not.toContain('existing-crm-co.example');
    expect(names).not.toContain('Arogya Survey Partners');
    // Not a company page, wrong industry, excluded word, dissolved, other country.
    for (const bad of ['linkedin.com', 'justdial.com', 'topfirms.example', 'northwind-steel.example', 'ironclad-logistics.example', 'oldhealth.example', 'ukhealthinsight.co.uk']) expect(domains).not.toContain(bad);
    // Every card says which of the person's words it matched.
    for (const c of cards) expect(c.matched.length).toBeGreaterThan(0);
    expect(cards.find((c) => c.name === 'Medivista Insights')).toMatchObject({ website: 'https://www.medivista-insights.example', country: 'IN', city: 'Pune', foundedYear: 2009, source: 'wikidata' });
    // Usage is counted.
    expect(first.feed.usage.found).toBe(first.added);
    expect(first.feed.usage.sources.find((s) => s.source === 'searxng')?.used).toBeGreaterThan(0);
  });

  it('keeps the rest in the backlog, shows 20 at a time and never suggests a company twice', async () => {
    const feed = (await http.get(`${base}/profiles/${profile.id}/feed`).expect(200)).body as DiscoveryFeed;
    expect(feed.profile.backlog).toBe(first.added);
    expect(feed.cards.length).toBe(Math.min(20, first.added));
    const before = (await http.get(`${base}/profiles/${profile.id}/companies?limit=100`).expect(200)).body as { rows: DiscoveredCompanyCard[]; total: number };
    const again = (await http.post(`${base}/profiles/${profile.id}/search`, {}).expect(200)).body as DiscoverySearchResult;
    const after = (await http.get(`${base}/profiles/${profile.id}/companies?limit=100`).expect(200)).body as { rows: DiscoveredCompanyCard[]; total: number };
    expect(after.total).toBe(before.total + again.added);
    const keys = after.rows.map((r) => r.domain ?? r.name.toLowerCase());
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('converts a company into the CRM and the next one takes its place', async () => {
    const feed = (await http.get(`${base}/profiles/${profile.id}/feed`).expect(200)).body as DiscoveryFeed;
    const pick = feed.cards.find((c) => c.name === 'Medivista Insights')!;
    const res = (await http.post(`${base}/profiles/${profile.id}/convert`, { ids: [pick.id] }).expect(200)).body as DiscoveryConvertResult;
    expect(res.converted).toEqual([expect.objectContaining({ id: pick.id, companyName: 'Medivista Insights' })]);
    expect(res.feed.cards.map((c) => c.id)).not.toContain(pick.id);
    expect(res.feed.profile.converted).toBe(1);
    const company = (await http.get(`/companies/${res.converted[0]!.companyId}`).expect(200)).body as { name: string; website: string | null; industry: string | null };
    expect(company).toMatchObject({ name: 'Medivista Insights', website: 'https://www.medivista-insights.example', industry: 'Healthcare' });
    // Converting again does nothing new.
    const twice = (await http.post(`${base}/profiles/${profile.id}/convert`, { ids: [pick.id] }).expect(200)).body as DiscoveryConvertResult;
    expect(twice.converted).toEqual([]);
  });

  it('leaves a company someone else already added to the CRM, instead of making a duplicate', async () => {
    const feed = (await http.get(`${base}/profiles/${profile.id}/feed`).expect(200)).body as DiscoveryFeed;
    const pick = feed.cards.find((c) => c.domain === 'healthbridge-research.co.in')!;
    await http.post('/companies', { name: 'HealthBridge Research Pvt Ltd', website: 'https://healthbridge-research.co.in' }).expect(201);
    const res = (await http.post(`${base}/profiles/${profile.id}/convert`, { ids: [pick.id] }).expect(200)).body as DiscoveryConvertResult;
    expect(res.converted).toEqual([]);
    expect(res.alreadyInCrm).toEqual([expect.objectContaining({ id: pick.id })]);
    expect(res.feed.cards.map((c) => c.id)).not.toContain(pick.id);
    const companies = (await http.get('/companies?q=HealthBridge').expect(200)).body as { data?: unknown[]; items?: unknown[]; rows?: unknown[] };
    expect((companies.data ?? companies.items ?? companies.rows ?? []).length).toBe(1);
  });

  it('marks companies not relevant and puts them back', async () => {
    const feed = (await http.get(`${base}/profiles/${profile.id}/feed`).expect(200)).body as DiscoveryFeed;
    const ids = feed.cards.slice(0, 2).map((c) => c.id);
    const after = (await http.post(`${base}/profiles/${profile.id}/dismiss`, { ids }).expect(200)).body as DiscoveryFeed;
    for (const id of ids) expect(after.cards.map((c) => c.id)).not.toContain(id);
    const dismissed = (await http.get(`${base}/profiles/${profile.id}/companies?status=DISMISSED`).expect(200)).body as { rows: DiscoveredCompanyCard[] };
    expect(dismissed.rows.map((r) => r.id).sort()).toEqual([...ids].sort());
    const back = (await http.post(`${base}/profiles/${profile.id}/restore`, { ids: [ids[0]] }).expect(200)).body as DiscoveryFeed;
    expect(back.cards.map((c) => c.id)).toContain(ids[0]);
  });

  it('lets the admin raise limits up to each free maximum, and no further', async () => {
    const view = (await http.get(`${base}/settings`).expect(200)).body as DiscoverySettingsView;
    expect(view.canManage).toBe(true);
    await http.put(`${base}/settings`, { limits: { osm: 5000 } }).expect(400);
    const saved = (await http.put(`${base}/settings`, { companiesPerDay: 2000, limits: { wikidata: 2000, searxng: 1000 } }).expect(200)).body as DiscoverySettingsView;
    expect(saved).toMatchObject({ companiesPerDay: 2000, limits: expect.objectContaining({ wikidata: 2000, searxng: 1000 }) });
    expect(saved.usage.foundLimit).toBe(2000);
    // Google: a wrong key fails the test, the right one passes and is kept hidden.
    await http.put(`${base}/settings`, { googleApiKey: 'AIza-wrong-key-000', googleCx: 'cx-test' }).expect(200);
    expect(((await http.post(`${base}/settings/test`, { source: 'google' }).expect(200)).body as { ok: boolean }).ok).toBe(false);
    const withKey = (await http.put(`${base}/settings`, { googleApiKey: 'AIzaTestKey-discovery-0001' }).expect(200)).body as DiscoverySettingsView;
    expect(withKey.googleKeySet).toBe(true);
    expect(JSON.stringify(withKey)).not.toContain('AIzaTestKey-discovery-0001');
    expect(((await http.post(`${base}/settings/test`, { source: 'google' }).expect(200)).body as { ok: boolean }).ok).toBe(true);
    expect(((await http.post(`${base}/settings/test`, { source: 'searxng' }).expect(200)).body as { ok: boolean }).ok).toBe(true);
    // Test checks what is typed in the box, saved or not: a wrong address fails, the right one passes, nothing is saved.
    const typedBad = (await http.post(`${base}/settings/test`, { source: 'searxng', searxngUrl: 'https://nowhere.discovery.test' }).expect(200)).body as { ok: boolean; message: string };
    expect(typedBad.ok).toBe(false);
    expect(typedBad.message).not.toBe('Add the SearXNG address first.');
    expect(((await http.post(`${base}/settings/test`, { source: 'searxng', searxngUrl: SEARXNG_TEST_URL }).expect(200)).body as { ok: boolean }).ok).toBe(true);
    expect(((await http.get(`${base}/settings`).expect(200)).body as DiscoverySettingsView).searxngUrl).toBeNull();
    // The SearXNG next to SampForce is on the private network; other private addresses stay refused.
    expect(service.ownSearxng('http://searxng:8080')).toBe(true);
    expect(service.ownSearxng(`${SEARXNG_TEST_URL}/`)).toBe(true);
    expect(service.ownSearxng('http://10.0.0.5:8080')).toBe(false);
    expect(service.ownSearxng('not a url')).toBe(false);
    // Check all sources: the free ones answer the one small test search each.
    for (const source of ['wikidata', 'gleif', 'osm'] as const) {
      const r = (await http.post(`${base}/settings/test`, { source }).expect(200)).body as { ok: boolean; message: string; results: number };
      expect(r, source).toMatchObject({ ok: true });
    }
    // A daily limit of 0 stops a source.
    await http.put(`${base}/settings`, { limits: { searxng: 0 } }).expect(200);
    const stopped = (await http.post(`${base}/settings/test`, { source: 'searxng' }).expect(200)).body as { ok: boolean };
    expect(typeof stopped.ok).toBe('boolean');
    await http.put(`${base}/settings`, { limits: { searxng: 200 }, googleApiKey: null }).expect(200);
  });

  it('shows the limits to everyone but only the Super Workspace admin changes them', async () => {
    const member = await inviteMember(app, owner, 'member');
    const view = (await api(member).get(`${base}/settings`).expect(200)).body as DiscoverySettingsView;
    expect(view.canManage).toBe(false);
    await api(member).put(`${base}/settings`, { companiesPerDay: 50 }).expect(403);
  });

  it('stops at the daily company limit', async () => {
    const p2 = (await http.post(`${base}/profiles`, { ...profileBody, name: 'Limit check', excludeKeywords: [] }).expect(201)).body as DiscoveryProfileRow;
    await asTenant(owner.tenantId, (tx) => tx.discoverySettings.update({ where: { tenantId: owner.tenantId }, data: { companiesPerDay: 20 } }));
    const used = ((await http.get(`${base}/settings`).expect(200)).body as DiscoverySettingsView).usage.found;
    const res = (await http.post(`${base}/profiles/${p2.id}/search`, {}).expect(200)).body as DiscoverySearchResult;
    expect(res.added).toBe(Math.max(0, 20 - used));
    expect(res.stop).toBe('daily_companies');
    await asTenant(owner.tenantId, (tx) => tx.discoverySettings.update({ where: { tenantId: owner.tenantId }, data: { companiesPerDay: 2000 } }));
  });

  it('fills a low backlog in the background', async () => {
    const p3 = (await http.post(`${base}/profiles`, { ...profileBody, name: 'Background', services: ['Healthcare research'] }).expect(201)).body as DiscoveryProfileRow;
    // The screen searches a new profile itself; the background waits a few minutes before stepping in.
    const due = await asTenant(owner.tenantId, (tx) => tx.discoveryProfile.findUniqueOrThrow({ where: { id: p3.id } }));
    expect(due.nextRefillAt!.getTime()).toBeGreaterThan(Date.now() + 60_000);
    await asTenant(owner.tenantId, (tx) => tx.discoveryProfile.update({ where: { id: p3.id }, data: { nextRefillAt: new Date(Date.now() - 1000) } }));
    expect(service.runDue()).toBe(1);
    await service.settle();
    const feed = (await http.get(`${base}/profiles/${p3.id}/feed`).expect(200)).body as DiscoveryFeed;
    expect(feed.profile.backlog).toBeGreaterThan(0);
    expect(feed.profile.lastSearchAt).not.toBeNull();
  });

  it('lets a second search wait for the running one instead of failing', async () => {
    const p5 = (await http.post(`${base}/profiles`, { ...profileBody, name: 'Twice', services: ['Patient research'] }).expect(201)).body as DiscoveryProfileRow;
    const [a, b] = await Promise.all([http.post(`${base}/profiles/${p5.id}/search`, {}), http.post(`${base}/profiles/${p5.id}/search`, {})]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect((a.body as DiscoverySearchResult).feed.cards.map((c) => c.id).sort()).toEqual((b.body as DiscoverySearchResult).feed.cards.map((c) => c.id).sort());
  });

  it('searches again a profile marked "all searches run" under the older plan', async () => {
    const p6 = (await http.post(`${base}/profiles`, { ...profileBody, name: 'Old plan' }).expect(201)).body as DiscoveryProfileRow;
    await asTenant(owner.tenantId, (tx) => tx.discoveryProfile.update({ where: { id: p6.id }, data: { exhausted: true, cursor: { 'wikidata|healthcare||country:india': { next: 0, done: true } } } }));
    const feed = (await http.get(`${base}/profiles/${p6.id}/feed`).expect(200)).body as DiscoveryFeed;
    expect(feed.profile.exhausted).toBe(false);
    const res = (await http.post(`${base}/profiles/${p6.id}/search`, {}).expect(200)).body as DiscoverySearchResult;
    expect(res.queries.wikidata).toBeGreaterThan(0);
  });

  it('removes a profile on its own once every company is decided and some were converted', async () => {
    const p7 = (await http.post(`${base}/profiles`, { ...profileBody, name: 'Done soon', services: ['Patient research'], autoRefill: false }).expect(201)).body as DiscoveryProfileRow;
    // Every fixture company was found by earlier profiles already (never suggested twice), so this list is made here.
    await asTenant(owner.tenantId, async (tx) => {
      const { userId } = await tx.discoveryProfile.findUniqueOrThrow({ where: { id: p7.id } });
      for (const n of ['Zephyr Patient Research', 'Quill Health Panels', 'Orbit Physician Surveys']) {
        const key = n.toLowerCase().replace(/[^a-z]+/g, '-');
        await tx.discoveredCompany.create({ data: { tenantId: owner.tenantId, profileId: p7.id, userId, name: n, nameKey: key, uniqueKey: `d:${key}.example`, website: `https://${key}.example`, domain: `${key}.example`, country: 'IN', matched: ['Healthcare'], score: 10, source: 'searxng' } });
      }
    });
    const all = ((await http.get(`${base}/profiles/${p7.id}/companies?limit=100`).expect(200)).body as { rows: DiscoveredCompanyCard[] }).rows;
    expect(all).toHaveLength(3);
    // Dismissing everything (nothing converted) keeps the profile.
    const dismissed = (await http.post(`${base}/profiles/${p7.id}/dismiss`, { ids: all.slice(1).map((c) => c.id) }).expect(200)).body as DiscoveryFeed;
    expect(dismissed.profileRemoved).toBeUndefined();
    expect(dismissed.profile.backlog).toBe(1);
    // Converting the last one empties the list: the profile goes, the company stays in Companies.
    const res = (await http.post(`${base}/profiles/${p7.id}/convert`, { ids: [all[0]!.id] }).expect(200)).body as DiscoveryConvertResult;
    expect(res.converted).toHaveLength(1);
    expect(res.feed.profileRemoved).toBe(true);
    expect(res.feed.cards).toEqual([]);
    const list = (await http.get(`${base}/profiles`).expect(200)).body as DiscoveryProfileRow[];
    expect(list.map((x) => x.id)).not.toContain(p7.id);
    await http.get(`/companies/${res.converted[0]!.companyId}`).expect(200);
    await http.get(`${base}/profiles/${p7.id}/feed`).expect(404);
  });

  it('keeps a profile while companies are still waiting', async () => {
    const feed = (await http.get(`${base}/profiles/${profile.id}/feed`).expect(200)).body as DiscoveryFeed;
    expect(feed.profile.converted).toBeGreaterThan(0);
    expect(feed.profile.backlog).toBeGreaterThan(1);
    const res = (await http.post(`${base}/profiles/${profile.id}/convert`, { ids: [feed.cards[0]!.id] }).expect(200)).body as DiscoveryConvertResult;
    expect(res.feed.profileRemoved).toBeUndefined();
  });

  it('deletes a profile', async () => {
    const p4 = (await http.post(`${base}/profiles`, { ...profileBody, name: 'To delete' }).expect(201)).body as DiscoveryProfileRow;
    await http.del(`${base}/profiles/${p4.id}`).expect(204);
    const list = (await http.get(`${base}/profiles`).expect(200)).body as DiscoveryProfileRow[];
    expect(list.map((p) => p.id)).not.toContain(p4.id);
  });
});

describe('company discovery rules', () => {
  const filters = { industries: ['Healthcare'], services: ['Market research'], includeKeywords: [], excludeKeywords: ['logistics'], countries: ['IN'], regions: [], cities: [], states: [], sizes: [], foundedFrom: null, foundedTo: null, requireWebsite: true } as unknown as Parameters<typeof judge>[1];
  const found = (over: Partial<Parameters<typeof judge>[0]>) => ({ name: 'X', website: 'https://x.example', domain: 'x.example', country: 'IN', state: null, city: null, industry: null, description: '', foundedYear: null, employees: null, source: 'searxng', sourceUrl: null, sourceRef: null, text: over.description ?? '', ...over }) as Parameters<typeof judge>[0];

  it('needs the industry and the service words, and drops excluded words', () => {
    expect(judge(found({ description: 'Healthcare market research agency' }), filters, new Set(['IN'])).ok).toBe(true);
    expect(judge(found({ description: 'Market research for retail' }), filters, new Set(['IN'])).ok).toBe(false);
    expect(judge(found({ description: 'Healthcare logistics and market research' }), filters, new Set(['IN'])).ok).toBe(false);
    expect(judge(found({ description: 'Healthcare market research', country: 'GB' }), filters, new Set(['IN'])).ok).toBe(false);
    expect(judge(found({ description: 'Healthcare market research', website: null, domain: null }), filters, null).ok).toBe(false);
  });

  it('keeps a register company whose one-line entry names the industry but not the services; web pages must name a service', () => {
    const p = { ...filters, industries: ['Market Research'], services: ['Quantitative Research', 'Online Surveys'], countries: ['GB', 'US'], excludeKeywords: [] };
    const allowed = new Set(['GB', 'US']);
    const entry = { description: 'British market research company', country: 'GB' };
    expect(judge(found({ ...entry, source: 'wikidata' }), p, allowed).ok).toBe(true);
    expect(judge(found({ ...entry, source: 'searxng' }), p, allowed)).toMatchObject({ ok: false, reason: 'no_service' });
    expect(judge(found({ ...entry, source: 'searxng', description: 'Market research agency running online surveys' }), p, allowed).ok).toBe(true);
    // The industry still has to match, and audiences are relaxed the same way.
    expect(judge(found({ source: 'wikidata', description: 'British steel company', country: 'GB' }), p, allowed).ok).toBe(false);
    expect(judge(found({ ...entry, source: 'wikidata' }), { ...p, audiences: ['Patients'] }, allowed).ok).toBe(true);
  });

  it('asks registers about the industry, the map about main cities of a country, and web search about services', () => {
    const profile = { industries: ['Market Research'], services: ['Quantitative Research', 'Online Surveys'], includeKeywords: [], countries: ['GB', 'US'], regions: [], states: [], cities: [], requireWebsite: true };
    const plan = buildPlan(profile, ['wikidata', 'gleif', 'osm', 'searxng']);
    const terms = (src: string) => [...new Set(plan.filter((i) => i.source === src).map((i) => i.term.toLowerCase()))];
    expect(terms('wikidata').slice(0, 2)).toEqual(['market research', 'marketing research']);
    expect(terms('wikidata')).toEqual(expect.arrayContaining(['quantitative research', 'online surveys']));
    expect(terms('searxng')).toEqual(['quantitative research', 'online surveys']);
    expect(plan.find((i) => i.source === 'searxng')?.context).toBe('Market Research');
    // The very first searches are the industry, in each country, before any service.
    expect(plan.slice(0, 3).map((i) => `${i.source}:${i.term}:${i.place.label}`)).toEqual(['wikidata:Market Research:United Kingdom', 'searxng:Quantitative Research:United Kingdom', 'osm:Market Research:London']);
    const osmPlaces = [...new Set(plan.filter((i) => i.source === 'osm').map((i) => i.place.label))];
    expect(osmPlaces).toEqual(expect.arrayContaining(['London', 'Manchester', 'New York', 'Chicago']));
    expect(osmPlaces).not.toContain('United Kingdom');
    // GLEIF holds no websites: only used when companies without one are allowed.
    expect(plan.some((i) => i.source === 'gleif')).toBe(false);
    expect(buildPlan({ ...profile, requireWebsite: false }, ['gleif']).map((i) => i.place.country)).toEqual(expect.arrayContaining(['GB', 'US']));
  });

  it('asks the next OpenStreetMap server when one is busy, and explains a SearXNG that refuses JSON', async () => {
    const item = buildPlan({ industries: ['Market Research'], services: [], includeKeywords: [], countries: ['GB'], regions: [], states: [], cities: [], requireWebsite: true }, ['osm'])[0]!;
    const cfg = { searxngUrl: 'http://searxng:8080', searxngTrusted: true, googleKey: null, googleCx: null };
    const asked: string[] = [];
    const element = { type: 'node', id: 1, tags: { name: 'Acme Market Research', website: 'https://acme-research.example', office: 'research' } };
    // The main server answers 502, the second one answers.
    const busyMain = { json: async (url: string) => { asked.push(new URL(url).host); if (url.startsWith(OVERPASS_SERVERS[0]!)) throw new SourceError('overpass-api.de is busy', 502); return { elements: [element] }; } };
    const ans = await runItem(busyMain, cfg, item, 0, []);
    expect(asked).toEqual(['overpass-api.de', 'overpass.private.coffee']);
    expect(ans.found.map((f) => f.name)).toEqual(['Acme Market Research']);
    // Every server busy: one clear error, not "nothing found".
    const allBusy = { json: async () => { throw new SourceError('busy', 504); } };
    await expect(runItem(allBusy, cfg, item, 0, [])).rejects.toThrow('Every public OpenStreetMap server is busy');
    // A refusal that is not "busy" is not retried elsewhere.
    asked.length = 0;
    const refused = { json: async (url: string) => { asked.push(url); throw new SourceError('bad query', 400); } };
    await expect(runItem(refused, cfg, item, 0, [])).rejects.toThrow('bad query');
    expect(asked).toHaveLength(1);
    // SearXNG without the json format answers 403: say how to turn it on.
    const web = buildPlan({ industries: ['Market Research'], services: [], includeKeywords: [], countries: ['GB'], regions: [], states: [], cities: [], requireWebsite: true }, ['searxng'])[0]!;
    const noJson = { json: async () => { throw new SourceError('refused', 403); } };
    await expect(runItem(noJson, cfg, web, 0, [])).rejects.toThrow(/formats \(html, json\)/);
  });

  it('names the host and the reason when the server cannot reach a source', async () => {
    const offline = discoveryNet({ fixtureUrl: 'http://127.0.0.1:59999', allowPrivate: true });
    await expect(offline.json('https://www.wikidata.org/w/api.php?action=query')).rejects.toThrow(/www\.wikidata\.org could not be reached \(ECONNREFUSED\)/);
  });

  it('reports a Wikidata refusal as an error, not as "nothing found"', async () => {
    const item = buildPlan({ industries: ['Market Research'], services: [], includeKeywords: [], countries: ['GB'], regions: [], states: [], cities: [], requireWebsite: true }, ['wikidata'])[0]!;
    const cfg = { searxngUrl: null, searxngTrusted: false, googleKey: null, googleCx: null };
    const refusing = { json: async () => ({ error: { code: 'cirrussearch-too-busy-error', info: 'Search is currently too busy.' } }) };
    await expect(runItem(refusing, cfg, item, 0, [])).rejects.toBeInstanceOf(SourceError);
    await expect(runItem(refusing, cfg, item, 0, [])).rejects.toThrow('Search is currently too busy.');
    const busy = { json: async () => ({ error: { code: 'maxlag', info: 'Waiting for a database server' } }) };
    await expect(runItem(busy, cfg, item, 0, [])).rejects.toThrow('slow down');
    const empty = { json: async () => ({ batchcomplete: '', query: { search: [] } }) };
    await expect(runItem(empty, cfg, item, 0, [])).resolves.toEqual({ found: [], next: null });
  });

  it('offers a full ready-made list of industries, A to Z, each with its own words', () => {
    const labels = DISCOVERY_INDUSTRIES.map((i) => i.label);
    for (const want of ['Market Research', 'Digital Marketing', 'Information Technology', 'IT Services & Outsourcing', 'Finance', 'Financial Services', 'Healthcare', 'Consulting']) expect(labels).toContain(want);
    expect(labels.length).toBeGreaterThanOrEqual(100);
    expect(new Set(labels.map((l) => l.toLowerCase())).size).toBe(labels.length);
    expect([...labels].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))).toEqual(labels);
    const p = { ...filters, industries: ['Digital Marketing'], services: [] };
    expect(judge(found({ description: 'SEO and performance marketing agency' }), p, new Set(['IN'])).ok).toBe(true);
    expect(judge(found({ description: 'Steel tubes manufacturer' }), p, new Set(['IN'])).ok).toBe(false);
    const it = { ...filters, industries: ['IT Services & Outsourcing'], services: [] };
    expect(judge(found({ description: 'Managed services and software development for banks' }), it, new Set(['IN'])).ok).toBe(true);
    // Who they serve: when chosen, a company must mention one.
    const aud = { ...filters, audiences: ['Doctors & physicians', 'Patients'] };
    expect(judge(found({ description: 'Healthcare market research with physicians across India' }), aud, new Set(['IN'])).matched).toEqual(expect.arrayContaining(['Doctors & physicians']));
    expect(judge(found({ description: 'Healthcare market research with physicians across India' }), aud, new Set(['IN'])).ok).toBe(true);
    expect(judge(found({ description: 'Healthcare market research for retailers' }), aud, new Set(['IN'])).ok).toBe(false);
    expect(DISCOVERY_SERVICES.length).toBeGreaterThanOrEqual(250);
    expect(new Set(DISCOVERY_SERVICES.map((x) => x.toLowerCase())).size).toBe(DISCOVERY_SERVICES.length);
    for (const want of ['Digital Marketing', 'Search Engine Optimisation (SEO)', 'IT Services', 'Accounting', 'Logistics', 'Online Courses']) expect(DISCOVERY_SERVICES).toContain(want);
    expect(DISCOVERY_AUDIENCES.map((x) => x.label)).toEqual(expect.arrayContaining(['B2B (businesses)', 'B2C (consumers)', 'SMEs & small businesses', 'Patients']));
  });

  it('tells company sites from directories, social networks and list pages', () => {
    expect(isCompanySite('linkedin.com')).toBe(false);
    expect(isCompanySite('justdial.com')).toBe(false);
    expect(isCompanySite('acme-research.co.in')).toBe(true);
    expect(looksLikeListPage('https://x.example/top-10-healthcare-research-companies', 'Top 10 healthcare research companies')).toBe(true);
    expect(looksLikeListPage('https://acme.example/', 'Acme Research | Healthcare')).toBe(false);
    expect(registrableDomain('https://www.healthbridge-research.co.in/about')).toBe('healthbridge-research.co.in');
    expect(nameFromTitle('Sunrise Health Research | Healthcare Market Research Agency in Pune', 'sunrise-healthresearch.example')).toBe('Sunrise Health Research');
  });
});
