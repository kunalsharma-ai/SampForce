'use client';

import { WORK_DAY_STATE_LABEL, WORK_DAY_STATES, type WorkDayState, type WorkPersonDay } from '@dealflow/types';
import { Button, Card, cn, Input, Skeleton } from '@dealflow/ui';
import { ArrowRight, Building2, CalendarClock, MapPin, NotebookPen, Search, Users } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Select } from '@/components/crm/select';
import { ErrorText } from '@/components/revenue/tabs';
import { UserAvatar } from '@/components/people/user-avatar';
import { useT } from '@/lib/i18n';
import { timeOf, useWorkInbox, useWorkOverview } from '@/lib/workpulse';
import { PersonDayCard, StateChip, StatusChip, Tile } from './bits';
import { DayPicker } from './report';

/*
 * The WorkPulse overview (spec 1, 2, 7): summary figures, one card per person with today's state, and for the Super
 * Workspace the department and manager cards. Clicking a card opens the person's daily status.
 */

const STATE_FILTERS: { key: WorkDayState | 'ALL'; tone: string }[] = [
  { key: 'SUBMITTED', tone: 'bg-success' },
  { key: 'IN_PROGRESS', tone: 'bg-[#f59e0b]' },
  { key: 'PENDING', tone: 'bg-[#f97316]' },
  { key: 'NOT_SUBMITTED', tone: 'bg-critical' },
  { key: 'ON_LEAVE', tone: 'bg-[#0ea5e9]' },
  { key: 'REVIEWED', tone: 'bg-[#2563eb]' },
];

export function personHref(d: Pick<WorkPersonDay, 'day' | 'person'>, today: string) {
  return `/app/workpulse/people/${d.person.id}${d.day !== today ? `?day=${d.day}` : ''}`;
}

export function Overview({ onOpenMine }: { onOpenMine: () => void }) {
  const t = useT();
  const [day, setDay] = useState<string | null>(null);
  const q = useWorkOverview(day);
  const [state, setState] = useState<WorkDayState | 'ALL'>('ALL');
  const [text, setText] = useState('');
  const [department, setDepartment] = useState('');
  const [manager, setManager] = useState('');
  const [level, setLevel] = useState('');
  const v = q.data;
  const shown = useMemo(() => {
    if (!v) return [];
    const needle = text.trim().toLowerCase();
    return v.people.filter(
      (d) =>
        (state === 'ALL' || d.state === state) &&
        (!department || d.person.department === department) &&
        (!manager || d.person.managers.some((m) => m.id === manager)) &&
        (!level || d.person.level === level) &&
        (!needle || [d.person.name, d.person.designation, d.person.department, d.person.employeeCode].some((x) => x?.toLowerCase().includes(needle))),
    );
  }, [v, state, text, department, manager, level]);

  if (q.isPending) return <OverviewSkeleton />;
  if (q.error) return <ErrorText error={q.error} />;
  const s = v!.summary;
  const departments = [...new Set(v!.people.map((d) => d.person.department).filter((x): x is string => !!x))].sort();
  const managers = [...new Map(v!.people.flatMap((d) => d.person.managers).map((m) => [m.id, m])).values()].sort((a, b) => a.name.localeCompare(b.name));
  const counts: Record<string, number> = { SUBMITTED: s.submitted, IN_PROGRESS: s.inProgress, PENDING: s.pending, NOT_SUBMITTED: s.notSubmitted, ON_LEAVE: s.onLeave, REVIEWED: s.reviewed };

  return (
    <div className="space-y-6" data-workpulse-overview data-scope={v!.scope}>
      <div className="flex flex-wrap items-center gap-3">
        <DayPicker day={v!.day} today={v!.today} onChange={setDay} />
        {v!.deadline.workingDay && v!.deadline.time ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-3 py-1 text-xs text-muted-foreground">
            <CalendarClock className="size-3.5" aria-hidden />
            {t('Deadline {time}', { time: v!.deadline.time })}
          </span>
        ) : (
          <span className="rounded-full bg-muted px-3 py-1 text-xs text-muted-foreground">{t('Not a working day')}</span>
        )}
      </div>

      {v!.me && <MyDayStrip d={v!.me} today={v!.today} onOpen={onOpenMine} />}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6" data-summary>
        <Tile label={t('People')} value={s.people} tone="bg-[#6366f1]" hint={t('{m} managers · {e} executives', { m: s.managers, e: s.executives })} onClick={() => setState('ALL')} active={state === 'ALL'} />
        {STATE_FILTERS.map((f) => (
          <Tile key={f.key} label={t.maybe(WORK_DAY_STATE_LABEL[f.key as WorkDayState])} value={counts[f.key] ?? 0} tone={f.tone} onClick={() => setState(state === f.key ? 'ALL' : f.key)} active={state === f.key} />
        ))}
        <Tile label={t('Awaiting review')} value={s.awaitingReview} tone="bg-[#7c3aed]" />
        <Tile label={t.maybe('Clarification required')} value={s.clarification} tone="bg-[#ea580c]" />
        <Tile label={t('Working now')} value={s.workingNow ?? '—'} tone="bg-[#10b981]" hint={s.workingNow === null ? t('Nobody uses check-in today') : undefined} />
        <Tile label={t('Activities')} value={s.activities} tone="bg-[#0284c7]" />
        <Tile label={t('Off-site today')} value={s.offsiteToday} tone="bg-[#16a34a]" />
      </div>

      {v!.isSuper && v!.departments.length > 0 && (
        <section className="space-y-3">
          <h3 className="flex items-center gap-2 font-semibold">
            <Building2 className="size-4" aria-hidden />
            {t('By department')}
          </h3>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-departments>
            {v!.departments.map((d) => (
              <button key={d.name} type="button" onClick={() => setDepartment(department === d.name ? '' : d.name)} className={cn('rounded-xl border border-border bg-surface p-3 text-start shadow-sm transition hover:shadow-md', department === d.name && 'ring-2 ring-primary')} data-department={d.name}>
                <p className="truncate font-medium">{t.maybe(d.name)}</p>
                <Stack parts={[{ n: d.submitted, c: 'bg-success' }, { n: d.pending, c: 'bg-[#f97316]' }, { n: d.notSubmitted, c: 'bg-critical' }, { n: d.onLeave, c: 'bg-[#0ea5e9]' }]} total={d.people} />
                <p className="mt-1 text-xs text-muted-foreground">{t('{s} of {n} submitted', { s: d.submitted, n: d.people })}</p>
              </button>
            ))}
          </div>
        </section>
      )}

      {v!.managers.length > 0 && (
        <section className="space-y-3">
          <h3 className="flex items-center gap-2 font-semibold">
            <Users className="size-4" aria-hidden />
            {v!.isSuper ? t('Managers and their teams') : t('Managers in your team')}
          </h3>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" data-managers>
            {v!.managers.map((m) => (
              <Card key={m.manager.id} className="p-4" data-manager-card={m.manager.name}>
                <div className="flex items-center gap-3">
                  <UserAvatar userId={m.manager.id} name={m.manager.name} className="size-10" />
                  <div className="min-w-0 flex-1">
                    <Link href={personHref({ day: v!.day, person: m.manager }, v!.today)} className="block truncate font-semibold hover:text-primary">
                      {m.manager.name}
                    </Link>
                    <p className="truncate text-xs text-muted-foreground">{m.manager.workspace.name}</p>
                  </div>
                  {m.own && <StateChip state={m.own.state} />}
                </div>
                <Stack parts={[{ n: m.reviewed, c: 'bg-[#2563eb]' }, { n: m.submitted - m.reviewed, c: 'bg-success' }, { n: m.pending, c: 'bg-[#f97316]' }]} total={m.team} />
                <p className="mt-1 text-xs text-muted-foreground">
                  {t('Team {n}: {s} submitted, {r} reviewed, {w} awaiting review', { n: m.team, s: m.submitted, r: m.reviewed, w: m.awaitingReview })}
                </p>
                <Button size="sm" variant="ghost" className="mt-1 px-0" onClick={() => setManager(manager === m.manager.id ? '' : m.manager.id)}>
                  {manager === m.manager.id ? t('Show everyone') : t('Show this team')}
                </Button>
              </Card>
            ))}
          </div>
        </section>
      )}

      <section className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="me-auto font-semibold">{t('Daily work status by person')}</h3>
          <div className="relative">
            <Search className="pointer-events-none absolute start-2.5 top-2.5 size-4 text-muted-foreground" aria-hidden />
            <Input aria-label={t('Search people')} placeholder={t('Search people')} className="h-9 w-52 ps-8" value={text} onChange={(e) => setText(e.target.value)} />
          </div>
          {departments.length > 0 && (
            <Select aria-label={t('Department')} className="h-9 w-44" value={department} onChange={(e) => setDepartment(e.target.value)}>
              <option value="">{t('All departments')}</option>
              {departments.map((d) => (
                <option key={d} value={d}>
                  {t.maybe(d)}
                </option>
              ))}
            </Select>
          )}
          {managers.length > 1 && (
            <Select aria-label={t('Manager')} className="h-9 w-44" value={manager} onChange={(e) => setManager(e.target.value)}>
              <option value="">{t('All managers')}</option>
              {managers.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </Select>
          )}
          {v!.isSuper && (
            <Select aria-label={t('Level')} className="h-9 w-36" value={level} onChange={(e) => setLevel(e.target.value)}>
              <option value="">{t('All levels')}</option>
              <option value="MANAGER">{t.maybe('Managers')}</option>
              <option value="EXECUTIVE">{t.maybe('Executives')}</option>
            </Select>
          )}
          <Select aria-label={t('Status')} className="h-9 w-40" value={state} onChange={(e) => setState(e.target.value as WorkDayState | 'ALL')}>
            <option value="ALL">{t('All statuses')}</option>
            {WORK_DAY_STATES.map((k) => (
              <option key={k} value={k}>
                {t.maybe(WORK_DAY_STATE_LABEL[k])}
              </option>
            ))}
          </Select>
        </div>
        {shown.length ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-people>
            {shown.map((d) => (
              <PersonDayCard key={d.person.id} d={d} href={personHref(d, v!.today)} />
            ))}
          </div>
        ) : (
          <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">{v!.people.length ? t('Nobody matches these filters.') : t('Nobody reports to you yet.')}</p>
        )}
      </section>

      {v!.upcoming.length > 0 && (
        <Card className="p-4" data-upcoming>
          <h3 className="mb-2 flex items-center gap-2 font-semibold">
            <MapPin className="size-4" aria-hidden />
            {t('Meetings and visits recorded today')}
          </h3>
          <ul className="divide-y divide-border text-sm">
            {v!.upcoming.map((u) => (
              <li key={u.activityId} className="flex flex-wrap items-center gap-2 py-2">
                <span className="w-14 tabular-nums text-muted-foreground">{u.startTime ?? '—'}</span>
                <span className="font-medium">{u.title}</span>
                <span className="text-muted-foreground">· {u.person.name}</span>
                {u.location && <span className="text-muted-foreground">· {u.location}</span>}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

function Stack({ parts, total }: { parts: { n: number; c: string }[]; total: number }) {
  return (
    <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
      {parts.map((p, i) => (p.n > 0 ? <span key={i} className={p.c} style={{ width: `${(p.n / Math.max(total, 1)) * 100}%` }} /> : null))}
    </div>
  );
}

function MyDayStrip({ d, today, onOpen }: { d: WorkPersonDay; today: string; onOpen: () => void }) {
  const t = useT();
  const done = d.state === 'SUBMITTED' || d.state === 'REVIEWED';
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-gradient-to-r from-[#dc2626]/10 via-[#f59e0b]/10 to-transparent p-4" data-my-day-strip>
      <NotebookPen className="size-6 text-[#dc2626]" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{d.day === today ? t('Your daily work status today') : t('Your daily work status')}</p>
        <p className="text-sm text-muted-foreground">{t('{n} activities recorded.', { n: d.counts.activities })}</p>
      </div>
      <StateChip state={d.state} />
      {d.status && d.status !== 'DRAFT' && <StatusChip status={d.status} />}
      <Button onClick={onOpen} variant={done ? 'outline' : 'default'} data-open-my-day>
        {done ? t('Open my report') : t('Complete Today’s Work Status')}
        <ArrowRight className="ms-1.5 size-4 rtl:rotate-180" aria-hidden />
      </Button>
    </div>
  );
}

function OverviewSkeleton() {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-20" />
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-36" />
        ))}
      </div>
    </div>
  );
}

/** Reports sent to the caller and still waiting for a review or an answer. */
export function ReviewInbox() {
  const t = useT();
  const q = useWorkInbox();
  if (q.isPending) return <Skeleton className="h-48" />;
  if (q.error) return <ErrorText error={q.error} />;
  if (!q.data.length) return <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">{t('No reports are waiting for your review.')}</p>;
  return (
    <ul className="space-y-2" data-review-inbox>
      {q.data.map((r) => (
        <li key={r.id}>
          <Link href={`/app/workpulse/reports/${r.id}`} className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-surface p-3 shadow-sm transition hover:shadow-md" data-inbox-row={r.person.name}>
            <UserAvatar userId={r.person.id} name={r.person.name} className="size-9" />
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{r.person.name}</p>
              <p className="truncate text-xs text-muted-foreground">{r.summary || t('{n} activities recorded.', { n: r.counts.activities })}</p>
            </div>
            <span className="text-xs text-muted-foreground">{r.day}</span>
            {r.submittedAt && <span className="text-xs text-muted-foreground">{timeOf(r.submittedAt, t.formatLocale)}</span>}
            <StatusChip status={r.status} />
          </Link>
        </li>
      ))}
    </ul>
  );
}
