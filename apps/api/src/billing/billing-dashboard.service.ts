import { Inject, Injectable } from '@nestjs/common';
import type { TenantTx } from '@dealflow/database';
import {
  type BillingDashboard,
  type BillingFeatureRow,
  type BillingMeterRow,
  type BillingPlanOption,
  customerIdOf,
  effectiveEntitlements,
  FEATURES,
  type FeatureKey,
  PLAN_CATALOG,
  type BillingUsageHistoryQuery,
  type BillingUsageHistory,
  subscriptionStateOf,
  type WorkspaceAllocation,
} from '@dealflow/types';
import type { AuthContext } from '../common/auth-context';
import { API_ENV, type ApiEnv } from '../common/env';
import { PrismaService } from '../common/prisma.service';
import { featureOverrides, planDefinitions } from './entitlements';
import { BillingSettingsService } from './billing-settings.service';
import { BillingService } from './billing.service';
import { planTermsOf } from './plan-terms';
import { UsageLimitsBridge } from './usage-bridge';

const DAY = 86_400_000;
const OPEN_REQUEST = ['SUBMITTED', 'UNDER_REVIEW', 'QUOTATION_SHARED', 'AWAITING_CUSTOMER_APPROVAL', 'PAYMENT_PENDING', 'PAYMENT_RECEIVED', 'APPROVED'];

/**
 * Everything the Super Workspace's Billing page shows (ADR 0141), read live from what the Console configured: the
 * subscription and its terms, every feature with its access, every limit with its use, workspace allocation, the
 * plans it could move to, the Console's policies and payment methods, money owed and the subscription history.
 * Nothing here is typed into the page; a Console change shows on the next load.
 */
@Injectable()
export class BillingDashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingService,
    private readonly settings: BillingSettingsService,
    private readonly usage: UsageLimitsBridge,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  async dashboard(auth: AuthContext, now = new Date()): Promise<BillingDashboard> {
    const engine = await this.usage.meters(auth.tenantId);
    const [policies, base] = await Promise.all([this.settings.policies(), this.prisma.run(auth, (tx) => this.read(tx, auth, now))]);
    const paymentMethods = (await this.settings.paymentMethods()).filter((m) => m.enabled);

    // An engine meter with the same key as a plan limit (automation runs) shows both: the plan's month and the Console's periods.
    const meters: BillingMeterRow[] = [
      ...base.legacy.map((m) => {
        const e = engine.meters.find((x) => x.key === m.key);
        if (!e) return m;
        const periods = [...m.periods.filter((p) => !e.periods.some((q) => q.period === p.period)), ...e.periods];
        return { ...e, periods, blocked: e.blocked || m.blocked, nearLimit: e.nearLimit || m.nearLimit, unlocksAt: e.unlocksAt ?? m.unlocksAt };
      }),
      ...engine.meters.filter((e) => !base.legacy.some((m) => m.key === e.key)),
    ];
    const features: BillingFeatureRow[] = base.features.map((f) => ({ ...f, meters: meters.filter((m) => m.feature === f.key).map((m) => m.key) }));
    const planOptions: BillingPlanOption[] = base.plans;
    return {
      ...base.dashboard,
      features,
      meters,
      metersFromEngine: true,
      timeZone: engine.timeZone,
      utilisation: utilisationOf(meters),
      plans: planOptions,
      policies,
      paymentMethods,
      graceDays: this.env.BILLING_GRACE_DAYS,
      canManage: auth.permissions.includes('billing:manage'),
    };
  }

  /**
   * Daily use per meter between two UTC days: AI credits and automation runs from their own records, and every meter
   * of the Console limits engine through the bridge. Days with nothing are zero, so the chart has no gaps.
   */
  async usageHistory(auth: AuthContext, q: BillingUsageHistoryQuery): Promise<BillingUsageHistory> {
    const start = new Date(`${q.from}T00:00:00Z`);
    const end = new Date(Date.parse(`${q.to}T00:00:00Z`) + DAY);
    const days: string[] = [];
    for (let d = start.getTime(); d < end.getTime(); d += DAY) days.push(new Date(d).toISOString().slice(0, 10));
    const index = new Map(days.map((d, i) => [d, i]));
    const bucket = (rows: { at: Date; n: number }[]) => {
      const daily = days.map(() => 0);
      for (const r of rows) {
        const i = index.get(r.at.toISOString().slice(0, 10));
        if (i !== undefined) daily[i]! += r.n;
      }
      return daily;
    };
    const [ai, runs] = await this.prisma.run(auth, (tx) =>
      Promise.all([
        tx.aiUsage.findMany({ where: { tenantId: auth.tenantId, createdAt: { gte: start, lt: end } }, select: { createdAt: true, credits: true } }),
        tx.workflowExecution.findMany({ where: { tenantId: auth.tenantId, startedAt: { gte: start, lt: end } }, select: { startedAt: true } }),
      ]),
    );
    const engine = await this.usage.history(auth.tenantId, q.from, q.to);
    const series: BillingUsageHistory['series'] = [
      ...engine.map((e) => ({ key: e.key, label: e.label, unit: e.unit, daily: days.map((d) => e.daily[d] ?? 0) })),
      ...[
        { key: 'ai_credits', label: 'AI credits', unit: 'credits', daily: bucket(ai.map((r) => ({ at: r.createdAt, n: r.credits }))) },
        { key: 'automation_runs', label: 'Automation runs', unit: 'runs', daily: bucket(runs.map((r) => ({ at: r.startedAt, n: 1 }))) },
      ].filter((b) => !engine.some((e) => e.key === b.key)),
    ].map((s) => ({ ...s, total: s.daily.reduce((a, b) => a + b, 0) }));
    return { from: q.from, to: q.to, days, series };
  }

  private async read(tx: TenantTx, auth: AuthContext, now: Date) {
    const tenantId = auth.tenantId;
    const [tenant, sub, plans, overrides, planRows] = await Promise.all([
      tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { name: true, customerNumber: true, status: true, defaultTimezone: true, createdAt: true } }),
      this.billing.subscription(tx, tenantId),
      planDefinitions(tx),
      featureOverrides(tx, tenantId),
      tx.plan.findMany({ select: { code: true, name: true, terms: true, createdAt: true } }),
    ]);
    const ent = effectiveEntitlements(sub, { plans, overrides });
    const nameOf = (code: string) => PLAN_CATALOG.find((p) => p.code === code)?.name ?? planRows.find((r) => r.code === code)?.name ?? code;
    const termsOf = (code: string) => planTermsOf(code, planRows.find((r) => r.code === code)?.terms);
    const current = termsOf(sub.planCode);

    const [members, pipelines, ai, aiSettings, runs, nodes, openInvoices, events, openRequests, firstEvent] = await Promise.all([
      tx.membership.count({ where: { tenantId, status: 'ACTIVE' } }),
      tx.pipeline.count({ where: { tenantId, deletedAt: null } }),
      tx.aiUsage.aggregate({ where: { tenantId, createdAt: { gte: monthStart(now) } }, _sum: { credits: true } }),
      tx.aiSettings.findUnique({ where: { tenantId }, select: { monthlyCreditCap: true } }),
      tx.workflowExecution.count({ where: { tenantId, startedAt: { gte: monthStart(now) } } }),
      tx.workspaceNode.findMany({ where: { tenantId, archivedAt: null }, select: { level: true, deactivatedAt: true, blacklistedUntil: true, lockedByConsole: true, canCreateExecutives: true } }),
      tx.invoice.findMany({ where: { tenantId, status: 'OPEN', provider: { in: ['OFFLINE', 'QUOTATION'] } }, select: { totalCents: true, amountPaidCents: true, currency: true, dueAt: true, issuedAt: true } }),
      tx.subscriptionEvent.findMany({ where: { tenantId }, orderBy: { createdAt: 'desc' }, take: 50 }),
      tx.billingRequest.count({ where: { tenantId, status: { in: OPEN_REQUEST } } }),
      tx.subscriptionEvent.findFirst({ where: { tenantId }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
    ]);

    // ── Workspaces ──
    const allocation = (level: 'MANAGER' | 'EXECUTIVE', allowed: number | null, client: boolean): WorkspaceAllocation => {
      const list = nodes.filter((n) => n.level === level);
      const locked = list.filter((n) => !!n.lockedByConsole || (n.blacklistedUntil && n.blacklistedUntil > now)).length;
      const inactive = list.filter((n) => !!n.deactivatedAt).length;
      const active = list.filter((n) => !n.deactivatedAt && !(n.blacklistedUntil && n.blacklistedUntil > now) && !n.lockedByConsole).length;
      return { allowed, created: list.length, active, inactive, locked, remaining: allowed === null ? null : Math.max(0, allowed - list.length), source: client ? 'client' : 'plan' };
    };
    const superNode = nodes.find((n) => n.level === 'SUPER');

    // ── Features ──
    const inPlan = new Set(plans[sub.planCode]?.features ?? []);
    const override = new Map(overrides.map((o) => [o.feature, o.enabled]));
    const has = new Set(ent.features);
    const offered = planRows.filter((r) => termsOf(r.code).available).map((r) => r.code);
    const shippedOffered = PLAN_CATALOG.filter((p) => !planRows.some((r) => r.code === p.code)).map((p) => p.code);
    const sellable = [...new Set([...shippedOffered, ...offered])].filter((c) => plans[c]);
    const features = FEATURES.map((f) => {
      const access: BillingFeatureRow['access'] = has.has(f.key)
        ? inPlan.has(f.key)
          ? 'enabled'
          : 'granted'
        : override.get(f.key) === false
          ? 'withheld'
          : inPlan.has(f.key) && ent.restricted
            ? 'paused'
            : 'not_in_plan';
      return {
        key: f.key, label: f.label, description: f.description, group: f.group, access, parent: (f.parent ?? null) as FeatureKey | null,
        href: f.paths[0] ?? f.exactPaths?.[0] ?? null, meters: [] as string[],
        inPlans: has.has(f.key) ? [] : sellable.filter((c) => plans[c]!.features.includes(f.key)).map(nameOf),
      };
    });

    // ── Built-in plan limits (seats, pipelines, AI credits, automation runs) ──
    const nextMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString();
    const allowance = ent.entitlements.monthlyAiCredits * Math.max(1, members);
    const aiLimit = aiSettings?.monthlyCreditCap ?? null;
    const legacy: BillingMeterRow[] = [
      meter('seats', 'People (seats)', 'People who can sign in to the organisation, across all its workspaces.', 'people', null, 'total', ent.seatLimit, members, null),
      meter('pipelines', 'Deal pipelines', 'Separate deal pipelines with their own stages.', 'pipelines', null, 'total', ent.entitlements.maxPipelines, pipelines, null),
      meter('ai_credits', 'AI credits', 'AI drafting, summaries and agents, per person each month, pooled across the organisation.', 'credits', 'ai_assistant', 'month', aiLimit === null ? allowance : Math.min(allowance, aiLimit), ai._sum.credits ?? 0, nextMonth),
      meter('automation_runs', 'Automation runs', 'Runs of automation workflows each month.', 'runs', 'automation', 'month', ent.entitlements.automationRunsPerMonth, runs, nextMonth),
    ].map((m) => ({ ...m, feature: m.feature && FEATURES.some((f) => f.key === m.feature) ? m.feature : null }));

    // ── Plans to move to ──
    const shown = [...new Set([sub.planCode, ...sellable])];
    const planOptions = shown.map((code) => {
      const t = termsOf(code);
      const d = plans[code]!;
      return {
        code, name: nameOf(code), description: t.description, priceCents: t.priceCents, currency: t.currency, billingFrequency: t.billingFrequency, supportLevel: t.supportLevel,
        current: code === sub.planCode, suggested: current.upgradeTo.includes(code), features: d.features, adds: d.features.filter((f) => !has.has(f)),
        limits: { maxUsers: d.maxUsers, maxPipelines: d.maxPipelines, monthlyAiCredits: d.monthlyAiCredits, automationRunsPerMonth: d.automationRunsPerMonth, maxManagerWorkspaces: d.maxManagerWorkspaces, maxExecutiveWorkspaces: d.maxExecutiveWorkspaces },
        usageLimits: d.usage ?? {},
      };
    });
    const priceOrder = (p: { priceCents: number | null; billingFrequency: string }) => (p.priceCents === null ? Number.MAX_SAFE_INTEGER : p.billingFrequency === 'YEAR' ? p.priceCents / 12 : p.priceCents);
    planOptions.sort((a, b) => priceOrder(a) - priceOrder(b));

    const state = subscriptionStateOf({ tenantStatus: tenant.status, status: sub.status, paymentStatus: sub.paymentStatus, trialEndsAt: sub.trialEndsAt, currentPeriodEnd: sub.currentPeriodEnd, autoRenew: sub.autoRenew, cancelAtPeriodEnd: sub.cancelAtPeriodEnd }, now);
    const cycle: 'MONTH' | 'YEAR' | 'CUSTOM' = sub.durationMonths && sub.durationMonths !== 1 && sub.durationMonths !== 12 ? 'CUSTOM' : sub.billingInterval;
    const renews = sub.autoRenew && !sub.cancelAtPeriodEnd;
    const outstanding = openInvoices.reduce((s, i) => s + (i.totalCents - i.amountPaidCents), 0);
    const dues = openInvoices.map((i) => i.dueAt ?? new Date(i.issuedAt.getTime() + 14 * DAY)).sort((a, b) => a.getTime() - b.getTime());

    return {
      timeZone: tenant.defaultTimezone,
      legacy,
      features,
      plans: planOptions,
      dashboard: {
        organisation: { name: tenant.name, customerNumber: customerIdOf(tenant.customerNumber) },
        subscription: {
          planCode: sub.planCode, planName: nameOf(sub.planCode), description: current.description, state,
          activatedAt: (firstEvent?.createdAt ?? sub.createdAt).toISOString(), periodStart: sub.currentPeriodStart.toISOString(),
          renewsAt: renews ? (sub.currentPeriodEnd?.toISOString() ?? null) : null, expiresAt: renews ? null : (sub.currentPeriodEnd?.toISOString() ?? null),
          trialEndsAt: sub.status === 'TRIALING' ? (sub.trialEndsAt?.toISOString() ?? null) : null,
          graceEndsAt: sub.status === 'PAST_DUE' && sub.pastDueSince ? new Date(sub.pastDueSince.getTime() + this.env.BILLING_GRACE_DAYS * DAY).toISOString() : null,
          autoRenew: sub.autoRenew, cancelAtPeriodEnd: sub.cancelAtPeriodEnd, billingCycle: cycle, termMonths: sub.durationMonths ?? (sub.billingInterval === 'YEAR' ? 12 : 1),
          priceCents: sub.priceCents ?? current.priceCents, currency: sub.currency ?? current.currency, paymentStatus: sub.paymentStatus, supportLevel: current.supportLevel,
          seats: sub.seats, provider: sub.provider, restricted: ent.restricted,
        },
        workspaces: {
          manager: allocation('MANAGER', sub.maxManagerWorkspaces ?? ent.entitlements.maxManagerWorkspaces, sub.maxManagerWorkspaces !== null),
          executive: allocation('EXECUTIVE', sub.maxExecutiveWorkspaces ?? ent.entitlements.maxExecutiveWorkspaces, sub.maxExecutiveWorkspaces !== null),
          activeTotal: nodes.filter((n) => n.level !== 'SUPER' && !n.deactivatedAt && !n.lockedByConsole && !(n.blacklistedUntil && n.blacklistedUntil > now)).length,
          superCanCreateExecutives: superNode ? superNode.canCreateExecutives : null,
        },
        outstanding: { totalCents: outstanding, currency: openInvoices[0]?.currency ?? sub.currency ?? current.currency, openInvoices: openInvoices.length, nextDueAt: dues[0]?.toISOString() ?? null },
        history: events.map((e) => ({ id: e.id, at: e.createdAt.toISOString(), kind: e.kind, fromPlan: e.fromPlan ? nameOf(e.fromPlan) : null, toPlan: e.toPlan ? nameOf(e.toPlan) : null, changes: e.changes, reason: e.reason })),
        openRequests,
      },
    };
  }
}

function meter(key: string, label: string, description: string, unit: string, feature: FeatureKey | null, period: 'total' | 'month', limit: number | null, used: number, resetsAt: string | null): BillingMeterRow {
  const remaining = limit === null ? null : Math.max(0, limit - used);
  return {
    key, label, description, unit, feature, blocked: limit !== null && used >= limit, nearLimit: limit !== null && limit > 0 && used / limit >= 0.75, unlocksAt: limit !== null && used >= limit ? resetsAt : null, upgrade: [],
    periods: [{ period, limit, used, remaining, resetsAt: period === 'total' ? null : resetsAt, source: 'plan' }],
  };
}

/** Average share used of every limited allowance, 0-100. */
export function utilisationOf(meters: BillingMeterRow[]): number | null {
  const shares = meters.flatMap((m) => m.periods.filter((p) => p.limit !== null && p.limit > 0).map((p) => Math.min(1, p.used / p.limit!)));
  return shares.length ? Math.round((shares.reduce((a, b) => a + b, 0) / shares.length) * 100) : null;
}

const monthStart = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
