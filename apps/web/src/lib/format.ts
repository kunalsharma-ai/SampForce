import type { KpiFormat } from '@dealflow/types';
import { fmtLocale } from '@/lib/i18n/locale';

export function formatKpi(value: number, format: KpiFormat, currency: string, locale = fmtLocale()): string {
  switch (format) {
    case 'currency':
      return new Intl.NumberFormat(locale, { style: 'currency', currency, maximumFractionDigits: 0 }).format(value);
    case 'percent':
      return new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }).format(value);
    case 'days':
      return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value)} d`;
    default:
      return new Intl.NumberFormat(locale).format(value);
  }
}

/** "3 days ago", "in 2 hours", "now", written in the person's format locale. */
export function relativeTime(iso: string, now = Date.now(), locale = fmtLocale()): string {
  const diff = (new Date(iso).getTime() - now) / 1000;
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ['day', 86_400],
    ['hour', 3_600],
    ['minute', 60],
  ];
  for (const [unit, secs] of units) if (Math.abs(diff) >= secs) return rtf.format(Math.round(diff / secs), unit);
  return rtf.format(0, 'second');
}

/**
 * The exact moment, to the second, in the viewer's own time zone (ADR 0126): "9 Dec 2026, 15:51:38 GMT+5:30" in
 * the person's format locale. Activity and history views show this so nobody has to guess when something happened.
 */
export function exactTime(iso: string | Date, locale = fmtLocale(), timeZone?: string): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'short', ...(timeZone ? { timeZone } : {}) }).format(d);
}

/** The parts of `exactTime`, for a two-line cell: the day, and the time to the second with the zone. */
export function exactTimeParts(iso: string | Date, locale = fmtLocale(), timeZone?: string): { date: string; time: string } {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  const zone = timeZone ? { timeZone } : {};
  return {
    date: new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', ...zone }).format(d),
    time: new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'short', ...zone }).format(d),
  };
}

/** The viewer's IANA time zone, such as Asia/Kolkata (UTC when the browser does not say). */
export function viewerTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}
