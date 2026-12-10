'use client';

import {
  WORK_RANGE_LABEL,
  WORK_RANGES,
  WORK_REPORT_STATUS_LABEL,
  WORK_REPORT_STATUSES,
  type WorkCalendarItem,
  type WorkHistoryQuery,
  type WorkRange,
  type WorkReportStatus,
} from '@dealflow/types';
import { Button, Card, cn, Input, Skeleton } from '@dealflow/ui';
import { ChevronLeft, ChevronRight, FileSpreadsheet } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Select } from '@/components/crm/select';
import { ErrorText } from '@/components/revenue/tabs';
import { downloadFile } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { dateTimeOf, historyQuery, longDay, shiftDay, useWorkAnalytics, useWorkCalendar, useWorkHistory } from '@/lib/workpulse';
import { CountsLine, Duration, StatusChip, Tile } from './bits';
import { PdfButton } from './report';

/*
 * Work history, the calendar and timeline, and the analytics (spec 8, 9, 7). The same filters drive the PDF and Excel
 * exports, so what is downloaded is what is on the screen.
 */

export type Filters = Partial<WorkHistoryQuery>;

function usePeopleChoices() {
  // The people the caller may pick come with any history answer; one day is the cheapest to ask for.
  const q = useWorkHistory({ range: 'TODAY' });
  return q.data?.people ?? [];
}

export function FilterBar({ f, onChange, ranges = true }: { f: Filters; onChange: (f: Filters) => void; ranges?: boolean }) {
  const t = useT();
  const people = usePeopleChoices();
  const departments = [...new Set(people.map((p) => p.department).filter((d): d is string => !!d))].sort();
  const managers = people.filter((p) => p.level === 'MANAGER');
  const set = (patch: Filters) => onChange({ ...f, ...patch });
  return (
    <div className="flex flex-wrap items-end gap-2" data-filter-bar>
      {ranges && (
        <Select aria-label={t('Period')} className="h-9 w-44" value={f.range ?? 'THIS_MONTH'} onChange={(e) => set({ range: e.target.value as WorkRange })} data-range>
          {WORK_RANGES.map((r) => (
            <option key={r} value={r}>
              {t.maybe(WORK_RANGE_LABEL[r])}
            </option>
          ))}
        </Select>
      )}
      {ranges && f.range === 'CUSTOM' && (
        <>
          <Input type="date" aria-label={t('From')} className="h-9 w-40" value={f.from ?? ''} onChange={(e) => set({ from: e.target.value || undefined })} />
          <Input type="date" aria-label={t('To')} className="h-9 w-40" value={f.to ?? ''} onChange={(e) => set({ to: e.target.value || undefined })} />
        </>
      )}
      {people.length > 1 && (
        <Select aria-label={t('Person')} className="h-9 w-48" value={f.userId ?? ''} onChange={(e) => set({ userId: e.target.value || undefined })} data-person-filter>
          <option value="">{t('Everyone I can see')}</option>
          {people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
      )}
      {departments.length > 0 && !f.userId && (
        <Select aria-label={t('Department')} className="h-9 w-44" value={f.department ?? ''} onChange={(e) => set({ department: e.target.value || undefined })}>
          <option value="">{t('All departments')}</option>
          {departments.map((d) => (
            <option key={d} value={d}>
              {t.maybe(d)}
            </option>
          ))}
        </Select>
      )}
      {managers.length > 0 && !f.userId && (
        <Select aria-label={t('Manager')} className="h-9 w-44" value={f.managerId ?? ''} onChange={(e) => set({ managerId: e.target.value || undefined })}>
          <option value="">{t('All managers')}</option>
          {managers.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </Select>
      )}
    </div>
  );
}

const ready = (f: Filters) => f.range !== 'CUSTOM' || (!!f.from && !!f.to && f.from <= f.to);

export function HistoryTab() {
  const t = useT();
  const [f, setF] = useState<Filters>({ range: 'THIS_MONTH' });
  const [xlsxError, setXlsxError] = useState<Error | null>(null);
  const q = useWorkHistory(f, ready(f));
  const query = historyQuery(f);
  return (
    <div className="space-y-4" data-workpulse-history>
      <div className="flex flex-wrap items-end gap-2">
        <FilterBar f={f} onChange={setF} />
        <Select aria-label={t('Status')} className="h-9 w-44" value={f.status ?? ''} onChange={(e) => setF({ ...f, status: (e.target.value || undefined) as WorkReportStatus | undefined })}>
          <option value="">{t('All statuses')}</option>
          {WORK_REPORT_STATUSES.filter((s) => s !== 'DRAFT').map((s) => (
            <option key={s} value={s}>
              {t.maybe(WORK_REPORT_STATUS_LABEL[s])}
            </option>
          ))}
        </Select>
        <div className="ms-auto flex flex-wrap gap-2">
          <PdfButton query={query} label={t('Download PDF')} name="workpulse.pdf" />
          <span className="inline-flex flex-col">
            <Button variant="outline" size="sm" onClick={() => downloadFile(`/workpulse/export.xlsx${query}`, 'workpulse.xlsx').catch((e: Error) => setXlsxError(e))} data-download-xlsx>
              <FileSpreadsheet className="me-1.5 size-4" aria-hidden />
              {t('Download Excel')}
            </Button>
            <ErrorText error={xlsxError} />
          </span>
        </div>
      </div>
      {!ready(f) ? (
        <p className="text-sm text-muted-foreground">{t.maybe('Choose the first and last day.')}</p>
      ) : q.isPending ? (
        <Skeleton className="h-64" />
      ) : q.error ? (
        <ErrorText error={q.error} />
      ) : (
        <>
          <p className="text-sm text-muted-foreground" data-history-range>
            {q.data.from === q.data.to ? longDay(q.data.from, t.formatLocale) : `${longDay(q.data.from, t.formatLocale)} – ${longDay(q.data.to, t.formatLocale)}`}
          </p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <Tile label={t('Reports')} value={q.data.totals.reports} tone="bg-[#6366f1]" />
            <Tile label={t.maybe('Reviewed')} value={q.data.totals.reviewed} tone="bg-[#2563eb]" />
            <Tile label={t('Activities')} value={q.data.totals.activities} tone="bg-[#0284c7]" />
            <Tile label={t('Calls')} value={q.data.totals.calls} tone="bg-[#dc2626]" />
            <Tile label={t('Meetings')} value={q.data.totals.meetings} tone="bg-[#7c3aed]" />
            <Tile label={t('Time recorded')} value={`${Math.round(q.data.totals.minutesRecorded / 6) / 10} h`} tone="bg-[#16a34a]" />
          </div>
          {q.data.rows.length ? (
            <Card className="overflow-x-auto p-0">
              <table className="w-full min-w-[720px] text-sm" data-history-table>
                <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2">{t('Date')}</th>
                    <th className="px-3 py-2">{t('Person')}</th>
                    <th className="px-3 py-2">{t('Activities')}</th>
                    <th className="px-3 py-2">{t('Summary')}</th>
                    <th className="px-3 py-2">{t('Submitted')}</th>
                    <th className="px-3 py-2">{t('Status')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {q.data.rows.map((r) => (
                    <tr key={r.id} className="hover:bg-muted/40" data-history-row={r.day}>
                      <td className="whitespace-nowrap px-3 py-2">
                        <Link href={`/app/workpulse/reports/${r.id}`} className="font-medium hover:text-primary">
                          {longDay(r.day, t.formatLocale)}
                        </Link>
                      </td>
                      <td className="px-3 py-2">{r.person.name}</td>
                      <td className="px-3 py-2">
                        <CountsLine counts={r.counts} />
                      </td>
                      <td className="max-w-xs truncate px-3 py-2 text-muted-foreground">{r.summary}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">{dateTimeOf(r.submittedAt, t.formatLocale)}</td>
                      <td className="px-3 py-2">
                        <StatusChip status={r.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          ) : (
            <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">{t.maybe('No daily work status was submitted in this period.')}</p>
          )}
        </>
      )}
    </div>
  );
}

const monthOf = (day: string) => day.slice(0, 7);
function monthBounds(month: string) {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` };
}
function shiftMonth(month: string, by: number) {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
}

/** A month of recorded activities, and the chosen day as a timeline. Unrecorded time is just empty, never "inactive". */
export function CalendarTab({ today }: { today: string }) {
  const t = useT();
  const [month, setMonth] = useState(monthOf(today));
  const [f, setF] = useState<Filters>({});
  const [picked, setPicked] = useState(today);
  const { from, to } = monthBounds(month);
  const q = useWorkCalendar({ ...f, range: 'CUSTOM', from, to });
  const byDay = useMemo(() => {
    const m = new Map<string, WorkCalendarItem[]>();
    for (const i of q.data?.items ?? []) m.set(i.day, [...(m.get(i.day) ?? []), i]);
    return m;
  }, [q.data]);
  const submitted = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of q.data?.submittedDays ?? []) m.set(s.day, (m.get(s.day) ?? 0) + 1);
    return m;
  }, [q.data]);
  const first = new Date(`${from}T00:00:00Z`);
  const lead = (first.getUTCDay() + 6) % 7;
  const days = Array.from({ length: Number(to.slice(8)) }, (_, i) => shiftDay(from, i));
  const weekdays = Array.from({ length: 7 }, (_, i) => new Intl.DateTimeFormat(t.formatLocale, { weekday: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, 1 + i))));
  const label = new Intl.DateTimeFormat(t.formatLocale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(first);
  return (
    <div className="space-y-4" data-workpulse-calendar>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="icon" aria-label={t('Previous month')} onClick={() => setMonth(shiftMonth(month, -1))}>
          <ChevronLeft className="size-4" aria-hidden />
        </Button>
        <h3 className="min-w-40 text-center text-lg font-semibold">{label}</h3>
        <Button variant="outline" size="icon" aria-label={t('Next month')} disabled={month >= monthOf(today)} onClick={() => setMonth(shiftMonth(month, 1))}>
          <ChevronRight className="size-4" aria-hidden />
        </Button>
        <div className="ms-auto">
          <FilterBar f={f} onChange={setF} ranges={false} />
        </div>
      </div>
      {q.error ? (
        <ErrorText error={q.error} />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[1fr_22rem]">
          <Card className="p-3">
            <div className="grid grid-cols-7 gap-1 text-center text-xs font-medium text-muted-foreground">
              {weekdays.map((w) => (
                <span key={w}>{w}</span>
              ))}
            </div>
            <div className="mt-1 grid grid-cols-7 gap-1">
              {Array.from({ length: lead }, (_, i) => (
                <span key={`lead-${i}`} />
              ))}
              {days.map((d) => {
                const items = byDay.get(d) ?? [];
                return (
                  <button
                    key={d}
                    type="button"
                    disabled={d > today}
                    onClick={() => setPicked(d)}
                    className={cn('flex min-h-20 flex-col rounded-lg border border-border p-1 text-start transition hover:bg-muted/50 disabled:opacity-40', picked === d && 'ring-2 ring-primary', d === today && 'bg-primary/5')}
                    data-calendar-day={d}
                  >
                    <span className="flex items-center justify-between text-xs font-semibold">
                      {Number(d.slice(8))}
                      {submitted.get(d) ? <span className="size-2 rounded-full bg-success" title={t('Submitted')} /> : null}
                    </span>
                    <span className="mt-1 flex flex-wrap gap-0.5">
                      {items.slice(0, 6).map((i) => (
                        <span key={i.id} className="h-1.5 w-3 rounded-full" style={{ background: i.category.colour }} />
                      ))}
                    </span>
                    {items.length > 0 && <span className="mt-auto text-[10px] text-muted-foreground">{t('{n} recorded', { n: items.length })}</span>}
                  </button>
                );
              })}
            </div>
          </Card>
          <Timeline day={picked} items={byDay.get(picked) ?? []} loading={q.isPending} />
        </div>
      )}
    </div>
  );
}

function Timeline({ day, items, loading }: { day: string; items: WorkCalendarItem[]; loading: boolean }) {
  const t = useT();
  const sorted = [...items].sort((a, b) => (a.startTime ?? '99').localeCompare(b.startTime ?? '99'));
  return (
    <Card className="p-4" data-timeline={day}>
      <h3 className="font-semibold">{longDay(day, t.formatLocale)}</h3>
      <p className="mb-3 text-xs text-muted-foreground">{t('Only recorded activities show here. Empty time is not counted as inactivity.')}</p>
      {loading ? (
        <Skeleton className="h-40" />
      ) : !sorted.length ? (
        <p className="text-sm text-muted-foreground">{t('No activities recorded for this day.')}</p>
      ) : (
        <ol className="relative space-y-3 border-s-2 border-border ps-4">
          {sorted.map((i) => (
            <li key={i.id} className="relative">
              <span className="absolute -start-[23px] top-1 size-3 rounded-full ring-2 ring-surface" style={{ background: i.category.colour }} />
              <Link href={`/app/workpulse/reports/${i.reportId}`} className="block rounded-lg p-1 hover:bg-muted/50">
                <p className="text-xs tabular-nums text-muted-foreground">{i.startTime ? `${i.startTime}${i.endTime ? ` – ${i.endTime}` : ''}` : t.maybe('No time recorded')}</p>
                <p className="text-sm font-medium">{i.title}</p>
                <p className="text-xs text-muted-foreground">{[t.maybe(i.category.label), i.person.name, i.company, i.location].filter(Boolean).join(' · ')}</p>
              </Link>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

const pct = (n: number) => `${Math.round(n)}%`;

/** Submission rates and where the time went, from the recorded reports only. */
export function AnalyticsTab() {
  const t = useT();
  const [f, setF] = useState<Filters>({ range: 'THIS_MONTH' });
  const q = useWorkAnalytics(f);
  return (
    <div className="space-y-4" data-workpulse-analytics>
      <FilterBar f={f} onChange={setF} />
      {!ready(f) ? null : q.isPending ? (
        <Skeleton className="h-64" />
      ) : q.error ? (
        <ErrorText error={q.error} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <Tile label={t('Expected reports')} value={q.data.totals.expected} tone="bg-[#6366f1]" />
            <Tile label={t('Submitted')} value={q.data.totals.submitted} tone="bg-success" />
            <Tile label={t('On time')} value={q.data.totals.onTime} tone="bg-[#10b981]" />
            <Tile label={t('Late')} value={q.data.totals.late} tone="bg-[#f97316]" />
            <Tile label={t('Missing')} value={q.data.totals.missing} tone="bg-critical" />
            <Tile label={t('Submission rate')} value={pct(q.data.totals.rate)} tone="bg-[#2563eb]" />
          </div>
          <Card className="p-4">
            <h3 className="mb-3 font-semibold">{t('Submissions per day')}</h3>
            <div className="flex h-40 items-end gap-1 overflow-x-auto" data-daily-chart>
              {q.data.daily.map((d) => {
                const total = Math.max(d.expected, 1);
                return (
                  <div key={d.day} className="flex h-full min-w-4 flex-1 flex-col justify-end" title={`${d.day}: ${d.onTime} / ${d.late} / ${d.missing}`}>
                    <span className="bg-critical/70" style={{ height: `${(d.missing / total) * 100}%` }} />
                    <span className="bg-[#f97316]" style={{ height: `${(d.late / total) * 100}%` }} />
                    <span className="rounded-b-sm bg-success" style={{ height: `${(d.onTime / total) * 100}%` }} />
                  </div>
                );
              })}
            </div>
            <div className="mt-2 flex flex-wrap gap-3 text-xs text-muted-foreground">
              <Legend c="bg-success" l={t('On time')} />
              <Legend c="bg-[#f97316]" l={t('Late')} />
              <Legend c="bg-critical/70" l={t('Missing')} />
            </div>
          </Card>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="p-4">
              <h3 className="mb-3 font-semibold">{t('Activities by category')}</h3>
              <ul className="space-y-2" data-by-category>
                {q.data.byCategory.map((c) => {
                  const max = Math.max(...q.data.byCategory.map((x) => x.activities), 1);
                  return (
                    <li key={c.category.key} className="text-sm">
                      <div className="flex justify-between gap-2">
                        <span className="truncate">{t.maybe(c.category.label)}</span>
                        <span className="tabular-nums text-muted-foreground">
                          {c.activities}
                          {c.minutes ? <> · <Duration minutes={c.minutes} /></> : null}
                        </span>
                      </div>
                      <div className="mt-1 h-2 rounded-full bg-muted">
                        <div className="h-2 rounded-full" style={{ width: `${(c.activities / max) * 100}%`, background: c.category.colour }} />
                      </div>
                    </li>
                  );
                })}
                {!q.data.byCategory.length && <li className="text-sm text-muted-foreground">{t('No activities recorded in this period.')}</li>}
              </ul>
            </Card>
            <RateTable title={t('By department')} rows={q.data.byDepartment.map((d) => ({ key: d.name, name: t.maybe(d.name), expected: d.expected, submitted: d.submitted, rate: d.rate }))} />
            <RateTable title={t('By manager')} rows={q.data.byManager.map((m) => ({ key: m.manager.id, name: m.manager.name, expected: m.expected, submitted: m.submitted, rate: m.rate }))} />
            <RateTable title={t('By person')} rows={q.data.people.map((p) => ({ key: p.person.id, name: p.person.name, expected: p.expected, submitted: p.submitted, rate: p.rate }))} />
          </div>
        </>
      )}
    </div>
  );
}

function Legend({ c, l }: { c: string; l: string }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span className={cn('size-2.5 rounded-sm', c)} aria-hidden />
      {l}
    </span>
  );
}

function RateTable({ title, rows }: { title: string; rows: { key: string; name: string; expected: number; submitted: number; rate: number }[] }) {
  const t = useT();
  if (!rows.length) return null;
  return (
    <Card className="p-4">
      <h3 className="mb-3 font-semibold">{title}</h3>
      <ul className="space-y-2">
        {rows.map((r) => (
          <li key={r.key} className="text-sm">
            <div className="flex justify-between gap-2">
              <span className="truncate">{r.name}</span>
              <span className="tabular-nums text-muted-foreground">{t('{s} of {n}', { s: r.submitted, n: r.expected })} · {pct(r.rate)}</span>
            </div>
            <div className="mt-1 h-2 rounded-full bg-muted">
              <div className={cn('h-2 rounded-full', r.rate >= 90 ? 'bg-success' : r.rate >= 60 ? 'bg-[#f59e0b]' : 'bg-critical')} style={{ width: `${Math.min(100, r.rate)}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}
