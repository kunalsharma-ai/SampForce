import { DISCOVERY_CITIES, type DiscoverySource, regionCountries } from '@dealflow/types';
import { countryOfDomain, type Found, industryWords, isCompanySite, looksLikeListPage, nameFromTitle, registrableDomain } from './match';
import { type DiscoveryNet, SourceError } from './net';

/*
 * The free sources of Company Discovery (ADR 0119) and the plan of searches a profile runs through. Each search of the
 * plan has a key; the profile keeps how far each one has got (its cursor), so the next search continues where the
 * last stopped and never asks the same question twice.
 */

export type PlaceKind = 'city' | 'state' | 'country' | 'region' | 'any';
export interface Place {
  kind: PlaceKind;
  /** As people write it ("Pune", "Maharashtra", "India"). */
  label: string;
  /** ISO code of the country it is in, when known. */
  country: string | null;
}

export interface PlanItem {
  key: string;
  source: DiscoverySource;
  /** The words searched for. */
  term: string;
  /** For a service, the industry it is searched with ("Market Research" + "Healthcare"). */
  context: string | null;
  place: Place;
}

export interface SourceAnswer {
  found: Found[];
  /** Where to continue, or null when this search has nothing more. */
  next: number | null;
}

export interface SourceConfig {
  searxngUrl: string | null;
  /** The server's own SearXNG may be on the private network. */
  searxngTrusted: boolean;
  googleKey: string | null;
  googleCx: string | null;
}

/** Display name of a country code in English ("IN" gives "India"). */
export function countryName(code: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** The places a profile searches in, most precise first: its cities, else its states, else countries, else regions. */
export function placesOf(p: { countries: string[]; regions: string[]; states: string[]; cities: string[] }): Place[] {
  const country = p.countries.length === 1 ? p.countries[0]! : null;
  if (p.cities.length) return p.cities.map((c) => ({ kind: 'city' as const, label: c, country }));
  if (p.states.length) return p.states.map((s) => ({ kind: 'state' as const, label: s, country }));
  // A region is searched country by country, so every source can be asked precisely; one it does not know, by name.
  const codes = [...new Set([...p.countries, ...p.regions.flatMap((r) => regionCountries(r))])];
  const unknown = p.regions.filter((r) => !regionCountries(r).length);
  if (codes.length || unknown.length) return [...codes.slice(0, 40).map((c) => ({ kind: 'country' as const, label: countryName(c), country: c })), ...unknown.map((r) => ({ kind: 'region' as const, label: r, country: null }))];
  return [{ kind: 'any', label: '', country: null }];
}

/** Sources whose entries are short (a one-line description, a legal name, map tags): they rarely name services. */
export const REGISTER_SOURCES: readonly DiscoverySource[] = ['wikidata', 'gleif', 'osm'];
/** Cities of a country OpenStreetMap is asked about when a profile names only the country. */
const OSM_CITIES_PER_COUNTRY = 5;
/** Changing how plans are built starts every profile's searches again, so old "all done" marks do not hide new searches. */
export const PLAN_VERSION_KEY = '#plan-v2';

/**
 * Every search a profile allows, in the order they run: each term in each place, asked of each source in turn, so one
 * search mixes sources.
 *
 * Web search is asked about services (with the first industry), then the other industries; with no services, the
 * industries; else the keywords. Registers (Wikidata, GLEIF, OpenStreetMap) describe a company in a line, which names
 * its industry but almost never its services, so they are asked about the industries and their common phrasings first,
 * then the services.
 */
export function buildPlan(p: { industries: string[]; services: string[]; includeKeywords: string[]; countries: string[]; regions: string[]; states: string[]; cities: string[]; requireWebsite: boolean }, sources: DiscoverySource[]): PlanItem[] {
  const cleanService = (s: string) => s.replace(/\s*\([^)]*\)\s*/g, ' ').trim();
  const webTerms: { term: string; context: string | null }[] = p.services.length
    ? p.services.map((s) => ({ term: cleanService(s), context: p.industries[0] ?? null }))
    : p.industries.length
      ? p.industries.map((i) => ({ term: i, context: null }))
      : p.includeKeywords.map((k) => ({ term: k, context: null }));
  // With services and several industries, each further industry is searched too, so none is left out.
  if (p.services.length) for (const i of p.industries.slice(1)) webTerms.push({ term: i, context: null });
  const registerTerms: { term: string; context: string | null }[] = [];
  const seen = new Set<string>();
  const addRegister = (term: string) => {
    const k = term.toLowerCase().trim();
    if (!k || seen.has(k)) return;
    seen.add(k);
    registerTerms.push({ term, context: null });
  };
  for (const i of p.industries) {
    addRegister(i);
    // "Market Research" is also written "marketing research" or "research agency"; single words are too loose to search.
    for (const w of industryWords(i).filter((x) => x.includes(' ')).slice(0, 3)) addRegister(w);
  }
  for (const s of p.services) addRegister(cleanService(s));
  if (!p.industries.length && !p.services.length) for (const k of p.includeKeywords) addRegister(k);

  const places = placesOf(p);
  const order: DiscoverySource[] = ['wikidata', 'searxng', 'google', 'osm', 'gleif'];
  const items: PlanItem[] = [];
  const push = (source: DiscoverySource, t: { term: string; context: string | null }, place: Place) =>
    items.push({ key: `${source}|${t.term}|${t.context ?? ''}|${place.kind}:${place.label}`.toLowerCase(), source, term: t.term, context: t.context, place });
  const longest = Math.max(webTerms.length, registerTerms.length);
  for (let n = 0; n < longest; n++) {
    for (const place of places) {
      for (const source of order) {
        if (!sources.includes(source)) continue;
        const t = (REGISTER_SOURCES.includes(source) ? registerTerms : webTerms)[n];
        if (!t) continue;
        if (source === 'osm') {
          // A whole country is too large to ask the map about, so its main cities are asked instead.
          if (place.kind === 'city' || place.kind === 'state') push(source, t, place);
          else if (place.kind === 'country' && place.country) {
            for (const city of (DISCOVERY_CITIES[place.country] ?? []).slice(0, OSM_CITIES_PER_COUNTRY)) push(source, t, { kind: 'city', label: city, country: place.country });
          }
          continue;
        }
        // GLEIF has no websites, and needs a country.
        if (source === 'gleif' && (p.requireWebsite || place.kind !== 'country')) continue;
        push(source, t, place);
      }
    }
  }
  return items;
}

// ─── Wikidata ───

const WIKIDATA = 'https://www.wikidata.org/w/api.php';
const wd = (params: Record<string, string>) => `${WIKIDATA}?${new URLSearchParams({ format: 'json', ...params }).toString()}`;
type Json = Record<string, unknown>;
interface Snak {
  datavalue?: { value?: unknown };
}
interface Claim {
  mainsnak?: Snak;
  rank?: string;
}
interface Entity {
  id: string;
  labels?: Record<string, { value: string }>;
  descriptions?: Record<string, { value: string }>;
  claims?: Record<string, Claim[]>;
}

/** Countries' Wikidata items, for the ones people target most; others are looked up once (P297 = ISO code). */
const COUNTRY_ITEMS: Record<string, string> = {
  US: 'Q30', IN: 'Q668', GB: 'Q145', DE: 'Q183', FR: 'Q142', CA: 'Q16', AU: 'Q408', JP: 'Q17', CN: 'Q148', IT: 'Q38', ES: 'Q29',
  NL: 'Q55', CH: 'Q39', SE: 'Q34', BR: 'Q155', MX: 'Q96', KR: 'Q884', SG: 'Q334', AE: 'Q878', SA: 'Q851', ZA: 'Q258', BE: 'Q31',
  AT: 'Q40', DK: 'Q35', NO: 'Q20', FI: 'Q33', IE: 'Q27', PL: 'Q36', RU: 'Q159', TR: 'Q43', IL: 'Q801', NZ: 'Q664', ID: 'Q252',
  MY: 'Q833', TH: 'Q869', PH: 'Q928', VN: 'Q881', PK: 'Q843', BD: 'Q902', LK: 'Q854', EG: 'Q79', NG: 'Q1033', KE: 'Q114',
  AR: 'Q414', CL: 'Q298', CO: 'Q739', PE: 'Q419', PT: 'Q45', GR: 'Q41', CZ: 'Q213', HU: 'Q28', RO: 'Q218', HK: 'Q8646', TW: 'Q865',
  QA: 'Q846', KW: 'Q817', OM: 'Q842', BH: 'Q398',
};
const countryItems = new Map<string, string | null>(Object.entries(COUNTRY_ITEMS));
const itemCountries = new Map<string, string>(Object.entries(COUNTRY_ITEMS).map(([c, q]) => [q, c]));
const cityItems = new Map<string, string[]>();

async function countryItem(net: DiscoveryNet, code: string): Promise<string | null> {
  if (countryItems.has(code)) return countryItems.get(code)!;
  const r = (await net.json(wd({ action: 'query', list: 'search', srsearch: `haswbstatement:P297=${code}`, srlimit: '1', srnamespace: '0' }))) as Json | null;
  const hit = (((r?.query as Json | undefined)?.search as Json[] | undefined) ?? [])[0];
  const id = typeof hit?.title === 'string' && /^Q\d+$/.test(hit.title) ? hit.title : null;
  countryItems.set(code, id);
  if (id) itemCountries.set(id, code);
  return id;
}

/** Wikidata answers a refused or broken request with status 200 and an "error" object: that is a failure, not "nothing found". */
export function wikidataError(r: unknown): void {
  const err = (r as Json | null)?.error as Json | undefined;
  if (!err) return;
  const code = typeof err.code === 'string' ? err.code : '';
  if (code === 'maxlag' || code === 'ratelimited') throw new SourceError('Wikidata is busy and asked to slow down. Try again later.');
  const info = typeof err.info === 'string' ? err.info.slice(0, 200) : 'unknown error';
  throw new SourceError(`Wikidata refused the search: ${info}`);
}

async function placeItems(net: DiscoveryNet, name: string): Promise<string[]> {
  const k = name.toLowerCase();
  if (cityItems.has(k)) return cityItems.get(k)!;
  const r = (await net.json(wd({ action: 'wbsearchentities', search: name.slice(0, 100), language: 'en', type: 'item', limit: '4' }))) as Json | null;
  const ids = ((r?.search as Json[] | undefined) ?? []).map((h) => h.id).filter((id): id is string => typeof id === 'string' && /^Q\d+$/.test(id));
  cityItems.set(k, ids);
  return ids;
}

const claimValues = (e: Entity, p: string): unknown[] =>
  (e.claims?.[p] ?? []).filter((c) => c.rank !== 'deprecated').map((c) => c.mainsnak?.datavalue?.value).filter((v) => v !== undefined);
const itemIds = (e: Entity, p: string): string[] => claimValues(e, p).map((v) => (v as { id?: string }).id).filter((id): id is string => !!id);
const labelOf = (e: Entity | undefined): string | null => (e ? (e.labels?.en?.value ?? Object.values(e.labels ?? {})[0]?.value ?? null) : null);

async function entities(net: DiscoveryNet, ids: string[], props: string): Promise<Map<string, Entity>> {
  const out = new Map<string, Entity>();
  for (let i = 0; i < ids.length; i += 50) {
    const r = (await net.json(wd({ action: 'wbgetentities', ids: ids.slice(i, i + 50).join('|'), props, languages: 'en' }))) as Json | null;
    wikidataError(r);
    for (const e of Object.values((r?.entities as Record<string, Entity> | undefined) ?? {})) if (e?.id) out.set(e.id, e);
  }
  return out;
}

/** Items with an official website whose text matches the term, in the place: 50 a page. */
async function wikidata(net: DiscoveryNet, item: PlanItem, offset: number): Promise<SourceAnswer> {
  const filters = ['haswbstatement:P856', '-haswbstatement:P31=Q5', '-haswbstatement:P576'];
  if (item.place.country) {
    const q = await countryItem(net, item.place.country);
    if (q) filters.push(`haswbstatement:P17=${q}`);
  }
  if (item.place.kind === 'city' || item.place.kind === 'state') {
    const ids = await placeItems(net, item.place.label);
    if (!ids.length) return { found: [], next: null };
    filters.push(`haswbstatement:${ids.map((id) => `P159=${id}`).join('|')}`);
  } else if (item.place.kind === 'country' && !item.place.country) {
    return { found: [], next: null };
  }
  const words = item.term.includes(' ') ? `"${item.term}"` : item.term;
  const r = (await net.json(wd({ action: 'query', list: 'search', srsearch: `${words} ${filters.join(' ')}`, srlimit: '50', sroffset: String(offset), srnamespace: '0' }))) as Json | null;
  wikidataError(r);
  const hits = (((r?.query as Json | undefined)?.search as Json[] | undefined) ?? []).map((h) => h.title).filter((t): t is string => typeof t === 'string' && /^Q\d+$/.test(t));
  const more = typeof (r?.continue as Json | undefined)?.sroffset === 'number' ? ((r!.continue as Json).sroffset as number) : null;
  if (!hits.length) return { found: [], next: null };
  const items = await entities(net, hits, 'labels|descriptions|claims');
  // Labels of the industries, head offices and countries the items name, in one more request.
  const refs = new Set<string>();
  for (const e of items.values()) for (const p of ['P452', 'P159', 'P17', 'P131']) for (const id of itemIds(e, p)) refs.add(id);
  const labels = await entities(net, [...refs].slice(0, 150), 'labels');
  const found: Found[] = [];
  for (const id of hits) {
    const e = items.get(id);
    const name = labelOf(e);
    if (!e || !name) continue;
    const site = claimValues(e, 'P856').find((v): v is string => typeof v === 'string' && /^https?:\/\//i.test(v)) ?? null;
    const domain = registrableDomain(site);
    const industry = itemIds(e, 'P452').map((q) => labelOf(labels.get(q))).filter(Boolean) as string[];
    const hq = labelOf(labels.get(itemIds(e, 'P159')[0] ?? ''));
    const countryQ = itemIds(e, 'P17')[0];
    const inception = claimValues(e, 'P571').map((v) => /^[+-]?(\d{4})/.exec((v as { time?: string }).time ?? '')?.[1]).find(Boolean);
    const employees = claimValues(e, 'P1128').map((v) => Number((v as { amount?: string }).amount)).find((n) => Number.isFinite(n) && n > 0);
    const description = e.descriptions?.en?.value ?? null;
    found.push({
      name,
      website: site && domain ? site : null,
      domain,
      country: countryQ ? (itemCountries.get(countryQ) ?? null) : null,
      state: null,
      city: hq,
      industry: industry[0] ?? null,
      description,
      foundedYear: inception ? Number(inception) : null,
      employees: employees ? Math.round(employees) : null,
      source: 'wikidata',
      sourceUrl: `https://www.wikidata.org/wiki/${id}`,
      sourceRef: id,
      text: [description, ...industry].filter(Boolean).join(' '),
    });
  }
  return { found, next: more !== null && more < 500 ? more : null };
}

// ─── GLEIF (registered legal entities; no websites) ───

async function gleif(net: DiscoveryNet, item: PlanItem, page: number): Promise<SourceAnswer> {
  if (!item.place.country) return { found: [], next: null };
  const qs = new URLSearchParams({ 'filter[fulltext]': item.term, 'filter[entity.legalAddress.country]': item.place.country, 'filter[entity.status]': 'ACTIVE', 'page[size]': '50', 'page[number]': String(page || 1) });
  const r = (await net.json(`https://api.gleif.org/api/v1/lei-records?${qs.toString()}`)) as Json | null;
  const rows = (r?.data as Json[] | undefined) ?? [];
  const last = Number(((r?.meta as Json | undefined)?.pagination as Json | undefined)?.lastPage ?? 1);
  const found: Found[] = rows.flatMap((row) => {
    const a = (row.attributes as Json | undefined) ?? {};
    const entity = (a.entity as Json | undefined) ?? {};
    const name = ((entity.legalName as Json | undefined)?.name as string | undefined)?.trim();
    const addr = (entity.legalAddress as Json | undefined) ?? {};
    const lei = typeof a.lei === 'string' ? a.lei : typeof row.id === 'string' ? row.id : null;
    if (!name) return [];
    const region = typeof addr.region === 'string' ? addr.region : null;
    return [{
      name: tidyLegalName(name),
      website: null,
      domain: null,
      country: typeof addr.country === 'string' ? addr.country : item.place.country,
      state: null,
      city: typeof addr.city === 'string' ? titleCase(addr.city) : null,
      industry: null,
      description: region ? `Registered in ${region}` : null,
      foundedYear: null,
      employees: null,
      source: 'gleif' as const,
      sourceUrl: lei ? `https://search.gleif.org/#/record/${lei}` : null,
      sourceRef: lei,
      text: name,
    }];
  });
  const p = page || 1;
  return { found, next: p < Math.min(last, 10) ? p + 1 : null };
}

const titleCase = (s: string) => (s === s.toUpperCase() ? s.toLowerCase().replace(/\b\p{L}/gu, (c) => c.toUpperCase()) : s);
const tidyLegalName = (s: string) => titleCase(s).replace(/\bPvt\b/g, 'Pvt').replace(/\bLtd\b/g, 'Ltd');

// ─── OpenStreetMap (Overpass) ───

/** Map tags that hold businesses of an industry, for searching a city without a word in the name. */
const OSM_TAGS: Record<string, string[]> = {
  healthcare: ['healthcare', 'amenity=hospital', 'amenity=clinic', 'amenity=doctors'],
  'hospitals & clinics': ['amenity=hospital', 'amenity=clinic'],
  pharmaceuticals: ['healthcare=pharmacy', 'office=company'],
  'market research': ['office=research', 'office=consulting'],
  'clinical research (cro)': ['office=research', 'healthcare=laboratory'],
  'information technology': ['office=it', 'office=telecommunication'],
  'software & saas': ['office=it'],
  consulting: ['office=consulting'],
  'advertising & marketing': ['office=advertising_agency'],
  'legal services': ['office=lawyer'],
  'accounting & audit': ['office=accountant', 'office=tax_advisor'],
  insurance: ['office=insurance'],
  'real estate': ['office=estate_agent'],
  education: ['amenity=school', 'amenity=college', 'amenity=university'],
};

const reEscape = (s: string) => s.replace(/[.*+?^${}()|[\]\\"]/g, '\\$&');

/**
 * Public Overpass servers, main one first. The main one is often overloaded and answers 502, 504 or 429; the others
 * hold the same map data (https://wiki.openstreetmap.org/wiki/Overpass_API#Public_Overpass_API_instances).
 */
export const OVERPASS_SERVERS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];

/** Asks the next Overpass server when one is busy or down; a slow answer is not retried (it would overrun the search). */
export async function overpass(net: DiscoveryNet, query: string): Promise<unknown> {
  let last: SourceError | null = null;
  for (const server of OVERPASS_SERVERS) {
    try {
      return await net.json(`${server}?${new URLSearchParams({ data: query }).toString()}`, { timeoutMs: 30_000 });
    } catch (err) {
      if (!(err instanceof SourceError) || !(err.status === 429 || (err.status ?? 0) >= 500)) throw err;
      last = err;
    }
  }
  throw new SourceError(`Every public OpenStreetMap server is busy just now (${last?.message ?? 'no answer'}). Try again in a few minutes.`, last?.status);
}

async function osm(net: DiscoveryNet, item: PlanItem): Promise<SourceAnswer> {
  const words = [...new Set([item.term, ...industryWords(item.term)])].filter((w) => w.length >= 3).slice(0, 6);
  const re = words.map(reEscape).join('|');
  const area = `area["name"="${item.place.label.replace(/"/g, '')}"]["boundary"="administrative"]->.a;`;
  const tags = OSM_TAGS[item.term.toLowerCase()] ?? [];
  const tagQueries = tags.map((t) => {
    const [k, v] = t.split('=');
    return v ? `nwr(area.a)["website"]["${k}"="${v}"];` : `nwr(area.a)["website"]["${k}"];`;
  });
  const q = `[out:json][timeout:25];${area}(nwr(area.a)["website"]["name"~"${re}",i];nwr(area.a)["website"]["description"~"${re}",i];${tagQueries.join('')});out tags 300;`;
  const r = (await overpass(net, q)) as Json | null;
  const rows = (r?.elements as Json[] | undefined) ?? [];
  const found: Found[] = rows.flatMap((el) => {
    const t = (el.tags as Record<string, string> | undefined) ?? {};
    const site = t.website ?? t['contact:website'];
    const name = t.name ?? t['name:en'];
    if (!name || !site) return [];
    const url = /^https?:\/\//i.test(site) ? site : `https://${site}`;
    const domain = registrableDomain(url);
    if (!domain || !isCompanySite(domain)) return [];
    const kinds = ['office', 'healthcare', 'amenity', 'industrial', 'craft', 'shop'].map((k) => t[k]).filter(Boolean).join(' ');
    return [{
      name,
      website: `https://${new URL(url).hostname}`,
      domain,
      country: t['addr:country']?.length === 2 ? t['addr:country'].toUpperCase() : item.place.country,
      state: t['addr:state'] ?? (item.place.kind === 'state' ? item.place.label : null),
      city: t['addr:city'] ?? (item.place.kind === 'city' ? item.place.label : null),
      industry: null,
      description: t.description ?? null,
      foundedYear: null,
      employees: null,
      source: 'osm' as const,
      sourceUrl: `https://www.openstreetmap.org/${String(el.type)}/${String(el.id)}`,
      sourceRef: `${String(el.type)}/${String(el.id)}`,
      // Map tags such as "hospital" or "research" count as the place's own words.
      text: [t.description, kinds.replace(/_/g, ' ')].filter(Boolean).join(' '),
    }];
  });
  return { found, next: null };
}

// ─── Web search (SearXNG or Google) ───

/** The words sent to a search engine: the term as a phrase, its industry, "company", the place, and minus the excluded words. */
export function webQuery(item: PlanItem, exclude: string[]): string {
  const parts = [`"${item.term}"`];
  if (item.context && item.context.toLowerCase() !== item.term.toLowerCase()) parts.push(item.context);
  parts.push('company');
  if (item.place.label) parts.push(item.place.label);
  for (const x of exclude.slice(0, 8)) parts.push(`-${x.includes(' ') ? `"${x}"` : x}`);
  return parts.join(' ');
}

/** Search results to companies: one per website, without directories, social networks, news and list pages. */
export function fromResults(results: { url: string; title: string; content: string }[], source: DiscoverySource): Found[] {
  const seen = new Set<string>();
  const out: Found[] = [];
  for (const r of results) {
    const domain = registrableDomain(r.url);
    if (!domain || seen.has(domain) || !isCompanySite(domain) || looksLikeListPage(r.url, r.title)) continue;
    seen.add(domain);
    const cc = countryOfDomain(domain);
    out.push({
      name: nameFromTitle(r.title, domain),
      website: `https://${new URL(r.url).hostname}`,
      domain,
      country: cc,
      state: null,
      city: null,
      industry: null,
      description: r.content.slice(0, 400) || null,
      foundedYear: null,
      employees: null,
      source,
      sourceUrl: r.url,
      sourceRef: null,
      text: `${r.title} ${r.content}`,
    });
  }
  return out;
}

async function searxng(net: DiscoveryNet, cfg: SourceConfig, item: PlanItem, page: number, exclude: string[]): Promise<SourceAnswer> {
  if (!cfg.searxngUrl) throw new SourceError('Web search has no SearXNG address. Add it in Discovery settings.');
  const p = page || 1;
  const base = cfg.searxngUrl.replace(/\/+$/, '');
  let r: Json | null;
  try {
    r = (await net.json(`${base}/search?${new URLSearchParams({ q: webQuery(item, exclude), format: 'json', pageno: String(p), safesearch: '1' }).toString()}`, { trusted: cfg.searxngTrusted })) as Json | null;
  } catch (err) {
    // A stock SearXNG answers 403 to format=json (only html is on by default) and 429 when its bot limiter is on.
    if (err instanceof SourceError && err.status === 403) throw new SourceError('SearXNG refused to answer in JSON (status 403). Its settings.yml must list json under search: formats (html, json). The SearXNG in SampForce\'s deploy package (deploy/searxng/settings.yml) already does; a plain SearXNG container does not.', 403);
    if (err instanceof SourceError && err.status === 429) throw new SourceError('SearXNG\'s bot limiter refused SampForce (status 429). Set server: limiter: false in its settings.yml, as deploy/searxng/settings.yml does.', 429);
    throw err;
  }
  if (!r || !Array.isArray(r.results)) throw new SourceError('SearXNG did not answer in JSON. Turn on the json format in its settings.yml (search: formats: [html, json]).');
  const results = (r.results as Json[]).map((x) => ({ url: String(x.url ?? ''), title: String(x.title ?? ''), content: String(x.content ?? '') })).filter((x) => /^https?:\/\//.test(x.url));
  return { found: fromResults(results, 'searxng'), next: results.length && p < 5 ? p + 1 : null };
}

async function google(net: DiscoveryNet, cfg: SourceConfig, item: PlanItem, start: number, exclude: string[]): Promise<SourceAnswer> {
  if (!cfg.googleKey || !cfg.googleCx) throw new SourceError('Google needs both its key and its search engine ID. Add them in Discovery settings.');
  const s = start || 1;
  const qs = new URLSearchParams({ key: cfg.googleKey, cx: cfg.googleCx, q: webQuery(item, exclude), num: '10', start: String(s) });
  if (item.place.country) qs.set('gl', item.place.country.toLowerCase());
  const r = (await net.json(`https://www.googleapis.com/customsearch/v1?${qs.toString()}`)) as Json | null;
  const results = ((r?.items as Json[] | undefined) ?? []).map((x) => ({ url: String(x.link ?? ''), title: String(x.title ?? ''), content: String(x.snippet ?? '') }));
  return { found: fromResults(results, 'google'), next: results.length === 10 && s < 91 ? s + 10 : null };
}

/** Runs one step of one search of the plan. */
export function runItem(net: DiscoveryNet, cfg: SourceConfig, item: PlanItem, at: number, exclude: string[]): Promise<SourceAnswer> {
  switch (item.source) {
    case 'wikidata':
      return wikidata(net, item, at);
    case 'gleif':
      return gleif(net, item, at);
    case 'osm':
      return osm(net, item);
    case 'searxng':
      return searxng(net, cfg, item, at, exclude);
    case 'google':
      return google(net, cfg, item, at, exclude);
  }
}

/** Whether a source can be asked with this configuration. */
export function sourceReady(source: DiscoverySource, cfg: SourceConfig): boolean {
  if (source === 'searxng') return !!cfg.searxngUrl;
  if (source === 'google') return !!cfg.googleKey && !!cfg.googleCx;
  return true;
}

/** Look-ups one step costs against the source's daily limit (Wikidata asks two or three questions per page). */
export function stepCost(source: DiscoverySource): number {
  return source === 'wikidata' ? 3 : 1;
}
