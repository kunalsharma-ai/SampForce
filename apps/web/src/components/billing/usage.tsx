'use client';

import type { BillingDashboard, BillingMeterRow, WorkspaceAllocation } from '@dealflow/types';
import { Badge, Button } from '@dealflow/ui';
import { Building2, Lock, Users } from 'lucide-react';
import { formatDayTime, formatNumber } from '@/lib/billing-dashboard';
import { useT } from '@/lib/i18n';
import { atLimitText, PeriodLine, periodWord, UsageBar } from './parts';
import type { RequestPreset } from './request-dialog';

/** One card per allowance with every period it is limited on. */
export function UsageMeters({ meters, d, onRequest }: { meters: BillingMeterRow[]; d: BillingDashboard; onRequest: (p: RequestPreset) => void }) {
  const t = useT();
  if (!meters.length) return <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">{t('Nothing here is limited in your plan.')}</p>;
  return (
    <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3" data-billing-meters>
      {meters.map((m) => (
        <li key={m.key} className="bl-card min-w-0 space-y-3 rounded-xl border border-border bg-surface p-4" data-meter={m.key}>
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="font-medium">{t.maybe(m.label)}</p>
              <p className="text-xs text-muted-foreground">{t.maybe(m.description)}</p>
            </div>
            {m.blocked ? <Badge tone="critical">{t('Used up')}</Badge> : m.nearLimit ? <Badge tone="warning">{t('Nearly used')}</Badge> : <Badge tone="success">{t('Available')}</Badge>}
          </div>
          {m.periods.map((p) => (
            <PeriodLine key={p.period} meter={m} p={p} />
          ))}
          {m.blocked && m.unlocksAt && <p className="text-xs font-medium text-critical">{t('Unlocks {time}', { time: formatDayTime(m.unlocksAt) })}</p>}
          {m.upgrade.length > 0 && <p className="text-xs text-muted-foreground">{t('More in: {plans}', { plans: m.upgrade.join(', ') })}</p>}
          {d.canManage && m.periods.some((p) => p.limit !== null) && (
            <Button size="sm" variant="outline" onClick={() => onRequest({ kind: 'EXTEND_LIMIT', meter: m.key, period: m.periods.find((p) => p.limit !== null)!.period })}>
              {t('Ask for a higher limit')}
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Manager and Executive Workspace slots: allowed, created, left, and how many are active, off or locked. */
export function WorkspaceAllocationPanel({ d, onRequest }: { d: BillingDashboard; onRequest: (p: RequestPreset) => void }) {
  const t = useT();
  const w = d.workspaces;
  return (
    <div className="grid gap-3 md:grid-cols-2" data-billing-workspaces>
      <AllocationCard title={t('Manager Workspaces')} icon={<Building2 className="size-5" aria-hidden />} a={w.manager} kind="manager" />
      <AllocationCard title={t('Executive Workspaces')} icon={<Users className="size-5" aria-hidden />} a={w.executive} kind="executive" />
      <div className="rounded-xl border border-border bg-muted/30 p-4 text-sm md:col-span-2">
        <p className="font-medium">{t('Rules for creating workspaces')}</p>
        <ul className="mt-1 list-disc space-y-1 ps-5 text-muted-foreground">
          <li>{t('Every workspace that is not deleted counts against its slot, including switched-off and locked ones.')}</li>
          <li>{t('Once every slot is used, creating another one is refused until you delete one or Sampledge allows more.')}</li>
          {w.superCanCreateExecutives === false && <li>{t('Your Super Workspace cannot create Executive Workspaces itself; Manager Workspaces create them.')}</li>}
          <li>{t('Locked workspaces were blocked by Sampledge support; only they can lift the block.')}</li>
        </ul>
        {d.canManage && (
          <Button size="sm" className="mt-3" variant="outline" onClick={() => onRequest({ kind: 'ADD_WORKSPACES' })}>
            {t('Ask for more workspaces')}
          </Button>
        )}
      </div>
    </div>
  );
}

function AllocationCard({ title, icon, a, kind }: { title: string; icon: React.ReactNode; a: WorkspaceAllocation; kind: string }) {
  const t = useT();
  return (
    <div className="bl-card min-w-0 space-y-3 rounded-xl border border-border bg-surface p-4" data-allocation={kind}>
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-2 font-medium">
          {icon}
          {title}
        </p>
        <Badge tone="neutral">{a.source === 'client' ? t('Set for you by Sampledge') : t('From your plan')}</Badge>
      </div>
      <div className="grid grid-cols-3 gap-2 text-center">
        <Count label={t('Allocated')} value={a.allowed === null ? t('Unlimited') : formatNumber(a.allowed)} />
        <Count label={t('Created')} value={formatNumber(a.created)} />
        <Count label={t('Remaining')} value={a.remaining === null ? '∞' : formatNumber(a.remaining)} strong={a.remaining === 0} />
      </div>
      <UsageBar label={t('{title} in use', { title })} used={a.created} limit={a.allowed} />
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span>{t('{count} active', { count: formatNumber(a.active) })}</span>
        <span>{t('{count} switched off', { count: formatNumber(a.inactive) })}</span>
        <span className="inline-flex items-center gap-1">
          <Lock className="size-3" aria-hidden />
          {t('{count} locked', { count: formatNumber(a.locked) })}
        </span>
      </p>
    </div>
  );
}

function Count({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="rounded-lg bg-muted/40 p-2">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={strong ? 'text-xl font-semibold tabular text-critical' : 'text-xl font-semibold tabular'}>{value}</p>
    </div>
  );
}

/** One line per limited allowance: what happens when it runs out. */
export function AtTheLimit({ d }: { d: BillingDashboard }) {
  const t = useT();
  const limited = d.meters.filter((m) => m.periods.some((p) => p.limit !== null));
  return (
    <div className="space-y-3" data-billing-at-limit>
      <ul className="grid gap-2 md:grid-cols-2">
        {limited.map((m) => (
          <li key={m.key} className="rounded-xl border border-border bg-surface p-3 text-sm">
            <p className="font-medium">
              {t.maybe(m.label)}{' '}
              <span className="font-normal text-muted-foreground">
                ·{' '}
                {m.periods
                  .filter((p) => p.limit !== null)
                  .map((p) => `${formatNumber(p.limit!)} ${periodWord(t, p.period)}`)
                  .join(' · ')}
              </span>
            </p>
            <p className="mt-1 text-muted-foreground">{atLimitText(t, m)}</p>
          </li>
        ))}
        <li className="rounded-xl border border-border bg-surface p-3 text-sm">
          <p className="font-medium">{t('Manager and Executive Workspaces')}</p>
          <p className="mt-1 text-muted-foreground">{t('Once every slot is used, creating another one is refused until you delete one or Sampledge allows more.')}</p>
        </li>
      </ul>
      <div className="rounded-xl bg-muted/40 p-3 text-sm">
        <p className="font-medium">{t('Always true')}</p>
        <ul className="mt-1 list-disc space-y-1 ps-5 text-muted-foreground">
          <li>{t('Reaching a limit never deletes anything: your companies, contacts, campaigns and workflows stay.')}</li>
          <li>{t('You are warned on this page at 75%, 90% and 100% of each allowance.')}</li>
          <li>{t('Requests that fail are not counted against your allowance.')}</li>
          <li>{t('To go past a limit, ask Sampledge to raise it or upgrade your plan below. A raise applies as soon as it is approved.')}</li>
        </ul>
      </div>
    </div>
  );
}
