import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConflictException } from '@nestjs/common';
import type { EmailCampaign, EmailCampaignRecipient, TenantTx } from '@dealflow/database';
import { type EmailCampaignSentVia, type MergeValues, providerLimits, renderMerge, sendingAllowed, startOfDayIn } from '@dealflow/types';
import type { AuthContext, RequestMeta } from '../common/auth-context';
import { API_ENV, type ApiEnv } from '../common/env';
import { PrismaService } from '../common/prisma.service';
import { CommStore } from '../communication-settings/comm-store';
import { explainSendError, smtpTransport } from '../communication-settings/smtp-connection';
import { ActivitiesService } from '../crm/activities.service';
import { FollowUpCadenceService } from '../crm/follow-up-cadence.service';
import { AuditService } from '../audit/audit.service';
import { EmailTracker } from '../email-insights/email-tracker.service';
import { buildTrackedBody } from '../email-insights/tracked-body';
import { CommunicationService } from '../integrations/communication.service';
import { SAMPFORCE_REF_HEADER } from '../integrations/providers';
import { NotificationsService } from '../notifications/notifications.service';
import { loadContacts, senderValues, variableValues } from '../sequences/people';
import { errorMessage, scan, scanTenants } from '../worker/queue';
import { addEvent, DUE, isBounced, loadDefaults, outcomes, planOf, safetyOf } from './campaign-store';

const MIN = 60_000;
const HOUR = 60 * MIN;
const LEASE_MS = 10 * MIN;
const META: RequestMeta = { requestId: 'campaign-worker', ipAddress: null, userAgent: null };
/** Statuses that still have to go (a campaign with none left is complete). */
const OPEN = ['DRAFT', 'SCHEDULED', 'RETRY', 'PROCESSING', 'PAUSED'];

/** A failure that stops the whole campaign (sign-in refused, account switched off), not only this email. */
class CampaignStop extends Error {}
/** A failure worth trying again later (server busy, network). */
class Temporary extends Error {}

export interface RenderedEmail {
  subject: string;
  body: string;
}

/**
 * Sends email campaigns (ADR 0132) from the worker, one email per campaign per pass and never closer together than
 * the campaign's email gap, inside its sending hours, under its hourly and daily limits and the sending account's
 * provider limits. A claim is one conditional update (SCHEDULED/RETRY -> PROCESSING) so two workers never send the
 * same email; a claim that lapses (the worker stopped mid-send) goes to REVIEW and is never sent again by itself.
 */
@Injectable()
export class CampaignSender {
  private readonly log = new Logger(CampaignSender.name);
  private lastOutcomeSweep = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly store: CommStore,
    private readonly communication: CommunicationService,
    private readonly tracker: EmailTracker,
    private readonly cadence: FollowUpCadenceService,
    private readonly activities: ActivitiesService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  /** One worker pass. Returns how many emails were sent. */
  async runDue(limit = 25, now = new Date()): Promise<number> {
    await this.reviewLapsed(now);
    const due = (await scan(() =>
      this.prisma.emailCampaignRecipient.findMany({
        where: { status: { in: [...DUE] }, scheduledAt: { lte: now } },
        distinct: ['campaignId'],
        select: { campaignId: true, tenantId: true },
        take: limit,
      }),
    )) as { campaignId: string; tenantId: string }[];
    let sent = 0;
    for (const d of due) {
      try {
        if (await this.step(d.tenantId, d.campaignId, now)) sent++;
      } catch (err) {
        this.log.error({ err: errorMessage(err), campaignId: d.campaignId }, 'campaign step failed');
      }
    }
    if (Date.now() - this.lastOutcomeSweep >= 60_000) {
      this.lastOutcomeSweep = Date.now();
      await this.syncOutcomes().catch((err) => this.log.error({ err: errorMessage(err) }, 'campaign outcome sync failed'));
    }
    return sent;
  }

  /** Claims that lapsed mid-send: the email may or may not have gone, so a person decides (no duplicate sends). */
  private async reviewLapsed(now: Date): Promise<void> {
    const lapsed = (await scan(() =>
      this.prisma.emailCampaignRecipient.findMany({ where: { status: 'PROCESSING', leaseUntil: { lt: now } }, select: { id: true, tenantId: true, campaignId: true, batchNo: true }, take: 50 }),
    )) as { id: string; tenantId: string; campaignId: string; batchNo: number }[];
    for (const r of lapsed) {
      await this.prisma.run({ tenantId: r.tenantId }, async (tx) => {
        const hit = await tx.emailCampaignRecipient.updateMany({
          where: { id: r.id, status: 'PROCESSING', leaseUntil: { lt: now } },
          data: { status: 'REVIEW', leaseUntil: null, lastError: 'Sending was cut off before SampForce heard back from the mail server, so it is not sent again automatically. Check the Sent folder, then send it again or leave it.' },
        });
        if (hit.count) await addEvent(tx, { tenantId: r.tenantId, campaignId: r.campaignId, recipientId: r.id, batchNo: r.batchNo, type: 'review', detail: 'Sending was cut off' });
      });
    }
  }

  /** Sends at most one email of one campaign, if its pacing and limits allow it now. */
  async step(tenantId: string, campaignId: string, now: Date): Promise<boolean> {
    const claim = await this.prisma.run({ tenantId }, async (tx) => {
      const c = await tx.emailCampaign.findFirst({ where: { id: campaignId, tenantId } });
      if (!c || !['SCHEDULED', 'RUNNING'].includes(c.status)) return null;
      const plan = planOf(c);
      const defaults = await loadDefaults(tx, tenantId);
      if (!sendingAllowed(plan, now, defaults.holidays)) return null;
      // Never closer together than the email gap, even when the campaign fell behind (after a pause or a restart).
      if (c.lastSentAt && now.getTime() - c.lastSentAt.getTime() < plan.emailIntervalMin * MIN - 1_000) return null;
      const sentSince = (since: Date, where: object = { campaignId }) => tx.emailCampaignRecipient.count({ where: { tenantId, ...where, status: 'SENT', sentAt: { gte: since } } });
      if ((await sentSince(new Date(now.getTime() - HOUR))) >= plan.hourlyLimit) return null;
      if ((await sentSince(startOfDayIn(now, plan.timezone))) >= plan.dailyLimit) return null;
      // The sending account's own ceiling, across every campaign that uses it.
      const siblings = await tx.emailCampaign.findMany({
        where: { tenantId, ...(c.method === 'SMTP' ? { emailAccountId: c.emailAccountId } : { connectionId: c.connectionId }) },
        select: { id: true },
      });
      const limits = providerLimits(c.senderProvider);
      const across = { campaignId: { in: siblings.map((s) => s.id) } };
      if ((await sentSince(new Date(now.getTime() - HOUR), across)) >= limits.perHour) return null;
      if ((await sentSince(new Date(now.getTime() - 24 * HOUR), across)) >= limits.perDay) return null;

      const next = await tx.emailCampaignRecipient.findFirst({
        where: { tenantId, campaignId, status: { in: [...DUE] }, scheduledAt: { lte: now }, batchNo: { notIn: c.pausedBatches } },
        orderBy: [{ scheduledAt: 'asc' }, { position: 'asc' }],
      });
      if (!next) return null;
      const hit = await tx.emailCampaignRecipient.updateMany({
        where: { id: next.id, status: { in: [...DUE] } },
        data: { status: 'PROCESSING', leaseUntil: new Date(now.getTime() + LEASE_MS), attempts: { increment: 1 } },
      });
      if (!hit.count) return null;
      if (c.status === 'SCHEDULED') await tx.emailCampaign.update({ where: { id: c.id }, data: { status: 'RUNNING' } });
      await addEvent(tx, { tenantId, campaignId, recipientId: next.id, batchNo: next.batchNo, type: 'sending', detail: next.attempts ? `Attempt ${next.attempts + 1}` : null });
      return { c, row: { ...next, attempts: next.attempts + 1 } };
    });
    if (!claim) return false;
    const { c, row } = claim;
    try {
      const out = await this.send(c, row);
      await this.prisma.run({ tenantId }, async (tx) => {
        await tx.emailCampaignRecipient.update({
          where: { id: row.id },
          data: { status: 'SENT', sentAt: out.at, sentVia: out.via, messageId: out.messageId, smtpResponse: out.response?.slice(0, 500) ?? null, trackedEmailId: out.trackedId, leaseUntil: null, lastError: null },
        });
        await tx.emailCampaign.update({ where: { id: c.id }, data: { lastSentAt: out.at } });
        await addEvent(tx, { tenantId, campaignId: c.id, recipientId: row.id, batchNo: row.batchNo, type: 'sent', at: out.at, detail: `${out.via === 'SMTP' ? 'SMTP server accepted it' : `${out.via === 'OUTLOOK' ? 'Outlook' : 'Gmail'} accepted it`}${out.response ? `: ${out.response}` : ''}` });
      });
      await this.afterEmail(c, row.batchNo);
      return true;
    } catch (err) {
      await this.failed(c, row, err);
      return false;
    }
  }

  /** The owner as the sender: their role decides what is written in their name (activity, cadence). */
  async actorFor(tenantId: string, userId: string): Promise<AuthContext | null> {
    const m = await this.prisma.run({ tenantId, userId }, (tx) =>
      tx.membership.findFirst({ where: { tenantId, userId, status: 'ACTIVE', user: { status: 'ACTIVE' }, tenant: { status: 'ACTIVE', deletedAt: null } }, include: { role: true } }),
    );
    if (!m) return null;
    return { userId, tenantId, sessionId: 'campaign', membershipId: m.id, roleKey: m.role.key, permissions: m.role.permissions, authMethod: 'password' };
  }

  /** The campaign's text for one person, with {{first_name}} and the like filled in. Throws when a field has no value. */
  async render(tx: TenantTx, c: Pick<EmailCampaign, 'tenantId' | 'ownerId' | 'subject' | 'body' | 'senderAddress'>, contactId: string): Promise<RenderedEmail> {
    const [person] = await loadContacts(tx, c.tenantId, [contactId]);
    const user = await tx.user.findUnique({ where: { id: c.ownerId }, select: { name: true, email: true } });
    const values: MergeValues = { ...(await variableValues(tx, c.tenantId)), ...(person?.values ?? {}), ...senderValues(user, c.senderAddress) };
    const s = renderMerge(c.subject, values);
    const b = renderMerge(c.body, values);
    const missing = [...new Set([...s.missing, ...b.missing])];
    if (missing.length) throw new Error(`Missing ${missing.join(', ')} for this person, with no fallback. Fill it in on the record or write it as {{${missing[0]}|fallback}}.`);
    return { subject: s.text, body: b.text };
  }

  /** Sends one campaign email. Throws CampaignStop, Temporary or a permanent Error. */
  private async send(c: EmailCampaign, row: EmailCampaignRecipient): Promise<{ via: EmailCampaignSentVia; messageId: string | null; response: string | null; trackedId: string | null; at: Date }> {
    const actor = await this.actorFor(c.tenantId, c.ownerId);
    if (!actor) throw new CampaignStop('The campaign owner is no longer active. Give the campaign to someone else, then resume it.');
    const mail = await this.prisma.run({ tenantId: c.tenantId }, (tx) => this.render(tx, c, row.contactId));
    if (c.method === 'MAILBOX') return this.sendThroughMailbox(c, row, actor, mail);
    return this.sendThroughSmtp(c, row, actor, mail);
  }

  /** Through the owner's Outlook (Microsoft 365) or Gmail connection: CommunicationService records it like any CRM email. */
  private async sendThroughMailbox(c: EmailCampaign, row: EmailCampaignRecipient, actor: AuthContext, mail: RenderedEmail) {
    const conn = await this.prisma.run({ tenantId: c.tenantId }, (tx) => tx.integrationConnection.findFirst({ where: { id: c.connectionId ?? '', tenantId: c.tenantId, userId: c.ownerId } }));
    if (!conn || conn.status === 'DISCONNECTED') throw new CampaignStop('The Outlook or Gmail connection used by this campaign is disconnected. Connect it again in Integrations, then resume.');
    try {
      const email = await this.communication.deliver(
        actor,
        conn,
        { to: row.email, subject: mail.subject, body: mail.body },
        { contactId: row.contactId },
        META,
        { action: 'campaign.email_sent', metadata: { emailCampaignId: c.id, campaignName: c.name, batchNo: row.batchNo } },
        { source: 'CAMPAIGN', campaignId: c.marketingCampaignId, campaignName: c.name, emailCampaignId: c.id },
      );
      const tracked = await this.prisma.run({ tenantId: c.tenantId }, (tx) => tx.trackedEmail.findFirst({ where: { tenantId: c.tenantId, emailMessageId: email.id }, select: { id: true } }));
      return { via: (conn.provider === 'MICROSOFT' ? 'OUTLOOK' : 'GMAIL') as EmailCampaignSentVia, messageId: email.providerMessageId, response: null, trackedId: tracked?.id ?? null, at: email.sentAt };
    } catch (err) {
      const code = err instanceof ConflictException ? (err.getResponse() as { code?: string }).code : undefined;
      if (code === 'REAUTH_REQUIRED') throw new CampaignStop('The mailbox sign-in expired. Reconnect it in Integrations, then resume the campaign.');
      const status = (err as { status?: number }).status;
      if (code === 'PROVIDER_ERROR' && (!status || status === 429 || status >= 500)) throw new Temporary(errorMessage(err));
      throw err;
    }
  }

  /** Through an SMTP account of Communication Settings (ADR 0116). */
  private async sendThroughSmtp(c: EmailCampaign, row: EmailCampaignRecipient, actor: AuthContext, mail: RenderedEmail) {
    const { account, conn } = await this.prisma.run({ tenantId: c.tenantId }, async (tx) => {
      const account = await tx.emailAccount.findFirst({ where: { id: c.emailAccountId ?? '', tenantId: c.tenantId } });
      const conn = account?.smtpId ? await tx.emailConnection.findFirst({ where: { id: account.smtpId, tenantId: c.tenantId } }) : null;
      return { account, conn };
    });
    if (!account || account.status !== 'ACTIVE') throw new CampaignStop('The sending account is switched off or was removed in Communication Settings. Choose another account, then resume.');
    if (!conn?.host || conn.status === 'INACTIVE' || conn.status === 'SUSPENDED') throw new CampaignStop('The sending account has no working SMTP connection. Fix it in Communication Settings, then resume.');
    const { settings, password } = this.store.ownServer(conn);
    const server = { host: settings.host, port: settings.port, security: settings.security };
    const tracked = await this.tracker.prepare(c.tenantId, {
      senderId: c.ownerId, connectionId: null, senderAddress: conn.address, source: 'CAMPAIGN', recipients: [{ address: row.email }], subject: mail.subject,
      contactId: row.contactId, campaignId: c.marketingCampaignId, campaignName: c.name, emailCampaignId: c.id,
    });
    // Put on the do-not-email list after the audience was chosen (a hard bounce or complaint since): never sent.
    if (tracked?.suppressed.includes(row.email.toLowerCase())) throw new Error('The address is on the do-not-email list.');
    const built = tracked
      ? buildTrackedBody(mail.body, { trackOpens: tracked.trackOpens, trackClicks: tracked.trackClicks, openUrl: this.tracker.openUrl(tracked.token), clickUrl: (u) => this.tracker.clickUrl(tracked.token, u) })
      : { body: mail.body };
    const domain = conn.address.split('@')[1] ?? 'sampforce.local';
    const messageId = `<campaign-${row.id}@${domain}>`;
    let transport: Awaited<ReturnType<typeof smtpTransport>> | null = null;
    let info: { messageId?: string; response?: string; rejected?: (string | { address: string })[] };
    try {
      transport = await smtpTransport(this.env, server, settings.username ? { user: settings.username, pass: password ?? '' } : null);
      info = await transport.sendMail({
        from: { name: conn.displayName ?? account.displayName ?? account.name, address: conn.address },
        to: row.email,
        ...(c.replyTo ? { replyTo: c.replyTo } : {}),
        subject: mail.subject,
        text: built.body,
        ...(built.html ? { html: built.html } : {}),
        messageId,
        headers: { [SAMPFORCE_REF_HEADER]: row.id, 'X-SampForce-Campaign': c.id, 'List-Unsubscribe': `<mailto:${c.replyTo ?? conn.address}?subject=unsubscribe>` },
      });
    } catch (err) {
      const e = err as { code?: string; responseCode?: number };
      const why = explainSendError(err, server, conn.provider as Parameters<typeof explainSendError>[2]);
      const connectionLevel = e.code === 'EAUTH' || e.responseCode === 535 || e.code === 'ECONNECTION' || e.code === 'ETIMEDOUT' || e.code === 'ESOCKET' || e.code === 'EDNS';
      if (connectionLevel) await this.store.record(c.tenantId, conn.id, { ok: false, message: why, err, what: 'send', accountId: account.id, actorUserId: c.ownerId });
      await this.tracker.failed(tracked, why);
      if (e.code === 'EAUTH' || e.responseCode === 535) throw new CampaignStop(why);
      if ((e.responseCode && e.responseCode >= 400 && e.responseCode < 500) || (connectionLevel && e.code !== 'EAUTH')) throw new Temporary(why);
      throw new Error(why);
    } finally {
      transport?.close();
    }
    const refused = (info.rejected ?? []).map((r) => (typeof r === 'string' ? r : r.address).toLowerCase()).includes(row.email);
    await this.tracker.sent(tracked, { evidence: 'smtp_accepted', providerMessageId: info.messageId ?? messageId, response: info.response ?? null, rejected: refused ? [row.email] : [] });
    if (refused) throw new Error(`The mail server refused ${row.email}: ${info.response ?? ''}`.trim());
    void this.store.record(c.tenantId, conn.id, { ok: true, what: 'send', accountId: account.id }).catch(() => undefined);
    const at = new Date();
    // Like an email sent from the CRM: the first email starts the follow-up cadence, and it shows on the record.
    await this.prisma.run({ tenantId: c.tenantId }, async (tx) => {
      await this.cadence.initialEmailSent(tx, actor, row.contactId, at, 'CAMPAIGN');
      await this.audit.publish(tx, {
        tenantId: c.tenantId, type: 'email.sent', entityType: 'contact', entityId: row.contactId, actorUserId: c.ownerId,
        payload: { to: row.email, subject: mail.subject.slice(0, 200), source: 'campaign', confirmed: true, emailCampaignId: c.id },
      });
    });
    await this.activities.create(actor, { type: 'EMAIL', subject: mail.subject.slice(0, 200), body: `${mail.body.slice(0, 9_000)}\n\n(Campaign: ${c.name}, batch ${row.batchNo})`, contactId: row.contactId }, META).catch((err) => {
      this.log.warn({ err: errorMessage(err) }, 'campaign activity not recorded');
    });
    return { via: 'SMTP' as const, messageId: info.messageId ?? messageId, response: info.response ?? null, trackedId: tracked?.primaryId ?? null, at };
  }

  /** Records a failed attempt: try again later, give up, or pause the whole campaign. */
  private async failed(c: EmailCampaign, row: EmailCampaignRecipient, err: unknown): Promise<void> {
    const safety = safetyOf(c);
    const why = errorMessage(err);
    await this.prisma.run({ tenantId: c.tenantId }, async (tx) => {
      if (err instanceof CampaignStop) {
        // Nothing was sent: the email goes back in line and the campaign stops until someone fixes the cause.
        await tx.emailCampaignRecipient.update({ where: { id: row.id }, data: { status: 'PAUSED', leaseUntil: null, attempts: { decrement: 1 }, lastError: why } });
        await this.pauseIn(tx, c, why, null);
        return;
      }
      const retry = err instanceof Temporary && row.attempts <= safety.maxRetries;
      await tx.emailCampaignRecipient.update({
        where: { id: row.id },
        data: retry
          ? { status: 'RETRY', leaseUntil: null, lastError: why, scheduledAt: new Date(Date.now() + safety.retryDelayMin * MIN) }
          : { status: 'FAILED', leaseUntil: null, lastError: why },
      });
      await addEvent(tx, { tenantId: c.tenantId, campaignId: c.id, recipientId: row.id, batchNo: row.batchNo, type: retry ? 'retry' : 'failed', detail: why });
      if (!retry) {
        const defaults = await loadDefaults(tx, c.tenantId);
        if (defaults.notify.failed) {
          await this.notifications.send(tx, c.tenantId, [c.ownerId], { type: 'campaign.email_failed', title: `A campaign email to ${row.email} failed`, body: `${c.name}: ${why}`.slice(0, 500), link: `/app/campaigns/${c.id}` });
        }
      }
    });
    if (!(err instanceof CampaignStop)) await this.afterEmail(c, row.batchNo);
  }

  /** Pauses a campaign (in a transaction): what has not gone waits, nothing already sent changes. */
  async pauseIn(tx: TenantTx, c: EmailCampaign, reason: string, actorId: string | null): Promise<void> {
    const hit = await tx.emailCampaign.updateMany({ where: { id: c.id, status: { in: ['SCHEDULED', 'RUNNING'] } }, data: { status: 'PAUSED', pausedAt: new Date(), pauseReason: reason.slice(0, 500) } });
    if (!hit.count) return;
    await tx.emailCampaignRecipient.updateMany({ where: { campaignId: c.id, status: { in: [...DUE] } }, data: { status: 'PAUSED' } });
    await addEvent(tx, { tenantId: c.tenantId, campaignId: c.id, type: actorId ? 'paused' : 'auto_paused', actorId, detail: reason });
    const defaults = await loadDefaults(tx, c.tenantId);
    if (defaults.notify.paused) {
      await this.notifications.send(tx, c.tenantId, [c.ownerId], { type: 'campaign.paused', title: `Campaign paused: ${c.name}`, body: reason.slice(0, 500), link: `/app/campaigns/${c.id}`, priority: actorId ? 'NORMAL' : 'HIGH' });
    }
  }

  /** After each email: auto-pause on too many failures or bounces, batch done, campaign complete. */
  private async afterEmail(c: EmailCampaign, batchNo: number): Promise<void> {
    await this.prisma.run({ tenantId: c.tenantId }, async (tx) => {
      const fresh = await tx.emailCampaign.findFirst({ where: { id: c.id, tenantId: c.tenantId } });
      if (!fresh) return;
      const safety = safetyOf(fresh);
      const rows = await tx.emailCampaignRecipient.findMany({ where: { campaignId: c.id }, select: { status: true, batchNo: true, trackedEmailId: true } });
      const sent = rows.filter((r) => r.status === 'SENT');
      const failed = rows.filter((r) => r.status === 'FAILED').length;
      const tried = sent.length + failed;
      if (['RUNNING', 'SCHEDULED'].includes(fresh.status)) {
        if (safety.failureThresholdPct > 0 && tried >= 5 && (failed / tried) * 100 >= safety.failureThresholdPct) {
          return this.pauseIn(tx, fresh, `Paused automatically: ${failed} of ${tried} emails failed (limit ${safety.failureThresholdPct}%). Check the failures, then resume.`, null);
        }
        const out = await outcomes(tx, c.tenantId, sent.map((r) => r.trackedEmailId));
        const bounced = sent.filter((r) => r.trackedEmailId && isBounced(out.get(r.trackedEmailId))).length;
        if (safety.bounceThresholdPct > 0 && sent.length >= 5 && (bounced / sent.length) * 100 >= safety.bounceThresholdPct) {
          return this.pauseIn(tx, fresh, `Paused automatically: ${bounced} of ${sent.length} sent emails bounced (limit ${safety.bounceThresholdPct}%). Clean the list, then resume.`, null);
        }
      }
      const defaults = await loadDefaults(tx, c.tenantId);
      const batchLeft = rows.some((r) => r.batchNo === batchNo && OPEN.includes(r.status));
      if (!batchLeft) {
        const already = await tx.emailCampaignEvent.findFirst({ where: { tenantId: c.tenantId, campaignId: c.id, type: 'batch_done', batchNo } });
        if (!already) {
          await addEvent(tx, { tenantId: c.tenantId, campaignId: c.id, type: 'batch_done', batchNo });
          if (defaults.notify.batchDone) await this.notifications.send(tx, c.tenantId, [c.ownerId], { type: 'campaign.batch_done', title: `Batch ${batchNo} of ${c.name} is done`, link: `/app/campaigns/${c.id}` });
        }
      }
      if (!rows.some((r) => OPEN.includes(r.status)) && ['RUNNING', 'SCHEDULED'].includes(fresh.status)) {
        const done = await tx.emailCampaign.updateMany({ where: { id: c.id, status: { in: ['RUNNING', 'SCHEDULED'] } }, data: { status: 'COMPLETED', completedAt: new Date() } });
        if (done.count) {
          await addEvent(tx, { tenantId: c.tenantId, campaignId: c.id, type: 'completed', detail: `${sent.length} sent, ${failed} failed` });
          if (defaults.notify.completed) {
            await this.notifications.send(tx, c.tenantId, [c.ownerId], { type: 'campaign.completed', title: `Campaign finished: ${c.name}`, body: `${sent.length} sent, ${failed} failed.`, link: `/app/campaigns/${c.id}` });
          }
        }
      }
    });
  }

  /**
   * Replies and bounces come from Email Insights (the synced Outlook/Gmail inbox reads them): record them on the
   * campaign's timeline, tell the owner about replies, and pause a campaign whose bounces pass its limit.
   */
  async syncOutcomes(): Promise<void> {
    const since = new Date(Date.now() - 30 * 24 * HOUR);
    const tenants = await scanTenants(this.prisma.emailCampaign, { status: { in: ['SCHEDULED', 'RUNNING', 'PAUSED', 'COMPLETED'] }, updatedAt: { gte: since } });
    for (const tenantId of tenants) {
      await this.prisma.run({ tenantId }, async (tx) => {
        const campaigns = await tx.emailCampaign.findMany({ where: { tenantId, status: { in: ['SCHEDULED', 'RUNNING', 'PAUSED', 'COMPLETED'] }, updatedAt: { gte: since } } });
        if (!campaigns.length) return;
        const defaults = await loadDefaults(tx, tenantId);
        for (const c of campaigns) {
          const rows = await tx.emailCampaignRecipient.findMany({ where: { campaignId: c.id, status: 'SENT', trackedEmailId: { not: null } }, select: { id: true, batchNo: true, email: true, name: true, contactId: true, trackedEmailId: true, repliedAt: true } });
          if (!rows.length) continue;
          const out = await outcomes(tx, tenantId, rows.map((r) => r.trackedEmailId));
          let changed = false;
          for (const r of rows) {
            const o = out.get(r.trackedEmailId!);
            if (o?.repliedAt && !r.repliedAt) {
              await tx.emailCampaignRecipient.update({ where: { id: r.id }, data: { repliedAt: o.repliedAt } });
              await addEvent(tx, { tenantId, campaignId: c.id, recipientId: r.id, batchNo: r.batchNo, type: 'replied', at: o.repliedAt });
              if (defaults.notify.replied) {
                await this.notifications.send(tx, tenantId, [c.ownerId], { type: 'campaign.replied', title: `${r.name} replied to ${c.name}`, link: `/app/contacts/${r.contactId}`, contactId: r.contactId });
              }
              changed = true;
            }
            if (isBounced(o)) {
              const seen = await tx.emailCampaignEvent.findFirst({ where: { tenantId, recipientId: r.id, type: 'bounced' }, select: { id: true } });
              if (!seen) {
                await addEvent(tx, { tenantId, campaignId: c.id, recipientId: r.id, batchNo: r.batchNo, type: 'bounced', detail: o!.delivery });
                changed = true;
              }
            }
          }
          if (changed) await tx.emailCampaign.update({ where: { id: c.id }, data: { updatedAt: new Date() } });
        }
      });
    }
  }
}
