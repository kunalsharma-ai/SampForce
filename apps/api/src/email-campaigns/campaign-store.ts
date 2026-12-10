import type { EmailCampaign, EmailCampaignRecipient, TenantTx } from '@dealflow/database';
import {
  EMAIL_CAMPAIGN_DEFAULTS,
  type EmailCampaignBatchRow,
  type EmailCampaignCounts,
  type EmailCampaignDefaults,
  emailCampaignDefaultsSchema,
  type EmailCampaignEmailRow,
  type EmailCampaignEventType,
  type EmailCampaignPlanInput,
  type EmailCampaignRow,
  type EmailCampaignSafety,
  type EmailCampaignSkipReason,
  type EmailCampaignSentVia,
  type EmailInsightStatus,
  type PlanInput,
} from '@dealflow/types';

/** Statuses of an email that has not been sent and still may be. */
export const UNSENT = ['DRAFT', 'SCHEDULED', 'RETRY', 'PAUSED'] as const;
/** Due for the worker. */
export const DUE = ['SCHEDULED', 'RETRY'] as const;

export async function loadDefaults(tx: TenantTx, tenantId: string): Promise<EmailCampaignDefaults> {
  const row = await tx.emailCampaignSettings.findUnique({ where: { tenantId } });
  const merged = { ...EMAIL_CAMPAIGN_DEFAULTS, ...((row?.defaults as Partial<EmailCampaignDefaults> | null) ?? {}) };
  merged.safety = { ...EMAIL_CAMPAIGN_DEFAULTS.safety, ...((row?.defaults as Partial<EmailCampaignDefaults> | null)?.safety ?? {}) };
  merged.notify = { ...EMAIL_CAMPAIGN_DEFAULTS.notify, ...((row?.defaults as Partial<EmailCampaignDefaults> | null)?.notify ?? {}) };
  const parsed = emailCampaignDefaultsSchema.safeParse(merged);
  return parsed.success ? parsed.data : EMAIL_CAMPAIGN_DEFAULTS;
}

export const planOf = (c: Pick<EmailCampaign, 'plan'>) => c.plan as unknown as EmailCampaignPlanInput;
export const safetyOf = (c: Pick<EmailCampaign, 'safety'>) => c.safety as unknown as EmailCampaignSafety;

/** The planner's input for `count` emails of a campaign, with the organisation's holidays. */
export function planInput(plan: EmailCampaignPlanInput, count: number, holidays: string[] = []): PlanInput {
  return { ...plan, count, skipDates: [...new Set([...(plan.skipDates ?? []), ...holidays])] };
}

export async function addEvent(
  tx: TenantTx,
  e: { tenantId: string; campaignId: string; type: EmailCampaignEventType; recipientId?: string | null; batchNo?: number | null; actorId?: string | null; detail?: string | null; at?: Date },
): Promise<void> {
  await tx.emailCampaignEvent.create({
    data: {
      tenantId: e.tenantId, campaignId: e.campaignId, type: e.type, recipientId: e.recipientId ?? null, batchNo: e.batchNo ?? null, actorId: e.actorId ?? null,
      detail: e.detail?.slice(0, 1000) ?? null, ...(e.at ? { at: e.at } : {}),
    },
  });
}

/** What Email Insights knows about each tracked email, by id. */
export interface Outcome {
  status: EmailInsightStatus;
  delivery: string;
  repliedAt: Date | null;
}

export async function outcomes(tx: TenantTx, tenantId: string, ids: (string | null)[]): Promise<Map<string, Outcome>> {
  const list = [...new Set(ids.filter((v): v is string => !!v))];
  if (!list.length) return new Map();
  const rows = await tx.trackedEmail.findMany({ where: { tenantId, id: { in: list } }, select: { id: true, status: true, delivery: true, repliedAt: true } });
  return new Map(rows.map((r) => [r.id, { status: r.status as EmailInsightStatus, delivery: r.delivery, repliedAt: r.repliedAt }]));
}

export const isBounced = (o: Outcome | undefined) => !!o && ['HARD_BOUNCED', 'SOFT_BOUNCED', 'REJECTED'].includes(o.delivery);
export const isDelivered = (o: Outcome | undefined) => !!o && o.delivery === 'DELIVERED';
export const isOpened = (o: Outcome | undefined) => !!o && ['opened', 'clicked', 'replied'].includes(o.status);

export function emptyCounts(): EmailCampaignCounts {
  return { total: 0, scheduled: 0, processing: 0, sent: 0, delivered: 0, bounced: 0, failed: 0, retry: 0, paused: 0, cancelled: 0, skipped: 0, review: 0, replied: 0, opened: 0 };
}

type CountRow = Pick<EmailCampaignRecipient, 'status' | 'trackedEmailId' | 'repliedAt'>;

export function countRows(rows: CountRow[], out: Map<string, Outcome>): EmailCampaignCounts {
  const c = emptyCounts();
  for (const r of rows) {
    c.total++;
    const o = r.trackedEmailId ? out.get(r.trackedEmailId) : undefined;
    switch (r.status) {
      case 'DRAFT':
      case 'SCHEDULED':
        c.scheduled++;
        break;
      case 'PROCESSING':
        c.processing++;
        break;
      case 'SENT':
        c.sent++;
        if (isDelivered(o)) c.delivered++;
        if (isBounced(o)) c.bounced++;
        if (isOpened(o)) c.opened++;
        if (r.repliedAt || o?.repliedAt) c.replied++;
        break;
      case 'RETRY':
        c.retry++;
        break;
      case 'FAILED':
        c.failed++;
        break;
      case 'PAUSED':
        c.paused++;
        break;
      case 'CANCELLED':
        c.cancelled++;
        break;
      case 'SKIPPED':
        c.skipped++;
        break;
      case 'REVIEW':
        c.review++;
        break;
    }
  }
  return c;
}

export function batchRows(c: Pick<EmailCampaign, 'pausedBatches' | 'status'>, rows: (CountRow & Pick<EmailCampaignRecipient, 'batchNo' | 'scheduledAt' | 'sentAt'>)[], out: Map<string, Outcome>): EmailCampaignBatchRow[] {
  const byBatch = new Map<number, typeof rows>();
  for (const r of rows) {
    if (r.status === 'SKIPPED') continue;
    byBatch.set(r.batchNo, [...(byBatch.get(r.batchNo) ?? []), r]);
  }
  return [...byBatch.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([no, list]) => {
      const k = countRows(list, out);
      const times = list.map((r) => (r.sentAt ?? r.scheduledAt)?.getTime()).filter((v): v is number => v !== undefined);
      const paused = c.pausedBatches.includes(no);
      const left = k.scheduled + k.retry + k.processing + k.paused;
      const done = k.sent + k.failed + k.review;
      const state: EmailCampaignBatchRow['state'] =
        left === 0 && done === 0 && k.cancelled > 0 ? 'CANCELLED' : left === 0 ? 'DONE' : paused || c.status === 'PAUSED' ? 'PAUSED' : done > 0 || k.processing > 0 ? 'IN_PROGRESS' : 'SCHEDULED';
      return {
        no,
        size: list.length,
        firstAt: times.length ? new Date(Math.min(...times)).toISOString() : null,
        lastAt: times.length ? new Date(Math.max(...times)).toISOString() : null,
        paused,
        state,
        counts: { scheduled: k.scheduled + k.paused, sent: k.sent, failed: k.failed, bounced: k.bounced, replied: k.replied, cancelled: k.cancelled, retry: k.retry, review: k.review },
      };
    });
}

export function emailRow(
  r: EmailCampaignRecipient,
  campaign: { id: string; name: string },
  out: Map<string, Outcome>,
): EmailCampaignEmailRow {
  const o = r.trackedEmailId ? out.get(r.trackedEmailId) : undefined;
  return {
    id: r.id,
    campaign,
    contactId: r.contactId,
    name: r.name,
    email: r.email,
    designation: r.designation,
    company: r.companyId ? { id: r.companyId, name: r.companyName ?? '' } : null,
    batchNo: r.batchNo,
    position: r.position,
    status: r.status as EmailCampaignEmailRow['status'],
    skipReason: (r.skipReason as EmailCampaignSkipReason | null) ?? null,
    scheduledAt: r.scheduledAt?.toISOString() ?? null,
    sentAt: r.sentAt?.toISOString() ?? null,
    sentVia: (r.sentVia as EmailCampaignSentVia | null) ?? null,
    attempts: r.attempts,
    lastError: r.lastError,
    messageId: r.messageId,
    outcome: o?.status ?? null,
    repliedAt: (r.repliedAt ?? o?.repliedAt)?.toISOString() ?? null,
  };
}

export function campaignRow(
  c: EmailCampaign,
  extra: { owner: { id: string; name: string } | null; accountName: string | null; counts: EmailCampaignCounts; firstAt: Date | null; nextAt: Date | null; completesAt: Date | null; companies: number },
): EmailCampaignRow {
  return {
    id: c.id,
    name: c.name,
    description: c.description,
    objective: c.objective,
    category: c.category,
    priority: c.priority as EmailCampaignRow['priority'],
    owner: extra.owner,
    status: c.status as EmailCampaignRow['status'],
    method: c.method as EmailCampaignRow['method'],
    sender: { address: c.senderAddress, provider: c.senderProvider, accountName: extra.accountName },
    replyTo: c.replyTo,
    subject: c.subject,
    body: c.body,
    templateId: c.templateId,
    plan: planOf(c),
    safety: safetyOf(c),
    pausedBatches: c.pausedBatches,
    pauseReason: c.pauseReason,
    launchedAt: c.launchedAt?.toISOString() ?? null,
    completedAt: c.completedAt?.toISOString() ?? null,
    createdAt: c.createdAt.toISOString(),
    firstAt: extra.firstAt?.toISOString() ?? null,
    nextAt: extra.nextAt?.toISOString() ?? null,
    completesAt: extra.completesAt?.toISOString() ?? null,
    counts: extra.counts,
    companies: extra.companies,
  };
}
