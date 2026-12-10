'use client';

import {
  CLIENT_MEETING_STATUS_LABELS,
  CLIENT_MEETING_TYPE_LABELS,
  CLIENT_MEETING_TYPES,
  type ClientAvailability,
  type ClientCalendarBlockRow,
  type ClientCalendarView,
  type ClientMeetingRow,
  type ClientWorkspaceAccess,
} from '@dealflow/types';
import { Button, cn, Dialog, DialogContent, DialogDescription, DialogTitle, Field, Input } from '@dealflow/ui';
import { AlertTriangle, CalendarDays, CalendarOff, ChevronLeft, ChevronRight, Clock, Link2, Loader2, Plug, Plus, RefreshCw, Settings2, Trash2 } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';
import { Select } from '@/components/crm/select';
import { HubCard } from '@/components/my-organization/parts';
import { useClientCalendar, useClientSettings, useClientTeam, useClientWorkspaceMutations } from '@/lib/client-workspace';
import { useT } from '@/lib/i18n';
import { addDays, formatPlainDay, formatTimeIn, hhmmToMinutes, minutesToHHMM, weekStart, zoned, zonedToIso } from '@/lib/zoned-time';

const PX_PER_MIN = 0.9;

/**
 * The company booking calendar (ADR 0134): working hours, meetings, busy times marked here or read from SampConnect,
 * and the free slots exactly as clients see them. Any busy time closes the slots it overlaps.
 */
export function CalendarPanel({ access }: { access: ClientWorkspaceAccess }) {
  const t = useT();
  const settings = useClientSettings();
  const tz = settings.data?.availability.timeZone ?? 'UTC';
  const today = zoned(new Date(), tz).day;
  const [week, setWeek] = React.useState<string | null>(null);
  const start = week ?? weekStart(today);
  const from = zonedToIso(start, '00:00', tz);
  const to = zonedToIso(addDays(start, 7), '00:00', tz);
  const cal = useClientCalendar(from, to);
  const [marking, setMarking] = React.useState<{ day: string; time: string } | null>(null);
  const [editingHours, setEditingHours] = React.useState(false);

  if (settings.isPending || (cal.isPending && !cal.data)) return <p className="text-sm text-muted-foreground">{t('Loading…')}</p>;
  if (cal.isError || !cal.data) return <p className="rounded-xl border border-critical/40 bg-critical/5 p-4 text-sm">{t('Could not load the calendar. Refresh to try again.')}</p>;
  const v = cal.data;
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));

  return (
    <div className="space-y-5">
      <SampConnectCard v={v} />
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex items-center rounded-xl border border-border bg-surface">
          <Button variant="ghost" size="icon" onClick={() => setWeek(addDays(start, -7))} aria-label={t('Previous week')}>
            <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden />
          </Button>
          <Button variant="ghost" onClick={() => setWeek(null)}>
            {t('This week')}
          </Button>
          <Button variant="ghost" size="icon" onClick={() => setWeek(addDays(start, 7))} aria-label={t('Next week')}>
            <ChevronRight className="size-4 rtl:rotate-180" aria-hidden />
          </Button>
        </div>
        <p className="font-semibold">
          {formatPlainDay(days[0]!, t.formatLocale, { day: 'numeric', month: 'short' })} – {formatPlainDay(days[6]!, t.formatLocale, { day: 'numeric', month: 'short', year: 'numeric' })}
        </p>
        {cal.isFetching && <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden />}
        <span className="text-xs text-muted-foreground">{t('Time zone: {zone}', { zone: tz })}</span>
        <div className="ms-auto flex gap-2">
          {access.manageAll && (
            <Button variant="outline" onClick={() => setEditingHours(true)}>
              <Settings2 className="size-4" aria-hidden /> {t('Booking hours')}
            </Button>
          )}
          <Button onClick={() => setMarking({ day: today, time: v.availability.start })}>
            <Plus className="size-4" aria-hidden /> {t('Mark busy')}
          </Button>
        </div>
      </div>
      <Legend />
      <WeekGrid v={v} days={days} tz={tz} today={today} onPick={(day, time) => setMarking({ day, time })} />
      <BlockList blocks={v.blocks} tz={tz} />
      {marking && <BlockDialog access={access} tz={tz} initial={marking} slotMinutes={v.availability.slotMinutes} onClose={() => setMarking(null)} />}
      {editingHours && settings.data && <HoursDialog availability={settings.data.availability} onClose={() => setEditingHours(false)} />}
    </div>
  );
}

function SampConnectCard({ v }: { v: ClientCalendarView }) {
  const t = useT();
  const m = useClientWorkspaceMutations();
  const s = v.sampconnect;
  const [result, setResult] = React.useState<string | null>(null);
  return (
    <section className={cn('flex flex-wrap items-center gap-3 rounded-2xl border p-4', s.connected ? (s.error ? 'border-amber-500/40 bg-amber-500/5' : 'border-sky-500/30 bg-sky-500/5') : 'border-dashed border-border bg-surface')}>
      <span className="inline-flex size-10 items-center justify-center rounded-xl bg-sky-500/10 text-sky-700 dark:text-sky-300">
        <Link2 className="size-5" aria-hidden />
      </span>
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-semibold">{t('SampConnect calendar')}</p>
        {!s.connected ? (
          <p className="text-muted-foreground">{t('Not connected. Meetings and busy times stay in SampForce only. Connect SampConnect in Integrations to send confirmed meetings there and close slots when you are busy in SampConnect.')}</p>
        ) : s.error ? (
          <p className="text-amber-800 dark:text-amber-300">
            <AlertTriangle className="me-1 inline size-4" aria-hidden />
            {t('Could not read SampConnect: {error}. Slots use the busy times read last.', { error: s.error })}
          </p>
        ) : (
          <p className="text-muted-foreground">{s.syncedAt ? t('Busy times read {when}. Confirmed meetings are sent to SampConnect.', { when: new Date(s.syncedAt).toLocaleString(t.formatLocale, { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' }) }) : t('Connected. Waiting for the first read.')}</p>
        )}
        {s.failedMeetings > 0 && <p className="text-xs text-rose-700 dark:text-rose-300">{t('{count} meetings not in SampConnect yet. They are sent again automatically.', { count: s.failedMeetings })}</p>}
        {result && <p className="text-xs text-muted-foreground" role="status">{result}</p>}
      </div>
      {s.connected ? (
        <Button
          variant="outline"
          disabled={m.sync.isPending}
          onClick={() => m.sync.mutateAsync().then((r) => setResult(r.ok ? t('Synced. {count} meetings sent.', { count: r.sent }) : (r.error ?? t('Could not reach SampConnect.'))), (e: Error) => setResult(e.message))}
        >
          {m.sync.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <RefreshCw className="size-4" aria-hidden />} {t('Sync now')}
        </Button>
      ) : (
        <Button variant="outline" asChild>
          <Link href="/app/integrations?tab=integrations">
            <Plug className="size-4" aria-hidden /> {t('Connect in Integrations')}
          </Link>
        </Button>
      )}
    </section>
  );
}

function Legend() {
  const t = useT();
  const items: [string, string][] = [
    ['bg-emerald-500/15 ring-1 ring-emerald-500/40', t('Free slot clients can book')],
    ['bg-amber-400/80', t('Requested')],
    ['bg-emerald-600', t('Confirmed')],
    ['bg-slate-500/70', t('Busy (marked here)')],
    ['bg-sky-600/80', t('Busy in SampConnect')],
    ['bg-muted', t('Outside booking hours')],
  ];
  return (
    <ul className="flex flex-wrap gap-3 text-xs text-muted-foreground">
      {items.map(([cls, label]) => (
        <li key={label} className="inline-flex items-center gap-1.5">
          <span className={cn('size-3 rounded', cls)} aria-hidden /> {label}
        </li>
      ))}
    </ul>
  );
}

type Placed = { top: number; height: number };

function WeekGrid({ v, days, tz, today, onPick }: { v: ClientCalendarView; days: string[]; tz: string; today: string; onPick: (day: string, time: string) => void }) {
  const t = useT();
  const a = v.availability;
  const open = hhmmToMinutes(a.start);
  const close = hhmmToMinutes(a.end);
  const first = Math.max(0, Math.floor(open / 60) * 60 - 60);
  const last = Math.min(24 * 60, Math.ceil(close / 60) * 60 + 60);
  const height = (last - first) * PX_PER_MIN;
  const hours = Array.from({ length: (last - first) / 60 }, (_, i) => first + i * 60);

  // Parts of an interval that fall on `day`, clipped to the visible hours.
  const place = (startIso: string, endIso: string, day: string): Placed | null => {
    const s = zoned(startIso, tz);
    const e = zoned(endIso, tz);
    if (e.day < day || s.day > day) return null;
    const sMin = s.day < day ? 0 : s.minutes;
    const eMin = e.day > day ? 24 * 60 : e.minutes;
    const top = Math.max(sMin, first);
    const bottom = Math.min(eMin, last);
    if (bottom <= top) return null;
    return { top: (top - first) * PX_PER_MIN, height: Math.max(14, (bottom - top) * PX_PER_MIN) };
  };
  const freeOf = new Map(v.free.map((d) => [d.day, d.slots]));

  return (
    <div className="overflow-x-auto rounded-2xl border border-border bg-surface">
      <div className="grid min-w-[52rem]" style={{ gridTemplateColumns: '3.5rem repeat(7, minmax(0, 1fr))' }}>
        <div />
        {days.map((d) => {
          const free = freeOf.get(d)?.length ?? 0;
          const off = !a.days.includes(new Date(`${d}T12:00:00Z`).getUTCDay()) || a.blockedDates.includes(d);
          return (
            <div key={d} className={cn('border-b border-s border-border px-2 py-2 text-center', d === today && 'bg-primary/5')}>
              <p className={cn('text-sm font-semibold', d === today && 'text-primary')}>{formatPlainDay(d, t.formatLocale)}</p>
              <p className="text-[11px] text-muted-foreground">{off ? t('Day off') : t('{count} free', { count: free })}</p>
            </div>
          );
        })}
        <div className="relative" style={{ height }}>
          {hours.map((h) => (
            <span key={h} className="absolute end-1.5 -translate-y-1/2 text-[10px] tabular-nums text-muted-foreground" style={{ top: (h - first) * PX_PER_MIN }}>
              {h > first ? minutesToHHMM(h) : ''}
            </span>
          ))}
        </div>
        {days.map((d) => {
          const working = a.days.includes(new Date(`${d}T12:00:00Z`).getUTCDay()) && !a.blockedDates.includes(d);
          return (
            <div key={d} className={cn('relative border-s border-border', d === today && 'bg-primary/[0.03]')} style={{ height }}>
              {/* Outside hours shading */}
              {!working ? (
                <div className="absolute inset-0 bg-muted/70" aria-hidden />
              ) : (
                <>
                  <div className="absolute inset-x-0 top-0 bg-muted/70" style={{ height: (open - first) * PX_PER_MIN }} aria-hidden />
                  <div className="absolute inset-x-0 bottom-0 bg-muted/70" style={{ height: (last - close) * PX_PER_MIN }} aria-hidden />
                </>
              )}
              {hours.map((h) => (
                <button
                  key={h}
                  type="button"
                  className="absolute inset-x-0 border-t border-border/60 hover:bg-primary/5 focus-visible:bg-primary/10 focus-visible:outline-none"
                  style={{ top: (h - first) * PX_PER_MIN, height: 60 * PX_PER_MIN }}
                  onClick={() => onPick(d, minutesToHHMM(h))}
                  aria-label={t('Mark busy on {day} at {time}', { day: formatPlainDay(d, t.formatLocale), time: minutesToHHMM(h) })}
                />
              ))}
              {(freeOf.get(d) ?? []).map((s) => {
                const end = new Date(new Date(s).getTime() + a.slotMinutes * 60_000).toISOString();
                const p = place(s, end, d);
                return p ? <div key={s} className="pointer-events-none absolute inset-x-1 rounded-md bg-emerald-500/15 ring-1 ring-emerald-500/40" style={{ top: p.top + 1, height: p.height - 2 }} aria-hidden /> : null;
              })}
              {v.blocks.map((b) => {
                const p = place(b.startAt, b.endAt, d);
                return p ? (
                  <div
                    key={`${b.id}-${d}`}
                    className={cn('pointer-events-none absolute inset-x-0.5 overflow-hidden rounded-md px-1.5 py-0.5 text-[11px] leading-tight text-white shadow-sm', b.source === 'SAMPCONNECT' ? 'bg-sky-600/80' : 'bg-slate-500/80')}
                    style={{ top: p.top, height: p.height }}
                    title={blockLabel(b, t)}
                  >
                    <span className="font-semibold">{b.title || t('Busy')}</span>
                    {b.user && <span className="block truncate opacity-90">{b.user.name}</span>}
                  </div>
                ) : null;
              })}
              {v.meetings
                .filter((mt) => mt.status === 'REQUESTED' || mt.status === 'CONFIRMED')
                .map((mt) => {
                  const p = place(mt.startAt, mt.endAt, d);
                  return p ? <MeetingBlock key={`${mt.id}-${d}`} mt={mt} p={p} tz={tz} /> : null;
                })}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function blockLabel(b: ClientCalendarBlockRow, t: ReturnType<typeof useT>): string {
  return [b.title || t('Busy'), b.user?.name, b.source === 'SAMPCONNECT' ? t('From SampConnect') : null].filter(Boolean).join(' · ');
}

function MeetingBlock({ mt, p, tz }: { mt: ClientMeetingRow; p: Placed; tz: string }) {
  const t = useT();
  return (
    <div
      className={cn('pointer-events-none absolute inset-x-0.5 overflow-hidden rounded-md px-1.5 py-0.5 text-[11px] leading-tight shadow-sm', mt.status === 'CONFIRMED' ? 'bg-emerald-600 text-white' : 'bg-amber-400/90 text-amber-950')}
      style={{ top: p.top, height: p.height }}
      title={`${mt.subject} · ${mt.client.companyName} · ${t.maybe(CLIENT_MEETING_STATUS_LABELS[mt.status])}`}
    >
      <span className="font-semibold">{formatTimeIn(mt.startAt, tz, t.formatLocale)}</span> <span className="truncate">{mt.client.companyName}</span>
      <span className="block truncate opacity-90">{mt.subject}</span>
    </div>
  );
}

function BlockList({ blocks, tz }: { blocks: ClientCalendarBlockRow[]; tz: string }) {
  const t = useT();
  const m = useClientWorkspaceMutations();
  const [error, setError] = React.useState<string | null>(null);
  if (!blocks.length) return null;
  return (
    <HubCard title={t('Busy times this week')} icon={CalendarOff} tone="slate">
      {error && (
        <p role="alert" className="mb-2 text-sm text-critical">
          {error}
        </p>
      )}
      <ul className="divide-y divide-border">
        {blocks.map((b) => (
          <li key={b.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
            <span className={cn('size-2.5 rounded-full', b.source === 'SAMPCONNECT' ? 'bg-sky-600' : 'bg-slate-500')} aria-hidden />
            <span className="font-medium">{b.title || t('Busy')}</span>
            <span className="text-muted-foreground">
              {b.allDay
                ? `${formatPlainDay(zoned(b.startAt, tz).day, t.formatLocale)} – ${formatPlainDay(zoned(new Date(new Date(b.endAt).getTime() - 1), tz).day, t.formatLocale)} · ${t('All day')}`
                : `${formatPlainDay(zoned(b.startAt, tz).day, t.formatLocale)} ${formatTimeIn(b.startAt, tz, t.formatLocale)} – ${formatTimeIn(b.endAt, tz, t.formatLocale)}`}
            </span>
            {b.user && <span className="text-xs text-muted-foreground">{b.user.name}</span>}
            {b.source === 'SAMPCONNECT' ? (
              <span className="ms-auto text-xs text-sky-700 dark:text-sky-300">{t('From SampConnect')}</span>
            ) : (
              <Button variant="ghost" size="sm" className="ms-auto" onClick={() => m.removeBlock.mutateAsync(b.id).catch((e: Error) => setError(e.message))} aria-label={t('Remove this busy time')}>
                <Trash2 className="size-4" aria-hidden />
              </Button>
            )}
          </li>
        ))}
      </ul>
    </HubCard>
  );
}

function BlockDialog({ access, tz, initial, slotMinutes, onClose }: { access: ClientWorkspaceAccess; tz: string; initial: { day: string; time: string }; slotMinutes: number; onClose: () => void }) {
  const t = useT();
  const m = useClientWorkspaceMutations();
  const team = useClientTeam();
  const [title, setTitle] = React.useState('');
  const [allDay, setAllDay] = React.useState(false);
  const [day, setDay] = React.useState(initial.day);
  const [endDay, setEndDay] = React.useState(initial.day);
  const [from, setFrom] = React.useState(initial.time);
  const [to, setTo] = React.useState(minutesToHHMM(Math.min(24 * 60 - 1, hhmmToMinutes(initial.time) + Math.max(60, slotMinutes))));
  const [userId, setUserId] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await m.addBlock.mutateAsync({
        title: title.trim() || null,
        allDay,
        startAt: zonedToIso(day, allDay ? '00:00' : from, tz),
        endAt: allDay ? zonedToIso(addDays(endDay < day ? day : endDay, 1), '00:00', tz) : zonedToIso(day, to, tz),
        ...(access.manageAll ? { userId: userId || null } : {}),
      });
      onClose();
    } catch (err) {
      setError((err as Error).message);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md p-6">
        <DialogTitle className="text-lg font-semibold">{t('Mark busy')}</DialogTitle>
        <DialogDescription className="mb-4 text-sm text-muted-foreground">{t('Clients cannot book any slot that overlaps this time. Times are in {zone}.', { zone: tz })}</DialogDescription>
        <form onSubmit={submit} className="space-y-3">
          <Field id="blk-title" label={t('What is it? (only your team sees this)')}>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t('Internal meeting')} />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} /> {t('Whole days (leave, holiday, travel)')}
          </label>
          <div className="grid grid-cols-2 gap-3">
            <Field id="blk-day" label={allDay ? t('From day') : t('Day')}>
              <Input type="date" value={day} onChange={(e) => setDay(e.target.value)} required />
            </Field>
            {allDay ? (
              <Field id="blk-end-day" label={t('To day')}>
                <Input type="date" value={endDay} min={day} onChange={(e) => setEndDay(e.target.value)} required />
              </Field>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <Field id="blk-from" label={t('From')}>
                  <Input type="time" value={from} onChange={(e) => setFrom(e.target.value)} required step={300} />
                </Field>
                <Field id="blk-to" label={t('To')}>
                  <Input type="time" value={to} onChange={(e) => setTo(e.target.value)} required step={300} />
                </Field>
              </div>
            )}
          </div>
          {access.manageAll && (
            <Field id="blk-person" label={t('Whose time')} hint={t('Any busy time closes the slot for every client: there is one company booking calendar.')}>
              <Select value={userId} onChange={(e) => setUserId(e.target.value)}>
                <option value="">{t('The company')}</option>
                {(team.data ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {error && (
            <p role="alert" className="text-sm text-critical">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              {t('Cancel')}
            </Button>
            <Button type="submit" disabled={m.addBlock.isPending}>
              {t('Mark busy')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

/** Booking hours: days, start and end, slot length, buffer, notice, how far ahead, days off and meeting types. */
export function HoursDialog({ availability, onClose }: { availability: ClientAvailability; onClose: () => void }) {
  const t = useT();
  const m = useClientWorkspaceMutations();
  const [a, setA] = React.useState<ClientAvailability>(availability);
  const [newDay, setNewDay] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const zones = React.useMemo(() => {
    try {
      return (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? [a.timeZone];
    } catch {
      return [a.timeZone];
    }
  }, [a.timeZone]);
  const set = <K extends keyof ClientAvailability>(k: K, v: ClientAvailability[K]) => setA((p) => ({ ...p, [k]: v }));
  const num = (k: 'slotMinutes' | 'bufferMinutes' | 'noticeHours' | 'daysAhead') => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => set(k, Number(e.target.value));
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await m.saveSettings.mutateAsync({ availability: a });
      onClose();
    } catch (err) {
      setError((err as Error).message);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="top-[4%] max-h-[92vh] max-w-2xl overflow-y-auto p-6">
        <DialogTitle className="text-lg font-semibold">{t('Booking hours')}</DialogTitle>
        <DialogDescription className="mb-4 text-sm text-muted-foreground">{t('Clients only see free slots inside these hours. Meetings, busy times and SampConnect events close the slots they overlap.')}</DialogDescription>
        <form onSubmit={submit} className="space-y-4">
          <Field id="av-tz" label={t('Time zone')}>
            <Select value={a.timeZone} onChange={(e) => set('timeZone', e.target.value)}>
              {zones.map((z) => (
                <option key={z} value={z}>
                  {z}
                </option>
              ))}
            </Select>
          </Field>
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium">{t('Working days')}</legend>
            <div className="flex flex-wrap gap-1.5">
              {WEEKDAY_ORDER.map((d) => (
                <label key={d} className={cn('inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-sm', a.days.includes(d) ? 'border-primary bg-primary/5' : 'border-border')}>
                  <input type="checkbox" checked={a.days.includes(d)} onChange={(e) => set('days', e.target.checked ? [...a.days, d].sort() : a.days.filter((x) => x !== d))} />
                  {formatPlainDay(addDays('2026-01-04', d), t.formatLocale, { weekday: 'short' })}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="av-start" label={t('Day starts')}>
              <Input type="time" value={a.start} onChange={(e) => set('start', e.target.value)} step={900} />
            </Field>
            <Field id="av-end" label={t('Day ends')}>
              <Input type="time" value={a.end} onChange={(e) => set('end', e.target.value)} step={900} />
            </Field>
            <Field id="av-slot" label={t('Meeting length')}>
              <Select value={a.slotMinutes} onChange={num('slotMinutes')}>
                {[15, 20, 30, 45, 60, 90, 120].map((n) => (
                  <option key={n} value={n}>
                    {t('{count} minutes', { count: n })}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="av-buffer" label={t('Gap between meetings')}>
              <Select value={a.bufferMinutes} onChange={num('bufferMinutes')}>
                {[0, 5, 10, 15, 30, 45, 60].map((n) => (
                  <option key={n} value={n}>
                    {t('{count} minutes', { count: n })}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="av-notice" label={t('Least notice (hours)')} hint={t('No booking closer to now than this.')}>
              <Input type="number" min={0} max={336} value={a.noticeHours} onChange={num('noticeHours')} />
            </Field>
            <Field id="av-ahead" label={t('Book up to (days ahead)')}>
              <Input type="number" min={1} max={120} value={a.daysAhead} onChange={num('daysAhead')} />
            </Field>
          </div>
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium">{t('Days off')}</legend>
            <div className="flex flex-wrap items-center gap-1.5">
              {a.blockedDates.map((d) => (
                <span key={d} className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs">
                  {formatPlainDay(d, t.formatLocale, { day: 'numeric', month: 'short', year: 'numeric' })}
                  <button type="button" onClick={() => set('blockedDates', a.blockedDates.filter((x) => x !== d))} aria-label={t('Remove {day}', { day: d })} className="text-muted-foreground hover:text-foreground">
                    ×
                  </button>
                </span>
              ))}
              <Input type="date" value={newDay} onChange={(e) => setNewDay(e.target.value)} className="w-auto" aria-label={t('Add a day off')} />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!newDay || a.blockedDates.includes(newDay)}
                onClick={() => {
                  set('blockedDates', [...a.blockedDates, newDay].sort());
                  setNewDay('');
                }}
              >
                <CalendarDays className="size-4" aria-hidden /> {t('Add a day off')}
              </Button>
            </div>
          </fieldset>
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium">{t('Meeting types clients can ask for')}</legend>
            <div className="grid gap-1.5 sm:grid-cols-2">
              {CLIENT_MEETING_TYPES.map((k) => (
                <label key={k} className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-border px-2.5 text-sm">
                  <input type="checkbox" checked={a.types.includes(k)} onChange={(e) => set('types', e.target.checked ? [...a.types, k] : a.types.filter((x) => x !== k))} />
                  {t.maybe(CLIENT_MEETING_TYPE_LABELS[k])}
                </label>
              ))}
            </div>
          </fieldset>
          {error && (
            <p role="alert" className="text-sm text-critical">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              {t('Cancel')}
            </Button>
            <Button type="submit" disabled={m.saveSettings.isPending}>
              <Clock className="size-4" aria-hidden /> {t('Save booking hours')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
