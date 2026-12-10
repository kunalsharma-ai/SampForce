'use client';

import { GUARDED_KINDS, type GuardedKind, MASTER_KIND_ONE, MATCH_HOW_LABELS, type MasterDecision, type MasterPendingRow, type MasterSuggestion } from '@dealflow/types';
import { Badge, Button, cn, Input, Skeleton } from '@dealflow/ui';
import { Check, Clock, FileSpreadsheet, GitMerge, RefreshCw, Search, ShieldCheck, Users, X } from 'lucide-react';
import * as React from 'react';
import { Select } from '@/components/crm/select';
import { Combobox, MultiCombobox } from '@/components/forms/combobox';
import { relativeTime } from '@/lib/format';
import { type PendingFilter, useApprovalMutations, useMasterPending, useMasterValues } from '@/lib/master-data';
import { useT } from '@/lib/i18n';

const TABS: { value: PendingFilter; label: 'Waiting' | 'Review later' | 'Approved' | 'Mapped' | 'Rejected' }[] = [
  { value: 'open', label: 'Waiting' },
  { value: 'LATER', label: 'Review later' },
  { value: 'APPROVED', label: 'Approved' },
  { value: 'MAPPED', label: 'Mapped' },
  { value: 'REJECTED', label: 'Rejected' },
];

const PARENT_KIND: Record<GuardedKind, GuardedKind | null> = { INDUSTRY: null, DEPARTMENT: 'INDUSTRY', DESIGNATION: 'DEPARTMENT' };

/**
 * Master Data > Approvals (ADR 0151): industries, departments and designations found in imports, on records or asked
 * for by people who may not add them. Nothing joins a list until an administrator approves it, maps it to a value the
 * list has, rejects it or keeps it for later. Every decision is recorded with who made it.
 */
export function ApprovalsSection() {
  const t = useT();
  const [tab, setTab] = React.useState<PendingFilter>('open');
  const [kind, setKind] = React.useState<GuardedKind | ''>('');
  const [q, setQ] = React.useState('');
  const list = useMasterPending(tab, kind || undefined);
  const m = useApprovalMutations();
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [notice, setNotice] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => setSelected(new Set()), [tab, kind]);

  const canManage = !!list.data?.canManage;
  const counts = list.data?.counts;
  const s = q.trim().toLowerCase();
  const rows = (list.data?.rows ?? []).filter((r) => !s || r.name.toLowerCase().includes(s));
  const open = tab === 'open' || tab === 'LATER';

  const decide = (decisions: MasterDecision[], done: string) => {
    setError(null);
    m.decide.mutate(decisions, {
      onSuccess: (r) => {
        setSelected(new Set());
        if (r.errors.length) setError(r.errors.map((e) => e.message).join(' '));
        setNotice(`${done} ${r.recordsUpdated ? t('{count} records updated.', { count: r.recordsUpdated }) : ''}`.trim());
      },
      onError: (e) => setError(e.message),
    });
  };
  const chosen = rows.filter((r) => selected.has(r.id));
  const bestOf = (r: MasterPendingRow) => r.suggestions[0] ?? r.parts[0] ?? null;

  return (
    <section aria-labelledby="md-heading" className="space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h2 id="md-heading" className="flex items-center gap-2 text-xl font-semibold tracking-tight">
            <ShieldCheck aria-hidden className="size-5 text-primary" /> {t('Approvals')}
            {counts && counts.PENDING > 0 && <Badge tone="warning">{t('{count} waiting', { count: counts.PENDING })}</Badge>}
          </h2>
          <p className="max-w-2xl text-sm text-muted-foreground">{t('New industries, departments and designations from imports, records and requests. Nothing joins a list until an administrator approves it.')}</p>
        </div>
        {canManage && (
          <Button type="button" variant="outline" onClick={() => m.scan.mutate(undefined, { onSuccess: () => setNotice(t('Records checked again.')), onError: (e) => setError(e.message) })} disabled={m.scan.isPending}>
            <RefreshCw aria-hidden className={cn(m.scan.isPending && 'animate-spin')} /> {t('Check records again')}
          </Button>
        )}
      </header>

      <div role="tablist" aria-label={t('Approvals')} className="flex flex-wrap gap-1 rounded-lg bg-muted/60 p-1">
        {TABS.map((x) => {
          const n = counts ? (x.value === 'open' ? counts.PENDING : counts[x.value as Exclude<PendingFilter, 'open' | 'all'>]) : 0;
          return (
            <button
              key={x.value}
              type="button"
              role="tab"
              aria-selected={tab === x.value}
              onClick={() => setTab(x.value)}
              className={cn('flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm transition-colors', tab === x.value ? 'bg-surface font-medium shadow-sm' : 'text-muted-foreground hover:text-foreground')}
            >
              {t(x.label)}
              <span className="rounded-full bg-muted px-1.5 text-xs tabular-nums">{n}</span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <div className="relative min-w-56 flex-1">
          <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search this list')} aria-label={t('Search this list')} className="ps-9" />
        </div>
        <Select aria-label={t('List')} value={kind} onChange={(e) => setKind(e.target.value as GuardedKind | '')} className="w-52">
          <option value="">{t('Every list')}</option>
          {GUARDED_KINDS.map((k) => (
            <option key={k} value={k}>
              {t.maybe(MASTER_KIND_ONE[k])} {counts && tab === 'open' ? `(${counts.byKind[k]})` : ''}
            </option>
          ))}
        </Select>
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

      {canManage && open && chosen.length > 0 && (
        <div className="sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-xl border border-primary/40 bg-surface p-2 shadow-sm" role="region" aria-label={t('Selected values')}>
          <span className="px-2 text-sm font-medium">{t('{count} selected', { count: chosen.length })}</span>
          <Button type="button" size="sm" onClick={() => decide(chosen.map((r) => ({ id: r.id, action: 'approve' })), t('Approved and added.'))}>
            <Check aria-hidden /> {t('Approve & add')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!chosen.every((r) => bestOf(r))}
            title={chosen.every((r) => bestOf(r)) ? undefined : t('Some have no suggestion: map them one by one.')}
            onClick={() => decide(chosen.map((r) => ({ id: r.id, action: 'map', targetId: bestOf(r)!.id })), t('Mapped to existing values.'))}
          >
            <GitMerge aria-hidden /> {t('Map each to its best match')}
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => decide(chosen.map((r) => ({ id: r.id, action: 'later' })), t('Kept for later.'))}>
            <Clock aria-hidden /> {t('Review later')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              if (window.confirm(t('Reject {count} values? They will not be added to Master Data.', { count: chosen.length }))) decide(chosen.map((r) => ({ id: r.id, action: 'reject' })), t('Rejected.'));
            }}
          >
            <X aria-hidden /> {t('Reject')}
          </Button>
        </div>
      )}

      {list.isLoading ? (
        <Skeleton className="h-72" />
      ) : list.error ? (
        <p role="alert" className="text-sm text-critical">
          {list.error.message}
        </p>
      ) : rows.length === 0 ? (
        <div className="grid place-items-center gap-2 rounded-xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
          <ShieldCheck aria-hidden className="size-8 text-success" />
          {tab === 'open' ? t('Nothing is waiting for approval. Every value on your records is in Master Data.') : t('Nothing here yet.')}
        </div>
      ) : (
        <>
          {canManage && open && (
            <label className="flex items-center gap-2 px-1 text-sm text-muted-foreground">
              <input type="checkbox" checked={rows.length > 0 && rows.every((r) => selected.has(r.id))} onChange={(e) => setSelected(e.target.checked ? new Set(rows.map((r) => r.id)) : new Set())} />
              {t('Select all {count}', { count: rows.length })}
            </label>
          )}
          <ul className="space-y-2">
            {rows.map((r) => (
              <PendingCard
                key={r.id}
                row={r}
                canManage={canManage && open}
                selected={selected.has(r.id)}
                onSelect={(on) =>
                  setSelected((prev) => {
                    const next = new Set(prev);
                    if (on) next.add(r.id);
                    else next.delete(r.id);
                    return next;
                  })
                }
                onDecide={decide}
                busy={m.decide.isPending}
              />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

type Mode = null | 'approve' | 'map' | 'reject';

function PendingCard({ row: r, canManage, selected, onSelect, onDecide, busy }: { row: MasterPendingRow; canManage: boolean; selected: boolean; onSelect: (on: boolean) => void; onDecide: (d: MasterDecision[], done: string) => void; busy: boolean }) {
  const t = useT();
  const [mode, setMode] = React.useState<Mode>(null);
  const [name, setName] = React.useState(r.name);
  const [target, setTarget] = React.useState(r.suggestions[0]?.id ?? r.parts[0]?.id ?? '');
  const [clear, setClear] = React.useState(false);
  const [search, setSearch] = React.useState('');
  const parentKind = PARENT_KIND[r.kind];
  const parents = useMasterValues(parentKind ?? 'INDUSTRY', { enabled: mode === 'approve' && !!parentKind });
  const parentOptions = (parents.data?.rows ?? []).map((p) => ({ value: p.id, label: p.name }));
  const fromContext = React.useMemo(() => (parents.data?.rows ?? []).filter((p) => r.context.some((c) => c.toLowerCase() === p.name.toLowerCase())).map((p) => p.id), [parents.data, r.context]);
  const [parentIds, setParentIds] = React.useState<string[] | null>(null);
  const found = useMasterValues(r.kind, { q: search.trim(), enabled: mode === 'map' && search.trim().length >= 2 });
  const suggestions: MasterSuggestion[] = [...r.suggestions, ...r.parts.filter((p) => !r.suggestions.some((s) => s.id === p.id))];
  const mapOptions = [
    ...suggestions.map((s) => ({ value: s.id, label: s.name, hint: `${t.maybe(MATCH_HOW_LABELS[s.how])} · ${Math.round(s.score * 100)}%` })),
    ...(found.data?.rows ?? []).filter((v) => !suggestions.some((s) => s.id === v.id)).map((v) => ({ value: v.id, label: v.name })),
  ];
  const decided = r.status !== 'PENDING' && r.status !== 'LATER';
  const one = t.maybe(MASTER_KIND_ONE[r.kind]);

  return (
    <li className={cn('rounded-xl border bg-surface p-3 transition-colors', selected ? 'border-primary/60 bg-primary/5' : 'border-border')} data-testid="pending-row">
      <div className="flex flex-wrap items-start gap-3">
        {canManage && <input type="checkbox" className="mt-1" checked={selected} onChange={(e) => onSelect(e.target.checked)} aria-label={t('Select {name}', { name: r.name })} />}
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="break-words font-semibold">{r.name}</span>
            <Badge tone="accent">{one}</Badge>
            {r.long && <Badge tone="warning">{t('Very long')}</Badge>}
            {r.parts.length > 1 && <Badge tone="warning">{t('Several in one')}</Badge>}
            {r.status === 'LATER' && <Badge>{t('Review later')}</Badge>}
            {decided && <Badge tone={r.status === 'REJECTED' ? 'critical' : 'success'}>{t(r.status === 'APPROVED' ? 'Approved' : r.status === 'MAPPED' ? 'Mapped' : 'Rejected')}</Badge>}
          </div>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            {r.source === 'import' ? (
              <span className="inline-flex items-center gap-1">
                <FileSpreadsheet aria-hidden className="size-3.5" /> {r.fileName ? t('Import: {file}', { file: r.fileName }) : t('Import')}
              </span>
            ) : r.source === 'records' ? (
              <span className="inline-flex items-center gap-1">
                <Users aria-hidden className="size-3.5" /> {t('Found on records')}
              </span>
            ) : (
              <span>{t('Asked for by {name}', { name: r.requestedBy ?? '—' })}</span>
            )}
            {r.heldRecords > 0 && <span>{t('{count} imported records wait for it', { count: r.heldRecords })}</span>}
            {r.onRecords > 0 && <span>{t('On {count} records now', { count: r.onRecords })}</span>}
            {r.context.length > 0 && <span>{t('Came with: {list}', { list: r.context.slice(0, 4).join(', ') })}</span>}
            <span>{relativeTime(r.createdAt)}</span>
          </p>
          {decided && (
            <p className="text-xs text-muted-foreground">
              {r.result ? t('{status} as {name}', { status: t(r.status === 'APPROVED' ? 'Approved' : 'Mapped'), name: r.result.name }) : null} {r.decidedBy ? t('by {name}', { name: r.decidedBy }) : ''} {r.decidedAt ? relativeTime(r.decidedAt) : ''}
            </p>
          )}
          {!decided && suggestions.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-muted-foreground">{r.parts.length > 1 ? t('Listed parts:') : t('Looks like:')}</span>
              {suggestions.slice(0, 5).map((sg) => (
                <button
                  key={sg.id}
                  type="button"
                  disabled={!canManage}
                  onClick={() => {
                    setTarget(sg.id);
                    setMode('map');
                  }}
                  className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/40 px-2 py-0.5 hover:border-primary disabled:cursor-default"
                  title={t.maybe(MATCH_HOW_LABELS[sg.how])}
                >
                  <span className="font-medium text-foreground">{sg.name}</span>
                  <span className="text-muted-foreground">
                    {t.maybe(MATCH_HOW_LABELS[sg.how])} · {Math.round(sg.score * 100)}%
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
        {canManage && !decided && (
          <div className="flex flex-wrap gap-1">
            <Button type="button" size="sm" variant={mode === 'approve' ? 'default' : 'outline'} onClick={() => setMode(mode === 'approve' ? null : 'approve')}>
              <Check aria-hidden /> {t('Approve & add')}
            </Button>
            <Button type="button" size="sm" variant={mode === 'map' ? 'default' : 'outline'} onClick={() => setMode(mode === 'map' ? null : 'map')}>
              <GitMerge aria-hidden /> {t('Map to existing')}
            </Button>
            {r.status !== 'LATER' && (
              <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => onDecide([{ id: r.id, action: 'later' }], t('Kept for later.'))}>
                <Clock aria-hidden /> {t('Review later')}
              </Button>
            )}
            <Button type="button" size="sm" variant="ghost" className="text-critical" onClick={() => setMode(mode === 'reject' ? null : 'reject')}>
              <X aria-hidden /> {t('Reject')}
            </Button>
          </div>
        )}
      </div>

      {mode === 'approve' && (
        <div className="mt-3 grid gap-3 rounded-lg border border-border bg-muted/30 p-3 sm:grid-cols-2">
          <label className="space-y-1 text-sm">
            <span className="font-medium">{t('Add it as')}</span>
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={160} aria-label={t('Add it as')} />
            {r.long && <span className="block text-xs text-warning">{t('Long names are hard to pick. Shorten it, or map it to an existing value.')}</span>}
          </label>
          {parentKind && (
            <div className="space-y-1 text-sm">
              <span className="font-medium">{parentKind === 'DEPARTMENT' ? t('Departments it belongs to') : t('Industries it belongs to')}</span>
              <MultiCombobox
                aria-label={parentKind === 'DEPARTMENT' ? t('Departments it belongs to') : t('Industries it belongs to')}
                options={parentOptions}
                value={parentIds ?? fromContext}
                onChange={setParentIds}
                itemLabel={parentKind === 'DEPARTMENT' ? t('department') : t('industry')}
                placeholder={parentKind === 'DEPARTMENT' ? t('Search departments') : t('Search industries')}
              />
            </div>
          )}
          <div className="flex justify-end gap-2 sm:col-span-2">
            <Button type="button" size="sm" variant="ghost" onClick={() => setMode(null)}>
              {t('Cancel')}
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={busy || !name.trim() || name.trim().length > 160}
              onClick={() => onDecide([{ id: r.id, action: 'approve', name: name.trim(), ...(parentKind ? { parentIds: parentIds ?? fromContext } : {}) }], t('{name} approved and added. Everyone can pick it now.', { name: name.trim() }))}
            >
              {t('Approve & add')}
            </Button>
          </div>
        </div>
      )}

      {mode === 'map' && (
        <div className="mt-3 flex flex-wrap items-end gap-3 rounded-lg border border-border bg-muted/30 p-3">
          <label className="min-w-64 flex-1 space-y-1 text-sm">
            <span className="font-medium">{t('It means')}</span>
            <Combobox aria-label={t('It means')} options={mapOptions} value={target} onChange={setTarget} onTextChange={setSearch} placeholder={t('Search the {list} list', { list: one.toLowerCase() })} />
          </label>
          <Button type="button" size="sm" variant="ghost" onClick={() => setMode(null)}>
            {t('Cancel')}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={busy || !target}
            onClick={() => onDecide([{ id: r.id, action: 'map', targetId: target }], t('{name} mapped to {target}. It is kept as another name of it.', { name: r.name, target: mapOptions.find((o) => o.value === target)?.label ?? '' }))}
          >
            {t('Map')}
          </Button>
        </div>
      )}

      {mode === 'reject' && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-critical/40 bg-critical/5 p-3 text-sm">
          <span>{t('Reject “{name}”? It will not be added to Master Data.', { name: r.name })}</span>
          {r.onRecords > 0 && (
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={clear} onChange={(e) => setClear(e.target.checked)} />
              {t('Also remove it from the {count} records that carry it', { count: r.onRecords })}
            </label>
          )}
          <span className="flex gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={() => setMode(null)}>
              {t('Cancel')}
            </Button>
            <Button type="button" size="sm" variant="destructive" disabled={busy} onClick={() => onDecide([{ id: r.id, action: 'reject', clearRecords: clear }], t('{name} rejected.', { name: r.name }))}>
              {t('Reject')}
            </Button>
          </span>
        </div>
      )}
    </li>
  );
}
