'use client';

import { CLIENT_MEETING_STATUS_LABELS, CLIENT_MEETING_TYPE_LABELS, type ClientMeetingType, isOpenMeeting, isZoneName, zoneAbbreviation, zoneOffset } from '@dealflow/types';
import { Button, cn, Field, Input } from '@dealflow/ui';
import { ArrowLeft, ArrowRight, CalendarCheck, CalendarClock, CalendarDays, ChevronLeft, ChevronRight, Clock, ExternalLink, Globe2, Loader2, Pencil, Video } from 'lucide-react';
import * as React from 'react';
import { Select, Textarea } from '@/components/crm/select';
import { TimeZoneSelect } from '@/components/forms/inputs';
import { ApiError } from '@/lib/api';
import { usePortalMeetings, usePortalMutations, usePortalSlots } from '@/lib/client-workspace';
import { useT } from '@/lib/i18n';
import { addDays, browserTimeZone, formatDayIn, formatPlainDay, formatTimeIn, zoned } from '@/lib/zoned-time';
import { MEETING_STATUS_STYLE } from '../meetings';
import './portal-login.css';

/** A city people recognise for a zone: "Asia/Kolkata" → "Kolkata", "America/New_York" → "New York". */
export const zoneCity = (zone: string) => (zone.split('/').pop() ?? zone).replace(/_/g, ' ');

/** The free start times grouped by the day they fall on in `zone` (the client's own calendar day). */
export function groupByLocalDay(days: { slots: string[] }[], zone: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const s of days.flatMap((d) => d.slots).sort()) {
    const day = zoned(s, zone).day;
    out.set(day, [...(out.get(day) ?? []), s]);
  }
  return out;
}

/** The weeks (Monday first) of the month that holds `month` (YYYY-MM), as YYYY-MM-DD days; null pads the edges. */
export function monthGrid(month: string): (string | null)[][] {
  const first = `${month}-01`;
  const lead = (new Date(`${first}T12:00:00Z`).getUTCDay() + 6) % 7;
  const cells: (string | null)[] = Array.from({ length: lead }, () => null);
  for (let d = first; d.startsWith(month); d = addDays(d, 1)) cells.push(d);
  while (cells.length % 7) cells.push(null);
  const weeks: (string | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

const shiftMonth = (month: string, n: number) => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
};

/** A meeting time in the client's zone and, when it differs, in the team's zone (e.g. 10:00 GMT = 3:30 PM IST). */
function TimePair({ iso, clientZone, teamZone, compact = false }: { iso: string; clientZone: string; teamZone: string; compact?: boolean }) {
  const t = useT();
  const at = new Date(iso);
  const same = zoneOffset(clientZone, at) === zoneOffset(teamZone, at);
  const mine = `${formatTimeIn(iso, clientZone, t.formatLocale)} ${zoneAbbreviation(clientZone, at)}`;
  const theirs = `${formatTimeIn(iso, teamZone, t.formatLocale)} ${zoneAbbreviation(teamZone, at)}`;
  const theirDay = zoned(iso, teamZone).day !== zoned(iso, clientZone).day ? ` (${formatDayIn(iso, teamZone, t.formatLocale, { weekday: 'short', day: 'numeric', month: 'short' })})` : '';
  if (compact) return <span>{same ? mine : t('{mine} = {theirs}', { mine, theirs: theirs + theirDay })}</span>;
  return (
    <div className="grid gap-2 sm:grid-cols-2" data-testid="time-pair">
      <div className="min-w-0 rounded-xl border border-border bg-background/70 p-3">
        <p className="text-xs font-medium text-muted-foreground">{t('Your time')}</p>
        <p className="text-lg font-bold tabular-nums">{mine}</p>
        <p className="truncate text-xs text-muted-foreground">{zoneCity(clientZone)}</p>
      </div>
      <div className={cn('min-w-0 rounded-xl border p-3', same ? 'border-border bg-background/70' : 'border-orange-500/40 bg-orange-500/10')}>
        <p className="text-xs font-medium text-muted-foreground">{t('Our team’s time')}</p>
        <p className="text-lg font-bold tabular-nums">{theirs}{theirDay}</p>
        <p className="truncate text-xs text-muted-foreground">{same ? t('Same time as yours') : zoneCity(teamZone)}</p>
      </div>
    </div>
  );
}

/**
 * Book a meeting in three calm steps (ADR 0150): pick a day on a month calendar, then the time and what the meeting is
 * about, then a confirmation. Free times come from the server (booking hours, meetings, busy times and SampConnect), so
 * a taken time never shows; two clients picking the same time at once get one booking and one "just taken" answer.
 * The client's time zone is read from their device and every time is shown in it and in the team's time zone.
 */
export function Booking({ types }: { types: ClientMeetingType[] }) {
  const t = useT();
  const slots = usePortalSlots(true);
  const meetings = usePortalMeetings(true);
  const m = usePortalMutations();
  const detected = React.useMemo(() => browserTimeZone(), []);
  const [zone, setZone] = React.useState(detected);
  const [editZone, setEditZone] = React.useState(false);
  const teamZone = slots.data?.timeZone ?? 'Asia/Kolkata';
  const byDay = React.useMemo(() => groupByLocalDay(slots.data?.days ?? [], zone), [slots.data, zone]);
  const freeDays = [...byDay.keys()];
  const [month, setMonth] = React.useState<string | null>(null);
  const [day, setDay] = React.useState<string | null>(null);
  const [slot, setSlot] = React.useState<string | null>(null);
  const [type, setType] = React.useState<ClientMeetingType>(types[0] ?? 'introductory');
  const [title, setTitle] = React.useState('');
  const [subject, setSubject] = React.useState('');
  const [points, setPoints] = React.useState('');
  const [contact, setContact] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [booked, setBooked] = React.useState<{ at: string; title: string } | null>(null);
  const top = React.useRef<HTMLDivElement>(null);

  const today = zoned(new Date(), zone).day;
  const firstMonth = (freeDays[0] ?? today).slice(0, 7);
  const lastMonth = (freeDays[freeDays.length - 1] ?? today).slice(0, 7);
  const shown = month ?? firstMonth;
  const times = day ? (byDay.get(day) ?? []) : [];
  const upcoming = (meetings.data ?? []).filter((x) => isOpenMeeting(x.status) && new Date(x.endAt).getTime() > Date.now());
  const past = (meetings.data ?? []).filter((x) => !upcoming.includes(x)).slice(0, 10);
  const step: 'date' | 'details' | 'done' = booked ? 'done' : day ? 'details' : 'date';

  // A changed zone can move a day's times to other days: start again from the calendar.
  React.useEffect(() => {
    setDay(null);
    setSlot(null);
    setMonth(null);
  }, [zone]);
  const scrollTop = () => {
    // Braces: scrollIntoView may return a Promise in Chrome, and an effect must not return it.
    top.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const pickDay = (d: string) => {
    setDay(d);
    setSlot(null);
    setError(null);
    scrollTop();
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!slot) return;
    setError(null);
    try {
      await m.requestMeeting.mutateAsync({
        type,
        subject: title.trim(),
        description: subject.trim() || null,
        agenda: points.trim() || null,
        preferredContact: contact.trim() || null,
        startAt: slot,
        timeZone: isZoneName(zone) ? zone : detected,
      });
      setBooked({ at: slot, title: title.trim() });
      setDay(null);
      setSlot(null);
      setTitle('');
      setSubject('');
      setPoints('');
      setContact('');
      scrollTop();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'SLOT_TAKEN') {
        setSlot(null);
        void slots.refetch();
      }
      setError((err as Error).message);
    }
  };

  const stepper = (
    <ol className="flex min-w-0 max-w-full items-center gap-2 text-xs font-semibold sm:text-sm" aria-label={t('Steps')}>
      {(
        [
          ['date', t('Pick a date')],
          ['details', t('Time and details')],
          ['done', t('Sent')],
        ] as const
      ).map(([key, label], i) => {
        const index = ['date', 'details', 'done'].indexOf(step);
        const state = i < index ? 'done' : i === index ? 'current' : 'next';
        return (
          <li key={key} className="flex min-w-0 items-center gap-2" aria-current={state === 'current' ? 'step' : undefined}>
            {i > 0 && <span aria-hidden className={cn('h-px w-4 sm:w-8', state === 'next' ? 'bg-border' : 'bg-orange-500')} />}
            <span className={cn('inline-flex size-6 shrink-0 items-center justify-center rounded-full text-xs', state === 'next' ? 'bg-muted text-muted-foreground' : 'cwb-selected')}>{state === 'done' ? '✓' : i + 1}</span>
            {/* On a phone only the current step is named, so the three steps always fit on one line. */}
            <span className={cn('whitespace-nowrap', state !== 'current' && 'sr-only sm:not-sr-only', state === 'next' && 'text-muted-foreground')}>{label}</span>
          </li>
        );
      })}
    </ol>
  );

  const zoneBar = (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-background/70 px-3 py-2 text-sm">
      <Globe2 className="size-4 shrink-0 text-orange-600" aria-hidden />
      <span className="min-w-0">
        {t('Your time zone')}: <strong className="font-semibold">{zoneCity(zone)}</strong>{' '}
        <span className="text-muted-foreground">
          ({zoneAbbreviation(zone, new Date())}){zone === detected ? ` · ${t('from your device')}` : ''}
        </span>
      </span>
      <button type="button" className="ms-auto inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium text-primary hover:underline" onClick={() => setEditZone((v) => !v)} aria-expanded={editZone}>
        <Pencil className="size-3" aria-hidden /> {t('Change')}
      </button>
      {editZone && (
        <div className="w-full">
          <label htmlFor="bk-zone" className="sr-only">
            {t('Your time zone')}
          </label>
          <TimeZoneSelect
            id="bk-zone"
            value={zone}
            onChange={(z) => {
              if (z) setZone(z);
              setEditZone(false);
            }}
          />
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-6" ref={top}>
      <section className="cwb-hero overflow-hidden rounded-3xl border border-border bg-surface shadow-sm" aria-labelledby="bk-title">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 px-4 py-4 sm:px-6">
          <div className="min-w-0">
            <h3 id="bk-title" className="text-lg font-bold">
              {t('Book a meeting with our team')}
            </h3>
            <p className="text-sm text-muted-foreground">{t('Pick a date that suits you. We show every time in your time zone and ours.')}</p>
          </div>
          {stepper}
        </div>

        <div className="space-y-4 p-4 sm:p-6">
          {zoneBar}

          {step === 'done' && booked && (
            <div className="cwb-in space-y-4 rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-5 text-center" role="status">
              <span className="cwb-pop mx-auto inline-flex size-14 items-center justify-center rounded-full bg-emerald-600 text-white shadow-lg shadow-emerald-600/30">
                <svg viewBox="0 0 24 24" className="size-7" aria-hidden>
                  <path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" className="cwl-check-path" />
                </svg>
              </span>
              <p className="text-lg font-bold">{t('Meeting request sent')}</p>
              <p className="text-sm">
                {t('Your request for {when} is sent. The team confirms it here and by email with the meeting link.', {
                  when: formatDayIn(booked.at, zone, t.formatLocale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
                })}
              </p>
              <div className="mx-auto max-w-lg text-start">
                <TimePair iso={booked.at} clientZone={zone} teamZone={teamZone} />
              </div>
              <Button variant="outline" onClick={() => setBooked(null)}>
                <CalendarDays className="size-4" aria-hidden /> {t('Book another meeting')}
              </Button>
            </div>
          )}

          {step === 'date' &&
            (slots.isPending ? (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" aria-hidden /> {t('Loading free times…')}
              </p>
            ) : freeDays.length === 0 ? (
              <p className="rounded-xl bg-muted/60 p-4 text-sm">{t('There are no free times right now. Write to the team in the chat and they will find one with you.')}</p>
            ) : (
              <div className="grid items-start gap-5 md:grid-cols-[minmax(0,24rem)_1fr]">
                <MonthCalendar month={shown} today={today} free={byDay} selected={day} onPick={pickDay} onMonth={setMonth} canPrev={shown > firstMonth} canNext={shown < lastMonth} />
                <aside className="cwb-in space-y-3 rounded-2xl border border-border bg-background/60 p-4 text-sm" style={{ ['--cwl-delay' as string]: '0.1s' }}>
                  <p className="font-semibold">{t('How it works')}</p>
                  <ol className="space-y-2.5">
                    {[t('Pick a highlighted date. Each one has free times.'), t('Choose a time and tell us what the meeting is about.'), t('We confirm it here and by email with the meeting link.')].map((x, i) => (
                      <li key={x} className="flex gap-2.5">
                        <span className="cwb-selected inline-flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-bold">{i + 1}</span>
                        <span className="pt-0.5">{x}</span>
                      </li>
                    ))}
                  </ol>
                  <div className="flex flex-wrap gap-3 border-t border-border pt-3 text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="cwb-free inline-block size-3.5 rounded border" aria-hidden /> {t('Free times')}
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="inline-block size-3.5 rounded border border-border bg-muted/50" aria-hidden /> {t('Not available')}
                    </span>
                  </div>
                  {slots.data && <p className="text-xs text-muted-foreground">{t('Each meeting is {count} minutes.', { count: slots.data.slotMinutes })}</p>}
                </aside>
              </div>
            ))}

          {step === 'details' && day && (
            <div className="cwb-in space-y-5">
              <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-border bg-background/70 p-3 sm:p-4">
                <div className="cwb-date-tile cwb-pop flex w-20 shrink-0 flex-col items-center rounded-2xl py-2 text-white shadow-lg shadow-red-600/30">
                  <span className="text-[11px] font-semibold uppercase">{formatPlainDay(day, t.formatLocale, { month: 'short' })}</span>
                  <span className="text-3xl font-extrabold leading-none">{formatPlainDay(day, t.formatLocale, { day: 'numeric' })}</span>
                  <span className="text-[11px] font-semibold uppercase">{formatPlainDay(day, t.formatLocale, { weekday: 'short' })}</span>
                </div>
                <div className="min-w-[11rem] flex-1">
                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t('You chose')}</p>
                  <p className="text-lg font-bold" data-testid="chosen-date">
                    {formatPlainDay(day, t.formatLocale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
                  </p>
                  <p className="text-sm text-muted-foreground">{t('{count} free times', { count: times.length })}</p>
                </div>
                <Button variant="outline" size="sm" className="w-full sm:w-auto" onClick={() => { setDay(null); setSlot(null); }}>
                  <ArrowLeft className="size-4" aria-hidden /> {t('Change date')}
                </Button>
              </div>

              <section aria-labelledby="bk-times" className="space-y-2">
                <h4 id="bk-times" className="flex items-center gap-1.5 font-semibold">
                  <Clock className="size-4 text-orange-600" aria-hidden /> {t('Pick a time')}
                </h4>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4" role="listbox" aria-label={t('Free times')}>
                  {times.map((s) => {
                    const at = new Date(s);
                    const differs = zoneOffset(zone, at) !== zoneOffset(teamZone, at);
                    return (
                      <button
                        key={s}
                        type="button"
                        role="option"
                        aria-selected={slot === s}
                        onClick={() => setSlot(s)}
                        className={cn(
                          'flex min-h-12 flex-col items-center justify-center rounded-xl border px-2 py-1.5 text-center transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                          slot === s ? 'cwb-selected' : 'cwb-free',
                        )}
                      >
                        <span className="text-sm font-bold tabular-nums">{formatTimeIn(s, zone, t.formatLocale)}</span>
                        {differs && (
                          <span className={cn('text-[11px] tabular-nums', slot === s ? 'text-white/90' : 'text-muted-foreground')}>
                            {formatTimeIn(s, teamZone, t.formatLocale)} {zoneAbbreviation(teamZone, at)}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </section>

              {slot && (
                <div className="cwb-in">
                  <TimePair iso={slot} clientZone={zone} teamZone={teamZone} />
                </div>
              )}

              <form onSubmit={submit} className="space-y-4 rounded-2xl border border-border bg-background/70 p-4 sm:p-5" aria-labelledby="bk-form">
                <h4 id="bk-form" className="flex items-center gap-1.5 font-semibold">
                  <CalendarClock className="size-4 text-orange-600" aria-hidden /> {t('About the meeting')}
                </h4>
                <div className="grid gap-4 md:grid-cols-2">
                  <Field id="bk-title-input" label={t('Meeting title *')}>
                    <Input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={200} placeholder={t('e.g. Panel feasibility call')} />
                  </Field>
                  <Field id="bk-subject" label={t('Meeting subject *')}>
                    <Input value={subject} onChange={(e) => setSubject(e.target.value)} required maxLength={300} placeholder={t('e.g. B2B survey in India')} />
                  </Field>
                </div>
                <Field id="bk-points" label={t('Discussion points')} hint={t('One point per line.')}>
                  <Textarea rows={4} value={points} onChange={(e) => setPoints(e.target.value)} maxLength={5000} />
                </Field>
                <div className="grid gap-4 md:grid-cols-2">
                  <Field id="bk-type" label={t('Meeting type')}>
                    <Select value={type} onChange={(e) => setType(e.target.value as ClientMeetingType)}>
                      {types.map((k) => (
                        <option key={k} value={k}>
                          {t.maybe(CLIENT_MEETING_TYPE_LABELS[k])}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field id="bk-contact" label={t('Preferred contact')} hint={t('Phone, Teams, Zoom… whatever suits you.')}>
                    <Input value={contact} onChange={(e) => setContact(e.target.value)} maxLength={200} />
                  </Field>
                </div>
                {error && (
                  <p role="alert" className="rounded-lg bg-critical/10 p-2 text-sm text-critical">
                    {error}
                  </p>
                )}
                {!slot && <p className="text-sm text-muted-foreground">{t('Pick a time first')}</p>}
                <Button type="submit" className="h-11 w-full rounded-xl border-0 bg-gradient-to-r from-[#C81E1E] via-[#C2410C] to-[#B45309] text-base font-semibold text-white shadow-lg shadow-red-600/25 hover:brightness-110 sm:w-auto sm:px-8" disabled={!slot || !title.trim() || !subject.trim() || m.requestMeeting.isPending}>
                  {m.requestMeeting.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <CalendarCheck className="size-4" aria-hidden />} {t('Request this meeting')}
                </Button>
              </form>
            </div>
          )}
        </div>
      </section>

      {(upcoming.length > 0 || past.length > 0) && (
        <section aria-labelledby="bk-mine" className="space-y-3">
          <h3 id="bk-mine" className="font-semibold">
            {t('Your meetings')}
          </h3>
          <ul className="grid gap-3 md:grid-cols-2">
            {[...upcoming, ...past].map((x) => (
              <li key={x.id} className="min-w-0 rounded-2xl border border-border bg-surface p-4 shadow-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <CalendarClock className="size-4 shrink-0 text-primary" aria-hidden />
                  <span className="min-w-0 flex-1 break-words font-semibold">{x.subject}</span>
                  <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ring-1', MEETING_STATUS_STYLE[x.status])}>{t.maybe(CLIENT_MEETING_STATUS_LABELS[x.status])}</span>
                </div>
                {x.description && <p className="mt-1 break-words text-sm">{x.description}</p>}
                <p className="mt-1 text-sm text-muted-foreground">
                  {formatDayIn(x.startAt, zone, t.formatLocale, { weekday: 'short', day: 'numeric', month: 'short' })}, <TimePair iso={x.startAt} clientZone={zone} teamZone={teamZone} compact /> · {t.maybe(CLIENT_MEETING_TYPE_LABELS[x.type])}
                </p>
                {x.meetingLink && isOpenMeeting(x.status) && x.status !== 'REQUESTED' && (
                  <a href={x.meetingLink} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline">
                    <Video className="size-4" aria-hidden /> {t('Join the meeting')} <ExternalLink className="size-3" aria-hidden />
                  </a>
                )}
                {x.teamNote && <p className="mt-1 text-sm italic text-muted-foreground">{x.teamNote}</p>}
                {upcoming.includes(x) && (
                  <Button variant="ghost" size="sm" className="mt-1 text-critical" disabled={m.cancelMeeting.isPending} onClick={() => m.cancelMeeting.mutate(x.id)}>
                    {t('Cancel this meeting')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/** A simple month calendar: free days highlighted and clickable, every other day quiet. */
function MonthCalendar({
  month,
  today,
  free,
  selected,
  onPick,
  onMonth,
  canPrev,
  canNext,
}: {
  month: string;
  today: string;
  free: Map<string, string[]>;
  selected: string | null;
  onPick: (day: string) => void;
  onMonth: (month: string) => void;
  canPrev: boolean;
  canNext: boolean;
}) {
  const t = useT();
  const weeks = monthGrid(month);
  // 2024-01-01 was a Monday: name the weekday columns from it, in the reader's language.
  const heads = Array.from({ length: 7 }, (_, i) => formatPlainDay(addDays('2024-01-01', i), t.formatLocale, { weekday: 'short' }));
  const label = formatPlainDay(`${month}-15`, t.formatLocale, { month: 'long', year: 'numeric' });
  return (
    <div className="cwb-in w-full rounded-2xl border border-border bg-surface p-3 shadow-sm sm:p-4" data-testid="booking-calendar">
      <div className="mb-3 flex items-center justify-between gap-2">
        <Button variant="ghost" size="sm" disabled={!canPrev} onClick={() => onMonth(shiftMonth(month, -1))} aria-label={t('Previous month')}>
          <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden />
        </Button>
        <p className="text-base font-bold" aria-live="polite">
          {label}
        </p>
        <Button variant="ghost" size="sm" disabled={!canNext} onClick={() => onMonth(shiftMonth(month, 1))} aria-label={t('Next month')}>
          <ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
        </Button>
      </div>
      <table className="w-full table-fixed border-separate border-spacing-1" aria-label={label}>
        <thead>
          <tr>
            {heads.map((h) => (
              <th key={h} scope="col" className="pb-1 text-center text-[11px] font-semibold uppercase text-muted-foreground">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((w, i) => (
            <tr key={i}>
              {w.map((d, j) => {
                if (!d) return <td key={j} />;
                const n = free.get(d)?.length ?? 0;
                const isSel = d === selected;
                const name = formatPlainDay(d, t.formatLocale, { weekday: 'long', day: 'numeric', month: 'long' });
                return (
                  <td key={j} className="p-0">
                    <button
                      type="button"
                      disabled={!n}
                      onClick={() => onPick(d)}
                      aria-pressed={isSel}
                      aria-label={n ? t('{day}, {count} free times', { day: name, count: n }) : t('{day}, not available', { day: name })}
                      className={cn(
                        'relative flex aspect-square w-full min-h-10 flex-col items-center justify-center rounded-xl border text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        isSel ? 'cwb-selected font-bold' : n ? 'cwb-free font-semibold hover:-translate-y-0.5' : 'cursor-not-allowed border-transparent text-muted-foreground/60',
                        d === today && !isSel && 'ring-1 ring-primary/60',
                      )}
                    >
                      <span className="tabular-nums">{Number(d.slice(8))}</span>
                      {n > 0 && <span aria-hidden className={cn('mt-0.5 size-1.5 rounded-full', isSel ? 'bg-white' : 'bg-orange-500')} />}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {canNext && (
        <p className="mt-2 flex items-center justify-end gap-1 text-xs text-muted-foreground">
          {t('More free dates next month')} <ArrowRight className="size-3 rtl:rotate-180" aria-hidden />
        </p>
      )}
    </div>
  );
}
