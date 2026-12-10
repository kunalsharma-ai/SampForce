'use client';

import {
  type PulseCounts,
  WORK_DAY_STATE_LABEL,
  WORK_REPORT_STATUS_LABEL,
  type WorkDayState,
  type WorkPersonDay,
  type WorkReportStatus,
} from '@dealflow/types';
import { cn } from '@dealflow/ui';
import { Building2, CalendarClock, Mail, MapPin, Phone, Users } from 'lucide-react';
import Link from 'next/link';
import { UserAvatar } from '@/components/people/user-avatar';
import { useT } from '@/lib/i18n';
import { dateTimeOf, hoursOf } from '@/lib/workpulse';

/** The colours of a day's state, used on chips, card edges and the calendar. */
export const STATE_TONE: Record<WorkDayState, { chip: string; edge: string; dot: string }> = {
  SUBMITTED: { chip: 'bg-success/15 text-success', edge: 'before:bg-success', dot: 'bg-success' },
  REVIEWED: { chip: 'bg-[#2563eb]/15 text-[#1d4ed8] dark:text-[#93c5fd]', edge: 'before:bg-[#2563eb]', dot: 'bg-[#2563eb]' },
  IN_PROGRESS: { chip: 'bg-[#f59e0b]/20 text-[#92400e] dark:text-[#fcd34d]', edge: 'before:bg-[#f59e0b]', dot: 'bg-[#f59e0b]' },
  PENDING: { chip: 'bg-[#f97316]/15 text-[#9a3412] dark:text-[#fdba74]', edge: 'before:bg-[#f97316]', dot: 'bg-[#f97316]' },
  NOT_SUBMITTED: { chip: 'bg-critical/12 text-critical', edge: 'before:bg-critical', dot: 'bg-critical' },
  ON_LEAVE: { chip: 'bg-[#0ea5e9]/15 text-[#0369a1] dark:text-[#7dd3fc]', edge: 'before:bg-[#0ea5e9]', dot: 'bg-[#0ea5e9]' },
  DAY_OFF: { chip: 'bg-muted text-muted-foreground', edge: 'before:bg-border', dot: 'bg-muted-foreground/40' },
  NOT_SCHEDULED: { chip: 'bg-muted text-muted-foreground', edge: 'before:bg-border', dot: 'bg-muted-foreground/40' },
};

const STATUS_TONE: Record<WorkReportStatus, string> = {
  DRAFT: 'bg-muted text-muted-foreground',
  SUBMITTED: 'bg-success/15 text-success',
  UNDER_REVIEW: 'bg-[#7c3aed]/15 text-[#6d28d9] dark:text-[#c4b5fd]',
  CLARIFICATION_REQUIRED: 'bg-[#f97316]/15 text-[#9a3412] dark:text-[#fdba74]',
  AMENDMENT_SUBMITTED: 'bg-[#0ea5e9]/15 text-[#0369a1] dark:text-[#7dd3fc]',
  REVIEWED: 'bg-[#2563eb]/15 text-[#1d4ed8] dark:text-[#93c5fd]',
};

export function StateChip({ state, className }: { state: WorkDayState; className?: string }) {
  const t = useT();
  return (
    <span className={cn('inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold', STATE_TONE[state].chip, className)} data-state={state}>
      <span className={cn('size-1.5 rounded-full', STATE_TONE[state].dot)} aria-hidden />
      {t.maybe(WORK_DAY_STATE_LABEL[state])}
    </span>
  );
}

export function StatusChip({ status, className }: { status: WorkReportStatus; className?: string }) {
  const t = useT();
  return (
    <span className={cn('inline-flex h-6 shrink-0 items-center rounded-full px-2.5 text-xs font-semibold', STATUS_TONE[status], className)} data-report-status={status}>
      {t.maybe(WORK_REPORT_STATUS_LABEL[status])}
    </span>
  );
}

/** "2 h 15 min" in the reader's language. */
export function Duration({ minutes }: { minutes: number }) {
  const t = useT();
  const { h, m } = hoursOf(minutes);
  return <>{h ? t('{h} h {m} min', { h, m }) : t('{m} min', { m })}</>;
}

/** The small figures under a person: activities, calls, meetings, follow-ups. */
export function CountsLine({ counts, className }: { counts: PulseCounts; className?: string }) {
  const t = useT();
  const items = [
    { icon: CalendarClock, n: counts.activities, label: t('Activities') },
    { icon: Phone, n: counts.calls, label: t('Calls') },
    { icon: Users, n: counts.meetings, label: t('Meetings') },
    { icon: MapPin, n: counts.offsite, label: t.maybe('Off-site') },
    { icon: Mail, n: counts.emails, label: t('Emails') },
  ];
  return (
    <ul className={cn('flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground', className)}>
      {items.map(({ icon: Icon, n, label }) => (
        <li key={label} className="inline-flex items-center gap-1" title={label}>
          <Icon className="size-3.5" aria-hidden />
          <span className="tabular-nums font-medium text-foreground">{n}</span>
          <span className="sr-only sm:not-sr-only">{label}</span>
        </li>
      ))}
    </ul>
  );
}

/** One person's day as a card: photo, role, manager, today's state and figures. Opens the person's daily status. */
export function PersonDayCard({ d, href }: { d: WorkPersonDay; href: string }) {
  const t = useT();
  const p = d.person;
  return (
    <Link
      href={href}
      className={cn(
        'group relative flex flex-col gap-3 overflow-hidden rounded-2xl border border-border bg-surface p-4 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
        'before:absolute before:inset-y-0 before:start-0 before:w-1',
        STATE_TONE[d.state].edge,
      )}
      data-person-card={p.name}
      data-person-state={d.state}
    >
      <div className="flex items-start gap-3">
        <UserAvatar userId={p.id} name={p.name} className="size-11" />
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold group-hover:text-primary">{p.name}</p>
          <p className="truncate text-xs text-muted-foreground">{[p.designation, p.department].filter(Boolean).join(' · ') || t.maybe(p.level === 'MANAGER' ? 'Manager' : 'Executive')}</p>
          {p.managers.length > 0 && <p className="truncate text-xs text-muted-foreground">{t('Reports to {names}', { names: p.managers.map((m) => m.name).join(', ') })}</p>}
        </div>
        <StateChip state={d.state} />
      </div>
      <CountsLine counts={d.counts} />
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>
          {d.counts.pending > 0 ? t('{n} follow-ups pending', { n: d.counts.pending }) : d.exception?.note ? d.exception.note : d.counts.minutesRecorded > 0 ? <><Duration minutes={d.counts.minutesRecorded} /> {t('recorded')}</> : ' '}
        </span>
        <span>{d.submittedAt ? t('Submitted {when}', { when: dateTimeOf(d.submittedAt, t.formatLocale) }) : d.updatedAt ? t('Updated {when}', { when: dateTimeOf(d.updatedAt, t.formatLocale) }) : ''}</span>
      </div>
      {d.presence && (
        <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
          <Building2 className="size-3" aria-hidden />
          {t.maybe(PRESENCE_LABEL[d.presence] ?? d.presence)}
        </span>
      )}
    </Link>
  );
}

const PRESENCE_LABEL: Record<string, string> = {
  WORKING: 'Working',
  ON_BREAK: 'On a break',
  AWAY: 'Away',
  CHECKED_OUT: 'Checked out',
  AVAILABLE: 'Available',
};

/** A summary figure at the top of a page. */
export function Tile({ label, value, tone, hint, onClick, active }: { label: string; value: number | string; tone: string; hint?: string; onClick?: () => void; active?: boolean }) {
  const body = (
    <>
      <span className={cn('absolute -end-6 -top-6 size-20 rounded-full opacity-20 blur-xl', tone)} aria-hidden />
      <span className="block text-xs font-medium text-muted-foreground">{label}</span>
      <span className="mt-1 block text-2xl font-bold tabular-nums">{value}</span>
      {hint && <span className="block text-[11px] text-muted-foreground">{hint}</span>}
      <span className={cn('absolute inset-x-0 bottom-0 h-1', tone)} aria-hidden />
    </>
  );
  const cls = cn('relative overflow-hidden rounded-xl border border-border bg-surface p-3 text-start shadow-sm', active && 'ring-2 ring-primary');
  return onClick ? (
    <button type="button" className={cn(cls, 'transition hover:shadow-md')} onClick={onClick} aria-pressed={active} data-tile={label}>
      {body}
    </button>
  ) : (
    <div className={cls} data-tile={label}>
      {body}
    </div>
  );
}
