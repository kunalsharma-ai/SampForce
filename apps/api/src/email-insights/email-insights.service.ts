import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { EmailTrackingSettings, Prisma, TenantTx, TrackedEmail, TrackedEmailEvent } from '@dealflow/database';
import { problemOf, UNTRACKABLE_SOURCES } from '@dealflow/types';
import type {
  DeliveryEvidence,
  EmailInsightsCompaniesQuery,
  EmailInsightsFilter,
  EmailInsightsListQuery,
  EmailInsightsOverview,
  EmailInsightsOverviewQuery,
  EmailInsightStatus,
  EmailTrackingSettingsInput,
  EmailTrackingSettingsRow,
  EventCertainty,
  EventSource,
  InsightCampaignRow,
  InsightCompanyDetail,
  InsightPersonDetail,
  InsightSenderOption,
  InsightVerification,
  TrackedDeliveryState,
  TrackedEmailDetail,
  TrackedEmailEventRow,
  TrackedEmailRow,
  TrackedEmailSource,
  TrackedEventType,
} from '@dealflow/types';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../common/auth-context';
import { PrismaService } from '../common/prisma.service';
import { campaignsOf, companiesOf, matchesFilter, notesOf, peopleOf, ratesOf, subjectsOf, totalsOf, trendOf } from './aggregate';

/** Most emails one report reads; the newest are kept when a period holds more. */
export const REPORT_ROW_CAP = 50_000;
const DAY = 86_400_000;

/**
 * Email Insights reports (ADR 0115). People see the emails they sent; marketing:manage sees the whole workspace and
 * can narrow it to one sender.
 */
@Injectable()
export class EmailInsightsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  scopeOf(auth: AuthContext): 'team' | 'own' {
    return auth.permissions.includes('marketing:manage') ? 'team' : 'own';
  }

  /** The date range of a filter: whole days in the viewer's time zone; the last 30 days by default. */
  rangeOf(f: EmailInsightsFilter): { from: Date; to: Date } {
    const offset = f.tz * 60_000;
    const day = (s: string) => Date.parse(`${s}T00:00:00Z`) - offset;
    const todayLocal = new Date(Date.now() + offset).toISOString().slice(0, 10);
    const to = day(f.to ?? todayLocal) + DAY;
    const from = f.from ? day(f.from) : to - 30 * DAY;
    return { from: new Date(Math.min(from, to - DAY)), to: new Date(to) };
  }

  private senderWhere(auth: AuthContext, sender: string | undefined): Prisma.TrackedEmailWhereInput {
    if (this.scopeOf(auth) === 'own') return { senderId: auth.userId };
    if (!sender) return {};
    return { senderId: sender === 'me' ? auth.userId : sender };
  }

  /** Emails in range for the caller, newest first, with every filter applied. */
  async load(tx: TenantTx, auth: AuthContext, f: EmailInsightsFilter, rangeOverride?: { from: Date; to: Date }): Promise<{ rows: TrackedEmail[]; truncated: boolean; range: { from: Date; to: Date } }> {
    const range = rangeOverride ?? this.rangeOf(f);
    const raw = await tx.trackedEmail.findMany({
      where: { tenantId: auth.tenantId, queuedAt: { gte: range.from, lt: range.to }, ...this.senderWhere(auth, f.sender), ...(f.company ? { companyKey: f.company } : {}) },
      orderBy: { queuedAt: 'desc' },
      take: REPORT_ROW_CAP + 1,
    });
    const truncated = raw.length > REPORT_ROW_CAP;
    const rows = (truncated ? raw.slice(0, REPORT_ROW_CAP) : raw).filter((r) => matchesFilter(r, f));
    return { rows, truncated, range };
  }

  overview(auth: AuthContext, q: EmailInsightsOverviewQuery): Promise<EmailInsightsOverview> {
    return this.prisma.run(auth, async (tx) => {
      const { rows, truncated, range } = await this.load(tx, auth, q);
      const totals = totalsOf(rows);
      const companies = companiesOf(rows);
      const campaigns = campaignsOf(rows);
      // The same length of time just before, for "compared with the previous period" on every card.
      const span = range.to.getTime() - range.from.getTime();
      const prevRange = { from: new Date(range.from.getTime() - span), to: range.from };
      const prev = await this.load(tx, auth, q, prevRange);
      const prevTotals = totalsOf(prev.rows);
      return {
        totals,
        rates: ratesOf(totals),
        previous: { from: prevRange.from.toISOString(), to: prevRange.to.toISOString(), totals: prevTotals, rates: ratesOf(prevTotals) },
        range: { from: range.from.toISOString(), to: range.to.toISOString() },
        verification: await verificationOf(tx, auth.tenantId, rows),
        opensTotal: rows.reduce((n, r) => n + r.openCount, 0),
        clicksTotal: rows.reduce((n, r) => n + r.clickCount, 0),
        trend: trendOf(rows, q.interval, q.tz, range),
        topCompanies: [...companies].sort((a, b) => b.totals.total - a.totals.total).slice(0, 12),
        campaigns: campaigns.sort((a, b) => b.totals.total - a.totals.total).slice(0, 12),
        notes: notesOf(rows, companies, campaigns, subjectsOf(rows)),
        truncated,
        scope: this.scopeOf(auth),
        generatedAt: new Date().toISOString(),
      };
    });
  }

  companies(auth: AuthContext, q: EmailInsightsCompaniesQuery) {
    return this.prisma.run(auth, async (tx) => {
      const { rows, truncated } = await this.load(tx, auth, q);
      const all = companiesOf(rows);
      const by: Record<EmailInsightsCompaniesQuery['sort'], (a: (typeof all)[number], b: (typeof all)[number]) => number> = {
        emails_desc: (a, b) => b.totals.total - a.totals.total,
        open_rate_desc: (a, b) => b.rates.open - a.rates.open || b.totals.sent - a.totals.sent,
        open_rate_asc: (a, b) => a.rates.open - b.rates.open || b.totals.sent - a.totals.sent,
        reply_rate_desc: (a, b) => b.rates.reply - a.rates.reply || b.totals.sent - a.totals.sent,
        bounce_rate_desc: (a, b) => b.rates.bounce + b.rates.rejected - (a.rates.bounce + a.rates.rejected),
        name_asc: (a, b) => a.name.localeCompare(b.name),
        last_sent_desc: (a, b) => (b.lastSentAt ?? '').localeCompare(a.lastSentAt ?? ''),
      };
      all.sort(by[q.sort]);
      const start = (q.page - 1) * q.pageSize;
      return { items: all.slice(start, start + q.pageSize), total: all.length, page: q.page, pageSize: q.pageSize, truncated };
    });
  }

  company(auth: AuthContext, key: string, q: EmailInsightsOverviewQuery): Promise<InsightCompanyDetail> {
    return this.prisma.run(auth, async (tx) => {
      const { rows, range } = await this.load(tx, auth, { ...q, company: key });
      if (!rows.length) {
        // A company with nothing in this period still opens, with zeros, when it exists.
        const any = await tx.trackedEmail.findFirst({ where: { tenantId: auth.tenantId, companyKey: key, ...this.senderWhere(auth, q.sender) }, orderBy: { queuedAt: 'desc' } });
        if (!any) throw new NotFoundException({ code: 'NOT_FOUND', message: 'No emails to this company yet.' });
        const company = companiesOf([any])[0]!;
        const zero = totalsOf([]);
        return { company: { ...company, totals: zero, rates: ratesOf(zero), lastSentAt: company.lastSentAt }, people: [], trend: trendOf([], q.interval, q.tz, range), notes: [] };
      }
      const company = companiesOf(rows)[0]!;
      const people = peopleOf(rows, (r) => r.status as EmailInsightStatus).sort((a, b) => (b.lastSentAt ?? '').localeCompare(a.lastSentAt ?? ''));
      return { company, people, trend: trendOf(rows, q.interval, q.tz, range), notes: notesOf(rows, [], campaignsOf(rows), subjectsOf(rows)) };
    });
  }

  campaigns(auth: AuthContext, q: EmailInsightsFilter): Promise<{ items: InsightCampaignRow[]; truncated: boolean }> {
    return this.prisma.run(auth, async (tx) => {
      const { rows, truncated } = await this.load(tx, auth, q);
      return { items: campaignsOf(rows).sort((a, b) => (b.lastSentAt ?? '').localeCompare(a.lastSentAt ?? '')), truncated };
    });
  }

  emails(auth: AuthContext, q: EmailInsightsListQuery): Promise<{ items: TrackedEmailRow[]; total: number; page: number; pageSize: number; truncated: boolean }> {
    return this.prisma.run(auth, async (tx) => {
      const { rows, truncated } = await this.load(tx, auth, q);
      const t = (r: TrackedEmail) => (r.sentAt ?? r.queuedAt).getTime();
      const sorters: Record<EmailInsightsListQuery['sort'], (a: TrackedEmail, b: TrackedEmail) => number> = {
        sent_desc: (a, b) => t(b) - t(a),
        sent_asc: (a, b) => t(a) - t(b),
        opens_desc: (a, b) => b.openCount - a.openCount || t(b) - t(a),
        name_asc: (a, b) => (a.toName ?? a.toAddress).localeCompare(b.toName ?? b.toAddress),
        company_asc: (a, b) => a.companyName.localeCompare(b.companyName) || t(b) - t(a),
      };
      rows.sort(sorters[q.sort]);
      const start = (q.page - 1) * q.pageSize;
      const page = rows.slice(start, start + q.pageSize);
      return { items: await this.toRows(tx, page), total: rows.length, page: q.page, pageSize: q.pageSize, truncated };
    });
  }

  /** Every email a filtered report holds, for exports. */
  exportRows(auth: AuthContext, q: EmailInsightsFilter): Promise<{ rows: TrackedEmailRow[]; truncated: boolean }> {
    return this.prisma.run(auth, async (tx) => {
      const { rows, truncated } = await this.load(tx, auth, q);
      return { rows: await this.toRows(tx, rows), truncated };
    });
  }

  email(auth: AuthContext, id: string): Promise<TrackedEmailDetail> {
    return this.prisma.run(auth, async (tx) => {
      const row = await tx.trackedEmail.findFirst({ where: { id, tenantId: auth.tenantId }, include: { events: { orderBy: { at: 'asc' } } } });
      if (!row || (this.scopeOf(auth) === 'own' && row.senderId !== auth.userId)) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Email not found.' });
      const [base] = await this.toRows(tx, [row]);
      return { ...base!, serverResponse: row.serverResponse, events: row.events.map(toEventRow) };
    });
  }

  person(auth: AuthContext, address: string): Promise<InsightPersonDetail> {
    const email = address.trim().toLowerCase();
    return this.prisma.run(auth, async (tx) => {
      const rows = await tx.trackedEmail.findMany({
        where: { tenantId: auth.tenantId, toAddress: email, ...this.senderWhere(auth, undefined) },
        include: { events: { orderBy: { at: 'asc' } } },
        orderBy: { queuedAt: 'desc' },
        take: 500,
      });
      if (!rows.length) throw new NotFoundException({ code: 'NOT_FOUND', message: 'No emails to this address yet.' });
      const last = rows[0]!;
      const timeline = rows
        .flatMap((r) => r.events.map((e, i) => ({ row: { ...toEventRow(e), subject: r.subject }, i })))
        // Newest first; events of the same moment keep their recorded order (sent before accepted), reversed.
        .sort((a, b) => b.row.at.localeCompare(a.row.at) || b.i - a.i)
        .map((x) => x.row)
        .slice(0, 1000);
      return {
        address: email,
        name: last.toName,
        designation: last.designation,
        companyKey: last.companyKey,
        companyName: last.companyName,
        contactId: last.contactId,
        leadId: last.leadId,
        totals: totalsOf(rows),
        emails: await this.toRows(tx, rows),
        timeline,
      };
    });
  }

  senders(auth: AuthContext): Promise<InsightSenderOption[]> {
    return this.prisma.run(auth, async (tx) => {
      if (this.scopeOf(auth) === 'own') {
        const me = await tx.user.findUnique({ where: { id: auth.userId }, select: { id: true, name: true, email: true } });
        return me ? [{ id: me.id, name: me.name || me.email }] : [];
      }
      const ids = (await tx.trackedEmail.findMany({ where: { tenantId: auth.tenantId }, distinct: ['senderId'], select: { senderId: true }, take: 500 })).map((r) => r.senderId);
      const users = await tx.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } });
      return users.map((u) => ({ id: u.id, name: u.name || u.email })).sort((a, b) => a.name.localeCompare(b.name));
    });
  }

  settings(auth: AuthContext): Promise<EmailTrackingSettingsRow> {
    return this.prisma.run(auth, async (tx) => {
      const s = await tx.emailTrackingSettings.findUnique({ where: { tenantId: auth.tenantId } });
      return settingsRow(s);
    });
  }

  saveSettings(auth: AuthContext, input: EmailTrackingSettingsInput, meta: RequestMeta): Promise<EmailTrackingSettingsRow> {
    if (this.scopeOf(auth) !== 'team') throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Only people who manage marketing can change tracking for the workspace.' });
    return this.prisma.run(auth, async (tx) => {
      const s = await tx.emailTrackingSettings.upsert({
        where: { tenantId: auth.tenantId },
        create: { tenantId: auth.tenantId, ...input, updatedBy: auth.userId },
        update: { ...input, updatedBy: auth.userId },
      });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'email_insights.settings_updated', entityType: 'email_tracking_settings', entityId: s.id, metadata: { ...input }, meta });
      return settingsRow(s);
    });
  }

  async toRows(tx: TenantTx, rows: TrackedEmail[]): Promise<TrackedEmailRow[]> {
    const ids = [...new Set(rows.map((r) => r.senderId))];
    const users = ids.length ? await tx.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } }) : [];
    const names = new Map(users.map((u) => [u.id, u.name || u.email]));
    return rows.map((r) => toRow(r, names.get(r.senderId) ?? null));
  }
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

export function toRow(r: TrackedEmail, senderName: string | null): TrackedEmailRow {
  return {
    id: r.id,
    groupId: r.groupId,
    source: r.source as TrackedEmailSource,
    status: r.status as EmailInsightStatus,
    delivery: r.delivery as TrackedDeliveryState,
    deliveryEvidence: (r.deliveryEvidence as DeliveryEvidence | null) ?? null,
    recipientType: (r.recipientType as TrackedEmailRow['recipientType']) ?? 'to',
    toAddress: r.toAddress,
    toName: r.toName ?? null,
    designation: r.designation ?? null,
    contactId: r.contactId ?? null,
    leadId: r.leadId ?? null,
    companyKey: r.companyKey,
    companyId: r.companyId ?? null,
    companyName: r.companyName,
    subject: r.subject,
    campaignName: r.campaignName ?? null,
    sequenceName: r.sequenceName ?? null,
    templateName: r.templateName ?? null,
    senderId: r.senderId,
    senderName,
    senderAddress: r.senderAddress,
    queuedAt: r.queuedAt.toISOString(),
    sentAt: iso(r.sentAt),
    deliveredAt: iso(r.deliveredAt),
    trackOpens: r.trackOpens,
    trackClicks: r.trackClicks,
    sharedTracking: r.sharedTracking,
    firstOpenedAt: iso(r.firstOpenedAt),
    lastOpenedAt: iso(r.lastOpenedAt),
    openCount: r.openCount,
    uncertainOpenCount: r.uncertainOpenCount,
    firstClickedAt: iso(r.firstClickedAt),
    clickCount: r.clickCount,
    uncertainClickCount: r.uncertainClickCount,
    repliedAt: iso(r.repliedAt),
    bouncedAt: iso(r.bouncedAt),
    bounceCode: r.bounceCode ?? null,
    bounceReason: r.bounceReason ?? null,
    failureReason: r.failureReason ?? null,
    unsubscribedAt: iso(r.unsubscribedAt),
    complainedAt: iso(r.complainedAt),
    junkAt: iso(r.junkAt),
    problem: problemOf({ delivery: r.delivery as TrackedDeliveryState, bounceCode: r.bounceCode, bounceReason: r.bounceReason, failureReason: r.failureReason }),
    untrackable: UNTRACKABLE_SOURCES.includes(r.source as TrackedEmailSource),
  };
}

function settingsRow(s: EmailTrackingSettings | null): EmailTrackingSettingsRow {
  return {
    trackOpens: s?.trackOpens ?? true,
    trackClicks: s?.trackClicks ?? true,
    skipInternal: s?.skipInternal ?? true,
    alertReplies: s?.alertReplies ?? true,
    alertBounceRate: s?.alertBounceRate ?? true,
    bounceThreshold: s?.bounceThreshold ?? 5,
    alertComplaints: s?.alertComplaints ?? true,
    alertFailures: s?.alertFailures ?? true,
    alertClicks: s?.alertClicks ?? false,
    updatedAt: s?.updatedAt.toISOString() ?? null,
  };
}

/** What the Email Verifier knows about the period's distinct recipients (valid, invalid, risky, never checked). */
export async function verificationOf(tx: TenantTx, tenantId: string, rows: TrackedEmail[]): Promise<InsightVerification> {
  const addresses = [...new Set(rows.map((r) => r.toAddress))];
  const out: InsightVerification = { recipients: addresses.length, valid: 0, invalid: 0, risky: 0, unchecked: 0 };
  const status = new Map<string, string | null>();
  for (let i = 0; i < addresses.length; i += 1000) {
    const chunk = addresses.slice(i, i + 1000);
    for (const c of await tx.emailCheck.findMany({ where: { tenantId, email: { in: chunk } }, select: { email: true, status: true } })) status.set(c.email, c.status ?? null);
  }
  for (const a of addresses) {
    const st = status.get(a);
    if (st === 'valid') out.valid++;
    else if (st === 'invalid') out.invalid++;
    else if (st) out.risky++;
    else out.unchecked++;
  }
  return out;
}

function toEventRow(e: TrackedEmailEvent): TrackedEmailEventRow {
  return {
    id: e.id,
    emailId: e.emailId,
    type: e.type as TrackedEventType,
    at: e.at.toISOString(),
    certainty: e.certainty as EventCertainty,
    source: e.source as EventSource,
    reason: e.reason ?? null,
    detail: e.detail ?? null,
    url: e.url ?? null,
  };
}
