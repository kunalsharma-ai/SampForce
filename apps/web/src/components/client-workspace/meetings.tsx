'use client';

import { CLIENT_CALENDAR_SYNC_LABELS, CLIENT_MEETING_STATUS_LABELS, CLIENT_MEETING_STATUSES, CLIENT_MEETING_TYPE_LABELS, type ClientMeetingRow, type ClientMeetingStatus, isOpenMeeting } from '@dealflow/types';
import { Button, cn, Dialog, DialogContent, DialogDescription, DialogTitle, Field, Input } from '@dealflow/ui';
import { CalendarCheck, CalendarClock, CalendarX, CheckCircle2, Clock, ExternalLink, RefreshCw, UserCog, Video } from 'lucide-react';
import * as React from 'react';
import { Select, Textarea } from '@/components/crm/select';
import { EmptyState } from '@/components/my-organization/parts';
import { useClientMeetings, useClientSettings, useClientTeam, useClientWorkspaceMutations } from '@/lib/client-workspace';
import { useT } from '@/lib/i18n';
import { formatDayIn, formatTimeIn, zoned, zonedToIso } from '@/lib/zoned-time';

export const MEETING_STATUS_STYLE: Record<ClientMeetingStatus, string> = {
  REQUESTED: 'bg-amber-500/15 text-amber-800 ring-amber-500/30 dark:text-amber-300',
  SCHEDULED: 'bg-indigo-500/15 text-indigo-800 ring-indigo-500/30 dark:text-indigo-300',
  CONFIRMED: 'bg-emerald-500/15 text-emerald-800 ring-emerald-500/30 dark:text-emerald-300',
  RESCHEDULED: 'bg-violet-500/15 text-violet-800 ring-violet-500/30 dark:text-violet-300',
  REJECTED: 'bg-rose-500/15 text-rose-800 ring-rose-500/30 dark:text-rose-300',
  CANCELLED: 'bg-slate-500/15 text-slate-700 ring-slate-500/30 dark:text-slate-300',
  COMPLETED: 'bg-sky-500/15 text-sky-800 ring-sky-500/30 dark:text-sky-300',
};

type Action = 'confirm' | 'reject' | 'cancel' | 'reschedule' | 'assign';

/** Meeting requests from clients: confirm with a link, decline, move, assign, cancel, complete. */
export function MeetingsPanel() {
  const t = useT();
  const [status, setStatus] = React.useState<ClientMeetingStatus | ''>('');
  const meetings = useClientMeetings(status || undefined);
  const settings = useClientSettings();
  const m = useClientWorkspaceMutations();
  const [acting, setActing] = React.useState<{ meeting: ClientMeetingRow; action: Action } | null>(null);
  const tz = settings.data?.availability.timeZone ?? 'UTC';
  const now = Date.now();
  const rows = (meetings.data ?? []).slice().sort((a, b) => {
    const live = (x: ClientMeetingRow) => (x.status === 'REQUESTED' ? 0 : isOpenMeeting(x.status) && new Date(x.endAt).getTime() > now ? 1 : 2);
    return live(a) - live(b) || (live(a) < 2 ? a.startAt.localeCompare(b.startAt) : b.startAt.localeCompare(a.startAt));
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Select value={status} onChange={(e) => setStatus(e.target.value as ClientMeetingStatus | '')} aria-label={t('Status')} className="w-auto">
          <option value="">{t('Every meeting')}</option>
          {CLIENT_MEETING_STATUSES.map((s) => (
            <option key={s} value={s}>
              {t.maybe(CLIENT_MEETING_STATUS_LABELS[s])}
            </option>
          ))}
        </Select>
        <p className="text-xs text-muted-foreground">{t('Times are shown in {zone}, the booking calendar’s time zone.', { zone: tz })}</p>
      </div>
      {meetings.isPending ? (
        <p className="text-sm text-muted-foreground">{t('Loading…')}</p>
      ) : rows.length === 0 ? (
        <EmptyState icon={CalendarClock} title={t('No meetings')} text={t('Clients book from the free slots of your calendar. Their requests show here for you to confirm.')} />
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {rows.map((mt) => {
            const open = isOpenMeeting(mt.status);
            return (
              <li key={mt.id} className="rounded-2xl border border-border bg-surface p-4 shadow-sm">
                <div className="flex items-start gap-3">
                  <div className="flex w-16 shrink-0 flex-col items-center rounded-xl bg-primary/10 py-1.5 text-primary">
                    <span className="text-[11px] font-semibold uppercase">{formatDayIn(mt.startAt, tz, t.formatLocale, { month: 'short' })}</span>
                    <span className="text-2xl font-extrabold leading-none">{formatDayIn(mt.startAt, tz, t.formatLocale, { day: 'numeric' })}</span>
                    <span className="text-[11px]">{formatDayIn(mt.startAt, tz, t.formatLocale, { weekday: 'short' })}</span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={cn('rounded-full px-2 py-0.5 text-xs font-semibold ring-1', MEETING_STATUS_STYLE[mt.status])}>{t.maybe(CLIENT_MEETING_STATUS_LABELS[mt.status])}</span>
                      {mt.calendarSync && (
                        <span
                          className={cn('rounded-full px-2 py-0.5 text-xs font-medium', mt.calendarSync.state === 'SYNCED' ? 'bg-sky-500/10 text-sky-700 dark:text-sky-300' : mt.calendarSync.state === 'FAILED' ? 'bg-rose-500/10 text-rose-700 dark:text-rose-300' : 'bg-muted text-muted-foreground')}
                          title={mt.calendarSync.error ?? undefined}
                        >
                          {t.maybe(CLIENT_CALENDAR_SYNC_LABELS[mt.calendarSync.state])}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 font-semibold">{mt.subject}</p>
                    <p className="text-sm text-muted-foreground">
                      {mt.client.companyName} · {t.maybe(CLIENT_MEETING_TYPE_LABELS[mt.type])}
                    </p>
                    <p className="mt-1 inline-flex items-center gap-1 text-sm">
                      <Clock className="size-3.5" aria-hidden /> {formatTimeIn(mt.startAt, tz, t.formatLocale)} – {formatTimeIn(mt.endAt, tz, t.formatLocale)}
                      {mt.clientTimeZone !== tz && <span className="text-xs text-muted-foreground">({t('client: {time} {zone}', { time: formatTimeIn(mt.startAt, mt.clientTimeZone, t.formatLocale), zone: mt.clientTimeZone })})</span>}
                    </p>
                    {mt.description && <p className="mt-1 line-clamp-3 whitespace-pre-wrap text-sm text-muted-foreground">{mt.description}</p>}
                    {mt.agenda && (
                      <div className="mt-1 text-sm">
                        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('Discussion points')}</p>
                        <p className="line-clamp-4 whitespace-pre-wrap">{mt.agenda}</p>
                      </div>
                    )}
                    {mt.preferredContact && <p className="text-xs text-muted-foreground">{t('Preferred contact: {value}', { value: mt.preferredContact })}</p>}
                    {mt.meetingLink && (
                      <a href={mt.meetingLink} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-sm text-primary hover:underline">
                        <Video className="size-3.5" aria-hidden /> {t('Meeting link')} <ExternalLink className="size-3" aria-hidden />
                      </a>
                    )}
                    {mt.assigned.length > 0 && <p className="text-xs text-muted-foreground">{t('With {names}', { names: mt.assigned.map((p) => p.name).join(', ') })}</p>}
                    {mt.teamNote && <p className="mt-1 text-xs italic text-muted-foreground">{mt.teamNote}</p>}
                  </div>
                </div>
                {open && (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {mt.status === 'REQUESTED' && (
                      <>
                        <Button size="sm" onClick={() => setActing({ meeting: mt, action: 'confirm' })}>
                          <CalendarCheck className="size-4" aria-hidden /> {t('Confirm')}
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => setActing({ meeting: mt, action: 'reject' })}>
                          <CalendarX className="size-4" aria-hidden /> {t('Decline')}
                        </Button>
                      </>
                    )}
                    <Button size="sm" variant="outline" onClick={() => setActing({ meeting: mt, action: 'reschedule' })}>
                      <RefreshCw className="size-4" aria-hidden /> {t('Move')}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setActing({ meeting: mt, action: 'assign' })}>
                      <UserCog className="size-4" aria-hidden /> {t('Assign')}
                    </Button>
                    {isOpenMeeting(mt.status) && mt.status !== 'REQUESTED' && new Date(mt.startAt).getTime() < now && (
                      <Button size="sm" variant="ghost" onClick={() => m.meeting.mutate({ id: mt.id, input: { action: 'complete' } })}>
                        <CheckCircle2 className="size-4" aria-hidden /> {t('Mark held')}
                      </Button>
                    )}
                    <Button size="sm" variant="ghost" className="text-critical" onClick={() => setActing({ meeting: mt, action: 'cancel' })}>
                      {t('Cancel meeting')}
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {acting && <ActionDialog meeting={acting.meeting} action={acting.action} timeZone={tz} onClose={() => setActing(null)} />}
    </div>
  );
}

function ActionDialog({ meeting, action, timeZone, onClose }: { meeting: ClientMeetingRow; action: Action; timeZone: string; onClose: () => void }) {
  const t = useT();
  const m = useClientWorkspaceMutations();
  const team = useClientTeam();
  const start = zoned(meeting.startAt, timeZone);
  const [link, setLink] = React.useState(meeting.meetingLink ?? '');
  const [note, setNote] = React.useState('');
  const [day, setDay] = React.useState(start.day);
  const [time, setTime] = React.useState(`${String(Math.floor(start.minutes / 60)).padStart(2, '0')}:${String(start.minutes % 60).padStart(2, '0')}`);
  const [people, setPeople] = React.useState(meeting.assigned.map((p) => p.id));
  const [error, setError] = React.useState<string | null>(null);
  const title: Record<Action, string> = {
    confirm: t('Confirm the meeting'),
    reject: t('Decline the meeting'),
    cancel: t('Cancel the meeting'),
    reschedule: t('Move the meeting'),
    assign: t('Who joins from your team'),
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await m.meeting.mutateAsync({
        id: meeting.id,
        input: {
          action,
          ...(action === 'confirm' || action === 'reschedule' ? { meetingLink: link.trim() || null } : {}),
          ...(action !== 'assign' ? { note: note.trim() || null } : {}),
          ...(action === 'reschedule' ? { startAt: zonedToIso(day, time, timeZone) } : {}),
          ...(action === 'assign' || action === 'confirm' ? { assignedUserIds: people } : {}),
        },
      });
      onClose();
    } catch (err) {
      setError((err as Error).message);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg p-6">
        <DialogTitle className="text-lg font-semibold">{title[action]}</DialogTitle>
        <DialogDescription className="mb-4 text-sm text-muted-foreground">
          {meeting.subject} · {meeting.client.companyName}
        </DialogDescription>
        <form onSubmit={submit} className="space-y-3">
          {action === 'reschedule' && (
            <div className="grid grid-cols-2 gap-3">
              <Field id="mt-day" label={t('Day')}>
                <Input type="date" value={day} onChange={(e) => setDay(e.target.value)} required />
              </Field>
              <Field id="mt-time" label={t('Time ({zone})', { zone: timeZone })}>
                <Input type="time" value={time} onChange={(e) => setTime(e.target.value)} required step={300} />
              </Field>
              <p className="col-span-2 text-xs text-muted-foreground">{t('The new time must be free on the calendar. The client gets an email with the new invitation.')}</p>
            </div>
          )}
          {(action === 'confirm' || action === 'reschedule') && (
            <Field id="mt-link" label={t('Meeting link')} hint={t('Teams, Zoom, Meet or any link. Leave empty if SampConnect adds one.')}>
              <Input value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://" />
            </Field>
          )}
          {(action === 'assign' || action === 'confirm') && (
            <fieldset className="space-y-1.5">
              <legend className="text-sm font-medium">{t('Who joins from your team')}</legend>
              <div className="grid max-h-40 gap-1.5 overflow-y-auto sm:grid-cols-2">
                {(team.data ?? []).map((p) => (
                  <label key={p.id} className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-border px-2.5 text-sm">
                    <input type="checkbox" checked={people.includes(p.id)} onChange={(e) => setPeople(e.target.checked ? [...people, p.id] : people.filter((x) => x !== p.id))} />
                    <span className="truncate">{p.name}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {action !== 'assign' && (
            <Field id="mt-note" label={t('Note to the client')}>
              <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
          )}
          {error && (
            <p role="alert" className="text-sm text-critical">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              {t('Back')}
            </Button>
            <Button type="submit" variant={action === 'cancel' || action === 'reject' ? 'destructive' : 'default'} disabled={m.meeting.isPending}>
              {title[action]}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
