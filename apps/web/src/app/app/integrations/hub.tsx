'use client';

import { Badge, Button, Card, Skeleton } from '@dealflow/ui';
import { INTEGRATION_CATEGORY_LABELS, ORG_INTEGRATION_STATE_LABELS, type OrgIntegrationRow } from '@dealflow/types';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Plus, PlugZap, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { ApiError, api } from '@/lib/api';
import { relativeTime } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { CATEGORY_TILE, initials, STATE_TONE } from '@/lib/org-integrations';
import { useCan } from '@/lib/session';

/** A connection as a small card: letter tile, name, state, last test. */
export function ConnectionCard({ c }: { c: OrgIntegrationRow }) {
  const t = useT();
  return (
    <Link href={`/app/integrations/connections/${c.id}`} className="group block rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-connection={c.key}>
      <Card className="flex h-full items-start gap-3 p-4 transition-colors group-hover:border-primary/50">
        <span aria-hidden className={`flex size-10 shrink-0 items-center justify-center rounded-lg text-sm font-semibold ${CATEGORY_TILE[c.category]}`}>{initials(c.name)}</span>
        <div className="min-w-0 flex-1 space-y-1">
          <p className="truncate font-medium">{c.label}</p>
          <p className="truncate text-xs text-muted-foreground">
            {c.name} · {t.maybe(INTEGRATION_CATEGORY_LABELS[c.category])}
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Badge tone={STATE_TONE[c.state]}>{t.maybe(ORG_INTEGRATION_STATE_LABELS[c.state])}</Badge>
            {c.lastTestedAt && c.state !== 'disconnected' && <span className="text-xs text-muted-foreground">{t('Tested {time}', { time: relativeTime(c.lastTestedAt) })}</span>}
          </div>
        </div>
      </Card>
    </Link>
  );
}

/**
 * The top of the API & Integrations page (ADR 0104): what this organisation has connected, what needs attention, and
 * the way into the catalogue. The Super Workspace sets these up; other workspaces see a short note.
 */
export function IntegrationsHub() {
  const t = useT();
  const canManage = useCan('integrations:manage');
  const list = useQuery({ enabled: canManage, retry: false, queryKey: ['org-integrations'], queryFn: () => api<OrgIntegrationRow[]>('/org-integrations') });

  if (!canManage || (list.error instanceof ApiError && list.error.status === 403)) {
    return (
      <Card className="flex items-start gap-3 p-4" data-hub-note>
        <PlugZap aria-hidden className="mt-0.5 size-5 shrink-0 text-primary" />
        <p className="text-sm text-muted-foreground">{t('Your organisation’s Super Workspace connects and manages integrations. Ask its admin if you need one.')}</p>
      </Card>
    );
  }
  if (list.isPending) return <Skeleton className="h-40" />;
  const rows = list.data ?? [];
  const active = rows.filter((r) => r.state !== 'disconnected');
  const attention = rows.filter((r) => r.state === 'error' || r.state === 'prepared' || r.state === 'untested');
  const connected = rows.filter((r) => r.state === 'connected');

  return (
    <section aria-labelledby="hub-heading" className="space-y-4" data-integrations-hub>
      <div className="relative overflow-hidden rounded-2xl border border-border bg-gradient-to-br from-primary/10 via-surface to-accent/10 p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 id="hub-heading" className="flex items-center gap-2 text-lg font-semibold">
              <Sparkles aria-hidden className="size-5 text-primary" /> {t('Your organisation’s integrations')}
            </h2>
            <p className="max-w-xl text-sm text-muted-foreground">{t('Pick an app, enter its keys and test. Keys are stored encrypted, never shown again, and only your Super Workspace manages them.')}</p>
          </div>
          <Button asChild>
            <Link href="/app/integrations/catalogue">
              <Plus aria-hidden className="size-4" /> {t('Add integration')}
            </Link>
          </Button>
        </div>
        <dl className="mt-4 grid grid-cols-3 gap-3 sm:max-w-md">
          {[
            { label: 'Connected', value: connected.length, icon: CheckCircle2, tone: 'text-success' },
            { label: 'Needs attention', value: attention.length, icon: AlertTriangle, tone: attention.length ? 'text-warning' : 'text-muted-foreground' },
            { label: 'All connections', value: active.length, icon: PlugZap, tone: 'text-primary' },
          ].map((s) => (
            <div key={s.label} className="rounded-xl border border-border bg-surface/80 p-3">
              <dt className="flex items-center gap-1 text-xs text-muted-foreground">
                <s.icon aria-hidden className={`size-3.5 ${s.tone}`} /> {t.maybe(s.label)}
              </dt>
              <dd className="mt-1 text-2xl font-semibold tabular">{s.value}</dd>
            </div>
          ))}
        </dl>
      </div>
      {rows.length === 0 ? (
        <Card className="p-6 text-center">
          <p className="font-medium">{t('Nothing connected yet')}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t('Browse more than a hundred integrations: CRM, HR, finance, storage, surveys and sample, or your own API.')}</p>
          <Button asChild variant="outline" className="mt-3">
            <Link href="/app/integrations/catalogue">{t('Browse the catalogue')}</Link>
          </Button>
        </Card>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {rows.map((c) => (
            <ConnectionCard key={c.id} c={c} />
          ))}
        </div>
      )}
    </section>
  );
}
