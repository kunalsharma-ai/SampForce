'use client';

import type { MeetingSyncLogRow } from '@dealflow/types';
import { Button, cn, Dialog, DialogContent, DialogDescription, DialogTitle, Skeleton } from '@dealflow/ui';
import { ArrowDownLeft, ArrowUpRight, CheckCircle2, CircleSlash, Link2, RefreshCw, XCircle } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';
import { useMeetingOverview, useMeetingSyncLog, useMeetingSyncNow } from '@/lib/meeting-center';
import { useT } from '@/lib/i18n';

/** Contract v2 actions, in words people use. */
const ACTION_LABELS: Record<string, string> = {
  create: 'Sent a new meeting',
  update: 'Sent a change',
  delete: 'Removed the meeting',
  'calendar.event.created': 'Meeting made in SampConnect',
  'calendar.event.updated': 'Changed in SampConnect',
  'calendar.event.deleted': 'Deleted in SampConnect',
  'calendar.busy.changed': 'Busy times changed',
};

const STATUS_STYLE = {
  OK: { icon: CheckCircle2, label: 'Done', cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-200' },
  FAILED: { icon: XCircle, label: 'Failed', cls: 'bg-rose-100 text-rose-800 dark:bg-rose-500/15 dark:text-rose-200' },
  SKIPPED: { icon: CircleSlash, label: 'Ignored', cls: 'bg-slate-100 text-slate-700 dark:bg-slate-500/15 dark:text-slate-200' },
} as const;

export function SyncLogList({ rows, showMeeting = true }: { rows: MeetingSyncLogRow[]; showMeeting?: boolean }) {
  const t = useT();
  if (!rows.length) return <p className="text-sm text-muted-foreground">{t('Nothing synced yet.')}</p>;
  return (
    <ol className="space-y-2" aria-label={t('Sync log')}>
      {rows.map((r) => {
        const s = STATUS_STYLE[r.status];
        const Dir = r.direction === 'OUT' ? ArrowUpRight : ArrowDownLeft;
        return (
          <li key={r.id} className="flex items-start gap-3 rounded-xl border border-border bg-surface px-3 py-2 text-sm">
            <span
              className={cn('mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-lg', r.direction === 'OUT' ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-200' : 'bg-fuchsia-100 text-fuchsia-700 dark:bg-fuchsia-500/15 dark:text-fuchsia-200')}
              title={r.direction === 'OUT' ? t('SampForce to SampConnect') : t('SampConnect to SampForce')}
            >
              <Dir className="size-4" aria-hidden />
              <span className="sr-only">{r.direction === 'OUT' ? t('SampForce to SampConnect') : t('SampConnect to SampForce')}</span>
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{t.maybe(ACTION_LABELS[r.action] ?? r.action)}</span>
                <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium', s.cls)}>
                  <s.icon className="size-3" aria-hidden /> {t.maybe(s.label)}
                </span>
                {showMeeting && r.meetingId && (
                  <Link href={`/app/meetings/${r.meetingId}`} className="truncate text-xs text-primary hover:underline">
                    {[r.referenceNo, r.subject].filter(Boolean).join(' · ')}
                  </Link>
                )}
              </div>
              {r.message && <p className="mt-0.5 break-words text-xs text-muted-foreground">{r.message}</p>}
            </div>
            <time dateTime={r.createdAt} className="shrink-0 text-xs text-muted-foreground">
              {new Date(r.createdAt).toLocaleString(t.formatLocale, { dateStyle: 'short', timeStyle: 'medium' })}
            </time>
          </li>
        );
      })}
    </ol>
  );
}

/** The SampConnect chip on the Meetings hero opens this: state, "Sync now" and the whole log. */
export function SyncDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const o = useMeetingOverview();
  const [status, setStatus] = React.useState<'' | 'OK' | 'FAILED' | 'SKIPPED'>('');
  const log = useMeetingSyncLog({ status, limit: 100 });
  const sync = useMeetingSyncNow();
  const connected = !!o.data?.sampconnect.connected;
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent side="right" className="max-w-xl overflow-y-auto p-0">
        <div className="bg-gradient-to-br from-indigo-700 via-violet-700 to-fuchsia-700 p-6 text-white">
          <DialogTitle className="flex items-center gap-2 text-2xl font-bold">
            <Link2 className="size-5" aria-hidden /> {t('SampConnect calendar sync')}
          </DialogTitle>
          <DialogDescription className="mt-1 text-white/85">
            {connected
              ? o.data?.sampconnect.error
                ? t('Connected, but the last read failed: {error}', { error: o.data.sampconnect.error })
                : t('Meetings go both ways: made or changed here, they go to SampConnect; made or changed there, they come here.')
              : t('SampConnect calendar is not connected. Connect it under API & Integrations.')}
          </DialogDescription>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {connected ? (
              <Button variant="outline" className="border-white/40 bg-white/10 text-white hover:bg-white/20" disabled={sync.isPending} onClick={() => sync.mutate()}>
                <RefreshCw className={cn('size-4', sync.isPending && 'animate-spin')} aria-hidden /> {t('Sync now')}
              </Button>
            ) : (
              <Button asChild variant="outline" className="border-white/40 bg-white/10 text-white hover:bg-white/20">
                <Link href="/app/integrations?open=add">{t('Connect SampConnect')}</Link>
              </Button>
            )}
            {sync.data && (
              <p role="status" className="text-sm text-white/90">
                {sync.data.failed
                  ? t('{sent} sent, {failed} still failing', { sent: sync.data.sent, failed: sync.data.failed })
                  : t('Up to date. {sent} sent.', { sent: sync.data.sent })}
              </p>
            )}
          </div>
        </div>
        <div className="space-y-3 p-6">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-semibold">{t('Sync log')}</h3>
            <label className="sr-only" htmlFor="sync-status">
              {t('Show')}
            </label>
            <select id="sync-status" value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className="h-9 rounded-lg border border-input bg-background px-2 text-sm">
              <option value="">{t('Everything')}</option>
              <option value="FAILED">{t('Failed')}</option>
              <option value="SKIPPED">{t('Ignored')}</option>
              <option value="OK">{t('Done')}</option>
            </select>
          </div>
          {log.isLoading ? <Skeleton className="h-32 w-full" /> : <SyncLogList rows={log.data ?? []} />}
          <p className="text-xs text-muted-foreground">
            {t('Ignored means SampForce already had that change: a repeat, an older version arriving late, or its own change coming back. Failed sends are retried automatically 8 times, then with Sync now. The log keeps 90 days.')}
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
