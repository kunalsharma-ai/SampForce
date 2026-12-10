import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import type { TenantTx } from '@dealflow/database';
import {
  applyUsageOverride,
  type ConsolePlanTerms,
  parseUsageOverride,
  USAGE_LIMIT_REACHED,
  USAGE_METERS,
  USAGE_PERIODS,
  type UsageHistoryQuery,
  type UsageHistoryResponse,
  type UsageLimitRefusal,
  type UsageLimits,
  type UsageLimitsOverride,
  type UsageMeterKey,
  type UsageMeterStatus,
  type UsagePeriod,
  type UsagePeriodStatus,
  type UsageStatusResponse,
  type UsageUpgradeOption,
  usagePeriodEnds,
  usagePeriodKey,
} from '@dealflow/types';
import { entitlementsFor, planDefinitions } from '../billing/entitlements';
import { PrismaService } from '../common/prisma.service';

/** The parts of a transaction usage limits need. */
type Reader = Pick<TenantTx, 'plan' | 'subscription' | 'tenantFeatureOverride' | 'tenant' | 'workspaceNode' | 'usageCounter'>;

const ORG = 'org';

/** Limits with where each period's value came from. */
type Sourced = Partial<Record<UsageMeterKey, Partial<Record<UsagePeriod, { limit: number; source: UsagePeriodStatus['source'] }>>>>;

export interface UsageScope {
  tenantId: string;
  /** The caller's workspace; null or missing = the Super Workspace, which only has the organisation's limits. */
  workspaceNodeId?: string | null;
}

/** The limits that apply to one organisation and one of its workspaces, read once per check. */
export interface ResolvedLimits {
  timeZone: string;
  organisation: Sourced;
  workspace: Sourced;
  nodeId: string | null;
}

function sourced(limits: UsageLimits, source: UsagePeriodStatus['source'], base: Sourced = {}): Sourced {
  const out: Sourced = structuredClone(base);
  for (const m of USAGE_METERS) for (const [p, v] of Object.entries(limits[m] ?? {}) as [UsagePeriod, number][]) (out[m] ??= {})[p] = { limit: v, source };
  return out;
}

/** Applies an override and marks the periods it set with `source`; periods it took away are gone. */
function overlay(base: Sourced, override: UsageLimitsOverride, source: UsagePeriodStatus['source']): Sourced {
  const out: Sourced = structuredClone(base);
  for (const m of USAGE_METERS)
    for (const [p, v] of Object.entries(override[m] ?? {}) as [UsagePeriod, number | null][]) {
      if (v === null) delete out[m]?.[p];
      else (out[m] ??= {})[p] = { limit: v, source };
    }
  return out;
}

export function usageLimitReached(r: UsageLimitRefusal): HttpException {
  // The numbers and the meter travel in details for the page; the sentence stays fixed so it can be translated.
  const message =
    r.scope === 'workspace'
      ? 'Your workspace has used up this limit. Ask your administrator for more.'
      : r.resetsAt
        ? 'Your organisation has used up this limit. It opens again when the period resets.'
        : 'Your organisation has used up this limit. Upgrade your plan to get more.'
  return new HttpException(
    {
      code: USAGE_LIMIT_REACHED,
      message,
      details: [{ path: 'usage', message: JSON.stringify(r) }],
    },
    HttpStatus.TOO_MANY_REQUESTS,
  );
}

/**
 * Usage limits (ADR 0140): the counted actions' limits from the plan, the client's override and the workspace's own,
 * the counters, and the check every counted action passes before it runs. Counters are rows per period, so limits
 * reset by themselves when the organisation's day, week or month turns.
 */
@Injectable()
export class UsageService {
  constructor(private readonly prisma: PrismaService) {}

  async resolve(tx: Reader, scope: UsageScope): Promise<ResolvedLimits> {
    const [ent, sub, tenant, node] = await Promise.all([
      entitlementsFor(tx, scope.tenantId),
      tx.subscription.findUnique({ where: { tenantId: scope.tenantId }, select: { usageLimits: true } }),
      tx.tenant.findFirst({ where: { id: scope.tenantId }, select: { defaultTimezone: true } }),
      scope.workspaceNodeId ? tx.workspaceNode.findFirst({ where: { tenantId: scope.tenantId, id: scope.workspaceNodeId }, select: { id: true, usageLimits: true } }) : null,
    ]);
    const organisation = overlay(sourced(ent.entitlements.usage, 'plan'), parseUsageOverride(sub?.usageLimits), 'client');
    const workspace = node ? overlay({}, parseUsageOverride(node.usageLimits), 'workspace') : {};
    return { timeZone: tenant?.defaultTimezone || 'UTC', organisation, workspace, nodeId: node?.id ?? null };
  }

  /** Counters for the periods in force now: `${scope}|${meter}|${period}` → count. */
  private async counts(tx: Reader, tenantId: string, scopes: string[], meters: readonly UsageMeterKey[], timeZone: string, now: Date): Promise<Map<string, number>> {
    const periods = USAGE_PERIODS.map((p) => usagePeriodKey(p, now, timeZone));
    const rows = await tx.usageCounter.findMany({ where: { tenantId, scope: { in: scopes }, meter: { in: [...meters] }, period: { in: periods } }, select: { scope: true, meter: true, period: true, count: true } });
    return new Map(rows.map((r) => [`${r.scope}|${r.meter}|${r.period}`, r.count]));
  }

  private rowsFor(limits: Sourced, meter: UsageMeterKey, scope: string, counts: Map<string, number>, timeZone: string, now: Date): UsagePeriodStatus[] {
    return USAGE_PERIODS.filter((p) => limits[meter]?.[p]).map((period) => {
      const { limit, source } = limits[meter]![period]!;
      const used = counts.get(`${scope}|${meter}|${usagePeriodKey(period, now, timeZone)}`) ?? 0;
      return { period, limit, used, remaining: Math.max(0, limit - used), resetsAt: usagePeriodEnds(period, now, timeZone)?.toISOString() ?? null, source };
    });
  }

  /** What the caller's organisation and workspace have used and have left of every counted action. */
  async status(scope: UsageScope, now = new Date()): Promise<UsageStatusResponse> {
    return this.prisma.run({ tenantId: scope.tenantId }, async (tx) => {
      const r = await this.resolve(tx, scope);
      const scopes = [ORG, ...(r.nodeId ? [r.nodeId] : [])];
      const counts = await this.counts(tx, scope.tenantId, scopes, USAGE_METERS, r.timeZone, now);
      const offers = await this.upgradeOffers(tx);
      const meters: UsageMeterStatus[] = USAGE_METERS.map((meter) => {
        const organisation = this.rowsFor(r.organisation, meter, ORG, counts, r.timeZone, now);
        const workspace = r.nodeId ? this.rowsFor(r.workspace, meter, r.nodeId, counts, r.timeZone, now) : [];
        const all = [...organisation, ...workspace];
        const spent = all.filter((x) => x.remaining <= 0);
        // Locked until every used-up limit has started again: the latest reset, or never for a total.
        const unlocksAt = spent.length === 0 || spent.some((x) => !x.resetsAt) ? null : spent.map((x) => x.resetsAt!).sort().at(-1)!;
        const orgSpent = organisation.filter((x) => x.remaining <= 0);
        return {
          meter,
          organisation,
          workspace,
          blocked: spent.length > 0,
          unlocksAt,
          remaining: all.length ? Math.min(...all.map((x) => x.remaining)) : null,
          nearLimit: all.some((x) => x.used >= x.limit * 0.8),
          // Bigger plans help only when the plan's own limit is the one used up; a client's own limit is the Console's.
          upgrade: orgSpent.length && orgSpent.every((x) => x.source === 'plan') ? this.upgradesFor(offers, meter, orgSpent[0]!.period, orgSpent[0]!.limit) : [],
        };
      });
      return { timeZone: r.timeZone, meters };
    });
  }

  /** Plans the Console offers to clients (available), with their usage limits. */
  private async upgradeOffers(tx: Reader): Promise<{ code: string; name: string; usage: UsageLimits }[]> {
    const [rows, defs] = await Promise.all([tx.plan.findMany({ select: { code: true, name: true, terms: true, isPublic: true, custom: true } }), planDefinitions(tx)]);
    return rows
      .filter((p) => {
        const terms = (p.terms ?? null) as Partial<ConsolePlanTerms> | null;
        return terms?.available !== false && (p.isPublic || p.custom);
      })
      .map((p) => ({ code: p.code, name: p.name, usage: defs[p.code]?.usage ?? {} }));
  }

  private upgradesFor(offers: { code: string; name: string; usage: UsageLimits }[], meter: UsageMeterKey, period: UsagePeriod, current: number): UsageUpgradeOption[] {
    return offers
      .map((o) => ({ code: o.code, name: o.name, limit: o.usage[meter]?.[period] ?? null }))
      .filter((o) => o.limit === null || o.limit > current)
      .sort((a, b) => (a.limit ?? Number.MAX_SAFE_INTEGER) - (b.limit ?? Number.MAX_SAFE_INTEGER))
      .slice(0, 4);
  }

  /**
   * Counts `units` of a meter for the organisation and the caller's workspace, inside the caller's transaction, and
   * refuses (USAGE_LIMIT_REACHED, nothing counted) when any limit would go over. Returns what was counted, so a
   * failed action can give it back with `release`.
   */
  async consumeIn(tx: Reader, scope: UsageScope, meter: UsageMeterKey, units: number, now = new Date()): Promise<{ periods: string[]; scopes: string[]; units: number } | null> {
    if (units <= 0) return null;
    const r = await this.resolve(tx, scope);
    const checks: { scope: string; limits: Sourced; kind: UsageLimitRefusal['scope'] }[] = [{ scope: ORG, limits: r.organisation, kind: 'organisation' }];
    if (r.nodeId) checks.push({ scope: r.nodeId, limits: r.workspace, kind: 'workspace' });
    const counts = await this.counts(tx, scope.tenantId, checks.map((c) => c.scope), [meter], r.timeZone, now);
    for (const c of checks)
      for (const period of USAGE_PERIODS) {
        const l = c.limits[meter]?.[period];
        if (!l) continue;
        const used = counts.get(`${c.scope}|${meter}|${usagePeriodKey(period, now, r.timeZone)}`) ?? 0;
        if (used + units > l.limit) throw usageLimitReached({ meter, period, scope: c.kind, limit: l.limit, used, resetsAt: usagePeriodEnds(period, now, r.timeZone)?.toISOString() ?? null });
      }
    const periods = USAGE_PERIODS.map((p) => usagePeriodKey(p, now, r.timeZone));
    const scopes = checks.map((c) => c.scope);
    for (const s of scopes) for (const period of periods) await this.bump(tx, scope.tenantId, s, meter, period, units);
    return { periods, scopes, units };
  }

  private bump(tx: Reader, tenantId: string, scope: string, meter: UsageMeterKey, period: string, by: number) {
    return tx.usageCounter.upsert({
      where: { tenantId_scope_meter_period: { tenantId, scope, meter, period } },
      create: { tenantId, scope, meter, period, count: Math.max(0, by) },
      update: { count: { increment: by } },
    });
  }

  /** Counts in a transaction of its own. Used by the interceptor before a counted route runs. */
  consume(scope: UsageScope, meter: UsageMeterKey, units: number): Promise<{ periods: string[]; scopes: string[]; units: number } | null> {
    return this.prisma.run({ tenantId: scope.tenantId }, (tx) => this.consumeIn(tx, scope, meter, units));
  }

  /** Gives back what `consume` counted when the action then failed, so a failure never uses up the limit. */
  async release(tenantId: string, meter: UsageMeterKey, counted: { periods: string[]; scopes: string[]; units: number }): Promise<void> {
    await this.prisma.run({ tenantId }, async (tx) => {
      for (const s of counted.scopes) for (const period of counted.periods) await tx.usageCounter.updateMany({ where: { tenantId, scope: s, meter, period }, data: { count: { decrement: counted.units } } });
    });
  }

  /** Adjusts what was counted to what the action really did (a bulk check that queued fewer addresses). */
  async settle(tenantId: string, meter: UsageMeterKey, counted: { periods: string[]; scopes: string[]; units: number }, actual: number): Promise<void> {
    const diff = Math.max(0, actual) - counted.units;
    if (!diff) return;
    await this.prisma.run({ tenantId }, async (tx) => {
      for (const s of counted.scopes) for (const period of counted.periods) await this.bump(tx, tenantId, s, meter, period, diff);
    });
  }

  /** Every counter of an organisation for the periods in force now, per scope (Console views). */
  async organisationUsage(tx: Reader, tenantId: string, now = new Date()): Promise<{ timeZone: string; byScope: Map<string, Partial<Record<UsageMeterKey, Partial<Record<UsagePeriod, number>>>>> }> {
    const tenant = await tx.tenant.findFirst({ where: { id: tenantId }, select: { defaultTimezone: true } });
    const timeZone = tenant?.defaultTimezone || 'UTC';
    const keys = new Map(USAGE_PERIODS.map((p) => [usagePeriodKey(p, now, timeZone), p] as const));
    const rows = await tx.usageCounter.findMany({ where: { tenantId, period: { in: [...keys.keys()] } }, select: { scope: true, meter: true, period: true, count: true } });
    const byScope = new Map<string, Partial<Record<UsageMeterKey, Partial<Record<UsagePeriod, number>>>>>();
    for (const r of rows) {
      const entry = byScope.get(r.scope) ?? {};
      ((entry[r.meter as UsageMeterKey] ??= {})[keys.get(r.period)!] = r.count);
      byScope.set(r.scope, entry);
    }
    return { timeZone, byScope };
  }

  /** Daily organisation usage from the day counters, every day of the range filled in (Billing's history, ADR 0140). */
  async history(tenantId: string, q: UsageHistoryQuery): Promise<UsageHistoryResponse> {
    return this.prisma.run({ tenantId }, async (tx) => {
      const tenant = await tx.tenant.findFirst({ where: { id: tenantId }, select: { defaultTimezone: true } });
      const timeZone = tenant?.defaultTimezone || 'UTC';
      const days: string[] = [];
      for (let t = Date.parse(`${q.from}T00:00:00Z`); t <= Date.parse(`${q.to}T00:00:00Z`); t += 86_400_000) days.push(new Date(t).toISOString().slice(0, 10));
      const meters = q.meter ? [q.meter] : [...USAGE_METERS];
      const rows = await tx.usageCounter.findMany({
        where: { tenantId, scope: 'org', meter: { in: meters }, period: { in: days.map((d) => `D${d}`) } },
        select: { meter: true, period: true, count: true },
      });
      const used = new Map(rows.map((r) => [`${r.meter}|${r.period.slice(1)}`, r.count]));
      return {
        timeZone,
        meters: meters.map((meter) => {
          const list = days.map((day) => ({ day, used: used.get(`${meter}|${day}`) ?? 0 }));
          return { meter, days: list, total: list.reduce((n, d) => n + d.used, 0) };
        }),
      };
    });
  }

  /** Effective organisation limits of a client (plan with its override), for the Console. */
  static effective(planUsage: UsageLimits, override: unknown): UsageLimits {
    return applyUsageOverride(planUsage, parseUsageOverride(override));
  }
}

/**
 * Counts usage inside a transaction from code that has no Nest injector (the worker's workflow runs). Only the parts
 * of UsageService that read and write through `tx` are used.
 */
const counting = new UsageService(null as unknown as PrismaService);
export function consumeUsageIn(tx: Reader, scope: UsageScope, meter: UsageMeterKey, units: number, now = new Date()) {
  return counting.consumeIn(tx, scope, meter, units, now);
}

/** Gives back, inside a transaction, what consumeUsageIn counted for an action that then did nothing. */
export async function releaseUsageIn(tx: Pick<TenantTx, 'usageCounter'>, tenantId: string, meter: UsageMeterKey, counted: { periods: string[]; scopes: string[]; units: number } | null): Promise<void> {
  if (!counted) return;
  for (const s of counted.scopes) for (const period of counted.periods) await tx.usageCounter.updateMany({ where: { tenantId, scope: s, meter, period }, data: { count: { decrement: counted.units } } });
}

/** True for the refusal of a used-up usage limit. */
export function isUsageLimitReached(err: unknown): err is HttpException {
  if (!(err instanceof HttpException)) return false;
  const body = err.getResponse() as { code?: string };
  return typeof body === 'object' && body?.code === USAGE_LIMIT_REACHED;
}
