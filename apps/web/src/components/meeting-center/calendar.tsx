'use client';

import { CLIENT_MEETING_STATUSES, type ClientMeetingStatus, MEETING_STATUS_LABELS, type MeetingCalendarBusy, type MeetingCalendarExternal, type MeetingCalendarView, type MeetingCenterRow } from '@dealflow/types';
import { Button, cn, Dialog, DialogContent, DialogDescription, DialogTitle, Input } from '@dealflow/ui';
import { AlertTriangle, CalendarDays, CalendarRange, ChevronLeft, ChevronRight, Clock, ExternalLink, Link2, List, Loader2, Plus, Search, Users, Video } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';
import { Select } from '@/components/crm/select';
import { type MeetingFilters, useMeetingCalendar } from '@/lib/meeting-center';
import { useT } from '@/lib/i18n';
import { addDays, formatPlainDay, formatTimeIn, weekStart, zoned, zonedToIso } from '@/lib/zoned-time';
import { isJoinable, KindLabel, Monogram, STATUS_ORDER, STATUS_TONE, StatusBadge, timeRange, useMeetingZone } from './parts';

export type CalendarMode = 'year' | 'month' | 'week' | 'day' | 'agenda';
const MODES: { key: CalendarMode; label: string; icon: typeof CalendarDays }[] = [
  { key: 'year', label: 'Year', icon: CalendarRange },
  { key: 'month', label: 'Month', icon: CalendarDays },
  { key: 'week', label: 'Week', icon: CalendarDays },
  { key: 'day', label: 'Day', icon: Clock },
  { key: 'agenda', label: 'Agenda', icon: List },
];
const HOUR_PX = 56;

const monthStart = (day: string) => `${day.slice(0, 8)}01`;
const addMonths = (day: string, n: number) => {
  const [y, m] = day.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 10);
};

/**
 * The meeting calendar (ADR 0146): year, month, week, day and agenda views of the one meeting record, coloured by
 * status, with several meetings a day; events from the person's own Outlook/Google calendar and busy times from the
 * company calendar are shown too, so the whole day is in one place.
 */
export function MeetingCalendar({ onAdd, initialMode = 'month' }: { onAdd: (day: string, time?: string) => void; initialMode?: CalendarMode }) {
  const t = useT();
  const tz = useMeetingZone();
  const today = zoned(new Date(), tz).day;
  const [mode, setMode] = React.useState<CalendarMode>(initialMode);
  const [anchor, setAnchor] = React.useState(today);
  const [q, setQ] = React.useState('');
  const [status, setStatus] = React.useState<ClientMeetingStatus | ''>('');
  const [openDay, setOpenDay] = React.useState<string | null>(null);
  const debounced = useDebounced(q, 300);
  const filters: MeetingFilters = { q: debounced.trim() || undefined, status };

  const range = rangeOf(mode, anchor);
  const from = zonedToIso(range.from, '00:00', tz);
  const to = zonedToIso(range.to, '00:00', tz);
  const cal = useMeetingCalendar(from, to, filters);
  const byDay = React.useMemo(() => groupByDay(cal.data, tz), [cal.data, tz]);

  const step = (dir: 1 | -1) => {
    if (mode === 'year') setAnchor(addMonths(anchor, 12 * dir));
    else if (mode === 'month') setAnchor(addMonths(monthStart(anchor), dir));
    else if (mode === 'week') setAnchor(addDays(anchor, 7 * dir));
    else if (mode === 'day') setAnchor(addDays(anchor, dir));
    else setAnchor(addDays(anchor, 30 * dir));
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-surface/80 p-2 shadow-sm backdrop-blur">
        <div className="inline-flex rounded-xl bg-muted p-1" role="tablist" aria-label={t('Calendar view')}>
          {MODES.map((v) => (
            <button key={v.key} role="tab" aria-selected={mode === v.key} onClick={() => setMode(v.key)} className={cn('inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition', mode === v.key ? 'bg-surface text-foreground shadow' : 'text-muted-foreground hover:text-foreground')}>
              <v.icon className="size-4" aria-hidden /> {t.maybe(v.label)}
            </button>
          ))}
        </div>
        <div className="inline-flex items-center rounded-xl border border-border">
          <Button variant="ghost" size="icon" onClick={() => step(-1)} aria-label={t('Previous')}>
            <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden />
          </Button>
          <Button variant="ghost" onClick={() => setAnchor(today)}>
            {t('Today')}
          </Button>
          <Button variant="ghost" size="icon" onClick={() => step(1)} aria-label={t('Next')}>
            <ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
          </Button>
        </div>
        <h2 className="min-w-[10rem] text-lg font-semibold" aria-live="polite">
          {titleOf(mode, anchor, range, t.formatLocale)}
        </h2>
        {cal.isFetching && <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden />}
        <div className="ms-auto flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input aria-label={t('Search meetings')} placeholder={t('Company, title or MTG number')} value={q} onChange={(e) => setQ(e.target.value)} className="h-9 w-56 ps-8" />
          </div>
          <Select aria-label={t('Status')} value={status} onChange={(e) => setStatus(e.target.value as ClientMeetingStatus | '')} className="h-9 w-44">
            <option value="">{t('Every status')}</option>
            {CLIENT_MEETING_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t.maybe(MEETING_STATUS_LABELS[s])}
              </option>
            ))}
          </Select>
          <Button onClick={() => onAdd(mode === 'day' || mode === 'week' ? anchor : today)}>
            <Plus className="size-4" aria-hidden /> {t('Add meeting')}
          </Button>
        </div>
      </div>
      <Legend />
      {cal.data?.sampconnect.connected && cal.data.sampconnect.error && (
        <p className="flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-900 dark:text-amber-200">
          <AlertTriangle className="size-4" aria-hidden /> {t('Could not read SampConnect: {error}. Showing the busy times read last.', { error: cal.data.sampconnect.error })}
        </p>
      )}
      {cal.isError ? (
        <p className="rounded-xl border border-critical/40 bg-critical/5 p-4 text-sm">{t('Could not load the calendar. Refresh to try again.')}</p>
      ) : mode === 'year' ? (
        <YearView year={anchor.slice(0, 4)} byDay={byDay} today={today} onPick={(d) => setOpenDay(d)} onMonth={(d) => { setAnchor(d); setMode('month'); }} />
      ) : mode === 'month' ? (
        <MonthView anchor={anchor} byDay={byDay} today={today} tz={tz} onPick={(d) => setOpenDay(d)} onAdd={onAdd} />
      ) : mode === 'week' || mode === 'day' ? (
        <TimeGrid days={mode === 'week' ? Array.from({ length: 7 }, (_, i) => addDays(range.from, i)) : [anchor]} byDay={byDay} today={today} tz={tz} onAdd={onAdd} onPickDay={(d) => setOpenDay(d)} />
      ) : (
        <AgendaView byDay={byDay} from={range.from} days={30} today={today} tz={tz} onPick={(d) => setOpenDay(d)} />
      )}
      {openDay && <DayPanel day={openDay} tz={tz} data={byDay.get(openDay)} onClose={() => setOpenDay(null)} onAdd={(time) => { setOpenDay(null); onAdd(openDay, time); }} />}
    </div>
  );
}

interface DayBucket {
  meetings: MeetingCenterRow[];
  external: MeetingCalendarExternal[];
  busy: MeetingCalendarBusy[];
}

function groupByDay(data: MeetingCalendarView | undefined, tz: string): Map<string, DayBucket> {
  const out = new Map<string, DayBucket>();
  const at = (day: string) => {
    let b = out.get(day);
    if (!b) out.set(day, (b = { meetings: [], external: [], busy: [] }));
    return b;
  };
  for (const m of data?.meetings ?? []) at(zoned(m.startAt, tz).day).meetings.push(m);
  for (const e of data?.external ?? []) at(zoned(e.startAt, tz).day).external.push(e);
  for (const b of data?.busy ?? []) at(zoned(b.startAt, tz).day).busy.push(b);
  return out;
}

function rangeOf(mode: CalendarMode, anchor: string): { from: string; to: string } {
  if (mode === 'year') return { from: `${anchor.slice(0, 4)}-01-01`, to: `${Number(anchor.slice(0, 4)) + 1}-01-01` };
  if (mode === 'month') {
    const first = monthStart(anchor);
    const from = weekStart(first);
    return { from, to: addDays(from, 42) };
  }
  if (mode === 'week') {
    const from = weekStart(anchor);
    return { from, to: addDays(from, 7) };
  }
  if (mode === 'day') return { from: anchor, to: addDays(anchor, 1) };
  return { from: anchor, to: addDays(anchor, 30) };
}

function titleOf(mode: CalendarMode, anchor: string, range: { from: string; to: string }, locale: string): string {
  if (mode === 'year') return anchor.slice(0, 4);
  if (mode === 'month') return formatPlainDay(monthStart(anchor), locale, { month: 'long', year: 'numeric' });
  if (mode === 'day') return formatPlainDay(anchor, locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  return `${formatPlainDay(range.from, locale, { day: 'numeric', month: 'short' })} – ${formatPlainDay(addDays(range.to, -1), locale, { day: 'numeric', month: 'short', year: 'numeric' })}`;
}

function Legend() {
  const t = useT();
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {STATUS_ORDER.map((s) => (
        <span key={s} className="inline-flex items-center gap-1.5">
          <span className={cn('size-2.5 rounded-full', STATUS_TONE[s].dot)} aria-hidden /> {t.maybe(MEETING_STATUS_LABELS[s])}
        </span>
      ))}
      <span className="inline-flex items-center gap-1.5">
        <span className="size-2.5 rounded-full bg-slate-300 ring-1 ring-slate-400 dark:bg-slate-600" aria-hidden /> {t('Your own calendar / busy')}
      </span>
    </div>
  );
}

const WEEKDAY_DAYS = Array.from({ length: 7 }, (_, i) => addDays('2026-01-05', i)); // a Monday

function YearView({ year, byDay, today, onPick, onMonth }: { year: string; byDay: Map<string, DayBucket>; today: string; onPick: (d: string) => void; onMonth: (d: string) => void }) {
  const t = useT();
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {Array.from({ length: 12 }, (_, i) => {
        const first = `${year}-${String(i + 1).padStart(2, '0')}-01`;
        const start = weekStart(first);
        let total = 0;
        const cells = Array.from({ length: 42 }, (_, k) => addDays(start, k));
        for (const d of cells) if (d.slice(0, 7) === first.slice(0, 7)) total += byDay.get(d)?.meetings.length ?? 0;
        return (
          <section key={first} className="rounded-2xl border border-border bg-surface p-3 shadow-sm transition hover:shadow-md">
            <button type="button" onClick={() => onMonth(first)} className="mb-2 flex w-full items-center justify-between text-start">
              <span className="font-semibold">{formatPlainDay(first, t.formatLocale, { month: 'long' })}</span>
              <span className={cn('rounded-full px-2 py-0.5 text-xs', total ? 'bg-primary/10 font-semibold text-primary' : 'text-muted-foreground')}>{t.plural('count.meetings', total)}</span>
            </button>
            <div className="grid grid-cols-7 gap-0.5 text-center text-[10px] text-muted-foreground">
              {WEEKDAY_DAYS.map((d) => (
                <span key={d}>{formatPlainDay(d, t.formatLocale, { weekday: 'narrow' })}</span>
              ))}
            </div>
            <div className="mt-1 grid grid-cols-7 gap-0.5">
              {cells.map((d) => {
                const inMonth = d.slice(0, 7) === first.slice(0, 7);
                const list = byDay.get(d)?.meetings ?? [];
                const n = list.length;
                const top = list.find((m) => m.status === 'REQUESTED') ?? list[0];
                return (
                  <button
                    key={d}
                    type="button"
                    disabled={!inMonth}
                    onClick={() => onPick(d)}
                    aria-label={n ? t('{day}, meetings: {count}', { day: formatPlainDay(d, t.formatLocale, { day: 'numeric', month: 'long' }), count: n }) : formatPlainDay(d, t.formatLocale, { day: 'numeric', month: 'long' })}
                    className={cn(
                      'relative aspect-square rounded-md text-[11px] transition',
                      !inMonth && 'invisible',
                      n ? 'font-semibold text-white shadow-sm' : 'hover:bg-muted',
                      n && top ? STATUS_TONE[top.status].dot : '',
                      n > 2 && 'ring-2 ring-offset-1 ring-offset-surface ring-fuchsia-400',
                      d === today && !n && 'ring-2 ring-primary',
                      d === today && n && 'outline outline-2 outline-offset-1 outline-primary',
                    )}
                  >
                    {Number(d.slice(8))}
                    {n > 1 && <span className="absolute -end-1 -top-1 min-w-4 rounded-full bg-foreground px-1 text-[9px] leading-4 text-background">{n}</span>}
                  </button>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function MonthView({ anchor, byDay, today, tz, onPick, onAdd }: { anchor: string; byDay: Map<string, DayBucket>; today: string; tz: string; onPick: (d: string) => void; onAdd: (d: string) => void }) {
  const t = useT();
  const first = monthStart(anchor);
  const start = weekStart(first);
  const cells = Array.from({ length: 42 }, (_, k) => addDays(start, k));
  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-surface shadow-sm">
      <div className="grid grid-cols-7 border-b border-border bg-muted/50 text-center text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {WEEKDAY_DAYS.map((d) => (
          <div key={d} className="py-2">
            {formatPlainDay(d, t.formatLocale, { weekday: 'short' })}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {cells.map((d) => {
          const b = byDay.get(d);
          const list = b?.meetings ?? [];
          const inMonth = d.slice(0, 7) === first.slice(0, 7);
          const other = (b?.external.length ?? 0) + (b?.busy.length ?? 0);
          return (
            <div key={d} className={cn('group relative min-h-[7.5rem] border-b border-e border-border p-1.5 transition', !inMonth && 'bg-muted/30 text-muted-foreground', d === today && 'bg-primary/5')}>
              <div className="flex items-center justify-between">
                <button type="button" onClick={() => onPick(d)} className={cn('inline-flex size-7 items-center justify-center rounded-full text-sm', d === today ? 'bg-primary font-bold text-primary-foreground shadow' : 'hover:bg-muted')} aria-label={t('Open {day}', { day: formatPlainDay(d, t.formatLocale, { weekday: 'long', day: 'numeric', month: 'long' }) })}>
                  {Number(d.slice(8))}
                </button>
                {list.length > 0 && <span className="rounded-full bg-gradient-to-r from-indigo-500 to-fuchsia-500 px-2 text-[11px] font-semibold text-white shadow-sm">{list.length}</span>}
                <button type="button" onClick={() => onAdd(d)} className="invisible rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground group-hover:visible focus-visible:visible" aria-label={t('Add a meeting on {day}', { day: formatPlainDay(d, t.formatLocale, { day: 'numeric', month: 'long' }) })}>
                  <Plus className="size-3.5" aria-hidden />
                </button>
              </div>
              <div className="mt-1 space-y-1">
                {list.slice(0, 3).map((m) => (
                  <button key={m.id} type="button" onClick={() => onPick(d)} className={cn('block w-full truncate rounded-md border-s-4 px-1.5 py-0.5 text-start text-[11px] leading-tight', STATUS_TONE[m.status].bar, STATUS_TONE[m.status].soft)} title={`${timeRange(m, tz, t.formatLocale)} · ${m.company?.name ?? ''} · ${m.title}`}>
                    <span className="font-semibold">{formatTimeIn(m.startAt, tz, t.formatLocale)}</span> {m.company?.name ?? m.title}
                  </button>
                ))}
                {list.length > 3 && (
                  <button type="button" onClick={() => onPick(d)} className="text-[11px] font-medium text-primary hover:underline">
                    {t('+{count} more', { count: list.length - 3 })}
                  </button>
                )}
                {other > 0 && list.length < 3 && <p className="truncate text-[10px] text-muted-foreground">{t.plural('count.otherEvents', other)}</p>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface Placed {
  key: string;
  top: number;
  height: number;
  lane: number;
  lanes: number;
  item: { kind: 'meeting'; m: MeetingCenterRow } | { kind: 'external'; e: MeetingCalendarExternal } | { kind: 'busy'; b: MeetingCalendarBusy };
}

/** Lays out the day's items side by side where they overlap, so two or three meetings at once all stay visible. */
function place(b: DayBucket | undefined, tz: string, startHour: number): Placed[] {
  if (!b) return [];
  const items = [
    ...b.meetings.map((m) => ({ key: m.id, s: m.startAt, e: m.endAt, item: { kind: 'meeting' as const, m } })),
    ...b.external.map((e) => ({ key: `x${e.id}`, s: e.startAt, e: e.endAt, item: { kind: 'external' as const, e } })),
    ...b.busy.filter((x) => !x.allDay).map((x) => ({ key: `b${x.id}`, s: x.startAt, e: x.endAt, item: { kind: 'busy' as const, b: x } })),
  ]
    .map((x) => {
      const s = zoned(x.s, tz).minutes;
      const e = Math.max(s + 20, zoned(x.e, tz).day === zoned(x.s, tz).day ? zoned(x.e, tz).minutes : 24 * 60);
      return { ...x, sm: s, em: e };
    })
    .sort((a, b2) => a.sm - b2.sm || b2.em - a.em);
  const out: Placed[] = [];
  let group: Placed[] = [];
  let groupEnd = -1;
  let lanesEnd: number[] = [];
  const close = () => {
    for (const p of group) p.lanes = Math.max(1, lanesEnd.length);
    group = [];
    lanesEnd = [];
  };
  for (const x of items) {
    if (group.length && x.sm >= groupEnd) close();
    let lane = lanesEnd.findIndex((end) => end <= x.sm);
    if (lane === -1) {
      lane = lanesEnd.length;
      lanesEnd.push(x.em);
    } else lanesEnd[lane] = x.em;
    groupEnd = group.length ? Math.max(groupEnd, x.em) : x.em;
    const p: Placed = { key: x.key, top: ((x.sm - startHour * 60) / 60) * HOUR_PX, height: Math.max(22, ((x.em - x.sm) / 60) * HOUR_PX - 2), lane, lanes: 1, item: x.item };
    group.push(p);
    out.push(p);
  }
  close();
  return out;
}

function TimeGrid({ days, byDay, today, tz, onAdd, onPickDay }: { days: string[]; byDay: Map<string, DayBucket>; today: string; tz: string; onAdd: (d: string, time?: string) => void; onPickDay: (d: string) => void }) {
  const t = useT();
  const all = days.flatMap((d) => byDay.get(d)?.meetings ?? []);
  const earliest = Math.min(8, ...all.map((m) => Math.floor(zoned(m.startAt, tz).minutes / 60)));
  const latest = Math.max(20, ...all.map((m) => Math.ceil(zoned(m.endAt, tz).minutes / 60)));
  const hours = Array.from({ length: Math.min(24, latest) - earliest }, (_, i) => earliest + i);
  const now = zoned(new Date(), tz);
  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-surface shadow-sm">
      <div className="grid border-b border-border bg-muted/50" style={{ gridTemplateColumns: `4rem repeat(${days.length}, minmax(0, 1fr))` }}>
        <div />
        {days.map((d) => {
          const n = byDay.get(d)?.meetings.length ?? 0;
          return (
            <button key={d} type="button" onClick={() => onPickDay(d)} className={cn('flex flex-col items-center gap-0.5 py-2 text-sm hover:bg-muted', d === today && 'text-primary')}>
              <span className="text-xs uppercase tracking-wide text-muted-foreground">{formatPlainDay(d, t.formatLocale, { weekday: 'short' })}</span>
              <span className={cn('inline-flex size-8 items-center justify-center rounded-full text-base font-semibold', d === today && 'bg-primary text-primary-foreground')}>{Number(d.slice(8))}</span>
              {n > 0 && <span className="text-[10px] text-muted-foreground">{t.plural('count.meetings', n)}</span>}
            </button>
          );
        })}
      </div>
      <div className="relative grid max-h-[70vh] overflow-y-auto" style={{ gridTemplateColumns: `4rem repeat(${days.length}, minmax(0, 1fr))` }}>
        <div>
          {hours.map((h) => (
            <div key={h} className="relative border-b border-border text-end text-[11px] text-muted-foreground" style={{ height: HOUR_PX }}>
              <span className="absolute -top-2 end-2 bg-surface px-1">{String(h).padStart(2, '0')}:00</span>
            </div>
          ))}
        </div>
        {days.map((d) => (
          <div key={d} className={cn('relative border-s border-border', d === today && 'bg-primary/[0.03]')}>
            {hours.map((h) => (
              <button key={h} type="button" onClick={() => onAdd(d, `${String(h).padStart(2, '0')}:00`)} className="block w-full border-b border-dashed border-border/70 hover:bg-primary/5" style={{ height: HOUR_PX }} aria-label={t('Add a meeting on {day} at {time}', { day: formatPlainDay(d, t.formatLocale, { day: 'numeric', month: 'short' }), time: `${String(h).padStart(2, '0')}:00` })} />
            ))}
            {d === today && now.minutes / 60 >= earliest && now.minutes / 60 <= hours.length + earliest && (
              <div className="pointer-events-none absolute inset-x-0 z-20 border-t-2 border-rose-500" style={{ top: ((now.minutes - earliest * 60) / 60) * HOUR_PX }}>
                <span className="absolute -start-1 -top-1.5 size-3 rounded-full bg-rose-500" />
              </div>
            )}
            {place(byDay.get(d), tz, earliest).map((p) => (
              <GridItem key={p.key} p={p} tz={tz} />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function GridItem({ p, tz }: { p: Placed; tz: string }) {
  const t = useT();
  const style = { top: p.top, height: p.height, left: `calc(${(p.lane / p.lanes) * 100}% + 2px)`, width: `calc(${100 / p.lanes}% - 4px)` };
  if (p.item.kind === 'meeting') {
    const m = p.item.m;
    return (
      <Link href={`/app/meetings/${m.id}`} className={cn('absolute z-10 overflow-hidden rounded-lg border-s-4 px-2 py-1 text-[11px] leading-tight shadow-sm ring-1 ring-black/5 transition hover:z-30 hover:shadow-lg', STATUS_TONE[m.status].bar, STATUS_TONE[m.status].soft, 'bg-surface')} style={style}>
        <span className="block font-semibold">{timeRange(m, tz, t.formatLocale)}</span>
        <span className="block truncate font-medium">{m.company?.name ?? m.title}</span>
        {p.height > 50 && <span className="block truncate text-muted-foreground">{m.title}</span>}
      </Link>
    );
  }
  const label = p.item.kind === 'external' ? p.item.e.title : (p.item.b.title ?? (p.item.b.source === 'SAMPCONNECT' ? t('Busy in SampConnect') : t('Busy')));
  return (
    <div className="pointer-events-none absolute z-0 overflow-hidden rounded-lg border border-dashed border-slate-400/60 bg-[repeating-linear-gradient(135deg,transparent,transparent_6px,rgba(148,163,184,0.15)_6px,rgba(148,163,184,0.15)_12px)] px-2 py-1 text-[11px] text-muted-foreground" style={style}>
      <span className="block truncate">{label}</span>
    </div>
  );
}

function AgendaView({ byDay, from, days, today, tz, onPick }: { byDay: Map<string, DayBucket>; from: string; days: number; today: string; tz: string; onPick: (d: string) => void }) {
  const t = useT();
  const list = Array.from({ length: days }, (_, i) => addDays(from, i)).filter((d) => (byDay.get(d)?.meetings.length ?? 0) > 0);
  if (!list.length) return <EmptyDays />;
  return (
    <ol className="space-y-4">
      {list.map((d) => (
        <li key={d} className="grid gap-3 sm:grid-cols-[9rem_1fr]">
          <button type="button" onClick={() => onPick(d)} className={cn('h-fit rounded-2xl border border-border p-3 text-start shadow-sm', d === today ? 'bg-primary text-primary-foreground' : 'bg-surface')}>
            <span className="block text-xs uppercase tracking-wide opacity-80">{formatPlainDay(d, t.formatLocale, { weekday: 'long' })}</span>
            <span className="block text-2xl font-bold">{Number(d.slice(8))}</span>
            <span className="block text-xs opacity-80">{formatPlainDay(d, t.formatLocale, { month: 'long', year: 'numeric' })}</span>
          </button>
          <div className="space-y-2">
            {byDay.get(d)!.meetings.map((m) => (
              <MeetingCard key={m.id} m={m} tz={tz} />
            ))}
          </div>
        </li>
      ))}
    </ol>
  );
}

function EmptyDays() {
  const t = useT();
  return (
    <div className="rounded-2xl border border-dashed border-border p-10 text-center">
      <CalendarDays className="mx-auto size-10 text-muted-foreground" aria-hidden />
      <p className="mt-2 font-semibold">{t('No meetings in these days')}</p>
      <p className="text-sm text-muted-foreground">{t('Pick another range, or add a meeting.')}</p>
    </div>
  );
}

/** One meeting as a rich card: time, company, title, people, status, and its quick actions. */
export function MeetingCard({ m, tz, compact }: { m: MeetingCenterRow; tz: string; compact?: boolean }) {
  const t = useT();
  const people = m.participants.filter((p) => p.role !== 'internal');
  return (
    <article className={cn('group relative flex gap-3 overflow-hidden rounded-2xl border border-border border-s-4 bg-surface p-3 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md', STATUS_TONE[m.status].bar)}>
      <div className="flex w-20 shrink-0 flex-col items-start">
        <span className="text-base font-bold tabular-nums">{formatTimeIn(m.startAt, tz, t.formatLocale)}</span>
        <span className="text-xs text-muted-foreground tabular-nums">{formatTimeIn(m.endAt, tz, t.formatLocale)}</span>
      </div>
      <Monogram name={m.company?.name ?? m.title} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <Link href={`/app/meetings/${m.id}`} className="truncate font-semibold hover:underline">
            {m.company?.name ?? m.title}
          </Link>
          <StatusBadge status={m.status} />
          {m.referenceNo && <span className="text-[11px] text-muted-foreground">{m.referenceNo}</span>}
        </div>
        <p className="truncate text-sm">{m.title}</p>
        {!compact && (
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <KindLabel kind={m.meetingType} />
            {people.length > 0 && (
              <span className="inline-flex items-center gap-1">
                <Users className="size-3.5" aria-hidden /> {people.slice(0, 3).map((p) => p.name).join(', ')}
                {people.length > 3 ? ` +${people.length - 3}` : ''}
              </span>
            )}
            {m.platform === 'SAMPCONNECT' ? (
              <span className="inline-flex items-center gap-1 text-sky-700 dark:text-sky-300">
                <Video className="size-3.5" aria-hidden /> SampConnect
              </span>
            ) : m.platformName ? (
              <span className="inline-flex items-center gap-1">
                <Link2 className="size-3.5" aria-hidden /> {m.platformName}
              </span>
            ) : null}
          </div>
        )}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        {isJoinable(m) && (
          <Button size="sm" asChild>
            <a href={m.meetingLink!} target="_blank" rel="noreferrer">
              <Video className="size-3.5" aria-hidden /> {t('Join')}
            </a>
          </Button>
        )}
        <Button size="sm" variant="ghost" asChild>
          <Link href={`/app/meetings/${m.id}`}>
            <ExternalLink className="size-3.5" aria-hidden /> {t('Open')}
          </Link>
        </Button>
      </div>
    </article>
  );
}

function DayPanel({ day, tz, data, onClose, onAdd }: { day: string; tz: string; data: DayBucket | undefined; onClose: () => void; onAdd: (time?: string) => void }) {
  const t = useT();
  const meetings = data?.meetings ?? [];
  const others = [...(data?.external ?? []).map((e) => ({ id: e.id, title: e.title, startAt: e.startAt, endAt: e.endAt, label: t('Your calendar') })), ...(data?.busy ?? []).map((b) => ({ id: b.id, title: b.title ?? t('Busy'), startAt: b.startAt, endAt: b.endAt, label: b.source === 'SAMPCONNECT' ? t('Busy in SampConnect') : t('Busy (marked in Client Workspace)') }))].sort((a, b) => a.startAt.localeCompare(b.startAt));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent side="right" className="max-w-xl overflow-y-auto p-0">
        <div className="bg-gradient-to-br from-indigo-600 via-violet-600 to-fuchsia-600 p-6 text-white">
          <p className="text-sm uppercase tracking-widest text-white/80">{formatPlainDay(day, t.formatLocale, { weekday: 'long' })}</p>
          <DialogTitle className="text-3xl font-bold">{formatPlainDay(day, t.formatLocale, { day: 'numeric', month: 'long', year: 'numeric' })}</DialogTitle>
          <DialogDescription className="mt-1 text-white/85">{meetings.length ? t.plural('count.meetings', meetings.length) : t('No meetings this day yet')}</DialogDescription>
          <Button variant="outline" className="mt-4 border-white/40 bg-white/15 text-white hover:bg-white/25" onClick={() => onAdd()}>
            <Plus className="size-4" aria-hidden /> {t('Add a meeting on this day')}
          </Button>
        </div>
        <div className="space-y-3 p-4">
          {meetings.map((m) => (
            <MeetingCard key={m.id} m={m} tz={tz} />
          ))}
          {others.length > 0 && (
            <div className="space-y-1 pt-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('Also on the calendar')}</p>
              {others.map((o) => (
                <p key={o.id} className="flex items-center gap-2 rounded-lg border border-dashed border-border px-3 py-2 text-sm">
                  <span className="tabular-nums text-muted-foreground">{timeRange(o, tz, t.formatLocale)}</span>
                  <span className="truncate">{o.title}</span>
                  <span className="ms-auto text-xs text-muted-foreground">{o.label}</span>
                </p>
              ))}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = React.useState(value);
  React.useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}
