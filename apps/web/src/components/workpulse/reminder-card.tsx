'use client';

import { Button, cn } from '@dealflow/ui';
import { AlarmClock, BellRing, CheckCircle2, ClipboardList, HelpCircle } from 'lucide-react';
import Link from 'next/link';
import { useT } from '@/lib/i18n';
import { longDay, timeOf, useWorkCard } from '@/lib/workpulse';
import { StateChip } from './bits';
import './workpulse.css';

/*
 * WorkPulse on the dashboard (spec 6.3): today's report against the deadline with the "Complete Today's Work Status"
 * button, questions from reviewers waiting for an answer, and team reports waiting for the caller's review. Nothing
 * shows on a day off or leave unless something is waiting.
 */
export function WorkPulseCard() {
  const t = useT();
  const q = useWorkCard();
  const c = q.data;
  if (!c) return null;
  const done = c.state === 'SUBMITTED' || c.state === 'REVIEWED';
  const quiet = !c.workingDay || c.state === 'ON_LEAVE' || c.state === 'DAY_OFF' || c.state === 'NOT_SCHEDULED';
  if (quiet && !c.clarifications && !c.awaitingReview) return null;
  const urgent = !done && !quiet && c.minutesLeft !== null && c.minutesLeft <= 90;
  const left = c.minutesLeft ?? 0;
  return (
    <section
      className={cn(
        'relative overflow-hidden rounded-2xl border p-4 shadow-sm sm:p-5',
        urgent ? 'border-[#f97316]/50 bg-gradient-to-r from-[#f97316]/15 via-[#f59e0b]/10 to-transparent' : done ? 'border-success/40 bg-gradient-to-r from-success/10 to-transparent' : 'border-border bg-gradient-to-r from-[#dc2626]/10 via-[#f59e0b]/5 to-transparent',
      )}
      data-workpulse-card={c.state}
      data-wp-anim={done || quiet ? undefined : urgent ? 'urgent' : 'calm'}
    >
      {!done && !quiet && <span className="wp-sheen absolute inset-0" aria-hidden />}
      <div className="flex flex-wrap items-center gap-4">
        <span className={cn('relative grid size-12 shrink-0 place-items-center rounded-2xl text-white shadow-lg', done ? 'bg-success' : urgent ? 'bg-gradient-to-br from-[#dc2626] to-[#f97316]' : 'bg-gradient-to-br from-[#dc2626] to-[#f59e0b]')}>
          {!done && !quiet && <span className="wp-halo absolute inset-0 rounded-2xl bg-[#f97316]/50" aria-hidden />}
          {done ? <CheckCircle2 className="size-6" aria-hidden /> : urgent ? <AlarmClock className="wp-bell relative size-6" aria-hidden /> : <BellRing className="wp-bell relative size-6" aria-hidden />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">WorkPulse</p>
          <h2 className="text-lg font-bold tracking-tight sm:text-xl">
            {quiet ? t('Daily work status') : done ? t('Today’s work status is submitted') : t('Daily Work Status Pending')}
          </h2>
          <p className="text-sm text-muted-foreground">
            {quiet
              ? longDay(c.day, t.formatLocale)
              : done
                ? t('{n} activities recorded.', { n: c.activities })
                : c.minutesLeft !== null && left > 0
                  ? t('{n} activities recorded so far. Submit by {time}.', { n: c.activities, time: c.deadlineAt ? timeOf(c.deadlineAt, t.formatLocale) : (c.deadline ?? '') })
                  : t('The deadline has passed. You can still submit; it will show as late.')}
          </p>
        </div>
        {!quiet && !done && (
          <span className="hidden flex-col items-end text-end sm:flex" data-time-left>
            <span className="text-2xl font-bold tabular-nums leading-none">{left > 0 ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : '0:00'}</span>
            <span className="text-[11px] text-muted-foreground">{t('hours left to send')}</span>
          </span>
        )}
        {!quiet && <StateChip state={c.state} />}
        {!quiet && (
          <Button asChild variant={done ? 'outline' : 'default'} data-complete-work-status>
            <Link href="/app/workpulse?tab=my">{done ? t('Open my report') : t('Complete Today’s Work Status')}</Link>
          </Button>
        )}
      </div>
      {(c.clarifications > 0 || c.awaitingReview > 0) && (
        <div className="mt-3 flex flex-wrap gap-2">
          {c.clarifications > 0 && (
            <Link href="/app/workpulse?tab=history" className="inline-flex items-center gap-1.5 rounded-full bg-[#f97316]/15 px-3 py-1 text-xs font-medium text-[#9a3412] hover:underline dark:text-[#fdba74]" data-clarifications>
              <HelpCircle className="size-3.5" aria-hidden />
              {t('{n} questions from your reviewer', { n: c.clarifications })}
            </Link>
          )}
          {c.awaitingReview > 0 && (
            <Link href="/app/workpulse?tab=pending" className="inline-flex items-center gap-1.5 rounded-full bg-[#7c3aed]/15 px-3 py-1 text-xs font-medium text-[#6d28d9] hover:underline dark:text-[#c4b5fd]" data-awaiting-review>
              <ClipboardList className="size-3.5" aria-hidden />
              {t('{n} team reports to review', { n: c.awaitingReview })}
            </Link>
          )}
        </div>
      )}
    </section>
  );
}
