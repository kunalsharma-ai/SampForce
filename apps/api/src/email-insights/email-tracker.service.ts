import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { createHmac, randomUUID } from 'node:crypto';
import type { IntegrationConnection, TenantTx, TrackedEmail } from '@dealflow/database';
import {
  emailInsightStatus,
  type DeliveryEvidence,
  type EventCertainty,
  type EventSource,
  type TrackedDeliveryState,
  type TrackedEmailSource,
  type TrackedEventType,
} from '@dealflow/types';
import { API_ENV, type ApiEnv } from '../common/env';
import { PrismaService } from '../common/prisma.service';
import { IntegrationsService } from '../integrations/integrations.service';
import type { ProviderEmail } from '../integrations/providers';
import { TrackingSigner } from '../sequences/tracking';
import { errorMessage } from '../worker/queue';
import { classifyHit } from './classify';
import { isAutoReply, looksLikeDsn, parseDsn, type DsnResult } from './dsn';

const DAY = 86_400_000;
const notDeleted = { OR: [{ deletedAt: null }, { deletedAt: { isSet: false } }] };

export interface TrackRecipient {
  address: string;
  type?: 'to' | 'cc' | 'bcc';
}

export interface TrackRequest {
  senderId: string;
  connectionId: string | null;
  senderAddress: string;
  source: TrackedEmailSource;
  recipients: TrackRecipient[];
  subject: string;
  /** The CRM record the sender chose, when the email has one recipient. */
  contactId?: string | null;
  leadId?: string | null;
  templateId?: string | null;
  campaignId?: string | null;
  /** An email campaign's name (ADR 0132), shown in reports when there is no marketing campaign to read it from. */
  campaignName?: string | null;
  sequence?: { id: string; name: string; messageId: string; stepLabel?: string | null } | null;
  /** Sequences decide tracking themselves; everything else follows the workspace settings. */
  tracking?: { opens: boolean; clicks: boolean };
}

export interface PreparedTracking {
  tenantId: string;
  groupId: string;
  ids: string[];
  /** The email whose token goes into the open image and links. */
  primaryId: string;
  token: string;
  trackOpens: boolean;
  trackClicks: boolean;
  source: TrackedEmailSource;
}

export interface HitRequest {
  userAgent?: string | null;
  method?: string;
  purpose?: string | null;
}

interface EventInput {
  type: TrackedEventType;
  certainty: EventCertainty;
  source: EventSource;
  reason?: string | null;
  detail?: string | null;
  url?: string | null;
  at?: Date;
}

/**
 * Email Insights tracking (ADR 0115). Every email SampForce sends gets one TrackedEmail per recipient before it goes
 * out, and everything learned afterwards (acceptance, bounces, opens, clicks, replies, unsubscribes) is recorded as
 * events on it. Sequences keep their own open image and links (ADR 0014); their events are mirrored here.
 */
@Injectable()
export class EmailTracker implements OnModuleInit {
  private readonly log = new Logger(EmailTracker.name);
  readonly signer: TrackingSigner;
  readonly baseUrl: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly integrations: IntegrationsService,
    @Inject(API_ENV) env: ApiEnv,
  ) {
    const secret = env.TRACKING_SECRET ?? createHmac('sha256', env.JWT_ACCESS_SECRET).update('dealflow-tracking-secret').digest('hex');
    this.baseUrl = (env.TRACKING_BASE_URL ?? env.PUBLIC_WEB_URL).replace(/\/+$/, '');
    this.signer = new TrackingSigner(secret, this.baseUrl, 'sampforce-insights-v1');
  }

  onModuleInit(): void {
    this.integrations.onInbound((tx, conn, messages) => this.inbound(tx, conn, messages));
  }

  openUrl(token: string): string {
    return `${this.baseUrl}/api/v1/t/m/o/${token}.gif`;
  }

  clickUrl(token: string, url: string): string {
    return `${this.baseUrl}/api/v1/t/m/c/${token}?u=${encodeURIComponent(url)}&s=${this.signer.urlSignature(token, url)}`;
  }

  // ───────────── Before and after sending ─────────────

  /**
   * Creates the tracked emails, one per recipient, before the email is sent. Returns null when nothing is tracked
   * (only colleagues, or no recipients). Never throws: tracking must not stop an email from going out.
   */
  async prepare(tenantId: string, req: TrackRequest): Promise<PreparedTracking | null> {
    try {
      return await this.prisma.run({ tenantId }, (tx) => this.prepareIn(tx, tenantId, req));
    } catch (err) {
      this.log.warn({ err: errorMessage(err) }, 'could not prepare email tracking');
      return null;
    }
  }

  private async prepareIn(tx: TenantTx, tenantId: string, req: TrackRequest): Promise<PreparedTracking | null> {
    const settings = await tx.emailTrackingSettings.findUnique({ where: { tenantId } });
    const skipInternal = settings?.skipInternal ?? true;
    const senderDomain = domainOf(req.senderAddress);
    const seen = new Set<string>();
    const recipients = req.recipients
      .map((r) => ({ address: r.address.trim().toLowerCase(), type: r.type ?? 'to' }))
      .filter((r) => r.address.includes('@') && !seen.has(r.address) && seen.add(r.address))
      .filter((r) => !(skipInternal && senderDomain && domainOf(r.address) === senderDomain));
    if (!recipients.length) return null;

    const people = await resolvePeople(tx, tenantId, recipients.map((r) => r.address), recipients.length === 1 ? { contactId: req.contactId ?? null, leadId: req.leadId ?? null } : null);
    let templateName: string | null = null;
    let campaignId = req.campaignId ?? null;
    if (req.templateId) {
      const t = await tx.emailTemplate.findFirst({ where: { id: req.templateId, tenantId }, select: { name: true, campaignId: true } });
      templateName = t?.name ?? null;
      campaignId ??= t?.campaignId ?? null;
    }
    const campaignName = req.campaignName ?? (campaignId ? ((await tx.campaign.findFirst({ where: { id: campaignId, tenantId }, select: { name: true } }))?.name ?? null) : null);

    const trackOpens = req.tracking ? req.tracking.opens : (settings?.trackOpens ?? true);
    const trackClicks = req.tracking ? req.tracking.clicks : (settings?.trackClicks ?? true);
    const shared = recipients.length > 1;
    const groupId = randomUUID();
    const ids: string[] = [];
    for (const r of recipients) {
      const p = people.get(r.address);
      const domain = domainOf(r.address) ?? 'unknown';
      const row = await tx.trackedEmail.create({
        data: {
          tenantId,
          senderId: req.senderId,
          connectionId: req.connectionId,
          senderAddress: req.senderAddress.toLowerCase(),
          source: req.source,
          groupId,
          recipientType: r.type,
          toAddress: r.address,
          toDomain: domain,
          toName: p?.name ?? null,
          designation: p?.designation ?? null,
          contactId: p?.contactId ?? null,
          leadId: p?.leadId ?? null,
          companyId: p?.companyId ?? null,
          companyKey: p?.companyId ?? `domain:${domain}`,
          companyName: p?.companyName ?? (FREE_MAIL.has(domain) ? `Personal addresses (${domain})` : domain),
          subject: req.subject.slice(0, 500) || '(no subject)',
          campaignId,
          campaignName,
          sequenceId: req.sequence?.id ?? null,
          sequenceName: req.sequence?.name ?? null,
          sequenceMessageId: req.sequence?.messageId ?? null,
          stepLabel: req.sequence?.stepLabel ?? null,
          templateId: req.templateId ?? null,
          templateName,
          trackOpens,
          trackClicks,
          sharedTracking: shared && (trackOpens || trackClicks),
          status: 'pending',
          delivery: 'PENDING',
        },
      });
      ids.push(row.id);
    }
    const primaryId = ids[0]!;
    return { tenantId, groupId, ids, primaryId, token: this.signer.token(tenantId, primaryId), trackOpens, trackClicks, source: req.source };
  }

  /** After the sender's mail server or Gmail / Microsoft accepted the email. */
  async sent(
    p: PreparedTracking | null,
    info: { evidence: Extract<DeliveryEvidence, 'smtp_accepted' | 'api_accepted'>; providerMessageId?: string | null; threadKey?: string | null; emailMessageId?: string | null; response?: string | null; rejected?: string[] },
  ): Promise<void> {
    if (!p) return;
    const rejected = new Set((info.rejected ?? []).map((a) => a.toLowerCase()));
    await this.safely(p.tenantId, async (tx) => {
      const now = new Date();
      const rows = await tx.trackedEmail.findMany({ where: { tenantId: p.tenantId, groupId: p.groupId } });
      for (const row of rows) {
        const refused = rejected.has(row.toAddress);
        await this.change(tx, row, {
          delivery: refused ? 'REJECTED' : 'SENT',
          deliveryEvidence: refused ? null : info.evidence,
          sentAt: now,
          providerMessageId: info.providerMessageId ?? null,
          threadKey: info.threadKey?.toLowerCase() ?? null,
          emailMessageId: info.emailMessageId ?? null,
          serverResponse: info.response?.slice(0, 500) ?? null,
          ...(refused ? { bouncedAt: now, bounceReason: 'Your mail server refused this recipient.' } : {}),
        }, [
          { type: 'sent', certainty: 'verified', source: 'system', at: now },
          refused
            ? { type: 'rejected', certainty: 'verified', source: 'smtp', detail: info.response ?? 'Your mail server refused this recipient.', at: now }
            : { type: 'accepted', certainty: 'verified', source: info.evidence === 'smtp_accepted' ? 'smtp' : 'api', detail: info.response ?? null, at: now },
        ]);
      }
    });
  }

  /** Links the CRM email log row after it is stored (one-off and sequence emails). */
  async linkEmailMessage(p: PreparedTracking | null, emailMessageId: string): Promise<void> {
    if (!p) return;
    await this.safely(p.tenantId, (tx) => tx.trackedEmail.updateMany({ where: { tenantId: p.tenantId, groupId: p.groupId }, data: { emailMessageId } }));
  }

  /** Sending failed before any server accepted it. */
  async failed(p: PreparedTracking | null, reason: string): Promise<void> {
    if (!p) return;
    await this.safely(p.tenantId, async (tx) => {
      const rows = await tx.trackedEmail.findMany({ where: { tenantId: p.tenantId, groupId: p.groupId } });
      for (const row of rows) await this.change(tx, row, { delivery: 'FAILED', failureReason: reason.slice(0, 500) }, [{ type: 'failed', certainty: 'verified', source: 'system', detail: reason.slice(0, 500) }]);
    });
  }

  /** A sequence send that will be retried: drop its rows, as the sequence drops its message. */
  async discard(p: PreparedTracking | null): Promise<void> {
    if (!p) return;
    await this.safely(p.tenantId, (tx) => tx.trackedEmail.deleteMany({ where: { tenantId: p.tenantId, groupId: p.groupId } }));
  }

  // ───────────── Opens, clicks, unsubscribes ─────────────

  /** A request for the open image or a tracked link of an email sent through Email Insights. */
  async hit(token: string, kind: 'open' | 'click', req: HitRequest, url?: string): Promise<boolean> {
    const t = this.signer.verify(token);
    if (!t) return false;
    await this.safely(t.tenantId, async (tx) => {
      const row = await tx.trackedEmail.findFirst({ where: { id: t.messageId, tenantId: t.tenantId } });
      if (row) await this.recordHit(tx, row, kind, req, url);
    });
    return true;
  }

  /** The same for a sequence email, found by its sequence message (ADR 0014 tokens). */
  async sequenceHit(tenantId: string, sequenceMessageId: string, kind: 'open' | 'click' | 'unsubscribe', req: HitRequest, url?: string): Promise<void> {
    await this.safely(tenantId, async (tx) => {
      const row = await tx.trackedEmail.findFirst({ where: { tenantId, sequenceMessageId } });
      if (!row) return;
      if (kind === 'unsubscribe') {
        if (!row.unsubscribedAt) await this.change(tx, row, { unsubscribedAt: new Date() }, [{ type: 'unsubscribed', certainty: 'verified', source: 'link' }]);
        return;
      }
      await this.recordHit(tx, row, kind, req, url);
    });
  }

  private async recordHit(tx: TenantTx, row: TrackedEmail, kind: 'open' | 'click', req: HitRequest, url?: string): Promise<void> {
    const now = new Date();
    const c = classifyHit({
      kind,
      userAgent: req.userAgent,
      method: req.method,
      purpose: req.purpose,
      sentAt: row.sentAt ?? row.queuedAt,
      now,
      lastClickAt: row.lastClickedAt,
      lastClickUrl: kind === 'click' ? await this.lastClickUrl(tx, row.id) : null,
      url: url ?? null,
    });
    // Everyone on a multi-recipient email shares its token, so nobody in particular opened it.
    const targets = row.sharedTracking ? await tx.trackedEmail.findMany({ where: { tenantId: row.tenantId, groupId: row.groupId } }) : [row];
    const uncertain = row.sharedTracking || c.certainty === 'uncertain';
    const reason = row.sharedTracking ? 'shared' : c.reason;
    for (const r of targets) {
      const event: EventInput = {
        type: kind === 'open' ? 'opened' : 'clicked',
        certainty: uncertain ? 'uncertain' : 'likely',
        source: kind === 'open' ? 'pixel' : 'link',
        reason,
        detail: c.proxy === 'gmail' ? 'Through Gmail’s image proxy: later opens may not be seen.' : c.proxy === 'yahoo' ? 'Through Yahoo Mail’s image proxy.' : null,
        url: url?.slice(0, 2000) ?? null,
        at: now,
      };
      if (kind === 'open') {
        await this.change(
          tx,
          r,
          uncertain
            ? { uncertainOpenCount: r.uncertainOpenCount + 1, firstUncertainOpenAt: r.firstUncertainOpenAt ?? now }
            : { openCount: r.openCount + 1, firstOpenedAt: r.firstOpenedAt ?? now, lastOpenedAt: now, ...deliveredBy(r, now) },
          [event],
        );
      } else {
        await this.change(
          tx,
          r,
          uncertain
            ? { uncertainClickCount: r.uncertainClickCount + 1, lastClickedAt: now }
            : { clickCount: r.clickCount + 1, firstClickedAt: r.firstClickedAt ?? now, lastClickedAt: now, ...deliveredBy(r, now) },
          [event],
        );
      }
    }
  }

  private async lastClickUrl(tx: TenantTx, emailId: string): Promise<string | null> {
    const e = await tx.trackedEmailEvent.findFirst({ where: { emailId, type: 'clicked' }, orderBy: { at: 'desc' }, select: { url: true } });
    return e?.url ?? null;
  }

  // ───────────── Replies and bounces from the synced mailbox ─────────────

  private async inbound(tx: TenantTx, conn: IntegrationConnection, messages: ProviderEmail[]): Promise<void | (() => Promise<void>)> {
    const work: { emailId: string; dsn?: DsnResult; reply?: { at: Date; auto: boolean; subject: string } }[] = [];
    for (const m of messages) {
      if (m.outbound) continue;
      if (looksLikeDsn(m.from, m.subject)) {
        const dsn = parseDsn(`${m.bodyText ?? ''}\n${m.snippet ?? ''}`, m.subject);
        const since = new Date(m.sentAt.getTime() - 14 * DAY);
        let hits: TrackedEmail[] = [];
        if (dsn.originalMessageId) {
          hits = await tx.trackedEmail.findMany({ where: { tenantId: conn.tenantId, providerMessageId: { in: [dsn.originalMessageId, `<${dsn.originalMessageId}>`] }, ...(dsn.recipients.length ? { toAddress: { in: dsn.recipients } } : {}) } });
        }
        if (!hits.length && dsn.recipients.length) {
          const recipients = dsn.recipients.filter((a) => a !== conn.accountEmail.toLowerCase());
          for (const address of recipients) {
            const hit = await tx.trackedEmail.findFirst({ where: { tenantId: conn.tenantId, senderId: conn.userId, toAddress: address, queuedAt: { gte: since, lte: m.sentAt } }, orderBy: { queuedAt: 'desc' } });
            if (hit) hits.push(hit);
          }
        }
        for (const h of hits) work.push({ emailId: h.id, dsn });
        continue;
      }
      const from = m.from.toLowerCase();
      const window = { gte: new Date(m.sentAt.getTime() - 90 * DAY), lte: m.sentAt };
      let hit: TrackedEmail | null = null;
      if (m.threadId) {
        hit = await tx.trackedEmail.findFirst({ where: { tenantId: conn.tenantId, senderId: conn.userId, threadKey: m.threadId.toLowerCase(), toAddress: from }, orderBy: { queuedAt: 'desc' } });
      }
      hit ??= await tx.trackedEmail.findFirst({ where: { tenantId: conn.tenantId, senderId: conn.userId, toAddress: from, queuedAt: window }, orderBy: { queuedAt: 'desc' } });
      if (hit) work.push({ emailId: hit.id, reply: { at: m.sentAt, auto: isAutoReply(m.subject), subject: m.subject } });
    }
    if (!work.length) return;
    return async () => {
      for (const w of work) {
        await this.safely(conn.tenantId, async (t) => {
          const row = await t.trackedEmail.findFirst({ where: { id: w.emailId, tenantId: conn.tenantId } });
          if (!row) return;
          if (w.dsn) await this.applyDsn(t, row, w.dsn);
          if (w.reply) await this.applyReply(t, row, w.reply);
        });
      }
    };
  }

  private async applyDsn(tx: TenantTx, row: TrackedEmail, dsn: DsnResult): Promise<void> {
    const now = new Date();
    const detail = [dsn.code, dsn.reason].filter(Boolean).join(' ').slice(0, 500) || null;
    if (dsn.kind === 'delivered') {
      if (row.delivery === 'DELIVERED') return;
      await this.change(tx, row, { delivery: 'DELIVERED', deliveryEvidence: 'delivery_report', deliveredAt: now }, [{ type: 'delivered', certainty: 'verified', source: 'mailbox', detail }]);
      return;
    }
    if (dsn.kind === 'delayed') {
      await this.change(tx, row, {}, [{ type: 'deferred', certainty: 'verified', source: 'mailbox', reason: dsn.code, detail }]);
      return;
    }
    // A person already acted on it, so a late report cannot undo that; keep it on the timeline only.
    const engaged = row.openCount > 0 || row.clickCount > 0 || !!row.repliedAt;
    const delivery: TrackedDeliveryState = dsn.kind === 'rejected' ? 'REJECTED' : dsn.kind === 'hard_bounce' ? 'HARD_BOUNCED' : 'SOFT_BOUNCED';
    const type: TrackedEventType = dsn.kind === 'rejected' ? 'rejected' : dsn.kind === 'hard_bounce' ? 'hard_bounce' : 'soft_bounce';
    const worse = !engaged && !(row.delivery === 'HARD_BOUNCED' || row.delivery === 'REJECTED');
    await this.change(
      tx,
      row,
      worse ? { delivery, bouncedAt: row.bouncedAt ?? now, bounceCode: dsn.code, bounceReason: dsn.reason, deliveryEvidence: null } : {},
      [{ type, certainty: 'verified', source: 'mailbox', reason: dsn.code, detail }],
    );
  }

  private async applyReply(tx: TenantTx, row: TrackedEmail, reply: { at: Date; auto: boolean; subject: string }): Promise<void> {
    const at = reply.at;
    if (reply.auto) {
      await this.change(tx, row, deliveredBy(row, at), [{ type: 'auto_reply', certainty: 'verified', source: 'mailbox', detail: reply.subject.slice(0, 200), at }]);
      return;
    }
    await this.change(tx, row, { repliedAt: row.repliedAt ?? at, replyCount: row.replyCount + 1, ...deliveredBy(row, at) }, [{ type: 'replied', certainty: 'verified', source: 'mailbox', detail: reply.subject.slice(0, 200), at }]);
  }

  // ───────────── Shared ─────────────

  /** Applies a change and its events, and keeps the headline status in step. */
  private async change(tx: TenantTx, row: TrackedEmail, patch: Partial<TrackedEmail>, events: EventInput[]): Promise<void> {
    const next = { ...row, ...patch } as TrackedEmail;
    const status = emailInsightStatus({ ...next, delivery: next.delivery as TrackedDeliveryState });
    await tx.trackedEmail.update({ where: { id: row.id }, data: { ...stripIds(patch), status } });
    for (const e of events) {
      await tx.trackedEmailEvent.create({
        data: { tenantId: row.tenantId, emailId: row.id, type: e.type, at: e.at ?? new Date(), certainty: e.certainty, source: e.source, reason: e.reason ?? null, detail: e.detail ?? null, url: e.url ?? null },
      });
    }
    Object.assign(row, patch, { status });
  }

  private async safely<T>(tenantId: string, fn: (tx: TenantTx) => Promise<T>): Promise<T | undefined> {
    try {
      return await this.prisma.run({ tenantId }, fn);
    } catch (err) {
      this.log.warn({ err: errorMessage(err) }, 'email tracking update failed');
      return undefined;
    }
  }
}

/** Recipient activity proves the email arrived, unless a stronger fact (a bounce) says otherwise. */
function deliveredBy(row: TrackedEmail, at: Date): Partial<TrackedEmail> {
  if (row.delivery === 'SENT' || row.delivery === 'PENDING' || row.delivery === 'SOFT_BOUNCED') {
    return { delivery: 'DELIVERED', deliveryEvidence: 'recipient_activity', deliveredAt: row.deliveredAt ?? at };
  }
  return {};
}

function stripIds(patch: Partial<TrackedEmail>): Partial<TrackedEmail> {
  const { id: _id, tenantId: _t, createdAt: _c, updatedAt: _u, ...rest } = patch as TrackedEmail;
  return rest;
}

export function domainOf(address: string): string | null {
  const at = address.lastIndexOf('@');
  return at > 0 ? address.slice(at + 1).toLowerCase() : null;
}

interface ResolvedPerson {
  name: string | null;
  designation: string | null;
  contactId: string | null;
  leadId: string | null;
  companyId: string | null;
  companyName: string | null;
}

/**
 * Finds each address in the CRM: an employee (contact) first, then an inbound contact (lead), then a company whose
 * domain matches. The record the sender picked wins when the email has one recipient.
 */
async function resolvePeople(tx: TenantTx, tenantId: string, addresses: string[], chosen: { contactId: string | null; leadId: string | null } | null): Promise<Map<string, ResolvedPerson>> {
  const out = new Map<string, ResolvedPerson>();
  const contactSelect = { id: true, email: true, firstName: true, lastName: true, jobTitle: true, companyId: true, company: { select: { id: true, name: true } } } as const;
  const contacts = await tx.contact.findMany({
    where: { tenantId, ...notDeleted, OR: [{ email: { in: addresses, mode: 'insensitive' } }, ...(chosen?.contactId ? [{ id: chosen.contactId }] : [])] },
    select: contactSelect,
  });
  const leads = await tx.lead.findMany({
    where: { tenantId, ...notDeleted, OR: [{ email: { in: addresses, mode: 'insensitive' } }, ...(chosen?.leadId ? [{ id: chosen.leadId }] : [])] },
    select: { id: true, email: true, fullName: true, jobTitle: true, companyName: true },
  });
  const contactFor = (a: string) => (chosen?.contactId ? contacts.find((c) => c.id === chosen.contactId) : undefined) ?? contacts.find((c) => c.email?.toLowerCase() === a);
  const leadFor = (a: string) => (chosen?.leadId ? leads.find((l) => l.id === chosen.leadId) : undefined) ?? leads.find((l) => l.email?.toLowerCase() === a);
  const domains = [...new Set(addresses.map(domainOf).filter((d): d is string => !!d && !FREE_MAIL.has(d)))];
  const companies = domains.length
    ? await tx.company.findMany({ where: { tenantId, ...notDeleted, domain: { in: domains, mode: 'insensitive' } }, select: { id: true, name: true, domain: true } })
    : [];
  for (const a of addresses) {
    const c = contactFor(a);
    const l = c ? undefined : leadFor(a);
    const byDomain = companies.find((co) => co.domain?.toLowerCase() === domainOf(a));
    out.set(a, {
      name: c ? [c.firstName, c.lastName].filter(Boolean).join(' ') : (l?.fullName ?? null),
      designation: c?.jobTitle ?? l?.jobTitle ?? null,
      contactId: c?.id ?? null,
      leadId: l?.id ?? null,
      companyId: c?.company?.id ?? byDomain?.id ?? null,
      companyName: c?.company?.name ?? byDomain?.name ?? l?.companyName ?? null,
    });
  }
  return out;
}

/** Free mailbox providers: an address there says nothing about the company. */
const FREE_MAIL = new Set(['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'yahoo.com', 'yahoo.co.in', 'icloud.com', 'me.com', 'aol.com', 'proton.me', 'protonmail.com', 'zoho.com', 'rediffmail.com', 'gmx.com', 'mail.com']);
