import { COMPANY_SIZES, type CompanySize, companyNameKey, DISCOVERY_AUDIENCES, DISCOVERY_INDUSTRIES, type DiscoverySource, regionCountries } from '@dealflow/types';

/*
 * The rules that decide whether a found company is shown (ADR 0119). No AI: a company is kept only when its own text
 * contains the person's words, its known facts fit the filters, and it is not a directory, social network or news
 * site. Facts a source does not give (size, founding year, often the country) never remove a company.
 */

/** One company as a source reported it, before the rules. */
export interface Found {
  name: string;
  website: string | null;
  domain: string | null;
  country: string | null;
  state: string | null;
  city: string | null;
  industry: string | null;
  description: string | null;
  foundedYear: number | null;
  employees: number | null;
  source: DiscoverySource;
  sourceUrl: string | null;
  sourceRef: string | null;
  /** Everything the words are matched against: name, description, industry, a search result's title and snippet. */
  text: string;
}

export interface ProfileFilters {
  industries: string[];
  services: string[];
  countries: string[];
  regions: string[];
  states: string[];
  cities: string[];
  sizes: string[];
  foundedFrom: number | null;
  foundedTo: number | null;
  /** Who the companies serve; empty for anyone. */
  audiences?: string[];
  includeKeywords: string[];
  excludeKeywords: string[];
  requireWebsite: boolean;
}

const norm = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9+&]+/g, ' ')
    .trim();

/** The words that count as a match for an industry: its ready-made words, else its own name. */
export function industryWords(label: string): string[] {
  const def = DISCOVERY_INDUSTRIES.find((i) => norm(i.label) === norm(label));
  return def ? [...def.words] : [label];
}

/** The words that count as a match for an audience: its ready-made words and its own name, else its name. */
export function audienceWords(label: string): string[] {
  const def = DISCOVERY_AUDIENCES.find((a) => norm(a.label) === norm(label));
  return def ? [...phraseWords(def.label), ...def.words] : phraseWords(label);
}

/** "Customer Experience (CX)" matches "customer experience" or "cx". */
export function phraseWords(label: string): string[] {
  const out = [label.replace(/\s*\([^)]*\)\s*/g, ' ').trim()];
  for (const m of label.matchAll(/\(([^)]+)\)/g)) out.push(m[1]!.trim());
  return out.filter(Boolean);
}

/** Whether `word` appears in `text` as whole words (both already normalised). */
function has(text: string, word: string): boolean {
  const w = norm(word);
  if (!w) return false;
  return ` ${text} `.includes(` ${w} `) || (w.length > 4 && ` ${text} `.includes(` ${w}s `));
}

export interface MatchResult {
  ok: boolean;
  matched: string[];
  /** Why it was dropped, for tests and counts. */
  reason?: 'excluded' | 'no_industry' | 'no_service' | 'no_keyword' | 'no_audience' | 'place' | 'size' | 'founded' | 'website' | 'junk';
}

/** Countries the profile allows (its countries plus those of its regions), or null for anywhere. */
export function allowedCountries(p: Pick<ProfileFilters, 'countries' | 'regions'>): Set<string> | null {
  const set = new Set(p.countries);
  for (const r of p.regions) for (const c of regionCountries(r)) set.add(c);
  return set.size ? set : null;
}

export function sizeBand(count: number): CompanySize {
  const bands: [number, CompanySize][] = [[10, '1-10'], [50, '11-50'], [200, '51-200'], [500, '201-500'], [1000, '501-1000'], [5000, '1001-5000']];
  for (const [max, band] of bands) if (count <= max) return band;
  return COMPANY_SIZES[COMPANY_SIZES.length - 1]!;
}

const REGISTERS = new Set<DiscoverySource>(['wikidata', 'gleif', 'osm']);

/** Applies every rule. `countries` is allowedCountries() of the profile. */
export function judge(f: Found, p: ProfileFilters, countries: Set<string> | null): MatchResult {
  const text = norm(`${f.name} ${f.text}`);
  if (!f.name.trim() || companyNameKey(f.name) === null) return { ok: false, matched: [], reason: 'junk' };
  if (p.excludeKeywords.some((k) => has(text, k))) return { ok: false, matched: [], reason: 'excluded' };
  const industries = p.industries.filter((i) => industryWords(i).some((w) => has(text, w)));
  const services = p.services.filter((s) => phraseWords(s).some((w) => has(text, w)));
  const keywords = p.includeKeywords.filter((k) => has(text, k));
  const audiences = (p.audiences ?? []).filter((a) => audienceWords(a).some((w) => has(text, w)));
  const matched = [...new Set([...industries, ...services, ...audiences, ...keywords])];
  if (p.industries.length && !industries.length) return { ok: false, matched, reason: 'no_industry' };
  // A register's one-line entry ("British market research company") names the industry but almost never the services
  // or who the company serves: like a size it does not give, that missing fact never removes a company whose industry
  // matched. Web pages describe services, so there they must match.
  const brief = REGISTERS.has(f.source) && industries.length > 0;
  if (p.services.length && !services.length && !brief) return { ok: false, matched, reason: 'no_service' };
  if (p.audiences?.length && !audiences.length && !brief) return { ok: false, matched, reason: 'no_audience' };
  if (p.includeKeywords.length && !keywords.length) return { ok: false, matched, reason: 'no_keyword' };
  if (p.requireWebsite && !f.website) return { ok: false, matched, reason: 'website' };
  if (countries && f.country && !countries.has(f.country)) return { ok: false, matched, reason: 'place' };
  if (p.cities.length && f.city && !p.cities.some((c) => norm(c) === norm(f.city!))) {
    // A city of a chosen state is fine; otherwise it is somewhere else.
    if (!(p.states.length && f.state && p.states.some((s) => norm(s) === norm(f.state!)))) return { ok: false, matched, reason: 'place' };
  }
  if (!p.cities.length && p.states.length && f.state && !p.states.some((s) => norm(s) === norm(f.state!))) return { ok: false, matched, reason: 'place' };
  if (p.sizes.length && f.employees != null && !p.sizes.includes(sizeBand(f.employees))) return { ok: false, matched, reason: 'size' };
  if (f.foundedYear != null && ((p.foundedFrom != null && f.foundedYear < p.foundedFrom) || (p.foundedTo != null && f.foundedYear > p.foundedTo))) {
    return { ok: false, matched, reason: 'founded' };
  }
  return { ok: true, matched };
}

/** Best match first: more of the person's words, then the facts that make a company easier to work with. */
export function scoreOf(f: Found, matched: string[]): number {
  return matched.length * 10 + (f.website ? 6 : 0) + (f.description ? 2 : 0) + (f.employees != null ? 2 : 0) + (f.country ? 1 : 0) + (f.source === 'wikidata' ? 2 : 0);
}

// ─── Websites ───

const SECOND_LEVEL = new Set(['co', 'com', 'net', 'org', 'gov', 'ac', 'edu', 'ltd', 'plc', 'or', 'ne', 'go', 'gen', 'firm', 'biz', 'info', 'res', 'nic']);

/** "https://blog.acme.co.uk/x" gives "acme.co.uk": the name a company registers. */
export function registrableDomain(urlOrHost: string | null | undefined): string | null {
  if (!urlOrHost) return null;
  let host: string;
  try {
    host = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(urlOrHost) ? urlOrHost : `https://${urlOrHost}`).hostname.toLowerCase();
  } catch {
    return null;
  }
  host = host.replace(/^www\d*\./, '').replace(/\.$/, '');
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host) || /^\d+\.\d+\.\d+\.\d+$/.test(host)) return null;
  const parts = host.split('.');
  if (parts.length <= 2) return host;
  const tld = parts.at(-1)!;
  const sld = parts.at(-2)!;
  const take = tld.length === 2 && SECOND_LEVEL.has(sld) ? 3 : 2;
  return parts.slice(-take).join('.');
}

/** Sites that list, review, report on or employ companies: never a company's own website. */
const NOT_A_COMPANY = [
  'linkedin.com', 'facebook.com', 'instagram.com', 'twitter.com', 'x.com', 'youtube.com', 'tiktok.com', 'pinterest.com', 'threads.net',
  'wikipedia.org', 'wikidata.org', 'wikimedia.org', 'crunchbase.com', 'zoominfo.com', 'dnb.com', 'owler.com', 'tracxn.com', 'pitchbook.com',
  'cbinsights.com', 'opencorporates.com', 'zaubacorp.com', 'tofler.in', 'thecompanycheck.com', 'falconebiz.com', 'glassdoor.com', 'glassdoor.co.in',
  'indeed.com', 'naukri.com', 'monster.com', 'ambitionbox.com', 'justdial.com', 'indiamart.com', 'tradeindia.com', 'sulekha.com', 'yelp.com',
  'yellowpages.com', 'yell.com', 'clutch.co', 'goodfirms.co', 'g2.com', 'capterra.com', 'trustpilot.com', 'bloomberg.com', 'reuters.com',
  'forbes.com', 'businesswire.com', 'prnewswire.com', 'globenewswire.com', 'medium.com', 'quora.com', 'reddit.com', 'amazon.com', 'amazon.in',
  'google.com', 'bing.com', 'duckduckgo.com', 'github.com', 'apple.com', 'microsoft.com', 'economictimes.com', 'indiatimes.com', 'livemint.com',
  'moneycontrol.com', 'thehindu.com', 'hindustantimes.com', 'ndtv.com', 'bbc.co.uk', 'nytimes.com', 'theguardian.com', 'cnbc.com', 'statista.com',
  'researchgate.net', 'slideshare.net', 'scribd.com', 'issuu.com', 'greenbook.org', 'mrweb.com', 'esomar.org', 'bizjournals.com', 'manta.com',
  'kompass.com', 'europages.com', 'alibaba.com', 'made-in-china.com', 'thomasnet.com', 'bbb.org', 'chamberofcommerce.com', 'angi.com', 'upwork.com',
  'fiverr.com', 'blogspot.com', 'wordpress.com', 'wix.com', 'substack.com', 'yahoo.com', 'msn.com', 'aol.com', 'archive.org', 'mapquest.com',
  'tripadvisor.com', 'booking.com', 'practo.com', 'lybrate.com', 'healthgrades.com', 'zocdoc.com', 'webmd.com', 'ycombinator.com', 'producthunt.com',
  'similarweb.com', 'semrush.com', 'ahrefs.com', 'builtwith.com', 'signalhire.com', 'rocketreach.co', 'apollo.io', 'lusha.com', 'leadiq.com',
];
const NOT_A_COMPANY_SET = new Set(NOT_A_COMPANY);

export function isCompanySite(domain: string | null): boolean {
  if (!domain) return false;
  if (NOT_A_COMPANY_SET.has(domain)) return false;
  const tld = domain.split('.').at(-1)!;
  if (tld === 'gov' || /\.gov\.[a-z]{2}$/.test(domain) || /\.nic\.in$/.test(domain)) return false;
  return true;
}

/** Pages that are lists or articles about many companies ("Top 10 research firms in Pune"), not one company's site. */
export function looksLikeListPage(url: string, title: string): boolean {
  const t = title.toLowerCase();
  if (/\b(top|best|leading)\s+\d+\b|\b\d+\s+(best|top|leading)\b|\blist of\b|\bdirectory\b|\bcompanies in\b|\bfirms in\b|\bjobs?\b|\bvacanc/.test(t)) return true;
  try {
    const path = new URL(url).pathname.toLowerCase();
    return /\/(blog|news|article|articles|press|careers|jobs|tag|category|wiki|forum|threads?)\//.test(path) || /\.(pdf|docx?|xlsx?|pptx?)$/.test(path);
  } catch {
    return true;
  }
}

const GENERIC_TITLE = /^(home|homepage|home page|welcome|index|official site|official website|about us|contact us|services)$/i;

/** The company's name from a page title ("Acme Research | Market Research Agency in Pune" gives "Acme Research"). */
export function nameFromTitle(title: string, domain: string): string {
  const parts = title
    .split(/\s+[|\-–—:•·»]\s+|\s*[|•·»]\s*/)
    .map((s) => s.trim())
    .filter((s) => s && !GENERIC_TITLE.test(s));
  const label = domain.split('.')[0]!;
  const fromDomain = label.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  // The part that shares a word with the domain is the name; else the shortest part; else the domain itself.
  const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const byDomain = parts.find((p) => squash(p).length >= 3 && (squash(label).includes(squash(p)) || squash(p).includes(squash(label))));
  const pick = byDomain ?? [...parts].sort((a, b) => a.length - b.length)[0];
  const name = pick && pick.length <= 70 && pick.split(/\s+/).length <= 8 ? pick : fromDomain;
  return name.slice(0, 200);
}

/** Country of a country-code domain ("acme.co.in" gives IN), or null for .com and other generic ones. */
export function countryOfDomain(domain: string | null): string | null {
  if (!domain) return null;
  const tld = domain.split('.').at(-1)!;
  if (tld.length !== 2) return null;
  const special: Record<string, string> = { uk: 'GB', eu: '', io: '', ai: '', co: '', me: '', tv: '', ly: '', fm: '', gg: '', to: '', cc: '', ws: '', so: '', sh: '', ac: '', am: '', la: '' };
  if (tld in special) return special[tld] || null;
  return tld.toUpperCase();
}
