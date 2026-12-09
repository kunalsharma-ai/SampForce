'use client';

import { USAGE_METER_BY_KEY, type UsageMeterKey, type UsageMeterStatus, type UsagePeriod } from '@dealflow/types';
import { Button } from '@dealflow/ui';
import { Lock } from 'lucide-react';
import Link from 'next/link';
import { type MessageKey, useT } from '@/lib/i18n';
import { useUsageMeter } from '@/lib/usage';

const LEFT: Record<UsagePeriod, MessageKey> = { day: '{count} left today', week: '{count} left this week', month: '{count} left this month', total: '{count} left in total' };
const PER: Record<UsagePeriod, MessageKey> = { day: '{count} a day', week: '{count} a week', month: '{count} a month', total: '{count} in total' };

/** The counted action's status, so a button can lock itself (ADR 0140). */
export function useUsageLock(meter: UsageMeterKey, enabled = true): { locked: boolean; status: UsageMeterStatus | null } {
  const status = useUsageMeter(meter, enabled);
  return { locked: !!status?.blocked, status };
}

/**
 * Under a counted button: how many are left when it is getting close, and once used up, that it is locked, when it
 * opens again, and which plans allow more with a link to Billing. A workspace's own limit sends the person to their
 * administrator instead. The API refuses the action anyway; this only says so before anyone presses.
 */
export function UsageLimitNote({ meter, className, status: given }: { meter: UsageMeterKey; className?: string; status?: UsageMeterStatus | null }) {
  const t = useT();
  const fetched = useUsageMeter(meter, given === undefined);
  const status = given === undefined ? fetched : given;
  if (!status) return null;
  const def = USAGE_METER_BY_KEY[meter];
  const all = [...status.organisation.map((p) => ({ ...p, scope: 'organisation' as const })), ...status.workspace.map((p) => ({ ...p, scope: 'workspace' as const }))];
  if (!status.blocked) {
    if (!status.nearLimit) return null;
    const tightest = [...all].sort((a, b) => a.remaining - b.remaining)[0]!;
    return (
      <p className={className ?? 'text-xs text-muted-foreground'} data-usage-left={meter}>
        {t(LEFT[tightest.period], { count: tightest.remaining })}
      </p>
    );
  }
  const spent = all.filter((p) => p.remaining <= 0);
  const workspaceOnly = spent.every((p) => p.scope === 'workspace');
  const when = status.unlocksAt ? new Intl.DateTimeFormat(t.formatLocale, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(status.unlocksAt)) : null;
  return (
    <div role="status" data-usage-locked={meter} className={className ?? 'space-y-2 rounded-md border border-warning/40 bg-warning/10 p-2 text-sm'}>
      <p className="flex items-start gap-1.5 font-medium">
        <Lock aria-hidden className="mt-0.5 size-3.5 shrink-0" />
        <span>
          {t('Limit reached: {label}.', { label: t.maybe(def.label) })} {when ? t('It opens again on {when}.', { when }) : t('This limit does not reset by itself.')}
        </span>
      </p>
      {workspaceOnly ? (
        <p className="text-muted-foreground">{t('This is your workspace’s own limit. Ask your administrator for more.')}</p>
      ) : (
        <div className="space-y-1.5">
          {status.upgrade.length > 0 && (
            <>
              <p className="text-muted-foreground">{t('Plans with more:')}</p>
              <ul className="flex flex-wrap gap-1.5" aria-label={t('Plans with more:')}>
                {status.upgrade.map((u) => (
                  <li key={u.code} className="rounded-full border border-border bg-surface px-2 py-0.5 text-xs">
                    {u.name} · {u.limit === null ? t('No limit') : t(PER[spent[0]!.period], { count: u.limit })}
                  </li>
                ))}
              </ul>
            </>
          )}
          <Button asChild size="sm" variant="outline">
            <Link href="/app/billing">{t('Upgrade plan')}</Link>
          </Button>
        </div>
      )}
    </div>
  );
}
