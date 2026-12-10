import { describe, expect, it } from 'vitest';
import { batchSizes, type PlanInput, planCampaign, PROVIDER_LIMITS, zonedParts } from './email-campaign-plan';

const MIN = 60_000;
const base: PlanInput = {
  count: 100,
  mode: 'size',
  batchSize: 20,
  emailIntervalMin: 5,
  batchIntervalMin: 10,
  startAt: '2026-12-14T07:30:00.000Z', // Monday 13:00 in Kolkata
  timezone: 'Asia/Kolkata',
  window: null,
  days: [0, 1, 2, 3, 4, 5, 6],
  dailyLimit: 1000,
  hourlyLimit: 1000,
};
const gaps = (p: ReturnType<typeof planCampaign>) => p.emails.slice(1).map((e, i) => (Date.parse(e.at) - Date.parse(p.emails[i]!.at)) / MIN);

describe('batch sizes', () => {
  it('splits by size, by count and by hand', () => {
    expect(batchSizes({ count: 100, mode: 'size', batchSize: 20 })).toEqual([20, 20, 20, 20, 20]);
    expect(batchSizes({ count: 100, mode: 'count', batchCount: 10 })).toEqual(Array(10).fill(10));
    expect(batchSizes({ count: 100, mode: 'count', batchCount: 4 })).toEqual([25, 25, 25, 25]);
    expect(batchSizes({ count: 200, mode: 'size', batchSize: 20 })).toHaveLength(10);
    expect(batchSizes({ count: 7, mode: 'count', batchCount: 3 })).toEqual([3, 2, 2]);
    expect(batchSizes({ count: 23, mode: 'size', batchSize: 10 })).toEqual([10, 10, 3]);
    expect(batchSizes({ count: 10, mode: 'manual', sizes: [6, 4] })).toEqual([6, 4]);
    expect(batchSizes({ count: 10, mode: 'manual', sizes: [6, 3] })).toBeNull();
  });
});

describe('planCampaign', () => {
  it('Test 1-3: 100 contacts in five batches of 20, 5 minutes apart, 10 minutes between batches, no duplicates', () => {
    const p = planCampaign(base);
    expect(p.issues.filter((i) => i.level === 'error')).toEqual([]);
    expect(p.emails).toHaveLength(100);
    expect(new Set(p.emails.map((e) => e.index)).size).toBe(100);
    expect(p.batches.map((b) => b.size)).toEqual([20, 20, 20, 20, 20]);
    // 1:00, 1:05, 1:10 … in Kolkata.
    expect(p.emails.slice(0, 3).map((e) => { const z = zonedParts(new Date(e.at), 'Asia/Kolkata'); return `${z.h}:${String(z.mi).padStart(2, '0')}`; })).toEqual(['13:00', '13:05', '13:10']);
    const g = gaps(p);
    // 19 five-minute gaps inside each batch, one 10-minute gap between batches.
    expect(g.filter((x) => x === 5)).toHaveLength(95);
    expect(g.filter((x) => x === 10)).toHaveLength(4);
    // Batches never overlap: each starts after the previous one's last email.
    for (let i = 1; i < p.batches.length; i++) expect(Date.parse(p.batches[i]!.firstAt!)).toBeGreaterThan(Date.parse(p.batches[i - 1]!.lastAt!));
    expect(p.completesAt).toBe(p.emails[99]!.at);
  });

  it('keeps emails inside sending hours and days, moving the rest to the next working morning', () => {
    const p = planCampaign({ ...base, count: 30, batchSize: 30, emailIntervalMin: 20, window: { start: '09:00', end: '18:00' }, days: [1, 2, 3, 4, 5], startAt: '2026-12-18T10:00:00.000Z' /* Fri 15:30 */ });
    const local = p.emails.map((e) => zonedParts(new Date(e.at), 'Asia/Kolkata'));
    for (const z of local) {
      expect([1, 2, 3, 4, 5]).toContain(z.weekday);
      expect(z.h * 60 + z.mi).toBeGreaterThanOrEqual(9 * 60);
      expect(z.h * 60 + z.mi).toBeLessThan(18 * 60);
    }
    // Friday 15:30 … 17:50 is 8 emails; the 9th is Monday 09:00.
    expect(local[8]).toMatchObject({ weekday: 1, h: 9, mi: 0 });
    expect(p.issues.map((i) => i.code)).toContain('MOVED_INTO_WINDOW');
  });

  it('respects the daily and hourly limits', () => {
    const p = planCampaign({ ...base, count: 50, batchSize: 50, emailIntervalMin: 1, dailyLimit: 20, hourlyLimit: 10 });
    for (const d of p.perDay) expect(d.count).toBeLessThanOrEqual(20);
    const t = p.emails.map((e) => Date.parse(e.at));
    for (let i = 10; i < t.length; i++) expect(t[i]! - t[i - 10]!).toBeGreaterThanOrEqual(60 * MIN);
    expect(p.perDay.length).toBe(3);
  });

  it('blocks a launch over the provider limits or under the minimum gap, and warns past the end date', () => {
    const over = planCampaign({ ...base, dailyLimit: 20_000 }, PROVIDER_LIMITS.microsoft365);
    expect(over.issues.find((i) => i.code === 'DAILY_OVER_PROVIDER')?.level).toBe('error');
    expect(over.emails).toEqual([]);
    expect(planCampaign({ ...base, emailIntervalMin: 1 }, undefined, { minIntervalMin: 2 }).issues[0]!.code).toBe('INTERVAL_TOO_SHORT');
    expect(planCampaign({ ...base, endDate: '2026-12-14', count: 400, batchSize: 400 }).issues.map((i) => i.code)).toContain('PAST_END_DATE');
    expect(planCampaign({ ...base, mode: 'manual', sizes: [10] }).issues[0]!.code).toBe('BAD_BATCHES');
    expect(planCampaign({ ...base, days: [] }).issues[0]!.code).toBe('NO_DAYS');
  });

  it('Test 12: keeps wall-clock times right across a daylight-saving change', () => {
    // New York leaves daylight time on 2026-11-01. 09:00 every day stays 09:00 local.
    const p = planCampaign({ ...base, timezone: 'America/New_York', count: 3, batchSize: 1, batchIntervalMin: 24 * 60, window: { start: '09:00', end: '17:00' }, startAt: '2026-10-31T13:00:00.000Z' });
    expect(p.emails.map((e) => zonedParts(new Date(e.at), 'America/New_York').h)).toEqual([9, 9, 9]);
    expect(p.emails.map((e) => e.at)).toEqual(['2026-10-31T13:00:00.000Z', '2026-11-01T14:00:00.000Z', '2026-11-02T14:00:00.000Z']);
  });
});
