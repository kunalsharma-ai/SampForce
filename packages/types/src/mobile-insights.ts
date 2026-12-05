import { z } from 'zod';
import { type MobileWorkspaceLevel, WORKSPACE_LEVELS_FOR_MOBILE } from './mobile';

/*
 * Role dashboards on the phone (ADR 0123). One endpoint, GET /mobile/insights, answers for the caller's level with the
 * scope the hierarchy gives them: the whole organisation for the Super Workspace's administrators, the team below a
 * manager, and the person themself for an executive. Every figure is counted from stored records for the period and for
 * the period just before it, once per record (a company created is one lead however many people touched it), and email
 * statuses come from Email Insights' tracked emails: an open is never counted as a reply, and opens that may be a
 * privacy proxy are kept apart. The Super Workspace chooses, per level, which sections and figures show, their order,
 * the default period, charts and how often the phone refreshes; the server only works out what is switched on.
 */

export const INSIGHT_PERIODS = ['today', 'yesterday', '7d', '30d', 'this_month', 'last_month', 'custom'] as const;
export type InsightPeriod = (typeof INSIGHT_PERIODS)[number];
export const INSIGHT_PERIOD_LABELS: Record<InsightPeriod, string> = {
  today: 'Today',
  yesterday: 'Yesterday',
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
  this_month: 'This month',
  last_month: 'Previous month',
  custom: 'Custom',
};

export const INSIGHT_KPIS = [
  'leads_generated',
  'leads_assigned',
  'leads_contacted',
  'calls',
  'emails_sent',
  'emails_delivered',
  'emails_opened',
  'emails_replied',
  'follow_ups_done',
  'follow_ups_pending',
  'meetings',
  'rfqs_received',
  'rfqs_submitted',
  'deals_won',
  'deals_lost',
  'revenue',
] as const;
export type InsightKpi = (typeof INSIGHT_KPIS)[number];

export const INSIGHT_KPI_DEFS: Record<InsightKpi, { label: string; hint: string; money?: boolean; current?: boolean }> = {
  leads_generated: { label: 'Leads generated', hint: 'Companies created in the period.' },
  leads_assigned: { label: 'Leads assigned', hint: 'Companies handed to someone in the period (each company once).' },
  leads_contacted: { label: 'Leads contacted', hint: 'Companies reached by a call, email, meeting or message (each company once).' },
  calls: { label: 'Calls', hint: 'Calls logged, made and received.' },
  emails_sent: { label: 'Emails sent', hint: 'Emails that left the mail server.' },
  emails_delivered: { label: 'Emails delivered', hint: 'Emails with evidence they reached the inbox.' },
  emails_opened: { label: 'Emails opened', hint: 'Opened by a person; possible privacy-proxy opens are not counted.' },
  emails_replied: { label: 'Emails replied', hint: 'Emails that got a reply. An open is never a reply.' },
  follow_ups_done: { label: 'Follow-ups completed', hint: 'Follow-ups marked done in the period.' },
  follow_ups_pending: { label: 'Follow-ups pending', hint: 'Open follow-ups right now.', current: true },
  meetings: { label: 'Meetings', hint: 'Meetings logged in the period.' },
  rfqs_received: { label: 'RFQs received', hint: 'RFQs received in the period.' },
  rfqs_submitted: { label: 'RFQs submitted', hint: 'RFQs submitted in the period.' },
  deals_won: { label: 'Deals won', hint: 'Deals won in the period.' },
  deals_lost: { label: 'Deals lost', hint: 'Deals lost in the period.' },
  revenue: { label: 'Revenue', hint: 'Revenue credited in the period.', money: true },
};

export const INSIGHT_SECTIONS = ['today', 'kpis', 'targets', 'queue', 'team_size', 'managers', 'ranking', 'inactive', 'alerts', 'trends', 'activity', 'achievements'] as const;
export type InsightSection = (typeof INSIGHT_SECTIONS)[number];

export const INSIGHT_SECTION_DEFS: Record<InsightSection, { label: string; description: string; levels: MobileWorkspaceLevel[] }> = {
  today: { label: 'Today’s productivity', description: 'Calls, emails, follow-ups and leads today, against the daily targets.', levels: ['EXECUTIVE', 'MANAGER'] },
  kpis: { label: 'Key figures', description: 'The chosen figures, each compared with the period before.', levels: ['SUPER', 'MANAGER', 'EXECUTIVE'] },
  targets: { label: 'Targets', description: 'Targets running now, achieved, on track, needs attention or behind.', levels: ['SUPER', 'MANAGER', 'EXECUTIVE'] },
  queue: { label: 'What to do next', description: 'Overdue and due-today follow-ups and tasks, most urgent first.', levels: ['EXECUTIVE', 'MANAGER'] },
  team_size: { label: 'People', description: 'Employees, managers and executives.', levels: ['SUPER', 'MANAGER'] },
  managers: { label: 'Manager comparison', description: 'Each manager’s team side by side.', levels: ['SUPER'] },
  ranking: { label: 'Rankings', description: 'People ranked by results in the period.', levels: ['SUPER', 'MANAGER'] },
  inactive: { label: 'No activity', description: 'People with nothing logged in the period.', levels: ['SUPER', 'MANAGER'] },
  alerts: { label: 'Alerts', description: 'Overdue work and people falling behind.', levels: ['SUPER', 'MANAGER'] },
  trends: { label: 'Trends', description: 'Day-by-day leads, emails and follow-ups.', levels: ['SUPER', 'MANAGER', 'EXECUTIVE'] },
  activity: { label: 'Activity monitor', description: 'What people did in the period, newest first.', levels: ['SUPER', 'MANAGER', 'EXECUTIVE'] },
  achievements: { label: 'Achievements', description: 'Badges and milestones earned.', levels: ['EXECUTIVE', 'MANAGER'] },
};

export const INSIGHT_REFRESH_SECONDS = [0, 30, 60, 120, 300, 900] as const;

const levelRecord = <T extends z.ZodTypeAny>(item: T) => z.object({ SUPER: item, MANAGER: item, EXECUTIVE: item }).strict();

export const mobileInsightsLevelSchema = z
  .object({
    /** Sections in the order shown. A section not listed is off. */
    sections: z.array(z.enum(INSIGHT_SECTIONS)).max(INSIGHT_SECTIONS.length),
    /** Figures in the order shown in "Key figures". */
    kpis: z.array(z.enum(INSIGHT_KPIS)).min(1, 'Choose at least one figure.').max(INSIGHT_KPIS.length),
    defaultPeriod: z.enum(INSIGHT_PERIODS.filter((p) => p !== 'custom') as [InsightPeriod, ...InsightPeriod[]]),
    charts: z.boolean(),
    /** 0 = only when pulled down or reopened. */
    refreshSeconds: z.number().int().refine((n) => (INSIGHT_REFRESH_SECONDS as readonly number[]).includes(n), 'Choose how often it refreshes.'),
  })
  .strict();
export type MobileInsightsLevel = z.infer<typeof mobileInsightsLevelSchema>;
export const mobileInsightsSchema = levelRecord(mobileInsightsLevelSchema);
export type MobileInsightsSettings = Record<MobileWorkspaceLevel, MobileInsightsLevel>;

export function defaultInsights(): MobileInsightsSettings {
  return {
    SUPER: {
      sections: ['kpis', 'team_size', 'managers', 'ranking', 'inactive', 'alerts', 'trends', 'targets', 'activity'],
      kpis: ['leads_generated', 'leads_assigned', 'leads_contacted', 'emails_sent', 'emails_delivered', 'emails_opened', 'emails_replied', 'follow_ups_done', 'follow_ups_pending', 'meetings', 'rfqs_received', 'rfqs_submitted', 'deals_won', 'deals_lost', 'revenue'],
      defaultPeriod: 'this_month',
      charts: true,
      refreshSeconds: 60,
    },
    MANAGER: {
      sections: ['kpis', 'targets', 'alerts', 'ranking', 'inactive', 'trends', 'activity'],
      kpis: ['leads_generated', 'leads_contacted', 'calls', 'emails_sent', 'emails_replied', 'follow_ups_done', 'follow_ups_pending', 'meetings', 'rfqs_submitted', 'deals_won', 'revenue'],
      defaultPeriod: '7d',
      charts: true,
      refreshSeconds: 60,
    },
    EXECUTIVE: {
      sections: ['today', 'targets', 'queue', 'kpis', 'trends', 'achievements', 'activity'],
      kpis: ['leads_generated', 'leads_contacted', 'calls', 'emails_sent', 'emails_opened', 'emails_replied', 'follow_ups_done', 'follow_ups_pending', 'meetings', 'deals_won', 'revenue'],
      defaultPeriod: 'today',
      charts: true,
      refreshSeconds: 60,
    },
  };
}

/** Keeps each level to the sections it suits, without repeats; an empty KPI list falls back to the default. */
export function normalizeInsights(input: Partial<Record<MobileWorkspaceLevel, MobileInsightsLevel>> | undefined): MobileInsightsSettings {
  const d = defaultInsights();
  const out = {} as MobileInsightsSettings;
  for (const level of WORKSPACE_LEVELS_FOR_MOBILE) {
    const given = input?.[level] ?? d[level];
    const kpis = [...new Set(given.kpis)];
    out[level] = {
      sections: [...new Set(given.sections)].filter((s) => INSIGHT_SECTION_DEFS[s].levels.includes(level)),
      kpis: kpis.length ? kpis : d[level].kpis,
      defaultPeriod: given.defaultPeriod,
      charts: given.charts,
      refreshSeconds: given.refreshSeconds,
    };
  }
  return out;
}

export const mobileInsightsQuerySchema = z
  .object({
    period: z.enum(INSIGHT_PERIODS).optional(),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    /** The phone's offset from UTC in minutes (east positive), so "today" is the person's own day. */
    tz: z.coerce.number().int().min(-840).max(840).default(0),
  })
  .strict()
  .refine((q) => q.period !== 'custom' || (q.from && q.to && q.from <= q.to), { message: 'Choose a start and an end date.', path: ['from'] })
  .refine((q) => q.period !== 'custom' || !q.from || !q.to || Date.parse(q.to) - Date.parse(q.from) <= 366 * 86_400_000, { message: 'Choose up to one year.', path: ['to'] });
export type MobileInsightsQuery = z.infer<typeof mobileInsightsQuerySchema>;

/** Where a target stands: reached, ahead of the time gone by, a little behind it, or well behind. */
export type TargetPace = 'achieved' | 'on_track' | 'attention' | 'behind';

export function targetPace(percent: number, elapsedShare: number): TargetPace {
  if (percent >= 100) return 'achieved';
  const expected = Math.max(0, Math.min(1, elapsedShare)) * 100;
  if (percent >= expected) return 'on_track';
  if (percent >= expected * 0.75) return 'attention';
  return 'behind';
}

export interface InsightKpiValue {
  key: InsightKpi;
  value: number;
  /** The same figure for the period just before; null for figures that are "right now" (pending follow-ups). */
  previous: number | null;
}

export interface MobileInsightPerson {
  userId: string;
  name: string;
  photoUrl: string | null;
  workspace: string | null;
  level: MobileWorkspaceLevel | null;
  leads: number;
  contacted: number;
  calls: number;
  emails: number;
  replies: number;
  followUpsDone: number;
  meetings: number;
  dealsWon: number;
  revenue: number;
  /** A simple weighted score for ranking: what was achieved, not how busy someone looked. */
  score: number;
  /** When the person last logged anything at all, if ever. */
  lastActiveAt: string | null;
}

export interface InsightManagerRow {
  workspaceId: string;
  name: string;
  manager: string | null;
  people: number;
  leads: number;
  contacted: number;
  emails: number;
  followUpsDone: number;
  dealsWon: number;
  revenue: number;
  targetPercent: number | null;
}

export interface InsightTarget {
  id: string;
  workspace: string;
  metric: string;
  period: string;
  amount: number;
  achieved: number;
  percent: number;
  pace: TargetPace;
  endsOn: string;
}

export interface InsightAlert {
  kind: 'overdue_follow_ups' | 'overdue_tasks' | 'target_behind' | 'no_activity';
  text: string;
  count: number;
  /** A person or workspace the alert is about. */
  who: string | null;
}

export interface InsightQueueItem {
  id: string;
  kind: 'follow_up' | 'task';
  title: string;
  dueAt: string | null;
  overdue: boolean;
  company: string | null;
  route: string;
}

export interface InsightActivity {
  id: string;
  at: string;
  who: string;
  kind: 'company' | 'call' | 'email' | 'meeting' | 'follow_up' | 'deal' | 'note' | 'rfq';
  text: string;
}

export interface MobileInsightTrendPoint {
  day: string;
  leads: number;
  emails: number;
  followUps: number;
}

export interface MobileInsights {
  level: MobileWorkspaceLevel;
  scope: 'ORGANISATION' | 'TEAM' | 'SELF';
  /** Who the figures are about: the organisation, the team's workspace, or the person. */
  title: string;
  period: { key: InsightPeriod; start: string; end: string; previousStart: string; previousEnd: string };
  currency: string;
  settings: MobileInsightsLevel;
  kpis: InsightKpiValue[];
  /** Possible privacy-proxy opens, kept apart from real opens. */
  uncertainOpens: number | null;
  today: { leads: number; calls: number; emails: number; followUpsDone: number; leadTarget: number | null; callTarget: number | null } | null;
  teamSize: { employees: number; managers: number; executives: number } | null;
  managers: InsightManagerRow[] | null;
  ranking: MobileInsightPerson[] | null;
  inactive: MobileInsightPerson[] | null;
  alerts: InsightAlert[] | null;
  targets: InsightTarget[] | null;
  queue: InsightQueueItem[] | null;
  trend: MobileInsightTrendPoint[] | null;
  activity: InsightActivity[] | null;
  achievements: { id: string; kind: string; title: string; at: string }[] | null;
  generatedAt: string;
}

/** The change from the previous period as a percentage, or null when there is nothing to compare with. */
export function changeOf(value: number, previous: number | null): number | null {
  if (previous === null) return null;
  if (previous === 0) return value === 0 ? 0 : null;
  return Math.round(((value - previous) / previous) * 1000) / 10;
}
