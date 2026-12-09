import { BadRequestException, Injectable } from '@nestjs/common';
import type { BillingMeterRow, LimitPeriod } from '@dealflow/types';
import type { OperatorContext } from '../operator/operator-auth';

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
    return key;
  }

  async assertMeters(keys: string[]): Promise<void> {
    const known = new Set(await this.meterKeys());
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

  async applyClientLimits(_op: OperatorContext, _tenantId: string, limits: { meter: string; period: LimitPeriod; limit: number | null }[], _reason: string, _ip: string | null): Promise<void> {
    if (limits.length) await this.assertMeters(limits.map((l) => l.meter));
  }
}
