import { z } from 'zod';

/*
 * Email Insights (ADR 0115): what happened to every email SampForce sent, by company, person and campaign.
 *
 * Honesty rules, applied everywhere these types are used:
 *  - Being accepted by the sender's own mail server (SMTP 250, or Gmail / Microsoft accepting the API call) is "Sent",
 *    never "Delivered". "Delivered" needs evidence from the receiving side: a provider delivery event, or the recipient
 *    doing something with the email (a likely open, a click, a reply, an automatic reply).
 *  - Junk-folder placement is only counted when a provider event says so. Nothing guesses it.
 *  - A spam complaint (the recipient pressed "Report spam") is not the same as junk placement and is kept apart.
 *  - Opens from Apple Mail Privacy Protection, security scanners and link checkers are "uncertain" and are not counted
 *    as opened or clicked. Several recipients of one email share its open image, so their opens are uncertain too.
 *  - Deleting an email without reading it cannot be seen by any sender, so there is no "deleted" figure.
 */

export const TRACKED_EMAIL_SOURCES = ['DIRECT', 'SEQUENCE', 'AUTOMATION', 'MAIL', 'MEETING'] as const;
export type TrackedEmailSource = (typeof TRACKED_EMAIL_SOURCES)[number];
export const TRACKED_EMAIL_SOURCE_LABELS: Record<TrackedEmailSource, string> = {
  DIRECT: 'One-off email',
  SEQUENCE: 'Sequence',
  AUTOMATION: 'Automation',
  /** Sent from the Mail inbox, which was removed (ADR 0124); older rows keep it. */
  MAIL: 'Mail',
  /** Minutes of meeting sent from Meetings (ADR 0146). */
  MEETING: 'Meeting minutes',
};

export const TRACKED_DELIVERY_STATES = ['PENDING', 'SENT', 'DELIVERED', 'SOFT_BOUNCED', 'HARD_BOUNCED', 'REJECTED', 'FAILED'] as const;
export type TrackedDeliveryState = (typeof TRACKED_DELIVERY_STATES)[number];

export const DELIVERY_EVIDENCE = ['smtp_accepted', 'api_accepted', 'provider_event', 'recipient_activity', 'delivery_report'] as const;
export type DeliveryEvidence = (typeof DELIVERY_EVIDENCE)[number];
export const DELIVERY_EVIDENCE_LABELS: Record<DeliveryEvidence, string> = {
  smtp_accepted: 'Your mail server accepted it. That is not proof it reached the inbox.',
  api_accepted: 'Gmail or Microsoft 365 accepted it for sending. That is not proof it reached the inbox.',
  provider_event: 'Your email provider reported it delivered.',
  recipient_activity: 'Delivered: the recipient opened, clicked or replied.',
  delivery_report: 'The receiving mail server sent a delivery report.',
};

/** The one status shown for an email: the 13 statuses of the brief. */
export const EMAIL_INSIGHT_STATUSES = [
  'pending',
  'failed',
  'rejected',
  'hard_bounced',
  'soft_bounced',
  'sent',
  'delivered',
  'not_opened',
  'opened',
  'clicked',
  'replied',
  'unsubscribed',
  'spam_complaint',
] as const;
export type EmailInsightStatus = (typeof EMAIL_INSIGHT_STATUSES)[number];

export const EMAIL_INSIGHT_STATUS_LABELS: Record<EmailInsightStatus, string> = {
  pending: 'Pending',
  failed: 'Failed',
  rejected: 'Rejected',
  hard_bounced: 'Hard bounced',
  soft_bounced: 'Soft bounced',
  sent: 'Sent',
  delivered: 'Delivered',
  not_opened: 'Not opened',
  opened: 'Opened',
  clicked: 'Clicked',
  replied: 'Replied',
  unsubscribed: 'Unsubscribed',
  spam_complaint: 'Spam complaint',
};

export const EMAIL_INSIGHT_STATUS_HELP: Record<EmailInsightStatus, string> = {
  pending: 'Waiting to be sent, or sent so recently that nothing is known yet.',
  failed: 'SampForce could not hand the email to your mail server (for example the mailbox sign-in expired).',
  rejected: 'A mail server refused the email, usually for policy or spam reasons.',
  hard_bounced: 'Permanent failure: the address or domain does not exist or does not accept mail.',
  soft_bounced: 'Temporary failure: mailbox full, server busy or delivery delayed.',
  sent: 'Accepted by your mail server. No delivery evidence and no recipient activity yet.',
  delivered: 'There is evidence it arrived (a provider delivery event or an automatic reply), but no open was recorded.',
  not_opened: 'No open recorded yet. Images may be blocked, so this is not proof it was not read.',
  opened: 'An open that looks like a person was recorded.',
  clicked: 'A tracked link was clicked by what looks like a person.',
  replied: 'The recipient replied (seen in your synced mailbox).',
  unsubscribed: 'The recipient asked not to be emailed again.',
  spam_complaint: 'The recipient reported the email as spam (reported by your email provider).',
};

/** Colour family of each status in the interface. */
export const EMAIL_INSIGHT_STATUS_TONE: Record<EmailInsightStatus, 'neutral' | 'info' | 'success' | 'warning' | 'danger'> = {
  pending: 'neutral',
  failed: 'danger',
  rejected: 'danger',
  hard_bounced: 'danger',
  soft_bounced: 'warning',
  sent: 'neutral',
  delivered: 'info',
  not_opened: 'neutral',
  opened: 'info',
  clicked: 'success',
  replied: 'success',
  unsubscribed: 'warning',
  spam_complaint: 'danger',
};

/** The fields the headline status is worked out from. */
export interface TrackedEmailState {
  delivery: TrackedDeliveryState;
  trackOpens: boolean;
  openCount: number;
  clickCount: number;
  repliedAt: Date | string | null;
  unsubscribedAt: Date | string | null;
  complainedAt: Date | string | null;
}

/**
 * The headline status: the furthest thing known to have happened, with complaints and unsubscribes on top because
 * they change what may be sent next. Only likely (not uncertain) opens and clicks count.
 */
export function emailInsightStatus(e: TrackedEmailState): EmailInsightStatus {
  if (e.complainedAt) return 'spam_complaint';
  if (e.unsubscribedAt) return 'unsubscribed';
  if (e.repliedAt) return 'replied';
  if (e.clickCount > 0) return 'clicked';
  if (e.openCount > 0) return 'opened';
  switch (e.delivery) {
    case 'PENDING':
      return 'pending';
    case 'FAILED':
      return 'failed';
    case 'REJECTED':
      return 'rejected';
    case 'HARD_BOUNCED':
      return 'hard_bounced';
    case 'SOFT_BOUNCED':
      return 'soft_bounced';
    case 'DELIVERED':
      return 'delivered';
    default:
      return e.trackOpens ? 'not_opened' : 'sent';
  }
}

export const TRACKED_EVENT_TYPES = [
  'queued',
  'sent',
  'accepted',
  'delivered',
  'deferred',
  'soft_bounce',
  'hard_bounce',
  'rejected',
  'failed',
  'opened',
  'clicked',
  'replied',
  'auto_reply',
  'unsubscribed',
  'spam_complaint',
  'junk',
] as const;
export type TrackedEventType = (typeof TRACKED_EVENT_TYPES)[number];
export const TRACKED_EVENT_LABELS: Record<TrackedEventType, string> = {
  queued: 'Queued to send',
  sent: 'Sent from your mailbox',
  accepted: 'Accepted by your mail server',
  delivered: 'Delivered',
  deferred: 'Delivery delayed',
  soft_bounce: 'Soft bounce',
  hard_bounce: 'Hard bounce',
  rejected: 'Rejected by a mail server',
  failed: 'Sending failed',
  opened: 'Opened',
  clicked: 'Link clicked',
  replied: 'Replied',
  auto_reply: 'Automatic reply (out of office)',
  unsubscribed: 'Unsubscribed',
  spam_complaint: 'Reported as spam',
  junk: 'Placed in junk (reported by provider)',
};

export const EVENT_CERTAINTIES = ['verified', 'likely', 'uncertain'] as const;
export type EventCertainty = (typeof EVENT_CERTAINTIES)[number];
export const EVENT_CERTAINTY_LABELS: Record<EventCertainty, string> = {
  verified: 'Verified',
  likely: 'Likely a person',
  uncertain: 'Uncertain',
};

/** Why an open or click is uncertain. */
export const UNCERTAIN_REASONS = ['apple_privacy', 'scanner', 'too_soon', 'no_agent', 'shared', 'burst', 'prefetch'] as const;
export type UncertainReason = (typeof UNCERTAIN_REASONS)[number];
export const UNCERTAIN_REASON_LABELS: Record<UncertainReason, string> = {
  apple_privacy: 'Apple Mail Privacy Protection loads images for every email it receives, read or not.',
  scanner: 'A security scanner or link checker, not a person.',
  too_soon: 'Within seconds of sending: usually a mail server checking the email.',
  no_agent: 'The request did not say what opened it.',
  shared: 'This email went to several people, who share one open image, so the open cannot be put down to one of them.',
  burst: 'Several links clicked within a second or two: a link checker, not a person.',
  prefetch: 'Fetched without being viewed (a preview or prefetch request).',
};

export const EVENT_SOURCES = ['smtp', 'api', 'pixel', 'link', 'mailbox', 'provider', 'system'] as const;
export type EventSource = (typeof EVENT_SOURCES)[number];
export const EVENT_SOURCE_LABELS: Record<EventSource, string> = {
  smtp: 'Your mail server',
  api: 'Gmail / Microsoft 365',
  pixel: 'Open tracking image',
  link: 'Tracked link',
  mailbox: 'Your synced mailbox',
  provider: 'Email provider event',
  system: 'SampForce',
};

// ───────────── Queries ─────────────

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
export const INSIGHT_OPEN_FILTERS = ['opened', 'uncertain', 'not_opened', 'not_tracked'] as const;
export const INSIGHT_YES_NO = ['yes', 'no'] as const;
export const INSIGHT_BOUNCE_FILTERS = ['any', 'hard', 'soft', 'rejected'] as const;
export const INSIGHT_EMAIL_SORTS = ['sent_desc', 'sent_asc', 'opens_desc', 'name_asc', 'company_asc'] as const;
export const INSIGHT_INTERVALS = ['day', 'week', 'month'] as const;
export type InsightInterval = (typeof INSIGHT_INTERVALS)[number];

/** Filters shared by every Email Insights view. Dates are whole days in the viewer's time zone. */
export const emailInsightsFilterSchema = z.object({
  from: isoDay.optional(),
  to: isoDay.optional(),
  /** Minutes east of UTC of the viewer, so days start at their midnight. */
  tz: z.coerce.number().int().min(-840).max(840).default(0),
  /** "me", or a user id (needs marketing:manage), or omitted for everyone the caller may see. */
  sender: z.string().max(64).optional(),
  company: z.string().max(300).optional(),
  /** campaign:<id>, sequence:<id>, template:<id> or single. */
  campaign: z.string().max(200).optional(),
  source: z.enum(TRACKED_EMAIL_SOURCES).optional(),
  status: z.enum(EMAIL_INSIGHT_STATUSES).optional(),
  open: z.enum(INSIGHT_OPEN_FILTERS).optional(),
  clicked: z.enum(INSIGHT_YES_NO).optional(),
  replied: z.enum(INSIGHT_YES_NO).optional(),
  bounce: z.enum(INSIGHT_BOUNCE_FILTERS).optional(),
  /** Name, email address or company. */
  q: z.string().trim().max(200).optional(),
  subject: z.string().trim().max(200).optional(),
});
export type EmailInsightsFilter = z.infer<typeof emailInsightsFilterSchema>;

export const emailInsightsOverviewQuerySchema = emailInsightsFilterSchema.extend({
  interval: z.enum(INSIGHT_INTERVALS).default('day'),
});
export type EmailInsightsOverviewQuery = z.infer<typeof emailInsightsOverviewQuerySchema>;

export const emailInsightsListQuerySchema = emailInsightsFilterSchema.extend({
  sort: z.enum(INSIGHT_EMAIL_SORTS).default('sent_desc'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(10).max(200).default(50),
});
export type EmailInsightsListQuery = z.infer<typeof emailInsightsListQuerySchema>;

export const INSIGHT_COMPANY_SORTS = ['emails_desc', 'open_rate_desc', 'open_rate_asc', 'reply_rate_desc', 'bounce_rate_desc', 'name_asc', 'last_sent_desc'] as const;
export const emailInsightsCompaniesQuerySchema = emailInsightsFilterSchema.extend({
  sort: z.enum(INSIGHT_COMPANY_SORTS).default('emails_desc'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(10).max(200).default(50),
});
export type EmailInsightsCompaniesQuery = z.infer<typeof emailInsightsCompaniesQuerySchema>;

export const emailTrackingSettingsSchema = z.object({
  trackOpens: z.boolean(),
  trackClicks: z.boolean(),
  skipInternal: z.boolean(),
});
export type EmailTrackingSettingsInput = z.infer<typeof emailTrackingSettingsSchema>;

// ───────────── Results ─────────────

/** Counts of emails (one per recipient per send). Each email is in exactly one delivery bucket. */
export interface InsightTotals {
  /** Every email SampForce tried to send, failed and pending ones included. */
  total: number;
  /** Accepted for sending (total minus pending and failed): the base of every percentage. */
  sent: number;
  pending: number;
  failed: number;
  /** Delivery evidence from the receiving side. */
  delivered: number;
  /** Accepted, no bounce, no evidence either way yet. */
  acceptedNoEvidence: number;
  softBounced: number;
  hardBounced: number;
  rejected: number;
  /** Emails with at least one likely open (clicks and replies count as opens). */
  opened: number;
  /** Emails whose only opens are uncertain. */
  openedUncertain: number;
  /** Open tracking on, not bounced, no open of any kind yet. */
  notOpened: number;
  /** Open tracking off (plain-text email or switched off), so opens cannot be known. */
  openUnknown: number;
  clicked: number;
  replied: number;
  unsubscribed: number;
  spamComplaints: number;
  /** Only from provider events. */
  junk: number;
  /** Distinct recipients and how many of them did each thing at least once. */
  people: number;
  peopleOpened: number;
  peopleClicked: number;
  peopleReplied: number;
  peopleBounced: number;
  companies: number;
}

export interface InsightRates {
  /** Of sent. */
  deliveredConfirmed: number;
  /** Of sent: not bounced, rejected or failed. */
  notBounced: number;
  bounce: number;
  rejected: number;
  /** Of sent, opens tracked only. */
  open: number;
  click: number;
  reply: number;
  unsubscribe: number;
  spamComplaint: number;
}

export interface InsightTrendPoint {
  /** Start of the bucket, YYYY-MM-DD in the viewer's time zone. */
  date: string;
  sent: number;
  delivered: number;
  bounced: number;
  opened: number;
  clicked: number;
  replied: number;
}

export interface InsightCompanyRow {
  key: string;
  companyId: string | null;
  name: string;
  domain: string | null;
  inCrm: boolean;
  totals: InsightTotals;
  rates: InsightRates;
  lastSentAt: string | null;
}

export interface InsightCampaignRow {
  key: string;
  kind: 'campaign' | 'sequence' | 'template' | 'single';
  name: string;
  firstSentAt: string | null;
  lastSentAt: string | null;
  totals: InsightTotals;
  rates: InsightRates;
}

export interface InsightSubjectRow {
  subject: string;
  sent: number;
  openRate: number;
  replyRate: number;
}

export type InsightTone = 'good' | 'warning' | 'bad' | 'info';
/** A rule-based observation from the numbers; no AI. */
export interface InsightNote {
  key: string;
  tone: InsightTone;
  title: string;
  detail: string;
  /** Where to look, as an Email Insights tab with filters. */
  link?: string;
}

export interface EmailInsightsOverview {
  totals: InsightTotals;
  rates: InsightRates;
  trend: InsightTrendPoint[];
  topCompanies: InsightCompanyRow[];
  campaigns: InsightCampaignRow[];
  notes: InsightNote[];
  /** True when the period held more emails than one report reads; the figures cover the newest ones. */
  truncated: boolean;
  /** Whether the caller sees the whole team or only their own emails. */
  scope: 'team' | 'own';
  generatedAt: string;
}

export interface TrackedEmailRow {
  id: string;
  groupId: string;
  source: TrackedEmailSource;
  status: EmailInsightStatus;
  delivery: TrackedDeliveryState;
  deliveryEvidence: DeliveryEvidence | null;
  recipientType: 'to' | 'cc' | 'bcc';
  toAddress: string;
  toName: string | null;
  designation: string | null;
  contactId: string | null;
  leadId: string | null;
  companyKey: string;
  companyId: string | null;
  companyName: string;
  subject: string;
  campaignName: string | null;
  sequenceName: string | null;
  templateName: string | null;
  senderId: string;
  senderName: string | null;
  senderAddress: string;
  queuedAt: string;
  sentAt: string | null;
  deliveredAt: string | null;
  trackOpens: boolean;
  trackClicks: boolean;
  sharedTracking: boolean;
  firstOpenedAt: string | null;
  lastOpenedAt: string | null;
  openCount: number;
  uncertainOpenCount: number;
  firstClickedAt: string | null;
  clickCount: number;
  uncertainClickCount: number;
  repliedAt: string | null;
  bouncedAt: string | null;
  bounceCode: string | null;
  bounceReason: string | null;
  failureReason: string | null;
  unsubscribedAt: string | null;
  complainedAt: string | null;
  junkAt: string | null;
}

export interface TrackedEmailEventRow {
  id: string;
  emailId: string;
  type: TrackedEventType;
  at: string;
  certainty: EventCertainty;
  source: EventSource;
  reason: string | null;
  detail: string | null;
  url: string | null;
}

export interface TrackedEmailDetail extends TrackedEmailRow {
  serverResponse: string | null;
  events: TrackedEmailEventRow[];
}

export interface InsightPersonRow {
  address: string;
  name: string | null;
  designation: string | null;
  contactId: string | null;
  leadId: string | null;
  emails: number;
  opened: number;
  clicked: number;
  replied: number;
  bounced: number;
  totalOpens: number;
  lastSentAt: string | null;
  lastOpenedAt: string | null;
  /** The status of the newest email to them. */
  latestStatus: EmailInsightStatus;
}

export interface InsightCompanyDetail {
  company: InsightCompanyRow;
  people: InsightPersonRow[];
  trend: InsightTrendPoint[];
  notes: InsightNote[];
}

export interface InsightPersonDetail {
  address: string;
  name: string | null;
  designation: string | null;
  companyKey: string | null;
  companyName: string | null;
  contactId: string | null;
  leadId: string | null;
  totals: InsightTotals;
  emails: TrackedEmailRow[];
  /** Every event of every email to them, newest first, with the email's subject. */
  timeline: (TrackedEmailEventRow & { subject: string })[];
}

export interface EmailTrackingSettingsRow extends EmailTrackingSettingsInput {
  updatedAt: string | null;
}

export interface InsightSenderOption {
  id: string;
  name: string;
}

/** Percentage of `part` in `whole`, one decimal, 0 when whole is 0. */
export function pct(part: number, whole: number): number {
  return whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0;
}
