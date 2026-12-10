'use client';

import { CLIENT_MEETING_STATUS_LABELS, CLIENT_MEETING_TYPE_LABELS, type ClientMeetingType, isOpenMeeting } from '@dealflow/types';
import { Button, cn, Field, Input } from '@dealflow/ui';
import { CalendarCheck, CalendarClock, CheckCircle2, Clock, ExternalLink, Globe2, Loader2, Video } from 'lucide-react';
import * as React from 'react';
import { Select, Textarea } from '@/components/crm/select';
import { ApiError } from '@/lib/api';
import { usePortalMeetings, usePortalMutations, usePortalSlots } from '@/lib/client-workspace';
import { useT } from '@/lib/i18n';
import { browserTimeZone, formatDayIn, formatPlainDay, formatTimeIn } from '@/lib/zoned-time';
import { MEETING_STATUS_STYLE } from '../meetings';

/**
 * Book a meeting from the free slots of the company calendar. The slots are worked out on the server from the booking
 * hours, meetings, busy times and SampConnect, so a taken time never shows; two clients picking the same slot at the
 * same moment get one booking and one "just taken" answer.
 */
export function Booking({ types }: { types: ClientMeetingType[] }) {
  const t = useT();
  const slots = usePortalSlots(true);
  const meetings = usePortalMeetings(true);
  const m = usePortalMutations();
  const tz = browserTimeZone();
  const days = (slots.data?.days ?? []).filter((d) => d.slots.length > 0);
  const [day, setDay] = React.useState<string | null>(null);
  const [slot, setSlot] = React.useState<string | null>(null);
  const [type, setType] = React.useState<ClientMeetingType>(types[0] ?? 'introductory');
  const [subject, setSubject] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [contact, setContact] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [booked, setBooked] = React.useState<string | null>(null);
  const current = days.find((d) => d.day === day) ?? days[0] ?? null;
  const upcoming = (meetings.data ?? []).filter((x) => isOpenMeeting(x.status) && new Date(x.endAt).getTime() > Date.now());
  const past = (meetings.data ?? []).filter((x) => !upcoming.includes(x)).slice(0, 10);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!slot) return;
    setError(null);
    try {
      await m.requestMeeting.mutateAsync({ type, subject: subject.trim(), description: description.trim() || null, preferredContact: contact.trim() || null, startAt: slot, timeZone: tz });
      setBooked(slot);
      setSlot(null);
      setSubject('');
      setDescription('');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'SLOT_TAKEN') {
        setSlot(null);
        void slots.refetch();
      }
      setError((err as Error).message);
    }
  };

  return (
    <div className="space-y-6">
      {booked && (
        <p role="status" className="flex items-start gap-2 rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-4 text-sm">
          <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-emerald-600" aria-hidden />
          <span>{t('Your request for {when} is sent. The team confirms it here and by email with the meeting link.', { when: `${formatDayIn(booked, tz, t.formatLocale)} ${formatTimeIn(booked, tz, t.formatLocale)}` })}</span>
        </p>
      )}
      <div className="grid gap-5 lg:grid-cols-[1fr_22rem]">
        <section className="space-y-3 rounded-2xl border border-border bg-surface p-4 shadow-sm" aria-labelledby="bk-pick">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 id="bk-pick" className="font-semibold">
              {t('Pick a day and time')}
            </h3>
            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
              <Globe2 className="size-3.5" aria-hidden /> {t('Times in your time zone: {zone}', { zone: tz })}
            </span>
          </div>
          {slots.isPending ? (
            <p className="text-sm text-muted-foreground">{t('Loading free times…')}</p>
          ) : days.length === 0 ? (
            <p className="rounded-xl bg-muted/60 p-4 text-sm">{t('There are no free times right now. Write to the team in the chat and they will find one with you.')}</p>
          ) : (
            <>
              <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" role="listbox" aria-label={t('Days with free times')}>
                {days.map((d) => (
                  <button
                    key={d.day}
                    type="button"
                    role="option"
                    aria-selected={current?.day === d.day}
                    onClick={() => {
                      setDay(d.day);
                      setSlot(null);
                    }}
                    className={cn(
                      'flex w-20 shrink-0 flex-col items-center rounded-xl border py-2 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      current?.day === d.day ? 'border-primary bg-primary text-primary-foreground shadow' : 'border-border bg-background/60 hover:border-primary/40',
                    )}
                  >
                    <span className="text-[11px] font-semibold uppercase">{formatPlainDay(d.day, t.formatLocale, { weekday: 'short' })}</span>
                    <span className="text-xl font-extrabold leading-tight">{formatPlainDay(d.day, t.formatLocale, { day: 'numeric' })}</span>
                    <span className="text-[11px]">{formatPlainDay(d.day, t.formatLocale, { month: 'short' })}</span>
                    <span className={cn('mt-0.5 text-[10px]', current?.day === d.day ? 'text-primary-foreground/80' : 'text-muted-foreground')}>{t('{count} free', { count: d.slots.length })}</span>
                  </button>
                ))}
              </div>
              {current && (
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6" role="listbox" aria-label={t('Free times')}>
                  {current.slots.map((s) => (
                    <button
                      key={s}
                      type="button"
                      role="option"
                      aria-selected={slot === s}
                      onClick={() => setSlot(s)}
                      className={cn(
                        'min-h-10 rounded-xl border text-sm font-medium tabular-nums transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        slot === s ? 'border-primary bg-primary text-primary-foreground' : 'border-emerald-500/40 bg-emerald-500/5 hover:bg-emerald-500/15',
                      )}
                    >
                      {formatTimeIn(s, tz, t.formatLocale)}
                    </button>
                  ))}
                </div>
              )}
              {slots.data && <p className="text-xs text-muted-foreground">{t('Each meeting is {count} minutes.', { count: slots.data.slotMinutes })}</p>}
            </>
          )}
        </section>
        <form onSubmit={submit} className="space-y-3 rounded-2xl border border-border bg-surface p-4 shadow-sm" aria-labelledby="bk-form">
          <h3 id="bk-form" className="font-semibold">
            {t('About the meeting')}
          </h3>
          <p className={cn('flex items-center gap-1.5 rounded-xl p-2 text-sm', slot ? 'bg-primary/10 font-medium text-primary' : 'bg-muted/60 text-muted-foreground')}>
            <Clock className="size-4" aria-hidden />
            {slot ? `${formatDayIn(slot, tz, t.formatLocale, { weekday: 'long', day: 'numeric', month: 'long' })}, ${formatTimeIn(slot, tz, t.formatLocale)}` : t('Pick a time first')}
          </p>
          <Field id="bk-type" label={t('Meeting type')}>
            <Select value={type} onChange={(e) => setType(e.target.value as ClientMeetingType)}>
              {types.map((k) => (
                <option key={k} value={k}>
                  {t.maybe(CLIENT_MEETING_TYPE_LABELS[k])}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="bk-subject" label={t('Subject *')}>
            <Input value={subject} onChange={(e) => setSubject(e.target.value)} required maxLength={200} />
          </Field>
          <Field id="bk-desc" label={t('What would you like to discuss?')}>
            <Textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={3000} />
          </Field>
          <Field id="bk-contact" label={t('Preferred contact')} hint={t('Phone, Teams, Zoom… whatever suits you.')}>
            <Input value={contact} onChange={(e) => setContact(e.target.value)} maxLength={200} />
          </Field>
          {error && (
            <p role="alert" className="text-sm text-critical">
              {error}
            </p>
          )}
          <Button type="submit" className="w-full" disabled={!slot || !subject.trim() || m.requestMeeting.isPending}>
            {m.requestMeeting.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <CalendarCheck className="size-4" aria-hidden />} {t('Request this meeting')}
          </Button>
        </form>
      </div>
      {(upcoming.length > 0 || past.length > 0) && (
        <section aria-labelledby="bk-mine" className="space-y-3">
          <h3 id="bk-mine" className="font-semibold">
            {t('Your meetings')}
          </h3>
          <ul className="grid gap-3 md:grid-cols-2">
            {[...upcoming, ...past].map((x) => (
              <li key={x.id} className="rounded-2xl border border-border bg-surface p-4 shadow-sm">
                <div className="flex items-center gap-2">
                  <CalendarClock className="size-4 text-primary" aria-hidden />
                  <span className="font-semibold">{x.subject}</span>
                  <span className={cn('ms-auto rounded-full px-2 py-0.5 text-xs font-semibold ring-1', MEETING_STATUS_STYLE[x.status])}>{t.maybe(CLIENT_MEETING_STATUS_LABELS[x.status])}</span>
                </div>
                <p className="mt-1 text-sm text-muted-foreground">
                  {formatDayIn(x.startAt, tz, t.formatLocale, { weekday: 'short', day: 'numeric', month: 'short' })}, {formatTimeIn(x.startAt, tz, t.formatLocale)} – {formatTimeIn(x.endAt, tz, t.formatLocale)} · {t.maybe(CLIENT_MEETING_TYPE_LABELS[x.type])}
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
