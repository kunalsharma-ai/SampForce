'use client';

import { cn } from '@dealflow/ui';
import { ArrowRight, GraduationCap, PlayCircle, Send } from 'lucide-react';
import Link from 'next/link';
import { useT } from '@/lib/i18n';
import { useLearningDashboard } from '@/lib/learning';
import { Bar, dueText } from './bits';

/**
 * Learning on the home dashboard (ADR 0109): courses given to me that still need doing, and courses I sent to others
 * with how far they got. Hidden when there is nothing in either.
 */
export function LearningOnDashboard() {
  const t = useT();
  const q = useLearningDashboard();
  const v = q.data;
  if (!v || (!v.mine.length && !v.sent.length)) return null;
  return (
    <section className="rounded-2xl border bg-surface p-4" data-learning-dashboard>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <span className="grid size-7 place-items-center rounded-lg bg-gradient-to-br from-indigo-500 to-fuchsia-500 text-white"><GraduationCap className="size-4" aria-hidden /></span>
          {t('Learning & Development')}
        </h2>
        <Link href="/app/learning" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">{t('Open learning')}<ArrowRight className="size-3.5 rtl:rotate-180" aria-hidden /></Link>
      </div>
      <div className={cn('grid gap-4', v.mine.length && v.sent.length && 'lg:grid-cols-2')}>
        {v.mine.length > 0 && (
          <div className="space-y-2" data-learning-mine>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('Assigned to me ({n})', { n: v.counts.assignedToMe })}</h3>
            <ul className="space-y-1.5">
              {v.mine.map((c) => (
                <li key={c.moduleId}>
                  <Link href={`/app/learning/${c.moduleId}`} className="block rounded-xl border p-2.5 hover:bg-muted/50" data-learning-mine-course={c.title}>
                    <div className="flex items-start justify-between gap-2 text-sm">
                      <span className="inline-flex min-w-0 items-start gap-1.5 font-medium"><PlayCircle className="mt-0.5 size-4 shrink-0 text-violet-500" aria-hidden /><span className="break-words">{c.title}</span></span>
                      <span className={cn('shrink-0 text-xs', c.overdue ? 'font-semibold text-critical' : 'text-muted-foreground')}>{dueText(t, c.dueAt, c.overdue)}</span>
                    </div>
                    <div className="mt-1.5 flex items-center gap-2"><Bar percent={c.progress} label={t('Progress')} className="flex-1" /><span className="w-9 text-end text-xs tabular-nums">{c.progress}%</span></div>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
        {v.sent.length > 0 && (
          <div className="space-y-2" data-learning-sent>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('Sent by me')}</h3>
            <ul className="space-y-1.5">
              {v.sent.map((c) => (
                <li key={c.moduleId}>
                  <Link href={`/app/learning/manage/${c.moduleId}?step=progress`} className="block rounded-xl border p-2.5 hover:bg-muted/50" data-learning-sent-course={c.title}>
                    <div className="flex items-start justify-between gap-2 text-sm">
                      <span className="inline-flex min-w-0 items-start gap-1.5 font-medium"><Send className="mt-0.5 size-4 shrink-0 text-teal-600" aria-hidden /><span className="break-words">{c.title}</span></span>
                      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{t('{done} of {all} completed', { done: c.completed, all: c.assigned })}</span>
                    </div>
                    <div className="mt-1.5 flex items-center gap-2">
                      <Bar percent={c.assigned ? (c.completed / c.assigned) * 100 : 0} label={t('Completion')} className="flex-1" />
                      {c.overdue > 0 && <span className="text-xs font-semibold text-critical">{t('{n} overdue', { n: c.overdue })}</span>}
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}
