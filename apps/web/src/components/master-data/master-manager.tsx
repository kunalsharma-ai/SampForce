'use client';

import { applyEmailPattern, isGuardedKind, MASTER_KIND_ONE, type MasterKind, type MasterValueRow } from '@dealflow/types';
import { Badge, Button, cn, Input, Skeleton } from '@dealflow/ui';
import { ArrowUpRight, Download, FileUp, History, Pencil, Plus, Power, Search, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import * as React from 'react';
import { CountrySelect } from '@/components/forms/inputs';
import { Select } from '@/components/crm/select';
import { CountryFlag } from '@/components/crm/status-chip';
import { downloadMasterList, useMasterMutations, useMasterPendingCount, useMasterValues } from '@/lib/master-data';
import { relativeTime } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { ApprovalsSection } from './approvals-section';
import { DuplicatesSection } from './duplicates-section';
import { GeoSection } from './geo-section';
import { HierarchySection } from './hierarchy-section';
import { HistoryDialog } from './history-dialog';
import { ImportDialog } from './import-dialog';
import { MASTER_PANEL_LINKS, type ManageSection, sectionBySlug } from './manage-sections';
import { TimeZonesSection } from './time-zones-section';
import { ValueDialog } from './value-dialog';

const PAGE = 100;
const SOURCE_LABEL = { seed: 'Ready-made', user: 'Added', import: 'Imported', record: 'From records' } as const;

/** Master Data > Manage lists (ADR 0128): every dropdown's values, with usage, on/off, import, export and history. */
export function MasterManager() {
  const t = useT();
  const params = useSearchParams();
  const router = useRouter();
  const section = sectionBySlug(params.get('section'));
  const go = (slug: string) => router.replace(`/app/master-data/manage?section=${slug}`, { scroll: false });
  const groups = [...new Set(MASTER_PANEL_LINKS.map((s) => s.group))];
  const waiting = useMasterPendingCount().data?.pending ?? 0;

  return (
    <div className="grid gap-6 lg:grid-cols-[16rem_1fr]">
      <div className="lg:hidden">
        <Select
          aria-label={t('List')}
          value={section.slug}
          onChange={(e) => {
            const next = MASTER_PANEL_LINKS.find((s) => s.slug === e.target.value);
            if (next && 'href' in next && next.slug !== 'time-zones') router.push(next.href);
            else go(e.target.value);
          }}
        >
          {groups.map((g) => (
            <optgroup key={g} label={t(g)}>
              {MASTER_PANEL_LINKS.filter((s) => s.group === g).map((s) => (
                <option key={s.slug} value={s.slug}>
                  {t(s.label)}
                </option>
              ))}
            </optgroup>
          ))}
        </Select>
      </div>
      <nav aria-label={t('Master data lists')} className="hidden lg:sticky lg:top-4 lg:block lg:self-start">
        {groups.map((g) => (
          <div key={g} className="mb-4">
            <p className="mb-1 px-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t(g)}</p>
            <ul className="space-y-0.5">
              {MASTER_PANEL_LINKS.filter((s) => s.group === g).map((s) => {
                const Icon = s.icon;
                const current = s.slug === section.slug;
                const external = 'href' in s && s.slug !== 'time-zones';
                const cls = cn('flex w-full items-center gap-2 rounded-md px-3 py-2 text-start text-sm transition-colors', current ? 'bg-primary text-primary-foreground' : 'hover:bg-muted');
                return (
                  <li key={s.slug}>
                    {external ? (
                      <Link href={(s as { href: string }).href} className={cls}>
                        <Icon aria-hidden className="size-4 shrink-0" />
                        <span className="flex-1">{t(s.label)}</span>
                        <ArrowUpRight aria-hidden className="size-3.5 opacity-60" />
                      </Link>
                    ) : (
                      <button type="button" onClick={() => go(s.slug)} aria-current={current ? 'page' : undefined} className={cls}>
                        <Icon aria-hidden className="size-4 shrink-0" />
                        <span className="flex-1">{t(s.label)}</span>
                        {s.slug === 'approvals' && waiting > 0 && (
                          <span className={cn('rounded-full px-1.5 text-xs font-semibold tabular-nums', current ? 'bg-primary-foreground/20' : 'bg-warning/15 text-warning')} aria-label={t('{count} waiting', { count: waiting })}>
                            {waiting}
                          </span>
                        )}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
      <div className="min-w-0">
        <SectionBody section={section} />
      </div>
    </div>
  );
}

function SectionBody({ section }: { section: ManageSection }) {
  if ('view' in section) return section.view === 'approvals' ? <ApprovalsSection /> : section.view === 'duplicates' ? <DuplicatesSection /> : <HierarchySection />;
  if ('href' in section) return <TimeZonesSection />;
  if (section.kind === 'COUNTRY' || section.kind === 'STATE' || section.kind === 'CITY') return <GeoSection key={section.slug} section={section} kind={section.kind} />;
  return <ListSection key={section.slug} section={section} />;
}

function ListSection({ section }: { section: Extract<ManageSection, { kind: MasterKind }> }) {
  const t = useT();
  const kind = section.kind;
  const [q, setQ] = React.useState('');
  const [status, setStatus] = React.useState<'all' | 'true' | 'false'>('all');
  const [country, setCountry] = React.useState(kind === 'STATE' || kind === 'CITY' ? 'IN' : '');
  const [parent, setParent] = React.useState('');
  const geo = kind === 'STATE' || kind === 'CITY';
  const list = useMasterValues(kind, { active: 'all', withUsage: true, withUnlisted: !geo && kind !== 'COUNTRY' && !isGuardedKind(kind), countryCode: geo ? country || undefined : undefined });
  const parentKind: MasterKind | null = kind === 'DESIGNATION' ? 'DEPARTMENT' : kind === 'DEPARTMENT' ? 'INDUSTRY' : null;
  const parents = useMasterValues(parentKind ?? 'DEPARTMENT', { active: 'all', enabled: !!parentKind });
  const parentName = React.useMemo(() => new Map((parents.data?.rows ?? []).map((r) => [r.id, r.name])), [parents.data]);
  const m = useMasterMutations();
  const [editing, setEditing] = React.useState<MasterValueRow | 'new' | null>(null);
  const [prefill, setPrefill] = React.useState('');
  const [importing, setImporting] = React.useState(false);
  const [history, setHistory] = React.useState<{ id: string | null } | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const rows = (list.data?.rows ?? []).filter((r) => {
    if (status !== 'all' && String(r.active) !== status) return false;
    if (parent && !r.parentIds.includes(parent)) return false;
    const s = q.trim().toLowerCase();
    return !s || r.name.toLowerCase().includes(s) || (r.pattern ?? '').includes(s) || (r.code ?? '').toLowerCase().includes(s) || (r.aliases ?? []).some((a) => a.toLowerCase().includes(s));
  });
  // Long lists (8,000+ designations) show in pages of 100; search narrows them.
  const [limit, setLimit] = React.useState(PAGE);
  React.useEffect(() => setLimit(PAGE), [q, status, parent]);
  const canManage = !!list.data?.canManage;
  const canAdd = !!list.data?.canAdd;
  const active = (list.data?.rows ?? []).filter((r) => r.active).length;

  const toggle = (r: MasterValueRow) => {
    setError(null);
    m.update.mutate({ id: r.id, input: { active: !r.active } }, { onSuccess: () => setNotice(r.active ? t('{name} is turned off. Records keep it; pickers no longer offer it.', { name: r.name }) : t('{name} is turned on.', { name: r.name })), onError: (e) => setError(e.message) });
  };
  const remove = (r: MasterValueRow) => {
    setError(null);
    if (!window.confirm(t('Delete {name}? This cannot be undone.', { name: r.name }))) return;
    m.remove.mutate(r.id, { onSuccess: () => setNotice(t('{name} deleted.', { name: r.name })), onError: (e) => setError(e.message) });
  };

  const detail = (r: MasterValueRow): React.ReactNode => {
    if (kind === 'EMAIL_PATTERN' && r.pattern)
      return (
        <span className="font-mono text-xs">
          {r.pattern} <span className="text-muted-foreground">→ {applyEmailPattern(r.pattern, 'Priya', 'Sharma', 'Kumari')}@company.com</span>
        </span>
      );
    if (kind === 'COMPANY_SIZE') return r.minValue != null ? (r.maxValue != null ? `${r.minValue.toLocaleString()}–${r.maxValue.toLocaleString()}` : `${r.minValue.toLocaleString()}+`) : null;
    if (kind === 'COUNTRY') return <span className="font-mono text-xs">{r.code}</span>;
    if (kind === 'STATE') return r.code ? <span className="font-mono text-xs">{r.code}</span> : null;
    if (kind === 'CITY') return r.regionCode;
    if (parentKind)
      return (
        <span className="flex flex-wrap gap-1">
          {r.parentIds.slice(0, 3).map((id) => (
            <Badge key={id}>{parentName.get(id) ?? '…'}</Badge>
          ))}
          {r.parentIds.length > 3 && <Badge tone="neutral">{t('+{count} more', { count: r.parentIds.length - 3 })}</Badge>}
        </span>
      );
    return null;
  };
  const detailHeading = kind === 'EMAIL_PATTERN' ? t('Pattern and example') : kind === 'COMPANY_SIZE' ? t('Employees') : kind === 'DESIGNATION' ? t('Departments') : kind === 'DEPARTMENT' ? t('Industries') : kind === 'CITY' ? t('State / province') : kind === 'COUNTRY' || kind === 'STATE' ? t('Code') : null;

  return (
    <section aria-labelledby="md-heading" className="space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h2 id="md-heading" className="flex items-center gap-2 text-xl font-semibold tracking-tight">
            <section.icon aria-hidden className="size-5 text-primary" /> {t(section.label)}
            {list.data && <Badge tone="primary">{t('{active} of {total} on', { active, total: list.data.rows.length })}</Badge>}
          </h2>
          <p className="max-w-2xl text-sm text-muted-foreground">{t(section.description)}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canAdd && (
            <Button
              type="button"
              onClick={() => {
                setPrefill('');
                setEditing('new');
              }}
            >
              <Plus aria-hidden /> {t('Add {item}', { item: t.maybe(MASTER_KIND_ONE[kind]) })}
            </Button>
          )}
          {canManage && (
            <Button type="button" variant="outline" onClick={() => setImporting(true)}>
              <FileUp aria-hidden /> {t('Import')}
            </Button>
          )}
          <Button type="button" variant="outline" onClick={() => void downloadMasterList(kind, 'xlsx')}>
            <Download aria-hidden /> {t('Excel')}
          </Button>
          <Button type="button" variant="outline" onClick={() => void downloadMasterList(kind, 'csv')}>
            <Download aria-hidden /> {t('CSV')}
          </Button>
          {canManage && (
            <Button type="button" variant="ghost" onClick={() => setHistory({ id: null })}>
              <History aria-hidden /> {t('History')}
            </Button>
          )}
        </div>
      </header>

      <div className="flex flex-wrap items-end gap-3">
        <div className="relative min-w-56 flex-1">
          <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search this list')} aria-label={t('Search this list')} className="ps-9" />
        </div>
        <Select aria-label={t('Show')} value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className="w-40">
          <option value="all">{t('All')}</option>
          <option value="true">{t('Turned on')}</option>
          <option value="false">{t('Turned off')}</option>
        </Select>
        {geo && (
          <div className="w-64">
            <CountrySelect aria-label={t('Country')} value={country} onChange={setCountry} />
          </div>
        )}
        {parentKind && (
          <Select aria-label={kind === 'DESIGNATION' ? t('Department') : kind === 'DEPARTMENT' ? t('Industry') : t('Designation')} value={parent} onChange={(e) => setParent(e.target.value)} className="w-64">
            <option value="">{kind === 'DESIGNATION' ? t('Every department') : kind === 'DEPARTMENT' ? t('Every industry') : t('Every designation')}</option>
            {(parents.data?.rows ?? []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        )}
      </div>

      {isGuardedKind(kind) && <ApprovalsHint />}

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

      {list.isLoading ? (
        <Skeleton className="h-96" />
      ) : list.error ? (
        <p role="alert" className="text-sm text-critical">
          {list.error.message}
        </p>
      ) : (
        <div className="relative overflow-x-auto rounded-xl border border-border bg-surface">
          <table className="w-full text-sm">
            <caption className="sr-only">{t(section.label)}</caption>
            <thead className="bg-muted/50 text-start text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-2.5 text-start font-medium">
                  {t('Name')}
                </th>
                {detailHeading && (
                  <th scope="col" className="px-4 py-2.5 text-start font-medium">
                    {detailHeading}
                  </th>
                )}
                <th scope="col" className="px-4 py-2.5 text-end font-medium">
                  {kind === 'DEPARTMENT' || kind === 'DESIGNATION' ? t('Contacts') : t('Companies')}
                </th>
                <th scope="col" className="hidden px-4 py-2.5 text-start font-medium md:table-cell">
                  {t('Source')}
                </th>
                <th scope="col" className="hidden px-4 py-2.5 text-start font-medium xl:table-cell">
                  {t('Last change')}
                </th>
                <th scope="col" className="px-4 py-2.5 text-end font-medium">
                  <span className="sr-only">{t('Actions')}</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-muted-foreground">
                    {q || status !== 'all' || parent ? t('Nothing matches these filters.') : geo ? t('No places added for this country yet. The built-in ones are always offered.') : t('This list is empty.')}
                  </td>
                </tr>
              )}
              {rows.slice(0, limit).map((r) => (
                <tr key={r.id} className={cn('transition-colors hover:bg-muted/30', !r.active && 'text-muted-foreground')}>
                  <td className="px-4 py-2.5">
                    <span className="flex items-center gap-2">
                      {kind === 'COUNTRY' ? <span aria-hidden className="grid h-4 w-6 place-items-center rounded-[2px] bg-muted text-[9px] font-bold">{r.code?.slice(0, 2)}</span> : null}
                      {r.color && <span aria-hidden className="size-2.5 rounded-full" style={{ background: r.color }} />}
                      <span className={cn('font-medium', !r.active && 'line-through decoration-muted-foreground/50')}>{r.name}</span>
                      {!r.active && <Badge>{t('Off')}</Badge>}
                      {geo && r.countryCode && <CountryFlag code={r.countryCode} decorative />}
                    </span>
                    {!!r.aliases?.length && <span className="mt-0.5 block text-xs text-muted-foreground">{t('Also: {list}', { list: r.aliases.slice(0, 8).join(', ') })}</span>}
                    {r.description && <span className="mt-0.5 block text-xs text-muted-foreground">{r.description}</span>}
                  </td>
                  {detailHeading && <td className="px-4 py-2.5">{detail(r)}</td>}
                  <td className="px-4 py-2.5 text-end tabular-nums">{r.usage.toLocaleString()}</td>
                  <td className="hidden px-4 py-2.5 md:table-cell">
                    <Badge className="whitespace-nowrap" tone={r.source === 'seed' ? 'neutral' : r.source === 'import' ? 'accent' : 'primary'}>{t(SOURCE_LABEL[r.source])}</Badge>
                  </td>
                  <td className="hidden px-4 py-2.5 text-xs text-muted-foreground xl:table-cell">
                    {r.updatedBy ?? r.createdBy ? `${r.updatedBy ?? r.createdBy} · ` : ''}
                    {relativeTime(r.updatedAt)}
                  </td>
                  <td className="px-2 py-1.5">
                    {canManage && (
                      <span className="grid grid-cols-2 justify-items-end gap-0.5 sm:flex sm:justify-end">
                        <Button type="button" variant="ghost" size="icon" onClick={() => setEditing(r)} aria-label={t('Edit {name}', { name: r.name })}>
                          <Pencil aria-hidden />
                        </Button>
                        <Button type="button" variant="ghost" size="icon" onClick={() => toggle(r)} aria-label={r.active ? t('Turn off {value}', { value: r.name }) : t('Turn on {value}', { value: r.name })} aria-pressed={r.active}>
                          <Power aria-hidden className={r.active ? 'text-success' : ''} />
                        </Button>
                        <Button type="button" variant="ghost" size="icon" onClick={() => setHistory({ id: r.id })} aria-label={t('History of {value}', { value: r.name })}>
                          <History aria-hidden />
                        </Button>
                        <Button type="button" variant="ghost" size="icon" onClick={() => remove(r)} disabled={r.usage > 0} title={r.usage > 0 ? t('In use: turn it off instead.') : undefined} aria-label={t('Delete {name}', { name: r.name })}>
                          <Trash2 aria-hidden />
                        </Button>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length > limit && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3 text-sm text-muted-foreground">
              <span>{t('Showing {shown} of {total}. Search to find one quickly.', { shown: limit.toLocaleString(), total: rows.length.toLocaleString() })}</span>
              <Button type="button" variant="outline" size="sm" onClick={() => setLimit((n) => n + PAGE)}>
                {t('Show 100 more')}
              </Button>
            </div>
          )}
        </div>
      )}

      {!!list.data?.unlisted?.length && (
        <section aria-labelledby="md-unlisted" className="space-y-2 rounded-xl border border-dashed border-warning/50 bg-warning/5 p-4">
          <h3 id="md-unlisted" className="text-sm font-semibold">
            {t('On records but not in the list')}
          </h3>
          <p className="text-xs text-muted-foreground">{t('Values typed on companies or contacts before this list existed, or imported. Add them so everyone can pick them, or correct the records.')}</p>
          <ul className="flex flex-wrap gap-2">
            {list.data.unlisted.slice(0, 60).map((u) => (
              <li key={u.name}>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface py-1 ps-3 pe-1 text-sm">
                  {u.name} <span className="text-xs text-muted-foreground">({u.usage.toLocaleString()})</span>
                  {canAdd && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-6 px-2"
                      onClick={() => {
                        setPrefill(u.name);
                        setEditing('new');
                      }}
                      aria-label={t('Add {value} to the list', { value: u.name })}
                    >
                      <Plus aria-hidden className="size-3.5" />
                    </Button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {editing && (
        <ValueDialog
          kind={kind}
          value={editing === 'new' ? null : editing}
          prefill={prefill}
          countryCode={geo ? country : undefined}
          onClose={(msg) => {
            setEditing(null);
            if (msg) setNotice(msg);
          }}
        />
      )}
      {importing && <ImportDialog kind={kind} onClose={() => setImporting(false)} />}
      {history && <HistoryDialog kind={kind} id={history.id} onClose={() => setHistory(null)} />}
    </section>
  );
}

/** Industries, departments and designations on records that the list lacks wait in Approvals (ADR 0151). */
function ApprovalsHint() {
  const t = useT();
  const router = useRouter();
  const waiting = useMasterPendingCount().data?.pending ?? 0;
  if (!waiting) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-warning/50 bg-warning/5 px-4 py-2.5 text-sm">
      <span>{t('{count} new values from imports, records or requests are waiting for approval.', { count: waiting })}</span>
      <Button type="button" size="sm" variant="outline" onClick={() => router.replace('/app/master-data/manage?section=approvals', { scroll: false })}>
        {t('Review them')}
      </Button>
    </div>
  );
}
