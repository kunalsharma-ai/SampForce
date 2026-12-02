'use client';

import { Badge, Button, Card, Skeleton } from '@dealflow/ui';
import {
  type BuiltInConnectionRow,
  INTEGRATION_CATEGORY_LABELS,
  type IntegrationCatalogueRow,
  type IntegrationCategory,
  ORG_INTEGRATION_STATE_LABELS,
  type OrgIntegrationRow,
  type OrgIntegrationState,
  UNAVAILABLE_INTEGRATION_MESSAGE,
} from '@dealflow/types';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, ChevronDown, Code2, Lock, Plus, PlugZap } from 'lucide-react';
import Link from 'next/link';
import { ApiError, api } from '@/lib/api';
import { relativeTime } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { CATEGORY_TILE, connectHref, FEATURED_INTEGRATIONS, initials, STATE_TONE } from '@/lib/org-integrations';
import { useCan } from '@/lib/session';

/** One row of the Connected table: a saved connection, or a built-in one such as a company dialer. */
interface ConnectedRow {
  id: string;
  key: string;
  name: string;
  label: string;
  category: IntegrationCategory;
  account: string | null;
  state: OrgIntegrationState;
  lastSync: string | null;
  href: string;
}

function Tile({ name, category, size = 'md' }: { name: string; category: IntegrationCategory; size?: 'sm' | 'md' }) {
  return (
    <span aria-hidden className={`flex shrink-0 items-center justify-center rounded-lg font-semibold ${size === 'sm' ? 'size-8 text-xs' : 'size-10 text-sm'} ${CATEGORY_TILE[category]}`}>
      {initials(name)}
    </span>
  );
}

/** A connection as a small card (still used where a grid fits better than the table). */
export function ConnectionCard({ c }: { c: OrgIntegrationRow }) {
  const t = useT();
  return (
    <Link href={`/app/integrations/connections/${c.id}`} className="group block rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-connection={c.key}>
      <Card className="flex h-full items-start gap-3 p-4 transition-colors group-hover:border-primary/50">
        <Tile name={c.name} category={c.category} />
        <div className="min-w-0 flex-1 space-y-1">
          <p className="truncate font-medium">{c.label}</p>
          <p className="truncate text-xs text-muted-foreground">
            {c.name} · {t.maybe(INTEGRATION_CATEGORY_LABELS[c.category])}
          </p>
          <Badge tone={STATE_TONE[c.state]}>{t.maybe(ORG_INTEGRATION_STATE_LABELS[c.state])}</Badge>
        </div>
      </Card>
    </Link>
  );
}

/** The Connected table: Integration, Account, Status, Last sync, Manage. */
function ConnectedTable({ rows }: { rows: ConnectedRow[] }) {
  const t = useT();
  return (
    <Card className="overflow-x-auto">
      <table className="w-full min-w-[40rem] text-sm" aria-label={t('Connected integrations')}>
        <thead>
          <tr className="border-b border-border text-start text-xs text-muted-foreground">
            <th scope="col" className="px-4 py-2.5 text-start font-medium">{t('Integration')}</th>
            <th scope="col" className="px-4 py-2.5 text-start font-medium">{t('Account')}</th>
            <th scope="col" className="px-4 py-2.5 text-start font-medium">{t('Status')}</th>
            <th scope="col" className="px-4 py-2.5 text-start font-medium">{t('Last sync')}</th>
            <th scope="col" className="px-4 py-2.5 text-end font-medium"><span className="sr-only">{t('Manage')}</span></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((r) => (
            <tr key={r.id} data-connection={r.key} data-connection-state={r.state}>
              <td className="px-4 py-3">
                <div className="flex items-center gap-3">
                  <Tile name={r.name} category={r.category} size="sm" />
                  <div className="min-w-0">
                    <p className="truncate font-medium">{r.label}</p>
                    {r.label !== r.name && <p className="truncate text-xs text-muted-foreground">{r.name}</p>}
                  </div>
                </div>
              </td>
              <td className="max-w-[14rem] truncate px-4 py-3 text-muted-foreground">{r.account ?? '—'}</td>
              <td className="px-4 py-3">
                <Badge tone={STATE_TONE[r.state]}>{t.maybe(ORG_INTEGRATION_STATE_LABELS[r.state])}</Badge>
              </td>
              <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">{r.lastSync ? relativeTime(r.lastSync) : t('Never')}</td>
              <td className="px-4 py-3 text-end">
                <Button asChild size="sm" variant="outline">
                  <Link href={r.href} aria-label={t('Manage {name}', { name: r.label })}>
                    {t('Manage')}
                  </Link>
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

/** An integration the organisation may connect: what it is and one Connect button. */
function AvailableCard({ e }: { e: IntegrationCatalogueRow }) {
  const t = useT();
  const signIn = e.auth?.type === 'oauth2';
  return (
    <li data-integration={e.key}>
      <Card className="flex h-full flex-col gap-3 p-4">
        <div className="flex items-start gap-3">
          <Tile name={e.name} category={e.category} />
          <div className="min-w-0 flex-1">
            <h3 className="font-medium leading-tight [overflow-wrap:anywhere]">{e.name}</h3>
            <p className="text-xs text-muted-foreground">{t.maybe(INTEGRATION_CATEGORY_LABELS[e.category])}</p>
          </div>
          <Badge tone="success" className="shrink-0">{t('Available')}</Badge>
        </div>
        <p className="flex-1 text-sm text-muted-foreground">{t.maybe(e.description)}</p>
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">{signIn ? t('Sign in with your company account') : e.status === 'built_in' ? t('Set up in SampForce') : t('Enter keys and test')}</span>
          <Button asChild size="sm">
            <Link href={connectHref(e)} aria-label={t('Connect {name}', { name: e.name })}>
              {t('Connect')} <ArrowRight aria-hidden className="size-3.5" />
            </Link>
          </Button>
        </div>
      </Card>
    </li>
  );
}

/**
 * The Integrations tab (ADR 0105): what this organisation has connected, what its plan lets it connect, and what is
 * not in its plan. SampForce's Console grants; the Super Workspace connects. Other workspaces see a short note.
 */
export function IntegrationsHub() {
  const t = useT();
  const canManage = useCan('integrations:manage');
  const list = useQuery({ enabled: canManage, retry: false, queryKey: ['org-integrations'], queryFn: () => api<OrgIntegrationRow[]>('/org-integrations') });
  const builtIn = useQuery({ enabled: canManage, retry: false, queryKey: ['org-integrations', 'built-in'], queryFn: () => api<BuiltInConnectionRow[]>('/org-integrations/built-in') });
  const catalogue = useQuery({ enabled: canManage, queryKey: ['org-integrations', 'catalogue'], queryFn: () => api<IntegrationCatalogueRow[]>('/org-integrations/catalogue') });

  if (!canManage || (list.error instanceof ApiError && list.error.status === 403)) {
    return (
      <Card className="flex items-start gap-3 p-4" data-hub-note>
        <PlugZap aria-hidden className="mt-0.5 size-5 shrink-0 text-primary" />
        <p className="text-sm text-muted-foreground">{t('Your organisation’s Super Workspace connects and manages integrations. Ask its admin if you need one.')}</p>
      </Card>
    );
  }
  if (list.isPending || catalogue.isPending) return <Skeleton className="h-96" />;

  const entries = catalogue.data ?? [];
  const connected: ConnectedRow[] = [
    ...(list.data ?? [])
      .filter((c) => c.state !== 'disconnected')
      .map((c) => ({ id: c.id, key: c.key, name: c.name, label: c.label, category: c.category, account: c.account, state: c.state, lastSync: c.lastUsedAt ?? c.lastTestedAt, href: `/app/integrations/connections/${c.id}` })),
    ...(builtIn.data ?? []).map((b, i) => ({ id: `built-in-${b.key}-${i}`, key: b.key, name: b.name, label: b.label, category: b.category, account: b.account, state: b.state, lastSync: b.lastTestedAt, href: b.href })),
  ];
  const connectedKeys = new Set(connected.map((c) => c.key));
  const featured = (k: string) => {
    const i = (FEATURED_INTEGRATIONS as readonly string[]).indexOf(k);
    return i < 0 ? FEATURED_INTEGRATIONS.length : i;
  };
  const available = entries
    .filter((e) => e.availability.state === 'available' && e.status !== 'coming_soon' && e.status !== 'custom' && !connectedKeys.has(e.key))
    .sort((a, b) => featured(a.key) - featured(b.key));
  const shown = available.slice(0, 6);
  const unavailable = entries.filter((e) => e.status !== 'coming_soon' && e.availability.state !== 'available');
  const disconnected = (list.data ?? []).filter((c) => c.state === 'disconnected');

  return (
    <div className="space-y-8" data-integrations-hub>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-gradient-to-br from-primary/10 via-surface to-accent/10 p-5">
        <div className="max-w-xl space-y-1">
          <h2 className="text-lg font-semibold">{t('Your organisation’s integrations')}</h2>
          <p className="text-sm text-muted-foreground">{t('Connect once for the whole company: sign in or enter keys, test, done. Keys and sign-ins are stored encrypted and never shown again, not even to SampForce.')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild>
            <Link href="/app/integrations/catalogue">
              <Plus aria-hidden className="size-4" /> {t('Add integration')}
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/app/integrations/connect/custom_rest">
              <Code2 aria-hidden className="size-4" /> {t('Add custom integration')}
            </Link>
          </Button>
        </div>
      </div>

      <section aria-labelledby="connected-heading" className="space-y-3">
        <h2 id="connected-heading" className="flex items-center gap-2 text-base font-semibold">
          {t('Connected')} <Badge tone={connected.length ? 'success' : 'neutral'}>{connected.length}</Badge>
        </h2>
        {connected.length === 0 ? (
          <Card className="p-5 text-sm text-muted-foreground">{t('Nothing connected yet. Start with one of the integrations below.')}</Card>
        ) : (
          <ConnectedTable rows={connected} />
        )}
        {disconnected.length > 0 && (
          <p className="text-xs text-muted-foreground">
            {t('Disconnected:')}{' '}
            {disconnected.map((c, i) => (
              <span key={c.id}>
                {i > 0 && ', '}
                <Link href={`/app/integrations/connections/${c.id}`} className="text-primary hover:underline">
                  {c.label}
                </Link>
              </span>
            ))}
          </p>
        )}
      </section>

      <section aria-labelledby="available-heading" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="available-heading" className="flex items-center gap-2 text-base font-semibold">
            {t('Available')} <Badge tone="success">{available.length}</Badge>
          </h2>
          {available.length > shown.length && (
            <Link href="/app/integrations/catalogue" className="text-sm font-medium text-primary hover:underline">
              {t('See all {count} available', { count: available.length })}
            </Link>
          )}
        </div>
        {shown.length === 0 ? (
          <Card className="p-5 text-sm text-muted-foreground">{t('Everything your plan includes is connected.')}</Card>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label={t('Available integrations')}>
            {shown.map((e) => (
              <AvailableCard key={e.key} e={e} />
            ))}
          </ul>
        )}
      </section>

      {unavailable.length > 0 && (
        <section aria-labelledby="unavailable-heading">
          <details className="group rounded-xl border border-border bg-surface" data-unavailable>
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 p-4">
              <h2 id="unavailable-heading" className="flex items-center gap-2 text-base font-semibold">
                <Lock aria-hidden className="size-4 text-muted-foreground" /> {t('Not in your plan')} <Badge>{unavailable.length}</Badge>
              </h2>
              <ChevronDown aria-hidden className="size-4 text-muted-foreground transition-transform group-open:rotate-180" />
            </summary>
            <div className="space-y-3 border-t border-border p-4">
              <p className="text-sm text-muted-foreground">{t.maybe(UNAVAILABLE_INTEGRATION_MESSAGE)}</p>
              <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" aria-label={t('Integrations not in your plan')}>
                {unavailable.map((e) => (
                  <li key={e.key} data-integration={e.key} className="flex items-center gap-2 rounded-lg border border-border p-2 text-sm text-muted-foreground">
                    <Tile name={e.name} category={e.category} size="sm" />
                    <span className="truncate">{e.name}</span>
                  </li>
                ))}
              </ul>
            </div>
          </details>
        </section>
      )}
    </div>
  );
}
