import { BadRequestException, Injectable } from '@nestjs/common';
import type { BillingMeterRow, LimitPeriod } from '@dealflow/types';
import type { OperatorContext } from '../operator/operator-auth';

/** The plan's own limits shown on the billing page; a client may ask Sampledge to raise them. */
export const BUILT_IN_METERS: Record<string, string> = { seats: 'People (seats)', pipelines: 'Deal pipelines', ai_credits: 'AI credits', automation_runs: 'Automation runs' };

/**
 * Billing's one door to the Console limits engine (ADR 0140): which usage meters exist, what a client has used
 * against them, and setting a client's limits when a billing request is applied. Billing never counts usage itself.
 */
@Injectable()
export class UsageLimitsBridge {
  /** Meter keys the engine knows. */
  async meterKeys(): Promise<string[]> {
    return [];
  }

  async meterLabel(key: string): Promise<string> {
    return BUILT_IN_METERS[key] ?? key;
  }

  /**
   * Refuses unknown meters. A client may ask about the plan's built-in limits too (seats, pipelines, AI credits,
   * automation runs); a quotation can only set the engine's meters (seats have their own field).
   */
  async assertMeters(keys: string[], opts: { request?: boolean } = {}): Promise<void> {
    const known = new Set([...(await this.meterKeys()), ...(opts.request ? Object.keys(BUILT_IN_METERS) : [])]);
    const bad = keys.filter((k) => !known.has(k));
    if (bad.length) throw new BadRequestException({ code: 'UNKNOWN_METER', message: 'One of the limits named does not exist.', details: bad.map((m) => ({ path: 'limits', message: m })) });
  }

  /** The organisation's meters for the billing page, or null when the engine is not available. */
  async meters(_tenantId: string): Promise<{ timeZone: string; meters: BillingMeterRow[] } | null> {
    return null;
  }

  /** A plan's meter limits, per meter and period. */
  async planLimits(_planCode: string): Promise<Record<string, Partial<Record<LimitPeriod, number | null>>>> {
    return {};
  }

  /** Daily use of the engine's meters (UTC days from..to inclusive); empty until the engine is wired. */
  async history(_tenantId: string, _from: string, _to: string): Promise<{ key: string; label: string; unit: string; daily: Record<string, number> }[]> {
    return [];
  }

  async applyClientLimits(_op: OperatorContext, _tenantId: string, limits: { meter: string; period: LimitPeriod; limit: number | null }[], _reason: string, _ip: string | null): Promise<void> {
    if (limits.length) await this.assertMeters(limits.map((l) => l.meter));
  }
}
