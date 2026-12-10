'use client';

import { Button, Card, Dialog, DialogContent, DialogDescription, DialogTitle, Input } from '@dealflow/ui';
import { Download, RotateCcw, Search } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { StatusBadge } from '@/components/email-insights/parts';
import { type EmailsView, exportHref, useCampaignActions, useCampaignEmails, useEmailTimeline } from '@/lib/email-campaigns';
import { useT } from '@/lib/i18n';
import { EmailStatusBadge, useWhen } from './parts';

const PAGE = 50;

/** Campaign emails, one row per person: sending state, how it went, and what happened after. */
export function CampaignEmails({ campaignId, view, batchNo, showCampaign = !campaignId, emptyText }: { campaignId?: string; view?: EmailsView; batchNo?: number; showCampaign?: boolean; emptyText?: string }) {
  const t = useT();
  const when = useWhen();
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  const [offset, setOffset] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const actions = useCampaignActions();
  useEffect(() => {
    const id = setTimeout(() => {
      setQ(typed.trim());
      setOffset(0);
    }, 300);
    return () => clearTimeout(id);
  }, [typed]);
  const filter = { campaignId, view, batchNo, q: q || undefined };
  const list = useCampaignEmails({ ...filter, limit: PAGE, offset });
  const rows = list.data?.rows ?? [];
  const total = list.data?.total ?? 0;

  return (
    <Card className="overflow-hidden" data-testid="campaign-emails">
      <div className="flex flex-wrap items-center gap-2 border-b border-border p-3">
        <div className="relative min-w-[220px] flex-1">
          <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
          <Input className="pl-8" aria-label={t('Search people')} placeholder={t('Search name, email or company')} value={typed} onChange={(e) => setTyped(e.target.value)} />
        </div>
        <span className="text-xs text-muted-foreground">{t('{count} emails', { count: total })}</span>
        <a className="inline-flex h-control-sm items-center gap-1 rounded-md border border-border px-3 text-xs hover:bg-muted" href={exportHref(filter, 'xlsx')} data-testid="export-xlsx">
          <Download className="size-3" /> {t('Excel')}
        </a>
        <a className="inline-flex h-control-sm items-center gap-1 rounded-md border border-border px-3 text-xs hover:bg-muted" href={exportHref(filter, 'csv')}>
          <Download className="size-3" /> CSV
        </a>
      </div>
      {!rows.length ? (
        <p className="p-10 text-center text-sm text-muted-foreground">{list.isLoading ? t('Loading…') : (emptyText ?? t('No emails here yet.'))}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                <th className="p-2.5">{t('Person')}</th>
                {showCampaign && <th className="p-2.5">{t('Campaign')}</th>}
                <th className="p-2.5">{t('Batch')}</th>
                <th className="p-2.5">{t('Sending')}</th>
                <th className="p-2.5">{t('Outcome')}</th>
                <th className="p-2.5">{t('Time')}</th>
                <th className="p-2.5" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-border align-top hover:bg-muted/30" data-testid="campaign-email-row">
                  <td className="p-2.5">
                    <button type="button" className="text-left" onClick={() => setOpen(r.id)}>
                      <div className="font-medium text-primary hover:underline">{r.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {r.email}
                        {r.company ? ` · ${r.company.name}` : ''}
                      </div>
                    </button>
                  </td>
                  {showCampaign && (
                    <td className="p-2.5">
                      <Link href={`/app/campaigns/${r.campaign.id}`} className="hover:underline">
                        {r.campaign.name}
                      </Link>
                    </td>
                  )}
                  <td className="p-2.5 tabular-nums">{r.status === 'SKIPPED' ? '—' : `#${r.batchNo}`}</td>
                  <td className="p-2.5">
                    <EmailStatusBadge row={r} />
                    {r.lastError && <div className="mt-1 max-w-xs text-xs text-critical">{r.lastError}</div>}
                  </td>
                  <td className="p-2.5">{r.outcome ? <StatusBadge status={r.outcome} /> : <span className="text-xs text-muted-foreground">—</span>}</td>
                  <td className="whitespace-nowrap p-2.5 text-xs">
                    {r.sentAt ? (
                      <span title={when.full(r.sentAt)}>{when.short(r.sentAt)}</span>
                    ) : r.scheduledAt && r.status !== 'SKIPPED' && r.status !== 'CANCELLED' ? (
                      <span className="text-muted-foreground" title={when.full(r.scheduledAt)}>
                        {t('Planned {when}', { when: when.short(r.scheduledAt) })}
                      </span>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="p-2.5 text-right">
                    {(r.status === 'FAILED' || r.status === 'REVIEW') && (
                      <Button size="sm" variant="outline" onClick={() => actions.retry.mutate(r.id)} disabled={actions.retry.isPending}>
                        <RotateCcw /> {t('Send again')}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {total > PAGE && (
        <div className="flex items-center justify-end gap-2 border-t border-border p-2 text-xs">
          <Button size="sm" variant="outline" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>
            {t('Previous')}
          </Button>
          <span>
            {offset + 1}–{Math.min(total, offset + PAGE)} / {total}
          </span>
          <Button size="sm" variant="outline" disabled={offset + PAGE >= total} onClick={() => setOffset(offset + PAGE)}>
            {t('Next')}
          </Button>
        </div>
      )}
      <EmailTimeline id={open} onClose={() => setOpen(null)} />
    </Card>
  );
}

const EVENT: Record<string, string> = {
  created: 'Created',
  edited: 'Edited',
  launched: 'Launched',
  scheduled: 'Scheduled',
  paused: 'Paused',
  resumed: 'Resumed',
  cancelled: 'Cancelled',
  completed: 'Completed',
  auto_paused: 'Paused automatically',
  batch_paused: 'Batch paused',
  batch_resumed: 'Batch resumed',
  batch_cancelled: 'Batch cancelled',
  batch_done: 'Batch done',
  rescheduled: 'Rescheduled',
  sending: 'Sending',
  sent: 'Sent',
  retry: 'Will retry',
  failed: 'Failed',
  review: 'Needs review',
  bounced: 'Bounced',
  replied: 'Replied',
};

/** One person's campaign timeline: planned, sending, accepted, then delivery, bounce or reply. */
function EmailTimeline({ id, onClose }: { id: string | null; onClose: () => void }) {
  const t = useT();
  const when = useWhen();
  const tl = useEmailTimeline(id);
  const d = tl.data;
  return (
    <Dialog open={!!id} onOpenChange={(o) => !o && onClose()}>
      <DialogContent side="right" className="overflow-y-auto p-5">
        <DialogTitle className="pr-6 text-lg font-semibold">{d?.email.name ?? t('Loading…')}</DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">{d ? `${d.email.email} · ${d.email.campaign.name}` : ''}</DialogDescription>
        {d && (
          <div className="mt-4 space-y-4" data-testid="email-timeline">
            <div className="flex flex-wrap gap-2">
              <EmailStatusBadge row={d.email} />
              {d.email.outcome && <StatusBadge status={d.email.outcome} />}
            </div>
            <div className="rounded-md border border-border bg-muted/30 p-3 text-sm">
              <div className="text-xs text-muted-foreground">{t('Subject')}</div>
              <div className="font-medium">{d.subject}</div>
              {d.email.messageId && <div className="mt-2 break-all text-xs text-muted-foreground">Message-ID: {d.email.messageId}</div>}
            </div>
            <ol className="relative space-y-3 border-s border-border ps-4">
              {d.events.map((e) => (
                <li key={e.id} className="relative">
                  <span className="absolute -start-[21px] top-1 size-2.5 rounded-full bg-primary" />
                  <div className="text-sm font-medium">{t.maybe(EVENT[e.type] ?? e.type)}</div>
                  <div className="text-xs text-muted-foreground">
                    {when.full(e.at)}
                    {e.actor ? ` · ${e.actor}` : ''}
                  </div>
                  {e.detail && <div className="mt-0.5 text-xs">{e.detail}</div>}
                </li>
              ))}
            </ol>
            <Link href={`/app/contacts/${d.email.contactId}`} className="text-sm text-primary underline">
              {t('Open the contact')}
            </Link>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
