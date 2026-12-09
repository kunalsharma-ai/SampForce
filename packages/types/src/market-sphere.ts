import { z } from 'zod';

/*
 * MarketSphere (ADR 0134): the CRM's own companies and contacts seen through Master Data, three levels deep:
 * Industry → Department → Job title → the people. Nothing is copied: every count, list, export and campaign audience
 * is read from the contact and company records the caller may see, classified by the Master Data lists.
 *
 * - A contact's industries are its company's (a company may be in several, so a contact can belong to several
 *   industries; totals count each contact once and say so).
 * - Its department is the listed department its record names (by folded name), else the one its job title points to.
 * - Its job title (level 3) is the standard designation its title sorts into, else the title as typed.
 */

export const MS_UNCLASSIFIED = 'Unclassified';

export const MS_GROUP_BYS = ['industry', 'department', 'title', 'company'] as const;
export type MsGroupBy = (typeof MS_GROUP_BYS)[number];

/** Why a contact cannot be put in a campaign; null = eligible. */
export const MS_SKIP_REASONS = ['missing', 'invalid', 'suppressed', 'opted_out', 'duplicate'] as const;
export type MsSkipReason = (typeof MS_SKIP_REASONS)[number];

export const MS_EMAIL_FILTERS = ['any', 'with', 'missing'] as const;
export const MS_ELIGIBILITY_FILTERS = ['any', 'eligible', 'not_eligible', ...MS_SKIP_REASONS] as const;
export const MS_SORTS = ['name', 'company', 'industry', 'department', 'title', 'updated', 'created'] as const;

const list = (max = 200) =>
  z.preprocess((v) => (v === undefined || v === '' ? undefined : Array.isArray(v) ? v : String(v).split('|')), z.array(z.string().trim().min(1).max(200)).max(max).optional());
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional();

/**
 * One filter for every MarketSphere view. Within a level the values are alternatives (OR); across levels all must
 * hold (AND). Lists travel in query strings joined by "|".
 */
export const msFilterSchema = z.object({
  industries: list(),
  departments: list(),
  titles: list(),
  companyIds: list(500),
  countries: list(),
  states: list(),
  cities: list(),
  ownerIds: list(),
  statusIds: list(),
  email: z.enum(MS_EMAIL_FILTERS).optional(),
  eligibility: z.enum(MS_ELIGIBILITY_FILTERS).optional(),
  q: z.string().trim().max(160).optional(),
  /** Created on or after / before (inclusive) these days, for reports. */
  from: day,
  to: day,
  segmentId: z.string().uuid().optional(),
  contactIds: list(5000),
});
export type MsFilter = z.infer<typeof msFilterSchema>;

export const msContactsQuerySchema = msFilterSchema.extend({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(10).max(200).default(50),
  sort: z.enum(MS_SORTS).default('name'),
  dir: z.enum(['asc', 'desc']).default('asc'),
});
export type MsContactsQuery = z.infer<typeof msContactsQuerySchema>;

export const msGroupsQuerySchema = msFilterSchema.extend({ by: z.enum(MS_GROUP_BYS) });
export type MsGroupsQuery = z.infer<typeof msGroupsQuerySchema>;

/** Columns a person may pick for an export, in this order. */
export const MS_EXPORT_COLUMNS = [
  'name',
  'company',
  'industry',
  'department',
  'title',
  'jobTitle',
  'email',
  'phone',
  'country',
  'state',
  'city',
  'website',
  'owner',
  'status',
  'emailStatus',
  'eligibility',
  'remarks',
  'updatedAt',
] as const;
export type MsExportColumn = (typeof MS_EXPORT_COLUMNS)[number];
export const MS_EXPORT_DEFAULT: MsExportColumn[] = ['name', 'company', 'industry', 'department', 'title', 'email', 'phone', 'country', 'city', 'owner'];

export const msExportQuerySchema = msFilterSchema.extend({
  format: z.enum(['xlsx', 'csv', 'pdf']),
  columns: z.preprocess((v) => (v === undefined || v === '' ? undefined : Array.isArray(v) ? v : String(v).split('|')), z.array(z.enum(MS_EXPORT_COLUMNS)).min(1).max(MS_EXPORT_COLUMNS.length).optional()),
  /** Only campaign-eligible people. */
  eligibleOnly: z.preprocess((v) => v === 'true' || v === true, z.boolean()).optional(),
});
export type MsExportQuery = z.infer<typeof msExportQuerySchema>;

export interface MsEligibility {
  /** People matching, each counted once. */
  total: number;
  withEmail: number;
  eligible: number;
  missing: number;
  invalid: number;
  suppressed: number;
  optedOut: number;
  duplicates: number;
}

export interface MsGroupRow {
  name: string;
  /** False when the value is on records but not in a Master Data list (or is "Unclassified"). */
  listed: boolean;
  /** Company groups only. */
  companyId?: string;
  contacts: number;
  companies: number;
  departments: number;
  titles: number;
  withEmail: number;
  eligible: number;
}

export interface MsGroupsResponse {
  by: MsGroupBy;
  rows: MsGroupRow[];
  summary: MsEligibility & { companies: number };
}

export interface MsContactRow {
  id: string;
  /** Short reference shown in the directory (the first 8 characters of the id). */
  ref: string;
  name: string;
  jobTitle: string | null;
  title: string;
  department: string;
  industries: string[];
  company: { id: string; name: string; website: string | null } | null;
  email: string | null;
  phone: string | null;
  emails: string[];
  phones: string[];
  country: string | null;
  state: string | null;
  city: string | null;
  owner: { id: string; name: string } | null;
  status: { id: string; name: string; color: string } | null;
  emailStatus: string | null;
  skip: MsSkipReason | null;
  remarks: string | null;
  updatedAt: string;
  createdAt: string;
}

export interface MsContactsResponse {
  rows: MsContactRow[];
  total: number;
  page: number;
  pageSize: number;
  summary: MsEligibility;
}

export interface MsOverview {
  cards: {
    industries: number;
    companies: number;
    departments: number;
    titles: number;
    contacts: number;
    validEmails: number;
    missingEmails: number;
    withEmail: number;
    segments: number;
    eligible: number;
  };
  industries: MsGroupRow[];
  departments: MsGroupRow[];
  titles: MsGroupRow[];
  companies: MsGroupRow[];
  /** New contacts per month, oldest first (the last 12 months). */
  growth: { month: string; contacts: number }[];
  recent: MsContactRow[];
  /** Contacts with no industry, department or job title, to correct. */
  unclassified: { industry: number; department: number; title: number };
}

/** The contacts and counts a campaign would get, checked before the hand-off (ADR 0134). */
export interface MsAudience extends MsEligibility {
  eligibleIds: string[];
  /** Capped: campaigns take at most this many people. */
  capped: boolean;
}
export const MS_AUDIENCE_MAX = 5000;

export const MS_SEGMENT_KINDS = ['LIVE', 'SNAPSHOT'] as const;
export type MsSegmentKind = (typeof MS_SEGMENT_KINDS)[number];

/** What a segment keeps: the filter, never the paging. */
export const msSegmentFilterSchema = msFilterSchema.omit({ segmentId: true });

export const msSegmentInputSchema = z.object({
  name: z.string().trim().min(1, 'Enter a name').max(120),
  description: z.string().trim().max(1000).nullable().optional(),
  kind: z.enum(MS_SEGMENT_KINDS).default('LIVE'),
  filters: msSegmentFilterSchema,
});
export type MsSegmentInput = z.infer<typeof msSegmentInputSchema>;
export const msSegmentUpdateSchema = msSegmentInputSchema.partial().extend({
  archived: z.boolean().optional(),
  /** Snapshot segments: take the people matching the filter again now. */
  refresh: z.boolean().optional(),
});
export type MsSegmentUpdate = z.infer<typeof msSegmentUpdateSchema>;

export interface MsSegmentRow {
  id: string;
  name: string;
  description: string | null;
  kind: MsSegmentKind;
  filters: MsFilter;
  contacts: number;
  eligible: number;
  createdBy: { id: string; name: string } | null;
  createdAt: string;
  updatedAt: string;
  refreshedAt: string;
  archived: boolean;
}

/** Where the campaign screen reads a hand-off from MarketSphere (sessionStorage), and the query that tells it to. */
export const MS_CAMPAIGN_HANDOFF_KEY = 'sampforce.campaignAudience';
export interface MsCampaignHandoff {
  contactIds: string[];
  label: string;
  source: 'marketsphere';
  segmentId?: string;
}
