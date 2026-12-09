'use client';

import { type BillingDashboard, type BillingFeatureRow, FEATURE_GROUPS } from '@dealflow/types';
import { Badge, Button, cn, Input } from '@dealflow/ui';
import { CheckCircle2, ChevronDown, ExternalLink, Lock, PauseCircle, PlusCircle, Search, ShieldOff } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useT } from '@/lib/i18n';
import { atLimitText, PeriodLine } from './parts';
import type { RequestPreset } from './request-dialog';

type Filter = 'included' | 'missing' | 'all';

/** Every feature the Console assigned (or did not), one card each, with its limits and what to do next. */
export function FeatureEntitlements({ d, onRequest }: { d: BillingDashboard; onRequest: (p: RequestPreset) => void }) {
  const t = useT();
  const [filter, setFilter] = useState<Filter>('included');
  const [q, setQ] = useState('');
  const has = (f: BillingFeatureRow) => f.access === 'enabled' || f.access === 'granted';
  const counts = { included: d.features.filter(has).length, missing: d.features.filter((f) => !has(f)).length, all: d.features.length };
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return d.features.filter((f) => (filter === 'all' ? true : filter === 'included' ? has(f) : !has(f)) && (!needle || `${t.maybe(f.label)} ${t.maybe(f.description)} ${f.label}`.toLowerCase().includes(needle)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d.features, filter, q, t]);
  const groups = FEATURE_GROUPS.map((g) => ({ g, items: shown.filter((f) => f.group === g) })).filter((x) => x.items.length);

  return (
    <div className="space-y-4" data-billing-features>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label={t('Which features to show')} className="inline-flex flex-wrap gap-1 rounded-lg bg-muted/60 p-1">
          {(['included', 'missing', 'all'] as const).map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={filter === k}
              onClick={() => setFilter(k)}
              className={cn('rounded-md px-3 py-1.5 text-sm font-medium transition-colors', filter === k ? 'bg-surface shadow-sm' : 'text-muted-foreground hover:text-foreground')}
            >
              {k === 'included' ? t('Features in your plan') : k === 'missing' ? t('Not in your plan') : t('All features')} <span className="tabular text-muted-foreground">({counts[k]})</span>
            </button>
          ))}
        </div>
        <label className="relative w-full sm:w-64">
          <span className="sr-only">{t('Search features')}</span>
          <Search className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search features')} className="ps-8" />
        </label>
      </div>
      {groups.length === 0 && <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">{t('No feature matches.')}</p>}
      {groups.map(({ g, items }) => (
        <div key={g} className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t.maybe(g)}</h3>
          <ul className="grid gap-3 md:grid-cols-2">
            {items.map((f) => (
              <FeatureCard key={f.key} f={f} d={d} onRequest={onRequest} />
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

function FeatureCard({ f, d, onRequest }: { f: BillingFeatureRow; d: BillingDashboard; onRequest: (p: RequestPreset) => void }) {
  const t = useT();
  const meters = d.meters.filter((m) => f.meters.includes(m.key));
  const included = f.access === 'enabled' || f.access === 'granted';
  const access = {
    enabled: { tone: 'success' as const, icon: <CheckCircle2 className="size-3.5" aria-hidden />, label: t('Enabled') },
    granted: { tone: 'accent' as const, icon: <PlusCircle className="size-3.5" aria-hidden />, label: t('Extra') },
    withheld: { tone: 'critical' as const, icon: <ShieldOff className="size-3.5" aria-hidden />, label: t('Restricted') },
    not_in_plan: { tone: 'neutral' as const, icon: <Lock className="size-3.5" aria-hidden />, label: t('Disabled') },
    paused: { tone: 'warning' as const, icon: <PauseCircle className="size-3.5" aria-hidden />, label: t('Paused') },
  }[f.access];
  const tightest = meters.flatMap((m) => m.periods.filter((p) => p.limit !== null).map((p) => ({ m, p }))).sort((a, b) => (a.p.remaining ?? 0) / (a.p.limit || 1) - (b.p.remaining ?? 0) / (b.p.limit || 1))[0];
  return (
    <li className="bl-card min-w-0 rounded-xl border border-border bg-surface p-4" data-feature={f.key} data-included={included ? 'yes' : 'no'} data-access={f.access}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium">{t.maybe(f.label)}</p>
          <p className="mt-0.5 text-sm text-muted-foreground">{t.maybe(f.description)}</p>
        </div>
        <Badge tone={access.tone} className="shrink-0">
          {access.icon}
          {access.label}
        </Badge>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        {f.access === 'enabled' && t('Included in your plan.')}
        {f.access === 'granted' && t('Not in your plan, added for your workspace by Sampledge.')}
        {f.access === 'withheld' && t('Your plan has it, but Sampledge switched it off for your organisation.')}
        {f.access === 'paused' && t('In your plan, paused until the subscription is paid.')}
        {f.access === 'not_in_plan' && (f.inPlans.length ? t('Included in: {plans}.', { plans: f.inPlans.join(', ') }) : t('Not offered in any plan now. Ask Sampledge.'))}
      </p>
      {tightest && included && (
        <div className="mt-3">
          <PeriodLine meter={tightest.m} p={tightest.p} />
        </div>
      )}
      <details className="group mt-3 rounded-lg bg-muted/30 px-3 py-2">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-medium">
          {t('Details, limits and how to use it')}
          <ChevronDown className="size-4 transition-transform group-open:rotate-180" aria-hidden />
        </summary>
        <div className="mt-3 space-y-3 text-sm">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('How to use it')}</p>
            <p className="mt-1">
              {included
                ? f.href
                  ? t('Open it from the menu, or go straight there:')
                  : t('It works inside the pages it belongs to; no separate page is needed.')
                : t('Not available to you now. Ask for it below and Sampledge will quote it.')}{' '}
              {included && f.href && (
                <Link href={f.href} className="inline-flex items-center gap-1 font-medium text-primary underline-offset-4 hover:underline">
                  {t('Open {feature}', { feature: t.maybe(f.label) })}
                  <ExternalLink className="size-3.5" aria-hidden />
                </Link>
              )}
            </p>
          </div>
          {meters.length > 0 ? (
            meters.map((m) => (
              <div key={m.key} className="space-y-2 rounded-md border border-border bg-surface p-3" data-meter={m.key}>
                <p className="font-medium">{t.maybe(m.label)}</p>
                {m.periods.map((p) => (
                  <PeriodLine key={p.period} meter={m} p={p} />
                ))}
                <p className="text-xs">
                  <span className="font-semibold">{t('At the limit:')}</span> {atLimitText(t, m)}
                </p>
              </div>
            ))
          ) : (
            <p className="text-muted-foreground">{included ? t('No usage limit applies to this feature.') : t('Usage limits apply once it is part of your plan.')}</p>
          )}
          {d.canManage && (
            <div className="flex flex-wrap gap-2 pt-1">
              {!included && (
                <Button size="sm" onClick={() => onRequest({ kind: 'ADD_FEATURE', feature: f.key })}>
                  {t('Request this feature')}
                </Button>
              )}
              {included && meters.length > 0 && (
                <Button size="sm" variant="outline" onClick={() => onRequest({ kind: 'EXTEND_LIMIT', meter: meters[0]!.key })}>
                  {t('Ask for a higher limit')}
                </Button>
              )}
            </div>
          )}
        </div>
      </details>
    </li>
  );
}
