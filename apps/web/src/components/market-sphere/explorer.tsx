'use client';

import { MS_UNCLASSIFIED, type MsFilter, type MsGroupBy } from '@dealflow/types';
import { Button, cn, Input } from '@dealflow/ui';
import { ChevronRight, Layers, Search, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import * as React from 'react';
import { Combobox, type ComboOption } from '@/components/forms/combobox';
import { type MessageKey, useT } from '@/lib/i18n';
import { filterFromParams, filterParams, useSphereGroups } from '@/lib/market-sphere';
import { ContactsTable } from './contacts-table';
import { BarList, EligibilityStrip, fmt, LevelCard, SphereActions } from './sphere-parts';

export type ExplorerStart = 'industry' | 'department' | 'title';
type Level = ExplorerStart | 'contacts';
const LEVEL_KEY = { industry: 'industries', department: 'departments', title: 'titles' } as const;
const ORDER: ExplorerStart[] = ['industry', 'department', 'title'];
const BASE: Record<ExplorerStart, string> = { industry: '/app/market-sphere/industries', department: '/app/market-sphere/departments', title: '/app/market-sphere/titles' };

/** The level to show: the first level from the explorer's start that has no choice yet, else the people. */
function levelOf(start: ExplorerStart, f: MsFilter): Level {
  for (const l of ORDER.slice(ORDER.indexOf(start))) if (!f[LEVEL_KEY[l]]?.length) return l;
  return 'contacts';
}

const nice = (t: ReturnType<typeof useT>, list?: string[]) => (list ?? []).map((v) => (v === MS_UNCLASSIFIED ? t('Unclassified') : v)).join(' + ');

/**
 * Industry → Department → Job title → contacts, card by card (Kunal's three levels). Clicking a card opens the next
 * level for it; ticking several cards and opening them combines them. The choice lives in the address, so Back,
 * the breadcrumbs and the other sections keep it.
 */
export function Explorer({ start }: { start: ExplorerStart }) {
  const t = useT();
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const filter = React.useMemo(() => filterFromParams(new URLSearchParams(params.toString())), [params]);
  const level = levelOf(start, filter);
  const [picked, setPicked] = React.useState<string[]>([]);
  const [q, setQ] = React.useState('');
  const [sort, setSort] = React.useState<'contacts' | 'name' | 'eligible'>('contacts');
  const [limit, setLimit] = React.useState(120);
  React.useEffect(() => {
    setPicked([]);
    setQ('');
    setLimit(120);
  }, [level, params]);

  const go = (f: MsFilter, base = path) => {
    const qs = filterParams(f).toString();
    router.push(qs ? `${base}?${qs}` : base);
  };
  const groups = useSphereGroups(level === 'contacts' ? 'company' : level, filter);
  const companies = useSphereGroups('company', filter, level !== 'contacts');
  const rows = React.useMemo(() => {
    const list = (groups.data?.rows ?? []).filter((r) => !q.trim() || r.name.toLowerCase().includes(q.trim().toLowerCase()));
    if (sort === 'name') return [...list].sort((a, b) => a.name.localeCompare(b.name));
    if (sort === 'eligible') return [...list].sort((a, b) => b.eligible - a.eligible);
    return list;
  }, [groups.data, q, sort]);
  const max = Math.max(1, ...rows.map((r) => r.contacts));
  const open = (names: string[]) => {
    if (level === 'contacts') return;
    go({ ...filter, [LEVEL_KEY[level]]: names });
  };

  const LEVEL_NAMES: Record<ExplorerStart, MessageKey> = { industry: 'Industries', department: 'Departments', title: 'Designations' };
  const NEXT: Record<ExplorerStart, MessageKey> = { industry: 'opens its departments', department: 'opens its job titles', title: 'opens its contacts' };
  const crumbs: { label: string; href: string | null }[] = [{ label: 'MarketSphere', href: '/app/market-sphere' }];
  {
    let f: MsFilter = { ...filter, industries: undefined, departments: undefined, titles: undefined };
    crumbs.push({ label: t(LEVEL_NAMES[start]), href: (() => { const qs = filterParams(f).toString(); return qs ? `${path}?${qs}` : path; })() });
    for (const l of ORDER.slice(ORDER.indexOf(start))) {
      const v = filter[LEVEL_KEY[l]];
      if (!v?.length) break;
      f = { ...f, [LEVEL_KEY[l]]: v };
      const qs = filterParams(f).toString();
      crumbs.push({ label: nice(t, v), href: `${path}?${qs}` });
    }
    crumbs[crumbs.length - 1]!.href = null;
  }
  const label = [nice(t, filter.industries), nice(t, filter.departments), nice(t, filter.titles)].filter(Boolean).join(' · ') || t('All contacts');
  const summary = groups.data?.summary;
  const hasFilter = !!(filter.industries?.length || filter.departments?.length || filter.titles?.length || filter.companyIds?.length);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label={t('Breadcrumb')} className="min-w-0">
          <ol className="flex flex-wrap items-center gap-1 text-sm">
            {crumbs.map((c, i) => (
              <li key={i} className="flex min-w-0 items-center gap-1">
                {i > 0 && <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground rtl:rotate-180" />}
                {c.href ? (
                  <Link href={c.href} className="truncate text-muted-foreground hover:text-foreground hover:underline">
                    {c.label}
                  </Link>
                ) : (
                  <span aria-current="page" className="truncate font-semibold">
                    {c.label}
                  </span>
                )}
              </li>
            ))}
          </ol>
        </nav>
        <JumpSearch />
      </div>

      {hasFilter && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs">
          <Layers className="size-4 text-primary" aria-hidden />
          <span className="font-medium">{t('Filter')}:</span>
          {(['industries', 'departments', 'titles'] as const).map((k) =>
            filter[k]?.length ? (
              <span key={k} className="rounded-full bg-surface px-2 py-0.5 ring-1 ring-border">
                {t(k === 'industries' ? 'Industry' : k === 'departments' ? 'Department' : 'Designation')}: {filter[k]!.length > 1 ? `${nice(t, filter[k])} (${t('any of these')})` : nice(t, filter[k])}
              </span>
            ) : null,
          )}
          {filter.companyIds?.length ? <span className="rounded-full bg-surface px-2 py-0.5 ring-1 ring-border">{t('{count} companies', { count: filter.companyIds.length })}</span> : null}
          <span className="text-muted-foreground">{t('Within a level: any of the chosen (OR). Across levels: all must match (AND).')}</span>
          <Button type="button" variant="ghost" size="sm" className="ms-auto h-7" onClick={() => go({ ...filter, industries: undefined, departments: undefined, titles: undefined, companyIds: undefined })}>
            <X aria-hidden /> {t('Clear all')}
          </Button>
        </div>
      )}

      {level === 'contacts' ? (
        <ContactsTable filter={filter} label={label} />
      ) : (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
          <section aria-labelledby="ms-level-heading" className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <h2 id="ms-level-heading" className="text-lg font-semibold">
                  {t(LEVEL_NAMES[level])} <span className="text-muted-foreground">({fmt(groups.data?.rows.length ?? 0)})</span>
                </h2>
                <p className="text-xs text-muted-foreground">{t('Open a card to go one level down, or tick several and open them together.')}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search aria-hidden className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                  <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search')} aria-label={t('Search {level}', { level: t(LEVEL_NAMES[level]) })} className="h-9 w-48 ps-8" />
                </div>
                <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label={t('Sort by')} className="h-9 rounded-md border border-input bg-surface px-2 text-sm">
                  <option value="contacts">{t('Most contacts')}</option>
                  <option value="eligible">{t('Most campaign-eligible')}</option>
                  <option value="name">{t('Name A–Z')}</option>
                </select>
              </div>
            </div>
            {picked.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-primary/40 bg-primary/5 px-3 py-2 text-sm">
                <span>{t('{count} chosen', { count: picked.length })}</span>
                <Button type="button" size="sm" onClick={() => open(picked)}>
                  {t('Open the chosen together')}
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setPicked([])}>
                  {t('Clear choice')}
                </Button>
              </div>
            )}
            {groups.isLoading ? (
              <p className="py-10 text-center text-sm text-muted-foreground">{t('Loading…')}</p>
            ) : rows.length ? (
              <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                {rows.slice(0, limit).map((r) => (
                  <LevelCard
                    key={r.name}
                    row={r}
                    max={max}
                    nextLabel={t(NEXT[level])}
                    selected={picked.includes(r.name)}
                    onOpen={() => open([r.name])}
                    onToggle={() => setPicked((p) => (p.includes(r.name) ? p.filter((x) => x !== r.name) : [...p, r.name]))}
                  />
                ))}
              </ul>
            ) : (
              <p className="rounded-lg border border-dashed border-border py-10 text-center text-sm text-muted-foreground">{t('No contacts here yet.')}</p>
            )}
            {rows.length > limit && (
              <div className="flex items-center justify-center gap-3 text-sm text-muted-foreground">
                {t('Showing {shown} of {total}. Search to find one quickly.', { shown: fmt(limit), total: fmt(rows.length) })}
                <Button type="button" variant="outline" size="sm" onClick={() => setLimit((n) => n + 120)}>
                  {t('Show more')}
                </Button>
              </div>
            )}
          </section>
          <aside className="space-y-4" aria-label={t('Summary')}>
            <div className="space-y-3 rounded-xl border border-border bg-surface p-4">
              <h2 className="text-sm font-semibold">{label}</h2>
              {summary && <EligibilityStrip e={summary} className="sm:grid-cols-2 xl:grid-cols-2" />}
              <Link href={`/app/market-sphere/directory?${filterParams(filter).toString()}`} className="block text-sm text-primary hover:underline">
                {t('Open these contacts in the directory')}
              </Link>
              <SphereActions filter={filter} label={label} compact />
            </div>
            <div className="space-y-2 rounded-xl border border-border bg-surface p-4">
              <h2 className="text-sm font-semibold">{t('Companies')}</h2>
              <BarList
                label={t('Contacts per company')}
                rows={(companies.data?.rows ?? []).map((r) => ({ name: r.name, value: r.contacts }))}
                limit={8}
                onPick={(name) => {
                  const id = companies.data?.rows.find((r) => r.name === name)?.companyId;
                  if (id) go({ ...filter, companyIds: [id] }, '/app/market-sphere/directory');
                }}
              />
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}

/** Find an industry, department or job title without opening each level. */
export function JumpSearch({ className }: { className?: string }) {
  const t = useT();
  const router = useRouter();
  const industries = useSphereGroups('industry', {});
  const departments = useSphereGroups('department', {});
  const titles = useSphereGroups('title', {});
  const options = React.useMemo<ComboOption[]>(() => {
    const make = (by: MsGroupBy, rows: { name: string; contacts: number }[] | undefined, hint: string) =>
      (rows ?? []).filter((r) => r.name !== MS_UNCLASSIFIED).map((r) => ({ value: `${by}\u0001${r.name}`, label: r.name, hint: `${hint} · ${fmt(r.contacts)}` }));
    return [...make('industry', industries.data?.rows, t('Industry')), ...make('department', departments.data?.rows, t('Department')), ...make('title', titles.data?.rows, t('Designation'))];
  }, [industries.data, departments.data, titles.data, t]);
  return (
    <div className={cn('w-full sm:w-80', className)}>
      <Combobox
        aria-label={t('Find an industry, department or job title')}
        placeholder={t('Find an industry, department or job title')}
        options={options}
        value=""
        onChange={(v) => {
          const [by, name] = v.split('\u0001') as [ExplorerStart, string];
          if (!name) return;
          router.push(`${BASE[by]}?${new URLSearchParams({ [LEVEL_KEY[by]]: name }).toString()}`);
        }}
      />
    </div>
  );
}
