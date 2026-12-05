import { z } from 'zod';

/*
 * Target roles for adding people from LinkedIn (ADR 0121). The person keeps one saved list of the kinds of people
 * they want ("Director", "Healthcare", "Business Development"...) and a list of kinds they never want ("Accounts",
 * "Finance"...). Only people whose designation or LinkedIn headline contains one of the wanted words, and none of the
 * unwanted ones, are picked from a LinkedIn page. Plain word matching: no AI, nothing paid, the same answer every time.
 */

/** Ready-made choices offered in the dropdown. Anything else can be typed in. */
export const LINKEDIN_ROLE_OPTIONS = [
  'Director',
  'Founder',
  'CEO',
  'Owner',
  'Partner',
  'Vice President',
  'Head of',
  'Business Development',
  'Sales',
  'Project Management',
  'Research',
  'Market Research',
  'Insights',
  'Healthcare',
  'Pharma',
  'Consumer',
  'Strategy',
  'Procurement',
  'Operations',
  'Marketing',
  'Analytics',
  'Product',
  'Account Management',
  'Client Services',
] as const;

/** Ready-made kinds of people to leave out. */
export const LINKEDIN_EXCLUDE_OPTIONS = [
  'Accounts',
  'Finance',
  'IT',
  'Software Engineer',
  'Software Developer',
  'Graphic Design',
  'HR',
  'Recruiter',
  'Talent Acquisition',
  'Payroll',
  'Admin',
  'Intern',
  'Student',
] as const;

export const LINKEDIN_TARGET_MAX = 30;
export const LINKEDIN_TARGET_LENGTH = 60;

const keyword = z
  .string()
  .trim()
  .min(1)
  .max(LINKEDIN_TARGET_LENGTH, `Keep each keyword under ${LINKEDIN_TARGET_LENGTH} characters`)
  .transform((v) => v.replace(/\s+/g, ' '));

/** One list without repeats ("sales" and "Sales" are the same keyword; the first spelling stays). */
const keywordList = z
  .array(keyword)
  .max(LINKEDIN_TARGET_MAX, `Use up to ${LINKEDIN_TARGET_MAX} keywords`)
  .transform((list) => {
    const seen = new Set<string>();
    return list.filter((k) => {
      const key = k.toLowerCase();
      if (seen.has(key) || !targetPhrase(k).length) return false;
      seen.add(key);
      return true;
    });
  });

export const linkedinTargetsSchema = z.object({
  /** People must match at least one. Empty: everyone on the page is listed, as before. */
  keywords: keywordList.default([]),
  /** People matching any of these are skipped, even when they match a wanted keyword ("Director of Finance"). */
  excludes: keywordList.default([]),
  /** The person's own options, kept in the dropdown even when not chosen right now. */
  options: z.array(keyword).max(60, 'Keep up to 60 of your own options').default([]),
  /** Add matching people as soon as a LinkedIn page is read, when SampForce knows the company. */
  autoAdd: z.boolean().default(false),
});
export type LinkedinTargetsInput = z.infer<typeof linkedinTargetsSchema>;

export interface LinkedinTargets {
  keywords: string[];
  excludes: string[];
  options: string[];
  autoAdd: boolean;
  /** null until the person saves their first list. */
  updatedAt: string | null;
}

export const EMPTY_LINKEDIN_TARGETS: LinkedinTargets = { keywords: [], excludes: [], options: [], autoAdd: false, updatedAt: null };

/** Words that only join others: "Sales and Development", "Head of Research". */
const STOP = new Set(['and', 'of', 'the', 'for', 'in', 'at', 'a', 'an', 'to', 'with', 'on', 'or']);

/**
 * Other ways people write the same role. Each keyword (by its lower-case form) also matches these; shown to the
 * person as "also matches" so they can see why someone was picked.
 */
export const LINKEDIN_KEYWORD_VARIANTS: Readonly<Record<string, readonly string[]>> = {
  'business development': ['BD', 'BDM', 'BDE', 'bizdev', 'biz dev'],
  founder: ['cofounder'],
  ceo: ['chief executive'],
  'vice president': ['VP', 'SVP', 'EVP', 'AVP'],
  healthcare: ['health care'],
  pharma: ['pharmaceutical', 'pharmaceuticals'],
  'project management': ['PMO', 'project manager', 'project lead'],
  'market research': ['marketing research'],
  'account management': ['account manager', 'key account'],
  'client services': ['client service', 'customer success'],
  accounts: ['accountant', 'accounting', 'accounts payable', 'accounts receivable'],
  finance: ['financial', 'CFO'],
  hr: ['human resources', 'people operations'],
  it: ['information technology'],
  'graphic design': ['graphic designer', 'graphics'],
  recruiter: ['recruitment', 'recruiting'],
  admin: ['administrator', 'administration', 'administrative'],
  intern: ['internship', 'trainee'],
  director: ['MD'],
};

/** The variants a keyword also matches. */
export function keywordVariants(keyword: string): readonly string[] {
  return LINKEDIN_KEYWORD_VARIANTS[keyword.trim().replace(/\s+/g, ' ').toLowerCase()] ?? [];
}

/** "Managers" → "manag", "Researcher" → "research", "Founding" → "found": one form for each word family. */
function stem(word: string): string {
  let w = word;
  // A few rounds, so "engineering" and "engineer" (or "management" and "manager") end the same.
  for (let round = 0; round < 3; round++) {
    const before = w;
    for (const suffix of ['ments', 'ment', 'ings', 'ing', 'ers', 'er', 'ists', 'ist', 'es', 's']) {
      if (w.length - suffix.length >= 4 && w.endsWith(suffix)) {
        w = w.slice(0, -suffix.length);
        break;
      }
    }
    if (w.length > 4 && w.endsWith('e')) w = w.slice(0, -1);
    if (w === before) break;
  }
  return w;
}

interface Token {
  /** Lower case, accents removed, stemmed. */
  stem: string;
  /** As written, for short capital-letter words such as IT, HR or VP. */
  raw: string;
}

function tokens(text: string): Token[] {
  return String(text ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ')
    .split(/[^\p{L}\p{N}+#]+/u)
    .filter(Boolean)
    .map((raw) => ({ raw, stem: stem(raw.toLowerCase()) }));
}

interface PhraseWord {
  stem: string;
  /** Abbreviations that are also everyday words (IT, PM) only match in capitals, so "make it happen" is not IT. */
  caps: string | null;
}

/** Short words that mean something else in lower case. */
const EVERYDAY = new Set(['it', 'pm', 'am', 'us', 'as', 'do', 'go', 'me', 'be', 'so', 'no', 'hi', 'id', 'ad']);

/** A keyword as the words that must appear, in order. */
function targetPhrase(keyword: string): PhraseWord[] {
  return tokens(keyword)
    .filter((t) => !STOP.has(t.raw.toLowerCase()))
    .map((t) => ({ stem: t.stem, caps: EVERYDAY.has(t.raw.toLowerCase()) ? t.raw.toUpperCase() : null }));
}

function wordMatches(w: PhraseWord, t: Token): boolean {
  if (w.caps) return t.raw === w.caps;
  return t.stem === w.stem;
}

/** Whether the phrase's words appear in the text in order, with at most one other word between each. */
function phraseIn(phrase: PhraseWord[], text: Token[]): boolean {
  if (!phrase.length) return false;
  for (let i = 0; i < text.length; i++) {
    if (!wordMatches(phrase[0]!, text[i]!)) continue;
    let at = i;
    let ok = true;
    for (let j = 1; j < phrase.length; j++) {
      let found = -1;
      for (let k = at + 1; k <= Math.min(at + 2, text.length - 1); k++) {
        if (wordMatches(phrase[j]!, text[k]!)) {
          found = k;
          break;
        }
      }
      if (found < 0) {
        ok = false;
        break;
      }
      at = found;
    }
    if (ok) return true;
  }
  return false;
}

/** Whether the keyword, or one of its usual variants, is in the text. */
export function keywordIn(keyword: string, text: string | Token[]): boolean {
  const t = typeof text === 'string' ? textTokens(text) : text;
  if (phraseIn(targetPhrase(keyword), t)) return true;
  return keywordVariants(keyword).some((v) => phraseIn(targetPhrase(v), t));
}

export interface LinkedinTargetMatch {
  /** The wanted keywords found in the person's designation or headline. */
  matched: string[];
  /** The unwanted keywords found. Any one of them leaves the person out. */
  excludedBy: string[];
  /** True when the person is wanted: a wanted keyword matched (or none are set) and nothing unwanted did. */
  isTarget: boolean;
}

/** The text's words without the joining ones, so "Sales and Business Development" reads as sales, business, development. */
function textTokens(text: string): Token[] {
  return tokens(text).filter((t) => !STOP.has(t.raw.toLowerCase()) || t.raw === 'IT');
}

/** Checks one person's designation and headline against the saved keywords. */
export function matchTargets(texts: Array<string | null | undefined>, targets: Pick<LinkedinTargets, 'keywords' | 'excludes'>): LinkedinTargetMatch {
  const t = textTokens(texts.filter(Boolean).join(' | '));
  const matched = targets.keywords.filter((k) => keywordIn(k, t));
  const excludedBy = targets.excludes.filter((k) => keywordIn(k, t));
  return { matched, excludedBy, isTarget: (targets.keywords.length === 0 || matched.length > 0) && excludedBy.length === 0 };
}

const quote = (k: string) => (/\s/.test(k) ? `"${k.replace(/"/g, '')}"` : k.replace(/"/g, ''));

/**
 * LinkedIn's own people searches for the roles, for the person to open (SampForce never opens or reads them itself).
 * `peopleTab`: one search of the company's People tab per keyword. `all`: one LinkedIn people search with every
 * keyword joined by OR, the unwanted ones by NOT, and the company name (LinkedIn's documented Boolean search).
 */
export function linkedinRoleSearches(company: { name?: string | null; linkedinUrl?: string | null }, targets: Pick<LinkedinTargets, 'keywords' | 'excludes'>): { peopleTab: Array<{ keyword: string; url: string }>; all: string | null } {
  const page = /^https:\/\/www\.linkedin\.com\/(company|school|showcase)\/[^/?#\s]+$/i.test(company.linkedinUrl ?? '') ? company.linkedinUrl! : null;
  const peopleTab = page ? targets.keywords.map((keyword) => ({ keyword, url: `${page}/people/?keywords=${encodeURIComponent(keyword)}` })) : [];
  let all: string | null = null;
  const name = company.name?.trim();
  if (name && targets.keywords.length) {
    const roles = targets.keywords.map(quote);
    let q = `${quote(name)} AND (${roles.join(' OR ')})`;
    if (targets.excludes.length) q += ` NOT (${targets.excludes.map(quote).join(' OR ')})`;
    all = `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(q.slice(0, 900))}&origin=GLOBAL_SEARCH_HEADER`;
  }
  return { peopleTab, all };
}
