import { z } from 'zod';
import type { FeatureKey } from './features';

/*
 * Usage limits (ADR 0140, part 2). The Console Admin limits how much an organisation, and any one of its workspaces,
 * may use of the counted actions below: per day, week, month or in total, or without limit. Plans set the limits,
 * a client override replaces any of them for one organisation, and a workspace override for one Manager or Executive
 * Workspace. Every counted action is checked by the API before it runs and counted only when it succeeds.
 */

export const USAGE_METERS = [
  'company_autofill',
  'people_finder',
  'discovery_searches',
  'discovery_companies',
  'email_verifications',
  'campaign_launches',
  'automation_runs',
] as const;
export type UsageMeterKey = (typeof USAGE_METERS)[number];
export const usageMeterSchema = z.enum(USAGE_METERS);

export const USAGE_PERIODS = ['day', 'week', 'month', 'total'] as const;
export type UsagePeriod = (typeof USAGE_PERIODS)[number];

export const USAGE_PERIOD_LABEL: Record<UsagePeriod, string> = { day: 'Per day', week: 'Per week', month: 'Per month', total: 'In total' };

export interface UsageMeterDef {
  key: UsageMeterKey;
  label: string;
  description: string;
  /** What one unit is, for "7 of 10 companies left today". */
  unit: string;
  /** The feature the action belongs to: without it there is nothing to count. */
  feature: FeatureKey;
}

export const USAGE_METER_DEFS: UsageMeterDef[] = [
  { key: 'company_autofill', label: 'Company auto-fill', description: 'Find details and Enrich on a company, and the look-up in the new company form. The automatic fill of a new company is not counted.', unit: 'companies', feature: 'company_enrichment' },
  { key: 'people_finder', label: 'Find people', description: 'Find people on a company: the employees the company publishes.', unit: 'companies', feature: 'company_enrichment' },
  { key: 'discovery_searches', label: 'Company Discovery searches', description: 'Searches started with the Search button of Company Discovery.', unit: 'searches', feature: 'company_discovery' },
  { key: 'discovery_companies', label: 'Companies added from Discovery', description: 'Companies taken from Company Discovery into the CRM.', unit: 'companies', feature: 'company_discovery' },
  { key: 'email_verifications', label: 'Email verifications', description: 'Addresses checked with the Email Verifier, one at a time or in bulk.', unit: 'addresses', feature: 'email_verifier' },
  { key: 'campaign_launches', label: 'Email campaign launches', description: 'Email campaigns launched to send in batches.', unit: 'campaigns', feature: 'campaigns' },
  { key: 'automation_runs', label: 'Automation runs', description: 'Workflow runs started by Automation Studio. The plan’s monthly runs still apply too.', unit: 'runs', feature: 'automation' },
];

export const USAGE_METER_BY_KEY: Record<UsageMeterKey, UsageMeterDef> = Object.fromEntries(USAGE_METER_DEFS.map((m) => [m.key, m])) as Record<UsageMeterKey, UsageMeterDef>;

/** A limit for each period; a missing period has no limit. */
export type UsagePeriodLimits = Partial<Record<UsagePeriod, number>>;
/** The limits a plan sets: a missing meter has no limit. */
export type UsageLimits = Partial<Record<UsageMeterKey, UsagePeriodLimits>>;
/**
 * A client's or workspace's override: only what differs. A number replaces the plan's limit for the period, null
 * takes the limit away (no limit), and a missing period keeps the plan's.
 */
export type UsageLimitsOverride = Partial<Record<UsageMeterKey, Partial<Record<UsagePeriod, number | null>>>>;

const count = z.number().int().min(0).max(100_000_000);
const periodLimits = z.object({ day: count, week: count, month: count, total: count }).partial().strict();
const periodOverride = z.object({ day: count.nullable(), week: count.nullable(), month: count.nullable(), total: count.nullable() }).partial().strict();

export const usageLimitsSchema = z.object(Object.fromEntries(USAGE_METERS.map((m) => [m, periodLimits])) as Record<UsageMeterKey, typeof periodLimits>).partial().strict();
export const usageLimitsOverrideSchema = z.object(Object.fromEntries(USAGE_METERS.map((m) => [m, periodOverride])) as Record<UsageMeterKey, typeof periodOverride>).partial().strict();

/** Reads a stored limits value, keeping only known meters, periods and whole numbers. */
export function parseUsageLimits(stored: unknown): UsageLimits {
  const out: UsageLimits = {};
  if (!stored || typeof stored !== 'object') return out;
  for (const m of USAGE_METERS) {
    const v = (stored as Record<string, unknown>)[m];
    if (!v || typeof v !== 'object') continue;
    const p: UsagePeriodLimits = {};
    for (const period of USAGE_PERIODS) {
      const n = (v as Record<string, unknown>)[period];
      if (typeof n === 'number' && Number.isInteger(n) && n >= 0) p[period] = n;
    }
    if (Object.keys(p).length) out[m] = p;
  }
  return out;
}

export function parseUsageOverride(stored: unknown): UsageLimitsOverride {
  const out: UsageLimitsOverride = {};
  if (!stored || typeof stored !== 'object') return out;
  for (const m of USAGE_METERS) {
    const v = (stored as Record<string, unknown>)[m];
    if (!v || typeof v !== 'object') continue;
    const p: Partial<Record<UsagePeriod, number | null>> = {};
    for (const period of USAGE_PERIODS) {
      if (!(period in v)) continue;
      const n = (v as Record<string, unknown>)[period];
      if (n === null) p[period] = null;
      else if (typeof n === 'number' && Number.isInteger(n) && n >= 0) p[period] = n;
    }
    if (Object.keys(p).length) out[m] = p;
  }
  return out;
}

/** A plan's limits with an override applied. */
export function applyUsageOverride(base: UsageLimits, override: UsageLimitsOverride | null | undefined): UsageLimits {
  const out: UsageLimits = {};
  for (const m of USAGE_METERS) {
    const p: UsagePeriodLimits = { ...(base[m] ?? {}) };
    for (const [period, v] of Object.entries(override?.[m] ?? {}) as [UsagePeriod, number | null][]) {
      if (v === null) delete p[period];
      else p[period] = v;
    }
    if (Object.keys(p).length) out[m] = p;
  }
  return out;
}

// ───────────── Periods ─────────────

/** The parts of a date in a time zone (the organisation's), falling back to UTC for an unknown zone. */
function zoned(date: Date, timeZone: string): { y: number; m: number; d: number; wd: number } {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' }).formatToParts(date);
  } catch {
    parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' }).formatToParts(date);
  }
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const wd = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(get('weekday'));
  return { y: Number(get('year')), m: Number(get('month')), d: Number(get('day')), wd: wd < 0 ? 0 : wd };
}

const pad = (n: number) => String(n).padStart(2, '0');

/** The key of the period a moment falls in: D2026-12-09, W2026-12-07 (its Monday), M2026-12 or T. */
export function usagePeriodKey(period: UsagePeriod, at: Date, timeZone: string): string {
  if (period === 'total') return 'T';
  const z = zoned(at, timeZone);
  if (period === 'month') return `M${z.y}-${pad(z.m)}`;
  if (period === 'day') return `D${z.y}-${pad(z.m)}-${pad(z.d)}`;
  const monday = new Date(Date.UTC(z.y, z.m - 1, z.d - z.wd));
  return `W${monday.getUTCFullYear()}-${pad(monday.getUTCMonth() + 1)}-${pad(monday.getUTCDate())}`;
}

/** When the period a moment falls in ends (the next midnight, Monday or first of the month in the zone); null for total. */
export function usagePeriodEnds(period: UsagePeriod, at: Date, timeZone: string): Date | null {
  if (period === 'total') return null;
  const key = usagePeriodKey(period, at, timeZone);
  // Every time zone's offset is a multiple of 15 minutes, so the period changes on a quarter hour: step to it.
  const q = 15 * 60 * 1000;
  let t = Math.floor(at.getTime() / q) * q + q;
  // Jump by whole days while still a day or more away (months and weeks), then by quarter hours.
  const day = 24 * 60 * 60 * 1000;
  while (usagePeriodKey(period, new Date(t + day), timeZone) === key) t += day;
  while (usagePeriodKey(period, new Date(t), timeZone) === key) t += q;
  return new Date(t);
}

// ───────────── API shapes ─────────────

export interface UsagePeriodStatus {
  period: UsagePeriod;
  limit: number;
  used: number;
  remaining: number;
  /** When it starts again from zero; null for a limit in total. */
  resetsAt: string | null;
  /** Where the limit comes from: the plan, the client's override, or the workspace's own Console limit. */
  source: 'plan' | 'client' | 'workspace';
}

/** A plan that allows more of a meter, for the "Upgrade for more" prompt. */
export interface UsageUpgradeOption {
  code: string;
  name: string;
  /** The plan's limit for the period that is used up; null = no limit. */
  limit: number | null;
}

export interface UsageMeterStatus {
  meter: UsageMeterKey;
  /** Limits for the whole organisation. */
  organisation: UsagePeriodStatus[];
  /** Limits the Console set for the caller's own workspace (Manager or Executive). */
  workspace: UsagePeriodStatus[];
  /** True while any limit has nothing left: the button is locked until `unlocksAt`. */
  blocked: boolean;
  /** When the soonest used-up limit starts again (the next day for a daily limit); null when never (a total). */
  unlocksAt: string | null;
  /** The smallest number left under any limit; null = no limit. */
  remaining: number | null;
  /** 80% or more of a limit used. */
  nearLimit: boolean;
  /** Plans offered to clients that allow more, when the organisation's own limit is the one used up. */
  upgrade: UsageUpgradeOption[];
}

export interface UsageStatusResponse {
  timeZone: string;
  meters: UsageMeterStatus[];
}

/** What the API answers with when a limit is used up (HTTP 429, code USAGE_LIMIT_REACHED). */
export interface UsageLimitRefusal {
  meter: UsageMeterKey;
  period: UsagePeriod;
  scope: 'organisation' | 'workspace';
  limit: number;
  used: number;
  resetsAt: string | null;
}

export const USAGE_LIMIT_REACHED = 'USAGE_LIMIT_REACHED';

// ───────────── Console ─────────────

/** What each meter used in the periods in force now. */
export type UsageCounts = Partial<Record<UsageMeterKey, Partial<Record<UsagePeriod, number>>>>;

/** The Console sets (or clears, with null) a client's or one workspace's usage limits, always with a reason. */
export const putUsageLimitsOverrideSchema = z
  .object({
    override: usageLimitsOverrideSchema.nullable(),
    reason: z.string().trim().min(3, 'Give a reason').max(300),
  })
  .strict();
export type PutUsageLimitsOverride = z.infer<typeof putUsageLimitsOverrideSchema>;

export interface ConsoleUsageWorkspace {
  id: string;
  name: string;
  level: 'SUPER' | 'MANAGER' | 'EXECUTIVE';
  parentId: string | null;
  /** The Console's limits for this workspace alone; null = only the organisation's. */
  override: UsageLimitsOverride | null;
  used: UsageCounts;
}

export interface ConsoleClientUsage {
  tenantId: string;
  planCode: string;
  planName: string;
  timeZone: string;
  /** The plan's limits, the client's override and the two combined. */
  planUsage: UsageLimits;
  override: UsageLimitsOverride | null;
  effective: UsageLimits;
  /** The whole organisation's use now. */
  used: UsageCounts;
  workspaces: ConsoleUsageWorkspace[];
}

/**
 * Daily usage of the organisation (ADR 0140), from the day counters: every day from `from` to `to` (YYYY-MM-DD, in
 * the organisation's time zone), 0 where nothing was used. For Billing's usage history and trend chart.
 */
export const usageHistoryQuerySchema = z
  .object({
    meter: usageMeterSchema.optional(),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  })
  .refine((q) => q.from <= q.to, { message: 'The start must be on or before the end.', path: ['from'] })
  .refine((q) => (Date.parse(`${q.to}T00:00:00Z`) - Date.parse(`${q.from}T00:00:00Z`)) / 86_400_000 <= 400, { message: 'Ask for 400 days at most.', path: ['to'] });
export type UsageHistoryQuery = z.infer<typeof usageHistoryQuerySchema>;

export interface UsageHistoryResponse {
  timeZone: string;
  meters: { meter: UsageMeterKey; days: { day: string; used: number }[]; total: number }[];
}

/** One client-level limit change (Billing's "Apply"): a number, null for no limit, or 'plan' to go back to the plan's. */
export interface UsageLimitChange {
  meter: UsageMeterKey;
  period: UsagePeriod;
  limit: number | null | 'plan';
}

/** Applies limit changes to a client's override; empty periods and meters are dropped. */
export function changeUsageOverride(current: UsageLimitsOverride | null, changes: UsageLimitChange[]): UsageLimitsOverride | null {
  const next: UsageLimitsOverride = structuredClone(current ?? {});
  for (const c of changes) {
    const periods = (next[c.meter] ??= {});
    if (c.limit === 'plan') delete periods[c.period];
    else periods[c.period] = c.limit;
    if (Object.keys(periods).length === 0) delete next[c.meter];
  }
  return Object.keys(next).length ? next : null;
}
