import { describe, expect, it } from 'vitest';
import { applyUsageOverride, parseUsageLimits, parseUsageOverride, usageLimitsOverrideSchema, usagePeriodEnds, usagePeriodKey } from './usage-limits';

describe('usage limits (ADR 0140)', () => {
  it('names the period a moment falls in, in the organisation’s time zone', () => {
    const at = new Date('2026-12-09T20:30:00Z');
    expect(usagePeriodKey('day', at, 'UTC')).toBe('D2026-12-09');
    // 02:00 the next morning in India.
    expect(usagePeriodKey('day', at, 'Asia/Kolkata')).toBe('D2026-12-10');
    expect(usagePeriodKey('week', at, 'UTC')).toBe('W2026-12-07');
    expect(usagePeriodKey('month', at, 'UTC')).toBe('M2026-12');
    expect(usagePeriodKey('total', at, 'UTC')).toBe('T');
    expect(usagePeriodKey('day', at, 'Not/AZone')).toBe('D2026-12-09');
  });

  it('says when a period starts again', () => {
    const at = new Date('2026-12-09T20:30:00Z');
    expect(usagePeriodEnds('day', at, 'UTC')!.toISOString()).toBe('2026-12-10T00:00:00.000Z');
    expect(usagePeriodEnds('day', at, 'Asia/Kolkata')!.toISOString()).toBe('2026-12-10T18:30:00.000Z');
    expect(usagePeriodEnds('week', at, 'UTC')!.toISOString()).toBe('2026-12-14T00:00:00.000Z');
    expect(usagePeriodEnds('month', at, 'UTC')!.toISOString()).toBe('2027-01-01T00:00:00.000Z');
    expect(usagePeriodEnds('total', at, 'UTC')).toBeNull();
  });

  it('applies a client’s or workspace’s override over the plan', () => {
    const plan = parseUsageLimits({ company_autofill: { day: 10, month: 200 }, discovery_searches: { day: 5 }, junk: { day: 1 }, people_finder: { day: -1 } });
    expect(plan).toEqual({ company_autofill: { day: 10, month: 200 }, discovery_searches: { day: 5 } });
    const override = parseUsageOverride({ company_autofill: { day: 50, month: null }, discovery_companies: { total: 1000 } });
    expect(applyUsageOverride(plan, override)).toEqual({ company_autofill: { day: 50 }, discovery_searches: { day: 5 }, discovery_companies: { total: 1000 } });
    expect(usageLimitsOverrideSchema.safeParse({ company_autofill: { hour: 3 } }).success).toBe(false);
  });
});
