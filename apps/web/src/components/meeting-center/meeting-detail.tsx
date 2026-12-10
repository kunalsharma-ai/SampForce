'use client';

import { isOpenMeeting, MEETING_ORIGIN_LABELS, MEETING_PARTICIPANT_ROLE_LABELS, type MeetingDetail } from '@dealflow/types';
import { Button, cn, Skeleton } from '@dealflow/ui';
import { AlertTriangle, ArrowLeft, Building2, CalendarClock, CalendarX, CheckCircle2, CircleDot, ClipboardList, Clock, ExternalLink, History, Link2, ListChecks, Lock, Mail, Pencil, RefreshCw, Repeat, Users, Video } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import * as React from 'react';
import { PageHelp } from '@/components/page-help';
import { momPdfUrl, useMeeting, useMeetingSyncLog, useMom } from '@/lib/meeting-center';
import { useT } from '@/lib/i18n';
import { formatDayIn } from '@/lib/zoned-time';
import { CloseDialog } from './actions';
import { MeetingFormDialog } from './meeting-form';
import { SyncLogList } from './sync-log';
import { durationLabel, isJoinable, KindLabel, Monogram, STATUS_TONE, StatusBadge, timeRange, useMeetingZone } from './parts';

/**
 * One meeting (ADR 0146): overview, company, participants, agenda, SampConnect, internal notes and the history of every
 * change. The MOM, action items and email history join here in the next parts.
 */
export function MeetingDetailView({ id }: { id: string }) {
  const t = useT();
  const q = useMeeting(id);
  const tz = useMeetingZone();
  const [editing, setEditing] = React.useState(false);
  const [followingUp, setFollowingUp] = React.useState(false);
  const momQ = useMom(id);
  const router = useRouter();
  const [closing, setClosing] = React.useState<'CONFIRMED' | 'COMPLETED' | 'CANCELLED' | null>(null);
  if (q.isPending) return <Skeleton className="h-96" />;
  if (!q.data)
    return (
      <div className="space-y-3">
        <BackLink />
        <p className="rounded-xl border border-critical/40 bg-critical/5 p-4 text-sm">{t('This meeting was not found, or you cannot see it.')}</p>
      </div>
    );
  const m = q.data;
  const open = isOpenMeeting(m.status);
  const client = m.participants.filter((p) => p.role !== 'internal');
  const internal = m.participants.filter((p) => p.role === 'internal');
  return (
    <div className="space-y-6">
      <BackLink />
      <header className={cn('relative overflow-hidden rounded-3xl border border-border bg-surface p-6 shadow-sm border-s-8', STATUS_TONE[m.status].bar)}>
        <div className="flex flex-wrap items-start gap-4">
          <Monogram name={m.company?.name ?? m.title} className="size-14 rounded-2xl text-lg" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={m.status} />
              <KindLabel kind={m.meetingType} />
              {m.referenceNo && <span className="rounded-md bg-muted px-2 py-0.5 font-mono text-xs">{m.referenceNo}</span>}
              <span className="text-xs text-muted-foreground">{t('Made in {place}', { place: t.maybe(MEETING_ORIGIN_LABELS[m.origin]) })}</span>
            </div>
            <div className="mt-1 flex items-center gap-2">
              <h1 className="text-2xl font-bold">{m.title}</h1>
              <PageHelp />
            </div>
            {m.company && (
              <Link href={`/app/companies/${m.company.id}`} className="text-sm font-medium text-primary hover:underline">
                {m.company.name}
              </Link>
            )}
            <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
              <span className="inline-flex items-center gap-1.5">
                <CalendarClock className="size-4 text-muted-foreground" aria-hidden /> {formatDayIn(m.startAt, tz, t.formatLocale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Clock className="size-4 text-muted-foreground" aria-hidden /> {timeRange(m, tz, t.formatLocale)} ({durationLabel(m)})
              </span>
              {m.timeZone !== tz && <span className="text-xs text-muted-foreground">{t('Client time: {time} ({zone})', { time: timeRange(m, m.timeZone, t.formatLocale), zone: m.timeZone })}</span>}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {isJoinable(m) && (
              <Button asChild>
                <a href={m.meetingLink!} target="_blank" rel="noreferrer">
                  <Video className="size-4" aria-hidden /> {t('Join meeting')}
                </a>
              </Button>
            )}
            {m.canEdit && (
              <Button variant="outline" onClick={() => setEditing(true)}>
                <Pencil className="size-4" aria-hidden /> {open ? t('Edit or reschedule') : t('Edit details')}
              </Button>
            )}
            {m.canEdit && open && m.status !== 'CONFIRMED' && (
              <Button variant="outline" onClick={() => setClosing('CONFIRMED')}>
                <CheckCircle2 className="size-4" aria-hidden /> {t('Mark as confirmed')}
              </Button>
            )}
            {m.canEdit && open && (
              <Button variant="outline" onClick={() => setClosing('COMPLETED')}>
                <ListChecks className="size-4" aria-hidden /> {t('Mark as held')}
              </Button>
            )}
            {m.canEdit && open && (
              <Button variant="ghost" className="text-critical" onClick={() => setClosing('CANCELLED')}>
                <CalendarX className="size-4" aria-hidden /> {t('Cancel')}
              </Button>
            )}
          </div>
        </div>
      </header>

      <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
        <div className="space-y-6">
          <Panel icon={Users} title={t('Participants')} tone="from-sky-500 to-indigo-500">
            {client.length ? (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-xs uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <th className="py-2 text-start">{t('Name')}</th>
                      <th className="py-2 text-start">{t('Company')}</th>
                      <th className="py-2 text-start">{t('Designation')}</th>
                      <th className="py-2 text-start">{t('Email')}</th>
                      <th className="py-2 text-start">{t('Meeting role')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {client.map((p, i) => (
                      <tr key={`${p.email ?? p.name}-${i}`}>
                        <td className="py-2 font-medium">{p.name}</td>
                        <td className="py-2">{p.company ?? m.company?.name ?? ''}</td>
                        <td className="py-2">{p.designation ?? ''}</td>
                        <td className="py-2">{p.email ? <a className="text-primary hover:underline" href={`mailto:${p.email}`}>{p.email}</a> : ''}</td>
                        <td className="py-2">{t.maybe(MEETING_PARTICIPANT_ROLE_LABELS[p.role])}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">{t('No client participants added yet.')}</p>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              {m.owner && <Chip strong>{t('Organiser: {name}', { name: m.owner.name })}</Chip>}
              {m.team.filter((u) => u.id !== m.owner?.id).map((u) => <Chip key={u.id}>{u.name}</Chip>)}
              {internal.map((p, i) => <Chip key={`i${i}`}>{p.name}</Chip>)}
            </div>
          </Panel>
          <Panel icon={ClipboardList} title={t('Agenda')} tone="from-violet-500 to-fuchsia-500">
            {m.agenda ? (
              <ol className="list-decimal space-y-1 ps-5 text-sm">
                {m.agenda.split('\n').filter((l) => l.trim()).map((l, i) => <li key={i}>{l.replace(/^[-*•\d.)\s]+/, '')}</li>)}
              </ol>
            ) : (
              <p className="text-sm text-muted-foreground">{t('No agenda yet.')}</p>
            )}
            {m.description && <p className="mt-3 whitespace-pre-wrap text-sm text-muted-foreground">{m.description}</p>}
          </Panel>
          {m.internalNotes !== null && (
            <Panel icon={Lock} title={t('Internal notes')} tone="from-amber-500 to-orange-500">
              <p className="whitespace-pre-wrap text-sm">{m.internalNotes || <span className="text-muted-foreground">{t('None.')}</span>}</p>
              <p className="mt-2 text-xs text-muted-foreground">{t('Only your team sees these. They are never sent to the client, SampConnect or any email.')}</p>
            </Panel>
          )}
          <Panel icon={History} title={t('History')} tone="from-slate-500 to-slate-700">
            <ol className="space-y-3">
              {m.history.map((h) => (
                <li key={h.id} className="flex gap-3 text-sm">
                  <CircleDot className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                  <div>
                    <p>{h.summary}</p>
                    <p className="text-xs text-muted-foreground">
                      {new Date(h.createdAt).toLocaleString(t.formatLocale, { timeZone: tz, dateStyle: 'medium', timeStyle: 'short' })}
                      {h.actor ? ` · ${h.actor.name}` : ''} · {t.maybe(SOURCE_LABELS[h.source] ?? h.source)}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          </Panel>
        </div>
        <aside className="space-y-6">
          <Panel icon={Building2} title={t('Company')} tone="from-emerald-500 to-teal-500">
            {m.company ? (
              <div className="space-y-1 text-sm">
                <p className="font-semibold">{m.company.name}</p>
                {m.company.domain && <p className="text-muted-foreground">{m.company.domain}</p>}
                {(m.company.industry || m.company.country) && <p className="text-muted-foreground">{[m.company.industry, m.company.country].filter(Boolean).join(' · ')}</p>}
                <Link href={`/app/companies/${m.company.id}`} className="inline-flex items-center gap-1 text-primary hover:underline">
                  <ExternalLink className="size-3.5" aria-hidden /> {t('Open the company')}
                </Link>
                <p className="pt-2 text-xs text-muted-foreground">{m.client ? t('Shown in {client}’s Client Workspace.', { client: m.client.companyName }) : t('Not shown in any Client Workspace.')}</p>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">{t('No company linked.')}</p>
            )}
          </Panel>
          <Panel icon={Link2} title={m.platform === 'SAMPCONNECT' ? 'SampConnect' : t('Meeting link')} tone="from-sky-500 to-cyan-500">
            <SyncBox m={m} />
          </Panel>
          <Panel icon={Mail} title={t('Minutes of meeting')} tone="from-fuchsia-500 to-rose-500">
            <MomBox m={m} />
          </Panel>
          <Panel icon={Repeat} title={t('Follow-up meetings')} tone="from-emerald-500 to-teal-600">
            <FollowUpBox m={m} onBook={() => setFollowingUp(true)} />
          </Panel>
        </aside>
      </div>
      {editing && <MeetingFormDialog existing={m} onClose={() => setEditing(false)} />}
      {/* The form takes its first values when it opens, so it waits for the MOM's next-meeting section. */}
      {followingUp && !momQ.isLoading && (
        <MeetingFormDialog
          followUpOf={m}
          day={momQ.data?.content.nextMeeting.date ?? undefined}
          time={momQ.data?.content.nextMeeting.time || undefined}
          agenda={momQ.data?.content.nextMeeting.objective || undefined}
          onClose={() => setFollowingUp(false)}
          onSaved={(saved) => router.push(`/app/meetings/${saved.id}`)}
        />
      )}
      {closing && <CloseDialog m={m} status={closing} onClose={() => setClosing(null)} />}
    </div>
  );
}

const SOURCE_LABELS: Record<string, string> = { meetings: 'Meetings', client_workspace: 'Client Workspace', client: 'The client', sampconnect: 'SampConnect', system: 'SampForce' };

function SyncBox({ m }: { m: MeetingDetail }) {
  const t = useT();
  return (
    <div className="space-y-2 text-sm">
      {m.meetingLink ? (
        <a href={m.meetingLink} target="_blank" rel="noreferrer" className="block truncate text-primary hover:underline">
          {m.meetingLink}
        </a>
      ) : (
        <p className="text-muted-foreground">{m.platform === 'SAMPCONNECT' ? t('The link appears here once SampConnect has the meeting.') : t('No link added.')}</p>
      )}
      {m.platform === 'EXTERNAL' && m.platformName && <p className="text-muted-foreground">{m.platformName}</p>}
      {m.sync.state === 'SYNCED' && (
        <p className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="size-4" aria-hidden /> {t('In SampConnect')}
          {m.sync.syncedAt ? ` · ${new Date(m.sync.syncedAt).toLocaleString(t.formatLocale, { dateStyle: 'short', timeStyle: 'short' })}` : ''}
        </p>
      )}
      {m.sync.state === 'PENDING' && (
        <p className="inline-flex items-center gap-1 text-sky-700 dark:text-sky-300">
          <RefreshCw className="size-4 animate-spin" aria-hidden /> {t('Sending to SampConnect…')}
        </p>
      )}
      {m.sync.state === 'FAILED' && (
        <p className="text-amber-800 dark:text-amber-300">
          <AlertTriangle className="me-1 inline size-4" aria-hidden />
          {t('Not in SampConnect yet: {error} It is sent again automatically.', { error: m.sync.error ?? '' })}
        </p>
      )}
      {!m.sync.state && <p className="text-xs text-muted-foreground">{t('SampConnect calendar is not connected, so this meeting is only in SampForce.')}</p>}
      {(m.sync.state || m.origin === 'SAMPCONNECT') && <MeetingSyncLog id={m.id} />}
    </div>
  );
}

function MeetingSyncLog({ id }: { id: string }) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  const log = useMeetingSyncLog({ meetingId: id, limit: 20 }, open);
  return (
    <details className="pt-1" onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary className="cursor-pointer text-xs font-medium text-primary">{t('Sync log')}</summary>
      <div className="mt-2">{log.isLoading ? <Skeleton className="h-16 w-full" /> : <SyncLogList rows={log.data ?? []} showMeeting={false} />}</div>
    </details>
  );
}

function MomBox({ m }: { m: MeetingDetail }) {
  const t = useT();
  const mom = useMom(m.id);
  if (mom.isLoading) return <Skeleton className="h-16 w-full" />;
  const row = mom.data;
  const started = !!row?.id;
  return (
    <div className="space-y-3 text-sm">
      {started ? (
        <p className="inline-flex items-center gap-2">
          <span className={cn('rounded-full px-2 py-0.5 text-xs font-semibold', row!.status === 'FINAL' ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-200' : 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-200')}>
            {row!.status === 'FINAL' ? t('Final') : t('Draft')}
          </span>
          <span className="text-muted-foreground">{t('{count} action items · {decisions} decisions', { count: row!.content.actions.length, decisions: row!.content.decisions.length })}</span>
        </p>
      ) : (
        <p className="text-muted-foreground">{t('No MOM yet. Write your call notes and they are organised into the 11 sections.')}</p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button asChild size="sm">
          <Link href={`/app/meetings/${m.id}/mom`}>
            <ClipboardList className="size-4" aria-hidden /> {started ? t('Open MOM') : t('Prepare MOM')}
          </Link>
        </Button>
        {started && (
          <Button asChild size="sm" variant="outline">
            <a href={momPdfUrl(m.id, 'client')} download>
              {t('Download PDF')}
            </a>
          </Button>
        )}
      </div>
    </div>
  );
}

/** The meeting this one follows up, and the follow-ups booked from it (ADR 0146). */
function FollowUpBox({ m, onBook }: { m: MeetingDetail; onBook: () => void }) {
  const t = useT();
  const tz = useMeetingZone();
  const row = (x: NonNullable<MeetingDetail['followUpOf']>) => (
    <Link href={`/app/meetings/${x.id}`} className="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 hover:bg-muted">
      <span className="min-w-0">
        <span className="block truncate font-medium">{x.title}</span>
        <span className="text-xs text-muted-foreground">
          {[x.referenceNo, formatDayIn(x.startAt, tz, t.formatLocale, { day: 'numeric', month: 'short', year: 'numeric' })].filter(Boolean).join(' · ')}
        </span>
      </span>
      <StatusBadge status={x.status} />
    </Link>
  );
  return (
    <div className="space-y-3 text-sm">
      {m.followUpOf && (
        <div className="space-y-1">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('Follows up')}</p>
          {row(m.followUpOf)}
        </div>
      )}
      {m.followUps.length > 0 ? (
        <div className="space-y-1">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('Booked from this meeting')}</p>
          {m.followUps.map((x) => (
            <React.Fragment key={x.id}>{row(x)}</React.Fragment>
          ))}
        </div>
      ) : (
        !m.followUpOf && <p className="text-muted-foreground">{t('No follow-up booked yet.')}</p>
      )}
      {m.canEdit && (
        <Button size="sm" variant="outline" onClick={onBook}>
          <Repeat className="size-4" aria-hidden /> {t('Book a follow-up')}
        </Button>
      )}
    </div>
  );
}

function Panel({ icon: Icon, title, tone, children }: { icon: typeof Users; title: string; tone: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-border bg-surface p-5 shadow-sm">
      <h2 className="mb-3 flex items-center gap-2 font-semibold">
        <span className={cn('inline-flex size-8 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow', tone)}>
          <Icon className="size-4" aria-hidden />
        </span>
        {title}
      </h2>
      {children}
    </section>
  );
}

function Chip({ children, strong }: { children: React.ReactNode; strong?: boolean }) {
  return <span className={cn('rounded-full px-3 py-1 text-xs ring-1', strong ? 'bg-primary/10 font-medium text-primary ring-primary/30' : 'ring-border')}>{children}</span>;
}

function BackLink() {
  const t = useT();
  return (
    <Link href="/app/meetings?tab=calendar" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
      <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden /> {t('All meetings')}
    </Link>
  );
}
