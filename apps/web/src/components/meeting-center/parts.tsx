'use client';

import { type ClientMeetingStatus, MEETING_KIND_LABELS, MEETING_STATUS_LABELS, type MeetingCenterRow, type MeetingKind } from '@dealflow/types';
import { cn } from '@dealflow/ui';
import { Briefcase, Handshake, Lightbulb, ListChecks, MessagesSquare, MonitorPlay, Repeat, Scale, Search, Sparkles, type LucideIcon } from 'lucide-react';
import { useMeetingOverview } from '@/lib/meeting-center';
import { useT } from '@/lib/i18n';
import { browserTimeZone, formatTimeIn } from '@/lib/zoned-time';

/** Colours of each meeting status, the same everywhere in Meetings (chips, dots, the calendar). */
export const STATUS_TONE: Record<ClientMeetingStatus, { chip: string; dot: string; bar: string; soft: string }> = {
  REQUESTED: { chip: 'bg-amber-500/15 text-amber-800 ring-amber-500/40 dark:text-amber-300', dot: 'bg-amber-500', bar: 'border-s-amber-500', soft: 'bg-amber-500/10 hover:bg-amber-500/20' },
  SCHEDULED: { chip: 'bg-indigo-500/15 text-indigo-800 ring-indigo-500/40 dark:text-indigo-300', dot: 'bg-indigo-500', bar: 'border-s-indigo-500', soft: 'bg-indigo-500/10 hover:bg-indigo-500/20' },
  CONFIRMED: { chip: 'bg-emerald-500/15 text-emerald-800 ring-emerald-500/40 dark:text-emerald-300', dot: 'bg-emerald-500', bar: 'border-s-emerald-500', soft: 'bg-emerald-500/10 hover:bg-emerald-500/20' },
  RESCHEDULED: { chip: 'bg-violet-500/15 text-violet-800 ring-violet-500/40 dark:text-violet-300', dot: 'bg-violet-500', bar: 'border-s-violet-500', soft: 'bg-violet-500/10 hover:bg-violet-500/20' },
  COMPLETED: { chip: 'bg-sky-500/15 text-sky-800 ring-sky-500/40 dark:text-sky-300', dot: 'bg-sky-500', bar: 'border-s-sky-500', soft: 'bg-sky-500/10 hover:bg-sky-500/20' },
  CANCELLED: { chip: 'bg-slate-500/15 text-slate-700 ring-slate-500/40 dark:text-slate-300', dot: 'bg-slate-400', bar: 'border-s-slate-400', soft: 'bg-slate-500/10 hover:bg-slate-500/20 line-through decoration-slate-400/60' },
  REJECTED: { chip: 'bg-rose-500/15 text-rose-800 ring-rose-500/40 dark:text-rose-300', dot: 'bg-rose-500', bar: 'border-s-rose-500', soft: 'bg-rose-500/10 hover:bg-rose-500/20 line-through decoration-rose-400/60' },
};

export const STATUS_ORDER: ClientMeetingStatus[] = ['REQUESTED', 'SCHEDULED', 'CONFIRMED', 'RESCHEDULED', 'COMPLETED', 'CANCELLED', 'REJECTED'];

export const KIND_ICON: Record<MeetingKind, LucideIcon> = {
  discovery: Search,
  business: Briefcase,
  requirements: ListChecks,
  demo: MonitorPlay,
  follow_up: Repeat,
  commercial: Scale,
  negotiation: Handshake,
  project: Lightbulb,
  review: MessagesSquare,
  other: Sparkles,
};

export function StatusBadge({ status, className }: { status: ClientMeetingStatus; className?: string }) {
  const t = useT();
  return <span className={cn('inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1', STATUS_TONE[status].chip, className)}>{t.maybe(MEETING_STATUS_LABELS[status])}</span>;
}

export function KindLabel({ kind }: { kind: MeetingKind }) {
  const t = useT();
  const Icon = KIND_ICON[kind];
  return (
    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
      <Icon className="size-3.5" aria-hidden /> {t.maybe(MEETING_KIND_LABELS[kind])}
    </span>
  );
}

/** The time zone Meetings shows times in: the organisation's meeting time zone (Client Workspace booking hours). */
export function useMeetingZone(): string {
  const o = useMeetingOverview();
  return o.data?.timeZone ?? browserTimeZone();
}

export function timeRange(m: Pick<MeetingCenterRow, 'startAt' | 'endAt'>, tz: string, locale: string): string {
  return `${formatTimeIn(m.startAt, tz, locale)} – ${formatTimeIn(m.endAt, tz, locale)}`;
}

export function durationLabel(m: Pick<MeetingCenterRow, 'startAt' | 'endAt'>): string {
  const mins = Math.round((new Date(m.endAt).getTime() - new Date(m.startAt).getTime()) / 60_000);
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  return mins % 60 ? `${h} h ${mins % 60} min` : `${h} h`;
}

/** Initials avatar for a company or person (company logos are not loaded in the calendar, to keep it quick). */
export function Monogram({ name, className }: { name: string; className?: string }) {
  const letters = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
  let hue = 0;
  for (const ch of name) hue = (hue * 31 + ch.charCodeAt(0)) % 360;
  return (
    <span aria-hidden className={cn('inline-flex size-9 shrink-0 items-center justify-center rounded-xl text-xs font-semibold text-white shadow-sm', className)} style={{ background: `linear-gradient(135deg, hsl(${hue} 70% 45%), hsl(${(hue + 40) % 360} 70% 38%))` }}>
      {letters || '•'}
    </span>
  );
}

export const isJoinable = (m: MeetingCenterRow) => !!m.meetingLink && ['SCHEDULED', 'CONFIRMED', 'RESCHEDULED'].includes(m.status) && new Date(m.endAt).getTime() > Date.now();
