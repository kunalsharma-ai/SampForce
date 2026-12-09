'use client';

import { Badge, Button, Card, Input, Skeleton } from '@dealflow/ui';
import { INTEGRATION_CATEGORIES, INTEGRATION_CATEGORY_LABELS, type IntegrationCatalogueRow } from '@dealflow/types';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, Code2, Search } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { PageHeader } from '@/components/page-header';
import { ErrorText } from '@/components/revenue/tabs';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { addable, CATEGORY_TILE, connectHref, customAllowed, initials } from '@/lib/org-integrations';

/**
 * Add integration (ADR 0105, ADR 0142): only what SampForce has given this organisation, grouped by category. Nothing
 * else is listed: a new tool is added and given in the Console first.
 */
export default function IntegrationCataloguePage() {
  const t = useT();
  const rows = useQuery({ queryKey: ['org-integrations', 'catalogue'], queryFn: () => api<IntegrationCatalogueRow[]>('/org-integrations/catalogue') });
  const [q, setQ] = useState('');

  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const permitted = (rows.data ?? []).filter(
      (e) => addable(e) && (!needle || `${e.name} ${e.description} ${INTEGRATION_CATEGORY_LABELS[e.category]}`.toLowerCase().includes(needle)),
    );
    return INTEGRATION_CATEGORIES.map((c) => ({ category: c, items: permitted.filter((e) => e.category === c) })).filter((g) => g.items.length > 0);
  }, [rows.data, q]);

  return (
    <div className="space-y-5">
      <Link href="/app/integrations" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft aria-hidden className="size-4" /> {t('API & Integrations')}
      </Link>
      <PageHeader title="Add an integration" description="The integrations SampForce has given your organisation. Pick one and press Connect." />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full max-w-sm">
          <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search integrations')} aria-label={t('Search integrations')} className="ps-9" />
        </div>
        {customAllowed(rows.data) && (
          <Button asChild variant="outline">
            <Link href="/app/integrations/connect/custom_rest">
              <Code2 aria-hidden className="size-4" /> {t('Add custom integration')}
            </Link>
          </Button>
        )}
      </div>
      {rows.error && <ErrorText error={rows.error} />}
      {rows.isPending ? (
        <Skeleton className="h-96" />
      ) : groups.length === 0 ? (
        <Card className="p-6 text-center text-sm text-muted-foreground">{q ? t('Nothing matches. Try another word.') : t('SampForce has not given your organisation any integrations yet.')}</Card>
      ) : (
        groups.map((g) => (
          <section key={g.category} aria-labelledby={`cat-${g.category}`} className="space-y-2">
            <h2 id={`cat-${g.category}`} className="flex items-center gap-2 text-sm font-semibold text-muted-foreground">
              {t.maybe(INTEGRATION_CATEGORY_LABELS[g.category])} <Badge>{g.items.length}</Badge>
            </h2>
            <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-label={t.maybe(INTEGRATION_CATEGORY_LABELS[g.category])}>
              {g.items.map((e) => (
                <li key={e.key} data-integration={e.key}>
                  <Card className="flex h-full flex-col gap-3 p-4">
                    <div className="flex items-start gap-3">
                      <span aria-hidden className={`flex size-10 shrink-0 items-center justify-center rounded-lg text-sm font-semibold ${CATEGORY_TILE[e.category]}`}>{initials(e.name)}</span>
                      <div className="min-w-0 flex-1">
                        <h3 className="font-medium leading-tight">{e.name}</h3>
                        {e.connections > 0 && <p className="text-xs text-success">{t('{count} connected', { count: e.connections })}</p>}
                      </div>
                    </div>
                    <p className="flex-1 text-sm text-muted-foreground">{t.maybe(e.description)}</p>
                    <div className="flex justify-end">
                      <Button asChild size="sm" variant={e.connections ? 'outline' : 'default'}>
                        <Link href={connectHref(e)} aria-label={t('Connect {name}', { name: e.name })}>
                          {e.connections ? t('Add another') : t('Connect')} <ArrowRight aria-hidden className="size-3.5" />
                        </Link>
                      </Button>
                    </div>
                  </Card>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
      <p className="text-sm text-muted-foreground">{t('Need another tool? SampForce adds it for your organisation, then it appears here. Ask your SampForce contact.')}</p>
    </div>
  );
}
