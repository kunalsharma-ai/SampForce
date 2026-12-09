'use client';

import { Badge, cn } from '@dealflow/ui';
import {
  EMAIL_INSIGHT_STATUS_HELP,
  EMAIL_INSIGHT_STATUS_LABELS,
  EMAIL_INSIGHT_STATUS_TONE,
  type EmailInsightStatus,
  type InsightTotals,
  type TrackedEmailRow,
} from '@dealflow/types';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useMemo } from 'react';
import { useT } from '@/lib/i18n';
import { fmtLocale } from '@/lib/i18n/locale';

/** Every filter Email Insights keeps in the address bar, so a view can be bookmarked and shared. */
export const FILTER_KEYS = ['from', 'to', 'sender', 'company', 'campaign', 'source', 'status', 'open', 'clicked', 'replied', 'bounce', 'delivery', 'reply', 'unsubscribed', 'spam', 'q', 'subject'] as const;
export type FilterKey = (typeof FILTER_KEYS)[number];

export function useInsightParams() {
  const params = useSearchParams();
  const router = useRouter();
  const get = useCallback((k: string) => params.get(k) ?? '', [params]);
  const set = useCallback(
    (changes: Record<string, string | null | undefined>) => {
      const next = new URLSearchParams(params.toString());
      for (const [k, v] of Object.entries(changes)) {
        if (v) next.set(k, v);
        else next.delete(k);
      }
      // Changing any filter starts the list again from its first page.
      if (!('page' in changes)) next.delete('page');
      router.replace(`?${next.toString()}`, { scroll: false });
    },
    [params, router],
  );
  /** The API query for the current filters plus extras; the viewer's time zone decides where days start. */
  const query = useCallback(
    (extra: Record<string, string | number | undefined> = {}, omit: FilterKey[] = []) => {
      const q = new URLSearchParams({ tz: String(-new Date().getTimezoneOffset()) });
      for (const k of FILTER_KEYS) if (!omit.includes(k) && params.get(k)) q.set(k, params.get(k)!);
      for (const [k, v] of Object.entries(extra)) if (v !== undefined && v !== '') q.set(k, String(v));
      return q.toString();
    },
    [params],
  );
  return { params, get, set, query };
}

const TONE: Record<'neutral' | 'info' | 'success' | 'warning' | 'danger', 'neutral' | 'primary' | 'success' | 'warning' | 'critical'> = {
  neutral: 'neutral',
  info: 'primary',
  success: 'success',
  warning: 'warning',
  danger: 'critical',
};

export function StatusBadge({ status, className }: { status: EmailInsightStatus; className?: string }) {
  const t = useT();
  return (
    <Badge tone={TONE[EMAIL_INSIGHT_STATUS_TONE[status]]} className={cn('whitespace-nowrap', className)} title={t.maybe(EMAIL_INSIGHT_STATUS_HELP[status])}>
      {t.maybe(EMAIL_INSIGHT_STATUS_LABELS[status])}
    </Badge>
  );
}

/** Date, time and time zone, as exact as the record allows. */
export function useDateTime() {
  return useMemo(() => {
    const full = new Intl.DateTimeFormat(fmtLocale(), { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', timeZoneName: 'short' });
    const short = new Intl.DateTimeFormat(fmtLocale(), { dateStyle: 'medium', timeStyle: 'short' });
    const day = new Intl.DateTimeFormat(fmtLocale(), { day: 'numeric', month: 'short' });
    return {
      full: (iso: string | null | undefined) => (iso ? full.format(new Date(iso)) : '—'),
      short: (iso: string | null | undefined) => (iso ? short.format(new Date(iso)) : '—'),
      day: (ymd: string) => day.format(new Date(`${ymd}T12:00:00`)),
    };
  }, []);
}

export const num = (n: number) => new Intl.NumberFormat(fmtLocale()).format(n);
export const pctText = (n: number) => `${new Intl.NumberFormat(fmtLocale(), { maximumFractionDigits: 1 }).format(n)}%`;
export const share = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0);

/** The open column of the brief: Opened / Not opened / Uncertain / Unknown. */
export function useOpenState() {
  const t = useT();
  return (r: TrackedEmailRow): { label: string; tone: 'success' | 'neutral' | 'warning' | 'muted' } => {
    if (r.openCount > 0 || r.clickCount > 0 || r.repliedAt) return { label: t('Opened'), tone: 'success' };
    if (r.delivery !== 'SENT' && r.delivery !== 'DELIVERED') return { label: '—', tone: 'muted' };
    if (r.untrackable) return { label: t('Not trackable'), tone: 'muted' };
    if (r.uncertainOpenCount > 0 || r.uncertainClickCount > 0) return { label: t('Uncertain'), tone: 'warning' };
    if (!r.trackOpens) return { label: t('Unknown'), tone: 'muted' };
    return { label: t('Not opened'), tone: 'neutral' };
  };
}

/** A headline number with what it is a share of. */
export function Kpi({ label, value, sub, tone = 'default', testId }: { label: string; value: string; sub?: string; tone?: 'default' | 'good' | 'bad' | 'warn'; testId?: string }) {
  return (
    <div className="rounded-lg border border-border bg-surface p-4" data-testid={testId}>
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      <div className={cn('mt-1 text-2xl font-semibold tabular-nums', tone === 'good' && 'text-success', tone === 'bad' && 'text-critical', tone === 'warn' && 'text-warning')}>{value}</div>
      {sub && <div className="mt-0.5 text-xs text-muted-foreground">{sub}</div>}
    </div>
  );
}

/** One horizontal bar split into its parts, with a legend: how a set of emails is divided. */
export function SplitBar({ parts, total, label }: { parts: { key: string; label: string; value: number; color: string }[]; total: number; label: string }) {
  const shown = parts.filter((p) => p.value > 0);
  return (
    <div>
      <div className="flex h-3 w-full overflow-hidden rounded-full bg-muted" role="img" aria-label={`${label}: ${shown.map((p) => `${p.label} ${p.value}`).join(', ')}`}>
        {shown.map((p) => (
          <div key={p.key} style={{ width: `${(p.value / Math.max(1, total)) * 100}%`, background: p.color }} title={`${p.label}: ${p.value}`} />
        ))}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {parts.map((p) => (
          <li key={p.key} className="flex items-center gap-1.5">
            <span aria-hidden className="inline-block size-2.5 rounded-full" style={{ background: p.color }} />
            {p.label} <span className="font-medium tabular-nums text-foreground">{num(p.value)}</span>
            <span className="tabular-nums">({pctText(share(p.value, total))})</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export const COLORS = {
  delivered: 'hsl(var(--chart-3))',
  accepted: 'hsl(var(--chart-6))',
  soft: 'hsl(var(--chart-4))',
  hard: 'hsl(var(--chart-5))',
  rejected: 'hsl(351 60% 32%)',
  failed: 'hsl(var(--muted-foreground))',
  pending: 'hsl(var(--border))',
  suppressed: 'hsl(271 60% 55%)',
  opened: 'hsl(var(--chart-1))',
  uncertain: 'hsl(var(--chart-4))',
  notOpened: 'hsl(var(--chart-6) / 0.35)',
  unknown: 'hsl(var(--border))',
  clicked: 'hsl(var(--chart-2))',
  replied: 'hsl(var(--chart-3))',
  bounced: 'hsl(var(--chart-5))',
};

/** The delivery split of a set of emails, every email in exactly one part. */
export function useDeliveryParts() {
  const t = useT();
  return (x: InsightTotals) => [
    { key: 'delivered', label: t('Delivered (confirmed)'), value: x.delivered, color: COLORS.delivered },
    { key: 'accepted', label: t('Accepted, no bounce yet'), value: x.acceptedNoEvidence, color: COLORS.accepted },
    { key: 'soft', label: t('Soft bounced'), value: x.softBounced, color: COLORS.soft },
    { key: 'hard', label: t('Hard bounced'), value: x.hardBounced, color: COLORS.hard },
    { key: 'rejected', label: t('Rejected'), value: x.rejected, color: COLORS.rejected },
    { key: 'failed', label: t('Failed'), value: x.failed, color: COLORS.failed },
    { key: 'suppressed', label: t('Suppressed'), value: x.suppressed, color: COLORS.suppressed },
    { key: 'pending', label: t('Pending'), value: x.pending, color: COLORS.pending },
  ];
}

/** The open split of the emails that reached someone. */
export function useOpenParts() {
  const t = useT();
  return (x: InsightTotals) => [
    { key: 'opened', label: t('Opened'), value: x.opened, color: COLORS.opened },
    { key: 'uncertain', label: t('Uncertain opens only'), value: x.openedUncertain, color: COLORS.uncertain },
    { key: 'not', label: t('Not opened'), value: x.notOpened, color: COLORS.notOpened },
    { key: 'unknown', label: t('Not tracked'), value: x.openUnknown, color: COLORS.unknown },
  ];
}

/** Quick filters as pill buttons, each with its count; picking the selected one again clears it. */
export function FilterChips({ param, options, label }: { param: string; label: string; options: { value: string; label: string; count?: number }[] }) {
  const { get, set } = useInsightParams();
  const current = get(param);
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label={label}>
      {options.map((o) => {
        const on = current === o.value;
        return (
          <button
            key={o.value || 'all'}
            type="button"
            aria-pressed={on}
            onClick={() => set({ [param]: on ? null : o.value || null })}
            className={cn('inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors', on ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-surface text-muted-foreground hover:text-foreground')}
          >
            {o.label}
            {o.count !== undefined && <span className="tabular-nums text-foreground">{num(o.count)}</span>}
          </button>
        );
      })}
    </div>
  );
}
