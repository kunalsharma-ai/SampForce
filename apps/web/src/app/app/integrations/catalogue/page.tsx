'use client';

import { Badge, Button, Card, cn, Input, Skeleton } from '@dealflow/ui';
import {
  INTEGRATION_AVAILABILITY_LABELS,
  INTEGRATION_CATEGORIES,
  INTEGRATION_CATEGORY_LABELS,
  INTEGRATION_STATUS_LABELS,
  type IntegrationCatalogueRow,
  type IntegrationCategory,
} from '@dealflow/types';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, Search } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { PageHeader } from '@/components/page-header';
import { ErrorText } from '@/components/revenue/tabs';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { AVAILABILITY_TONE, CATEGORY_TILE, initials, STATUS_TONE } from '@/lib/org-integrations';

/** What the card's button does, from the entry's status and what the Console made available. */
function CardAction({ e }: { e: IntegrationCatalogueRow }) {
  const t = useT();
  const a = e.availability.state;
  if (e.status === 'built_in') {
    return (
      <Button asChild size="sm" variant="outline">
        <Link href={e.builtIn!.href}>
          {t('Open')} <ArrowRight aria-hidden />
        </Link>
      </Button>
    );
  }
  if (a === 'available') {
    return (
      <Button asChild size="sm">
        <Link href={`/app/integrations/connect/${e.key}`} aria-label={t('Connect {name}', { name: e.name })}>
          {e.connections ? t('Add another') : t('Connect')}
        </Link>
      </Button>
    );
  }
  if (a === 'add_on' || a === 'not_in_plan') return <span className="text-xs text-muted-foreground">{t('Ask SampForce to add it')}</span>;
  return null;
}

/**
 * The catalogue (ADR 0104): every integration, by category, with an honest status and what this organisation may use.
 * The Console decides availability; nothing here connects without keys that pass a test.
 */
export default function IntegrationCataloguePage() {
  const t = useT();
  const rows = useQuery({ queryKey: ['org-integrations', 'catalogue'], queryFn: () => api<IntegrationCatalogueRow[]>('/org-integrations/catalogue') });
  const [q, setQ] = useState('');
  const [category, setCategory] = useState<IntegrationCategory | 'all'>('all');
  const [onlyAvailable, setOnlyAvailable] = useState(false);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (rows.data ?? []).filter(
      (e) =>
        (category === 'all' || e.category === category) &&
        (!onlyAvailable || e.availability.state === 'available') &&
        (!needle || `${e.name} ${e.description} ${INTEGRATION_CATEGORY_LABELS[e.category]}`.toLowerCase().includes(needle)),
    );
  }, [rows.data, q, category, onlyAvailable]);

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of rows.data ?? []) m.set(e.category, (m.get(e.category) ?? 0) + 1);
    return m;
  }, [rows.data]);

  return (
    <div className="space-y-5">
      <Link href="/app/integrations" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft aria-hidden className="size-4" /> {t('API & Integrations')}
      </Link>
      <PageHeader title="Add an integration" description="Pick what you want to connect. Built in means SampForce has a full feature for it; Connect & test means SampForce checks your keys and lets your workspaces use its API; Custom API connects anything else." />
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full max-w-sm">
          <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search integrations')} aria-label={t('Search integrations')} className="ps-9" />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={onlyAvailable} onChange={(e) => setOnlyAvailable(e.target.checked)} className="size-4 accent-primary" />
          {t('Only what my plan includes')}
        </label>
      </div>
      <div role="group" aria-label={t('Categories')} className="flex flex-wrap gap-2">
        {(['all', ...INTEGRATION_CATEGORIES] as const).map((c) => (
          <button
            key={c}
            type="button"
            aria-pressed={category === c}
            onClick={() => setCategory(c)}
            className={cn(
              'rounded-full border px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              category === c ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-surface hover:bg-muted',
            )}
          >
            {c === 'all' ? t('All') : t.maybe(INTEGRATION_CATEGORY_LABELS[c])}
            {c !== 'all' && <span className="ms-1 opacity-70">{counts.get(c) ?? 0}</span>}
          </button>
        ))}
      </div>
      {rows.error && <ErrorText error={rows.error} />}
      {rows.isPending ? (
        <Skeleton className="h-96" />
      ) : shown.length === 0 ? (
        <Card className="p-6 text-center text-sm text-muted-foreground">{t('Nothing matches. Try another word, or connect it with a Custom API.')}</Card>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-label={t('Integrations')}>
          {shown.map((e) => (
            <li key={e.key} data-integration={e.key}>
              <Card className="flex h-full flex-col gap-3 p-4">
                <div className="flex items-start gap-3">
                  <span aria-hidden className={`flex size-10 shrink-0 items-center justify-center rounded-lg text-sm font-semibold ${CATEGORY_TILE[e.category]}`}>{initials(e.name)}</span>
                  <div className="min-w-0 flex-1">
                    <h3 className="font-medium leading-tight">{e.name}</h3>
                    <p className="text-xs text-muted-foreground">{t.maybe(INTEGRATION_CATEGORY_LABELS[e.category])}</p>
                  </div>
                  <Badge tone={STATUS_TONE[e.status]}>{t.maybe(INTEGRATION_STATUS_LABELS[e.status])}</Badge>
                </div>
                <p className="flex-1 text-sm text-muted-foreground">{t.maybe(e.description)}</p>
                {(e.builtIn?.note || (e.status === 'coming_soon' && e.limitation)) && <p className="text-xs text-muted-foreground">{t.maybe(e.builtIn?.note ?? e.limitation!)}</p>}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {e.status !== 'coming_soon' && <Badge tone={AVAILABILITY_TONE[e.availability.state]}>{t.maybe(INTEGRATION_AVAILABILITY_LABELS[e.availability.state])}</Badge>}
                    {e.availability.state === 'add_on' && e.addOnNote && <span className="text-xs text-muted-foreground">{e.addOnNote}</span>}
                    {e.connections > 0 && <Badge tone="success">{t('{count} connected', { count: e.connections })}</Badge>}
                  </div>
                  <CardAction e={e} />
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
