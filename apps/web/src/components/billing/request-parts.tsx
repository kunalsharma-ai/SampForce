'use client';

import { billingRequestProgress, type BillingRequestEventRow, type BillingRequestStatus, type QuotationRow } from '@dealflow/types';
import { cn } from '@dealflow/ui';
import { Check } from 'lucide-react';
import { formatDay, formatDayTime, formatMoney, formatNumber } from '@/lib/billing-dashboard';
import { useT } from '@/lib/i18n';
import { periodWord, requestStatusLabel } from './parts';

/** The request's path from Submitted to Completed; a rejected or withdrawn request says so instead. Shared with the Console. */
export function RequestTracker({ status }: { status: BillingRequestStatus }) {
  const t = useT();
  if (status === 'REJECTED' || status === 'WITHDRAWN') {
    return (
      <p className="rounded-lg border border-border bg-muted/40 p-3 text-sm" data-request-tracker={status}>
        {status === 'REJECTED' ? t('Sampledge turned this request down. Nothing was changed or charged.') : t('This request was withdrawn. Nothing was changed or charged.')}
      </p>
    );
  }
  const steps = billingRequestProgress(status);
  return (
    <ol className="grid grid-cols-4 gap-y-3 sm:grid-cols-8" aria-label={t('Request progress')} data-request-tracker={status}>
      {steps.map((s, i) => (
        <li key={s.step} className="bl-step relative flex flex-col items-center gap-1 text-center" data-state={s.state} aria-current={s.state === 'current' ? 'step' : undefined}>
          {i > 0 && <span className="bl-line absolute end-1/2 top-3 -z-0 hidden h-0.5 w-full bg-border sm:block" aria-hidden />}
          <span className="bl-dot relative z-10 grid size-6 place-items-center rounded-full border-2 border-border bg-surface text-[10px] font-semibold">
            {s.state === 'done' ? <Check className="size-3.5" aria-hidden /> : i + 1}
          </span>
          <span className={cn('text-[11px] leading-tight', s.state === 'todo' ? 'text-muted-foreground' : 'font-medium')}>{requestStatusLabel(t, s.step)}</span>
        </li>
      ))}
    </ol>
  );
}

/** A quotation as the client sees it: lines, discount, tax, total, validity and what accepting changes. */
export function QuotationView({ q }: { q: QuotationRow }) {
  const t = useT();
  const c = q.changes;
  const changes: string[] = [];
  if (c.planCode) changes.push(t('Plan becomes {plan}', { plan: c.planCode }));
  if (c.interval) changes.push(c.interval === 'YEAR' ? t('Billed annually') : t('Billed monthly'));
  if (c.periodMonths) changes.push(t('Paid period of {months} months from the day it is applied', { months: c.periodMonths }));
  if (c.seats) changes.push(t('{count} seats', { count: formatNumber(c.seats) }));
  if (c.maxManagerWorkspaces !== undefined) changes.push(t('Manager Workspaces: {count}', { count: c.maxManagerWorkspaces === null ? t('Unlimited') : formatNumber(c.maxManagerWorkspaces) }));
  if (c.maxExecutiveWorkspaces !== undefined) changes.push(t('Executive Workspaces: {count}', { count: c.maxExecutiveWorkspaces === null ? t('Unlimited') : formatNumber(c.maxExecutiveWorkspaces) }));
  if (c.enableFeatures?.length) changes.push(t('Adds {count} features', { count: c.enableFeatures.length }));
  for (const l of c.limits ?? []) changes.push(t('{meter}: {limit} {period}', { meter: l.meter.replace(/_/g, ' '), limit: l.limit === null ? t('Unlimited') : formatNumber(l.limit), period: periodWord(t, l.period) }));
  return (
    <div className="space-y-3 rounded-xl border border-border bg-surface p-4" data-quotation={q.version}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-semibold">{t('Quotation, version {version}', { version: q.version })}</p>
        <p className="text-xs text-muted-foreground">{t('Shared {time} by {name} · valid until {date}', { time: formatDayTime(q.sharedAt), name: q.sharedBy, date: formatDay(q.validUntil) })}</p>
      </div>
      <div className="relative overflow-x-auto">
        <table className="w-full min-w-[420px] text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="py-1.5 text-start font-medium">{t('Item')}</th>
              <th scope="col" className="py-1.5 text-end font-medium">{t('Qty')}</th>
              <th scope="col" className="py-1.5 text-end font-medium">{t('Unit price')}</th>
              <th scope="col" className="py-1.5 text-end font-medium">{t('Amount')}</th>
            </tr>
          </thead>
          <tbody>
            {q.lines.map((l, i) => (
              <tr key={i} className="border-t border-border">
                <td className="py-1.5">{l.label}</td>
                <td className="py-1.5 text-end tabular">{formatNumber(l.quantity)}</td>
                <td className="py-1.5 text-end tabular">{formatMoney(l.unitCents, q.currency)}</td>
                <td className="py-1.5 text-end tabular">{formatMoney(l.quantity * l.unitCents, q.currency)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="text-sm">
            <Total label={t('Subtotal')} value={formatMoney(q.subtotalCents, q.currency)} />
            {q.discountCents > 0 && <Total label={t('Discount')} value={`− ${formatMoney(q.discountCents, q.currency)}`} />}
            {q.taxCents > 0 && <Total label={q.taxLabel ? t('{tax} ({rate}%)', { tax: q.taxLabel, rate: q.taxBasisPoints / 100 }) : t('Tax ({rate}%)', { rate: q.taxBasisPoints / 100 })} value={formatMoney(q.taxCents, q.currency)} />}
            <Total label={t('Total')} value={formatMoney(q.totalCents, q.currency)} strong />
          </tfoot>
        </table>
      </div>
      {changes.length > 0 && (
        <div className="text-sm">
          <p className="font-medium">{t('What changes once it is paid and approved')}</p>
          <ul className="mt-1 list-disc space-y-0.5 ps-5 text-muted-foreground" data-quotation-changes>
            {changes.map((x, i) => (
              <li key={i}>{x}</li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-xs text-muted-foreground">{t('Payment is due {days} days after you accept.', { days: q.paymentDueDays })}</p>
      {q.notes && <p className="whitespace-pre-line rounded-lg bg-muted/40 p-2.5 text-sm">{q.notes}</p>}
    </div>
  );
}

function Total({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <tr className={strong ? 'border-t border-border font-semibold' : ''}>
      <td colSpan={3} className="py-1 text-end text-muted-foreground">
        {label}
      </td>
      <td className="py-1 text-end tabular">{value}</td>
    </tr>
  );
}

/** Every step, message and payment on the request, newest last. Console notes show only in the Console. */
export function RequestTimeline({ events }: { events: BillingRequestEventRow[] }) {
  const t = useT();
  if (!events.length) return null;
  return (
    <ol className="space-y-2" aria-label={t('Request history')} data-request-timeline>
      {events.map((e) => (
        <li key={e.id} className={cn('rounded-lg border p-2.5 text-sm', e.internal ? 'border-warning/40 bg-warning/5' : e.authorKind === 'OPERATOR' ? 'border-primary/30 bg-primary/5' : 'border-border bg-surface')}>
          <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs text-muted-foreground">
            <span>
              <span className="font-medium text-foreground">{e.author}</span>
              {e.internal && <span className="ms-1">· {t('internal note')}</span>}
              {e.status && <span className="ms-1">· {requestStatusLabel(t, e.status)}</span>}
            </span>
            <time dateTime={e.createdAt}>{formatDayTime(e.createdAt)}</time>
          </p>
          {e.body && <p className="mt-1 whitespace-pre-line">{t.maybe(e.body)}</p>}
        </li>
      ))}
    </ol>
  );
}
