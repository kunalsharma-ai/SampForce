'use client';

import { Button, Card, CardContent, Skeleton } from '@dealflow/ui';
import type { EmailCampaignBatchRow, EmailCampaignDetail } from '@dealflow/types';
import { AlertTriangle, ArrowLeft, Ban, Mail, Pause, Play, Rocket, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ApiError } from '@/lib/api';
import { useCampaign, useCampaignActions } from '@/lib/email-campaigns';
import { useT } from '@/lib/i18n';
import { CampaignEmails } from './emails-table';
import { BatchStateBadge, CampaignStatusBadge, ProgressBar, Stat, useWhen } from './parts';
import { PlanPreview } from './wizard';

/** The campaign control panel: status, progress, launch / pause / resume / cancel, batch cards and every email. */
export function CampaignDetailView({ id }: { id: string }) {
  const t = useT();
  const router = useRouter();
  const when = useWhen();
  const q = useCampaign(id);
  const actions = useCampaignActions();
  const [error, setError] = useState<string | null>(null);
  const [batch, setBatch] = useState<number | undefined>(undefined);
  const c = q.data;
  if (!c) return q.isError ? <p className="text-sm text-critical">{t('This campaign could not be loaded.')}</p> : <Skeleton className="h-64 w-full" />;

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    }
  };
  const k = c.counts;
  const toSend = k.total - k.skipped;
  const live = c.status === 'RUNNING' || c.status === 'SCHEDULED';

  return (
    <div className="space-y-5" data-testid="campaign-detail">
      <Link href="/app/campaigns?view=all" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> {t('All campaigns')}
      </Link>

      <Card className="overflow-hidden">
        <div className="bg-gradient-to-br from-primary/15 via-primary/5 to-transparent p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-2xl font-semibold">{c.name}</h1>
                <CampaignStatusBadge status={c.status} />
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                {c.method === 'SMTP' ? 'SMTP' : 'Outlook'} · {c.sender.address ?? '—'} · {c.subject}
              </p>
              {c.pauseReason && c.status === 'PAUSED' && (
                <p className="mt-2 flex items-center gap-1.5 text-sm text-warning" data-testid="pause-reason">
                  <AlertTriangle className="size-4" /> {c.pauseReason}
                </p>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {c.status === 'DRAFT' && (
                <Button onClick={() => void run(() => actions.launch.mutateAsync(c.id))} disabled={actions.launch.isPending} data-testid="launch">
                  <Rocket /> {t('Launch')}
                </Button>
              )}
              {live && (
                <Button variant="outline" onClick={() => void run(() => actions.pause.mutateAsync(c.id))} disabled={actions.pause.isPending} data-testid="pause">
                  <Pause /> {t('Pause')}
                </Button>
              )}
              {c.status === 'PAUSED' && (
                <Button onClick={() => void run(() => actions.resume.mutateAsync(c.id))} disabled={actions.resume.isPending} data-testid="resume">
                  <Play /> {t('Resume')}
                </Button>
              )}
              {(live || c.status === 'PAUSED') && (
                <Button variant="outline" className="text-critical" onClick={() => void run(() => actions.cancel.mutateAsync(c.id))} disabled={actions.cancel.isPending} data-testid="cancel">
                  <Ban /> {t('Stop campaign')}
                </Button>
              )}
              {['DRAFT', 'CANCELLED', 'COMPLETED'].includes(c.status) && (
                <Button variant="ghost" className="text-critical" onClick={() => void run(async () => (await actions.remove.mutateAsync(c.id), router.push('/app/campaigns?view=all')))}>
                  <Trash2 /> {t('Delete')}
                </Button>
              )}
            </div>
          </div>
          {c.status !== 'DRAFT' && (
            <div className="mt-4">
              <ProgressBar sent={k.sent} failed={k.failed} total={toSend} />
              <div className="mt-1 flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
                <span data-testid="campaign-progress">{t('{sent} of {total} sent', { sent: k.sent, total: toSend })}</span>
                <span>
                  {c.nextAt ? t('Next email {when}', { when: when.full(c.nextAt) }) : ''}
                  {c.completesAt ? ` · ${t('Finishes about {when}', { when: when.short(c.completesAt) })}` : ''}
                </span>
              </div>
            </div>
          )}
        </div>
      </Card>

      {error && (
        <div role="alert" className="rounded-lg border border-critical/40 bg-critical/5 p-3 text-sm text-critical">
          {error}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
        <Stat label={t('Scheduled')} value={k.scheduled + k.retry} />
        <Stat label={t('Sent (accepted)')} value={k.sent} tone="info" />
        <Stat label={t('Delivered (evidence)')} value={k.delivered} tone="good" />
        <Stat label={t('Opened')} value={k.opened} />
        <Stat label={t('Replied')} value={k.replied} tone="good" />
        <Stat label={t('Bounced')} value={k.bounced} tone={k.bounced ? 'bad' : undefined} />
        <Stat label={t('Failed')} value={k.failed + k.review} tone={k.failed ? 'bad' : undefined} />
        <Stat label={t('Left out')} value={k.skipped} />
      </div>

      {c.status === 'DRAFT' ? (
        <PlanPreview plan={c.plannedPreview} count={toSend} />
      ) : (
        <section>
          <h2 className="mb-2 font-medium">{t('Email batches')}</h2>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {c.batches.map((b) => (
              <BatchCard key={b.no} c={c} b={b} active={batch === b.no} onView={() => setBatch(batch === b.no ? undefined : b.no)} onAction={(action) => void run(() => actions.batch.mutateAsync({ id: c.id, batchNo: b.no, action }))} />
            ))}
          </div>
        </section>
      )}

      <section>
        <h2 className="mb-2 flex items-center gap-2 font-medium">
          <Mail className="size-4" /> {batch ? t('Emails in batch {n}', { n: batch }) : t('Every email')}
        </h2>
        <CampaignEmails campaignId={c.id} batchNo={batch} view="all" showCampaign={false} />
      </section>
    </div>
  );
}

export function BatchCard({ c, b, active, onView, onAction }: { c: EmailCampaignDetail; b: EmailCampaignBatchRow; active: boolean; onView: () => void; onAction: (a: 'pause' | 'resume' | 'cancel') => void }) {
  const t = useT();
  const when = useWhen();
  const finished = c.status === 'COMPLETED' || c.status === 'CANCELLED';
  return (
    <Card className={active ? 'border-primary shadow-md' : ''} data-testid="batch-card">
      <CardContent className="space-y-2 p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="grid size-8 place-items-center rounded-full bg-primary/10 text-sm font-semibold text-primary">{b.no}</span>
            <div>
              <div className="text-sm font-medium">{t('Batch {n}', { n: b.no })}</div>
              <div className="text-xs text-muted-foreground">{t('{count} emails', { count: b.size })}</div>
            </div>
          </div>
          <BatchStateBadge state={b.state} />
        </div>
        <ProgressBar sent={b.counts.sent} failed={b.counts.failed} total={b.size} />
        <div className="text-xs text-muted-foreground">
          {when.short(b.firstAt)} → {when.short(b.lastAt)}
        </div>
        <div className="flex flex-wrap gap-x-3 text-xs">
          <span>{t('{n} sent', { n: b.counts.sent })}</span>
          {b.counts.failed > 0 && <span className="text-critical">{t('{n} failed', { n: b.counts.failed })}</span>}
          {b.counts.replied > 0 && <span className="text-success">{t('{n} replied', { n: b.counts.replied })}</span>}
        </div>
        <div className="flex flex-wrap gap-1.5 pt-1">
          <Button size="sm" variant="outline" onClick={onView}>
            {active ? t('Show all') : t('View')}
          </Button>
          {!finished && b.state !== 'DONE' && b.state !== 'CANCELLED' && (
            <>
              {b.paused ? (
                <Button size="sm" variant="outline" onClick={() => onAction('resume')} data-testid="batch-resume">
                  {t('Resume')}
                </Button>
              ) : (
                <Button size="sm" variant="outline" onClick={() => onAction('pause')} data-testid="batch-pause">
                  {t('Pause')}
                </Button>
              )}
              <Button size="sm" variant="ghost" className="text-critical" onClick={() => onAction('cancel')}>
                {t('Cancel')}
              </Button>
            </>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
