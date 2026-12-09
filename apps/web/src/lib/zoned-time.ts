/**
 * Wall-clock helpers for one IANA time zone (the organisation's booking calendar, ADR 0134). The browser may be in
 * another zone, so days and times are worked out with Intl rather than the Date's local fields.
 */

const parts = (d: Date, timeZone: string) => {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short' });
  const out: Record<string, string> = {};
  for (const p of f.formatToParts(d)) out[p.type] = p.value;
  return out;
};

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** The day (YYYY-MM-DD), minutes after midnight and weekday (0 Sunday) of an instant in `timeZone`. */
export function zoned(iso: string | Date, timeZone: string): { day: string; minutes: number; weekday: number } {
  const p = parts(typeof iso === 'string' ? new Date(iso) : iso, timeZone);
  return { day: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute), weekday: WEEKDAYS.indexOf(p.weekday ?? 'Sun') };
}

/** The instant of a wall-clock time (`HH:MM`) on `day` in `timeZone`. */
export function zonedToIso(day: string, hhmm: string, timeZone: string): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const [h, min] = hhmm.split(':').map(Number) as [number, number];
  const guess = Date.UTC(y, m - 1, d, h, min);
  // Two passes settle the offset, also across a daylight-saving change.
  let t = guess;
  for (let i = 0; i < 2; i++) {
    const z = zoned(new Date(t), timeZone);
    const [zy, zm, zd] = z.day.split('-').map(Number) as [number, number, number];
    const seen = Date.UTC(zy, zm - 1, zd, Math.floor(z.minutes / 60), z.minutes % 60);
    t += guess - seen;
  }
  return new Date(t).toISOString();
}

/** `day` plus `n` days, as YYYY-MM-DD. */
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** The Monday of the week that holds `day`. */
export function weekStart(day: string): string {
  const wd = new Date(`${day}T12:00:00Z`).getUTCDay();
  return addDays(day, -((wd + 6) % 7));
}

export const minutesToHHMM = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export const hhmmToMinutes = (s: string) => {
  const [h, m] = s.split(':').map(Number) as [number, number];
  return h * 60 + m;
};

/** A time of day for people, in their language (the day is only used to build the instant). */
export function formatTimeIn(iso: string, timeZone: string, locale: string): string {
  return new Date(iso).toLocaleTimeString(locale, { timeZone, hour: '2-digit', minute: '2-digit' });
}

export function formatDayIn(iso: string, timeZone: string, locale: string, opts: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' }): string {
  return new Date(iso).toLocaleDateString(locale, { timeZone, ...opts });
}

/** A label for a YYYY-MM-DD day, without a time zone shift. */
export function formatPlainDay(day: string, locale: string, opts: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' }): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString(locale, { timeZone: 'UTC', ...opts });
}

export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}
