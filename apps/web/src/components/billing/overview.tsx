'use client';

import type { BillingDashboard } from '@dealflow/types';
import { Badge, Button, Card } from '@dealflow/ui';
import { AlertTriangle, ArrowUpRight, Building2, CalendarClock, CreditCard, Gauge, Layers, Sparkles, Users, Wallet } from 'lucide-react';
import { band, formatDay, formatMoney, formatNumber, shareUsed } from '@/lib/billing-dashboard';
import { type Translator, useT } from '@/lib/i18n';
import { periodWord, Tile } from './parts';
import type { RequestPreset } from './request-dialog';

const STATE_TONE: Record<string, 'success' | 'accent' | 'warning' | 'critical' | 'neutral'> = {
  ACTIVE: 'success',
  TRIAL: 'accent',
  PENDING: 'warning',
  PAYMENT_FAILED: 'critical',
  EXPIRED: 'critical',
  SUSPENDED: 'critical',
  CANCELLED: 'neutral',
};

export function stateLabel(t: Translator, s: string): string {
  const map: Record<string, string> = {
    ACTIVE: t('Active'),
    TRIAL: t('Trial'),
    PENDING: t('Pending payment'),
    PAYMENT_FAILED: t('Payment failed'),
    EXPIRED: t('Expired'),
    SUSPENDED: t('Suspended'),
    CANCELLED: t('Cancelled'),
  };
  return map[s] ?? s;
}

export function cycleLabel(t: Translator, d: BillingDashboard['subscription']): string {
  if (d.billingCycle === 'YEAR') return t('Annually');
  if (d.billingCycle === 'MONTH') return t('Monthly');
  return d.termMonths === 3 ? t('Quarterly') : t('Custom, every {months} months', { months: d.termMonths ?? 0 });
}

/** The top of the page: what was bought, how it stands and how much of it is in use. */
export function SubscriptionOverview({ d, onRequest }: { d: BillingDashboard; onRequest: (p: RequestPreset) => void }) {
  const t = useT();
  const s = d.subscription;
  const included = d.features.filter((f) => f.access === 'enabled' || f.access === 'granted').length;
  const ws = d.workspaces;
  const wsHint = (a: typeof ws.manager) => (a.allowed === null ? t('Unlimited') : t('{remaining} of {allowed} left', { remaining: formatNumber(a.remaining ?? 0), allowed: formatNumber(a.allowed) }));
  return (
    <Card className="bl-hero overflow-hidden border-0 p-5 sm:p-6" data-billing-overview>
      <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:justify-between">
        <div className="flex min-w-0 flex-1 gap-4">
          <span className="bl-medallion grid size-14 shrink-0 place-items-center rounded-2xl text-white">
            <CreditCard className="size-7" aria-hidden />
          </span>
          <div className="min-w-0 flex-1 space-y-2">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t('Your subscription')}</p>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-2xl font-semibold tracking-tight" data-plan-name>{s.planName}</h2>
              <Badge tone={STATE_TONE[s.state] ?? 'neutral'}>{stateLabel(t, s.state)}</Badge>
              {s.restricted && <Badge tone="critical">{t('Paid features paused')}</Badge>}
            </div>
            {s.description && <p className="max-w-xl text-sm text-muted-foreground">{t.maybe(s.description)}</p>}
            <dl className="grid grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] gap-x-6 gap-y-2 pt-1 text-sm">
              <Fact label={t('Plan value')} value={s.priceCents === null ? t('Priced for you') : formatMoney(s.priceCents, s.currency)} />
              <Fact label={t('Billing cycle')} value={cycleLabel(t, s)} />
              <Fact label={t('Customer ID')} value={d.organisation.customerNumber ?? '—'} />
              <Fact label={t('Activated')} value={formatDay(s.activatedAt)} />
              {s.trialEndsAt ? <Fact label={t('Trial ends')} value={formatDay(s.trialEndsAt)} /> : s.renewsAt ? <Fact label={t('Next renewal')} value={formatDay(s.renewsAt)} /> : <Fact label={t('Expires')} value={formatDay(s.expiresAt)} />}
              <Fact label={t('Support')} value={supportLabel(t, s.supportLevel)} />
            </dl>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-4 lg:flex-col lg:items-end">
          <UtilisationRing share={d.utilisation} />
          {d.canManage && (
            <div className="flex flex-wrap gap-2 lg:justify-end">
              <Button size="sm" onClick={() => onRequest({ kind: 'UPGRADE_PLAN' })}>
                <ArrowUpRight aria-hidden /> {t('Upgrade plan')}
              </Button>
              <Button size="sm" variant="outline" onClick={() => onRequest({ kind: 'EXTEND_LIMIT' })}>
                <Gauge aria-hidden /> {t('Extend limits')}
              </Button>
              <Button size="sm" variant="outline" onClick={() => onRequest({ kind: 'ADD_FEATURE' })}>
                <Sparkles aria-hidden /> {t('Request features')}
              </Button>
            </div>
          )}
        </div>
      </div>
      <div className="mt-6 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Tile tone="indigo" icon={<Building2 className="size-3.5" aria-hidden />} label={t('Manager Workspaces')} value={`${formatNumber(ws.manager.created)} / ${ws.manager.allowed === null ? '∞' : formatNumber(ws.manager.allowed)}`} hint={wsHint(ws.manager)} />
        <Tile tone="sky" icon={<Users className="size-3.5" aria-hidden />} label={t('Executive Workspaces')} value={`${formatNumber(ws.executive.created)} / ${ws.executive.allowed === null ? '∞' : formatNumber(ws.executive.allowed)}`} hint={wsHint(ws.executive)} />
        <Tile tone="emerald" icon={<Layers className="size-3.5" aria-hidden />} label={t('Active workspaces')} value={formatNumber(ws.activeTotal)} hint={t('Manager and Executive')} />
        <Tile tone="indigo" icon={<Sparkles className="size-3.5" aria-hidden />} label={t('Features included')} value={`${formatNumber(included)} / ${formatNumber(d.features.length)}`} hint={t('modules you can use')} />
        <Tile tone={d.outstanding.totalCents > 0 ? 'amber' : 'emerald'} icon={<Wallet className="size-3.5" aria-hidden />} label={t('Outstanding')} value={formatMoney(d.outstanding.totalCents, d.outstanding.currency)} hint={d.outstanding.nextDueAt ? t('due {date}', { date: formatDay(d.outstanding.nextDueAt) }) : t('Nothing to pay')} />
        <Tile tone={d.openRequests ? 'amber' : 'sky'} icon={<CalendarClock className="size-3.5" aria-hidden />} label={t('Open requests')} value={formatNumber(d.openRequests)} hint={t('with Sampledge')} />
      </div>
    </Card>
  );
}

function Fact({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="truncate text-xs text-muted-foreground">{label}</dt>
      <dd className="truncate font-medium">{value}</dd>
    </div>
  );
}

export function supportLabel(t: Translator, level: string | null): string {
  if (level === 'PRIORITY') return t('Priority');
  if (level === 'DEDICATED') return t('Dedicated');
  return t('Standard');
}

function UtilisationRing({ share }: { share: number | null }) {
  const t = useT();
  return (
    <div className="flex items-center gap-3">
      <div className="bl-ring relative grid size-20 place-items-center rounded-full" style={{ ['--share' as string]: share ?? 0 }} role="img" aria-label={share === null ? t('Nothing in your plan is limited') : t('Overall plan utilisation {share}%', { share })}>
        <span className="relative z-10 text-lg font-semibold tabular">{share === null ? '—' : `${share}%`}</span>
      </div>
      <div className="max-w-[9rem] text-xs text-muted-foreground">
        <p className="font-medium text-foreground">{t('Plan utilisation')}</p>
        <p>{t('Average share used across your limited allowances')}</p>
      </div>
    </div>
  );
}

/** Warnings at 75%, 90% and 100% of any allowance, and requests that need the client. */
export function UsageAlerts({ d, onRequest }: { d: BillingDashboard; onRequest: (p: RequestPreset) => void }) {
  const t = useT();
  const rows = d.meters.flatMap((m) =>
    m.periods
      .filter((p) => p.limit !== null)
      .map((p) => ({ m, p, share: shareUsed(p.used, p.limit) }))
      .filter((x) => band(x.share) !== 'ok'),
  );
  const ws = (['manager', 'executive'] as const).filter((k) => d.workspaces[k].allowed !== null && d.workspaces[k].remaining === 0);
  if (!rows.length && !ws.length) return null;
  rows.sort((a, b) => (b.share ?? 0) - (a.share ?? 0));
  return (
    <Card role="status" className="border-warning/40 p-4" data-billing-alerts>
      <p className="flex items-center gap-2 font-medium">
        <AlertTriangle className="size-4 text-warning" aria-hidden /> {t('Allowances running low')}
      </p>
      <ul className="mt-2 space-y-1.5 text-sm">
        {rows.slice(0, 6).map(({ m, p, share }) => (
          <li key={`${m.key}-${p.period}`} className="flex flex-wrap items-center justify-between gap-2" data-alert={m.key}>
            <span>
              {share! >= 100
                ? t('{meter}: all {limit} {period} used.', { meter: t.maybe(m.label), limit: formatNumber(p.limit!), period: periodWord(t, p.period) })
                : t('{meter}: {share}% of {limit} {period} used.', { meter: t.maybe(m.label), share: share!, limit: formatNumber(p.limit!), period: periodWord(t, p.period) })}{' '}
              {p.resetsAt && <span className="text-muted-foreground">{t('Resets {date}.', { date: formatDay(p.resetsAt) })}</span>}
            </span>
            {d.canManage && (
              <Button size="sm" variant="ghost" onClick={() => onRequest({ kind: 'EXTEND_LIMIT', meter: m.key, period: p.period })}>
                {t('Ask for more')}
              </Button>
            )}
          </li>
        ))}
        {ws.map((k) => (
          <li key={k} className="flex flex-wrap items-center justify-between gap-2">
            <span>{k === 'manager' ? t('Every Manager Workspace slot is in use.') : t('Every Executive Workspace slot is in use.')}</span>
            {d.canManage && (
              <Button size="sm" variant="ghost" onClick={() => onRequest({ kind: 'ADD_WORKSPACES' })}>
                {t('Ask for more')}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}
