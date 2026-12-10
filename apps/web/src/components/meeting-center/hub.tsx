'use client';

import { type MeetingCenterRow, type MeetingListScope } from '@dealflow/types';
import { Button, cn, Skeleton } from '@dealflow/ui';
import { AlarmClock, CalendarCheck2, CalendarClock, CalendarDays, CalendarRange, CalendarX2, CheckCircle2, History, Hourglass, LayoutDashboard, Link2, NotebookPen, Plus, Repeat, Sun, Sunrise, Video } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import * as React from 'react';
import { MeetingsList } from '@/app/app/meetings/meetings-list';
import { useMeetingList, useMeetingOverview } from '@/lib/meeting-center';
import { useT } from '@/lib/i18n';
import { formatTimeIn, zoned } from '@/lib/zoned-time';
import { MeetingActions } from './actions';
import { MeetingCalendar, MeetingCard } from './calendar';
import { MeetingFormDialog } from './meeting-form';
import { isJoinable, StatusBadge, useMeetingZone } from './parts';
import { SyncDialog } from './sync-log';

const TABS = [
  { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { key: 'calendar', label: 'Calendar', icon: CalendarDays },
  { key: 'upcoming', label: 'Upcoming', icon: CalendarClock },
  { key: 'today', label: 'Today', icon: Sun },
  { key: 'pending', label: 'Pending confirmation', icon: Hourglass },
  { key: 'followups', label: 'Follow-ups', icon: Repeat },
  { key: 'history', label: 'Meeting history', icon: History },
  { key: 'synced', label: 'Calendar sync & notes', icon: NotebookPen },
] as const;
type Tab = (typeof TABS)[number]['key'];

/**
 * Meetings (ADR 0146): a dashboard of what is coming, the calendar (year to day), lists, and the older calendar sync
 * and meeting notes, all on the meeting record shared with Client Workspace and SampConnect.
 */
export function MeetingsHub() {
  const t = useT();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const tab = (TABS.some((x) => x.key === params.get('tab')) ? params.get('tab') : 'dashboard') as Tab;
  const [adding, setAdding] = React.useState<{ day?: string; time?: string } | null>(null);
  const go = (next: Tab) => router.replace(`${pathname}?tab=${next}`, { scroll: false });
  const overview = useMeetingOverview();

  return (
    <div className="space-y-6">
      <Hero onAdd={() => setAdding({})} />
      <nav className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1" aria-label={t('Meetings sections')}>
        {TABS.map((x) => {
          const n = x.key === 'pending' ? overview.data?.counts.pending : x.key === 'today' ? overview.data?.counts.today : undefined;
          return (
            <button key={x.key} onClick={() => go(x.key)} aria-current={tab === x.key ? 'page' : undefined} className={cn('inline-flex shrink-0 items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium transition', tab === x.key ? 'bg-foreground text-background shadow' : 'text-muted-foreground hover:bg-muted hover:text-foreground')}>
              <x.icon className="size-4" aria-hidden /> {t.maybe(x.label)}
              {!!n && <span className={cn('rounded-full px-1.5 text-[11px]', tab === x.key ? 'bg-background/20' : 'bg-primary/10 text-primary')}>{n}</span>}
            </button>
          );
        })}
      </nav>
      {tab === 'dashboard' && <Dashboard go={go} />}
      {tab === 'calendar' && <MeetingCalendar onAdd={(day, time) => setAdding({ day, time })} />}
      {(tab === 'upcoming' || tab === 'today' || tab === 'pending' || tab === 'followups' || tab === 'history') && <ScopeList scope={tab} />}
      {tab === 'synced' && (
        <div className="max-w-4xl">
          <p className="mb-3 text-sm text-muted-foreground">{t('Events read from your own Google or Outlook calendar, and meeting notes and recordings. These events also show, greyed, on the calendar.')}</p>
          <MeetingsList />
        </div>
      )}
      {adding && <MeetingFormDialog day={adding.day} time={adding.time} onClose={() => setAdding(null)} onSaved={(m) => router.push(`/app/meetings/${m.id}`)} />}
    </div>
  );
}

function Hero({ onAdd }: { onAdd: () => void }) {
  const t = useT();
  const o = useMeetingOverview();
  const tz = useMeetingZone();
  const [syncOpen, setSyncOpen] = React.useState(false);
  const next = o.data?.next[0];
  return (
    <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-indigo-700 via-violet-700 to-fuchsia-700 p-6 text-white shadow-xl sm:p-8">
      <div aria-hidden className="pointer-events-none absolute -end-16 -top-16 size-64 rounded-full bg-white/10 blur-2xl" />
      <div aria-hidden className="pointer-events-none absolute -bottom-24 start-1/3 size-72 rounded-full bg-fuchsia-400/20 blur-3xl" />
      <div className="relative flex flex-wrap items-end gap-6">
        <div className="min-w-0 flex-1">
          <p className="text-sm uppercase tracking-[0.2em] text-white/70">{new Date().toLocaleDateString(t.formatLocale, { timeZone: tz, weekday: 'long', day: 'numeric', month: 'long' })}</p>
          <h1 className="mt-1 text-3xl font-bold sm:text-4xl">{t('Meetings')}</h1>
          <p className="mt-2 max-w-xl text-white/85">
            {o.data ? t('Today: {today} · This week: {week} · This month: {month}', { today: o.data.counts.today, week: o.data.counts.thisWeek, month: o.data.counts.thisMonth }) : t('Loading…')}
          </p>
          <button type="button" onClick={() => setSyncOpen(true)} className="mt-3 inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1 text-xs transition hover:bg-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">
            <Link2 className="size-3.5" aria-hidden />
            {o.data?.sampconnect.connected ? (o.data.sampconnect.error ? t('SampConnect: could not read the calendar') : t('Synced with SampConnect')) : t('SampConnect not connected')}
            <span className="underline underline-offset-2">{t('Sync log')}</span>
          </button>
          {syncOpen && <SyncDialog onClose={() => setSyncOpen(false)} />}
        </div>
        {next && (
          <Link href={`/app/meetings/${next.id}`} className="w-full max-w-sm rounded-2xl bg-white/15 p-4 backdrop-blur transition hover:bg-white/20 sm:w-auto">
            <p className="text-xs uppercase tracking-widest text-white/70">{t('Next meeting')}</p>
            <p className="mt-1 truncate text-lg font-semibold">{next.company?.name ?? next.title}</p>
            <p className="truncate text-sm text-white/85">{next.title}</p>
            <p className="mt-1 text-sm">
              {new Date(next.startAt).toLocaleDateString(t.formatLocale, { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short' })} · {formatTimeIn(next.startAt, tz, t.formatLocale)}
            </p>
          </Link>
        )}
        <Button onClick={onAdd} className="bg-white text-indigo-700 shadow-lg hover:bg-white/90">
          <Plus className="size-4" aria-hidden /> {t('Add meeting')}
        </Button>
      </div>
    </section>
  );
}

function Dashboard({ go }: { go: (t: Tab) => void }) {
  const t = useT();
  const o = useMeetingOverview();
  const tz = useMeetingZone();
  if (o.isPending) return <Skeleton className="h-64" />;
  if (!o.data) return <p className="text-sm text-critical">{t('Could not load your meetings. Refresh to try again.')}</p>;
  const c = o.data.counts;
  const tiles: { label: string; value: number; icon: typeof Sun; tone: string; tab: Tab }[] = [
    { label: 'Today', value: c.today, icon: Sun, tone: 'from-amber-500 to-orange-500', tab: 'today' },
    { label: 'Tomorrow', value: c.tomorrow, icon: Sunrise, tone: 'from-orange-500 to-rose-500', tab: 'calendar' },
    { label: 'This week', value: c.thisWeek, icon: CalendarRange, tone: 'from-sky-500 to-indigo-500', tab: 'calendar' },
    { label: 'This month', value: c.thisMonth, icon: CalendarDays, tone: 'from-indigo-500 to-violet-500', tab: 'calendar' },
    { label: 'Upcoming', value: c.upcoming, icon: CalendarClock, tone: 'from-violet-500 to-fuchsia-500', tab: 'upcoming' },
    { label: 'Pending confirmation', value: c.pending, icon: Hourglass, tone: 'from-amber-400 to-yellow-500', tab: 'pending' },
    { label: 'Follow-ups', value: c.followUps, icon: Repeat, tone: 'from-teal-500 to-emerald-500', tab: 'followups' },
    { label: 'Completed', value: c.completed, icon: CheckCircle2, tone: 'from-sky-500 to-cyan-500', tab: 'history' },
    { label: 'Cancelled', value: c.cancelled, icon: CalendarX2, tone: 'from-slate-500 to-slate-600', tab: 'history' },
  ];
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-9">
        {tiles.map((x) => (
          <button key={x.label} onClick={() => go(x.tab)} className="group relative overflow-hidden rounded-2xl border border-border bg-surface p-4 text-start shadow-sm transition hover:-translate-y-0.5 hover:shadow-md">
            <span className={cn('inline-flex size-9 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow', x.tone)}>
              <x.icon className="size-4" aria-hidden />
            </span>
            <span className="mt-3 block text-3xl font-bold tabular-nums">{x.value}</span>
            <span className="block text-xs text-muted-foreground">{t.maybe(x.label)}</span>
          </button>
        ))}
      </div>
      <div className="grid gap-6 lg:grid-cols-[3fr_2fr]">
        <section className="space-y-3">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <AlarmClock className="size-5 text-primary" aria-hidden /> {t('Next meetings')}
          </h2>
          {o.data.next.length ? (
            o.data.next.map((m) => (
              <div key={m.id} className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <MeetingCard m={m} tz={tz} />
                </div>
                <MeetingActions m={m} />
              </div>
            ))
          ) : (
            <Empty text={t('No meetings coming up. Add one from the button above or from the calendar.')} />
          )}
        </section>
        <section className="space-y-3">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <CalendarCheck2 className="size-5 text-primary" aria-hidden /> {t('Today’s agenda')}
          </h2>
          {o.data.today.length ? <TodayTable rows={o.data.today} tz={tz} /> : <Empty text={t('Nothing booked today.')} />}
        </section>
      </div>
    </div>
  );
}

function TodayTable({ rows, tz }: { rows: MeetingCenterRow[]; tz: string }) {
  const t = useT();
  const now = Date.now();
  return (
    <ol className="relative space-y-3 border-s-2 border-dashed border-primary/30 ps-5">
      {rows.map((m) => {
        const live = new Date(m.startAt).getTime() <= now && new Date(m.endAt).getTime() > now;
        return (
          <li key={m.id} className="relative">
            <span aria-hidden className={cn('absolute -start-[1.72rem] top-2 size-3 rounded-full ring-4 ring-background', live ? 'animate-pulse bg-rose-500' : 'bg-primary')} />
            <Link href={`/app/meetings/${m.id}`} className="block rounded-xl border border-border bg-surface p-3 shadow-sm transition hover:shadow-md">
              <div className="flex items-center gap-2 text-sm">
                <span className="font-semibold tabular-nums">{formatTimeIn(m.startAt, tz, t.formatLocale)}</span>
                <span className="truncate font-medium">{m.company?.name ?? m.title}</span>
                <StatusBadge status={m.status} className="ms-auto" />
              </div>
              <p className="truncate text-xs text-muted-foreground">{m.title}</p>
              {live && <p className="mt-1 text-xs font-semibold text-rose-600">{t('Happening now')}</p>}
            </Link>
            {isJoinable(m) && (
              <a href={m.meetingLink!} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
                <Video className="size-3.5" aria-hidden /> {t('Join')}
              </a>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function ScopeList({ scope }: { scope: MeetingListScope }) {
  const t = useT();
  const tz = useMeetingZone();
  const [q, setQ] = React.useState('');
  const list = useMeetingList(scope, { q: q.trim() || undefined });
  const rows = React.useMemo(() => list.data ?? [], [list.data]);
  const groups = React.useMemo(() => {
    const map = new Map<string, MeetingCenterRow[]>();
    for (const m of rows) {
      const d = zoned(m.startAt, tz).day;
      map.set(d, [...(map.get(d) ?? []), m]);
    }
    return [...map.entries()];
  }, [rows, tz]);
  return (
    <div className="space-y-4">
      <input aria-label={t('Search meetings')} placeholder={t('Search by company, title or MTG number')} value={q} onChange={(e) => setQ(e.target.value)} className="h-10 w-full max-w-md rounded-xl border border-input bg-surface px-3 text-sm" />
      {list.isPending ? (
        <Skeleton className="h-48" />
      ) : !rows.length ? (
        <Empty text={scope === 'pending' ? t('No meetings waiting for confirmation.') : scope === 'today' ? t('Nothing booked today.') : t('No meetings here yet.')} />
      ) : (
        groups.map(([day, ms]) => (
          <section key={day} className="space-y-2">
            <h3 className="sticky top-0 z-10 bg-background/80 py-1 text-sm font-semibold text-muted-foreground backdrop-blur">
              {new Date(`${day}T12:00:00Z`).toLocaleDateString(t.formatLocale, { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
              <span className="ms-2 rounded-full bg-muted px-2 text-xs">{ms.length}</span>
            </h3>
            {ms.map((m) => (
              <div key={m.id} className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <MeetingCard m={m} tz={tz} />
                </div>
                <MeetingActions m={m} />
              </div>
            ))}
          </section>
        ))
      )}
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <div className="rounded-2xl border border-dashed border-border bg-surface/60 p-8 text-center text-sm text-muted-foreground">
      <CalendarDays className="mx-auto mb-2 size-8" aria-hidden />
      {text}
    </div>
  );
}
