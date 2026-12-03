'use client';

import { Button, cn, Skeleton } from '@dealflow/ui';
import type { CommErrorKind, CommTestResult, EmailConnectionRow } from '@dealflow/types';
import { useMutation } from '@tanstack/react-query';
import { Inbox, KeyRound, Loader2, LogIn, RefreshCw, Send, Wrench, Zap } from 'lucide-react';
import { useState } from 'react';
import { api } from '@/lib/api';
import { HEALTH_LOOK, useCommAccounts, useCommConnections, useCommRefresh } from '@/lib/communication-settings';
import { relativeTime } from '@/lib/format';
import { type Translator, useT } from '@/lib/i18n';
import { TestResultLine } from './connections-tab';
import { Empty, HealthChip, StatTile, WorkspaceChip } from './parts';

export function errorKindLabel(t: Translator, k: CommErrorKind): string {
  return {
    auth: t('Sign-in refused'),
    oauth_expired: t('Microsoft sign-in expired'),
    network: t('Server not reachable'),
    tls: t('Encryption problem'),
    rate_limit: t('Sending limit reached'),
    quota: t('Mailbox full or quota reached'),
    server: t('Server error'),
    config: t('Settings problem'),
  }[k];
}

const ORDER = { error: 0, warning: 1, off: 2, ok: 3 } as const;

/** Connection Health & Diagnostics: what fails, why, what to do, and a Test or Sign in again button on each. */
export function HealthTab() {
  const t = useT();
  const conns = useCommConnections();
  const refresh = useCommRefresh();
  const [filter, setFilter] = useState<'all' | 'error' | 'warning' | 'off' | 'ok'>('all');
  const [testingAll, setTestingAll] = useState<{ done: number; total: number } | null>(null);
  const rows = [...(conns.data ?? [])].sort((a, b) => ORDER[a.health.state] - ORDER[b.health.state] || a.name.localeCompare(b.name));
  const count = (s: keyof typeof ORDER) => rows.filter((c) => c.health.state === s).length;
  const shown = rows.filter((c) => filter === 'all' || c.health.state === filter);

  const testAll = async () => {
    const list = rows.filter((c) => c.status === 'ACTIVE' || c.status === 'ERROR');
    setTestingAll({ done: 0, total: list.length });
    for (const [i, c] of list.entries()) {
      await api(`/communication-settings/connections/${c.id}/test`, { method: 'POST' }).catch(() => undefined);
      setTestingAll({ done: i + 1, total: list.length });
    }
    await refresh();
    setTestingAll(null);
  };

  if (conns.isLoading) return <Skeleton className="h-64" />;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {(['error', 'warning', 'ok', 'off'] as const).map((s) => (
          <button key={s} type="button" onClick={() => setFilter(filter === s ? 'all' : s)} aria-pressed={filter === s} className={cn('rounded-xl text-start transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', filter === s && 'ring-2 ring-primary')}>
            <StatTile icon={s === 'error' ? Wrench : s === 'ok' ? Zap : s === 'off' ? KeyRound : RefreshCw} tone={s === 'error' ? 'bad' : s === 'ok' ? 'good' : s === 'warning' ? 'warn' : 'default'} label={t(HEALTH_LOOK[s].label)} value={count(s)} />
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{t('SampForce records every test, send and sync. A connection that fails says why and what to do.')}</p>
        <Button variant="outline" disabled={!!testingAll || rows.length === 0} onClick={() => void testAll()}>
          {testingAll ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Zap className="size-4" aria-hidden />}
          {testingAll ? t('Testing {done} of {total}…', { done: testingAll.done, total: testingAll.total }) : t('Test all connections')}
        </Button>
      </div>
      {shown.length === 0 ? (
        <Empty title={rows.length ? t('Nothing in this state') : t('No connections yet')} />
      ) : (
        <ul className="grid gap-3 xl:grid-cols-2">
          {shown.map((c) => (
            <li key={c.id}>
              <HealthCard c={c} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function HealthCard({ c }: { c: EmailConnectionRow }) {
  const t = useT();
  const refresh = useCommRefresh();
  const accounts = useCommAccounts();
  const [result, setResult] = useState<CommTestResult | null>(null);
  const test = useMutation({
    mutationFn: () => api<CommTestResult>(`/communication-settings/connections/${c.id}/test`, { method: 'POST' }),
    onSuccess: (r) => {
      setResult(r);
      void refresh();
    },
    onError: (e: Error) => setResult({ ok: false, message: e.message, errorKind: null, fix: null }),
  });
  const account = accounts.data?.find((a) => a.smtp?.id === c.id || a.imap?.id === c.id);
  const reconnect = useMutation({
    mutationFn: () =>
      api<{ url: string }>('/communication-settings/microsoft/start', {
        method: 'POST',
        json: { provider: c.provider === 'outlook' ? 'outlook' : 'microsoft365', address: c.address, name: account?.name ?? c.name, sharing: account?.sharing ?? 'SHARED' },
      }),
    onSuccess: (r) => window.location.assign(r.url),
    onError: (e: Error) => setResult({ ok: false, message: e.message, errorKind: null, fix: null }),
  });
  const h = c.health;
  const Icon = c.kind === 'SMTP' ? Send : Inbox;
  const signInAgain = h.errorKind === 'oauth_expired' && c.authMethod === 'microsoft' && !c.personalOf && c.canManage;
  return (
    <div className={cn('h-full rounded-xl border bg-card p-4 shadow-sm', h.state === 'error' ? 'border-critical/40' : h.state === 'warning' ? 'border-warning/40' : 'border-border')}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <span className={cn('mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-lg', h.state === 'error' ? 'bg-critical/10 text-critical' : 'bg-muted text-muted-foreground')}>
            <Icon className="size-4" aria-hidden />
          </span>
          <div className="min-w-0">
            <p className="truncate font-medium">
              <span className="me-1.5 text-xs text-muted-foreground">{c.kind}</span>
              {c.name}
            </p>
            <p className="truncate text-xs text-muted-foreground">
              {c.address}
              {c.host && <span className="font-mono"> · {c.host}:{c.port}</span>}
            </p>
            <div className="mt-1">
              <WorkspaceChip ws={c.workspace} />
            </div>
          </div>
        </div>
        <HealthChip state={h.state} />
      </div>
      {h.state === 'error' || (h.state === 'warning' && h.lastError) ? (
        <div className="mt-3 space-y-1.5 rounded-lg bg-critical/5 p-3">
          {h.errorKind && <p className="text-xs font-semibold uppercase tracking-wide text-critical">{errorKindLabel(t, h.errorKind)}</p>}
          {h.lastError && <p className="break-words text-sm text-critical">{t.maybe(h.lastError)}</p>}
          {h.fix && (
            <p className="flex items-start gap-1.5 text-sm text-foreground/80">
              <Wrench className="mt-0.5 size-3.5 shrink-0" aria-hidden /> {t.maybe(h.fix)}
            </p>
          )}
        </div>
      ) : h.state === 'warning' ? (
        <p className="mt-3 text-sm text-warning">{t('Not tested yet. Press Test to check it works.')}</p>
      ) : null}
      <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-xs sm:grid-cols-3">
        <div>
          <dt className="text-muted-foreground">{t('Last worked')}</dt>
          <dd>{h.lastOkAt ? relativeTime(h.lastOkAt) : t('Never')}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t('Last test')}</dt>
          <dd>{h.lastTestAt ? relativeTime(h.lastTestAt) : t('Never')}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{c.kind === 'SMTP' ? t('Last sent') : t('Last sync')}</dt>
          <dd>{c.kind === 'SMTP' ? (c.lastSentAt ? relativeTime(c.lastSentAt) : t('Never')) : c.lastSyncAt ? relativeTime(c.lastSyncAt) : t('Never')}</dd>
        </div>
      </dl>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={test.isPending || c.status === 'INACTIVE' || c.status === 'SUSPENDED'} onClick={() => test.mutate()}>
          {test.isPending ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Zap className="size-3.5" aria-hidden />} {t('Test')}
        </Button>
        {signInAgain && (
          <Button size="sm" disabled={reconnect.isPending} onClick={() => reconnect.mutate()}>
            <LogIn className="size-3.5" aria-hidden /> {t('Sign in with Microsoft again')}
          </Button>
        )}
      </div>
      {result && (
        <div className="mt-3">
          <TestResultLine ok={result.ok} text={result.ok ? t('Test passed.') : result.message} fix={result.fix} onClose={() => setResult(null)} />
        </div>
      )}
    </div>
  );
}
