import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { createHmac, randomUUID } from 'node:crypto';
import type { IntegrationConnection, Prisma, TenantTx, TrackedEmail } from '@dealflow/database';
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
import { NotificationsService } from '../notifications/notifications.service';
import type { ProviderEmail } from '../integrations/providers';
import { TrackingSigner } from '../sequences/tracking';
import { errorMessage } from '../worker/queue';
import { classifyHit } from './classify';
import { isAutoReply, isUnsubscribeRequest, looksLikeDsn, looksLikeReply, parseArf, parseDsn, type DsnResult } from './dsn';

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
  /** The email campaign in batches (ADR 0132), so campaign reports work without a marketing campaign. */
  emailCampaignId?: string | null;
  sequence?: { id: string; name: string; messageId: string; stepLabel?: string | null } | null;
  /** Sequences decide tracking themselves; everything else follows the workspace settings. */
  tracking?: { opens: boolean; clicks: boolean };
  /** When it was queued, for emails found afterwards in a mailbox's sent mail (default: now). */
  at?: Date;
  /** Only track recipients the CRM knows (a contact, inbound contact or company domain): for mail sent outside SampForce. */
  onlyKnown?: boolean;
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
  /** Recipients on the do-not-email list: recorded as SUPPRESSED and must not be sent to. */
  suppressed: string[];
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
    private readonly notifications: NotificationsService,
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
    if (req.onlyKnown) {
      const known = recipients.filter((r) => { const p = people.get(r.address); return !!(p?.contactId || p?.leadId || p?.companyId); });
      if (!known.length) return null;
      recipients.splice(0, recipients.length, ...known);
    }
    // The do-not-email list (hard bounces, complaints, unsubscribes, added by hand) is checked before anything is sent.
    const suppressed = new Set(
      req.source === 'OUTLOOK' || req.source === 'GMAIL'
        ? []
        : (await tx.emailSuppression.findMany({ where: { tenantId, email: { in: recipients.map((r) => r.address) } }, select: { email: true } })).map((x) => x.email.toLowerCase()),
    );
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
    const shared = recipients.filter((r) => !suppressed.has(r.address)).length > 1;
    const groupId = randomUUID();
    const ids: string[] = [];
    const at = req.at ?? new Date();
    for (const r of recipients) {
      const p = people.get(r.address);
      const blocked = suppressed.has(r.address);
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
          emailCampaignId: req.emailCampaignId ?? null,
          sequenceId: req.sequence?.id ?? null,
          sequenceName: req.sequence?.name ?? null,
          sequenceMessageId: req.sequence?.messageId ?? null,
          stepLabel: req.sequence?.stepLabel ?? null,
          templateId: req.templateId ?? null,
          templateName,
          trackOpens: blocked ? false : trackOpens,
          trackClicks: blocked ? false : trackClicks,
          sharedTracking: !blocked && shared && (trackOpens || trackClicks),
          status: blocked ? 'suppressed' : 'pending',
          delivery: blocked ? 'SUPPRESSED' : 'PENDING',
          queuedAt: at,
          ...(blocked ? { failureReason: 'The address is on the do-not-email list.' } : {}),
        },
      });
      if (blocked) {
        await tx.trackedEmailEvent.create({ data: { tenantId, emailId: row.id, type: 'suppressed', at, certainty: 'verified', source: 'system', detail: 'The address is on the do-not-email list.' } });
        continue;
      }
      ids.push(row.id);
    }
    const primaryId = ids[0] ?? '';
    return { tenantId, groupId, ids, primaryId, token: primaryId ? this.signer.token(tenantId, primaryId) : '', trackOpens, trackClicks, source: req.source, suppressed: [...suppressed] };
  }

  /** After the sender's mail server or Gmail / Microsoft accepted the email. */
  async sent(
    p: PreparedTracking | null,
    info: { evidence: Extract<DeliveryEvidence, 'smtp_accepted' | 'api_accepted' | 'mailbox_sent'>; providerMessageId?: string | null; threadKey?: string | null; emailMessageId?: string | null; response?: string | null; rejected?: string[]; at?: Date },
  ): Promise<void> {
    if (!p) return;
    const rejected = new Set((info.rejected ?? []).map((a) => a.toLowerCase()));
    await this.safely(p.tenantId, async (tx) => {
      const now = info.at ?? new Date();
      const rows = await tx.trackedEmail.findMany({ where: { tenantId: p.tenantId, groupId: p.groupId, delivery: 'PENDING' } });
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
            : { type: 'accepted', certainty: 'verified', source: info.evidence === 'smtp_accepted' ? 'smtp' : info.evidence === 'mailbox_sent' ? 'mailbox' : 'api', detail: info.response ?? null, at: now },
        ]);
      }
      if (rejected.size) await this.bounceRateCheck(tx, p.tenantId, rows[0]?.senderId);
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
      const rows = await tx.trackedEmail.findMany({ where: { tenantId: p.tenantId, groupId: p.groupId, delivery: 'PENDING' } });
      for (const row of rows) await this.change(tx, row, { delivery: 'FAILED', failureReason: reason.slice(0, 500) }, [{ type: 'failed', certainty: 'verified', source: 'system', detail: reason.slice(0, 500) }]);
      const first = rows[0];
      if (first && (await this.alerts(tx, p.tenantId)).alertFailures) {
        // At most one a day per sender: a broken mailbox fails every email until it is fixed.
        await this.notifications.send(tx, p.tenantId, [first.senderId], {
          type: 'email_insights.send_failed',
          title: 'Your email could not be sent',
          body: reason.slice(0, 300),
          link: `/app/email-insights?view=bounces&bounce=failed`,
          eventId: `send_failed:${first.senderId}:${dayKey(new Date())}`,
          priority: 'HIGH',
        });
      }
    });
  }

  /** A sequence send that will be retried: drop its rows, as the sequence drops its message. */
  async discard(p: PreparedTracking | null): Promise<void> {
    if (!p) return;
    await this.safely(p.tenantId, (tx) => tx.trackedEmail.deleteMany({ where: { tenantId: p.tenantId, groupId: p.groupId, delivery: 'PENDING' } }));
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
        if (!uncertain && r.clickCount === 1 && (await this.alerts(tx, r.tenantId)).alertClicks) {
          await this.notifications.send(tx, r.tenantId, [r.senderId], {
            type: 'email_insights.clicked',
            title: `${r.toName ?? r.toAddress} clicked a link in your email`,
            body: r.subject,
            link: `/app/email-insights?view=emails&email=${r.id}`,
            eventId: `clicked:${r.id}`,
            companyId: r.companyId,
            contactId: r.contactId,
          });
        }
      }
    }
  }

  private async lastClickUrl(tx: TenantTx, emailId: string): Promise<string | null> {
    const e = await tx.trackedEmailEvent.findFirst({ where: { emailId, type: 'clicked' }, orderBy: { at: 'desc' }, select: { url: true } });
    return e?.url ?? null;
  }

  // ───────────── Replies and bounces from the synced mailbox ─────────────

  private async inbound(tx: TenantTx, conn: IntegrationConnection, messages: ProviderEmail[]): Promise<void | (() => Promise<void>)> {
    type Work =
      | { kind: 'dsn'; emailId: string; dsn: DsnResult }
      | { kind: 'reply'; emailId: string; reply: { at: Date; auto: boolean; subject: string; unsubscribe: boolean } }
      | { kind: 'complaint'; emailId: string; at: Date }
      | { kind: 'sent'; message: ProviderEmail }
      | { kind: 'unmatched'; message: ProviderEmail; candidates: string[] };
    const work: Work[] = [];
    const account = conn.accountEmail.toLowerCase();
    // Emails this mailbox sent: by its owner from SampForce, or from any SampForce account using the same address.
    const mine = { OR: [{ senderId: conn.userId }, { senderAddress: account }] };
    for (const m of messages) {
      if (m.outbound) {
        work.push({ kind: 'sent', message: m });
        continue;
      }
      const text = `${m.bodyText ?? ''}\n${m.snippet ?? ''}`;
      const arf = parseArf(text);
      if (arf) {
        const hits = await this.findOriginal(tx, conn.tenantId, mine, arf.originalMessageId, arf.recipients, m.sentAt, 60);
        for (const h of hits) work.push({ kind: 'complaint', emailId: h.id, at: m.sentAt });
        continue;
      }
      if (looksLikeDsn(m.from, m.subject)) {
        const dsn = parseDsn(text, m.subject);
        const hits = await this.findOriginal(tx, conn.tenantId, mine, dsn.originalMessageId, dsn.recipients.filter((a) => a !== account), m.sentAt, 14);
        for (const h of hits) work.push({ kind: 'dsn', emailId: h.id, dsn });
        continue;
      }
      const from = m.from.toLowerCase();
      const window = { gte: new Date(m.sentAt.getTime() - 90 * DAY), lte: m.sentAt };
      let hit: TrackedEmail | null = null;
      if (m.threadId) {
        hit = await tx.trackedEmail.findFirst({ where: { tenantId: conn.tenantId, ...mine, threadKey: m.threadId.toLowerCase(), toAddress: from }, orderBy: { queuedAt: 'desc' } });
      }
      hit ??= await tx.trackedEmail.findFirst({ where: { tenantId: conn.tenantId, ...mine, toAddress: from, queuedAt: window, delivery: { notIn: ['SUPPRESSED', 'FAILED'] } }, orderBy: { queuedAt: 'desc' } });
      if (hit) {
        work.push({ kind: 'reply', emailId: hit.id, reply: { at: m.sentAt, auto: isAutoReply(m.subject), subject: m.subject, unsubscribe: isUnsubscribeRequest(m.subject) } });
        continue;
      }
      // Looks like a reply but nobody here was emailed from this address: a colleague answering, a forwarded thread,
      // or a new address. Kept for someone to match by hand rather than guessed.
      if (!looksLikeReply(m.subject) || isAutoReply(m.subject)) continue;
      const domain = domainOf(from);
      const or: Prisma.TrackedEmailWhereInput[] = [];
      if (m.threadId) or.push({ threadKey: m.threadId.toLowerCase() });
      if (domain && !FREE_MAIL.has(domain)) or.push({ toDomain: domain });
      const normal = baseSubject(m.subject);
      if (normal.length >= 4) or.push({ subject: { contains: normal.slice(0, 120), mode: 'insensitive' } });
      if (!or.length) continue;
      const candidates = await tx.trackedEmail.findMany({ where: { tenantId: conn.tenantId, ...mine, AND: [{ OR: or }], queuedAt: window }, orderBy: { queuedAt: 'desc' }, take: 5, select: { id: true } });
      if (candidates.length) work.push({ kind: 'unmatched', message: m, candidates: candidates.map((c) => c.id) });
    }
    if (!work.length) return;
    return async () => {
      for (const w of work) {
        await this.safely(conn.tenantId, async (t) => {
          if (w.kind === 'sent') return this.importSent(t, conn, w.message);
          if (w.kind === 'unmatched') {
            await t.emailUnmatchedReply.upsert({
              where: { connectionId_providerMessageId: { connectionId: conn.id, providerMessageId: w.message.providerMessageId } },
              create: {
                tenantId: conn.tenantId, userId: conn.userId, connectionId: conn.id, providerMessageId: w.message.providerMessageId, fromAddress: w.message.from.toLowerCase(),
                subject: w.message.subject.slice(0, 500), snippet: w.message.snippet?.slice(0, 500) ?? null, receivedAt: w.message.sentAt, threadKey: w.message.threadId?.toLowerCase() ?? null, candidateIds: w.candidates,
              },
              update: {},
            });
            return;
          }
          const row = await t.trackedEmail.findFirst({ where: { id: w.emailId, tenantId: conn.tenantId } });
          if (!row) return;
          if (w.kind === 'dsn') await this.applyDsn(t, row, w.dsn);
          else if (w.kind === 'complaint') await this.applyComplaint(t, row, w.at);
          else if (w.reply.unsubscribe) await this.applyUnsubscribe(t, row, w.reply.at, 'Asked by email to unsubscribe.');
          else await this.applyReply(t, row, w.reply);
        });
      }
    };
  }

  /** The tracked emails a bounce or complaint report is about: by the quoted Message-ID, else by recipient and time. */
  private async findOriginal(tx: TenantTx, tenantId: string, mine: Prisma.TrackedEmailWhereInput, messageId: string | null, recipients: string[], at: Date, days: number): Promise<TrackedEmail[]> {
    let hits: TrackedEmail[] = [];
    if (messageId) {
      hits = await tx.trackedEmail.findMany({ where: { tenantId, providerMessageId: { in: [messageId, `<${messageId}>`] }, ...(recipients.length ? { toAddress: { in: recipients } } : {}) } });
    }
    if (!hits.length) {
      const since = new Date(at.getTime() - days * DAY);
      for (const address of recipients) {
        const hit = await tx.trackedEmail.findFirst({ where: { tenantId, ...mine, toAddress: address, queuedAt: { gte: since, lte: at }, delivery: { notIn: ['SUPPRESSED', 'FAILED'] } }, orderBy: { queuedAt: 'desc' } });
        if (hit) hits.push(hit);
      }
    }
    return hits;
  }

  /**
   * An email sent by hand from Outlook or Gmail, read back from the mailbox's sent mail (2026-12-09). It is tracked
   * like any other email from then on (replies, bounces), but had no open image or tracked links, so its opens and
   * clicks are unknown. SampForce's own sends come back too: they carry the X-SampForce-Ref header or are already
   * tracked under their provider id, or (Outlook gives no id) as the same recipient and subject within minutes.
   */
  private async importSent(tx: TenantTx, conn: IntegrationConnection, m: ProviderEmail): Promise<void> {
    if ((m as ProviderEmail & { sampforceRef?: string | null }).sampforceRef) return;
    const recipients = [...m.to.map((address) => ({ address, type: 'to' as const })), ...m.cc.map((address) => ({ address, type: 'cc' as const }))].filter((r) => r.address && r.address !== conn.accountEmail.toLowerCase());
    if (!recipients.length) return;
    const known = await tx.trackedEmail.findFirst({ where: { tenantId: conn.tenantId, providerMessageId: m.providerMessageId }, select: { id: true } });
    if (known) return;
    const near = { gte: new Date(m.sentAt.getTime() - OWN_SEND_WINDOW_MS), lte: new Date(m.sentAt.getTime() + OWN_SEND_WINDOW_MS) };
    const same = await tx.trackedEmail.findFirst({
      where: { tenantId: conn.tenantId, OR: [{ senderId: conn.userId }, { senderAddress: conn.accountEmail.toLowerCase() }], toAddress: { in: recipients.map((r) => r.address) }, subject: m.subject.slice(0, 500) || '(no subject)', queuedAt: near },
      select: { id: true, providerMessageId: true },
    });
    if (same) return;
    const p = await this.prepareIn(tx, conn.tenantId, {
      senderId: conn.userId,
      connectionId: conn.id,
      senderAddress: conn.accountEmail,
      source: conn.provider === 'GOOGLE' ? 'GMAIL' : 'OUTLOOK',
      recipients,
      subject: m.subject,
      tracking: { opens: false, clicks: false },
      at: m.sentAt,
      onlyKnown: true,
    });
    if (!p) return;
    const rows = await tx.trackedEmail.findMany({ where: { tenantId: conn.tenantId, groupId: p.groupId } });
    for (const row of rows) {
      await this.change(tx, row, { delivery: 'SENT', deliveryEvidence: 'mailbox_sent', sentAt: m.sentAt, providerMessageId: m.providerMessageId, threadKey: m.threadId?.toLowerCase() ?? null }, [
        { type: 'sent', certainty: 'verified', source: 'mailbox', at: m.sentAt, detail: conn.provider === 'GOOGLE' ? 'Found in Gmail’s sent mail.' : 'Found in Outlook’s Sent Items.' },
      ]);
    }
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
    // A confirmed permanent failure goes on the do-not-email list; a temporary one never does.
    if (worse && dsn.kind === 'hard_bounce') await this.suppress(tx, row, 'BOUNCED', detail);
    if (worse) await this.bounceRateCheck(tx, row.tenantId, row.senderId);
  }

  /** A spam complaint from a mailbox provider's feedback loop. */
  private async applyComplaint(tx: TenantTx, row: TrackedEmail, at: Date): Promise<void> {
    if (row.complainedAt) return;
    await this.change(tx, row, { complainedAt: at }, [{ type: 'spam_complaint', certainty: 'verified', source: 'provider', at, detail: 'Reported by the recipient’s mail provider (feedback loop).' }]);
    await this.suppress(tx, row, 'COMPLAINED', null);
    if ((await this.alerts(tx, row.tenantId)).alertComplaints) {
      const managers = await this.notifications.usersWithPermission(tx, row.tenantId, 'marketing:manage');
      await this.notifications.send(tx, row.tenantId, [row.senderId, ...managers], {
        type: 'email_insights.complaint',
        title: `${row.toName ?? row.toAddress} reported your email as spam`,
        body: row.subject,
        link: `/app/email-insights?view=emails&email=${row.id}`,
        eventId: `complaint:${row.id}`,
        priority: 'URGENT',
        companyId: row.companyId,
        contactId: row.contactId,
      });
    }
  }

  private async applyUnsubscribe(tx: TenantTx, row: TrackedEmail, at: Date, detail: string): Promise<void> {
    if (!row.unsubscribedAt) await this.change(tx, row, { unsubscribedAt: at, ...deliveredBy(row, at) }, [{ type: 'unsubscribed', certainty: 'verified', source: 'mailbox', at, detail }]);
    await this.suppress(tx, row, 'UNSUBSCRIBED', detail);
  }

  /** Puts the recipient on the do-not-email list, keeping an earlier reason (a manual entry is never overwritten). */
  private async suppress(tx: TenantTx, row: TrackedEmail, reason: 'BOUNCED' | 'COMPLAINED' | 'UNSUBSCRIBED', note: string | null): Promise<void> {
    const existing = await tx.emailSuppression.findUnique({ where: { tenantId_email: { tenantId: row.tenantId, email: row.toAddress } } });
    if (existing) return;
    await tx.emailSuppression.create({ data: { tenantId: row.tenantId, email: row.toAddress, reason, note: note?.slice(0, 300) ?? null, emailId: row.id } });
  }

  /** The workspace's alert choices (defaults when it never saved any). */
  private async alerts(tx: TenantTx, tenantId: string) {
    const s = await tx.emailTrackingSettings.findUnique({ where: { tenantId } });
    return {
      alertReplies: s?.alertReplies ?? true,
      alertBounceRate: s?.alertBounceRate ?? true,
      bounceThreshold: s?.bounceThreshold ?? 5,
      alertComplaints: s?.alertComplaints ?? true,
      alertFailures: s?.alertFailures ?? true,
      alertClicks: s?.alertClicks ?? false,
    };
  }

  /**
   * After a bounce or rejection: when the sender's last 24 hours (10 emails at least) bounced at or above the
   * threshold, tell them and the people who manage marketing, once a day.
   */
  private async bounceRateCheck(tx: TenantTx, tenantId: string, senderId: string | undefined): Promise<void> {
    if (!senderId) return;
    const a = await this.alerts(tx, tenantId);
    if (!a.alertBounceRate) return;
    const since = new Date(Date.now() - DAY);
    const base = { tenantId, senderId, sentAt: { gte: since } };
    const [sent, bounced] = await Promise.all([
      tx.trackedEmail.count({ where: { ...base, delivery: { in: ['SENT', 'DELIVERED', 'SOFT_BOUNCED', 'HARD_BOUNCED', 'REJECTED'] } } }),
      tx.trackedEmail.count({ where: { ...base, delivery: { in: ['SOFT_BOUNCED', 'HARD_BOUNCED', 'REJECTED'] } } }),
    ]);
    if (sent < BOUNCE_ALERT_MIN_SENT) return;
    const rate = Math.round((bounced / sent) * 1000) / 10;
    if (rate < a.bounceThreshold) return;
    const managers = await this.notifications.usersWithPermission(tx, tenantId, 'marketing:manage');
    await this.notifications.send(tx, tenantId, [senderId, ...managers], {
      type: 'email_insights.bounce_rate',
      title: `High bounce rate: ${rate}% of ${sent} emails in the last 24 hours`,
      body: 'Check the addresses in the Email Verifier and your sender domain under Deliverability before sending more.',
      link: '/app/email-insights?view=bounces&period=today',
      eventId: `bounce_rate:${senderId}:${dayKey(new Date())}`,
      priority: 'HIGH',
      actionRequired: true,
    });
  }

  private async applyReply(tx: TenantTx, row: TrackedEmail, reply: { at: Date; auto: boolean; subject: string }): Promise<void> {
    const at = reply.at;
    if (reply.auto) {
      await this.change(tx, row, deliveredBy(row, at), [{ type: 'auto_reply', certainty: 'verified', source: 'mailbox', detail: reply.subject.slice(0, 200), at }]);
      return;
    }
    const first = !row.repliedAt;
    await this.change(tx, row, { repliedAt: row.repliedAt ?? at, replyCount: row.replyCount + 1, ...deliveredBy(row, at) }, [{ type: 'replied', certainty: 'verified', source: 'mailbox', detail: reply.subject.slice(0, 200), at }]);
    // Campaign replies are announced by the campaign itself (ADR 0132), so they are not announced twice.
    if (first && row.source !== 'CAMPAIGN' && (await this.alerts(tx, row.tenantId)).alertReplies) {
      await this.notifications.send(tx, row.tenantId, [row.senderId], {
        type: 'email_insights.replied',
        title: `${row.toName ?? row.toAddress} replied to your email`,
        body: reply.subject.slice(0, 200),
        link: `/app/email-insights?view=replies&email=${row.id}`,
        eventId: `replied:${row.id}`,
        companyId: row.companyId,
        contactId: row.contactId,
      });
    }
  }

  /** Someone matched an unmatched reply to the email it answers. */
  async assignReply(tx: TenantTx, row: TrackedEmail, at: Date, subject: string): Promise<void> {
    if (isUnsubscribeRequest(subject)) await this.applyUnsubscribe(tx, row, at, 'Asked by email to unsubscribe.');
    else await this.applyReply(tx, row, { at, auto: isAutoReply(subject), subject });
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

const BOUNCE_ALERT_MIN_SENT = 10;
/** How far apart SampForce's record of a send and its copy in the mailbox's sent mail may be. */
const OWN_SEND_WINDOW_MS = 15 * 60_000;
const dayKey = (d: Date) => d.toISOString().slice(0, 10);
const baseSubject = (s: string) => s.replace(/^\s*((re|fwd?|aw|wg|sv|antw|vs|odp|r)\s*(\[\d+\])?\s*:\s*)+/i, '').trim();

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
