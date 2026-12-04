'use client';

import { DISCOVERY_OPTION_KIND_LABELS, DISCOVERY_OPTION_KINDS, type DiscoveryOptionKind, type DiscoveryOptionRow } from '@dealflow/types';
import { Button, cn, Dialog, DialogContent, DialogDescription, DialogTitle, Input, Skeleton } from '@dealflow/ui';
import { Check, Eye, EyeOff, Pencil, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import * as React from 'react';
import { useDiscoveryOptions, useOptionMutations } from '@/lib/company-discovery';
import { useT } from '@/lib/i18n';

/** Add, rename, hide or remove the options of every filter list (ADR 0119). Each person keeps their own lists. */
export function ManageFiltersDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useT();
  const [kind, setKind] = React.useState<DiscoveryOptionKind>('industry');
  const [q, setQ] = React.useState('');
  const [adding, setAdding] = React.useState('');
  const options = useDiscoveryOptions();
  const m = useOptionMutations();
  const rows = (options.data?.options ?? []).filter((o) => o.kind === kind && (!q.trim() || o.label.toLowerCase().includes(q.trim().toLowerCase()) || o.builtIn?.toLowerCase().includes(q.trim().toLowerCase())));
  const error = m.add.error ?? m.update.error ?? m.remove.error;

  const add = () => {
    const label = adding.trim();
    if (!label) return;
    m.add.mutate({ kind, label }, { onSuccess: () => setAdding('') });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="top-[5%] max-h-[90dvh] max-w-2xl p-0">
        <div className="space-y-1 border-b border-border px-5 py-4 pe-12">
          <DialogTitle className="text-lg font-semibold">{t('Manage filters')}</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">{t('Add your own options, rename or hide ready-made ones. Renamed options are searched by their new name.')}</DialogDescription>
        </div>
        <div className="space-y-4 px-5 py-4">
          <div role="tablist" aria-label={t('Filter lists')} className="flex flex-wrap gap-1 rounded-xl bg-muted/60 p-1">
            {DISCOVERY_OPTION_KINDS.map((k) => (
              <button key={k} role="tab" type="button" aria-selected={kind === k} onClick={() => setKind(k)} className={cn('min-h-9 rounded-lg px-3 text-sm font-medium', kind === k ? 'bg-surface shadow-sm' : 'text-muted-foreground hover:text-foreground')}>
                {t.maybe(DISCOVERY_OPTION_KIND_LABELS[k])}
              </button>
            ))}
          </div>
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              add();
            }}
          >
            <Input value={adding} onChange={(e) => setAdding(e.target.value)} maxLength={80} placeholder={t('Add a new option')} aria-label={t('Add a new option')} className="min-w-0 flex-1" />
            <Button type="submit" disabled={!adding.trim() || m.add.isPending}>
              <Plus aria-hidden />
              {t('Add')}
            </Button>
          </form>
          {error && (
            <p role="alert" className="text-sm text-critical">
              {error.message}
            </p>
          )}
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search this list')} aria-label={t('Search this list')} />
          {options.isPending ? (
            <Skeleton className="h-48" />
          ) : rows.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">{t('No options yet. Add one above.')}</p>
          ) : (
            <ul className="max-h-[45dvh] divide-y divide-border overflow-y-auto rounded-xl border border-border" aria-label={t.maybe(DISCOVERY_OPTION_KIND_LABELS[kind])}>
              {rows.map((o) => (
                <OptionRow key={`${o.builtIn ?? ''}|${o.id ?? ''}|${o.label}`} row={o} />
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function OptionRow({ row: o }: { row: DiscoveryOptionRow }) {
  const t = useT();
  const m = useOptionMutations();
  const [editing, setEditing] = React.useState(false);
  const [label, setLabel] = React.useState(o.label);
  const busy = m.add.isPending || m.update.isPending || m.remove.isPending;
  const changed = !!o.builtIn && (o.label !== o.builtIn || o.hidden);

  const rename = () => {
    const next = label.trim();
    if (!next || next === o.label) return setEditing(false);
    const done = { onSuccess: () => setEditing(false) };
    if (o.id) m.update.mutate({ id: o.id, body: { label: next } }, done);
    else m.add.mutate({ kind: o.kind, label: next, builtIn: o.builtIn }, done);
  };
  const toggleHidden = () => {
    if (o.id) m.update.mutate({ id: o.id, body: { hidden: !o.hidden } });
    else m.add.mutate({ kind: o.kind, label: o.label, builtIn: o.builtIn, hidden: !o.hidden });
  };

  return (
    <li className={cn('flex flex-wrap items-center gap-2 px-3 py-2', o.hidden && 'opacity-60')}>
      {editing ? (
        <form
          className="flex min-w-0 flex-1 gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            rename();
          }}
        >
          <Input autoFocus value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} aria-label={t('New name for {name}', { name: o.label })} className="min-w-0 flex-1" />
          <Button type="submit" size="icon" variant="ghost" disabled={busy} aria-label={t('Save')}>
            <Check aria-hidden />
          </Button>
          <Button type="button" size="icon" variant="ghost" onClick={() => setEditing(false)} aria-label={t('Cancel')}>
            <X aria-hidden />
          </Button>
        </form>
      ) : (
        <>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{o.label}</span>
            <span className="block truncate text-xs text-muted-foreground">
              {o.builtIn ? (o.label !== o.builtIn ? t('Ready-made, renamed from {name}', { name: o.builtIn }) : t('Ready-made')) : t('Added by you')}
              {o.hidden ? ` · ${t('Hidden')}` : ''}
            </span>
          </span>
          <Button size="icon" variant="ghost" disabled={busy} onClick={() => setEditing(true)} aria-label={t('Rename {name}', { name: o.label })}>
            <Pencil aria-hidden />
          </Button>
          <Button size="icon" variant="ghost" disabled={busy} onClick={toggleHidden} aria-label={o.hidden ? t('Show {name}', { name: o.label }) : t('Hide {name}', { name: o.label })}>
            {o.hidden ? <Eye aria-hidden /> : <EyeOff aria-hidden />}
          </Button>
          {o.builtIn ? (
            changed &&
            o.id && (
              <Button size="icon" variant="ghost" disabled={busy} onClick={() => m.remove.mutate(o.id!)} aria-label={t('Restore {name}', { name: o.builtIn })}>
                <RotateCcw aria-hidden />
              </Button>
            )
          ) : (
            o.id && (
              <Button size="icon" variant="ghost" disabled={busy} onClick={() => m.remove.mutate(o.id!)} aria-label={t('Remove {name}', { name: o.label })}>
                <Trash2 aria-hidden />
              </Button>
            )
          )}
        </>
      )}
    </li>
  );
}
