import { z } from 'zod';
import { SUPPRESSION_REASONS, type SuppressionReason } from './sequences';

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

export const TRACKED_EMAIL_SOURCES = ['DIRECT', 'SEQUENCE', 'AUTOMATION', 'MAIL', 'CAMPAIGN', 'OUTLOOK', 'GMAIL', 'MEETING'] as const;
export type TrackedEmailSource = (typeof TRACKED_EMAIL_SOURCES)[number];
export const TRACKED_EMAIL_SOURCE_LABELS: Record<TrackedEmailSource, string> = {
  DIRECT: 'One-off email',
  SEQUENCE: 'Sequence',
  AUTOMATION: 'Automation',
  /** Sent from the Mail inbox, which was removed (ADR 0124); older rows keep it. */
  MAIL: 'Mail',
  CAMPAIGN: 'Campaign',
  /** Sent by hand from Outlook or Gmail and found in the synced mailbox's sent mail (2026-12-09): no open image. */
  OUTLOOK: 'Sent from Outlook',
  GMAIL: 'Sent from Gmail',
  /** Minutes of meeting sent from Meetings (ADR 0146). */
  MEETING: 'Meeting minutes',
};

/** Sources sent outside SampForce: there was no chance to add an open image or tracked links. */
export const UNTRACKABLE_SOURCES: readonly TrackedEmailSource[] = ['OUTLOOK', 'GMAIL'];

/** SUPPRESSED: not sent because the address is on the do-not-email list (hard bounce, complaint, unsubscribe, by hand). */
export const TRACKED_DELIVERY_STATES = ['PENDING', 'SENT', 'DELIVERED', 'SOFT_BOUNCED', 'HARD_BOUNCED', 'REJECTED', 'FAILED', 'SUPPRESSED'] as const;
export type TrackedDeliveryState = (typeof TRACKED_DELIVERY_STATES)[number];

export const DELIVERY_EVIDENCE = ['smtp_accepted', 'api_accepted', 'provider_event', 'recipient_activity', 'delivery_report', 'mailbox_sent'] as const;
export type DeliveryEvidence = (typeof DELIVERY_EVIDENCE)[number];
export const DELIVERY_EVIDENCE_LABELS: Record<DeliveryEvidence, string> = {
  smtp_accepted: 'Your mail server accepted it. That is not proof it reached the inbox.',
  api_accepted: 'Gmail or Microsoft 365 accepted it for sending. That is not proof it reached the inbox.',
  provider_event: 'Your email provider reported it delivered.',
  recipient_activity: 'Delivered: the recipient opened, clicked or replied.',
  delivery_report: 'The receiving mail server sent a delivery report.',
  mailbox_sent: 'Found in your mailbox’s sent mail. It was sent outside SampForce, so opens and clicks cannot be tracked.',
};

/** The one status shown for an email: the 13 statuses of the brief. */
export const EMAIL_INSIGHT_STATUSES = [
  'pending',
  'suppressed',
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
  suppressed: 'Suppressed',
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
  suppressed: 'Not sent: the address is on the do-not-email list (hard bounce, spam complaint, unsubscribe or added by hand).',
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
  suppressed: 'warning',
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
    case 'SUPPRESSED':
      return 'suppressed';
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
  'suppressed',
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
  suppressed: 'Not sent: on the do-not-email list',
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
/** any = bounced or rejected; problem = everything that did not reach the recipient (bounces, rejections, failures, suppressed). */
export const INSIGHT_BOUNCE_FILTERS = ['any', 'hard', 'soft', 'rejected', 'failed', 'suppressed', 'problem'] as const;
/**
 * Reply state: awaiting = sent less than FOLLOW_UP_AFTER_DAYS ago without a reply; follow_up = older than that, reached the
 * recipient (not bounced), no reply.
 */
export const INSIGHT_REPLY_FILTERS = ['replied', 'not_replied', 'awaiting', 'follow_up'] as const;
export type InsightReplyFilter = (typeof INSIGHT_REPLY_FILTERS)[number];
export const FOLLOW_UP_AFTER_DAYS = 3;
/** The period buttons at the top of Email Insights. */
export const EMAIL_INSIGHT_PERIODS = ['today', 'yesterday', 'last7', 'last30', 'this_month', 'previous_month', 'custom'] as const;
export type EmailInsightPeriod = (typeof EMAIL_INSIGHT_PERIODS)[number];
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
  delivery: z.enum(TRACKED_DELIVERY_STATES).optional(),
  reply: z.enum(INSIGHT_REPLY_FILTERS).optional(),
  unsubscribed: z.enum(INSIGHT_YES_NO).optional(),
  spam: z.enum(INSIGHT_YES_NO).optional(),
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
  /** Alerts (in-app notifications to the sender, and for bounce-rate alerts also to people who manage marketing). */
  alertReplies: z.boolean().default(true),
  alertBounceRate: z.boolean().default(true),
  /** Percent of the last 24 hours' sent emails that bounced or were rejected; checked once at least 10 were sent. */
  bounceThreshold: z.number().min(1).max(50).default(5),
  alertComplaints: z.boolean().default(true),
  alertFailures: z.boolean().default(true),
  /** A tracked link clicked by what looks like a person (never for opens, which are too noisy). Off by default. */
  alertClicks: z.boolean().default(false),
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
  /** Not sent: the address was on the do-not-email list. Not part of `sent`. */
  suppressed: number;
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
  hardBounced: number;
  softBounced: number;
  rejected: number;
  failed: number;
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

/** What the Email Verifier (ADR 0110) knows about the distinct recipients of the period. */
export interface InsightVerification {
  recipients: number;
  valid: number;
  invalid: number;
  /** catch_all, risky, unknown and bounced verdicts. */
  risky: number;
  /** Never checked. */
  unchecked: number;
}

export interface EmailInsightsOverview {
  totals: InsightTotals;
  rates: InsightRates;
  /** The same length of time just before the chosen period, for the comparison on every card. */
  previous: { from: string; to: string; totals: InsightTotals; rates: InsightRates };
  range: { from: string; to: string };
  verification: InsightVerification;
  /** Every recorded likely open and click (one email can have many). */
  opensTotal: number;
  clicksTotal: number;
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
  /** For emails that did not reach the recipient: who stopped it and what to do (worked out by rules). */
  problem: InsightProblem | null;
  /** Sent outside SampForce (Outlook, Gmail): opens and clicks cannot be known. */
  untrackable: boolean;
}

export const PROBLEM_KINDS = ['hard_bounce', 'soft_bounce', 'rejected', 'failed', 'suppressed'] as const;
export type ProblemKind = (typeof PROBLEM_KINDS)[number];
export const PROBLEM_STOPPED_BY = ['sending_provider', 'receiving_server', 'internal_validation', 'suppression_rules'] as const;
export type ProblemStoppedBy = (typeof PROBLEM_STOPPED_BY)[number];
export const PROBLEM_STOPPED_BY_LABELS: Record<ProblemStoppedBy, string> = {
  sending_provider: 'Your sending provider',
  receiving_server: 'The receiving mail server',
  internal_validation: 'SampForce checks',
  suppression_rules: 'Do-not-email list',
};
export interface InsightProblem {
  kind: ProblemKind;
  stoppedBy: ProblemStoppedBy;
  /** SMTP status code when one was reported (550, 5.1.1...). */
  code: string | null;
  reason: string | null;
  recommendation: string;
}

/**
 * Rule-based advice for an email that did not reach the recipient. Fixed sentences (translated on the page); codes
 * follow RFC 3463 (5.1.x address, 5.2.2 mailbox full, 5.7.x policy).
 */
export function problemOf(e: { delivery: TrackedDeliveryState; bounceCode?: string | null; bounceReason?: string | null; failureReason?: string | null; source?: string }): InsightProblem | null {
  const code = e.bounceCode ?? null;
  const text = `${code ?? ''} ${e.bounceReason ?? ''} ${e.failureReason ?? ''}`.toLowerCase();
  const policy = /\b5\.7\.\d|spam|blocked|blacklist|block list|policy|reputation|spf|dkim|dmarc|not authori[sz]ed/.test(text);
  switch (e.delivery) {
    case 'HARD_BOUNCED':
      return {
        kind: 'hard_bounce', stoppedBy: 'receiving_server', code, reason: e.bounceReason ?? null,
        recommendation: /\b5\.1\.2|domain|host not found|no mx|nxdomain/.test(text)
          ? 'The domain does not accept email. Check the company website for the right address; the address is on the do-not-email list.'
          : 'The address does not exist. It is on the do-not-email list; find the person’s new address (Email Finder) before writing again.',
      };
    case 'SOFT_BOUNCED':
      return {
        kind: 'soft_bounce', stoppedBy: 'receiving_server', code, reason: e.bounceReason ?? null,
        recommendation: /\b[45]\.2\.2|full|quota|over ?quota/.test(text)
          ? 'The mailbox is full. Try again in a few days or reach the person another way.'
          : 'A temporary problem at the receiving side. Try again later; it is not on the do-not-email list.',
      };
    case 'REJECTED':
      return {
        kind: 'rejected', stoppedBy: e.failureReason || /your mail server|relay|authentication|sender/.test(text) ? 'sending_provider' : 'receiving_server', code, reason: e.bounceReason ?? e.failureReason ?? null,
        recommendation: policy
          ? 'Refused for policy or spam reasons. Check SPF, DKIM and DMARC under Deliverability and avoid link-heavy or salesy wording.'
          : 'Refused by a mail server. Check the address in the Email Verifier and the reason shown before trying again.',
      };
    case 'FAILED':
      return {
        kind: 'failed', stoppedBy: /suppress|do-not-email/.test(text) ? 'suppression_rules' : /invalid|not valid|address/.test(text) && !/server|smtp|sign-in|auth/.test(text) ? 'internal_validation' : 'sending_provider', code, reason: e.failureReason ?? null,
        recommendation: /sign-in|expired|reauth|reconnect|auth/.test(text)
          ? 'Your mailbox sign-in expired. Reconnect it in Integrations or Communication Settings, then send again.'
          : 'SampForce could not hand the email to your mail server. Check the sending account in Communication Settings, then send again.',
      };
    case 'SUPPRESSED':
      return { kind: 'suppressed', stoppedBy: 'suppression_rules', code: null, reason: e.failureReason ?? null, recommendation: 'The address is on the do-not-email list. Remove it under Suppression only if the person asked to hear from you again.' };
    default:
      return null;
  }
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

// ───────────── Campaign detail, replies, suppression, deliverability (2026-12-09 upgrade) ─────────────

export interface InsightCampaignDetail {
  campaign: InsightCampaignRow;
  /** From the email campaign (ADR 0132) or marketing campaign record, when there is one. */
  createdAt: string | null;
  ownerName: string | null;
  audience: string | null;
  recipients: number | null;
  status: string | null;
  trend: InsightTrendPoint[];
  companies: InsightCompanyRow[];
}

/** One message of the conversation with a recipient, from the synced mailbox. */
export interface InsightConversationMessage {
  id: string;
  direction: 'INBOUND' | 'OUTBOUND';
  from: string;
  to: string[];
  subject: string;
  snippet: string | null;
  sentAt: string;
}

export interface InsightConversation {
  email: TrackedEmailRow;
  messages: InsightConversationMessage[];
}

/** An inbound message that looks like a reply but could not be matched to an email with confidence. */
export interface UnmatchedReplyRow {
  id: string;
  fromAddress: string;
  fromName: string | null;
  subject: string;
  snippet: string | null;
  receivedAt: string;
  mailbox: string;
  /** Tracked emails it might answer, best first. */
  candidates: { id: string; toAddress: string; toName: string | null; companyName: string; subject: string; sentAt: string | null }[];
}
export const unmatchedAssignSchema = z.object({ emailId: z.string().uuid() });
export type UnmatchedAssignInput = z.infer<typeof unmatchedAssignSchema>;

export const SUPPRESSION_REASON_LABELS: Record<SuppressionReason, string> = {
  UNSUBSCRIBED: 'Unsubscribed',
  BOUNCED: 'Hard bounce',
  COMPLAINED: 'Spam complaint',
  MANUAL: 'Added by hand',
};
export interface InsightSuppressionRow {
  email: string;
  reason: SuppressionReason;
  note: string | null;
  createdAt: string;
  createdByName: string | null;
  /** The tracked email that caused it, when automatic. */
  emailId: string | null;
  companyName: string | null;
}
export const suppressionQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  reason: z.enum(SUPPRESSION_REASONS).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(10).max(200).default(50),
});
export type SuppressionQuery = z.infer<typeof suppressionQuerySchema>;
export const suppressionAddSchema = z.object({
  emails: z.array(z.string().trim().toLowerCase().email().max(254)).min(1).max(500),
  note: z.string().trim().max(300).optional(),
});
export type SuppressionAddInput = z.infer<typeof suppressionAddSchema>;

export const DNS_CHECK_STATES = ['pass', 'warn', 'fail', 'unknown'] as const;
export type DnsCheckState = (typeof DNS_CHECK_STATES)[number];
export interface DnsCheck {
  state: DnsCheckState;
  /** The record found (trimmed), or null. */
  record: string | null;
  /** A fixed sentence that explains the state. */
  note: string;
}
export interface SenderDomainHealth {
  domain: string;
  addresses: string[];
  mx: DnsCheck;
  spf: DnsCheck;
  dkim: DnsCheck & { selectors: string[] };
  dmarc: DnsCheck;
  sent: number;
  bounceRate: number;
  rejectRate: number;
  complaintRate: number;
  checkedAt: string;
}
export interface SendingAccountHealth {
  id: string;
  kind: 'smtp' | 'google' | 'microsoft';
  name: string;
  address: string;
  status: string;
  /** Whether bounces and replies to this account can be read (a connected Gmail / Microsoft 365 mailbox for it). */
  readsReplies: boolean;
  lastSyncAt: string | null;
  lastError: string | null;
}
export interface DeliverabilityAlert {
  key: string;
  tone: InsightTone;
  title: string;
  detail: string;
  link?: string;
}
export interface EmailDeliverability {
  domains: SenderDomainHealth[];
  accounts: SendingAccountHealth[];
  totals: InsightTotals;
  rates: InsightRates;
  suppressed: number;
  trend: InsightTrendPoint[];
  alerts: DeliverabilityAlert[];
  recommendations: string[];
  /** Inbox or junk placement cannot be known from sending alone. */
  placementKnown: false;
}

export const INSIGHT_EXPORT_FORMATS = ['csv', 'xlsx', 'pdf'] as const;
export type InsightExportFormat = (typeof INSIGHT_EXPORT_FORMATS)[number];
export const INSIGHT_EXPORT_VIEWS = ['emails', 'campaigns', 'companies', 'bounces', 'summary'] as const;
export type InsightExportView = (typeof INSIGHT_EXPORT_VIEWS)[number];
export const emailInsightsExportQuerySchema = emailInsightsFilterSchema.extend({
  format: z.enum(INSIGHT_EXPORT_FORMATS).default('csv'),
  view: z.enum(INSIGHT_EXPORT_VIEWS).default('emails'),
});
export type EmailInsightsExportQuery = z.infer<typeof emailInsightsExportQuerySchema>;
