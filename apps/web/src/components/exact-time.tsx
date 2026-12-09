'use client';

import { exactTime, relativeTime } from '@/lib/format';

/**
 * When something happened, to the second, in the viewer's time zone (ADR 0126). With `relative`, "· 3 minutes ago"
 * follows; the other form is always in the tooltip.
 */
export function ExactTime({ at, relative = false, className }: { at: string; relative?: boolean; className?: string }) {
  const exact = exactTime(at);
  const ago = relativeTime(at);
  return (
    <time dateTime={at} title={relative ? undefined : ago} className={className} data-exact-time>
      {exact}
      {relative && <span className="text-muted-foreground"> · {ago}</span>}
    </time>
  );
}
