'use client';

import type { CourseProgressRow, CourseProgressView } from '@dealflow/types';
import { Button, cn, Input, Skeleton } from '@dealflow/ui';
import { AlertTriangle, CheckCircle2, ClipboardCheck, MessageSquareText, PlayCircle, Search, StickyNote, Users, XCircle } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useT } from '@/lib/i18n';
import { useCourseProgress } from '@/lib/learning';
import { Bar, dateText, EmptyState, ErrorLine, pct, StatTile, StatusBadge } from './bits';
import { NotesDialog, Stars } from './feedback-notes';

/*
 * Who was given a course, who attempted it, their attempts and marks, their notes and their feedback (ADR 0109).
 */

type Filter = 'all' | 'attempted' | 'notAttempted' | 'passed' | 'failed' | 'overdue';

const SEGMENTS = [
  { key: 'passed', label: 'Passed', color: '#10b981' },
  { key: 'failed', label: 'Failed', color: '#f43f5e' },
  { key: 'awaitingMarking', label: 'Awaiting marking', color: '#f59e0b' },
  { key: 'inProgress', label: 'In progress', color: '#0ea5e9' },
  { key: 'notStarted', label: 'Not started', color: '#94a3b8' },
] as const;

/** A stacked bar of where everyone is on the course, with a legend that says each count. */
export function StatusStrip({ summary }: { summary: CourseProgressView['summary'] }) {
  const t = useT();
  const total = Math.max(1, summary.assigned);
  return (
    <div className="space-y-3" data-status-strip>
      <div className="flex h-4 w-full overflow-hidden rounded-full bg-muted" role="img" aria-label={SEGMENTS.map((s) => `${t(s.label)}: ${summary[s.key]}`).join(', ')}>
        {SEGMENTS.map((s) => (summary[s.key] > 0 ? <span key={s.key} style={{ width: `${(summary[s.key] / total) * 100}%`, background: s.color }} className="h-full transition-[width] duration-700" data-segment={s.key} /> : null))}
      </div>
      <ul className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
        {SEGMENTS.map((s) => (
          <li key={s.key} className="inline-flex items-center gap-2" data-legend={s.key}>
            <span className="size-3 rounded-full" style={{ background: s.color }} aria-hidden />
            <span className="text-muted-foreground">{t(s.label)}</span>
            <span className="font-semibold tabular-nums">{summary[s.key]}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function CourseProgress({ moduleId }: { moduleId: string }) {
  const t = useT();
  const q = useCourseProgress(moduleId);
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const [notesOf, setNotesOf] = useState<{ id: string; name: string } | null>(null);
  const rows = useMemo(() => {
    const list = q.data?.rows ?? [];
    const needle = search.trim().toLowerCase();
    return list.filter((r) => {
      if (needle && !`${r.user.name} ${r.user.workspace ?? ''}`.toLowerCase().includes(needle)) return false;
      if (filter === 'attempted') return r.attemptsUsed > 0;
      if (filter === 'notAttempted') return r.attemptsUsed === 0;
      if (filter === 'passed') return r.passed === true;
      if (filter === 'failed') return r.status === 'FAILED';
      if (filter === 'overdue') return r.overdue;
      return true;
    });
  }, [q.data, filter, search]);

  if (q.isLoading) return <Skeleton className="h-80 rounded-2xl" />;
  if (q.error || !q.data) return <ErrorLine error={q.error ?? new Error()} />;
  const v = q.data;
  const s = v.summary;
  return (
    <div className="space-y-6" data-course-progress>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <StatTile icon={Users} label={t('Assigned')} value={s.assigned} from="#6366f1" to="#8b5cf6" />
        <StatTile icon={ClipboardCheck} label={t('Attempted')} value={s.attempted} from="#0ea5e9" to="#6366f1" />
        <StatTile icon={PlayCircle} label={t('Not attempted')} value={Math.max(0, s.assigned - s.attempted)} from="#94a3b8" to="#64748b" />
        <StatTile icon={CheckCircle2} label={t('Passed')} value={s.passed} from="#10b981" to="#14b8a6" />
        <StatTile icon={XCircle} label={t('Failed')} value={s.failed} from="#f43f5e" to="#db2777" />
        <StatTile icon={AlertTriangle} label={t('Overdue')} value={s.overdue} from="#ef4444" to="#f97316" />
      </div>

      <section className="lrn-tile space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="font-semibold">{t('Where everyone is')}</h3>
          <p className="text-xs text-muted-foreground">{t('Pass mark {score}', { score: v.passMark })} · {t.plural('learning.marks', v.totalMarks)}</p>
        </div>
        {s.assigned ? <StatusStrip summary={s} /> : <p className="text-sm text-muted-foreground">{t('Nobody has this course yet. Send it to people in the Send to step.')}</p>}
      </section>

      {s.assigned > 0 && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                ['all', t('Everyone')],
                ['attempted', t('Attempted')],
                ['notAttempted', t('Not attempted')],
                ['passed', t('Passed')],
                ['failed', t('Failed')],
                ['overdue', t('Overdue')],
              ] as const
            ).map(([k, label]) => (
              <button key={k} type="button" onClick={() => setFilter(k)} aria-pressed={filter === k} className={cn('rounded-full px-3 py-1 text-xs font-medium', filter === k ? 'bg-foreground text-background' : 'bg-muted text-muted-foreground hover:text-foreground')} data-progress-filter={k}>
                {label}
              </button>
            ))}
            <div className="relative ms-auto w-full sm:w-64">
              <Search className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('Search people')} aria-label={t('Search people')} className="ps-8" />
            </div>
          </div>
          {rows.length ? (
            <div className="overflow-x-auto rounded-2xl border bg-surface">
              <table className="w-full min-w-[54rem] text-sm" data-progress-table>
                <thead className="bg-muted/50 text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="p-3 text-start">{t('Person')}</th>
                    <th className="p-3 text-start">{t('Status')}</th>
                    <th className="w-32 p-3 text-start">{t('Progress')}</th>
                    <th className="p-3 text-end">{t('Attempts')}</th>
                    <th className="p-3 text-end">{t('Best marks')}</th>
                    <th className="p-3 text-end">{t('Last score')}</th>
                    <th className="p-3 text-end">{t('Time spent')}</th>
                    <th className="p-3 text-start">{t('Feedback')}</th>
                    <th className="p-3 text-start">{t('Notes')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {rows.map((r) => <Row key={r.assignmentId} r={r} onNotes={() => setNotesOf({ id: r.user.id, name: r.user.name })} />)}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState icon={Users} title={t('Nobody matches this filter')} />
          )}
        </section>
      )}

      <section className="lrn-tile space-y-3" data-feedback-list>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="inline-flex items-center gap-2 font-semibold"><MessageSquareText className="size-4 text-violet-500" aria-hidden />{t('Learner feedback')}</h3>
          <span className="inline-flex items-center gap-2 text-sm">
            <Stars value={v.feedback.average} size="md" />
            <span className="tabular-nums text-muted-foreground">{v.feedback.average === null ? t('No ratings yet') : t('{avg} from {n}', { avg: v.feedback.average.toFixed(1), n: v.feedback.count })}</span>
          </span>
        </div>
        {v.feedback.items.length ? (
          <ul className="grid gap-3 md:grid-cols-2">
            {v.feedback.items.map((f, i) => (
              <li key={`${f.user}-${i}`} className="rounded-xl border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{f.user}</span>
                  <Stars value={f.rating} />
                </div>
                {f.comment && <p className="mt-1.5 whitespace-pre-wrap break-words text-sm text-muted-foreground">{f.comment}</p>}
                <p className="mt-1 text-xs text-muted-foreground">{dateText(f.at)}</p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">{t('Learners rate the course and leave comments from the course page. Their feedback appears here.')}</p>
        )}
      </section>
      <NotesDialog moduleId={moduleId} person={notesOf} onClose={() => setNotesOf(null)} />
    </div>
  );
}

function Row({ r, onNotes }: { r: CourseProgressRow; onNotes: () => void }) {
  const t = useT();
  return (
    <tr className="align-top hover:bg-muted/30" data-progress-row={r.user.name}>
      <td className="p-3">
        <p className="font-medium">{r.user.name}</p>
        <p className="text-xs text-muted-foreground">{r.user.workspace ? t.maybe(r.user.workspace) : ''}</p>
      </td>
      <td className="whitespace-nowrap p-3">
        <StatusBadge status={r.status} overdue={r.overdue} />
        {r.completedAt && <p className="mt-1 text-xs text-muted-foreground">{dateText(r.completedAt)}</p>}
      </td>
      <td className="p-3">
        <div className="flex items-center gap-2"><Bar percent={r.progress} label={t('Progress')} className="flex-1" /><span className="w-9 text-end text-xs tabular-nums">{r.progress}%</span></div>
      </td>
      <td className="p-3 text-end tabular-nums" data-attempts>{r.attemptsUsed} / {r.attemptsAllowed}</td>
      <td className="p-3 text-end tabular-nums" data-best-marks>
        {r.bestMarks === null ? '—' : `${r.bestMarks} / ${r.maxMarks}`}
        {r.bestScore !== null && <span className={cn('block text-xs', r.passed ? 'text-success' : 'text-muted-foreground')}>{pct(r.bestScore)}</span>}
      </td>
      <td className="p-3 text-end tabular-nums">{pct(r.lastScore)}</td>
      <td className="p-3 text-end tabular-nums">{t('{n} min', { n: r.minutesSpent })}</td>
      <td className="max-w-[14rem] p-3">
        {r.feedback ? (
          <>
            <Stars value={r.feedback.rating} />
            {r.feedback.comment && <p className="mt-1 line-clamp-3 break-words text-xs text-muted-foreground" title={r.feedback.comment}>{r.feedback.comment}</p>}
          </>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        )}
      </td>
      <td className="p-3">
        <Button type="button" size="sm" variant="outline" onClick={onNotes} disabled={!r.notes} data-view-notes={r.user.name}>
          <StickyNote className="size-3.5" aria-hidden />
          {r.notes ? t('Notes ({n})', { n: r.notes }) : t('No notes')}
        </Button>
      </td>
    </tr>
  );
}
