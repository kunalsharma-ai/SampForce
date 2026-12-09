import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma, TenantTx, TrackedEmail } from '@dealflow/database';
import {
  type DeliverabilityAlert,
  type EmailDeliverability,
  type EmailInsightsExportQuery,
  type EmailInsightsOverviewQuery,
  type InsightCampaignDetail,
  type InsightConversation,
  type InsightSuppressionRow,
  type SenderDomainHealth,
  type SendingAccountHealth,
  type SuppressionAddInput,
  type SuppressionQuery,
  type SuppressionReason,
  type UnmatchedReplyRow,
  pct,
} from '@dealflow/types';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../common/auth-context';
import { PrismaService } from '../common/prisma.service';
import { campaignKeyOf, campaignsOf, companiesOf, ratesOf, totalsOf, trendOf } from './aggregate';
import { EmailInsightsService } from './email-insights.service';
import { domainOf, EmailTracker } from './email-tracker.service';
import { type ExportFile, renderExport } from './insights-export';
import { DomainCheckCache } from './sender-domain';

const DAY = 86_400_000;

/**
 * The Email Insights views added on 2026-12-09: one campaign's report, a recipient conversation, the unmatched replies
 * queue, the do-not-email list and Deliverability. Same visibility as the rest of Email Insights: people see their own
 * emails, marketing:manage sees the whole workspace.
 */
@Injectable()
export class InsightsReportsService {
  readonly domains = new DomainCheckCache();

  constructor(
    private readonly prisma: PrismaService,
    private readonly insights: EmailInsightsService,
    private readonly tracker: EmailTracker,
    private readonly audit: AuditService,
  ) {}

  private mine(auth: AuthContext): Prisma.TrackedEmailWhereInput {
    return this.insights.scopeOf(auth) === 'own' ? { senderId: auth.userId } : {};
  }

  // ───────────── One campaign ─────────────

  campaign(auth: AuthContext, key: string, q: EmailInsightsOverviewQuery): Promise<InsightCampaignDetail> {
    return this.prisma.run(auth, async (tx) => {
      const { rows, range } = await this.insights.load(tx, auth, { ...q, campaign: key });
      let list = rows;
      if (!list.length) {
        // A campaign with nothing in this period still opens with its whole history.
        const id = key.split(':')[1] ?? '';
        const any = await tx.trackedEmail.findMany({
          where: { tenantId: auth.tenantId, ...this.mine(auth), OR: [{ emailCampaignId: id }, { campaignId: id }, { sequenceId: id }, { templateId: id }] },
          orderBy: { queuedAt: 'desc' },
          take: 50_000,
        });
        list = any.filter((r) => campaignKeyOf(r) === key);
        if (!list.length) throw new NotFoundException({ code: 'NOT_FOUND', message: 'No emails in this campaign yet.' });
      }
      const campaign = campaignsOf(list)[0]!;
      const [kind, id] = key.split(':');
      let meta: Pick<InsightCampaignDetail, 'createdAt' | 'ownerName' | 'audience' | 'recipients' | 'status'> = { createdAt: null, ownerName: null, audience: null, recipients: null, status: null };
      if (kind === 'campaign' && id) {
        const ec = await tx.emailCampaign.findFirst({ where: { id, tenantId: auth.tenantId }, select: { createdAt: true, ownerId: true, status: true, category: true, objective: true } });
        if (ec) {
          const owner = await tx.user.findUnique({ where: { id: ec.ownerId }, select: { name: true, email: true } });
          const recipients = await tx.emailCampaignRecipient.count({ where: { tenantId: auth.tenantId, campaignId: id } });
          meta = { createdAt: ec.createdAt.toISOString(), ownerName: owner ? owner.name || owner.email : null, audience: [ec.category, ec.objective].filter(Boolean).join(' · ') || null, recipients, status: ec.status };
        } else {
          const mc = await tx.campaign.findFirst({ where: { id, tenantId: auth.tenantId }, select: { createdAt: true, ownerId: true } });
          if (mc) {
            const owner = mc.ownerId ? await tx.user.findUnique({ where: { id: mc.ownerId }, select: { name: true, email: true } }) : null;
            meta = { ...meta, createdAt: mc.createdAt.toISOString(), ownerName: owner ? owner.name || owner.email : null };
          }
        }
      } else if (kind === 'sequence' && id) {
        const sq = await tx.sequence.findFirst({ where: { id, tenantId: auth.tenantId }, select: { createdAt: true, ownerId: true, status: true } });
        if (sq) {
          const owner = sq.ownerId ? await tx.user.findUnique({ where: { id: sq.ownerId }, select: { name: true, email: true } }) : null;
          meta = { ...meta, createdAt: sq.createdAt.toISOString(), ownerName: owner ? owner.name || owner.email : null, status: sq.status };
        }
      }
      if (meta.recipients === null) meta.recipients = new Set(list.map((r) => r.toAddress)).size;
      return {
        campaign,
        ...meta,
        trend: trendOf(list, q.interval, q.tz, rows.length ? range : spanOf(list)),
        companies: companiesOf(list).sort((a, b) => b.totals.total - a.totals.total).slice(0, 50),
      };
    });
  }

  // ───────────── Conversation with one recipient ─────────────

  conversation(auth: AuthContext, id: string): Promise<InsightConversation> {
    return this.prisma.run(auth, async (tx) => {
      const row = await tx.trackedEmail.findFirst({ where: { id, tenantId: auth.tenantId, ...this.mine(auth) } });
      if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Email not found.' });
      const [email] = await this.insights.toRows(tx, [row]);
      // The sender's synced mailboxes hold the replies; nothing from other people's mailboxes is shown.
      const conns = await tx.integrationConnection.findMany({ where: { tenantId: auth.tenantId, userId: row.senderId }, select: { id: true } });
      const since = new Date((row.sentAt ?? row.queuedAt).getTime() - 60_000);
      const messages = conns.length
        ? await tx.emailMessage.findMany({
            where: { tenantId: auth.tenantId, connectionId: { in: conns.map((c) => c.id) }, sentAt: { gte: since }, OR: [{ fromAddress: row.toAddress }, { toAddresses: { has: row.toAddress } }] },
            orderBy: { sentAt: 'asc' },
            take: 50,
            select: { id: true, direction: true, fromAddress: true, toAddresses: true, subject: true, snippet: true, sentAt: true },
          })
        : [];
      return {
        email: email!,
        messages: messages.map((m) => ({ id: m.id, direction: m.direction as 'INBOUND' | 'OUTBOUND', from: m.fromAddress, to: m.toAddresses, subject: m.subject, snippet: m.snippet ?? null, sentAt: m.sentAt.toISOString() })),
      };
    });
  }

  // ───────────── Unmatched replies ─────────────

  unmatched(auth: AuthContext): Promise<UnmatchedReplyRow[]> {
    return this.prisma.run(auth, async (tx) => {
      const own = this.insights.scopeOf(auth) === 'own';
      const rows = await tx.emailUnmatchedReply.findMany({ where: { tenantId: auth.tenantId, state: 'open', ...(own ? { userId: auth.userId } : {}) }, orderBy: { receivedAt: 'desc' }, take: 200 });
      const ids = [...new Set(rows.flatMap((r) => r.candidateIds))];
      const emails = ids.length ? await tx.trackedEmail.findMany({ where: { tenantId: auth.tenantId, id: { in: ids } } }) : [];
      const byId = new Map(emails.map((e) => [e.id, e]));
      const conns = await tx.integrationConnection.findMany({ where: { tenantId: auth.tenantId, id: { in: [...new Set(rows.map((r) => r.connectionId))] } }, select: { id: true, accountEmail: true } });
      const box = new Map(conns.map((c) => [c.id, c.accountEmail]));
      const names = await this.namesFor(tx, auth.tenantId, rows.map((r) => r.fromAddress));
      return rows.map((r) => ({
        id: r.id,
        fromAddress: r.fromAddress,
        fromName: names.get(r.fromAddress) ?? null,
        subject: r.subject,
        snippet: r.snippet ?? null,
        receivedAt: r.receivedAt.toISOString(),
        mailbox: box.get(r.connectionId) ?? '',
        candidates: r.candidateIds
          .map((id) => byId.get(id))
          .filter((e): e is TrackedEmail => !!e)
          .map((e) => ({ id: e.id, toAddress: e.toAddress, toName: e.toName ?? null, companyName: e.companyName, subject: e.subject, sentAt: e.sentAt?.toISOString() ?? null })),
      }));
    });
  }

  /** Matches an unmatched reply to the email it answers: it then counts as that email's reply everywhere. */
  async assignUnmatched(auth: AuthContext, id: string, emailId: string, meta: RequestMeta): Promise<{ ok: true }> {
    return this.prisma.run(auth, async (tx) => {
      const u = await this.openUnmatched(tx, auth, id);
      const row = await tx.trackedEmail.findFirst({ where: { id: emailId, tenantId: auth.tenantId, ...this.mine(auth) } });
      if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Email not found.' });
      await this.tracker.assignReply(tx, row, u.receivedAt, u.subject);
      await tx.emailUnmatchedReply.update({ where: { id: u.id }, data: { state: 'assigned', assignedEmailId: row.id, resolvedById: auth.userId, resolvedAt: new Date() } });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'email_insights.reply_matched', entityType: 'tracked_email', entityId: row.id, metadata: { from: u.fromAddress }, meta });
      return { ok: true as const };
    });
  }

  async dismissUnmatched(auth: AuthContext, id: string, meta: RequestMeta): Promise<{ ok: true }> {
    return this.prisma.run(auth, async (tx) => {
      const u = await this.openUnmatched(tx, auth, id);
      await tx.emailUnmatchedReply.update({ where: { id: u.id }, data: { state: 'dismissed', resolvedById: auth.userId, resolvedAt: new Date() } });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'email_insights.reply_dismissed', entityType: 'email_unmatched_reply', entityId: u.id, meta });
      return { ok: true as const };
    });
  }

  private async openUnmatched(tx: TenantTx, auth: AuthContext, id: string) {
    const own = this.insights.scopeOf(auth) === 'own';
    const u = await tx.emailUnmatchedReply.findFirst({ where: { id, tenantId: auth.tenantId, state: 'open', ...(own ? { userId: auth.userId } : {}) } });
    if (!u) throw new NotFoundException({ code: 'NOT_FOUND', message: 'This reply was already handled.' });
    return u;
  }

  // ───────────── Do-not-email list ─────────────

  suppressions(auth: AuthContext, q: SuppressionQuery): Promise<{ items: InsightSuppressionRow[]; total: number; counts: Record<SuppressionReason, number>; page: number; pageSize: number }> {
    return this.prisma.run(auth, async (tx) => {
      const where: Prisma.EmailSuppressionWhereInput = { tenantId: auth.tenantId, ...(q.reason ? { reason: q.reason } : {}), ...(q.q ? { email: { contains: q.q.toLowerCase() } } : {}) };
      const [rows, total, grouped] = await Promise.all([
        tx.emailSuppression.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
        tx.emailSuppression.count({ where }),
        tx.emailSuppression.groupBy({ by: ['reason'], where: { tenantId: auth.tenantId }, _count: { _all: true } }),
      ]);
      const counts: Record<SuppressionReason, number> = { UNSUBSCRIBED: 0, BOUNCED: 0, COMPLAINED: 0, MANUAL: 0 };
      for (const g of grouped) counts[g.reason as SuppressionReason] = g._count._all;
      const users = await tx.user.findMany({ where: { id: { in: rows.map((r) => r.createdById).filter((v): v is string => !!v) } }, select: { id: true, name: true, email: true } });
      const userName = new Map(users.map((u) => [u.id, u.name || u.email]));
      const last = await tx.trackedEmail.findMany({ where: { tenantId: auth.tenantId, toAddress: { in: rows.map((r) => r.email) } }, orderBy: { queuedAt: 'desc' }, select: { toAddress: true, companyName: true } });
      const company = new Map<string, string>();
      for (const l of last) if (!company.has(l.toAddress)) company.set(l.toAddress, l.companyName);
      return {
        items: rows.map((r) => ({
          email: r.email,
          reason: r.reason as SuppressionReason,
          note: r.note ?? null,
          createdAt: r.createdAt.toISOString(),
          createdByName: r.createdById ? (userName.get(r.createdById) ?? null) : null,
          emailId: r.emailId ?? null,
          companyName: company.get(r.email) ?? null,
        })),
        total,
        counts,
        page: q.page,
        pageSize: q.pageSize,
      };
    });
  }

  addSuppressions(auth: AuthContext, input: SuppressionAddInput, meta: RequestMeta): Promise<{ added: number }> {
    return this.prisma.run(auth, async (tx) => {
      const unique = [...new Set(input.emails)];
      const existing = new Set((await tx.emailSuppression.findMany({ where: { tenantId: auth.tenantId, email: { in: unique } }, select: { email: true } })).map((r) => r.email));
      const fresh = unique.filter((e) => !existing.has(e));
      for (const email of fresh) await tx.emailSuppression.create({ data: { tenantId: auth.tenantId, email, reason: 'MANUAL', createdById: auth.userId, note: input.note ?? null } });
      // Sequences stop for these people at once, as when the list is edited from Sequences.
      if (fresh.length) {
        await tx.sequenceEnrollment.updateMany({
          where: { tenantId: auth.tenantId, email: { in: fresh }, status: { in: ['ACTIVE', 'PAUSED'] } },
          data: { status: 'STOPPED', finishedAt: new Date(), nextRunAt: null, lastError: 'Added to the do-not-email list.' },
        });
      }
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'email_suppression.added', entityType: 'email_suppression', metadata: { count: fresh.length, from: 'email_insights' }, meta });
      return { added: fresh.length };
    });
  }

  /** People who unsubscribed or complained may only be emailed again with a reason in the audit log. */
  removeSuppression(auth: AuthContext, email: string, reason: string | undefined, meta: RequestMeta): Promise<void> {
    return this.prisma.run(auth, async (tx) => {
      const row = await tx.emailSuppression.findUnique({ where: { tenantId_email: { tenantId: auth.tenantId, email: email.toLowerCase() } } });
      if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: 'This address is not on the do-not-email list.' });
      if ((row.reason === 'UNSUBSCRIBED' || row.reason === 'COMPLAINED') && !reason?.trim()) {
        throw new BadRequestException({ code: 'REASON_REQUIRED', message: 'This person unsubscribed or reported spam. Say why they may be emailed again (for example, they asked to opt back in).' });
      }
      await tx.emailSuppression.delete({ where: { tenantId_email: { tenantId: auth.tenantId, email: row.email } } });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'email_suppression.removed', entityType: 'email_suppression', metadata: { email: row.email, was: row.reason, reason: reason?.trim() ?? null }, meta });
    });
  }

  // ───────────── Deliverability ─────────────

  async deliverability(auth: AuthContext, q: EmailInsightsOverviewQuery, fresh = false): Promise<EmailDeliverability> {
    const data = await this.prisma.run(auth, async (tx) => {
      const { rows, range } = await this.insights.load(tx, auth, q);
      const own = this.insights.scopeOf(auth) === 'own';
      const smtp = await tx.emailConnection.findMany({ where: { tenantId: auth.tenantId, kind: 'SMTP' }, select: { id: true, name: true, address: true, status: true, lastTestAt: true, lastError: true } });
      const mailboxes = await tx.integrationConnection.findMany({
        where: { tenantId: auth.tenantId, provider: { in: ['GOOGLE', 'MICROSOFT'] }, ...(own ? { userId: auth.userId } : {}) },
        select: { id: true, provider: true, accountEmail: true, status: true, lastSyncAt: true, lastError: true },
      });
      const suppressed = await tx.emailSuppression.count({ where: { tenantId: auth.tenantId } });
      const settings = await tx.emailTrackingSettings.findUnique({ where: { tenantId: auth.tenantId }, select: { bounceThreshold: true } });
      return { rows, range, smtp, mailboxes, suppressed, threshold: settings?.bounceThreshold ?? 5 };
    });
    const { rows, range, smtp, mailboxes, suppressed, threshold } = data;
    const connected = new Set(mailboxes.filter((m) => m.status !== 'DISCONNECTED').map((m) => m.accountEmail.toLowerCase()));
    const accounts: SendingAccountHealth[] = [
      ...smtp.map((c) => ({ id: c.id, kind: 'smtp' as const, name: c.name, address: c.address.toLowerCase(), status: c.status, readsReplies: connected.has(c.address.toLowerCase()), lastSyncAt: c.lastTestAt?.toISOString() ?? null, lastError: c.lastError ?? null })),
      ...mailboxes.map((m) => ({ id: m.id, kind: (m.provider === 'GOOGLE' ? 'google' : 'microsoft') as SendingAccountHealth['kind'], name: m.provider === 'GOOGLE' ? 'Gmail' : 'Microsoft 365', address: m.accountEmail.toLowerCase(), status: m.status, readsReplies: m.status !== 'DISCONNECTED', lastSyncAt: m.lastSyncAt?.toISOString() ?? null, lastError: m.lastError ?? null })),
    ];

    // Every domain the workspace sends from: addresses in the period's emails and every sending account.
    const byDomain = new Map<string, { addresses: Set<string>; rows: TrackedEmail[] }>();
    const add = (address: string, row?: TrackedEmail) => {
      const d = domainOf(address);
      if (!d) return;
      const e = byDomain.get(d) ?? { addresses: new Set<string>(), rows: [] };
      e.addresses.add(address.toLowerCase());
      if (row) e.rows.push(row);
      byDomain.set(d, e);
    };
    for (const r of rows) add(r.senderAddress, r);
    for (const a of accounts) add(a.address);
    const domains: SenderDomainHealth[] = [];
    for (const [domain, e] of [...byDomain.entries()].slice(0, 20)) {
      const checks = await this.domains.get(domain, fresh);
      const t = totalsOf(e.rows);
      domains.push({ ...checks, addresses: [...e.addresses].sort(), sent: t.sent, bounceRate: pct(t.softBounced + t.hardBounced, t.sent), rejectRate: pct(t.rejected, t.sent), complaintRate: pct(t.spamComplaints, t.sent) });
    }
    domains.sort((a, b) => b.sent - a.sent);

    const totals = totalsOf(rows);
    const rates = ratesOf(totals);
    const alerts: DeliverabilityAlert[] = [];
    const recommendations = new Set<string>();
    if (totals.sent >= 10 && rates.bounce + rates.rejected >= threshold) {
      alerts.push({ key: 'bounce_rate', tone: 'bad', title: `Bounce rate ${Math.round((rates.bounce + rates.rejected) * 10) / 10}% is above your ${threshold}% limit`, detail: 'Mailbox providers slow down or block senders whose mail bounces often.', link: '?view=bounces&bounce=any' });
      recommendations.add('Check addresses in the Email Verifier before sending, and remove the ones it marks invalid.');
    }
    if (totals.spamComplaints > 0 && rates.spamComplaint >= 0.1) {
      alerts.push({ key: 'complaints', tone: 'bad', title: `Spam complaint rate ${rates.spamComplaint}%`, detail: 'Gmail and Yahoo expect complaints below 0.1% (and never above 0.3%).', link: '?view=emails&spam=yes' });
      recommendations.add('Send only to people who expect your email, and make unsubscribing easy.');
    }
    for (const d of domains) {
      if (d.spf.state === 'fail') alerts.push({ key: `spf:${d.domain}`, tone: 'bad', title: `SPF problem on ${d.domain}`, detail: d.spf.note });
      if (d.dmarc.state === 'fail') alerts.push({ key: `dmarc:${d.domain}`, tone: 'warning', title: `No DMARC record on ${d.domain}`, detail: d.dmarc.note });
      if (d.dkim.state === 'warn') alerts.push({ key: `dkim:${d.domain}`, tone: 'warning', title: `No DKIM key found for ${d.domain}`, detail: d.dkim.note });
      if (d.spf.state !== 'pass') recommendations.add('Publish one SPF record that lists every service that sends for your domain, ending in ~all or -all.');
      if (d.dkim.state !== 'pass') recommendations.add('Switch on DKIM signing with your email provider (Microsoft 365: Defender portal → Email authentication → DKIM).');
      if (d.dmarc.state !== 'pass') recommendations.add('Add a DMARC record, starting with p=none and a report address, then move to quarantine.');
    }
    for (const a of accounts) {
      if (a.kind === 'smtp' && !a.readsReplies && a.status === 'ACTIVE') {
        alerts.push({ key: `reads:${a.id}`, tone: 'info', title: `Replies and bounces to ${a.address} are not read`, detail: 'Connect this mailbox as Gmail or Microsoft 365 in Integrations so SampForce sees bounces and replies to it.', link: '/app/integrations' });
      }
      if (a.status === 'ERROR' || (a.kind !== 'smtp' && a.status === 'ERROR')) {
        alerts.push({ key: `account:${a.id}`, tone: 'bad', title: `${a.address} reports a problem`, detail: a.lastError ?? 'The last test or sync failed.', link: a.kind === 'smtp' ? '/app/communication-settings' : '/app/integrations' });
      }
    }
    recommendations.add('Warm up a new domain slowly: a few dozen emails a day, growing week by week.');
    recommendations.add('Write like a person: plain text, few links, no attachments in first emails.');
    return {
      domains,
      accounts,
      totals,
      rates,
      suppressed,
      trend: trendOf(rows, q.interval, q.tz, range),
      alerts,
      recommendations: [...recommendations],
      placementKnown: false,
    };
  }

  // ───────────── Export ─────────────

  export(auth: AuthContext, q: EmailInsightsExportQuery, meta: RequestMeta): Promise<ExportFile> {
    return this.prisma.run(auth, async (tx) => {
      const { rows, truncated, range } = await this.insights.load(tx, auth, q.view === 'bounces' && !q.bounce ? { ...q, bounce: 'problem' } : q);
      const totals = totalsOf(rows);
      const day = (d: Date) => new Date(d.getTime() + q.tz * 60_000).toISOString().slice(0, 10);
      const emails = q.view === 'emails' || q.view === 'bounces' ? await this.insights.toRows(tx, rows) : [];
      return {
        view: q.view,
        format: q.format,
        periodLabel: `${day(range.from)} to ${day(new Date(range.to.getTime() - 1))}`,
        totals,
        rates: ratesOf(totals),
        emails,
        campaigns: q.view === 'campaigns' ? campaignsOf(rows).sort((a, b) => (b.lastSentAt ?? '').localeCompare(a.lastSentAt ?? '')) : [],
        companies: q.view === 'companies' ? companiesOf(rows).sort((a, b) => b.totals.total - a.totals.total) : [],
        truncated,
      };
    }).then(async (input) => {
      const file = await renderExport(input);
      await this.prisma.run(auth, (tx) => this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'email_insights.exported', entityType: 'email_insights', metadata: { view: q.view, format: q.format }, meta }));
      return file;
    });
  }

  private async namesFor(tx: TenantTx, tenantId: string, addresses: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    if (!addresses.length) return out;
    const contacts = await tx.contact.findMany({ where: { tenantId, email: { in: [...new Set(addresses)], mode: 'insensitive' } }, select: { email: true, firstName: true, lastName: true } });
    for (const c of contacts) if (c.email) out.set(c.email.toLowerCase(), [c.firstName, c.lastName].filter(Boolean).join(' '));
    return out;
  }
}

function spanOf(rows: TrackedEmail[]): { from: Date; to: Date } {
  const times = rows.map((r) => (r.sentAt ?? r.queuedAt).getTime());
  const from = new Date(Math.min(...times));
  from.setUTCHours(0, 0, 0, 0);
  return { from, to: new Date(Math.max(...times) + DAY) };
}
