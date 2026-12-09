import { GEO_COUNTRIES } from '@dealflow/types';
import { RENAMED_ZONES } from './locale-data';

/**
 * IANA time zones with the countries that use them, their current UTC offset and name (ADR 0126). Offsets come from
 * the browser's own time zone data, so daylight saving is always the one in force now.
 */
export interface ZoneInfo {
  zone: string;
  /** "New York", "Kolkata", "Argentina / Buenos Aires". */
  city: string;
  /** ISO codes of the countries that use the zone, main one first. */
  countries: string[];
  offsetMinutes: number;
  /** "UTC+05:30" */
  offset: string;
  /** "India Standard Time", "Eastern Daylight Time" in the reader's language. */
  longName: string;
  /** "IST", "EDT" when the browser has an abbreviation, else the offset. */
  short: string;
}

let zoneCountries: Map<string, string[]> | null = null;
function countriesOf(zone: string): string[] {
  if (!zoneCountries) {
    zoneCountries = new Map();
    for (const c of GEO_COUNTRIES) for (const z of c.timezones) zoneCountries.set(z, [...(zoneCountries.get(z) ?? []), c.code]);
  }
  return zoneCountries.get(zone) ?? [];
}

function part(zone: string, kind: 'shortOffset' | 'long' | 'short', locale: string | undefined, at: Date): string {
  try {
    return new Intl.DateTimeFormat(kind === 'shortOffset' ? 'en-US' : locale, { timeZone: zone, timeZoneName: kind }).formatToParts(at).find((p) => p.type === 'timeZoneName')?.value ?? '';
  } catch {
    return '';
  }
}

export function offsetMinutes(zone: string, at = new Date()): number {
  const m = /GMT([+-])(\d{1,2})(?::(\d{2}))?/.exec(part(zone, 'shortOffset', undefined, at));
  if (!m) return 0;
  return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0));
}

export function formatOffset(minutes: number): string {
  const sign = minutes < 0 ? '−' : '+';
  const a = Math.abs(minutes);
  return `UTC${sign}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`;
}

export function zoneInfo(zone: string, locale?: string, at = new Date()): ZoneInfo {
  const offset = offsetMinutes(zone, at);
  const short = part(zone, 'short', 'en-US', at);
  return {
    zone,
    city: zone.split('/').slice(1).join(' / ').replace(/_/g, ' ') || zone,
    countries: countriesOf(zone),
    offsetMinutes: offset,
    offset: formatOffset(offset),
    longName: part(zone, 'long', locale, at) || zone,
    short: /^[A-Z]{2,5}$/.test(short) ? short : formatOffset(offset),
  };
}

let cache: { locale: string | undefined; hour: number; list: ZoneInfo[] } | null = null;
/** Every zone the browser knows, under its current IANA name, sorted by offset then city. */
export function allZones(locale?: string): ZoneInfo[] {
  const hour = Math.floor(Date.now() / 3_600_000);
  if (cache && cache.locale === locale && cache.hour === hour) return cache.list;
  const raw: string[] = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : ['UTC'];
  const zones = [...new Set(raw.map((z) => RENAMED_ZONES[z] ?? z))];
  const list = zones.map((z) => zoneInfo(z, locale)).sort((a, b) => a.offsetMinutes - b.offsetMinutes || a.city.localeCompare(b.city));
  cache = { locale, hour, list };
  return list;
}

/** "14:05" (or "2:05 PM") in a zone. */
export function clockIn(zone: string, locale?: string, at = new Date(), withDay = false): string {
  try {
    return new Intl.DateTimeFormat(locale, { timeZone: zone, hour: 'numeric', minute: '2-digit', ...(withDay ? { weekday: 'short' } : {}) }).format(at);
  } catch {
    return '';
  }
}
