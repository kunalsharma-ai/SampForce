'use client';

import { checkPostalCode, countryAlpha3, GEO_COUNTRIES, geoCountry, postalLabel } from '@dealflow/types';
import { Input } from '@dealflow/ui';
import { useQuery } from '@tanstack/react-query';
import { Globe } from 'lucide-react';
import * as React from 'react';
import { api } from '@/lib/api';
import { useNow } from '@/lib/client-time';
import { useCities, useRegions } from '@/lib/company-crm';
import { useT } from '@/lib/i18n';
import { countryName } from './locale-data';
import { useMasterMutations, useMasterValues } from '@/lib/master-data';
import { Combobox, type ComboOption } from './combobox';
import { allZones, clockIn } from './zones';

/**
 * Place pickers for company and contact forms (ADR 0128): flags, ISO codes and dialling codes on every country, the
 * workspace's most used countries first, states and cities that follow the country (and state), "+ Add" for places
 * the shipped lists do not have (saved to Master Data for everyone), postal codes checked per country, and time zones
 * with their live local time. Values stay what records already store: the country's ISO code and the state and city
 * names, so the company auto-fill and older records fit without any change.
 */

interface AriaProps {
  id?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
  'aria-label'?: string;
}

const flag = (code: string) => <span className={`fi fi-${code.toLowerCase()} rounded-[2px] shadow-sm`} />;

export function dialOf(code: string): string {
  const d = geoCountry(code)?.dialCode ?? '';
  return d ? (d.startsWith('+') ? d : `+${d}`) : '';
}

export function useFrequentCountries(enabled = true) {
  return useQuery({ enabled, queryKey: ['master-data', 'frequent-countries'], queryFn: () => api<string[]>('/master-data/frequent-countries'), staleTime: 5 * 60_000 });
}

/** Every country (shipped and the workspace's own), with flag, name, ISO 2 / ISO 3 and dialling code. */
export function useCountryOptions(withCustom = true): ComboOption[] {
  const t = useT();
  const custom = useMasterValues('COUNTRY', { enabled: withCustom });
  return React.useMemo(() => {
    const shipped = GEO_COUNTRIES.map((c) => {
      const iso3 = countryAlpha3(c.code);
      const dial = dialOf(c.code);
      return {
        value: c.code,
        label: countryName(c.code, t.formatLocale),
        hint: [c.code, iso3, dial].filter(Boolean).join(' · '),
        keywords: `${c.code} ${iso3} ${dial} ${dial.replace('+', '')} ${c.name}`,
        icon: flag(c.code),
      };
    });
    const own = (custom.data?.rows ?? []).filter((r) => r.code).map((r) => ({ value: r.code!, label: r.name, hint: r.code!, keywords: r.code!, icon: <Globe className="size-4 text-muted-foreground" /> }));
    return [...shipped, ...own].sort((a, b) => a.label.localeCompare(b.label, t.formatLocale));
  }, [custom.data, t.formatLocale]);
}

/** A code for a place with no ISO code of its own: X and the first letters of its name, unique among the list. */
function customCode(name: string, taken: Set<string>): string {
  const letters = name.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3) || 'PLC';
  let code = `X${letters}`;
  for (let i = 2; taken.has(code); i++) code = `X${letters}${i}`;
  return code;
}

export function CountryPicker({ value, onChange, allowAdd = true, frequent = true, disabled, ...aria }: AriaProps & { value: string; onChange: (code: string) => void; allowAdd?: boolean; frequent?: boolean; disabled?: boolean }) {
  const t = useT();
  const options = useCountryOptions(allowAdd);
  const top = useFrequentCountries(frequent);
  const list = useMasterValues('COUNTRY', { enabled: allowAdd });
  const m = useMasterMutations();
  const canAdd = allowAdd && !!list.data?.canManage;
  return (
    <Combobox
      {...aria}
      disabled={disabled}
      options={options}
      value={value}
      onChange={onChange}
      placeholder={t('Search by name, code or +dialling code')}
      pinned={frequent ? top.data : undefined}
      pinnedLabel={t('Frequently used')}
      restLabel={t('All countries')}
      onCreate={
        canAdd
          ? (name) => {
              const code = customCode(name, new Set(options.map((o) => o.value)));
              m.add.mutate({ kind: 'COUNTRY', name, code }, { onSuccess: () => onChange(code) });
            }
          : undefined
      }
      createLabel={t('Add “{value}” as a new country')}
    />
  );
}

/** States and provinces of a country: the shipped list plus the workspace's own. Stores the name. */
export function StatePicker({ country, value, onChange, disabled, ...aria }: AriaProps & { country: string; value: string; onChange: (name: string) => void; disabled?: boolean }) {
  const t = useT();
  const regions = useRegions(country || null);
  const own = useMasterValues('STATE', { countryCode: country, enabled: !!country });
  const m = useMasterMutations();
  const options = React.useMemo<ComboOption[]>(() => {
    const seen = new Set<string>();
    const out: ComboOption[] = [];
    for (const r of regions.data ?? []) {
      seen.add(r.name.toLowerCase());
      out.push({ value: r.name, label: r.name, hint: r.code, keywords: `${r.code} ${r.type}` });
    }
    for (const r of own.data?.rows ?? []) if (!seen.has(r.name.toLowerCase())) out.push({ value: r.name, label: r.name, hint: r.code ?? t('Added'), keywords: r.code ?? '' });
    return out.sort((a, b) => a.label.localeCompare(b.label));
  }, [regions.data, own.data, t]);
  return (
    <Combobox
      {...aria}
      disabled={disabled || !country}
      options={options}
      value={value}
      onChange={onChange}
      freeText
      placeholder={country ? t('Search or type a state') : t('Choose the country first')}
      onCreate={own.data?.canAdd ? (name) => m.add.mutate({ kind: 'STATE', name, countryCode: country }, { onSettled: () => onChange(name) }) : undefined}
      createLabel={t('Add “{value}” to the list')}
    />
  );
}

/** Cities of a country, narrowed to the chosen state: the shipped list (searched on the server) plus the workspace's own. */
export function CityPicker({ country, state, value, onChange, disabled, ...aria }: AriaProps & { country: string; state: string; value: string; onChange: (name: string) => void; disabled?: boolean }) {
  const t = useT();
  const regions = useRegions(country || null);
  const region = regions.data?.find((r) => r.name.toLowerCase() === state.trim().toLowerCase() || r.code === state.trim().toUpperCase());
  const [typed, setTyped] = React.useState('');
  const [q, setQ] = React.useState('');
  React.useEffect(() => {
    const h = setTimeout(() => setQ(typed.trim()), 200);
    return () => clearTimeout(h);
  }, [typed]);
  const cities = useCities(country || null, region?.code, q);
  const own = useMasterValues('CITY', { countryCode: country, ...(state.trim() ? { regionCode: state.trim() } : {}), enabled: !!country });
  const m = useMasterMutations();
  const options = React.useMemo<ComboOption[]>(() => {
    const seen = new Set<string>();
    const out: ComboOption[] = [];
    for (const r of own.data?.rows ?? []) {
      seen.add(r.name.toLowerCase());
      out.push({ value: r.name, label: r.name, hint: t('Added') });
    }
    for (const c of cities.data ?? []) {
      if (seen.has(c.name.toLowerCase())) continue;
      seen.add(c.name.toLowerCase());
      out.push({ value: c.name, label: c.name, hint: region ? undefined : (c.region ?? undefined) });
    }
    return out;
  }, [cities.data, own.data, region, t]);
  return (
    <Combobox
      {...aria}
      disabled={disabled || !country}
      options={options}
      value={value}
      onChange={onChange}
      onTextChange={setTyped}
      freeText
      placeholder={country ? t('Search or type a city') : t('Choose the country first')}
      onCreate={own.data?.canAdd ? (name) => m.add.mutate({ kind: 'CITY', name, countryCode: country, regionCode: state.trim() || null }, { onSettled: () => onChange(name) }) : undefined}
      createLabel={t('Add “{value}” to the list')}
    />
  );
}

/**
 * Postal / ZIP code checked against the country's format as you leave the field (tidied when it can be: "sw1a1aa" →
 * "SW1A 1AA"). `onProblem` reports a code that does not fit so the form can stop or allow an override.
 */
export function PostalCodeInput({ country, value, onChange, onProblem, ...aria }: AriaProps & { country: string; value: string; onChange: (v: string) => void; onProblem?: (message: string | null) => void }) {
  const t = useT();
  const check = React.useCallback(
    (v: string) => {
      const r = checkPostalCode(country, v);
      if (r.ok) {
        if (r.value !== v) onChange(r.value);
        onProblem?.(null);
      } else
        onProblem?.(
          r.reason === 'TOO_LONG'
            ? t('Use 12 characters or fewer')
            : t('This does not look like a {label} for {country}. Example: {example}', { label: t.maybe(r.label ?? 'Postal code'), country: countryName(country, t.formatLocale), example: r.example ?? '' }),
        );
    },
    [country, onChange, onProblem, t],
  );
  React.useEffect(() => {
    if (value) check(value);
    // Re-check when the country changes; typing is checked on blur.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [country]);
  return <Input {...aria} autoComplete="postal-code" value={value} placeholder={country ? t.maybe(postalLabel(country)) : undefined} onChange={(e) => onChange(e.target.value)} onBlur={(e) => check(e.target.value)} />;
}

/** Every IANA zone with flag, city, country, UTC offset (daylight saving included) and the time there now. */
export function TimeZonePicker({ value, onChange, country, disabled, ...aria }: AriaProps & { value: string; onChange: (zone: string) => void; country?: string; disabled?: boolean }) {
  const t = useT();
  const now = useNow();
  const options = React.useMemo<ComboOption[]>(
    () =>
      allZones(t.formatLocale).map((z) => {
        const cc = z.countries[0];
        return {
          value: z.zone,
          label: cc ? `${z.city} · ${countryName(cc, t.formatLocale)}` : z.city,
          hint: `${z.offset} · ${clockIn(z.zone, t.formatLocale, now)}`,
          keywords: `${z.zone} ${z.short} ${z.longName} ${z.offset} ${z.countries.join(' ')} ${z.countries.map((c) => countryName(c, 'en')).join(' ')}`,
          icon: cc ? flag(cc) : <Globe className="size-4 text-muted-foreground" />,
        };
      }),
    // `now` refreshes the clocks every minute.
    [t.formatLocale, now],
  );
  const pinned = React.useMemo(() => (country ? [...(geoCountry(country)?.timezones ?? [])] : undefined), [country]);
  return (
    <Combobox
      {...aria}
      disabled={disabled}
      options={options}
      value={value}
      onChange={onChange}
      placeholder={t('Search by city, country or UTC offset')}
      pinned={pinned}
      pinnedLabel={country ? t('Time zones of {country}', { country: countryName(country, t.formatLocale) }) : undefined}
      restLabel={t('All time zones')}
    />
  );
}

/**
 * Two clocks side by side: mine (from My profile, India by default) and the company's, with the difference in hours.
 * Updates every minute; daylight saving comes from the browser's time zone data.
 */
export function DualClock({ myZone, theirZone, theirLabel }: { myZone: string; theirZone: string | null; theirLabel: string }) {
  const t = useT();
  const now = useNow();
  const zones = React.useMemo(() => new Map(allZones(t.formatLocale).map((z) => [z.zone, z])), [t.formatLocale]);
  const mine = zones.get(myZone);
  const theirs = theirZone ? zones.get(theirZone) : undefined;
  const diff = mine && theirs ? (theirs.offsetMinutes - mine.offsetMinutes) / 60 : null;
  const clock = (label: string, z: typeof mine) => (
    <div className="min-w-0 flex-1 rounded-lg border border-border bg-surface p-3">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      {z ? (
        <>
          <p className="text-2xl font-semibold tabular-nums">{clockIn(z.zone, t.formatLocale, now, true)}</p>
          <p className="flex items-center gap-1.5 truncate text-xs text-muted-foreground">
            {z.countries[0] ? flag(z.countries[0]) : null}
            {z.city} · {z.short === z.offset ? z.offset : `${z.short}, ${z.offset}`}
          </p>
        </>
      ) : (
        <p className="py-2 text-sm text-muted-foreground">{t('Choose a time zone to see the time there.')}</p>
      )}
    </div>
  );
  return (
    <div className="space-y-2" role="group" aria-label={t('Your time and theirs')}>
      <div className="flex flex-wrap gap-3">
        {clock(t('Your time'), mine)}
        {clock(theirLabel, theirs)}
      </div>
      {diff !== null && (
        <p className="text-xs text-muted-foreground" aria-live="polite">
          {diff === 0
            ? t('Same time as you.')
            : diff > 0
              ? t('{hours} hours ahead of you.', { hours: Number.isInteger(diff) ? diff : diff.toFixed(1) })
              : t('{hours} hours behind you.', { hours: Number.isInteger(-diff) ? -diff : (-diff).toFixed(1) })}
        </p>
      )}
    </div>
  );
}

/** The dialling-code part of a phone field: a flag and "+91", searchable by country name or code. */
export function CallingCodePicker({ value, onChange, disabled }: { value: string; onChange: (code: string) => void; disabled?: boolean }) {
  const t = useT();
  const options = React.useMemo<ComboOption[]>(
    () =>
      GEO_COUNTRIES.filter((c) => c.dialCode)
        .map((c) => ({ value: c.code, label: dialOf(c.code), hint: c.code, keywords: `${countryName(c.code, t.formatLocale)} ${c.name} ${c.code}`, icon: flag(c.code) }))
        .sort((a, b) => a.keywords.localeCompare(b.keywords)),
    [t.formatLocale],
  );
  return <Combobox aria-label={t('Calling code')} options={options} value={value} onChange={(v) => v && onChange(v)} clearable={false} disabled={disabled} className="w-36 shrink-0" placeholder="+…" />;
}
