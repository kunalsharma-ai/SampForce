import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Workbook } from 'exceljs';
import type { EmailCampaign, Prisma, TenantTx } from '@dealflow/database';
import {
  type EmailCampaignAudience,
  type EmailCampaignAudienceQuery,
  type EmailCampaignAudienceRow,
  type EmailCampaignDefaults,
  type EmailCampaignDetail,
  type EmailCampaignEmailRow,
  type EmailCampaignEmailsQuery,
  type EmailCampaignEventRow,
  type EmailCampaignInput,
  type EmailCampaignOverview,
  type EmailCampaignPlanInput,
  type EmailCampaignRow,
  type EmailCampaignSender,
  type EmailCampaignSkipReason,
  type EmailCampaignTimeline,
  EMAIL_CAMPAIGN_SKIP_LABELS,
  type Plan,
  type PlanIssue,
  planCampaign,
  providerLimits,
  startOfDayIn,
} from '@dealflow/types';
import { toCsv } from '../crm/csv';
import type { AuthContext, RequestMeta } from '../common/auth-context';
import { API_ENV, type ApiEnv } from '../common/env';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CommSettingsService } from '../communication-settings/comm-settings.service';
import { contactScope, personRefs, visibility } from '../crm/visibility';
import { NotificationsService } from '../notifications/notifications.service';
import { MasterApprovalsService } from '../master-data/master-approvals.service';
import { CampaignSender } from './campaign-sender.service';
import { addEvent, batchRows, campaignRow, countRows, DUE, emailRow, loadDefaults, outcomes, planInput, planOf, safetyOf, UNSENT } from './campaign-store';
import { smtpTransport } from '../communication-settings/smtp-connection';
import { CommStore } from '../communication-settings/comm-store';
import { IntegrationsService } from '../integrations/integrations.service';

const MIN = 60_000;
const DAY = 86_400_000;
const AUDIENCE_CAP = 5000;
const notFound = () => new NotFoundException({ code: 'NOT_FOUND', message: 'Campaign not found.' });
const invalid = (message: string) => new BadRequestException({ code: 'VALIDATION_FAILED', message });

/**
 * Email campaigns (ADR 0132): build the audience, plan every email's time in batches, launch, pause, resume, stop,
 * and the lists and reports. Sending itself is CampaignSender, from the worker.
 */
@Injectable()
export class EmailCampaignsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly comm: CommSettingsService,
    private readonly store: CommStore,
    private readonly integrations: IntegrationsService,
    private readonly sender: CampaignSender,
    private readonly notifications: NotificationsService,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly master: MasterApprovalsService,
  ) {}

  /** Everyone with marketing:manage sees every campaign; others see their own. */
  private scope(auth: AuthContext): Prisma.EmailCampaignWhereInput {
    return auth.permissions.includes('marketing:manage') ? { tenantId: auth.tenantId } : { tenantId: auth.tenantId, ownerId: auth.userId };
  }

  private async own(tx: TenantTx, auth: AuthContext, id: string): Promise<EmailCampaign> {
    const c = await tx.emailCampaign.findFirst({ where: { ...this.scope(auth), id } });
    if (!c) throw notFound();
    return c;
  }

  // ───────────── Settings ─────────────

  settings(auth: AuthContext): Promise<EmailCampaignDefaults> {
    return this.prisma.run(auth, (tx) => loadDefaults(tx, auth.tenantId));
  }

  saveSettings(auth: AuthContext, input: EmailCampaignDefaults, meta: RequestMeta): Promise<EmailCampaignDefaults> {
    return this.prisma.run(auth, async (tx) => {
      await tx.emailCampaignSettings.upsert({
        where: { tenantId: auth.tenantId },
        create: { tenantId: auth.tenantId, defaults: input as unknown as Prisma.InputJsonValue, updatedBy: auth.userId },
        update: { defaults: input as unknown as Prisma.InputJsonValue, updatedBy: auth.userId },
      });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'email_campaign.settings_updated', entityType: 'email_campaign_settings', entityId: auth.tenantId, metadata: {}, meta });
      return loadDefaults(tx, auth.tenantId);
    });
  }

  // ───────────── Senders ─────────────

  /** SMTP accounts this person may send from (Communication Settings) and their own Outlook / Gmail connection. */
  async senders(auth: AuthContext): Promise<EmailCampaignSender[]> {
    const mine = await this.comm.mine(auth);
    return this.prisma.run(auth, async (tx) => {
      const accounts = mine.length ? await tx.emailAccount.findMany({ where: { tenantId: auth.tenantId, id: { in: mine.map((m) => m.id) } }, select: { id: true, provider: true, smtpId: true } }) : [];
      const byId = new Map(accounts.map((a) => [a.id, a]));
      const out: EmailCampaignSender[] = mine.map((m) => {
        const a = byId.get(m.id);
        const ready = m.canSend && m.status === 'ACTIVE' && !!a?.smtpId && m.health !== 'error';
        return {
          kind: 'SMTP',
          id: m.id,
          label: m.name,
          address: m.address,
          provider: a?.provider ?? 'custom',
          limits: providerLimits(a?.provider),
          ready,
          problem: !m.canSend ? 'You may not send from this account.' : m.status !== 'ACTIVE' ? 'This account is switched off.' : !a?.smtpId ? 'This account has no SMTP connection yet.' : m.health === 'error' ? 'The last send or test through this account failed. Test it in Communication Settings.' : null,
        };
      });
      const boxes = await tx.integrationConnection.findMany({ where: { tenantId: auth.tenantId, userId: auth.userId, provider: { in: ['MICROSOFT', 'GOOGLE'] }, status: { not: 'DISCONNECTED' } } });
      for (const b of boxes) {
        const provider = b.provider === 'MICROSOFT' ? 'microsoft365' : 'gmail';
        out.push({
          kind: 'MAILBOX', id: b.id, label: b.provider === 'MICROSOFT' ? 'Your Outlook (Microsoft 365)' : 'Your Gmail', address: b.accountEmail, provider, limits: providerLimits(provider),
          ready: b.status === 'CONNECTED', problem: b.status === 'CONNECTED' ? null : 'The sign-in expired. Reconnect it in Integrations.',
        });
      }
      return out;
    });
  }

  private async resolveSender(auth: AuthContext, input: { method: string; emailAccountId?: string | null }): Promise<{ sender: EmailCampaignSender; connectionId: string | null; emailAccountId: string | null }> {
    const all = await this.senders(auth);
    const sender = input.method === 'SMTP' ? all.find((s) => s.kind === 'SMTP' && s.id === input.emailAccountId) : all.find((s) => s.kind === 'MAILBOX' && (!input.emailAccountId || s.id === input.emailAccountId));
    if (!sender) {
      throw invalid(input.method === 'SMTP' ? 'Choose an SMTP account you may send from (Communication Settings).' : 'Connect your Outlook or Gmail in Integrations first.');
    }
    return { sender, connectionId: sender.kind === 'MAILBOX' ? sender.id : null, emailAccountId: sender.kind === 'SMTP' ? sender.id : null };
  }

  // ───────────── Audience ─────────────

  audience(auth: AuthContext, q: EmailCampaignAudienceQuery): Promise<EmailCampaignAudience> {
    return this.prisma.run(auth, (tx) => this.audienceIn(tx, auth, q));
  }

  private async audienceIn(tx: TenantTx, auth: AuthContext, q: EmailCampaignAudienceQuery): Promise<EmailCampaignAudience> {
    const v = await visibility(tx, auth);
    const and: Prisma.ContactWhereInput[] = [{ tenantId: auth.tenantId, deletedAt: null }, contactScope(v)];
    const who: Prisma.ContactWhereInput[] = [];
    if (q.companyIds?.length) who.push({ companyId: { in: q.companyIds } });
    if (q.contactIds?.length) who.push({ id: { in: q.contactIds } });
    const companyWhere: Prisma.CompanyWhereInput = {};
    // Master Data targeting (ADR 0151): a company is in an industry when it is its main one or one of its others.
    if (q.industries?.length) companyWhere.OR = [{ industry: { in: q.industries } }, { industries: { hasSome: q.industries } }];
    if (q.companySizes?.length) companyWhere.companySize = { in: q.companySizes };
    if (q.cities?.length) companyWhere.city = { in: q.cities };
    const companyFiltered = Object.keys(companyWhere).length > 0;
    // Department and designation alone (Industry → Department → Designation with no industry chosen) also target.
    const byRole = !!(q.departments?.length || q.designations?.length);
    if (!who.length && !companyFiltered && !q.q && !byRole) return { rows: [], eligible: 0, excluded: 0, facets: { departments: [], designations: [], industries: [], countries: [], cities: [], companySizes: [] }, truncated: false };
    if (who.length) and.push({ OR: who });
    if (companyFiltered) {
      const ids = await tx.company.findMany({ where: { tenantId: auth.tenantId, deletedAt: null, ...companyWhere }, select: { id: true }, take: 2000 });
      and.push({ companyId: { in: ids.map((c) => c.id) } });
    }
    if (q.q) {
      const like = { contains: q.q, mode: 'insensitive' as const };
      and.push({ OR: [{ firstName: like }, { lastName: like }, { email: like }, { jobTitle: like }, { department: like }] });
    }
    if (byRole && !who.length && !companyFiltered && !q.q) {
      // Only the department / designation: the people written with those names or their other names.
      const lists = await this.master.lists(tx, auth.tenantId);
      const spelled = (kind: 'DEPARTMENT' | 'DESIGNATION', names?: string[]) =>
        (names ?? []).flatMap((n) => {
          const row = lists[kind].rows.find((r) => r.name.toLowerCase() === n.trim().toLowerCase());
          return [n, ...(row?.aliases ?? [])];
        });
      const or: Prisma.ContactWhereInput[] = [];
      if (q.designations?.length) or.push({ jobTitle: { in: spelled('DESIGNATION', q.designations) } }, { designation: { in: spelled('DESIGNATION', q.designations) } });
      else if (q.departments?.length) or.push({ department: { in: spelled('DEPARTMENT', q.departments) } });
      and.push({ OR: or });
    }
    // Facets come from the chosen people before the department / designation / country filters.
    const base = await tx.contact.findMany({
      where: { AND: and },
      select: { id: true, firstName: true, lastName: true, email: true, emailStatus: true, marketingConsent: true, jobTitle: true, department: true, country: true, companyId: true, initialEmailAt: true },
      orderBy: [{ companyId: 'asc' }, { firstName: 'asc' }],
      take: AUDIENCE_CAP + 1,
    });
    const truncated = base.length > AUDIENCE_CAP;
    const people = base.slice(0, AUDIENCE_CAP);
    const companyIds = [...new Set(people.map((p) => p.companyId).filter((v): v is string => !!v))];
    const companies = companyIds.length
      ? await tx.company.findMany({ where: { tenantId: auth.tenantId, id: { in: companyIds } }, select: { id: true, name: true, industry: true, country: true, city: true, companySize: true } })
      : [];
    const companyById = new Map(companies.map((c) => [c.id, c]));
    const facet = (vals: (string | null | undefined)[]) => [...new Set(vals.map((x) => x?.trim()).filter((x): x is string => !!x))].sort((a, b) => a.localeCompare(b));
    // Departments and designations as Master Data names them: "CEO" on a record is Chief Executive Officer.
    const lists = await this.master.lists(tx, auth.tenantId);
    const listedAs = (kind: 'DEPARTMENT' | 'DESIGNATION', v: string | null) => (v?.trim() ? (lists[kind].matcher.listed(v)?.name ?? v.trim()) : null);
    for (const p of people) {
      p.department = listedAs('DEPARTMENT', p.department);
      p.jobTitle = listedAs('DESIGNATION', p.jobTitle);
    }
    const facets = {
      departments: facet(people.map((p) => p.department)),
      designations: facet(people.map((p) => p.jobTitle)),
      industries: facet(companies.map((c) => c.industry)),
      countries: facet([...people.map((p) => p.country), ...companies.map((c) => c.country)]),
      cities: facet(companies.map((c) => c.city)),
      companySizes: facet(companies.map((c) => c.companySize)),
    };
    const lower = (list?: string[]) => (list?.length ? new Set(list.map((x) => x.trim().toLowerCase())) : null);
    const dep = lower(q.departments);
    const des = lower(q.designations);
    const cty = lower(q.countries);
    const chosen = people.filter((p) => {
      const co = p.companyId ? companyById.get(p.companyId) : undefined;
      if (dep && !dep.has((p.department ?? '').trim().toLowerCase())) return false;
      if (des && !des.has((p.jobTitle ?? '').trim().toLowerCase())) return false;
      if (cty && !cty.has((p.country ?? co?.country ?? '').trim().toLowerCase())) return false;
      return true;
    });

    const emails = [...new Set(chosen.map((p) => p.email?.trim().toLowerCase()).filter((e): e is string => !!e))];
    const suppressed = emails.length ? new Set((await tx.emailSuppression.findMany({ where: { tenantId: auth.tenantId, email: { in: emails } }, select: { email: true } })).map((s) => s.email.toLowerCase())) : new Set<string>();
    const ids = chosen.map((p) => p.id);
    const earlier = ids.length
      ? await tx.emailCampaignRecipient.findMany({
          where: { tenantId: auth.tenantId, contactId: { in: ids }, status: { notIn: ['SKIPPED', 'CANCELLED'] }, ...(q.campaignId ? { campaignId: { not: q.campaignId } } : {}) },
          select: { contactId: true, campaignId: true, status: true, sentAt: true },
          orderBy: { createdAt: 'desc' },
        })
      : [];
    const campaignNames = earlier.length
      ? new Map((await tx.emailCampaign.findMany({ where: { tenantId: auth.tenantId, id: { in: [...new Set(earlier.map((e) => e.campaignId))] } }, select: { id: true, name: true, status: true } })).map((c) => [c.id, c]))
      : new Map<string, { id: string; name: string; status: string }>();
    const previousBy = new Map<string, EmailCampaignAudienceRow['previous']>();
    for (const e of earlier) {
      const c = campaignNames.get(e.campaignId);
      // A draft is not "already emailed".
      if (!c || c.status === 'DRAFT') continue;
      previousBy.set(e.contactId, [...(previousBy.get(e.contactId) ?? []), { campaignId: e.campaignId, name: c.name, status: e.status, sentAt: e.sentAt?.toISOString() ?? null }]);
    }
    const seen = new Set<string>();
    const rows: EmailCampaignAudienceRow[] = chosen.map((p) => {
      const email = p.email?.trim().toLowerCase() || null;
      const previous = previousBy.get(p.id) ?? [];
      let skip: EmailCampaignSkipReason | null = null;
      if (!email) skip = 'no_email';
      else if (p.emailStatus === 'invalid') skip = 'invalid_email';
      else if (p.emailStatus === 'bounced') skip = 'bounced_email';
      else if (suppressed.has(email)) skip = 'unsubscribed';
      else if (p.marketingConsent === 'OPTED_OUT') skip = 'opted_out';
      else if (seen.has(email)) skip = 'duplicate_address';
      else if (previous.length && !q.allowRepeat) skip = 'already_emailed';
      if (email && !skip) seen.add(email);
      const co = p.companyId ? companyById.get(p.companyId) : undefined;
      return {
        contactId: p.id,
        name: [p.firstName, p.lastName].filter(Boolean).join(' '),
        email,
        designation: p.jobTitle,
        department: p.department,
        company: co ? { id: co.id, name: co.name } : null,
        industry: co?.industry ?? null,
        country: p.country ?? co?.country ?? null,
        skipReason: skip,
        previous,
        firstEmailSent: !!p.initialEmailAt,
      };
    });
    const eligible = rows.filter((r) => !r.skipReason).length;
    return { rows, eligible, excluded: rows.length - eligible, facets, truncated };
  }

  // ───────────── Create, edit, plan ─────────────

  async create(auth: AuthContext, input: EmailCampaignInput, meta: RequestMeta): Promise<EmailCampaignDetail> {
    const s = await this.resolveSender(auth, input);
    const id = await this.prisma.run(auth, async (tx) => {
      const defaults = await loadDefaults(tx, auth.tenantId);
      const safety = { ...defaults.safety, ...(input.safety ?? {}) };
      if (input.contactIds.length > defaults.maxPerCampaign) throw invalid(`A campaign can go to at most ${defaults.maxPerCampaign} people (Campaign Settings).`);
      const ownerId = input.ownerId && auth.permissions.includes('marketing:manage') ? input.ownerId : auth.userId;
      const c = await tx.emailCampaign.create({
        data: {
          tenantId: auth.tenantId, name: input.name, description: input.description ?? null, objective: input.objective ?? null, category: input.category ?? null, priority: input.priority,
          ownerId, status: 'DRAFT', method: input.method, emailAccountId: s.emailAccountId, connectionId: s.connectionId, senderAddress: s.sender.address, senderProvider: s.sender.provider,
          replyTo: input.replyTo ?? null, subject: input.subject, body: input.body, templateId: input.templateId ?? null,
          plan: input.plan as unknown as Prisma.InputJsonValue, safety: safety as unknown as Prisma.InputJsonValue, pausedBatches: [],
          marketingCampaignId: input.marketingCampaignId ?? null, createdById: auth.userId,
        },
      });
      await this.setRecipients(tx, auth, c, input.contactIds, safety.allowRepeat);
      await addEvent(tx, { tenantId: auth.tenantId, campaignId: c.id, type: 'created', actorId: auth.userId, detail: `${input.contactIds.length} people chosen` });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'email_campaign.created', entityType: 'email_campaign', entityId: c.id, metadata: { name: c.name, people: input.contactIds.length }, meta });
      return c.id;
    });
    return this.detail(auth, id);
  }

  /** A draft can change everything; once launched, only the future schedule (reschedule) changes. */
  async update(auth: AuthContext, id: string, input: EmailCampaignInput, meta: RequestMeta): Promise<EmailCampaignDetail> {
    const s = await this.resolveSender(auth, input);
    await this.prisma.run(auth, async (tx) => {
      const c = await this.own(tx, auth, id);
      if (c.status !== 'DRAFT') throw new ConflictException({ code: 'CAMPAIGN_LAUNCHED', message: 'This campaign has been launched. Pause it to change its future schedule.' });
      const defaults = await loadDefaults(tx, auth.tenantId);
      const safety = { ...safetyOf(c), ...(input.safety ?? {}) };
      if (input.contactIds.length > defaults.maxPerCampaign) throw invalid(`A campaign can go to at most ${defaults.maxPerCampaign} people (Campaign Settings).`);
      const updated = await tx.emailCampaign.update({
        where: { id: c.id },
        data: {
          name: input.name, description: input.description ?? null, objective: input.objective ?? null, category: input.category ?? null, priority: input.priority,
          method: input.method, emailAccountId: s.emailAccountId, connectionId: s.connectionId, senderAddress: s.sender.address, senderProvider: s.sender.provider,
          replyTo: input.replyTo ?? null, subject: input.subject, body: input.body, templateId: input.templateId ?? null,
          plan: input.plan as unknown as Prisma.InputJsonValue, safety: safety as unknown as Prisma.InputJsonValue, marketingCampaignId: input.marketingCampaignId ?? null,
        },
      });
      await tx.emailCampaignRecipient.deleteMany({ where: { campaignId: c.id } });
      await this.setRecipients(tx, auth, updated, input.contactIds, safety.allowRepeat);
      await addEvent(tx, { tenantId: auth.tenantId, campaignId: c.id, type: 'edited', actorId: auth.userId });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'email_campaign.updated', entityType: 'email_campaign', entityId: c.id, metadata: { name: input.name }, meta });
    });
    return this.detail(auth, id);
  }

  /** Stores the chosen people as DRAFT (or SKIPPED with why), in the order chosen. Batches are given at launch. */
  private async setRecipients(tx: TenantTx, auth: AuthContext, c: EmailCampaign, contactIds: string[], allowRepeat: boolean): Promise<void> {
    const order = new Map(contactIds.map((id, i) => [id, i]));
    const aud = await this.audienceIn(tx, auth, { contactIds, campaignId: c.id, allowRepeat });
    const rows = aud.rows.sort((a, b) => (order.get(a.contactId) ?? 0) - (order.get(b.contactId) ?? 0));
    if (!rows.length) throw invalid('None of the chosen people can be found. Choose people again.');
    await tx.emailCampaignRecipient.createMany({
      data: rows.map((r, i) => ({
        tenantId: auth.tenantId, campaignId: c.id, contactId: r.contactId, companyId: r.company?.id ?? null, email: r.email ?? '', name: r.name || r.email || 'Unknown',
        companyName: r.company?.name ?? null, designation: r.designation, department: r.department, position: i, batchNo: 1,
        status: r.skipReason ? 'SKIPPED' : 'DRAFT', skipReason: r.skipReason,
      })),
    });
  }

  /** The plan for any input, for the live preview while the person edits (nothing is saved). */
  async preview(auth: AuthContext, plan: EmailCampaignPlanInput, count: number, provider: string | null): Promise<Plan> {
    const defaults = await this.settings(auth);
    return planCampaign(planInput(plan, count, defaults.holidays), providerLimits(provider), { minIntervalMin: defaults.minIntervalMin, maxEmails: defaults.maxPerCampaign, now: new Date() });
  }

  // ───────────── Reading ─────────────

  async list(auth: AuthContext): Promise<EmailCampaignRow[]> {
    return this.prisma.run(auth, async (tx) => {
      const list = await tx.emailCampaign.findMany({ where: this.scope(auth), orderBy: { createdAt: 'desc' }, take: 500 });
      return this.rows(tx, auth, list);
    });
  }

  private async rows(tx: TenantTx, auth: AuthContext, list: EmailCampaign[]): Promise<EmailCampaignRow[]> {
    if (!list.length) return [];
    const recipients = await tx.emailCampaignRecipient.findMany({
      where: { tenantId: auth.tenantId, campaignId: { in: list.map((c) => c.id) } },
      select: { campaignId: true, status: true, trackedEmailId: true, repliedAt: true, scheduledAt: true, sentAt: true, companyId: true },
    });
    const out = await outcomes(tx, auth.tenantId, recipients.map((r) => r.trackedEmailId));
    const owners = await personRefs(tx, auth.tenantId, list.map((c) => c.ownerId));
    const accountIds = [...new Set(list.map((c) => c.emailAccountId).filter((v): v is string => !!v))];
    const accounts = accountIds.length ? new Map((await tx.emailAccount.findMany({ where: { tenantId: auth.tenantId, id: { in: accountIds } }, select: { id: true, name: true } })).map((a) => [a.id, a.name])) : new Map<string, string>();
    const now = Date.now();
    return list.map((c) => {
      const mine = recipients.filter((r) => r.campaignId === c.id);
      const times = mine.filter((r) => r.status !== 'SKIPPED' && r.status !== 'CANCELLED').map((r) => (r.sentAt ?? r.scheduledAt)?.getTime()).filter((t): t is number => t !== undefined);
      const next = mine.filter((r) => DUE.includes(r.status as (typeof DUE)[number]) && r.scheduledAt).map((r) => r.scheduledAt!.getTime());
      const owner = owners.get(c.ownerId);
      return campaignRow(c, {
        owner: owner ? { id: owner.id, name: owner.name } : null,
        accountName: c.emailAccountId ? (accounts.get(c.emailAccountId) ?? null) : null,
        counts: countRows(mine, out),
        firstAt: times.length ? new Date(Math.min(...times)) : null,
        nextAt: next.length ? new Date(Math.max(now, Math.min(...next))) : null,
        completesAt: times.length ? new Date(Math.max(...times)) : null,
        companies: new Set(mine.map((r) => r.companyId).filter(Boolean)).size,
      });
    });
  }

  async detail(auth: AuthContext, id: string): Promise<EmailCampaignDetail> {
    return this.prisma.run(auth, async (tx) => {
      const c = await this.own(tx, auth, id);
      const [row] = await this.rows(tx, auth, [c]);
      const recipients = await tx.emailCampaignRecipient.findMany({ where: { campaignId: c.id }, select: { status: true, trackedEmailId: true, repliedAt: true, batchNo: true, scheduledAt: true, sentAt: true } });
      const out = await outcomes(tx, auth.tenantId, recipients.map((r) => r.trackedEmailId));
      let preview: Plan | null = null;
      const issues: PlanIssue[] = [];
      if (c.status === 'DRAFT') {
        const defaults = await loadDefaults(tx, auth.tenantId);
        const eligible = recipients.filter((r) => r.status === 'DRAFT').length;
        preview = planCampaign(planInput(planOf(c), eligible, defaults.holidays), providerLimits(c.senderProvider), { minIntervalMin: defaults.minIntervalMin, maxEmails: defaults.maxPerCampaign, now: new Date() });
        issues.push(...preview.issues);
      }
      return { ...row!, batches: batchRows(c, recipients, out), issues, plannedPreview: preview };
    });
  }

  async emails(auth: AuthContext, q: EmailCampaignEmailsQuery): Promise<{ rows: EmailCampaignEmailRow[]; total: number }> {
    return this.prisma.run(auth, async (tx) => {
      const campaigns = await tx.emailCampaign.findMany({ where: { ...this.scope(auth), ...(q.campaignId ? { id: q.campaignId } : {}) }, select: { id: true, name: true, plan: true } });
      if (!campaigns.length) return { rows: [], total: 0 };
      const names = new Map(campaigns.map((c) => [c.id, { id: c.id, name: c.name }]));
      const where: Prisma.EmailCampaignRecipientWhereInput = { tenantId: auth.tenantId, campaignId: { in: campaigns.map((c) => c.id) } };
      const views: Record<string, string[]> = { scheduled: ['SCHEDULED', 'RETRY', 'PAUSED', 'PROCESSING', 'DRAFT'], sent: ['SENT'], failed: ['FAILED', 'REVIEW'], skipped: ['SKIPPED', 'CANCELLED'], replied: ['SENT'] };
      if (q.status) where.status = q.status;
      else if (q.view && q.view !== 'all') where.status = { in: views[q.view] };
      if (q.view === 'replied') where.repliedAt = { not: null };
      if (q.batchNo) where.batchNo = q.batchNo;
      if (q.companyId) where.companyId = q.companyId;
      if (q.sentVia) where.sentVia = q.sentVia;
      if (q.q) {
        const like = { contains: q.q, mode: 'insensitive' as const };
        where.OR = [{ name: like }, { email: like }, { companyName: like }, { designation: like }];
      }
      if (q.from || q.to) {
        const field = q.view === 'scheduled' ? 'scheduledAt' : 'sentAt';
        const tz = (campaigns[0]!.plan as { timezone?: string }).timezone ?? 'UTC';
        where[field] = { ...(q.from ? { gte: startOfDayIn(new Date(`${q.from}T12:00:00Z`), tz) } : {}), ...(q.to ? { lt: new Date(startOfDayIn(new Date(`${q.to}T12:00:00Z`), tz).getTime() + DAY) } : {}) };
      }
      const orderBy: Prisma.EmailCampaignRecipientOrderByWithRelationInput[] = q.view === 'sent' || q.view === 'replied' ? [{ sentAt: 'desc' }] : [{ scheduledAt: 'asc' }, { batchNo: 'asc' }, { position: 'asc' }];
      const [rows, total] = await Promise.all([tx.emailCampaignRecipient.findMany({ where, orderBy, take: q.limit, skip: q.offset }), tx.emailCampaignRecipient.count({ where })]);
      const out = await outcomes(tx, auth.tenantId, rows.map((r) => r.trackedEmailId));
      return { rows: rows.map((r) => emailRow(r, names.get(r.campaignId)!, out)), total };
    });
  }

  async timeline(auth: AuthContext, recipientId: string): Promise<EmailCampaignTimeline> {
    return this.prisma.run(auth, async (tx) => {
      const r = await tx.emailCampaignRecipient.findFirst({ where: { id: recipientId, tenantId: auth.tenantId } });
      if (!r) throw notFound();
      const c = await this.own(tx, auth, r.campaignId);
      const events = await tx.emailCampaignEvent.findMany({ where: { tenantId: auth.tenantId, campaignId: c.id, OR: [{ recipientId: r.id }, { recipientId: null, type: { in: ['launched', 'paused', 'resumed', 'auto_paused', 'cancelled', 'completed', 'rescheduled'] } }, { recipientId: null, batchNo: r.batchNo }] }, orderBy: { at: 'asc' }, take: 500 });
      const actors = await personRefs(tx, auth.tenantId, events.map((e) => e.actorId));
      const tracked = r.trackedEmailId ? await tx.trackedEmailEvent.findMany({ where: { tenantId: auth.tenantId, emailId: r.trackedEmailId }, orderBy: { at: 'asc' }, take: 100 }) : [];
      const out = await outcomes(tx, auth.tenantId, [r.trackedEmailId]);
      const mapped: EmailCampaignEventRow[] = events.map((e) => ({ id: e.id, type: e.type as EmailCampaignEventRow['type'], at: e.at.toISOString(), batchNo: e.batchNo, detail: e.detail, actor: e.actorId ? (actors.get(e.actorId)?.name ?? null) : null }));
      // What Email Insights saw after sending (delivered, opened, clicked) joins the timeline, marked as such.
      for (const t of tracked) {
        if (['opened', 'clicked', 'delivered', 'soft_bounced', 'hard_bounced'].includes(t.type) && !mapped.some((m) => m.type === 'bounced' && t.type.endsWith('bounced'))) {
          mapped.push({ id: t.id, type: (t.type.endsWith('bounced') ? 'bounced' : t.type) as EmailCampaignEventRow['type'], at: t.at.toISOString(), batchNo: r.batchNo, detail: `${t.certainty === 'verified' ? '' : `${t.certainty}: `}${t.detail ?? t.reason ?? ''}`.trim() || null, actor: null });
        }
      }
      mapped.sort((a, b) => a.at.localeCompare(b.at));
      return { email: emailRow(r, { id: c.id, name: c.name }, out), subject: c.subject, events: mapped };
    });
  }

  async overview(auth: AuthContext, q: { from?: string; to?: string; tz: string }): Promise<EmailCampaignOverview> {
    const tz = q.tz || 'UTC';
    const to = q.to ?? new Date().toISOString().slice(0, 10);
    const from = q.from ?? new Date(Date.parse(`${to}T00:00:00Z`) - 13 * DAY).toISOString().slice(0, 10);
    return this.prisma.run(auth, async (tx) => {
      const campaigns = await tx.emailCampaign.findMany({ where: this.scope(auth), select: { id: true, status: true } });
      const ids = campaigns.map((c) => c.id);
      const by = (s: string) => campaigns.filter((c) => c.status === s).length;
      const start = startOfDayIn(new Date(`${from}T12:00:00Z`), tz);
      const end = new Date(startOfDayIn(new Date(`${to}T12:00:00Z`), tz).getTime() + DAY);
      const rows = ids.length
        ? await tx.emailCampaignRecipient.findMany({
            where: { tenantId: auth.tenantId, campaignId: { in: ids }, OR: [{ scheduledAt: { gte: start, lt: end } }, { sentAt: { gte: start, lt: end } }, { status: { in: ['SCHEDULED', 'RETRY', 'PAUSED', 'DRAFT', 'PROCESSING'] } }] },
            select: { status: true, trackedEmailId: true, repliedAt: true, scheduledAt: true, sentAt: true, sentVia: true },
          })
        : [];
      const out = await outcomes(tx, auth.tenantId, rows.map((r) => r.trackedEmailId));
      const days: EmailCampaignOverview['daily'] = [];
      for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += DAY) days.push({ date: new Date(t).toISOString().slice(0, 10), scheduled: 0, sent: 0, delivered: 0, bounced: 0, failed: 0, replied: 0 });
      const dayOf = (d: Date) => days.find((x) => x.date === new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d));
      const via = new Map<string, number>();
      for (const r of rows) {
        if (r.scheduledAt) {
          const d = dayOf(r.scheduledAt);
          if (d && r.status !== 'SKIPPED' && r.status !== 'CANCELLED') d.scheduled++;
        }
        if (r.sentAt && r.status === 'SENT') {
          const d = dayOf(r.sentAt);
          const o = r.trackedEmailId ? out.get(r.trackedEmailId) : undefined;
          if (d) {
            d.sent++;
            if (o?.delivery === 'DELIVERED') d.delivered++;
            if (o && ['HARD_BOUNCED', 'SOFT_BOUNCED', 'REJECTED'].includes(o.delivery)) d.bounced++;
            if (r.repliedAt || o?.repliedAt) d.replied++;
          }
          via.set(r.sentVia ?? 'SMTP', (via.get(r.sentVia ?? 'SMTP') ?? 0) + 1);
        }
        if (r.status === 'FAILED' && r.scheduledAt) {
          const d = dayOf(r.scheduledAt);
          if (d) d.failed++;
        }
      }
      const all = ids.length ? await tx.emailCampaignRecipient.findMany({ where: { tenantId: auth.tenantId, campaignId: { in: ids } }, select: { status: true, trackedEmailId: true, repliedAt: true } }) : [];
      const allOut = await outcomes(tx, auth.tenantId, all.map((r) => r.trackedEmailId));
      return {
        campaigns: { total: campaigns.length, active: by('RUNNING'), scheduled: by('SCHEDULED'), completed: by('COMPLETED'), paused: by('PAUSED'), draft: by('DRAFT') },
        emails: countRows(all, allOut),
        daily: days,
        bySender: [...via.entries()].map(([k, n]) => ({ via: k as 'SMTP' | 'OUTLOOK' | 'GMAIL', sent: n })),
        from,
        to,
      };
    });
  }

  // ───────────── Launch and controls ─────────────

  async launch(auth: AuthContext, id: string, meta: RequestMeta): Promise<EmailCampaignDetail> {
    const c0 = await this.prisma.run(auth, (tx) => this.own(tx, auth, id));
    if (c0.status !== 'DRAFT') throw new ConflictException({ code: 'CAMPAIGN_LAUNCHED', message: 'This campaign has already been launched.' });
    // The sender must still be usable by this person.
    const s = await this.resolveSender(auth, { method: c0.method, emailAccountId: c0.method === 'SMTP' ? c0.emailAccountId : c0.connectionId });
    if (!s.sender.ready) throw new ConflictException({ code: 'SENDER_NOT_READY', message: s.sender.problem ?? 'The sending account is not ready.' });
    await this.prisma.run(auth, async (tx) => {
      const c = await this.own(tx, auth, id);
      const defaults = await loadDefaults(tx, auth.tenantId);
      const rows = await tx.emailCampaignRecipient.findMany({ where: { campaignId: c.id, status: 'DRAFT' }, orderBy: { position: 'asc' } });
      const plan = planCampaign(planInput(planOf(c), rows.length, defaults.holidays), providerLimits(c.senderProvider), { minIntervalMin: defaults.minIntervalMin, maxEmails: defaults.maxPerCampaign, now: new Date() });
      const errors = plan.issues.filter((i) => i.level === 'error');
      if (errors.length) throw new ConflictException({ code: 'PLAN_INVALID', message: errors.map((e) => e.message).join(' ') });
      // Every message must fill in for every person before anything goes.
      for (const r of rows) {
        try {
          await this.sender.render(tx, c, r.contactId);
        } catch (err) {
          throw new ConflictException({ code: 'MERGE_MISSING', message: `${r.name}: ${err instanceof Error ? err.message : String(err)}` });
        }
      }
      // Planned times can be in the past when the start was; they then go from now, still paced.
      const shift = Math.max(0, Date.now() - Date.parse(plan.firstAt ?? new Date().toISOString()));
      for (const [i, r] of rows.entries()) {
        const e = plan.emails[i]!;
        await tx.emailCampaignRecipient.update({ where: { id: r.id }, data: { status: 'SCHEDULED', batchNo: e.batch, scheduledAt: new Date(Date.parse(e.at) + shift) } });
      }
      await tx.emailCampaign.update({ where: { id: c.id }, data: { status: 'SCHEDULED', launchedAt: new Date(), pauseReason: null, senderAddress: s.sender.address, senderProvider: s.sender.provider } });
      await addEvent(tx, { tenantId: auth.tenantId, campaignId: c.id, type: 'launched', actorId: auth.userId, detail: `${rows.length} emails in ${plan.batches.length} batches, ${planOf(c).emailIntervalMin} min apart, ${planOf(c).batchIntervalMin} min between batches` });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'email_campaign.launched', entityType: 'email_campaign', entityId: c.id, metadata: { emails: rows.length, batches: plan.batches.length }, meta });
      if (defaults.notify.launched) {
        await this.notifications.send(tx, auth.tenantId, [c.ownerId], { type: 'campaign.launched', title: `Campaign launched: ${c.name}`, body: `${rows.length} emails in ${plan.batches.length} batches. The first goes ${new Date(Date.parse(plan.firstAt!) + shift).toISOString()}.`, link: `/app/campaigns/${c.id}` });
      }
    });
    return this.detail(auth, id);
  }

  async pause(auth: AuthContext, id: string, meta: RequestMeta): Promise<EmailCampaignDetail> {
    await this.prisma.run(auth, async (tx) => {
      const c = await this.own(tx, auth, id);
      if (!['SCHEDULED', 'RUNNING'].includes(c.status)) throw new ConflictException({ code: 'NOT_RUNNING', message: 'Only a scheduled or running campaign can be paused.' });
      await this.sender.pauseIn(tx, c, 'Paused by hand.', auth.userId);
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'email_campaign.paused', entityType: 'email_campaign', entityId: c.id, metadata: {}, meta });
    });
    return this.detail(auth, id);
  }

  /** Resumes: the emails left are planned again from now with the same gaps, batches and limits (no bursts). */
  async resume(auth: AuthContext, id: string, meta: RequestMeta): Promise<EmailCampaignDetail> {
    await this.prisma.run(auth, async (tx) => {
      const c = await this.own(tx, auth, id);
      if (c.status !== 'PAUSED') throw new ConflictException({ code: 'NOT_PAUSED', message: 'Only a paused campaign can be resumed.' });
      await this.replan(tx, c, planOf(c), { includeBatchPaused: false });
      await tx.emailCampaign.update({ where: { id: c.id }, data: { status: 'RUNNING', pausedAt: null, pauseReason: null } });
      await addEvent(tx, { tenantId: auth.tenantId, campaignId: c.id, type: 'resumed', actorId: auth.userId });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'email_campaign.resumed', entityType: 'email_campaign', entityId: c.id, metadata: {}, meta });
    });
    return this.detail(auth, id);
  }

  /** Stops the campaign: every unsent email is cancelled. What was sent stays as it is. */
  async cancel(auth: AuthContext, id: string, meta: RequestMeta): Promise<EmailCampaignDetail> {
    await this.prisma.run(auth, async (tx) => {
      const c = await this.own(tx, auth, id);
      if (['COMPLETED', 'CANCELLED'].includes(c.status)) throw new ConflictException({ code: 'FINISHED', message: 'This campaign has already finished.' });
      const { count } = await tx.emailCampaignRecipient.updateMany({ where: { campaignId: c.id, status: { in: [...UNSENT] } }, data: { status: 'CANCELLED' } });
      await tx.emailCampaign.update({ where: { id: c.id }, data: { status: 'CANCELLED', completedAt: new Date() } });
      await addEvent(tx, { tenantId: auth.tenantId, campaignId: c.id, type: 'cancelled', actorId: auth.userId, detail: `${count} unsent emails cancelled` });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'email_campaign.cancelled', entityType: 'email_campaign', entityId: c.id, metadata: { cancelled: count }, meta });
    });
    return this.detail(auth, id);
  }

  /** "Edit future schedule": new gaps, hours or limits for everything not sent yet. */
  async reschedule(auth: AuthContext, id: string, plan: EmailCampaignPlanInput, meta: RequestMeta): Promise<EmailCampaignDetail> {
    await this.prisma.run(auth, async (tx) => {
      const c = await this.own(tx, auth, id);
      if (['COMPLETED', 'CANCELLED'].includes(c.status)) throw new ConflictException({ code: 'FINISHED', message: 'This campaign has already finished.' });
      await tx.emailCampaign.update({ where: { id: c.id }, data: { plan: plan as unknown as Prisma.InputJsonValue } });
      if (c.status !== 'DRAFT') await this.replan(tx, { ...c, plan: plan as unknown as Prisma.JsonValue }, plan, { includeBatchPaused: true, keepBatches: true });
      await addEvent(tx, { tenantId: auth.tenantId, campaignId: c.id, type: 'rescheduled', actorId: auth.userId, detail: `${plan.emailIntervalMin} min between emails, ${plan.batchIntervalMin} min between batches` });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'email_campaign.rescheduled', entityType: 'email_campaign', entityId: c.id, metadata: {}, meta });
    });
    return this.detail(auth, id);
  }

  /**
   * Plans the unsent emails again from now (or the plan's start, if later), keeping each email's batch and order, and
   * never sooner than the email gap after the last email sent. Emails of a paused batch keep waiting.
   */
  private async replan(tx: TenantTx, c: EmailCampaign, plan: EmailCampaignPlanInput, opts: { includeBatchPaused: boolean; keepBatches?: boolean }): Promise<void> {
    const defaults = await loadDefaults(tx, c.tenantId);
    const rows = await tx.emailCampaignRecipient.findMany({ where: { campaignId: c.id, status: { in: ['SCHEDULED', 'RETRY', 'PAUSED'] } }, orderBy: [{ batchNo: 'asc' }, { position: 'asc' }] });
    const moving = rows.filter((r) => opts.includeBatchPaused || !c.pausedBatches.includes(r.batchNo));
    if (!moving.length) return;
    const sizes: number[] = [];
    const batchOf: number[] = [];
    for (const r of moving) {
      if (batchOf.at(-1) !== r.batchNo) {
        batchOf.push(r.batchNo);
        sizes.push(0);
      }
      sizes[sizes.length - 1]!++;
    }
    const earliest = Math.max(Date.now(), Date.parse(plan.startAt), c.lastSentAt ? c.lastSentAt.getTime() + plan.emailIntervalMin * MIN : 0);
    const result = planCampaign({ ...planInput(plan, moving.length, defaults.holidays), mode: 'manual', sizes, startAt: new Date(earliest).toISOString() }, providerLimits(c.senderProvider), { minIntervalMin: defaults.minIntervalMin, maxEmails: 5000 });
    const errors = result.issues.filter((i) => i.level === 'error');
    if (errors.length) throw new ConflictException({ code: 'PLAN_INVALID', message: errors.map((e) => e.message).join(' ') });
    for (const [i, r] of moving.entries()) {
      const paused = c.pausedBatches.includes(r.batchNo) && c.status !== 'PAUSED';
      await tx.emailCampaignRecipient.update({
        where: { id: r.id },
        data: { scheduledAt: new Date(result.emails[i]!.at), status: paused ? 'PAUSED' : r.status === 'PAUSED' ? 'SCHEDULED' : r.status, leaseUntil: null },
      });
    }
  }

  async batchAction(auth: AuthContext, id: string, batchNo: number, action: 'pause' | 'resume' | 'cancel', meta: RequestMeta): Promise<EmailCampaignDetail> {
    await this.prisma.run(auth, async (tx) => {
      const c = await this.own(tx, auth, id);
      if (['COMPLETED', 'CANCELLED', 'DRAFT'].includes(c.status)) throw new ConflictException({ code: 'NOT_RUNNING', message: 'Batches can be paused, resumed or cancelled once the campaign is launched and until it finishes.' });
      if (!(await tx.emailCampaignRecipient.count({ where: { campaignId: c.id, batchNo } }))) throw notFound();
      if (action === 'pause') {
        await tx.emailCampaign.update({ where: { id: c.id }, data: { pausedBatches: [...new Set([...c.pausedBatches, batchNo])] } });
        await tx.emailCampaignRecipient.updateMany({ where: { campaignId: c.id, batchNo, status: { in: [...DUE] } }, data: { status: 'PAUSED' } });
      } else if (action === 'resume') {
        const pausedBatches = c.pausedBatches.filter((b) => b !== batchNo);
        await tx.emailCampaign.update({ where: { id: c.id }, data: { pausedBatches } });
        if (c.status !== 'PAUSED') {
          // Its emails keep their times when those are still ahead; overdue ones go from now, paced by the worker.
          const rows = await tx.emailCampaignRecipient.findMany({ where: { campaignId: c.id, batchNo, status: 'PAUSED' }, orderBy: { position: 'asc' } });
          const plan = planOf(c);
          let t = Math.max(Date.now(), c.lastSentAt ? c.lastSentAt.getTime() + plan.emailIntervalMin * MIN : 0);
          for (const r of rows) {
            const at = Math.max(r.scheduledAt?.getTime() ?? 0, t);
            await tx.emailCampaignRecipient.update({ where: { id: r.id }, data: { status: 'SCHEDULED', scheduledAt: new Date(at) } });
            t = at + plan.emailIntervalMin * MIN;
          }
        }
      } else {
        await tx.emailCampaignRecipient.updateMany({ where: { campaignId: c.id, batchNo, status: { in: [...UNSENT] } }, data: { status: 'CANCELLED' } });
      }
      await addEvent(tx, { tenantId: auth.tenantId, campaignId: c.id, batchNo, actorId: auth.userId, type: action === 'pause' ? 'batch_paused' : action === 'resume' ? 'batch_resumed' : 'batch_cancelled' });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: `email_campaign.batch_${action}`, entityType: 'email_campaign', entityId: c.id, metadata: { batchNo }, meta });
      if (action === 'cancel') {
        const left = await tx.emailCampaignRecipient.count({ where: { campaignId: c.id, status: { in: ['DRAFT', 'SCHEDULED', 'RETRY', 'PROCESSING', 'PAUSED'] } } });
        if (!left && ['RUNNING', 'SCHEDULED'].includes(c.status)) {
          await tx.emailCampaign.update({ where: { id: c.id }, data: { status: 'COMPLETED', completedAt: new Date() } });
          await addEvent(tx, { tenantId: auth.tenantId, campaignId: c.id, type: 'completed' });
        }
      }
    });
    return this.detail(auth, id);
  }

  /** An email marked for review (cut off mid-send) or failed: send it again, or leave it. */
  async retryEmail(auth: AuthContext, recipientId: string, meta: RequestMeta): Promise<EmailCampaignEmailRow> {
    return this.prisma.run(auth, async (tx) => {
      const r = await tx.emailCampaignRecipient.findFirst({ where: { id: recipientId, tenantId: auth.tenantId } });
      if (!r) throw notFound();
      const c = await this.own(tx, auth, r.campaignId);
      if (!['FAILED', 'REVIEW'].includes(r.status)) throw new ConflictException({ code: 'NOT_RETRYABLE', message: 'Only a failed email, or one waiting for review, can be sent again.' });
      if (['CANCELLED', 'DRAFT'].includes(c.status)) throw new ConflictException({ code: 'FINISHED', message: 'This campaign is not running.' });
      const updated = await tx.emailCampaignRecipient.update({ where: { id: r.id }, data: { status: c.status === 'PAUSED' ? 'PAUSED' : 'RETRY', scheduledAt: new Date(), lastError: null } });
      if (c.status === 'COMPLETED') await tx.emailCampaign.update({ where: { id: c.id }, data: { status: 'RUNNING', completedAt: null } });
      await addEvent(tx, { tenantId: auth.tenantId, campaignId: c.id, recipientId: r.id, batchNo: r.batchNo, actorId: auth.userId, type: 'retry', detail: 'Sent again by hand' });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'email_campaign.email_retried', entityType: 'email_campaign', entityId: c.id, metadata: { recipientId: r.id }, meta });
      return emailRow(updated, { id: c.id, name: c.name }, new Map());
    });
  }

  async remove(auth: AuthContext, id: string, meta: RequestMeta): Promise<void> {
    await this.prisma.run(auth, async (tx) => {
      const c = await this.own(tx, auth, id);
      if (!['DRAFT', 'CANCELLED', 'COMPLETED'].includes(c.status)) throw new ConflictException({ code: 'CAMPAIGN_LAUNCHED', message: 'Stop the campaign before deleting it.' });
      if (c.status !== 'DRAFT' && (await tx.emailCampaignRecipient.count({ where: { campaignId: c.id, status: 'SENT' } }))) {
        throw new ConflictException({ code: 'HAS_SENT', message: 'This campaign has sent emails, so it is kept for its history.' });
      }
      await tx.emailCampaignEvent.deleteMany({ where: { tenantId: auth.tenantId, campaignId: c.id } });
      await tx.emailCampaignRecipient.deleteMany({ where: { campaignId: c.id } });
      await tx.emailCampaign.delete({ where: { id: c.id } });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'email_campaign.deleted', entityType: 'email_campaign', entityId: c.id, metadata: { name: c.name }, meta });
    });
  }

  /** A test email to one address, through the campaign's sender, filled in for the first person. Not tracked. */
  async testSend(auth: AuthContext, id: string, to: string): Promise<{ ok: true; response: string | null }> {
    const { c, first } = await this.prisma.run(auth, async (tx) => {
      const c = await this.own(tx, auth, id);
      const first = await tx.emailCampaignRecipient.findFirst({ where: { campaignId: c.id, status: { not: 'SKIPPED' } }, orderBy: { position: 'asc' } });
      return { c, first };
    });
    if (!first) throw invalid('Add at least one person who can be emailed first.');
    const mail = await this.prisma.run(auth, (tx) => this.sender.render(tx, c, first.contactId)).catch((err) => {
      throw invalid(err instanceof Error ? err.message : String(err));
    });
    const subject = `[Test] ${mail.subject}`;
    if (c.method === 'MAILBOX') {
      const conn = await this.prisma.run(auth, (tx) => tx.integrationConnection.findFirst({ where: { id: c.connectionId ?? '', tenantId: auth.tenantId, userId: auth.userId } }));
      if (!conn || (conn.provider !== 'MICROSOFT' && conn.provider !== 'GOOGLE')) throw invalid('Connect your Outlook or Gmail in Integrations first.');
      const provider = conn.provider;
      const token = await this.prisma.run(auth, (tx) => this.integrations.accessToken(tx, conn));
      await this.integrations.adapters[provider].sendMail(token, { from: conn.accountEmail, to, subject, body: mail.body });
      return { ok: true, response: null };
    }
    const conn = await this.prisma.run(auth, async (tx) => {
      const account = await tx.emailAccount.findFirst({ where: { id: c.emailAccountId ?? '', tenantId: auth.tenantId } });
      return account?.smtpId ? tx.emailConnection.findFirst({ where: { id: account.smtpId, tenantId: auth.tenantId } }) : null;
    });
    if (!conn?.host) throw invalid('The sending account has no SMTP connection.');
    const { settings, password } = this.store.ownServer(conn);
    const transport = await smtpTransport(this.env, { host: settings.host, port: settings.port, security: settings.security }, settings.username ? { user: settings.username, pass: password ?? '' } : null);
    try {
      const info = await transport.sendMail({ from: { name: conn.displayName ?? conn.address, address: conn.address }, to, ...(c.replyTo ? { replyTo: c.replyTo } : {}), subject, text: mail.body });
      return { ok: true, response: info.response ?? null };
    } catch (err) {
      throw new ConflictException({ code: 'SEND_FAILED', message: err instanceof Error ? err.message : String(err) });
    } finally {
      transport.close();
    }
  }

  // ───────────── Export ─────────────

  async export(auth: AuthContext, q: EmailCampaignEmailsQuery, format: 'csv' | 'xlsx'): Promise<{ filename: string; type: string; body: Buffer }> {
    const { rows } = await this.emails(auth, { ...q, limit: 500, offset: 0 });
    const all: EmailCampaignEmailRow[] = [...rows];
    for (let offset = 500; all.length === offset && offset < 20_000; offset += 500) all.push(...(await this.emails(auth, { ...q, limit: 500, offset })).rows);
    const header = ['Campaign', 'Batch', 'Name', 'Email', 'Designation', 'Company', 'Status', 'Sent via', 'Scheduled', 'Sent', 'Outcome', 'Replied', 'Attempts', 'Error', 'Left out because', 'Message ID'];
    const data = all.map((r) => [
      r.campaign.name, r.batchNo, r.name, r.email, r.designation ?? '', r.company?.name ?? '', r.status, r.sentVia ?? '', r.scheduledAt ?? '', r.sentAt ?? '', r.outcome ?? '', r.repliedAt ?? '', r.attempts, r.lastError ?? '',
      r.skipReason ? EMAIL_CAMPAIGN_SKIP_LABELS[r.skipReason] : '', r.messageId ?? '',
    ]);
    const stamp = new Date().toISOString().slice(0, 10);
    if (format === 'csv') return { filename: `campaign-emails-${stamp}.csv`, type: 'text/csv; charset=utf-8', body: Buffer.from(toCsv(header, data), 'utf8') };
    const wb = new Workbook();
    const ws = wb.addWorksheet('Campaign emails');
    ws.addRow(header).font = { bold: true };
    for (const d of data) ws.addRow(d);
    ws.columns.forEach((col) => (col.width = 18));
    return { filename: `campaign-emails-${stamp}.xlsx`, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', body: Buffer.from(await wb.xlsx.writeBuffer()) };
  }

  assertManage(auth: AuthContext): void {
    if (!auth.permissions.includes('marketing:manage')) throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Only people who manage marketing can change Campaign Settings.' });
  }
}
