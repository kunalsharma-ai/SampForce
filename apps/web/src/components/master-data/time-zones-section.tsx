'use client';

import { Badge, Input } from '@dealflow/ui';
import { Clock, Search } from 'lucide-react';
import * as React from 'react';
import { CountryFlag } from '@/components/crm/status-chip';
import { countryName } from '@/components/forms/locale-data';
import { allZones, clockIn } from '@/components/forms/zones';
import { useT } from '@/lib/i18n';

/** Master Data > Time zones: every IANA zone with its countries, offset and the time there now (read-only, built in). */
export function TimeZonesSection() {
  const t = useT();
  const [q, setQ] = React.useState('');
  const [now, setNow] = React.useState(() => new Date());
  React.useEffect(() => {
    const h = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(h);
  }, []);
  const zones = allZones(t.formatLocale);
  const s = q.trim().toLowerCase();
  const shown = zones.filter((z) => !s || z.zone.toLowerCase().includes(s) || z.longName.toLowerCase().includes(s) || z.offset.toLowerCase().includes(s) || z.countries.some((c) => c.toLowerCase() === s || countryName(c, t.formatLocale).toLowerCase().includes(s)));
  return (
    <section aria-labelledby="tz-heading" className="space-y-4">
      <header className="space-y-1">
        <h2 id="tz-heading" className="flex items-center gap-2 text-xl font-semibold tracking-tight">
          <Clock aria-hidden className="size-5 text-primary" /> {t('Time zones')} <Badge tone="primary">{zones.length}</Badge>
        </h2>
        <p className="max-w-2xl text-sm text-muted-foreground">{t('Every IANA time zone, with daylight saving handled automatically.')}</p>
      </header>
      <div className="relative">
        <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search by country, city or offset')} aria-label={t('Search by country, city or offset')} className="ps-9" />
      </div>
      <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {shown.map((z) => (
          <li key={z.zone} className="flex items-center gap-3 rounded-xl border border-border bg-surface p-3">
            <span className="flex w-12 shrink-0 flex-wrap justify-center gap-0.5">
              {z.countries.length ? z.countries.slice(0, 2).map((c) => <CountryFlag key={c} code={c} decorative />) : <span aria-hidden className="text-lg">🌐</span>}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{z.city}</span>
              <span className="block truncate text-xs text-muted-foreground">
                {z.countries[0] ? `${countryName(z.countries[0], t.formatLocale)} · ` : ''}
                {z.longName}
              </span>
              <span className="block font-mono text-[11px] text-muted-foreground">{z.zone}</span>
            </span>
            <span className="text-end">
              <span className="block text-base font-semibold tabular-nums">{clockIn(z.zone, t.formatLocale, now)}</span>
              <span className="block text-[11px] text-muted-foreground">{z.offset}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
