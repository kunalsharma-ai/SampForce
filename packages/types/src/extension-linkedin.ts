import { z } from 'zod';
import type { DuplicateMatch } from './company-crm';
import { EMAIL_PATTERNS, type EmailPattern } from './finder';
import type { EmailStatusInfo } from './email-verifier';
import type { LinkedinTargetMatch, LinkedinTargets } from './linkedin-targets';

/*
 * Adding people from LinkedIn with the browser extension (ADR 0120). The extension reads only the LinkedIn page the
 * person has open (a company's People tab, people search results or one profile): name, designation and profile
 * link of each person shown. The person ticks the ones they want; nothing is saved for anyone else. The email is
 * built from the company's email pattern (ADR 0110) and checked by the Email Verifier. No AI and no paid service.
 */

/** At most this many people are sent from one page, and saved in one go. */
export const LINKEDIN_MAX_PEOPLE = 50;
export const LINKEDIN_MAX_ADD = 25;

/** "https://www.linkedin.com/in/jane-doe-12ab/?miniProfile=..." gives "https://www.linkedin.com/in/jane-doe-12ab". */
export function linkedinProfileUrl(url: string | null | undefined): string | null {
  const m = url ? /^(?:https?:\/\/)?(?:[a-z]{2,3}\.|www\.)?linkedin\.com\/in\/([^/?#\s]+)/i.exec(url.trim()) : null;
  if (!m) return null;
  let slug: string;
  try {
    slug = decodeURIComponent(m[1]!);
  } catch {
    slug = m[1]!;
  }
  return slug ? `https://www.linkedin.com/in/${encodeURIComponent(slug.toLowerCase())}` : null;
}

/** "https://in.linkedin.com/company/acme-ltd/people/" gives "https://www.linkedin.com/company/acme-ltd". */
export function linkedinCompanyUrl(url: string | null | undefined): string | null {
  const m = url ? /^(?:https?:\/\/)?(?:[a-z]{2,3}\.|www\.)?linkedin\.com\/(company|school|showcase)\/([^/?#\s]+)/i.exec(url.trim()) : null;
  return m ? `https://www.linkedin.com/${m[1]!.toLowerCase()}/${m[2]!.toLowerCase()}` : null;
}

const HONORIFICS = /^(mr|mrs|ms|miss|mx|dr|prof|sir|er|ca|cs|adv|shri|smt)\.?$/i;
/** Letters after a name: "Jane Doe, MBA", "Jane Doe PhD", "Jane Doe CFA®". */
const POST_NOMINALS = /^(mba|phd|ph\.d\.?|cpa|cfa|pmp|csm|md|msc|bsc|ba|ma|cfp|frm|acca|aca|fca|llb|llm|jr\.?|sr\.?|ii|iii|iv)$/i;

/**
 * A LinkedIn display name cut down to the person's name: emoji, pronouns "(She/Her)", nicknames in brackets, letters
 * after a comma ("Jane Doe, MBA") and titles ("Dr.") are dropped. "" when nothing usable is left.
 */
export function cleanLinkedinName(raw: string | null | undefined): string {
  let s = String(raw ?? '')
    .normalize('NFC')
    .replace(/\p{Extended_Pictographic}|\u{FE0F}|\u{200D}|[®™©✓✔]/gu, ' ')
    .replace(/\([^)]*\)|\[[^\]]*\]|\{[^}]*\}/g, ' ')
    .replace(/\s*[|•·].*$/, '');
  s = s.split(',')[0] ?? '';
  const words = s
    .replace(/[“”"]/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w && /\p{L}/u.test(w));
  while (words.length > 1 && HONORIFICS.test(words[0]!)) words.shift();
  while (words.length > 1 && POST_NOMINALS.test(words[words.length - 1]!.replace(/[.,]+$/, ''))) words.pop();
  return words.join(' ').slice(0, 200);
}

/** First name and the rest as the last name: "Mary Ann Smith" → Mary / Ann Smith. One word has no last name. */
export function splitPersonName(name: string): { firstName: string; lastName: string | null } {
  const words = cleanLinkedinName(name).split(' ').filter(Boolean);
  if (!words.length) return { firstName: name.trim().slice(0, 120), lastName: null };
  return { firstName: words[0]!.slice(0, 120), lastName: words.length > 1 ? words.slice(1).join(' ').slice(0, 120) : null };
}

/**
 * A LinkedIn headline turned into a designation and, when it says so, the company: "Head of Sales at Acme | ex-Foo"
 * → "Head of Sales", "Acme". Headlines without " at " stay as they are (cut at the first "|").
 */
export function splitHeadline(raw: string | null | undefined): { designation: string; company: string | null } {
  const first = String(raw ?? '').replace(/\s+/g, ' ').trim().split(/\s[|•·]\s|\s\|\s?|\s?\|\s/)[0]!.trim();
  const m = /^(.*?)\s+(?:at|@)\s+(.+)$/i.exec(first);
  if (m && m[1]!.trim()) return { designation: m[1]!.trim().slice(0, 160), company: m[2]!.replace(/[.,;]+$/, '').trim().slice(0, 200) || null };
  return { designation: first.slice(0, 160), company: null };
}

const profileUrl = z
  .string()
  .trim()
  .max(500)
  .transform((v, ctx) => {
    const url = linkedinProfileUrl(v);
    if (!url) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Use the person’s LinkedIn profile link (linkedin.com/in/...)' });
    return url ?? v;
  });

const personSchema = z.object({
  fullName: z.string().trim().min(1, 'Enter the person’s name').max(200),
  jobTitle: z.string().trim().max(160).optional(),
  linkedinUrl: profileUrl,
});

/** On the page, the whole headline too: target roles (ADR 0121) are looked for in it as well as in the designation. */
const pagePersonSchema = personSchema.extend({ headline: z.string().trim().max(300).optional() });

const pageCompanySchema = z
  .object({
    name: z.string().trim().max(200).optional(),
    /** The company's LinkedIn page, when the person is on it. */
    linkedinUrl: z.string().trim().max(500).optional(),
    /** The company website, when LinkedIn shows it. */
    website: z.string().trim().max(500).optional(),
  })
  .default({});

export const extensionLinkedinPrepareSchema = z.object({
  /** The SampForce company the people go to; without it, SampForce suggests one from the page. */
  companyId: z.string().uuid().optional(),
  company: pageCompanySchema,
  people: z.array(pagePersonSchema).max(LINKEDIN_MAX_PEOPLE).default([]),
  /** Chosen in the panel when the company's pattern is not known yet (or to override it). */
  pattern: z.enum(EMAIL_PATTERNS).optional(),
  domain: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9.-]+\.[a-z]{2,}$/, 'Enter a domain such as acme.com')
    .max(253)
    .optional(),
});
export type ExtensionLinkedinPrepareInput = z.infer<typeof extensionLinkedinPrepareSchema>;

export interface ExtensionCompanyChoice {
  id: string;
  name: string;
  leadNumber: string | null;
  domain: string | null;
  /** Why it was suggested: its LinkedIn page, name or website matches the page. Empty for a search result. */
  reasons: Array<'linkedin' | 'name' | 'domain'>;
}

/**
 * ok: the address can be saved. taken: another employee or inbound lead already has it, so it is left out.
 * missing_name: the pattern needs a last name the person does not show. no_pattern: the company's pattern or domain
 * is not known yet.
 */
export type LinkedinEmailState = 'ok' | 'taken' | 'missing_name' | 'no_pattern';

export interface ExtensionLinkedinPerson {
  linkedinUrl: string;
  fullName: string;
  firstName: string;
  lastName: string | null;
  jobTitle: string | null;
  /** The employee already saved with this LinkedIn profile, at any company of the organisation (ADR 0118). */
  existing: Pick<DuplicateMatch, 'id' | 'name' | 'company' | 'visible'> | null;
  email: string | null;
  emailState: LinkedinEmailState;
  /** The verifier's last word on the address, when it has one. */
  emailStatus: EmailStatusInfo | null;
  /** Whether the person is one of the kinds of people the person wants (their target roles, ADR 0121). */
  target: LinkedinTargetMatch;
}

export interface ExtensionLinkedinPrepareResult {
  /** Companies that match the page (LinkedIn page, name or website). */
  suggestions: ExtensionCompanyChoice[];
  /** The company the people would go to: the one asked for, else the best suggestion. */
  company: ExtensionCompanyChoice | null;
  email: {
    domain: string | null;
    domainSource: 'given' | 'emails' | 'website' | null;
    pattern: EmailPattern | null;
    patternSource: 'chosen' | 'detected' | null;
    /** The employee address the pattern was learned from. */
    basedOn: string | null;
  };
  people: ExtensionLinkedinPerson[];
  canAdd: boolean;
  canCreateCompany: boolean;
  /** The person's saved target roles, and LinkedIn's own searches for them at this company (ADR 0121). */
  targets: LinkedinTargets;
  searches: { peopleTab: Array<{ keyword: string; url: string }>; all: string | null };
}

export const extensionCompanySearchSchema = z.object({ q: z.string().trim().min(1).max(200) });

export const extensionLinkedinCompanySchema = z.object({
  name: z.string().trim().min(1, 'Enter a company name').max(200),
  linkedinUrl: z.string().trim().max(500).optional(),
  website: z.string().trim().max(500).optional(),
});
export type ExtensionLinkedinCompanyInput = z.infer<typeof extensionLinkedinCompanySchema>;

export const extensionLinkedinAddSchema = z.object({
  companyId: z.string().uuid(),
  people: z
    .array(personSchema.extend({ email: z.string().trim().toLowerCase().email('Enter a valid email').max(254).optional() }))
    .min(1, 'Tick at least one person')
    .max(LINKEDIN_MAX_ADD, `Add up to ${LINKEDIN_MAX_ADD} people at a time`),
  /** The pattern the emails were built with, recorded with each address in the Email Verifier. */
  pattern: z.enum(EMAIL_PATTERNS).optional(),
  basedOn: z.string().trim().toLowerCase().email().max(254).optional(),
  sourceUrl: z.string().trim().url().max(2000),
});
export type ExtensionLinkedinAddInput = z.infer<typeof extensionLinkedinAddSchema>;

export interface ExtensionLinkedinAddResult {
  company: { id: string; name: string };
  results: {
    linkedinUrl: string;
    name: string;
    outcome: 'added' | 'duplicate' | 'failed';
    contactId?: string;
    email?: string | null;
    /** Why it was not saved, in the reader's language. */
    message?: string;
    duplicate?: Pick<DuplicateMatch, 'id' | 'name' | 'company' | 'visible'>;
  }[];
  /** Addresses sent to the Email Verifier. */
  queued: number;
  /** Addresses already checked in the panel, whose result was kept. */
  checked: number;
}

export const extensionEmailListSchema = z.object({
  emails: z.array(z.string().trim().toLowerCase().email().max(254)).min(1).max(LINKEDIN_MAX_ADD),
});
