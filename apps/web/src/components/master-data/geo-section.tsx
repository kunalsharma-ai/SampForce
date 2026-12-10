'use client';

import type { GeoCityRow, GeoCountryRow, GeoStateRow, MasterKind, MasterValueRow } from '@dealflow/types';
import { Badge, Button, cn, Input, Skeleton } from '@dealflow/ui';
import { ChevronLeft, ChevronRight, Pencil, Plus, Power, Search } from 'lucide-react';
import * as React from 'react';
import { Select } from '@/components/crm/select';
import { CountrySelect } from '@/components/forms/inputs';
import { useGeoCities, useGeoCountries, useGeoStates, useMasterMutations, useMasterValues } from '@/lib/master-data';
import { useT } from '@/lib/i18n';
import type { ManageSection } from './manage-sections';
import { ValueDialog } from './value-dialog';

const PAGE = 50;

type GeoKind = Extract<MasterKind, 'COUNTRY' | 'STATE' | 'CITY'>;

/**
 * Master Data > Geography (ADR 0151): every country, state and city shipped with SampForce, with ISO codes, flags and
 * dialling codes, joined with the places this workspace added. Built-in rows are read-only; added ones can be edited
 * and turned off. Country → state → city: picking a country narrows states, picking a state narrows cities.
 */
export function GeoSection({ section, kind }: { section: ManageSection; kind: GeoKind }) {
  const t = useT();
  const [q, setQ] = React.useState('');
  const [country, setCountry] = React.useState('IN');
  const [state, setState] = React.useState('');
  const [offset, setOffset] = React.useState(0);
  const [editing, setEditing] = React.useState<MasterValueRow | 'new' | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => setOffset(0), [q, country, state]);
  React.useEffect(() => setState(''), [country]);

  const base = { q: q.trim() || undefined, offset, limit: PAGE };
  const countries = useGeoCountries(kind === 'COUNTRY' ? base : { limit: 1 });
  const states = useGeoStates(kind === 'STATE' ? { ...base, country } : { country, limit: 500 }, kind !== 'COUNTRY' && !!country);
  const cities = useGeoCities({ ...base, country, state: state || undefined }, kind === 'CITY' && !!country);
  const page = kind === 'COUNTRY' ? countries : kind === 'STATE' ? states : cities;
  // Added places carry their full row (for edit / on-off); the browse rows say which ones are added.
  const added = useMasterValues(kind, { active: 'all', countryCode: kind === 'COUNTRY' ? undefined : country || undefined });
  const addedById = React.useMemo(() => new Map((added.data?.rows ?? []).map((r) => [r.id, r])), [added.data]);
  const canManage = !!added.data?.canManage;
  const m = useMasterMutations();

  const toggle = (r: MasterValueRow) => {
    setError(null);
    m.update.mutate({ id: r.id, input: { active: !r.active } }, { onSuccess: () => setNotice(r.active ? t('{name} is turned off. Records keep it; pickers no longer offer it.', { name: r.name }) : t('{name} is turned on.', { name: r.name })), onError: (e) => setError(e.message) });
  };

  const total = page.data?.total ?? 0;
  const summary = page.data?.summary;
  const actions = (id: string | null, name: string) => {
    const row = id ? addedById.get(id) : undefined;
    if (!row || !canManage) return null;
    return (
      <span className="flex justify-end gap-0.5">
        <Button type="button" variant="ghost" size="icon" onClick={() => setEditing(row)} aria-label={t('Edit {name}', { name })}>
          <Pencil aria-hidden />
        </Button>
        <Button type="button" variant="ghost" size="icon" onClick={() => toggle(row)} aria-label={row.active ? t('Turn off {value}', { value: name }) : t('Turn on {value}', { value: name })} aria-pressed={row.active}>
          <Power aria-hidden className={row.active ? 'text-success' : ''} />
        </Button>
      </span>
    );
  };
  const origin = (custom: boolean, active: boolean) => (
    <span className="flex flex-wrap gap-1">
      <Badge tone={custom ? 'primary' : 'neutral'} className="whitespace-nowrap">
        {custom ? t('Added') : t('Built in')}
      </Badge>
      {!active && <Badge>{t('Off')}</Badge>}
    </span>
  );

  return (
    <section aria-labelledby="md-heading" className="space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h2 id="md-heading" className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
            <section.icon aria-hidden className="size-5 text-primary" /> {t(section.label)}
            {summary && (
              <Badge tone="primary" data-testid="geo-summary">
                {t('{shipped} built in · {added} added', { shipped: summary.shipped.toLocaleString(), added: summary.added.toLocaleString() })}
              </Badge>
            )}
          </h2>
          <p className="max-w-2xl text-sm text-muted-foreground">{t(section.description)}</p>
        </div>
        {added.data?.canAdd && (
          <Button type="button" onClick={() => setEditing('new')}>
            <Plus aria-hidden /> {kind === 'COUNTRY' ? t('Add a country') : kind === 'STATE' ? t('Add a state') : t('Add a city')}
          </Button>
        )}
      </header>

      <div className="flex flex-wrap items-end gap-3">
        <div className="relative min-w-56 flex-1">
          <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={kind === 'COUNTRY' ? t('Search by name, code or dialling code') : t('Search this list')} aria-label={t('Search this list')} className="ps-9" />
        </div>
        {kind !== 'COUNTRY' && (
          <div className="w-64">
            <CountrySelect aria-label={t('Country')} value={country} onChange={setCountry} />
          </div>
        )}
        {kind === 'CITY' && (
          <Select aria-label={t('State / province')} value={state} onChange={(e) => setState(e.target.value)} className="w-64" disabled={!states.data?.rows.length}>
            <option value="">{t('Every state')}</option>
            {(states.data?.rows ?? []).map((s) => (
              <option key={`${s.code}-${s.name}`} value={s.code ?? s.name}>
                {s.name}
              </option>
            ))}
          </Select>
        )}
      </div>

      {notice && (
        <p role="status" className="text-sm text-success">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-critical">
          {error}
        </p>
      )}

      {kind !== 'COUNTRY' && !country ? (
        <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">{t('Choose a country to see its places.')}</p>
      ) : page.isLoading ? (
        <Skeleton className="h-96" />
      ) : page.error ? (
        <p role="alert" className="text-sm text-critical">
          {page.error.message}
        </p>
      ) : (
        <div className="relative overflow-x-auto rounded-xl border border-border bg-surface">
          <table className="w-full text-sm">
            <caption className="sr-only">{t(section.label)}</caption>
            <thead className="bg-muted/50 text-xs uppercase tracking-wide text-muted-foreground">
              {kind === 'COUNTRY' ? (
                <tr>
                  <Th>{t('Country')}</Th>
                  <Th>{t('ISO code')}</Th>
                  <Th className="hidden sm:table-cell">{t('ISO 3')}</Th>
                  <Th>{t('Dialling code')}</Th>
                  <Th end className="hidden md:table-cell">
                    {t('States')}
                  </Th>
                  <Th end className="hidden md:table-cell">
                    {t('Cities')}
                  </Th>
                  <Th end>{t('In use')}</Th>
                  <Th className="hidden lg:table-cell">{t('Source')}</Th>
                  <Th>
                    <span className="sr-only">{t('Actions')}</span>
                  </Th>
                </tr>
              ) : kind === 'STATE' ? (
                <tr>
                  <Th>{t('State / province')}</Th>
                  <Th>{t('Code')}</Th>
                  <Th className="hidden md:table-cell">{t('Type')}</Th>
                  <Th end>{t('Cities')}</Th>
                  <Th end>{t('In use')}</Th>
                  <Th className="hidden lg:table-cell">{t('Source')}</Th>
                  <Th>
                    <span className="sr-only">{t('Actions')}</span>
                  </Th>
                </tr>
              ) : (
                <tr>
                  <Th>{t('City')}</Th>
                  <Th>{t('State / province')}</Th>
                  <Th end>{t('In use')}</Th>
                  <Th className="hidden lg:table-cell">{t('Source')}</Th>
                  <Th>
                    <span className="sr-only">{t('Actions')}</span>
                  </Th>
                </tr>
              )}
            </thead>
            <tbody className="divide-y divide-border">
              {total === 0 && (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-muted-foreground">
                    {t('Nothing matches these filters.')}
                  </td>
                </tr>
              )}
              {kind === 'COUNTRY' &&
                (countries.data?.rows ?? []).map((r: GeoCountryRow) => (
                  <tr key={r.code} className={cn('hover:bg-muted/30', !r.active && 'text-muted-foreground')}>
                    <td className="px-4 py-2">
                      <span className="flex items-center gap-2 font-medium">
                        {r.custom ? <span aria-hidden className="grid h-3.5 w-5 place-items-center rounded-[2px] bg-muted text-[8px] font-bold">{r.code.slice(0, 2)}</span> : <span aria-hidden className={`fi fi-${r.code.toLowerCase()} rounded-[2px] shadow-sm`} />}
                        {r.name}
                      </span>
                      {r.region && <span className="block text-xs text-muted-foreground">{r.region}</span>}
                    </td>
                    <td className="px-4 py-2 font-mono text-xs">{r.code}</td>
                    <td className="hidden px-4 py-2 font-mono text-xs sm:table-cell">{r.alpha3 ?? '—'}</td>
                    <td className="px-4 py-2 font-mono text-xs">{r.dialCode || '—'}</td>
                    <td className="hidden px-4 py-2 text-end tabular-nums md:table-cell">{r.states.toLocaleString()}</td>
                    <td className="hidden px-4 py-2 text-end tabular-nums md:table-cell">{r.cities.toLocaleString()}</td>
                    <td className="px-4 py-2 text-end tabular-nums">{r.usage.toLocaleString()}</td>
                    <td className="hidden px-4 py-2 lg:table-cell">{origin(r.custom, r.active)}</td>
                    <td className="px-2 py-1">{actions(r.id, r.name)}</td>
                  </tr>
                ))}
              {kind === 'STATE' &&
                (states.data?.rows ?? []).map((r: GeoStateRow) => (
                  <tr key={`${r.code}-${r.name}`} className={cn('hover:bg-muted/30', !r.active && 'text-muted-foreground')}>
                    <td className="px-4 py-2 font-medium">{r.name}</td>
                    <td className="px-4 py-2 font-mono text-xs">{r.code ?? '—'}</td>
                    <td className="hidden px-4 py-2 text-xs text-muted-foreground md:table-cell">{r.type ?? ''}</td>
                    <td className="px-4 py-2 text-end tabular-nums">{r.cities.toLocaleString()}</td>
                    <td className="px-4 py-2 text-end tabular-nums">{r.usage.toLocaleString()}</td>
                    <td className="hidden px-4 py-2 lg:table-cell">{origin(r.custom, r.active)}</td>
                    <td className="px-2 py-1">{actions(r.id, r.name)}</td>
                  </tr>
                ))}
              {kind === 'CITY' &&
                (cities.data?.rows ?? []).map((r: GeoCityRow, i) => (
                  <tr key={`${r.name}-${r.region}-${i}`} className={cn('hover:bg-muted/30', !r.active && 'text-muted-foreground')}>
                    <td className="px-4 py-2 font-medium">{r.name}</td>
                    <td className="px-4 py-2 text-muted-foreground">{r.regionName ?? r.region ?? '—'}</td>
                    <td className="px-4 py-2 text-end tabular-nums">{r.usage.toLocaleString()}</td>
                    <td className="hidden px-4 py-2 lg:table-cell">{origin(r.custom, r.active)}</td>
                    <td className="px-2 py-1">{actions(r.id, r.name)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
          {total > PAGE && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2.5 text-sm text-muted-foreground">
              <span>{t('{from}–{to} of {total}', { from: (offset + 1).toLocaleString(), to: Math.min(offset + PAGE, total).toLocaleString(), total: total.toLocaleString() })}</span>
              <span className="flex gap-1">
                <Button type="button" variant="outline" size="sm" disabled={offset === 0} onClick={() => setOffset((o) => Math.max(0, o - PAGE))}>
                  <ChevronLeft aria-hidden className="rtl:rotate-180" /> {t('Previous')}
                </Button>
                <Button type="button" variant="outline" size="sm" disabled={offset + PAGE >= total} onClick={() => setOffset((o) => o + PAGE)}>
                  {t('Next')} <ChevronRight aria-hidden className="rtl:rotate-180" />
                </Button>
              </span>
            </div>
          )}
        </div>
      )}

      {editing && (
        <ValueDialog
          kind={kind}
          value={editing === 'new' ? null : editing}
          countryCode={kind === 'COUNTRY' ? undefined : country}
          onClose={(msg) => {
            setEditing(null);
            if (msg) setNotice(msg);
          }}
        />
      )}
    </section>
  );
}

function Th({ children, end, className }: { children: React.ReactNode; end?: boolean; className?: string }) {
  return (
    <th scope="col" className={cn('px-4 py-2.5 font-medium', end ? 'text-end' : 'text-start', className)}>
      {children}
    </th>
  );
}
