/**
 * Turns a write route into a time-log entry (ADR 0133): an action name in the log's `<record>.<what>` style, the
 * record it touched and the fields the request set. Pure, so the rules can be tested without a server.
 */

const PREFIX = /^\/?api\/v\d+\/?/;

/** Words that end in "s" but name one thing or an action, not a list of records. */
const NOT_PLURAL = new Set(['access', 'address', 'status', 'process', 'progress', 'bulk', 'settings', 'news', 'analysis', 'series', 'basis', 'canvas', 'alias', 'bonus', 'focus', 'campus', 'census', 'class', 'pass', 'business', 'success', 'mass', 'kpis']);

/** Route words that name a record type the log already knows by another name. */
const TYPE_ALIAS: Record<string, string> = { opportunity: 'deal', opportunitie: 'deal', 'assigned_task': 'task', person: 'user', people: 'user', target: 'workspace_target' };

const norm = (s: string) => s.toLowerCase().replace(/-/g, '_');

export function singular(word: string): string {
  const w = norm(word);
  if (NOT_PLURAL.has(w) || !w.endsWith('s') || w.endsWith('ss')) return w;
  if (w.endsWith('ies')) return `${w.slice(0, -3)}y`;
  if (/(sses|shes|ches|xes|zes)$/.test(w)) return w.slice(0, -2);
  return w.slice(0, -1);
}

const isPlural = (word: string) => singular(word) !== norm(word);

interface Parsed {
  route: string;
  statics: string[];
  /** Param names in order, and the index of the static word just before each. */
  params: { name: string; after: number }[];
  lastIsParam: boolean;
}

function parse(path: string): Parsed {
  const route = `/${path.replace(PREFIX, '').replace(/^\/+/, '')}`;
  const statics: string[] = [];
  const params: { name: string; after: number }[] = [];
  let lastIsParam = false;
  for (const seg of route.split('/').filter(Boolean)) {
    if (seg.startsWith(':')) {
      params.push({ name: seg.slice(1).replace(/\(.*$/, '').replace(/\?$/, ''), after: statics.length - 1 });
      lastIsParam = true;
    } else {
      statics.push(norm(seg));
      lastIsParam = false;
    }
  }
  return { route, statics, params, lastIsParam };
}

/** `company.created`, `deal.won`, `company.employee_updated`, `preference.navigation_updated`… */
export function describeRoute(method: string, path: string): { action: string; route: string } {
  const p = parse(path);
  const base = singular(p.statics[0] ?? 'record');
  const tail = p.statics.slice(1);
  const m = method.toUpperCase();
  // "saved", not "updated": a module that records its own edits may skip a save that changed nothing, and the log
  // should not claim a change it cannot see.
  const changed = m === 'DELETE' ? 'deleted' : m === 'POST' && !p.lastIsParam ? 'created' : 'saved';
  if (tail.length === 0) return { action: `${base}.${changed}`, route: p.route };
  const last = tail.at(-1)!;
  const rest = tail.slice(0, -1);
  // Lists that only lead to a record ("modules" in /learning/modules/:id/lessons) add nothing to the words.
  const context = rest.filter((w) => !isPlural(w));
  let what: string;
  if (p.lastIsParam) what = [...context, singular(last), m === 'DELETE' ? 'deleted' : 'updated'].join('_');
  else if (m === 'POST') what = isPlural(last) ? [...context, singular(last), 'added'].join('_') : [...context, last].join('_');
  else if (m === 'DELETE') what = [...context, singular(last), 'removed'].join('_');
  else what = [...context, last, 'updated'].join('_');
  return { action: `${base}.${what}`, route: p.route };
}

const typeOf = (word: string) => {
  const s = singular(word);
  return TYPE_ALIAS[s] ?? s;
};

/**
 * The record a write touched, as people know it: the first record in the path (the company, not its employee), or
 * the record a create returned. A deeper record (an employee of that company) is kept as `sub`, so the company's
 * history shows changes to its employees too.
 */
export function entityOfRoute(
  method: string,
  path: string,
  params: Record<string, string>,
  result: unknown,
  body?: unknown,
): { type: string | null; id: string | null; sub: { type: string; id: string | null } | null } {
  const p = parse(path);
  const returnedId = result && typeof result === 'object' && !Array.isArray(result) && typeof (result as { id?: unknown }).id === 'string' ? (result as { id: string }).id : null;
  const last = p.statics.at(-1);
  const creates = method.toUpperCase() === 'POST' && !p.lastIsParam && !!last && isPlural(last);
  const first = p.params[0];
  if (!first) {
    const own = { type: p.statics[0] ? typeOf(p.statics[0]) : null, id: returnedId };
    // Nothing in the path or the reply: a CRM record the request names (a company starred for calls) is the record.
    const named = !returnedId ? namedRecord(body) : null;
    return named ? { ...named, sub: own.type ? { type: own.type, id: null } : null } : { ...own, sub: null };
  }
  const top = { type: typeOf(p.statics[first.after] ?? p.statics[0] ?? 'record'), id: params[first.name] ?? null };
  const deeper = p.params.at(-1)!;
  let sub: { type: string; id: string | null } | null = null;
  if (creates && p.statics.length - 1 > first.after) sub = { type: typeOf(last), id: returnedId };
  else if (deeper !== first) sub = { type: typeOf(p.statics[deeper.after] ?? 'record'), id: params[deeper.name] ?? null };
  return { ...top, sub };
}

/**
 * Write routes that change nothing worth a line in the time log: POSTs that only read, check, preview or test, and
 * heartbeats (typing, presence, read receipts). Kept here, in one place, so no module has to remember a decorator.
 */
const QUIET: RegExp[] = [
  /^\/auth\/(confirm-password|refresh|logout|login)/,
  /\/(preview|check-duplicates|check|diagnose|inspect|lookup|test|simulate|count-all|search|draft|discover)$/,
  /^\/reports\/run$/,
  /^\/chat\/(socket-ticket|delivered)$/,
  /^\/chat\/conversations\/:[^/]+\/(typing|read)$/,
  /^\/availability\/beat$/,
  /^\/help\/views$/,
  /^\/website-enquiries\/seen$/,
  /^\/billing\/portal$/,
  /\/questions\/review$/,
  /^\/notifications\/(wait|seen|read-all)$/,
  // Read-only POSTs added by the 2026-12 modules (a body that does not fit a query string, or a 'seen' mark).
  /^\/(market-sphere|email-campaigns)\/audience$/,
  /^\/meeting-center\/conflicts$/,
  /^\/billing\/requests\/:[^/]+\/quotation\/seen$/,
  /^\/client-workspace\/heartbeat$/,
  // My Organization: a ZIP of chosen documents (ADR 0152) is a download sent as a POST for its list of ids.
  /^\/organization\/documents\/archive$/,
];

export function isQuietRoute(path: string): boolean {
  const route = `/${path.replace(PREFIX, '').replace(/^\/+/, '')}`;
  return QUIET.some((r) => r.test(route));
}

/** Routes whose request text is someone's own words (chat, comments, notes, answers): the log keeps which fields, not what was written. */
const PRIVATE_TEXT = [/^\/chat\//, /\/messages(\/|$)/, /\/comments(\/|$)/, /\/notes(\/|$)/, /\/answers$/, /\/attempts(\/|$)/, /^\/portal\//, /\/feedback$/];

export function keepsValues(path: string): boolean {
  const route = `/${path.replace(PREFIX, '').replace(/^\/+/, '')}`;
  return !PRIVATE_TEXT.some((r) => r.test(route));
}

/** Request fields that point at a CRM record, in the order they win. */
const RECORD_REFS: [field: string, type: string][] = [['companyId', 'company'], ['opportunityId', 'deal'], ['dealId', 'deal'], ['contactId', 'contact'], ['leadId', 'lead'], ['taskId', 'task']];

function namedRecord(body: unknown): { type: string; id: string } | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  for (const [field, type] of RECORD_REFS) if (typeof b[field] === 'string' && b[field]) return { type, id: b[field] as string };
  return null;
}

const SECRET = /pass|secret|token|apikey|api_key|key$|otp|code$|signature|credential|card|cvv|cvc|\bpin\b|iban|account_number|private/i;
const MAX_FIELDS = 40;
const MAX_VALUE = 200;

/** Which fields a write set, and their values when short and not secret. Nothing is kept for a delete. */
export function recordedFields(method: string, body: unknown, withValues = true): { fields?: string[]; set?: Record<string, unknown>; count?: number } {
  if (method.toUpperCase() === 'DELETE' || body === null || body === undefined) return {};
  if (Array.isArray(body)) return { count: body.length };
  if (typeof body !== 'object') return {};
  const fields: string[] = [];
  const set: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
    if (v === undefined) continue;
    if (fields.length >= MAX_FIELDS) break;
    fields.push(k);
    if (!withValues || SECRET.test(k)) continue;
    if (v === null || typeof v === 'number' || typeof v === 'boolean') set[k] = v;
    else if (typeof v === 'string') set[k] = v.length > MAX_VALUE ? `${v.slice(0, MAX_VALUE)}…` : v;
    else if (Array.isArray(v) && v.length <= 10 && v.every((x) => typeof x === 'string' || typeof x === 'number')) set[k] = v.join(', ').slice(0, MAX_VALUE);
    else if (Array.isArray(v)) set[k] = `${v.length} items`;
  }
  return fields.length ? { fields, ...(Object.keys(set).length ? { set } : {}) } : {};
}
