'use client';

import { GUARDED_KINDS, type GuardedKind, MASTER_KIND_ONE, MATCH_HOW_LABELS, type MasterDuplicatePair } from '@dealflow/types';
import { Badge, Button, Skeleton } from '@dealflow/ui';
import { ArrowLeft, ArrowRight, CopyCheck, GitMerge } from 'lucide-react';
import * as React from 'react';
import { Select } from '@/components/crm/select';
import { useApprovalMutations, useMasterDuplicates } from '@/lib/master-data';
import { useT } from '@/lib/i18n';

/**
 * Master Data > Possible duplicates (ADR 0151): values of one list that look like the same thing (short form, word
 * order, spelling). Nothing merges by itself: an administrator picks the one to keep. Records, links and other names
 * move to it, and the merged name stays as another name so imports still recognise it.
 */
export function DuplicatesSection() {
  const t = useT();
  const [kind, setKind] = React.useState<GuardedKind>('DESIGNATION');
  const list = useMasterDuplicates(kind);
  const m = useApprovalMutations();
  const [notice, setNotice] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [hidden, setHidden] = React.useState<Set<string>>(new Set());

  const merge = (from: MasterDuplicatePair['a'], into: MasterDuplicatePair['a']) => {
    if (!window.confirm(t('Merge “{from}” into “{into}”? Its {count} records move to “{into}”, and “{from}” is kept as another name of it.', { from: from.name, into: into.name, count: from.usage }))) return;
    setError(null);
    m.merge.mutate(
      { id: from.id, targetId: into.id },
      { onSuccess: (r) => setNotice(t('“{from}” merged into “{into}”. {count} records updated.', { from: from.name, into: into.name, count: r.recordsUpdated })), onError: (e) => setError(e.message) },
    );
  };
  const rows = (list.data ?? []).filter((p) => !hidden.has(`${p.a.id}|${p.b.id}`));

  return (
    <section aria-labelledby="md-heading" className="space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h2 id="md-heading" className="flex items-center gap-2 text-xl font-semibold tracking-tight">
            <CopyCheck aria-hidden className="size-5 text-primary" /> {t('Possible duplicates')}
            {list.data && <Badge tone={rows.length ? 'warning' : 'success'}>{rows.length}</Badge>}
          </h2>
          <p className="max-w-2xl text-sm text-muted-foreground">{t('Values that look like the same thing. Choose the one to keep: records, links and other names move to it. Nothing is merged without you.')}</p>
        </div>
        <Select aria-label={t('List')} value={kind} onChange={(e) => setKind(e.target.value as GuardedKind)} className="w-52">
          {GUARDED_KINDS.map((k) => (
            <option key={k} value={k}>
              {t.maybe(MASTER_KIND_ONE[k])}
            </option>
          ))}
        </Select>
      </header>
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
        <Skeleton className="h-60" />
      ) : list.error ? (
        <p role="alert" className="text-sm text-critical">
          {list.error.message}
        </p>
      ) : rows.length === 0 ? (
        <div className="grid place-items-center gap-2 rounded-xl border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
          <CopyCheck aria-hidden className="size-8 text-success" />
          {t('No duplicates found in this list.')}
        </div>
      ) : (
        <ul className="space-y-2">
          {rows.map((p) => (
            <li key={`${p.a.id}|${p.b.id}`} className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-surface p-3" data-testid="duplicate-pair">
              <Side v={p.a} />
              <span className="flex flex-col items-center text-xs text-muted-foreground">
                <Badge tone="accent">{t.maybe(MATCH_HOW_LABELS[p.how])}</Badge>
                {Math.round(p.score * 100)}%
              </span>
              <Side v={p.b} />
              <span className="ms-auto flex flex-wrap gap-1">
                <Button type="button" size="sm" variant="outline" disabled={m.merge.isPending} onClick={() => merge(p.b, p.a)}>
                  <ArrowLeft aria-hidden className="rtl:rotate-180" /> {t('Keep {name}', { name: p.a.name })}
                </Button>
                <Button type="button" size="sm" variant="outline" disabled={m.merge.isPending} onClick={() => merge(p.a, p.b)}>
                  {t('Keep {name}', { name: p.b.name })} <ArrowRight aria-hidden className="rtl:rotate-180" />
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setHidden((h) => new Set(h).add(`${p.a.id}|${p.b.id}`))}>
                  {t('Not the same')}
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <GitMerge aria-hidden className="size-3.5" /> {t('Every merge is recorded in History with who made it.')}
      </p>
    </section>
  );
}

function Side({ v }: { v: MasterDuplicatePair['a'] }) {
  const t = useT();
  return (
    <span className="min-w-40 flex-1">
      <span className="block font-medium">{v.name}</span>
      <span className="text-xs text-muted-foreground">{t('{count} records', { count: v.usage })}</span>
    </span>
  );
}
