import { BadRequestException, Injectable } from '@nestjs/common';
import { type BillingMeterRow, type LimitPeriod, PLAN_CATALOG, USAGE_METER_BY_KEY, USAGE_METERS, type UsageMeterKey } from '@dealflow/types';
import { ConsoleUsageService } from '../operator/console-usage.service';
import type { OperatorContext } from '../operator/operator-auth';
import { UsageService } from '../usage/usage.service';

/** The plan's own limits shown on the billing page; a client may ask Sampledge to raise them. */
export const BUILT_IN_METERS: Record<string, string> = { seats: 'People (seats)', pipelines: 'Deal pipelines', ai_credits: 'AI credits', automation_runs: 'Automation runs' };

const isEngineMeter = (k: string): k is UsageMeterKey => (USAGE_METERS as readonly string[]).includes(k);

/**
 * Billing's one door to the Console limits engine (ADR 0140): which usage meters exist, what a client has used
 * against them, and setting a client's limits when a billing request is applied. Billing never counts usage itself.
 */
@Injectable()
export class UsageLimitsBridge {
  constructor(
    private readonly usage: UsageService,
    private readonly consoleUsage: ConsoleUsageService,
  ) {}

  /** Meter keys the engine knows. */
  async meterKeys(): Promise<string[]> {
    return [...USAGE_METERS];
  }

  async meterLabel(key: string): Promise<string> {
    return isEngineMeter(key) ? USAGE_METER_BY_KEY[key].label : (BUILT_IN_METERS[key] ?? key);
  }

  /**
   * Refuses unknown meters. A client may ask about the plan's built-in limits too (seats, pipelines, AI credits);
   * a quotation can only set the engine's meters (seats have their own field, the rest come with the plan).
   */
  async assertMeters(keys: string[], opts: { request?: boolean } = {}): Promise<void> {
    const known = new Set([...(await this.meterKeys()), ...(opts.request ? Object.keys(BUILT_IN_METERS) : [])]);
    const bad = keys.filter((k) => !known.has(k));
    if (bad.length) throw new BadRequestException({ code: 'UNKNOWN_METER', message: 'One of the limits named does not exist.', details: bad.map((m) => ({ path: 'limits', message: m })) });
  }

  /** The organisation's limited meters for the billing page, from the engine's status (organisation scope). */
  async meters(tenantId: string): Promise<{ timeZone: string; meters: BillingMeterRow[] }> {
    const s = await this.usage.status({ tenantId, workspaceNodeId: null });
    const name = (code: string, fallback: string) => PLAN_CATALOG.find((p) => p.code === code)?.name ?? fallback;
    const meters = s.meters
      .filter((m) => m.organisation.length > 0)
      .map((m): BillingMeterRow => {
        const def = USAGE_METER_BY_KEY[m.meter];
        return {
          key: m.meter, label: def.label, description: def.description, unit: def.unit, feature: def.feature,
          periods: m.organisation.map((p) => ({ period: p.period, limit: p.limit, used: p.used, remaining: p.remaining, resetsAt: p.resetsAt, source: p.source })),
          blocked: m.blocked, unlocksAt: m.unlocksAt,
          // The page warns from 75%; the engine's own flag is 80%.
          nearLimit: m.nearLimit || m.organisation.some((p) => p.limit > 0 && p.used / p.limit >= 0.75),
          upgrade: m.upgrade.map((u) => name(u.code, u.name)),
        };
      });
    return { timeZone: s.timeZone, meters };
  }

  /** Daily use of every engine meter between two days of the organisation's calendar. */
  async history(tenantId: string, from: string, to: string): Promise<{ key: string; label: string; unit: string; daily: Record<string, number> }[]> {
    const h = await this.usage.history(tenantId, { from, to });
    return h.meters.map((m) => ({ key: m.meter, label: USAGE_METER_BY_KEY[m.meter].label, unit: USAGE_METER_BY_KEY[m.meter].unit, daily: Object.fromEntries(m.days.map((d) => [d.day, d.used])) }));
  }

  /** Sets the client's own limits through the engine, which audits the change. */
  async applyClientLimits(op: OperatorContext, tenantId: string, limits: { meter: string; period: LimitPeriod; limit: number | null }[], reason: string, ip: string | null): Promise<void> {
    if (!limits.length) return;
    await this.assertMeters(limits.map((l) => l.meter));
    await this.consoleUsage.setClientUsageLimits(op, tenantId, limits.map((l) => ({ meter: l.meter as UsageMeterKey, period: l.period, limit: l.limit })), reason, ip);
  }
}
