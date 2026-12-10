'use client';

import { Badge, Button, Card, cn, Skeleton } from '@dealflow/ui';
import { INTEGRATION_CATEGORY_LABELS, ORG_INTEGRATION_STATE_LABELS, type IntegrationCatalogueRow, type IntegrationTestResult, type OrgIntegrationDetail } from '@dealflow/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, ArrowLeft, ArrowRight, CheckCircle2, Copy, Eye, EyeOff, LogIn, Pencil, PlugZap, RefreshCw, ShieldCheck, Unplug, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { ErrorText } from '@/components/revenue/tabs';
import { api } from '@/lib/api';
import { relativeTime } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { CATEGORY_TILE, initials, STATE_TONE } from '@/lib/org-integrations';

/**
 * One saved connection (its own page, or the side panel of "Your connections", ADR 0110) (ADR 0104): its state, last test, settings (keys only as hints), calls this month, and the
 * history of every change and test. Test again, edit, reconnect, or disconnect (which wipes the keys).
 */
export function ConnectionDetailView({ id, embedded = false }: { id: string; embedded?: boolean }) {
  const t = useT();
  const qc = useQueryClient();
  const params = useSearchParams();
  const saved = params.get('saved') === '1' || params.get('connected') === '1';
  const returnedError = params.get('error');
  const q = useQuery({ queryKey: ['org-integrations', id], queryFn: () => api<OrgIntegrationDetail>(`/org-integrations/${id}`) });
  const catalogue = useQuery({ queryKey: ['org-integrations', 'catalogue'], queryFn: () => api<IntegrationCatalogueRow[]>('/org-integrations/catalogue') });
  const [result, setResult] = useState<IntegrationTestResult | null>(null);
  // Connecting or disconnecting can switch a section on or off (ADR 0105), so the session's feature list is refreshed too.
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['org-integrations'] }), qc.invalidateQueries({ queryKey: ['me'] }), qc.invalidateQueries({ queryKey: ['website-enquiries'] })]);
  const test = useMutation({
    mutationFn: () => api<IntegrationTestResult>(`/org-integrations/${id}/test`, { method: 'POST', json: {} }),
    onSuccess: async (r) => {
      setResult(r);
      await refresh();
    },
  });
  const reconnect = useMutation({
    mutationFn: () => api<{ id: string; url: string }>('/org-integrations/oauth/start', { method: 'POST', json: { key: q.data!.key, label: q.data!.label, id } }),
    onSuccess: ({ url }) => window.location.assign(url),
  });
  const [copied, setCopied] = useState(false);
  const [showSecret, setShowSecret] = useState(false);
  const [secretCopied, setSecretCopied] = useState(false);
  const disconnect = useMutation({
    mutationFn: () => api<OrgIntegrationDetail>(`/org-integrations/${id}/disconnect`, { method: 'POST', json: {} }),
    onSuccess: async () => {
      setResult(null);
      await refresh();
    },
  });

  if (q.isPending) return <Skeleton className="h-96" />;
  if (q.error || !q.data) return <ErrorText error={q.error} />;
  const c = q.data;
  const off = c.state === 'disconnected';
  const prepared = c.state === 'prepared';
  const settings = Object.entries(c.config);
  const hints = Object.entries(c.secretHints);
  const fieldLabel = (k: string) => {
    const f = catalogue.data?.find((e) => e.key === c.key)?.fields?.find((x) => x.key === k);
    return f ? t.maybe(f.label) : k;
  };
  const entry = catalogue.data?.find((e) => e.key === c.key);
  const live = c.state === 'connected' || c.state === 'untested';
  const limitPct = c.monthlyCalls ? Math.min(100, Math.round((c.callsThisMonth / c.monthlyCalls) * 100)) : null;

  return (
    <div className={cn('space-y-5', !embedded && 'mx-auto max-w-5xl')} data-connection-detail={id}>
      {!embedded && (
        <Link href="/app/integrations" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft aria-hidden className="size-4" /> {t('API & Integrations')}
        </Link>
      )}
      {saved && !off && (
        <Card role="status" className="flex items-center gap-2 border-success/40 bg-success/5 p-3 text-sm">
          <CheckCircle2 aria-hidden className="size-4 text-success" /> {c.oauth ? t('Connected. The sign-in is stored encrypted.') : t('Saved. Your keys are stored encrypted.')}
        </Card>
      )}
      {returnedError && !live && c.lastError && (
        <Card role="alert" className="flex items-start gap-2 border-critical/40 bg-critical/5 p-3 text-sm">
          <XCircle aria-hidden className="mt-0.5 size-4 shrink-0 text-critical" /> {t.maybe(c.lastError)}
        </Card>
      )}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-3">
          <span aria-hidden className={`flex size-12 items-center justify-center rounded-xl text-base font-semibold ${CATEGORY_TILE[c.category]}`}>{initials(c.name)}</span>
          <div>
            {embedded ? <h2 className="text-xl font-semibold tracking-tight">{c.label}</h2> : <h1 className="text-2xl font-semibold tracking-tight">{c.label}</h1>}
            <p className="text-sm text-muted-foreground">
              {c.name} · {t.maybe(INTEGRATION_CATEGORY_LABELS[c.category])}
            </p>
          </div>
          <Badge tone={STATE_TONE[c.state]} data-connection-state={c.state}>
            {t.maybe(ORG_INTEGRATION_STATE_LABELS[c.state])}
          </Badge>
        </div>
        <div className="flex flex-wrap gap-2">
          {c.oauth && (off || c.state === 'reauth' || c.state === 'error' || c.state === 'connecting') ? (
            <>
              <Button disabled={reconnect.isPending} onClick={() => reconnect.mutate()}>
                <LogIn aria-hidden className="size-4" /> {reconnect.isPending ? t('Opening sign-in…') : t('Reconnect')}
              </Button>
              {!off && (
                <Button variant="outline" className="text-critical" disabled={disconnect.isPending} onClick={() => disconnect.mutate()}>
                  <Unplug aria-hidden className="size-4" /> {t('Disconnect')}
                </Button>
              )}
            </>
          ) : off || prepared ? (
            <Button asChild>
              <Link href={`/app/integrations/connect/${c.key}?id=${c.id}`}>
                <PlugZap aria-hidden className="size-4" /> {off ? t('Reconnect') : t('Add keys and switch on')}
              </Link>
            </Button>
          ) : (
            <>
              <Button variant="outline" disabled={test.isPending} onClick={() => test.mutate()}>
                <RefreshCw aria-hidden className={cn('size-4', test.isPending && 'animate-spin')} /> {test.isPending ? t('Testing…') : t('Test again')}
              </Button>
              <Button asChild variant="outline">
                <Link href={`/app/integrations/connect/${c.key}?id=${c.id}`}>
                  {c.oauth ? <LogIn aria-hidden className="size-4" /> : <Pencil aria-hidden className="size-4" />} {c.oauth ? t('Reconnect') : t('Edit')}
                </Link>
              </Button>
              <Button variant="outline" className="text-critical" disabled={disconnect.isPending} onClick={() => disconnect.mutate()}>
                <Unplug aria-hidden className="size-4" /> {t('Disconnect')}
              </Button>
            </>
          )}
        </div>
      </div>
      <ErrorText error={test.error ?? disconnect.error ?? reconnect.error} />
      {result && (
        <div role="status" className={cn('flex items-start gap-2 rounded-lg border p-3 text-sm', result.ok ? 'border-success/40 bg-success/5' : 'border-critical/40 bg-critical/5')} data-test-result={result.ok ? 'ok' : 'failed'}>
          {result.ok ? <ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-success" /> : <XCircle aria-hidden className="mt-0.5 size-4 shrink-0 text-critical" />}
          <div>
            <p className="font-medium">{result.ok ? t('It works') : t('It did not work')}</p>
            <p>{t.maybe(result.message)}</p>
          </div>
        </div>
      )}
      {live && entry?.afterConnect && (
        <Card className="flex flex-wrap items-center justify-between gap-3 border-primary/30 bg-primary/5 p-3 text-sm" data-after-connect>
          <p>{t('{name} is connected for your organisation. Next step:', { name: c.name })}</p>
          <Button asChild size="sm">
            <Link href={entry.afterConnect.href}>
              {t.maybe(entry.afterConnect.label)} <ArrowRight aria-hidden className="size-3.5" />
            </Link>
          </Button>
        </Card>
      )}
      {c.webhookUrl && !off && (
        <Card className="space-y-2 p-4" data-webhook-url>
          <h2 className="text-sm font-semibold">{t('Webhook address')}</h2>
          <p className="text-sm text-muted-foreground">{t('Paste this address into the other system’s webhook settings, with the same signing secret, so new records arrive within seconds.')}</p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 break-all rounded bg-muted px-2 py-1.5 text-xs">{c.webhookUrl}</code>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                void navigator.clipboard?.writeText(c.webhookUrl!).then(() => setCopied(true));
              }}
            >
              <Copy aria-hidden className="size-3.5" /> {copied ? t('Copied') : t('Copy')}
            </Button>
          </div>
          {c.sharedSecret && (
            <div className="space-y-1 pt-1" data-shared-secret>
              <p className="text-xs font-medium">{t.maybe(c.sharedSecret.label)}</p>
              <div className="flex flex-wrap items-center gap-2">
                <code className="min-w-0 flex-1 break-all rounded bg-muted px-2 py-1.5 text-xs">{showSecret ? c.sharedSecret.value : '•'.repeat(24)}</code>
                <Button size="sm" variant="outline" onClick={() => setShowSecret((x) => !x)}>
                  {showSecret ? <EyeOff aria-hidden className="size-3.5" /> : <Eye aria-hidden className="size-3.5" />} {showSecret ? t('Hide') : t('Show')}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    void navigator.clipboard?.writeText(c.sharedSecret!.value).then(() => setSecretCopied(true));
                  }}
                >
                  <Copy aria-hidden className="size-3.5" /> {secretCopied ? t('Copied') : t('Copy')}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">{t('SampForce made this secret. Paste it into the other system with the address above. To change it, press Edit and type a new one.')}</p>
            </div>
          )}
        </Card>
      )}
      {!result && (c.state === 'error' || c.state === 'reauth') && c.lastError && !returnedError && (
        <Card className="flex items-start gap-2 border-critical/40 bg-critical/5 p-3 text-sm">
          <XCircle aria-hidden className="mt-0.5 size-4 shrink-0 text-critical" />
          <p>{t.maybe(c.lastError)}</p>
        </Card>
      )}
      {prepared && c.preparedBy && <Card className="border-warning/40 bg-warning/5 p-3 text-sm">{t('SampForce ({name}) prepared this connection. Add your keys and test to switch it on.', { name: c.preparedBy })}</Card>}
      {off && <Card className="p-3 text-sm text-muted-foreground">{t('This connection is off and its keys were wiped. Its history stays here. Reconnect to enter keys again.')}</Card>}

      <dl className={cn('grid gap-3', embedded ? 'grid-cols-3' : 'sm:grid-cols-3')}>
        <Card className="p-4">
          <dt className="text-xs text-muted-foreground">{t('Last test')}</dt>
          <dd className="mt-1 font-medium">{c.lastTestedAt ? relativeTime(c.lastTestedAt) : t('Never')}</dd>
        </Card>
        <Card className="p-4">
          <dt className="text-xs text-muted-foreground">{t('Connected as')}</dt>
          <dd className="mt-1 truncate font-medium">{c.account ?? '—'}</dd>
        </Card>
        <Card className="p-4">
          <dt className="text-xs text-muted-foreground">{t('Calls this month')}</dt>
          <dd className="mt-1 font-medium tabular">{c.monthlyCalls ? t('{used} of {limit}', { used: c.callsThisMonth, limit: c.monthlyCalls }) : c.callsThisMonth}</dd>
          {limitPct !== null && (
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
              <div className={cn('h-full rounded-full', limitPct >= 90 ? 'bg-critical' : 'bg-primary')} style={{ width: `${limitPct}%` }} />
            </div>
          )}
        </Card>
      </dl>

      <div className={cn('grid gap-5', !embedded && 'lg:grid-cols-[1fr_20rem]')}>
        <Card className="p-5">
          <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
            <Activity aria-hidden className="size-4 text-primary" /> {t('Activity')}
          </h2>
          {c.events.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('Nothing yet.')}</p>
          ) : (
            <ol className="space-y-3" aria-label={t('Activity')}>
              {c.events.map((e) => (
                <li key={e.id} className="flex items-start gap-2 text-sm" data-event={e.kind}>
                  {e.ok ? <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-success" /> : <XCircle aria-hidden className="mt-0.5 size-4 shrink-0 text-critical" />}
                  <div className="min-w-0">
                    <p>{t.maybe(e.summary)}</p>
                    <p className="text-xs text-muted-foreground">
                      {relativeTime(e.createdAt)}
                      {e.actor ? ` · ${e.actor}` : ''}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </Card>
        <aside className="space-y-3">
          <Card className="space-y-2 p-4">
            <h2 className="text-sm font-semibold">{t('Settings')}</h2>
            {settings.length === 0 && hints.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('Nothing saved.')}</p>
            ) : (
              <dl className="space-y-1.5 text-sm">
                {settings.map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">{fieldLabel(k)}</dt>
                    <dd className="truncate font-mono text-xs">{v}</dd>
                  </div>
                ))}
                {hints.map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">{fieldLabel(k)}</dt>
                    <dd className="font-mono text-xs">{v}</dd>
                  </div>
                ))}
              </dl>
            )}
          </Card>
          {c.usage.length > 0 && (
            <Card className="space-y-2 p-4">
              <h2 className="text-sm font-semibold">{t('Usage by month')}</h2>
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-xs text-muted-foreground">
                    <th className="text-start font-normal">{t('Month')}</th>
                    <th className="text-end font-normal">{t('Calls')}</th>
                    <th className="text-end font-normal">{t('Failed')}</th>
                  </tr>
                </thead>
                <tbody>
                  {c.usage.map((u) => (
                    <tr key={u.month}>
                      <td>{u.month}</td>
                      <td className="text-end tabular">{u.calls}</td>
                      <td className="text-end tabular">{u.failures}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}
        </aside>
      </div>
    </div>
  );
}
