'use client';

import type { BillingDashboard, BillingPlanOption } from '@dealflow/types';
import { Badge, Button, cn } from '@dealflow/ui';
import { ArrowUpRight, Gauge, Layers, Sparkles } from 'lucide-react';
import { formatMoney, formatNumber } from '@/lib/billing-dashboard';
import { useT } from '@/lib/i18n';
import { supportLabel } from './overview';
import type { RequestPreset } from './request-dialog';

/** Every plan the Console offers side by side, with the current one marked and suggested upgrades first. */
export function PlanComparison({ d, onRequest }: { d: BillingDashboard; onRequest: (p: RequestPreset) => void }) {
  const t = useT();
  const plans = d.plans;
  const lim = (n: number | null) => (n === null ? t('Unlimited') : formatNumber(n));
  const rows: [string, (p: BillingPlanOption) => string][] = [
    [t('Price'), (p) => (p.priceCents === null ? t('Priced for you') : `${formatMoney(p.priceCents, p.currency)} ${p.billingFrequency === 'YEAR' ? t('a year') : t('a month')}`)],
    [t('Features'), (p) => formatNumber(p.features.length)],
    [t('People (seats)'), (p) => lim(p.limits.maxUsers)],
    [t('Manager Workspaces'), (p) => lim(p.limits.maxManagerWorkspaces)],
    [t('Executive Workspaces'), (p) => lim(p.limits.maxExecutiveWorkspaces)],
    [t('Deal pipelines'), (p) => lim(p.limits.maxPipelines)],
    [t('AI credits a month'), (p) => formatNumber(p.limits.monthlyAiCredits)],
    [t('Automation runs a month'), (p) => lim(p.limits.automationRunsPerMonth)],
    [t('Support'), (p) => supportLabel(t, p.supportLevel)],
  ];
  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-3">
        <Action icon={<ArrowUpRight className="size-5" aria-hidden />} title={t('Upgrade your plan')} body={t('Move to a bigger plan. Sampledge sends a quotation; the new plan starts once the payment is verified.')} cta={t('Request an upgrade')} disabled={!d.canManage || plans.every((p) => p.current)} onClick={() => onRequest({ kind: 'UPGRADE_PLAN' })} />
        <Action icon={<Gauge className="size-5" aria-hidden />} title={t('Extend your limits')} body={t('Raise a daily, weekly or monthly limit, or add seats and workspaces, without changing plan.')} cta={t('Ask for a higher limit')} disabled={!d.canManage} onClick={() => onRequest({ kind: 'EXTEND_LIMIT' })} />
        <Action icon={<Sparkles className="size-5" aria-hidden />} title={t('Add features')} body={t('Turn on modules that are not in your plan for your company only.')} cta={t('Request features')} disabled={!d.canManage} onClick={() => onRequest({ kind: 'ADD_FEATURE' })} />
      </div>
      {plans.length > 0 && (
        <div className="relative overflow-x-auto rounded-xl border border-border bg-surface" data-plan-comparison>
          <table className="w-full min-w-[640px] text-sm">
            <caption className="sr-only">{t('Plan comparison')}</caption>
            <thead>
              <tr>
                <th scope="col" className="px-3 py-3 text-start text-xs font-medium text-muted-foreground">
                  <Layers className="me-1 inline size-4" aria-hidden />
                  {t('Compare plans')}
                </th>
                {plans.map((p) => (
                  <th key={p.code} scope="col" className={cn('px-3 py-3 text-start align-bottom', p.current && 'bg-primary/5')} data-plan-column={p.code}>
                    <span className="block font-semibold">{p.name}</span>
                    {p.current ? <Badge tone="primary">{t('Your plan')}</Badge> : p.suggested ? <Badge tone="accent">{t('Suggested upgrade')}</Badge> : null}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(([label, value]) => (
                <tr key={label} className="border-t border-border">
                  <th scope="row" className="px-3 py-2 text-start font-normal text-muted-foreground">{label}</th>
                  {plans.map((p) => (
                    <td key={p.code} className={cn('px-3 py-2 tabular', p.current && 'bg-primary/5 font-medium')}>
                      {value(p)}
                    </td>
                  ))}
                </tr>
              ))}
              <tr className="border-t border-border">
                <th scope="row" className="px-3 py-2 text-start font-normal text-muted-foreground">{t('New for you')}</th>
                {plans.map((p) => (
                  <td key={p.code} className={cn('px-3 py-2 text-xs text-muted-foreground', p.current && 'bg-primary/5')}>
                    {p.current ? '—' : p.adds.length ? t('{count} more features', { count: p.adds.length }) : t('No new features')}
                  </td>
                ))}
              </tr>
              {d.canManage && (
                <tr className="border-t border-border">
                  <td />
                  {plans.map((p) => (
                    <td key={p.code} className={cn('px-3 py-3', p.current && 'bg-primary/5')}>
                      {!p.current && (
                        <Button size="sm" variant={p.suggested ? 'default' : 'outline'} onClick={() => onRequest({ kind: 'UPGRADE_PLAN', planCode: p.code })}>
                          {t('Request {plan}', { plan: p.name })}
                        </Button>
                      )}
                    </td>
                  ))}
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Action({ icon, title, body, cta, onClick, disabled }: { icon: React.ReactNode; title: string; body: string; cta: string; onClick: () => void; disabled: boolean }) {
  return (
    <div className="bl-card flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-surface p-4">
      <span className="grid size-9 place-items-center rounded-lg bg-primary/10 text-primary">{icon}</span>
      <p className="font-medium">{title}</p>
      <p className="flex-1 text-sm text-muted-foreground">{body}</p>
      <Button size="sm" variant="outline" className="self-start" onClick={onClick} disabled={disabled}>
        {cta}
      </Button>
    </div>
  );
}
