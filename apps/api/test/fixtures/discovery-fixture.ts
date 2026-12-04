import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * Stand-ins for Company Discovery's free sources (ADR 0119): Wikidata, GLEIF, OpenStreetMap (Overpass), a SearXNG
 * server (search.discovery.test) and Google Programmable Search. Answers follow each service's documented JSON shapes.
 * Every company, website and number here is made up; none of it has been checked against the real services.
 *
 * Served as GET /site/<host>/<path>?<query> (DISCOVERY_FIXTURE_URL), the same way the other fixtures stand in for the
 * internet.
 */

export const SEARXNG_TEST_URL = 'https://search.discovery.test';

type Json = Record<string, unknown>;

/** Wikidata items: healthcare research companies in India (Pune and Mumbai), plus ones the rules must drop. */
const ITEMS: Record<string, { label: string; description: string; site?: string; industry: string; hq: string; country: string; founded?: number; employees?: number; dissolved?: boolean; human?: boolean }> = {
  Q9001: { label: 'Medivista Insights', description: 'Indian healthcare market research company', site: 'https://www.medivista-insights.example', industry: 'Q9100', hq: 'Q1538', country: 'Q668', founded: 2009, employees: 180 },
  Q9002: { label: 'Clinova Research Pvt Ltd', description: 'clinical research organisation for healthcare and pharma', site: 'https://clinova.example', industry: 'Q9101', hq: 'Q1538', country: 'Q668', founded: 2014, employees: 45 },
  Q9003: { label: 'Pulsepoint Health Analytics', description: 'healthcare analytics and patient research', site: 'https://pulsepoint-health.example/', industry: 'Q9100', hq: 'Q1156', country: 'Q668', founded: 2001, employees: 2300 },
  Q9004: { label: 'Northwind Steelworks', description: 'Indian steel manufacturer', site: 'https://northwind-steel.example', industry: 'Q9102', hq: 'Q1538', country: 'Q668', founded: 1972, employees: 9000 },
  Q9005: { label: 'Old Health Survey Co', description: 'former healthcare market research company', site: 'https://oldhealth.example', industry: 'Q9100', hq: 'Q1538', country: 'Q668', dissolved: true },
  Q9006: { label: 'Carevia Hospitals', description: 'chain of healthcare hospitals in Pune', site: 'https://carevia.example', industry: 'Q9103', hq: 'Q1538', country: 'Q668', founded: 1998, employees: 650 },
  Q9007: { label: 'Arogya Survey Partners', description: 'healthcare survey and market research agency', site: 'https://arogya-survey.example', industry: 'Q9100', hq: 'Q1538', country: 'Q668', founded: 2019, employees: 12 },
};
const LABELS: Record<string, string> = { Q9100: 'market research', Q9101: 'clinical research', Q9102: 'steel industry', Q9103: 'health care', Q1538: 'Pune', Q1156: 'Mumbai', Q668: 'India', Q30: 'United States of America' };

function entity(id: string): Json {
  const it = ITEMS[id];
  if (!it) return { id, labels: LABELS[id] ? { en: { language: 'en', value: LABELS[id] } } : {} };
  const claim = (value: unknown) => [{ rank: 'normal', mainsnak: { datavalue: { value } } }];
  return {
    id,
    labels: { en: { language: 'en', value: it.label } },
    descriptions: { en: { language: 'en', value: it.description } },
    claims: {
      ...(it.site ? { P856: claim(it.site) } : {}),
      P452: claim({ id: it.industry }),
      P159: claim({ id: it.hq }),
      P17: claim({ id: it.country }),
      ...(it.founded ? { P571: claim({ time: `+${it.founded}-01-01T00:00:00Z` }) } : {}),
      ...(it.employees ? { P1128: claim({ amount: `+${it.employees}` }) } : {}),
      ...(it.dissolved ? { P576: claim({ time: '+2020-01-01T00:00:00Z' }) } : {}),
    },
  };
}

export function wikidataAnswer(q: URLSearchParams): Json {
  const action = q.get('action');
  if (action === 'wbsearchentities') {
    const s = (q.get('search') ?? '').toLowerCase();
    const hits = s.includes('pune') ? ['Q1538'] : s.includes('mumbai') ? ['Q1156'] : [];
    return { search: hits.map((id) => ({ id, label: LABELS[id] })) };
  }
  if (action === 'wbgetentities') {
    const ids = (q.get('ids') ?? '').split('|').filter(Boolean);
    return { entities: Object.fromEntries(ids.map((id) => [id, entity(id)])) };
  }
  if (action === 'query') {
    const s = q.get('srsearch') ?? '';
    const m = /haswbstatement:P297=([A-Z]{2})/.exec(s);
    if (m) return { query: { search: m[1] === 'IN' ? [{ title: 'Q668' }] : [] } };
    // Every item mentioning a word of the search (the dissolved one too: the search filter, not the fixture, drops it).
    const words = (s.match(/"([^"]+)"/)?.[1] ?? s.split(' ')[0] ?? '').toLowerCase().split(/\s+/);
    const offset = Number(q.get('sroffset') ?? 0);
    const ids = Object.keys(ITEMS).filter((id) => !s.includes('-haswbstatement:P576') || !ITEMS[id]!.dissolved).filter((id) => words.some((w) => `${ITEMS[id]!.label} ${ITEMS[id]!.description}`.toLowerCase().includes(w)));
    const page = ids.slice(offset, offset + 4);
    return { query: { search: page.map((title) => ({ title })) }, ...(offset + 4 < ids.length ? { continue: { sroffset: offset + 4 } } : {}) };
  }
  return {};
}

/** Web search results: company sites, plus the directories, social networks and list pages the rules must drop. */
function webResults(q: string, page: number): { url: string; title: string; content: string }[] {
  const lower = q.toLowerCase();
  if (!lower.includes('research') && !lower.includes('health')) return [];
  const pages: { url: string; title: string; content: string }[][] = [
    [
      { url: 'https://www.linkedin.com/company/medivista', title: 'Medivista Insights | LinkedIn', content: 'Healthcare market research company in Pune' },
      { url: 'https://www.sunrise-healthresearch.example/', title: 'Sunrise Health Research | Healthcare Market Research Agency in Pune', content: 'Sunrise Health Research runs healthcare market research and physician surveys across India.' },
      { url: 'https://www.clarity-panels.example/about', title: 'About us - Clarity Panels', content: 'Clarity Panels is an online panel provider for healthcare market research.' },
      { url: 'https://www.topfirms.example/top-10-healthcare-research-companies-in-pune', title: 'Top 10 healthcare research companies in Pune', content: 'Our list of the best healthcare research firms.' },
      { url: 'https://www.justdial.com/Pune/Market-Research', title: 'Market Research in Pune - Justdial', content: 'Find market research companies in Pune.' },
      { url: 'https://www.ironclad-logistics.example/', title: 'Ironclad Logistics | Freight forwarding', content: 'Freight and shipping across India. Research our rates.' },
      { url: 'https://www.healthbridge-research.co.in/', title: 'HealthBridge Research – Patient & Physician Research', content: 'HealthBridge Research: healthcare market research, patient research and medical surveys from Mumbai.' },
      { url: 'https://www.existing-crm-co.example/', title: 'Existing CRM Co | Healthcare Market Research', content: 'Healthcare market research already in the CRM.' },
      { url: 'https://www.ukhealthinsight.co.uk/', title: 'UK Health Insight | Healthcare Market Research', content: 'Healthcare market research agency in London.' },
      { url: 'https://www.medicus-fieldwork.example/', title: 'Medicus Fieldwork | Healthcare fieldwork and market research', content: 'Medical market research fieldwork, CATI and CAPI for healthcare.' },
    ],
    Array.from({ length: 10 }, (_, i) => ({
      url: `https://www.carelab-insights-${i + 1}.example/`,
      title: `CareLab Insights ${i + 1} | Healthcare Market Research`,
      content: `CareLab Insights ${i + 1} delivers healthcare market research and patient surveys.`,
    })),
    Array.from({ length: 10 }, (_, i) => ({
      url: `https://www.vitalsigns-research-${i + 1}.example/`,
      title: `VitalSigns Research ${i + 1} – Healthcare Research`,
      content: `Healthcare market research and physician panels by VitalSigns Research ${i + 1}.`,
    })),
  ];
  return pages[page - 1] ?? [];
}

function gleifAnswer(q: URLSearchParams): Json {
  if (q.get('filter[entity.legalAddress.country]') !== 'IN') return { data: [], meta: { pagination: { lastPage: 1 } } };
  return {
    data: [
      { id: '5493001KJTIIGC8Y1R12', attributes: { lei: '5493001KJTIIGC8Y1R12', entity: { legalName: { name: 'SAMARTH HEALTHCARE RESEARCH PRIVATE LIMITED' }, legalAddress: { country: 'IN', city: 'PUNE', region: 'IN-MH' } } } },
      { id: '5493001KJTIIGC8Y1R13', attributes: { lei: '5493001KJTIIGC8Y1R13', entity: { legalName: { name: 'BHARAT STEEL TUBES LIMITED' }, legalAddress: { country: 'IN', city: 'MUMBAI', region: 'IN-MH' } } } },
    ],
    meta: { pagination: { lastPage: 1 } },
  };
}

function overpassAnswer(): Json {
  return {
    elements: [
      { type: 'node', id: 7001, tags: { name: 'Deccan Clinical Research Centre', website: 'https://deccan-crc.example', office: 'research', 'addr:city': 'Pune', healthcare: 'laboratory' } },
      { type: 'node', id: 7002, tags: { name: 'Pune Bakery', website: 'https://punebakery.example', shop: 'bakery', 'addr:city': 'Pune' } },
    ],
  };
}

/** The answer for one request, or null for 404. */
export function discoveryAnswer(host: string, path: string, q: URLSearchParams): unknown {
  if (host === 'www.wikidata.org' && path === '/w/api.php') return wikidataAnswer(q);
  if (host === 'api.gleif.org' && path === '/api/v1/lei-records') return gleifAnswer(q);
  if (host === 'overpass-api.de' && path === '/api/interpreter') return overpassAnswer();
  if (host === 'search.discovery.test' && path === '/search') {
    if (q.get('format') !== 'json') return null;
    const results = webResults(q.get('q') ?? '', Number(q.get('pageno') ?? 1));
    return { query: q.get('q'), number_of_results: results.length, results: results.map((r) => ({ ...r, engine: 'google' })) };
  }
  if (host === 'www.googleapis.com' && path === '/customsearch/v1') {
    if (q.get('key') !== 'AIzaTestKey-discovery-0001') return { error: { code: 400, message: 'API key not valid.' } };
    const start = Number(q.get('start') ?? 1);
    const results = webResults(q.get('q') ?? '', Math.floor((start - 1) / 10) + 1);
    return { items: results.map((r) => ({ link: r.url, title: r.title, snippet: r.content })) };
  }
  return null;
}

export interface DiscoveryFixture {
  url: string;
  hits: string[];
  close(): Promise<void>;
}

export async function startDiscoveryFixture(port = 0): Promise<DiscoveryFixture> {
  const hits: string[] = [];
  const server: Server = createServer((req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, { 'content-type': 'text/plain' }).end('ok');
      return;
    }
    const [pathname, search] = (req.url ?? '').split('?') as [string, string | undefined];
    const m = /^\/site\/([^/]+)(\/.*)?$/.exec(pathname);
    const host = m?.[1] ?? '';
    const path = m?.[2] ?? '/';
    hits.push(`${host}${path}?${search ?? ''}`);
    const answer = discoveryAnswer(host, path, new URLSearchParams(search ?? ''));
    if (answer === null) {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
      return;
    }
    const status = (answer as Json).error ? 400 : 200;
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(answer));
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  const bound = (server.address() as AddressInfo).port;
  return { url: `http://127.0.0.1:${bound}`, hits, close: () => new Promise((resolve) => server.close(() => resolve())) };
}

// Run on its own (Playwright): `tsx test/fixtures/discovery-fixture.ts`, port from DISCOVERY_FIXTURE_PORT.
if (process.argv[1]?.endsWith('discovery-fixture.ts')) {
  void startDiscoveryFixture(Number(process.env.DISCOVERY_FIXTURE_PORT ?? 4990)).then((f) => console.warn(`Discovery fixture on ${f.url}`));
}
