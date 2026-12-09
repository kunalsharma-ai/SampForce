'use client';

import type { BillingMeterPeriod, BillingMeterRow, BillingRequestStatus, LimitPeriod, PaymentState } from '@dealflow/types';
import { Badge, cn } from '@dealflow/ui';
import type * as React from 'react';
import { band, formatDayTime, formatNumber, shareUsed } from '@/lib/billing-dashboard';
import { type Translator, useT } from '@/lib/i18n';

/** A titled section of the billing page, with an anchor for the section menu. */
export function Section({ id, title, description, icon, info, actions, children, ...rest }: { id: string; title: string; description?: string; icon?: React.ReactNode; info?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode } & React.HTMLAttributes<HTMLElement>) {
  return (
    <section id={id} aria-labelledby={`${id}-heading`} className="scroll-mt-28 space-y-4" {...rest}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-1.5">
            <h2 id={`${id}-heading`} className="flex items-center gap-2 text-lg font-semibold tracking-tight">
              {icon}
              <span>{title}</span>
            </h2>
            {info}
          </div>
          {description && <p className="max-w-3xl text-sm text-muted-foreground">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

export function Tile({ label, value, hint, tone = 'indigo', icon }: { label: string; value: React.ReactNode; hint?: React.ReactNode; tone?: 'emerald' | 'indigo' | 'sky' | 'amber' | 'rose'; icon?: React.ReactNode }) {
  return (
    <div className="bl-tile min-w-0 rounded-xl p-4" data-tone={tone}>
      <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {icon}
        <span className="truncate">{label}</span>
      </p>
      <p className="bl-tile-value mt-1 text-2xl font-semibold tabular">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** A labelled usage bar with the thresholds people are warned at (75%, 90%, 100%). */
export function UsageBar({ label, used, limit, className }: { label: string; used: number; limit: number | null; className?: string }) {
  const share = shareUsed(used, limit);
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={limit ?? undefined}
      aria-valuenow={used}
      aria-valuetext={limit === null ? `${formatNumber(used)}` : `${formatNumber(used)} / ${formatNumber(limit)}`}
      className={cn('bl-bar h-2 overflow-hidden rounded-full', className)}
      data-band={band(share)}
      data-unlimited={limit === null}
    >
      <span style={{ width: `${limit === null ? 100 : Math.max(share ?? 0, used > 0 ? 3 : 0)}%` }} />
    </div>
  );
}

export function periodWord(t: Translator, p: LimitPeriod): string {
  return p === 'day' ? t('per day') : p === 'week' ? t('per week') : p === 'month' ? t('per month') : t('in total');
}

export function resetWord(t: Translator, p: LimitPeriod): string {
  return p === 'day' ? t('Resets daily') : p === 'week' ? t('Resets weekly') : p === 'month' ? t('Resets monthly') : t('Never resets');
}

/** "4 of 10 left today" style numbers for one period of a meter. */
export function PeriodLine({ meter, p }: { meter: BillingMeterRow; p: BillingMeterPeriod }) {
  const t = useT();
  return (
    <div className="space-y-1.5" data-period={p.period}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-sm">
        <span className="font-medium">{p.limit === null ? t('Unlimited {period}', { period: periodWord(t, p.period) }) : t('{limit} {period}', { limit: formatNumber(p.limit), period: periodWord(t, p.period) })}</span>
        <span className="tabular text-muted-foreground">
          {t('{used} used', { used: formatNumber(p.used) })}
          {p.remaining !== null && <> · <span className={cn(p.remaining === 0 ? 'font-semibold text-critical' : 'text-foreground')}>{t('{remaining} left', { remaining: formatNumber(p.remaining) })}</span></>}
        </span>
      </div>
      <UsageBar label={t('{meter}, {period}', { meter: t.maybe(meter.label), period: periodWord(t, p.period) })} used={p.used} limit={p.limit} />
      <p className="text-xs text-muted-foreground">
        {resetWord(t, p.period)}
        {p.resetsAt && <> · {t('next reset {time}', { time: formatDayTime(p.resetsAt) })}</>}
        {' · '}
        {p.source === 'plan' ? t('set by your plan') : p.source === 'client' ? t('set for your organisation by Sampledge') : t('set for this workspace')}
      </p>
    </div>
  );
}

/** What happens when an allowance runs out, in plain words, from the meter's own numbers. */
export function atLimitText(t: Translator, m: BillingMeterRow): string {
  const p = [...m.periods].filter((x) => x.limit !== null).sort((a, b) => (a.remaining ?? 0) - (b.remaining ?? 0))[0];
  if (!p) return t('No limit: you can use this as much as you need.');
  if (m.key === 'seats') return t('When every seat is taken, nobody new can join until someone leaves or Sampledge adds seats. People already in keep working.');
  if (m.key === 'pipelines') return t('At the limit no new pipeline can be created. Existing pipelines and their deals keep working.');
  if (m.key === 'ai_credits') return t('When the month’s credits are used up, AI writing, summaries and agents pause until the first of next month. Everything else keeps working.');
  if (m.key === 'automation_runs') return t('When the month’s runs are used up, workflows stay saved but do not run until the first of next month.');
  if (p.period === 'total') return t('When the total allowance is used up, new {label} are refused until Sampledge raises it. What you already have stays and keeps working.', { label: t.maybe(m.label).toLowerCase() });
  return t('When the allowance {period} is used up, the button locks and new {label} are refused until the next reset. What you already have stays. Unused allowance does not carry over to the next period.', { period: periodWord(t, p.period), label: t.maybe(m.label).toLowerCase() });
}

export const REQUEST_TONE: Record<BillingRequestStatus, 'neutral' | 'primary' | 'accent' | 'success' | 'warning' | 'critical'> = {
  SUBMITTED: 'neutral',
  UNDER_REVIEW: 'primary',
  QUOTATION_SHARED: 'accent',
  AWAITING_CUSTOMER_APPROVAL: 'warning',
  PAYMENT_PENDING: 'warning',
  PAYMENT_RECEIVED: 'primary',
  APPROVED: 'primary',
  COMPLETED: 'success',
  REJECTED: 'critical',
  WITHDRAWN: 'neutral',
};

export const PAYMENT_TONE: Record<PaymentState, 'neutral' | 'primary' | 'accent' | 'success' | 'warning' | 'critical'> = {
  NOT_INITIATED: 'neutral',
  REQUESTED: 'warning',
  PENDING: 'warning',
  UNDER_VERIFICATION: 'accent',
  SUCCESSFUL: 'success',
  FAILED: 'critical',
  REFUNDED: 'neutral',
};

export function StatusBadge({ status }: { status: BillingRequestStatus }) {
  const t = useT();
  return <Badge tone={REQUEST_TONE[status]}>{requestStatusLabel(t, status)}</Badge>;
}

export function PaymentBadge({ status }: { status: PaymentState }) {
  const t = useT();
  return <Badge tone={PAYMENT_TONE[status]}>{paymentStateLabel(t, status)}</Badge>;
}

export function requestStatusLabel(t: Translator, s: BillingRequestStatus): string {
  const map: Record<BillingRequestStatus, string> = {
    SUBMITTED: t('Submitted'),
    UNDER_REVIEW: t('Under review'),
    QUOTATION_SHARED: t('Quotation shared'),
    AWAITING_CUSTOMER_APPROVAL: t('Awaiting your approval'),
    PAYMENT_PENDING: t('Payment pending'),
    PAYMENT_RECEIVED: t('Payment received'),
    APPROVED: t('Approved'),
    COMPLETED: t('Completed'),
    REJECTED: t('Rejected'),
    WITHDRAWN: t('Withdrawn'),
  };
  return map[s];
}

export function paymentStateLabel(t: Translator, s: PaymentState): string {
  const map: Record<PaymentState, string> = {
    NOT_INITIATED: t('Payment not initiated'),
    REQUESTED: t('Payment requested'),
    PENDING: t('Payment pending'),
    UNDER_VERIFICATION: t('Payment under verification'),
    SUCCESSFUL: t('Payment successful'),
    FAILED: t('Payment failed'),
    REFUNDED: t('Payment refunded'),
  };
  return map[s];
}
