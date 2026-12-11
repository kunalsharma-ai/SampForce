import { z } from 'zod';
import { masterKey } from './master-data';

/*
 * Master Data matching and approvals (ADR 0151). Values that come in from outside (imports, extracted employees,
 * values typed on records) are checked against the Industry, Department and Designation lists by rules only, never
 * AI: exact, case and accents, "&" for "and", known abbreviations (CEO, VP, Sr., BD, HR...), word order ("Sales Head"
 * = "Head of Sales"), spelling slips (one or two letters), and a long title that contains a listed one. A value the
 * lists do not have is never added on its own: it waits in the approval queue until an administrator approves it,
 * maps it to an existing value, rejects it, or keeps it for later.
 */

/** The lists the approval process guards. */
export const GUARDED_KINDS = ['INDUSTRY', 'DEPARTMENT', 'DESIGNATION'] as const;
export type GuardedKind = (typeof GUARDED_KINDS)[number];
export const isGuardedKind = (k: string): k is GuardedKind => (GUARDED_KINDS as readonly string[]).includes(k);

/** Short forms people write, and what they stand for (one word or two, folded like masterKey). */
export const MASTER_ABBREVIATIONS: Readonly<Record<string, string>> = {
  ceo: 'chief executive officer',
  cfo: 'chief financial officer',
  coo: 'chief operating officer',
  cto: 'chief technology officer',
  cio: 'chief information officer',
  cmo: 'chief marketing officer',
  cro: 'chief revenue officer',
  cpo: 'chief product officer',
  cbo: 'chief business officer',
  chro: 'chief human resources officer',
  ciso: 'chief information security officer',
  cso: 'chief strategy officer',
  cdo: 'chief data officer',
  md: 'managing director',
  ed: 'executive director',
  gm: 'general manager',
  agm: 'assistant general manager',
  dgm: 'deputy general manager',
  vp: 'vice president',
  svp: 'senior vice president',
  evp: 'executive vice president',
  avp: 'assistant vice president',
  sr: 'senior',
  snr: 'senior',
  jr: 'junior',
  asst: 'assistant',
  asstt: 'assistant',
  assoc: 'associate',
  dy: 'deputy',
  mgr: 'manager',
  dir: 'director',
  exec: 'executive',
  hod: 'head of department',
  tl: 'team leader',
  lead: 'leader',
  bd: 'business development',
  bdm: 'business development manager',
  bde: 'business development executive',
  hr: 'human resources',
  hrbp: 'hr business partner',
  it: 'information technology',
  qa: 'quality assurance',
  qc: 'quality control',
  pm: 'project manager',
  ops: 'operations',
  mktg: 'marketing',
  admin: 'administration',
  acct: 'accounts',
  accts: 'accounts',
  fin: 'finance',
  dept: 'department',
  engg: 'engineering',
  eng: 'engineering',
  mgmt: 'management',
  intl: 'international',
  govt: 'government',
  tech: 'technology',
  pharma: 'pharmaceutical',
  cofounder: 'co founder',
  rnd: 'research and development',
  sme: 'subject matter expert',
};

/** Short forms always written in capitals ("Ceo" in a list is CEO). */
const CAPITALS = new Set(['ceo', 'cfo', 'coo', 'cto', 'cio', 'cmo', 'cro', 'cpo', 'cbo', 'chro', 'ciso', 'cso', 'cdo', 'md', 'gm', 'agm', 'dgm', 'vp', 'svp', 'evp', 'avp', 'hr', 'it', 'qa', 'qc', 'bd', 'bdm', 'bde', 'hod', 'hrbp', 'sme', 'ui', 'ux', 'seo', 'crm', 'erp', 'gis', 'hse']);

/** Text saved as UTF-8 but read as Windows-1252 ("Ã©", "â€“", a stray "Â"), put back. */
const MOJIBAKE: [RegExp, string][] = [
  [/â€”/g, '—'],
  [/â€“/g, '–'],
  [/â€™/g, '’'],
  [/â€˜/g, '‘'],
  [/â€œ/g, '“'],
  [/â€[\u009d\u201d]/g, '”'],
  [/â€¦/g, '…'],
  [/Ã©/g, 'é'],
  [/Ã¨/g, 'è'],
  [/Ã¼/g, 'ü'],
  [/Ã¶/g, 'ö'],
  [/Ã¤/g, 'ä'],
  [/Ã±/g, 'ñ'],
  [/Â(?=[´°·])/g, ''],
  [/Â/g, ' '],
];

/**
 * A value tidied for the lists: broken characters repaired, spaces collapsed, spaces around dashes evened, and short
 * forms in capitals. Meaning and wording never change.
 */
export function tidyMasterName(name: string): string {
  let s = name;
  for (const [re, to] of MOJIBAKE) s = s.replace(re, to);
  s = s
    .replace(/\s+/g, ' ')
    .replace(/(\S)([–—])(\S)/g, '$1 $2 $3')
    .replace(/(\S)([–—]) /g, '$1 $2 ')
    .replace(/ ([–—])(\S)/g, ' $1 $2')
    .trim();
  return s.replace(/\b([A-Z][a-z]{1,3})\b/g, (w) => (CAPITALS.has(w.toLowerCase()) ? w.toUpperCase() : w));
}

/** Words that carry no meaning when comparing ("Head of Sales" = "Sales Head", "IT Department" = "IT"). */
const FILLER = new Set(['of', 'the', 'and', 'for', 'in', 'department', 'departments', 'sector', 'industry', 'industries', 'division', 'team', 'a', 'an', 'to']);

const singular = (w: string) => (w.length > 4 && w.endsWith('ies') ? `${w.slice(0, -3)}y` : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);

/** The comparable words of a name: folded, short forms spelled out, filler dropped, plurals made singular. */
export function canonicalWords(name: string): { words: string[]; expanded: boolean } {
  let expanded = false;
  const out: string[] = [];
  // "R&D" folds to "r and d": read it as research and development before the words are split.
  const key = masterKey(name).replace(/\br and d\b/g, 'research and development');
  for (const w of key.split(' ')) {
    if (!w) continue;
    const long = Object.hasOwn(MASTER_ABBREVIATIONS, w) ? MASTER_ABBREVIATIONS[w] : undefined;
    if (long) {
      expanded = true;
      out.push(...long.split(' '));
    } else out.push(w);
  }
  return { words: out.filter((w) => !FILLER.has(w)).map(singular), expanded };
}

/** The same words in any order. */
const bag = (words: string[]) => [...words].sort().join(' ');

/** Levenshtein distance, stopping early past `max`. */
export function boundedEditDistance(a: string, b: string, max = 3): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j]! < best) best = cur[j]!;
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length]!;
}

/** Whether two words are the same allowing a slip: one letter in 5-8 letters, two in longer words. */
const nearWord = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 5 && boundedEditDistance(a, b, a.length > 8 ? 2 : 1) <= (a.length > 8 ? 2 : 1));

export type MatchHow = 'exact' | 'alias' | 'abbreviation' | 'word_order' | 'spelling' | 'similar' | 'contains';

export const MATCH_HOW_LABELS: Record<MatchHow, string> = {
  exact: 'Same name',
  alias: 'Known other name',
  abbreviation: 'Short form',
  word_order: 'Same words',
  spelling: 'Spelling',
  similar: 'Similar',
  contains: 'Contains it',
};

export interface MasterSuggestion {
  id: string;
  name: string;
  /** 0..1, 1 = certainly the same value. */
  score: number;
  how: MatchHow;
}

export interface MasterResolution {
  /** The value as it came in, tidied (spaces). */
  input: string;
  /**
   * listed: the lists have it (exact, other case, a known other name or the same short form): use `value`.
   * suggest: not listed, but close to listed values: an administrator chooses.
   * new: nothing close: approve, or map by hand.
   */
  status: 'listed' | 'suggest' | 'new';
  value: MasterSuggestion | null;
  suggestions: MasterSuggestion[];
  /** Several values in one ("CEO / Founder"): the listed value of each part, so one can be picked. */
  parts: MasterSuggestion[];
  /** Longer than a designation usually is (over 60 letters or 8 words): the listed value it contains is suggested. */
  long: boolean;
}

export interface MatcherEntry {
  id: string;
  name: string;
  aliases?: string[];
  active?: boolean;
}

interface Indexed {
  e: MatcherEntry;
  /** Folded name and aliases. */
  keys: string[];
  /** Canonical words of the name and of each alias. */
  forms: { words: string[]; bag: string; joined: string; expanded: boolean }[];
}

/**
 * Matches incoming values against one list. Built once per list (thousands of designations) and used for every
 * value of an import: an index of words keeps each lookup to the few values sharing a word.
 */
export class MasterMatcher {
  private readonly byKey = new Map<string, Indexed>();
  private readonly byBag = new Map<string, Indexed>();
  private readonly byWord = new Map<string, Indexed[]>();
  private readonly vocabulary: string[] = [];
  private readonly items: Indexed[] = [];

  constructor(entries: readonly MatcherEntry[]) {
    for (const e of entries) {
      if (e.active === false) continue;
      const names = [e.name, ...(e.aliases ?? [])];
      this.items.push({ e, keys: names.map(masterKey), forms: names.map((n) => form(n)) });
    }
    // Names first, other names after: a listed value is never shadowed by another value's other name.
    for (const it of this.items) if (!this.byKey.has(it.keys[0]!)) this.byKey.set(it.keys[0]!, it);
    for (const it of this.items) for (const k of it.keys.slice(1)) if (!this.byKey.has(k)) this.byKey.set(k, it);
    for (const it of this.items) if (it.forms[0]!.bag && !this.byBag.has(it.forms[0]!.bag)) this.byBag.set(it.forms[0]!.bag, it);
    for (const it of this.items) {
      for (const f of it.forms) {
        if (f.bag && !this.byBag.has(f.bag)) this.byBag.set(f.bag, it);
        for (const w of new Set(f.words)) {
          let list = this.byWord.get(w);
          if (!list) {
            this.byWord.set(w, (list = []));
            this.vocabulary.push(w);
          }
          if (list.at(-1) !== it) list.push(it);
        }
      }
    }
  }

  get size(): number {
    return this.items.length;
  }

  /** The listed value for a name, or null: exact, other case or accents, a known other name, the same short form. */
  listed(name: string): MasterSuggestion | null {
    const key = masterKey(name);
    if (!key) return null;
    const hit = this.byKey.get(key);
    if (hit) return { id: hit.e.id, name: hit.e.name, score: 1, how: hit.keys[0] === key ? 'exact' : 'alias' };
    // "CEO" = "Chief Executive Officer", "Sr. Manager" = "Senior Manager", "Sales Head" = "Head of Sales": the same
    // words once short forms are spelled out and "of", "and", "department" are left aside.
    // Several values written as one ("Founder / CEO") are never taken as one listed value by their words.
    if (/[/|;,]/.test(name)) return null;
    const f = form(name);
    const same = f.bag ? this.byBag.get(f.bag) : undefined;
    if (!same) return null;
    const short = f.expanded || same.forms.some((x) => x.expanded && x.bag === f.bag);
    return { id: same.e.id, name: same.e.name, score: 0.97, how: short ? 'abbreviation' : 'word_order' };
  }

  /** Close listed values, best first (at most `limit`, each scoring at least 0.5). */
  suggest(name: string, limit = 5): MasterSuggestion[] {
    const f = form(name);
    if (!f.words.length) return [];
    const out = new Map<string, MasterSuggestion>();
    const put = (it: Indexed, score: number, how: MatchHow) => {
      const cur = out.get(it.e.id);
      if (!cur || cur.score < score) out.set(it.e.id, { id: it.e.id, name: it.e.name, score: Math.round(score * 100) / 100, how });
    };
    const exact = this.listed(name);
    if (exact) out.set(exact.id, exact);
    // Candidates: values sharing a word, or a word spelled nearly the same. Rare words count more.
    const shared = new Map<Indexed, number>();
    const words = [...new Set(f.words)];
    for (const w of words) {
      const near = this.byWord.has(w) ? [w] : w.length >= 5 ? this.vocabulary.filter((v) => nearWord(w, v)).slice(0, 5) : [];
      for (const v of near) {
        const list = this.byWord.get(v)!;
        const weight = 1 / Math.log2(2 + list.length);
        for (const it of list) shared.set(it, (shared.get(it) ?? 0) + weight);
      }
    }
    const candidates = [...shared.entries()].sort((a, b) => b[1] - a[1]).slice(0, 250).map(([it]) => it);
    for (const it of candidates) {
      for (const g of it.forms) {
        if (!g.words.length) continue;
        // Spelling: the whole name a letter or two apart.
        const d = boundedEditDistance(f.joined, g.joined, 3);
        const longest = Math.max(f.joined.length, g.joined.length);
        if (d <= 3 && longest >= 6) {
          const ratio = 1 - d / longest;
          if (ratio >= 0.85) put(it, 0.6 + ratio * 0.32, 'spelling');
        }
        // Shared words (allowing slips), as a share of both names.
        let common = 0;
        const rest = [...g.words];
        for (const w of f.words) {
          const i = rest.findIndex((x) => nearWord(w, x));
          if (i >= 0) {
            common++;
            rest.splice(i, 1);
          }
        }
        if (!common) continue;
        const dice = (2 * common) / (f.words.length + g.words.length);
        if (dice >= 0.6) put(it, dice * 0.88, 'similar');
        // A long title that contains the whole listed value ("Senior Project Manager – APAC Region").
        if (common === g.words.length && f.words.length > g.words.length && (g.words.length >= 2 || g.words[0]!.length > 3)) put(it, 0.55 + 0.35 * (g.words.length / f.words.length), 'contains');
      }
    }
    return [...out.values()].filter((s) => s.score >= 0.5).sort((a, b) => b.score - a.score || a.name.length - b.name.length).slice(0, limit);
  }

  /** Everything the import check and the approval queue need to know about one incoming value. */
  resolve(raw: string): MasterResolution {
    const input = raw.trim().replace(/\s+/g, ' ');
    const words = input.split(' ').length;
    const long = input.length > 60 || words > 8;
    const listed = this.listed(input);
    if (listed) return { input, status: 'listed', value: listed, suggestions: [listed], parts: [], long: false };
    // Several values written as one: each part that is a listed value can be picked.
    const pieces = input.split(/\s*(?:\/|\||;|,|\s&\s|\sand\s|\s-\s|\s–\s)\s*/i).map((s) => s.trim()).filter(Boolean);
    const parts: MasterSuggestion[] = [];
    if (pieces.length > 1) for (const p of pieces) {
      const hit = this.listed(p);
      if (hit && !parts.some((x) => x.id === hit.id)) parts.push(hit);
    }
    const suggestions = this.suggest(input);
    for (const p of parts) if (!suggestions.some((s) => s.id === p.id)) suggestions.push({ ...p, score: Math.min(p.score, 0.9), how: 'contains' });
    suggestions.sort((a, b) => b.score - a.score);
    return { input, status: suggestions.length ? 'suggest' : 'new', value: null, suggestions: suggestions.slice(0, 6), parts, long };
  }
}

function form(name: string) {
  const c = canonicalWords(name);
  return { words: c.words, bag: bag(c.words), joined: c.words.join(' '), expanded: c.expanded };
}

/** Pairs of listed values that look like the same thing (for "Possible duplicates"), best first. */
export function findDuplicatePairs(entries: readonly MatcherEntry[], limit = 200): { a: MatcherEntry; b: MatcherEntry; score: number; how: MatchHow }[] {
  const byBag = new Map<string, MatcherEntry[]>();
  for (const e of entries) {
    const f = form(e.name);
    if (!f.bag) continue;
    const list = byBag.get(f.bag) ?? [];
    list.push(e);
    byBag.set(f.bag, list);
  }
  const pairs: { a: MatcherEntry; b: MatcherEntry; score: number; how: MatchHow }[] = [];
  // Same words (or the same short form): "Sr. Manager" and "Senior Manager", "Head of Sales" and "Sales Head".
  for (const list of byBag.values()) for (let i = 1; i < list.length; i++) pairs.push({ a: list[0]!, b: list[i]!, score: 0.95, how: 'word_order' });
  // Spelling slips: names a letter or two apart, compared within the same first letters to stay quick.
  const keyed = entries.map((e) => ({ e, j: form(e.name).joined })).filter((x) => x.j.length >= 6).sort((a, b) => a.j.localeCompare(b.j));
  const byStart = new Map<string, typeof keyed>();
  for (const x of keyed) {
    const s = x.j.slice(0, 3);
    byStart.set(s, [...(byStart.get(s) ?? []), x]);
  }
  for (const group of byStart.values()) {
    if (group.length > 400) continue;
    for (let i = 0; i < group.length; i++)
      for (let j = i + 1; j < group.length; j++) {
        const a = group[i]!;
        const b = group[j]!;
        if (a.j === b.j) continue;
        const d = boundedEditDistance(a.j, b.j, 2);
        if (d <= 2 && d / Math.max(a.j.length, b.j.length) <= 0.12) pairs.push({ a: a.e, b: b.e, score: Math.round((1 - d / Math.max(a.j.length, b.j.length)) * 100) / 100, how: 'spelling' });
      }
  }
  return pairs.sort((x, y) => y.score - x.score).slice(0, limit);
}

// ───────────── Approval queue ─────────────

export const MASTER_PENDING_STATUSES = ['PENDING', 'LATER', 'APPROVED', 'MAPPED', 'REJECTED'] as const;
export type MasterPendingStatus = (typeof MASTER_PENDING_STATUSES)[number];

/** Where a value waiting for approval came from. */
export type MasterPendingSource = 'import' | 'records' | 'request';

export interface MasterPendingRow {
  id: string;
  kind: GuardedKind;
  name: string;
  status: MasterPendingStatus;
  source: MasterPendingSource;
  /** Records it was seen on (all sources). */
  occurrences: number;
  /** Imported records waiting for this value: they get it (or the mapped value) once decided. */
  heldRecords: number;
  /** Values on records already: records that carry this name now. */
  onRecords: number;
  suggestions: MasterSuggestion[];
  parts: MasterSuggestion[];
  long: boolean;
  /** The departments (for a designation) or industries (for a department) it came with, to link it on approval. */
  context: string[];
  fileName: string | null;
  requestedBy: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  /** The listed value it became or was mapped to. */
  result: { id: string; name: string } | null;
  createdAt: string;
  updatedAt: string;
}

export interface MasterPendingList {
  rows: MasterPendingRow[];
  counts: Record<MasterPendingStatus, number> & { byKind: Record<GuardedKind, number> };
  canManage: boolean;
}

export const masterPendingQuerySchema = z.object({
  status: z.enum(['open', ...MASTER_PENDING_STATUSES, 'all']).default('open'),
  kind: z.enum(GUARDED_KINDS).optional(),
  q: z.string().trim().max(80).optional(),
});
export type MasterPendingQuery = z.infer<typeof masterPendingQuerySchema>;

export const MASTER_DECISIONS = ['approve', 'map', 'reject', 'later'] as const;
export type MasterDecisionAction = (typeof MASTER_DECISIONS)[number];

export const masterDecisionSchema = z
  .object({
    id: z.string().uuid(),
    action: z.enum(MASTER_DECISIONS),
    /** map: the listed value it means. */
    targetId: z.string().uuid().optional(),
    /** approve: the name to add it as (tidied spelling), else its own. */
    name: z.string().trim().min(1).max(160).optional(),
    /** approve: departments of a new designation, industries of a new department. */
    parentIds: z.array(z.string().uuid()).max(20).optional(),
    /** reject: also take the value off the records that carry it now. */
    clearRecords: z.boolean().default(false),
  })
  .superRefine((v, ctx) => {
    if (v.action === 'map' && !v.targetId) ctx.addIssue({ code: 'custom', path: ['targetId'], message: 'Choose the value it means' });
  });
export type MasterDecision = z.input<typeof masterDecisionSchema>;
export const masterDecideSchema = z.object({ decisions: z.array(masterDecisionSchema).min(1).max(500) });

export interface MasterDecideResult {
  decided: number;
  /** Records that got a value (held import records) or had theirs changed (mapped or cleared). */
  recordsUpdated: number;
  errors: { id: string; message: string }[];
}

/** What the import wizard sends for each value it found unlisted: use a listed one, approve it now, or hold it. */
export const importMasterChoiceSchema = z.object({
  kind: z.enum(GUARDED_KINDS),
  value: z.string().trim().min(1).max(400),
  action: z.enum(['map', 'add', 'hold']),
  /** map: the listed value's name. */
  target: z.string().trim().max(160).optional(),
});
export type ImportMasterChoice = z.infer<typeof importMasterChoiceSchema>;

/** One unlisted value of an import, for the wizard's "Check against Master Data" step. */
export interface ImportMasterCheck {
  kind: GuardedKind;
  value: string;
  rows: number;
  resolution: MasterResolution;
  /** The choice that will apply: the one sent, else hold (the record waits, the value goes to approvals). */
  choice: ImportMasterChoice['action'];
  target: string | null;
}

/** Merge one listed value into another: records, children and other names move to the one kept. */
export const masterMergeSchema = z.object({ targetId: z.string().uuid() });

export interface MasterDuplicatePair {
  a: { id: string; name: string; usage: number };
  b: { id: string; name: string; usage: number };
  score: number;
  how: MatchHow;
}
