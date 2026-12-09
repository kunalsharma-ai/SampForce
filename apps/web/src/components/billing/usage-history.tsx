'use client';

import type { BillingUsageHistory } from '@dealflow/types';
import { Button, cn, Input, Label, Skeleton } from '@dealflow/ui';
import { useMemo, useState } from 'react';
import { ErrorText } from '@/components/revenue/tabs';
import { formatDay, formatNumber, useUsageHistory } from '@/lib/billing-dashboard';
import { type Translator, useT } from '@/lib/i18n';

type Range = 'today' | '7d' | 'month' | 'prev' | 'custom';
const iso = (d: Date) => d.toISOString().slice(0, 10);

function rangeOf(r: Range, custom: { from: string; to: string }, now = new Date()): { from: string; to: string } {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  if (r === 'today') return { from: iso(today), to: iso(today) };
  if (r === '7d') return { from: iso(new Date(today.getTime() - 6 * 86_400_000)), to: iso(today) };
  if (r === 'month') return { from: iso(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1))), to: iso(today) };
  if (r === 'prev') return { from: iso(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1))), to: iso(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 0))) };
  return custom;
}

function rangeLabel(t: Translator, r: Range): string {
  return { today: t('Today'), '7d': t('Last 7 days'), month: t('This month'), prev: t('Previous month'), custom: t('Custom range') }[r];
}

/** Usage over a chosen range: totals per allowance and one daily bar chart each (small multiples, one scale per chart). */
export function UsageHistory() {
  const t = useT();
  const [range, setRange] = useState<Range>('month');
  const [custom, setCustom] = useState(() => rangeOf('7d', { from: '', to: '' }));
  const { from, to } = useMemo(() => rangeOf(range, custom), [range, custom]);
  const q = useUsageHistory(from, to);
  return (
    <div className="space-y-3" data-usage-history>
      <div className="flex flex-wrap items-end gap-2">
        <div role="group" aria-label={t('Usage period')} className="inline-flex flex-wrap gap-1 rounded-lg bg-muted/50 p-1">
          {(['today', '7d', 'month', 'prev', 'custom'] as Range[]).map((r) => (
            <Button key={r} type="button" size="sm" variant={range === r ? 'default' : 'ghost'} aria-pressed={range === r} onClick={() => setRange(r)}>
              {rangeLabel(t, r)}
            </Button>
          ))}
        </div>
        {range === 'custom' && (
          <div className="flex flex-wrap items-end gap-2">
            <div className="space-y-1">
              <Label htmlFor="uh-from">{t('From')}</Label>
              <Input id="uh-from" type="date" value={custom.from} max={custom.to} onChange={(e) => setCustom({ ...custom, from: e.target.value })} className="w-40" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="uh-to">{t('To')}</Label>
              <Input id="uh-to" type="date" value={custom.to} min={custom.from} onChange={(e) => setCustom({ ...custom, to: e.target.value })} className="w-40" />
            </div>
          </div>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        {t('{from} to {to}, by day (UTC).', { from: formatDay(`${from}T12:00:00Z`), to: formatDay(`${to}T12:00:00Z`) })}
      </p>
      {q.isPending ? <Skeleton className="h-40" /> : q.error ? <ErrorText error={q.error} /> : <Charts h={q.data} />}
    </div>
  );
}

function Charts({ h }: { h: BillingUsageHistory }) {
  const t = useT();
  if (!h.series.length) return <p className="text-sm text-muted-foreground">{t('Nothing is metered yet.')}</p>;
  return (
    <ul className="grid gap-3 md:grid-cols-2">
      {h.series.map((s) => (
        <li key={s.key} className="min-w-0 rounded-xl border border-border bg-surface p-4" data-history-meter={s.key}>
          <div className="flex items-baseline justify-between gap-2">
            <p className="font-medium">{t.maybe(s.label)}</p>
            <p className="text-2xl font-semibold tabular" data-history-total>{formatNumber(s.total)}</p>
          </div>
          <Bars days={h.days} values={s.daily} label={t.maybe(s.label)} />
        </li>
      ))}
    </ul>
  );
}

/** One series: daily bars on a shared baseline, a native tooltip per bar, and the same numbers as a table for screen readers. */
function Bars({ days, values, label }: { days: string[]; values: number[]; label: string }) {
  const t = useT();
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...values);
  const W = 600;
  const H = 120;
  const step = W / Math.max(1, days.length);
  const bar = Math.max(1, step - 2);
  return (
    <figure className="mt-3">
      <div className="relative">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-28 w-full" aria-hidden>
          <line x1={0} x2={W} y1={H - 0.5} y2={H - 0.5} className="stroke-border" strokeWidth={1} />
          {values.map((v, i) => {
            const hgt = v === 0 ? 0 : Math.max(3, (v / max) * (H - 8));
            return (
              <g key={days[i]} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
                <rect x={i * step} y={0} width={step} height={H} fill="transparent" />
                {hgt > 0 && <rect x={i * step + 1} y={H - hgt} width={bar} height={hgt} rx={Math.min(4, bar / 2)} className={cn('fill-primary', hover !== null && hover !== i && 'opacity-50')} />}
              </g>
            );
          })}
        </svg>
        {hover !== null && (
          <p className="pointer-events-none absolute -top-2 start-0 rounded-md border border-border bg-surface px-2 py-1 text-xs shadow-sm" role="status">
            {formatDay(`${days[hover]}T12:00:00Z`)}: <span className="font-semibold tabular">{formatNumber(values[hover]!)}</span>
          </p>
        )}
      </div>
      <figcaption className="mt-1 flex justify-between text-[11px] text-muted-foreground">
        <span>{formatDay(`${days[0]}T12:00:00Z`)}</span>
        <span>{t('Peak {value} a day', { value: formatNumber(Math.max(0, ...values)) })}</span>
        <span>{formatDay(`${days[days.length - 1]}T12:00:00Z`)}</span>
      </figcaption>
      <table className="sr-only">
        <caption>{label}</caption>
        <tbody>
          {days.map((d, i) => (
            <tr key={d}>
              <th scope="row">{d}</th>
              <td>{values[i]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
