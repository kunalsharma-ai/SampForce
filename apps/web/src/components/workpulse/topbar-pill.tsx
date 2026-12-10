'use client';

import { cn } from '@dealflow/ui';
import { BellRing } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useT } from '@/lib/i18n';
import { timeOf, useWorkCard } from '@/lib/workpulse';
import './workpulse.css';

/*
 * A short title card in the top bar while today's daily work status has not been sent to the manager (Kunal,
 * 2026-12-09). It rings its bell when it appears and turns urgent in the last 90 minutes and after the deadline.
 * Hidden on days off, on leave, once submitted, and for people who do not report.
 */
export function WorkStatusPill() {
  const t = useT();
  const path = usePathname();
  const q = useWorkCard();
  const c = q.data;
  if (!c || !c.workingDay || !['PENDING', 'IN_PROGRESS', 'NOT_SUBMITTED'].includes(c.state)) return null;
  if (path?.startsWith('/app/workpulse') && !path.includes('/people/') && !path.includes('/reports/')) return null;
  const late = c.minutesLeft !== null && c.minutesLeft <= 0;
  const urgent = late || (c.minutesLeft !== null && c.minutesLeft <= 90);
  const when = c.deadlineAt ? timeOf(c.deadlineAt, t.formatLocale) : (c.deadline ?? '');
  return (
    <Link
      href="/app/workpulse?tab=my"
      className={cn(
        'wp-enter relative hidden h-9 shrink-0 items-center gap-2 overflow-hidden rounded-full border ps-1.5 pe-1.5 text-xs xl:pe-3 font-semibold shadow-sm transition hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:inline-flex',
        'wp-enter relative hidden h-9 shrink-0 items-center gap-2 overflow-hidden rounded-full border text-xs font-semibold shadow-sm transition hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ps-1.5 pe-3 xl:inline-flex',
        urgent ? 'border-[#f97316]/60 bg-gradient-to-r from-[#dc2626] to-[#f97316] text-white' : 'border-[#f59e0b]/50 bg-[#fff7ed] text-[#9a3412] dark:bg-[#431407] dark:text-[#fed7aa]',
      )}
      data-wp-anim={urgent ? 'urgent' : 'calm'}
      data-work-status-pill={urgent ? 'urgent' : 'calm'}
      aria-label={late ? t('Your daily work status is late. Send it to your manager.') : t('Send your daily work status to your manager by {time}.', { time: when })}
    >
      <span className="wp-sheen absolute inset-0" aria-hidden />
      <span className={cn('relative grid size-6 place-items-center rounded-full', urgent ? 'bg-white/20' : 'bg-[#f97316] text-white')}>
        <span className={cn('wp-halo absolute inset-0 rounded-full', urgent ? 'bg-white/40' : 'bg-[#f97316]/50')} aria-hidden />
        <BellRing className="wp-bell relative size-3.5" aria-hidden />
      </span>
      {/* Short in the compact header (2026-12-09): the bell alone on tablets and small laptops, the time on laptops, the
          full words on very wide screens; the link's name always says it in full. */}
      <span className="relative hidden 2xl:inline">{late ? t('Work status late') : t('Work status due {time}', { time: when })}</span>
      <span className="relative hidden tabular-nums xl:inline 2xl:hidden">{late ? t('Late') : when}</span>
      <span className="relative">{late ? t('Work status late') : t('Work status due {time}', { time: when })}</span>
    </Link>
  );
}
