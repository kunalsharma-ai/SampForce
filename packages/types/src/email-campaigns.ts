import { z } from 'zod';
import type { EmailInsightStatus } from './email-insights';
import type { Plan, PlanIssue } from './email-campaign-plan';

/** Email campaigns: batched, paced sending through SMTP or the owner's Outlook (ADR 0132). */

export const EMAIL_CAMPAIGN_STATUSES = ['DRAFT', 'SCHEDULED', 'RUNNING', 'PAUSED', 'COMPLETED', 'CANCELLED'] as const;
export type EmailCampaignStatus = (typeof EMAIL_CAMPAIGN_STATUSES)[number];

/**
 * One email's sending state. SENT means the mail server (or Outlook/Gmail) accepted it; it is never "delivered" here.
 * What happened after (delivered, bounced, replied) comes from Email Insights' tracked email (`outcome`).
 * REVIEW: a send was cut off half way (the worker stopped mid-send), so it is not retried automatically.
 */
export const EMAIL_CAMPAIGN_EMAIL_STATUSES = ['DRAFT', 'SCHEDULED', 'PROCESSING', 'SENT', 'RETRY', 'FAILED', 'PAUSED', 'CANCELLED', 'SKIPPED', 'REVIEW'] as const;
export type EmailCampaignEmailStatus = (typeof EMAIL_CAMPAIGN_EMAIL_STATUSES)[number];

export const EMAIL_CAMPAIGN_METHODS = ['SMTP', 'MAILBOX'] as const;
export type EmailCampaignMethod = (typeof EMAIL_CAMPAIGN_METHODS)[number];
/** How one email actually went. */
export type EmailCampaignSentVia = 'SMTP' | 'OUTLOOK' | 'GMAIL';

export const EMAIL_CAMPAIGN_PRIORITIES = ['LOW', 'NORMAL', 'HIGH'] as const;

export const EMAIL_CAMPAIGN_SKIP_REASONS = ['no_email', 'invalid_email', 'bounced_email', 'unsubscribed', 'opted_out', 'already_emailed', 'duplicate_address'] as const;
export type EmailCampaignSkipReason = (typeof EMAIL_CAMPAIGN_SKIP_REASONS)[number];
export const EMAIL_CAMPAIGN_SKIP_LABELS: Record<EmailCampaignSkipReason, string> = {
  no_email: 'No email address',
  invalid_email: 'Email address is invalid',
  bounced_email: 'Email address bounced before',
  unsubscribed: 'Unsubscribed or on the do-not-email list',
  opted_out: 'Opted out of marketing email',
  already_emailed: 'Already in another campaign',
  duplicate_address: 'Same address as someone else here',
};

export const EMAIL_CAMPAIGN_EVENT_TYPES = [
  'created',
  'edited',
  'launched',
  'scheduled',
  'paused',
  'resumed',
  'cancelled',
  'completed',
  'auto_paused',
  'batch_paused',
  'batch_resumed',
  'batch_cancelled',
  'batch_done',
  'rescheduled',
  'sending',
  'sent',
  'retry',
  'failed',
  'review',
  'bounced',
  'replied',
  'skipped',
] as const;
export type EmailCampaignEventType = (typeof EMAIL_CAMPAIGN_EVENT_TYPES)[number];

const hhmm = z.string().regex(/^([01]\d|2[0-4]):[0-5]\d$/, 'Use HH:MM, like 09:00');
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const emailCampaignPlanSchema = z.object({
  mode: z.enum(['size', 'count', 'manual']),
  batchSize: z.number().int().min(1).max(5000).optional(),
  batchCount: z.number().int().min(1).max(5000).optional(),
  sizes: z.array(z.number().int().min(1).max(5000)).max(5000).optional(),
  emailIntervalMin: z.number().min(0.5).max(24 * 60),
  batchIntervalMin: z.number().min(0).max(7 * 24 * 60),
  startAt: z.string().datetime({ offset: true }),
  timezone: z.string().min(1).max(64),
  window: z.object({ start: hhmm, end: hhmm }).nullable(),
  days: z.array(z.number().int().min(0).max(6)).min(1).max(7),
  skipDates: z.array(ymd).max(366).optional(),
  dailyLimit: z.number().int().min(1).max(100_000),
  hourlyLimit: z.number().int().min(1).max(10_000),
  endDate: ymd.nullable().optional(),
});
export type EmailCampaignPlanInput = z.infer<typeof emailCampaignPlanSchema>;

export const emailCampaignSafetySchema = z.object({
  /** Temporary failures (server busy, network) are tried again up to this many times. */
  maxRetries: z.number().int().min(0).max(10),
  retryDelayMin: z.number().int().min(1).max(24 * 60),
  /** Pause the campaign when this share of sent emails bounced (after at least 5 sent). 0 = never. */
  bounceThresholdPct: z.number().min(0).max(100),
  /** Pause the campaign when this share of attempts failed (after at least 5). 0 = never. */
  failureThresholdPct: z.number().min(0).max(100),
  /** Send to people already in another campaign. Off by default (no duplicate campaigns to one person). */
  allowRepeat: z.boolean(),
});
export type EmailCampaignSafety = z.infer<typeof emailCampaignSafetySchema>;

export const emailCampaignInputSchema = z.object({
  name: z.string().trim().min(1).max(160),
  description: z.string().trim().max(2000).nullable().optional(),
  objective: z.string().trim().max(300).nullable().optional(),
  category: z.string().trim().max(80).nullable().optional(),
  priority: z.enum(EMAIL_CAMPAIGN_PRIORITIES).default('NORMAL'),
  ownerId: z.string().uuid().optional(),
  method: z.enum(EMAIL_CAMPAIGN_METHODS),
  emailAccountId: z.string().uuid().nullable().optional(),
  replyTo: z.string().trim().email().max(254).nullable().optional(),
  subject: z.string().trim().min(1).max(500),
  body: z.string().trim().min(1).max(50_000),
  templateId: z.string().uuid().nullable().optional(),
  contactIds: z.array(z.string().uuid()).min(1).max(5000),
  plan: emailCampaignPlanSchema,
  safety: emailCampaignSafetySchema.partial().optional(),
  marketingCampaignId: z.string().uuid().nullable().optional(),
});
export type EmailCampaignInput = z.infer<typeof emailCampaignInputSchema>;

/** Organisation defaults and limits (Campaign Settings). */
export const emailCampaignDefaultsSchema = z.object({
  method: z.enum(EMAIL_CAMPAIGN_METHODS),
  emailAccountId: z.string().uuid().nullable(),
  replyTo: z.string().trim().email().max(254).nullable(),
  timezone: z.string().min(1).max(64),
  mode: z.enum(['size', 'count']),
  batchSize: z.number().int().min(1).max(5000),
  batchCount: z.number().int().min(1).max(5000),
  emailIntervalMin: z.number().min(0.5).max(24 * 60),
  batchIntervalMin: z.number().min(0).max(7 * 24 * 60),
  window: z.object({ start: hhmm, end: hhmm }).nullable(),
  days: z.array(z.number().int().min(0).max(6)).min(1).max(7),
  holidays: z.array(ymd).max(366),
  dailyLimit: z.number().int().min(1).max(100_000),
  hourlyLimit: z.number().int().min(1).max(10_000),
  /** Nobody may set a shorter gap between two emails. */
  minIntervalMin: z.number().min(0.5).max(24 * 60),
  maxPerCampaign: z.number().int().min(1).max(5000),
  safety: emailCampaignSafetySchema,
  /** Who is told what (the campaign owner). */
  notify: z.object({
    launched: z.boolean(),
    batchDone: z.boolean(),
    failed: z.boolean(),
    paused: z.boolean(),
    completed: z.boolean(),
    replied: z.boolean(),
  }),
});
export type EmailCampaignDefaults = z.infer<typeof emailCampaignDefaultsSchema>;

export const EMAIL_CAMPAIGN_DEFAULTS: EmailCampaignDefaults = {
  method: 'SMTP',
  emailAccountId: null,
  replyTo: null,
  timezone: 'Asia/Kolkata',
  mode: 'size',
  batchSize: 20,
  batchCount: 5,
  emailIntervalMin: 5,
  batchIntervalMin: 10,
  window: { start: '09:30', end: '18:30' },
  days: [1, 2, 3, 4, 5],
  holidays: [],
  dailyLimit: 200,
  hourlyLimit: 30,
  minIntervalMin: 2,
  maxPerCampaign: 1000,
  safety: { maxRetries: 2, retryDelayMin: 15, bounceThresholdPct: 10, failureThresholdPct: 20, allowRepeat: false },
  notify: { launched: true, batchDone: false, failed: true, paused: true, completed: true, replied: true },
};

/** Audience picker: one or more companies, with filters; or people chosen one by one. */
export const emailCampaignAudienceQuerySchema = z.object({
  companyIds: z.array(z.string().uuid()).max(200).optional(),
  contactIds: z.array(z.string().uuid()).max(5000).optional(),
  departments: z.array(z.string().max(120)).max(50).optional(),
  designations: z.array(z.string().max(120)).max(50).optional(),
  industries: z.array(z.string().max(120)).max(50).optional(),
  countries: z.array(z.string().max(80)).max(50).optional(),
  cities: z.array(z.string().max(80)).max(50).optional(),
  companySizes: z.array(z.string().max(40)).max(20).optional(),
  q: z.string().trim().max(120).optional(),
  /** For an edited campaign: its own people do not count as "already in another campaign". */
  campaignId: z.string().uuid().optional(),
  allowRepeat: z.boolean().optional(),
});
export type EmailCampaignAudienceQuery = z.infer<typeof emailCampaignAudienceQuerySchema>;

export interface EmailCampaignAudienceRow {
  contactId: string;
  name: string;
  email: string | null;
  designation: string | null;
  department: string | null;
  company: { id: string; name: string } | null;
  industry: string | null;
  country: string | null;
  /** Null when the person can be emailed. */
  skipReason: EmailCampaignSkipReason | null;
  /** Earlier campaigns to this person (name and status), newest first. */
  previous: { campaignId: string; name: string; status: string; sentAt: string | null }[];
  firstEmailSent: boolean;
}

export interface EmailCampaignAudience {
  rows: EmailCampaignAudienceRow[];
  eligible: number;
  excluded: number;
  /** Filter choices found in the chosen companies. */
  facets: { departments: string[]; designations: string[]; industries: string[]; countries: string[]; cities: string[]; companySizes: string[] };
  truncated: boolean;
}

export interface EmailCampaignCounts {
  total: number;
  scheduled: number;
  processing: number;
  sent: number;
  /** From Email Insights: delivery evidence (provider event, DSN or the recipient's own activity). */
  delivered: number;
  bounced: number;
  failed: number;
  retry: number;
  paused: number;
  cancelled: number;
  skipped: number;
  review: number;
  replied: number;
  opened: number;
}

export interface EmailCampaignBatchRow {
  no: number;
  size: number;
  firstAt: string | null;
  lastAt: string | null;
  paused: boolean;
  /** SCHEDULED, IN_PROGRESS, DONE, PAUSED or CANCELLED. */
  state: 'SCHEDULED' | 'IN_PROGRESS' | 'DONE' | 'PAUSED' | 'CANCELLED';
  counts: Pick<EmailCampaignCounts, 'scheduled' | 'sent' | 'failed' | 'bounced' | 'replied' | 'cancelled' | 'retry' | 'review'>;
}

export interface EmailCampaignRow {
  id: string;
  name: string;
  description: string | null;
  objective: string | null;
  category: string | null;
  priority: (typeof EMAIL_CAMPAIGN_PRIORITIES)[number];
  owner: { id: string; name: string } | null;
  status: EmailCampaignStatus;
  method: EmailCampaignMethod;
  sender: { address: string | null; provider: string | null; accountName: string | null };
  replyTo: string | null;
  subject: string;
  body: string;
  templateId: string | null;
  plan: EmailCampaignPlanInput;
  safety: EmailCampaignSafety;
  pausedBatches: number[];
  pauseReason: string | null;
  launchedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  firstAt: string | null;
  nextAt: string | null;
  completesAt: string | null;
  counts: EmailCampaignCounts;
  companies: number;
}

export interface EmailCampaignDetail extends EmailCampaignRow {
  batches: EmailCampaignBatchRow[];
  /** Launch checks for a draft: the plan's issues and the sender's state. */
  issues: PlanIssue[];
  plannedPreview: Plan | null;
}

export interface EmailCampaignEmailRow {
  id: string;
  campaign: { id: string; name: string };
  contactId: string;
  name: string;
  email: string;
  designation: string | null;
  company: { id: string; name: string } | null;
  batchNo: number;
  position: number;
  status: EmailCampaignEmailStatus;
  skipReason: EmailCampaignSkipReason | null;
  scheduledAt: string | null;
  sentAt: string | null;
  sentVia: EmailCampaignSentVia | null;
  attempts: number;
  lastError: string | null;
  messageId: string | null;
  /** What happened after sending, from Email Insights (delivered, bounced, opened, replied…). */
  outcome: EmailInsightStatus | null;
  repliedAt: string | null;
}

export interface EmailCampaignEventRow {
  id: string;
  type: EmailCampaignEventType;
  at: string;
  batchNo: number | null;
  detail: string | null;
  actor: string | null;
}

export interface EmailCampaignTimeline {
  email: EmailCampaignEmailRow;
  subject: string;
  events: EmailCampaignEventRow[];
}

export const emailCampaignEmailsQuerySchema = z.object({
  campaignId: z.string().uuid().optional(),
  status: z.enum(EMAIL_CAMPAIGN_EMAIL_STATUSES).optional(),
  /** Groups for the menu lists. */
  view: z.enum(['scheduled', 'sent', 'failed', 'skipped', 'replied', 'all']).optional(),
  batchNo: z.coerce.number().int().min(1).optional(),
  companyId: z.string().uuid().optional(),
  sentVia: z.enum(['SMTP', 'OUTLOOK', 'GMAIL']).optional(),
  q: z.string().trim().max(120).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});
export type EmailCampaignEmailsQuery = z.infer<typeof emailCampaignEmailsQuerySchema>;

export interface EmailCampaignOverview {
  campaigns: { total: number; active: number; scheduled: number; completed: number; paused: number; draft: number };
  emails: EmailCampaignCounts;
  /** Per day in the range: scheduled, sent (accepted), delivered, bounced, failed, replied. */
  daily: { date: string; scheduled: number; sent: number; delivered: number; bounced: number; failed: number; replied: number }[];
  bySender: { via: EmailCampaignSentVia; sent: number }[];
  from: string;
  to: string;
}

export const emailCampaignOverviewQuerySchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  tz: z.string().max(64).default('UTC'),
});

export const emailCampaignRescheduleSchema = z.object({
  plan: emailCampaignPlanSchema,
});

/** A test email to oneself before launch. */
export const emailCampaignTestSchema = z.object({
  to: z.string().trim().email().max(254),
});

/** Sending accounts the person may use for campaigns. */
export interface EmailCampaignSender {
  kind: EmailCampaignMethod;
  /** EmailAccount id (SMTP) or IntegrationConnection id (MAILBOX). */
  id: string;
  label: string;
  address: string;
  provider: string;
  limits: { name: string; perDay: number; perHour: number; perMinute: number };
  ready: boolean;
  problem: string | null;
}
