import { describe, expect, it } from 'vitest';
import { exactTime, exactTimeParts, formatKpi, relativeTime } from './format';

describe('formatKpi', () => {
  it('formats each KPI type', () => {
    expect(formatKpi(15000, 'currency', 'USD')).toBe('$15,000');
    expect(formatKpi(0.3333, 'percent', 'USD')).toBe('33.3%');
    expect(formatKpi(20, 'days', 'USD')).toBe('20 d');
    expect(formatKpi(1234, 'number', 'USD')).toBe('1,234');
  });
});

describe('relativeTime', () => {
  it('describes recent times', () => {
    const now = Date.parse('2026-10-30T12:00:00Z');
    expect(relativeTime('2026-10-30T11:59:50Z', now)).toBe('now');
    expect(relativeTime('2026-10-30T10:00:00Z', now)).toBe('2 hours ago');
    expect(relativeTime('2026-10-30T10:00:00Z', now, 'de-DE')).toBe('vor 2 Stunden');
    expect(relativeTime('2026-10-30T10:00:00Z', now, 'es')).toBe('hace 2 horas');
    expect(relativeTime('2026-10-29T12:00:00Z', now)).toBe('yesterday');
  });
});

describe('exactTime', () => {
  it('shows the day, month, year and time to the second in the given zone', () => {
    const iso = '2026-12-09T10:21:38.512Z';
    expect(exactTime(iso, 'en-GB', 'Asia/Kolkata')).toBe('9 Dec 2026, 15:51:38 GMT+5:30');
    expect(exactTime(iso, 'en-GB', 'UTC')).toBe('9 Dec 2026, 10:21:38 UTC');
    expect(exactTimeParts(iso, 'en-GB', 'Asia/Kolkata')).toEqual({ date: 'Wed, 9 Dec 2026', time: '15:51:38 GMT+5:30' });
    expect(exactTime('not a date', 'en-GB')).toBe('—');
  });
});
