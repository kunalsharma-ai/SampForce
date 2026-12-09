'use client';

import { cn } from '@dealflow/ui';
import { useEffect, useId, useState } from 'react';
import { type MessageKey, useT } from '@/lib/i18n';
import { type DayPart, dayPart } from '../welcome/welcome-banner';

/** The sky colours of each part of the day: the header's daylight wash and the badge behind the sun or moon. */
export const DAYLIGHT: Record<DayPart, { a: string; b: string }> = {
  morning: { a: '#fbbf24', b: '#fb7185' },
  afternoon: { a: '#38bdf8', b: '#6366f1' },
  evening: { a: '#f97316', b: '#db2777' },
  night: { a: '#4338ca', b: '#0f172a' },
};

const HELLO: Record<DayPart, MessageKey> = { morning: 'Good morning', afternoon: 'Good afternoon', evening: 'Good evening', night: 'Working late' };

/**
 * The part of the day by the viewer's clock, checked once a minute so the header follows the sun through the day.
 * Read after the page is on screen, so a page rendered on the server never keeps the server's hour.
 */
export function useDayPart(): DayPart | null {
  const [part, setPart] = useState<DayPart | null>(null);
  useEffect(() => {
    const tick = () => setPart(dayPart(new Date()));
    tick();
    const id = window.setInterval(tick, 60_000);
    return () => window.clearInterval(id);
  }, []);
  return part;
}

/**
 * The header's daylight badge (Kunal, 2026-12-09): a small sky for the time of day — a rising sun, the midday sun
 * with a cloud, a sunset, or the moon and stars — beside the page name. It sits in its own slot in the row, so no
 * control can sit on it (the welcome banner rule, PR #160). Its motion runs a few times and stops (idle CPU, PR #190).
 */
export function DaylightBadge({ part, className }: { part: DayPart; className?: string }) {
  const t = useT();
  const hello = t(HELLO[part]);
  const mask = `sf-dl-moon-${useId().replace(/:/g, '')}`;
  return (
    <span
      role="img"
      aria-label={hello}
      title={hello}
      data-header-daylight={part}
      className={cn('sf-daylight relative grid size-9 shrink-0 place-items-center overflow-hidden rounded-xl shadow-sm ring-1 ring-black/5 dark:ring-white/10', className)}
      style={{ background: `linear-gradient(150deg, ${DAYLIGHT[part].a}, ${DAYLIGHT[part].b})` }}
    >
      <svg viewBox="0 0 36 36" className="size-full" aria-hidden>
        <defs>
          <mask id={mask} maskUnits="userSpaceOnUse" x="0" y="0" width="36" height="36">
            <rect width="36" height="36" fill="#fff" />
            <circle cx="22" cy="14.5" r="7.5" fill="#000" />
          </mask>
        </defs>
        {part === 'night' ? (
          <g>
            {[
              [7, 8, 0.9],
              [27, 6, 0.7],
              [30, 17, 0.8],
              [9, 26, 0.6],
              [24, 29, 0.7],
            ].map(([x, y, r], i) => (
              <circle key={i} className="sf-dl-star" cx={x} cy={y} r={r} fill="#fde68a" style={{ transformOrigin: `${x}px ${y}px` }} />
            ))}
            <g className="sf-dl-body">
              <circle cx="18" cy="18" r="8.5" fill="#f8fafc" mask={`url(#${mask})`} />
            </g>
          </g>
        ) : (
          <g>
            <g className="sf-dl-rays" style={{ transformOrigin: '18px 18px' }} opacity={0.85}>
              {Array.from({ length: 8 }, (_, i) => (
                <rect key={i} x="17" y="3.5" width="2" height="4.5" rx="1" fill="#fef3c7" transform={`rotate(${i * 45} 18 18)`} />
              ))}
            </g>
            <g className="sf-dl-body">
              <circle cx="18" cy={part === 'afternoon' ? 18 : 20} r="7" fill={part === 'evening' ? '#fde68a' : '#fef9c3'} />
            </g>
            {part !== 'morning' && (
              <g className="sf-dl-cloud">
                <ellipse cx="12" cy="27" rx="7" ry="3.2" fill="#fff" opacity="0.95" />
                <ellipse cx="15.5" cy="24.8" rx="4.2" ry="3.4" fill="#fff" opacity="0.95" />
              </g>
            )}
          </g>
        )}
      </svg>
    </span>
  );
}
