import { z } from 'zod';
import { type EmailStatus, EMAIL_STATUSES } from './crm';
import { EMAIL_PATTERNS, type EmailPattern } from './finder';

/*
 * Email Verifier and email pattern builder (ADR 0110). Both are rule-based and free: no AI and no paid provider.
 *
 * The verifier checks an address the way mail servers see it: its spelling, whether its domain exists and receives
 * email (DNS MX), whether it is a throwaway or shared mailbox, and finally asks the domain's own mail server whether
 * the mailbox exists (SMTP RCPT, without sending anything), with a second made-up address to spot servers that accept
 * everything. Servers that accept everything or refuse to answer give Unknown, never Valid.
 *
 * One status is kept per address in a workspace, so every place that shows the address shows the same icon.
 */

/** Why an address got its status. Shown to people through EMAIL_CHECK_REASON_LABELS. */
export const EMAIL_CHECK_REASONS = [
  'mailbox_ok',
  'accept_all',
  'syntax',
  'no_domain',
  'no_mail_server',
  'mailbox_missing',
  'mailbox_full',
  'mailbox_disabled',
  'disposable',
  'smtp_unreachable',
  'smtp_blocked',
  'smtp_temporary',
  'smtp_refused',
  'smtp_off',
  'bounced',
] as const;
export type EmailCheckReason = (typeof EMAIL_CHECK_REASONS)[number];

export const EMAIL_CHECK_REASON_LABELS: Record<EmailCheckReason, string> = {
  mailbox_ok: 'The mail server confirmed this mailbox exists.',
  accept_all: 'The mail server accepts every address at this domain, so this mailbox cannot be confirmed.',
  syntax: 'This is not a valid email address.',
  no_domain: 'This domain does not exist.',
  no_mail_server: 'This domain has no mail server, so it cannot receive email.',
  mailbox_missing: 'The mail server says this mailbox does not exist.',
  mailbox_full: 'The mailbox exists but is full, so email may bounce.',
  mailbox_disabled: 'The mail server says this mailbox is disabled.',
  disposable: 'This is a throwaway (disposable) email service.',
  smtp_unreachable: 'The domain receives email, but its mail server could not be reached from your SampForce server (port 25 is often blocked by hosting providers).',
  smtp_blocked: 'The domain is real and receives email, but this mailbox could not be checked: your SampForce server cannot reach mail servers (outgoing port 25 is blocked by the hosting provider).',
  smtp_temporary: 'The mail server asked to try again later (greylisting). SampForce checks again by itself in a few minutes.',
  smtp_refused: 'The mail server would not say whether this mailbox exists (it may block checks from your server).',
  smtp_off: 'The domain receives email. Mailbox checks are switched off on this server.',
  bounced: 'An email to this address bounced.',
};

/** Statuses the verifier gives. `bounced` comes from sequences; `needs_verification` from other flows. */
export const VERIFIER_STATUSES = ['valid', 'invalid', 'catch_all', 'unknown', 'risky', 'bounced'] as const satisfies readonly EmailStatus[];

/** Filter values of the verifier list: a status, or `unchecked`. */
export const EMAIL_VERIFIER_FILTERS = [...VERIFIER_STATUSES, 'needs_verification', 'unchecked', 'domain_ok'] as const;

/**
 * Unknown only because this server could not ask the mail server (port 25 blocked, server unreachable, checks off):
 * the domain is real and receives email. Shown as "Domain OK" (ADR 0125).
 */
export const DOMAIN_ONLY_REASONS: readonly EmailCheckReason[] = ['smtp_blocked', 'smtp_unreachable', 'smtp_off'];
export const isDomainOnly = (s: { status: string | null; reason: string | null }): boolean => s.status === 'unknown' && !!s.reason && (DOMAIN_ONLY_REASONS as readonly string[]).includes(s.reason);
export type EmailVerifierFilter = (typeof EMAIL_VERIFIER_FILTERS)[number];

/** Where an address is kept in the CRM. */
export const EMAIL_HOLDER_TYPES = ['contact', 'company', 'lead'] as const;
export type EmailHolderType = (typeof EMAIL_HOLDER_TYPES)[number];

export interface EmailHolder {
  type: EmailHolderType;
  id: string;
  name: string;
  /** The employee's company, for contacts. */
  companyId: string | null;
  companyName: string | null;
  /** Designation (employees and inbound contacts) and phone, for the Excel download (ADR 0125). */
  jobTitle?: string | null;
  phone?: string | null;
}

/** The last known state of one address, as every page shows it. `status` null = not checked yet. */
export interface EmailStatusInfo {
  status: EmailStatus | null;
  reason: EmailCheckReason | null;
  checkedAt: string | null;
  /** Waiting in the verifier's queue. */
  queued: boolean;
  /** Built by the email pattern builder, not found or typed by a person. */
  guessed: boolean;
  guessPattern: EmailPattern | null;
  /** The known address the pattern was learned from. */
  guessFrom: string | null;
  role: boolean;
  disposable: boolean;
  /** A free mailbox provider (gmail.com, outlook.com...). */
  free: boolean;
}

export interface EmailVerifierRow extends EmailStatusInfo {
  email: string;
  domain: string;
  holders: EmailHolder[];
  mx: string | null;
  smtpCode: number | null;
  smtpMessage: string | null;
}

export interface EmailVerifierCounts {
  all: number;
  valid: number;
  invalid: number;
  catch_all: number;
  unknown: number;
  risky: number;
  bounced: number;
  needs_verification: number;
  /** Unknown only because this server could not ask the mail server; not counted in `unknown`. */
  domain_ok: number;
  unchecked: number;
  queued: number;
  guessed: number;
}

export interface EmailVerifierPage {
  rows: EmailVerifierRow[];
  total: number;
  page: number;
  pageSize: number;
  counts: EmailVerifierCounts;
  /** Whether this server asks mail servers about mailboxes (EMAIL_VERIFIER_SMTP), and whether it reached any lately. */
  smtp: { enabled: boolean; unreachable: number };
}

export const emailVerifierQuerySchema = z.object({
  status: z.enum(EMAIL_VERIFIER_FILTERS).optional(),
  source: z.enum(EMAIL_HOLDER_TYPES).optional(),
  search: z.string().trim().max(200).optional(),
  guessed: z.enum(['true', 'false']).optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(10).max(200).default(50),
});
export type EmailVerifierQuery = z.infer<typeof emailVerifierQuerySchema>;

/** The Excel download of the verifier list: the same filters, every page (ADR 0125). */
export const emailVerifierExportSchema = emailVerifierQuerySchema.omit({ page: true, pageSize: true });
export type EmailVerifierExportQuery = z.infer<typeof emailVerifierExportSchema>;

/** How each status is named in the Excel download and on the page. */
export const EMAIL_STATE_NAMES: Record<EmailVerifierFilter | 'queued', string> = {
  valid: 'Valid', invalid: 'Invalid', catch_all: 'Accepts all', unknown: 'Unknown', risky: 'Risky', bounced: 'Bounced',
  needs_verification: 'Check before emailing', unchecked: 'Not checked', domain_ok: 'Domain OK', queued: 'Checking',
};

const address = z.string().trim().toLowerCase().max(254);

/** Queue checks: listed addresses, or every address in the CRM the person can see (`all`, `unchecked` or `retry`). */
export const emailVerifySchema = z
  .object({
    emails: z.array(address).min(1).max(5000).optional(),
    scope: z.enum(['all', 'unchecked', 'retry']).optional(),
  })
  .refine((v) => !!v.emails !== !!v.scope, { message: 'Choose the addresses to check, or check all', path: ['emails'] });
export type EmailVerifyInput = z.infer<typeof emailVerifySchema>;

export interface EmailVerifyQueued {
  queued: number;
}

export const emailCheckSchema = z.object({ email: address.min(3, 'Enter an email address') });
export type EmailCheckInput = z.infer<typeof emailCheckSchema>;

/** Corrects an address everywhere the person can change it (contacts, companies, branches, leads), then checks it. */
export const emailChangeSchema = z
  .object({ from: address.min(3), to: address.min(3, 'Enter an email address').email('Enter a valid email address') })
  .refine((v) => v.from !== v.to, { message: 'The new address is the same as the old one', path: ['to'] });
export type EmailChangeInput = z.infer<typeof emailChangeSchema>;

export interface EmailChangeResult {
  /** The new address with its fresh check. */
  row: EmailVerifierRow;
  /** Records whose address was changed. */
  changed: EmailHolder[];
  /** Records left alone, with why (no permission, details hidden, the new address belongs to someone else). */
  skipped: { holder: EmailHolder; message: string }[];
}

/** Whether this SampForce server can ask mail servers about mailboxes (outgoing port 25), ADR 0125. */
export interface EmailServerCheck {
  state: 'open' | 'blocked' | 'refused' | 'off';
  /** The mail server the test reached (or tried). */
  host: string | null;
  /** A refusing mail server's own words. */
  reply: string | null;
  failure: string | null;
  ms: number;
  checkedAt: string;
  /** The name and sender this server gives mail servers (EMAIL_VERIFIER_HELO, EMAIL_VERIFIER_MAIL_FROM). */
  helo: string;
  mailFrom: string;
  /** The EHLO name looks like a placeholder (localhost, an IP); many mail servers refuse such names. */
  heloLooksWrong: boolean;
}

export const emailLookupSchema = z.object({ emails: z.array(address).min(1).max(500) });
export type EmailLookupInput = z.infer<typeof emailLookupSchema>;
export type EmailLookupResult = Record<string, EmailStatusInfo>;

/* ---------- Email pattern builder ---------- */

/** How each pattern reads to people, with Jane Doe as the example. */
export const EMAIL_PATTERN_LABELS: Record<EmailPattern, string> = {
  '{first}.{last}': 'first.last',
  '{first}': 'first',
  '{f}{last}': 'flast (first initial + last)',
  '{first}{last}': 'firstlast',
  '{first}_{last}': 'first_last',
  '{f}.{last}': 'f.last',
  '{last}.{first}': 'last.first',
  '{first}{l}': 'firstl (first + last initial)',
  '{last}': 'last',
  '{first}-{last}': 'first-last',
  '{last}{first}': 'lastfirst',
  '{last}{f}': 'lastf (last + first initial)',
  '{last}_{first}': 'last_first',
  '{first}.{l}': 'first.l',
  '{f}_{last}': 'f_last',
  '{last}.{f}': 'last.f',
};

const plain = (s: string | null | undefined) =>
  (s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z]/g, '');

/**
 * The part before @ for a person: ("{f}{last}", "Jane", "Doe") → "jdoe". Patterns that only use the first name work
 * without a last name; null when a needed part is missing.
 */
export function buildLocalPart(pattern: EmailPattern, first: string | null | undefined, last: string | null | undefined): string | null {
  const f = plain(first);
  const l = plain(last);
  const needsLast = pattern.includes('{last}') || pattern.includes('{l}');
  const needsFirst = pattern.includes('{first}') || pattern.includes('{f}');
  if ((needsFirst && !f) || (needsLast && !l)) return null;
  return pattern.replace('{first}', f).replace('{last}', l).replace('{f}', f.slice(0, 1)).replace('{l}', l.slice(0, 1));
}

/** Every pattern a known address could follow (several when a name is short, for example "Al Li"). */
export function patternsOf(local: string, first: string | null | undefined, last: string | null | undefined): EmailPattern[] {
  const lower = local.toLowerCase();
  return EMAIL_PATTERNS.filter((p) => buildLocalPart(p, first, last) === lower);
}

/** One employee of the company, with the address the pattern gives them. */
export interface EmailPatternEmployee {
  contactId: string;
  name: string;
  jobTitle: string | null;
  /** The employee's current address, if they have one. */
  email: string | null;
  /** The address the pattern gives; null when the name lacks a part the pattern needs. */
  proposed: string | null;
  /**
   * ok: can be saved. has_email: already has an address. missing_name: the pattern needs a last name.
   * taken: another record already uses the proposed address. hidden: the role cannot change this employee.
   */
  state: 'ok' | 'has_email' | 'missing_name' | 'taken' | 'hidden';
}

/** A known address that shows the company's pattern. */
export interface EmailPatternExample {
  email: string;
  name: string;
  patterns: EmailPattern[];
}

export interface EmailPatternPlan {
  companyId: string;
  /** The domain to use: from the known addresses, else the company's website. */
  domain: string | null;
  domainSource: 'emails' | 'website' | 'given' | null;
  /** The pattern most known addresses follow (or the one asked for). */
  pattern: EmailPattern | null;
  patternSource: 'detected' | 'chosen' | null;
  /** How many known addresses follow each pattern, most first. */
  candidates: { pattern: EmailPattern; count: number }[];
  examples: EmailPatternExample[];
  /** Addresses at the domain that did not match any pattern (shared mailboxes, nicknames). */
  unmatched: string[];
  employees: EmailPatternEmployee[];
}

const domainRule = z
  .string()
  .trim()
  .toLowerCase()
  .transform((v) => v.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '').replace(/^.*@/, ''))
  .pipe(z.string().regex(/^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/, 'Enter a domain like company.com'));

/** Preview: optional overrides, or one known address with its owner's name to learn the pattern from. */
export const emailPatternPreviewSchema = z.object({
  pattern: z.enum(EMAIL_PATTERNS).optional(),
  domain: domainRule.optional(),
  example: z
    .object({
      email: address.email('Enter a valid email address'),
      firstName: z.string().trim().min(1, 'Enter the first name').max(80),
      lastName: z.string().trim().max(80).optional(),
    })
    .optional(),
});
export type EmailPatternPreviewInput = z.infer<typeof emailPatternPreviewSchema>;

export const emailPatternApplySchema = z.object({
  pattern: z.enum(EMAIL_PATTERNS),
  domain: domainRule,
  contactIds: z.array(z.string().uuid()).min(1, 'Choose at least one employee').max(1000),
  /** The known address the pattern came from, kept with each new address. */
  basedOn: address.email().optional(),
  /** Queue the new addresses in the Email Verifier straight away. */
  verify: z.boolean().default(true),
});
export type EmailPatternApplyInput = z.infer<typeof emailPatternApplySchema>;

export interface EmailPatternApplyResult {
  saved: { contactId: string; email: string }[];
  skipped: { contactId: string; reason: EmailPatternEmployee['state'] | 'not_found' }[];
  queued: number;
}

export const isVerifierStatus = (s: string | null | undefined): s is EmailStatus => !!s && (EMAIL_STATUSES as readonly string[]).includes(s);
