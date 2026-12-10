'use client';

import type { BillingDashboard } from '@dealflow/types';
import { ExternalLink, History, ScrollText } from 'lucide-react';
import { formatDay, formatDayTime, formatMoney } from '@/lib/billing-dashboard';
import { useT } from '@/lib/i18n';
import { cycleLabel, stateLabel, supportLabel } from './overview';

/** The plan's facts, the policies the Console wrote (never made up), the agreement link and every entitlement change. */
export function PlanTerms({ d }: { d: BillingDashboard }) {
  const t = useT();
  const s = d.subscription;
  const facts: [string, string][] = [
    [t('Plan'), s.planName],
    [t('Status'), stateLabel(t, s.state)],
    [t('Plan value'), s.priceCents === null ? t('Priced for you') : formatMoney(s.priceCents, s.currency)],
    [t('Billing cycle'), cycleLabel(t, s)],
    [t('Current period'), s.periodStart ? `${formatDay(s.periodStart)} – ${formatDay(s.renewsAt ?? s.expiresAt)}` : '—'],
    [t('Renews automatically'), s.cancelAtPeriodEnd ? t('No, ends at period end') : s.autoRenew ? t('Yes') : t('No')],
    [t('Seats'), String(s.seats)],
    [t('Grace period after the due date'), t('{days} days', { days: d.graceDays })],
    [t('Support'), supportLabel(t, s.supportLevel)],
  ];
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
      <div className="space-y-4">
        <div className="rounded-xl border border-border bg-surface p-4">
          <p className="font-medium">{t('Plan details')}</p>
          <dl className="mt-2 divide-y divide-border text-sm">
            {facts.map(([k, v]) => (
              <div key={k} className="flex justify-between gap-4 py-1.5">
                <dt className="text-muted-foreground">{k}</dt>
                <dd className="text-end font-medium">{v}</dd>
              </div>
            ))}
          </dl>
          {d.policies.agreementUrl && (
            <a href={d.policies.agreementUrl} target="_blank" rel="noreferrer" className="mt-3 inline-flex items-center gap-1 text-sm text-primary underline-offset-2 hover:underline" data-agreement-link>
              <ExternalLink className="size-4" aria-hidden /> {t('Open the subscription agreement')}
            </a>
          )}
        </div>
        <div className="rounded-xl border border-border bg-surface p-4" data-entitlement-history>
          <p className="flex items-center gap-2 font-medium">
            <History className="size-4" aria-hidden /> {t('Plan and entitlement history')}
          </p>
          {d.history.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">{t('No changes yet.')}</p>
          ) : (
            <ol className="mt-2 space-y-2 border-s border-border ps-4 text-sm">
              {d.history.map((h) => (
                <li key={h.id} className="relative">
                  <span className="absolute -start-[1.3rem] top-1.5 size-2 rounded-full bg-primary" aria-hidden />
                  <p className="text-xs text-muted-foreground">{formatDayTime(h.at)}</p>
                  <p className="font-medium">{h.fromPlan && h.toPlan && h.fromPlan !== h.toPlan ? t('{from} to {to}', { from: h.fromPlan, to: h.toPlan }) : t.maybe(h.kind)}</p>
                  {h.changes.length > 0 && (
                    <ul className="list-disc ps-4 text-muted-foreground">
                      {h.changes.map((c, i) => (
                        <li key={i}>{t.maybe(c)}</li>
                      ))}
                    </ul>
                  )}
                  {h.reason && <p className="text-xs text-muted-foreground">{h.reason}</p>}
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
      <div className="rounded-xl border border-border bg-surface p-4" data-billing-policies>
        <p className="flex items-center gap-2 font-medium">
          <ScrollText className="size-4" aria-hidden /> {t('Billing policies')}
        </p>
        {d.policies.sections.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">{t('Sampledge has not published billing policies for your account yet. Ask the billing team if you need them.')}</p>
        ) : (
          <div className="mt-2 space-y-2">
            {d.policies.sections.map((p) => (
              <details key={p.key} className="group rounded-lg border border-border px-3 py-2" data-policy={p.key}>
                <summary className="cursor-pointer text-sm font-medium">{t.maybe(p.title)}</summary>
                <p className="mt-2 whitespace-pre-line text-sm text-muted-foreground">{p.body}</p>
              </details>
            ))}
            {d.policies.updatedAt && <p className="text-xs text-muted-foreground">{t('Last updated {date}', { date: formatDay(d.policies.updatedAt) })}</p>}
          </div>
        )}
      </div>
    </div>
  );
}
