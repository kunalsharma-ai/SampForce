'use client';

import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Skeleton } from '@dealflow/ui';
import type { EmailInsightsOverview, UnmatchedReplyRow } from '@dealflow/types';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Info } from 'lucide-react';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { BounceTrends } from './dashboard';
import { InsightsEmails } from './emails-table';
import { FilterChips, Kpi, num, pctText, share, useDateTime, useInsightParams } from './parts';

/** The overview figures for the current filters, leaving out the ones a view's own chips set. */
function useCounts(omit: ('bounce' | 'open' | 'clicked' | 'replied' | 'reply')[]) {
  const { query } = useInsightParams();
  const q = query({ interval: 'day' }, omit);
  return useQuery({
    queryKey: ['email-insights', 'overview', q],
    queryFn: () => api<EmailInsightsOverview>(`/email-insights/overview?${q}`),
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
  });
}

/** Bounces, rejections, failures and suppressed sends, each with who stopped it and what to do. */
export function InsightsBounces() {
  const t = useT();
  const counts = useCounts(['bounce']);
  const x = counts.data?.totals;
  return (
    <div className="space-y-4">
      {x ? (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
          <Kpi label={t('Hard bounces')} value={num(x.hardBounced)} sub={pctText(share(x.hardBounced, x.sent))} tone={x.hardBounced ? 'bad' : 'default'} />
          <Kpi label={t('Soft bounces')} value={num(x.softBounced)} sub={pctText(share(x.softBounced, x.sent))} tone={x.softBounced ? 'warn' : 'default'} />
          <Kpi label={t('Rejected emails')} value={num(x.rejected)} sub={pctText(share(x.rejected, x.sent))} tone={x.rejected ? 'bad' : 'default'} />
          <Kpi label={t('Failed')} value={num(x.failed)} sub={t('Never reached your mail server')} tone={x.failed ? 'bad' : 'default'} />
          <Kpi label={t('Suppressed')} value={num(x.suppressed)} sub={t('Not sent: on the do-not-email list')} tone={x.suppressed ? 'warn' : 'default'} />
        </div>
      ) : (
        <Skeleton className="h-24" />
      )}
      <FilterChips
        param="bounce"
        label={t('Bounces')}
        options={[
          { value: '', label: t('Every delivery problem') },
          { value: 'hard', label: t('Hard bounced'), count: x?.hardBounced },
          { value: 'soft', label: t('Soft bounced'), count: x?.softBounced },
          { value: 'rejected', label: t('Rejected'), count: x?.rejected },
          { value: 'failed', label: t('Failed'), count: x?.failed },
          { value: 'suppressed', label: t('Suppressed'), count: x?.suppressed },
        ]}
      />
      <p className="flex items-start gap-2 text-xs text-muted-foreground">
        <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        {t('Only hard bounces, spam complaints and unsubscribes put an address on the do-not-email list. Soft bounces are temporary and are never suppressed.')}
      </p>
      {counts.data && <BounceTrends data={counts.data} interval="day" />}
      <InsightsEmails variant="bounces" title={t('Bounce and rejection records')} description={t('Every email that did not reach the person, with who stopped it, the code, the reason and what to do.')} />
    </div>
  );
}

/** Opens and clicks, kept apart from delivery, with automatic opens shown as uncertain. */
export function InsightsEngagement() {
  const t = useT();
  const counts = useCounts(['open', 'clicked']);
  const x = counts.data?.totals;
  return (
    <div className="space-y-4">
      {x && counts.data ? (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
          <Kpi label={t('Opened emails')} value={num(x.opened)} sub={pctText(counts.data.rates.open)} tone="good" />
          <Kpi label={t('Recorded opens')} value={num(counts.data.opensTotal)} sub={t('{count} people', { count: num(x.peopleOpened) })} />
          <Kpi label={t('Automatic opens only')} value={num(x.openedUncertain)} sub={t('Privacy protection or scanners')} tone={x.openedUncertain ? 'warn' : 'default'} />
          <Kpi label={t('Clicked emails')} value={num(x.clicked)} sub={pctText(counts.data.rates.click)} tone="good" />
          <Kpi label={t('Total link clicks')} value={num(counts.data.clicksTotal)} sub={t('{count} people', { count: num(x.peopleClicked) })} />
          <Kpi label={t('Cannot be tracked')} value={num(x.openUnknown)} sub={t('Tracking off, or written in Outlook or Gmail')} />
        </div>
      ) : (
        <Skeleton className="h-24" />
      )}
      <div className="flex flex-wrap gap-4">
        <FilterChips
          param="open"
          label={t('Opens')}
          options={[
            { value: 'opened', label: t('Opened'), count: x?.opened },
            { value: 'uncertain', label: t('Automatic opens only'), count: x?.openedUncertain },
            { value: 'not_opened', label: t('Not opened'), count: x?.notOpened },
            { value: 'not_tracked', label: t('Not tracked'), count: x?.openUnknown },
          ]}
        />
        <FilterChips
          param="clicked"
          label={t('Clicks')}
          options={[
            { value: 'yes', label: t('Clicked'), count: x?.clicked },
            { value: 'no', label: t('Not clicked') },
          ]}
        />
      </div>
      <p className="flex items-start gap-2 text-xs text-muted-foreground">
        <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        {t('An open is recorded when the email’s images load. Apple Mail privacy protection, company security scanners and blocked images make opens uncertain, so they are counted apart and never as real opens. Delivery is shown separately: an unopened email may still have arrived.')}
      </p>
      <InsightsEmails variant="engagement" title={t('Opens and clicks')} description={t('Each email with its first and last open, number of opens and clicks.')} />
    </div>
  );
}

/** Replies by state, and the replies that could not be matched to an email with confidence. */
export function InsightsReplies() {
  const t = useT();
  const counts = useCounts(['replied', 'reply']);
  const x = counts.data?.totals;
  return (
    <div className="space-y-4">
      {x && counts.data ? (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Kpi label={t('Client replies')} value={num(x.replied)} sub={pctText(counts.data.rates.reply)} tone={x.replied ? 'good' : 'default'} />
          <Kpi label={t('People who replied')} value={num(x.peopleReplied)} />
          <Kpi label={t('No reply recorded')} value={num(Math.max(0, x.sent - x.replied))} />
          <Kpi label={t('Unsubscribed')} value={num(x.unsubscribed)} tone={x.unsubscribed ? 'warn' : 'default'} />
        </div>
      ) : (
        <Skeleton className="h-24" />
      )}
      <FilterChips
        param="reply"
        label={t('Reply state')}
        options={[
          { value: 'replied', label: t('Replied') },
          { value: 'not_replied', label: t('Not replied') },
          { value: 'awaiting', label: t('Awaiting reply') },
          { value: 'follow_up', label: t('Follow-up required') },
        ]}
      />
      <p className="text-xs text-muted-foreground">{t('Awaiting reply: sent in the last 3 days. Follow-up required: sent more than 3 days ago, reached the person, and no reply yet.')}</p>
      <UnmatchedReplies />
      <InsightsEmails variant="replies" title={t('Replies')} description={t('Replies are read from the Outlook or Gmail mailbox connected in Integrations. Select a name for the conversation.')} />
    </div>
  );
}

function UnmatchedReplies() {
  const t = useT();
  const dt = useDateTime();
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['email-insights', 'unmatched'], queryFn: () => api<UnmatchedReplyRow[]>('/email-insights/unmatched-replies'), refetchInterval: 60_000 });
  const [picked, setPicked] = useState<Record<string, string>>({});
  const done = () => qc.invalidateQueries({ queryKey: ['email-insights'] });
  const assign = useMutation({ mutationFn: ({ id, emailId }: { id: string; emailId: string }) => api(`/email-insights/unmatched-replies/${id}/assign`, { method: 'POST', json: { emailId } }), onSuccess: done });
  const dismiss = useMutation({ mutationFn: (id: string) => api(`/email-insights/unmatched-replies/${id}/dismiss`, { method: 'POST' }), onSuccess: done });
  if (!list.data?.length) return null;
  return (
    <Card data-testid="insight-unmatched">
      <CardHeader>
        <CardTitle className="text-base">{t('Replies to check')}</CardTitle>
        <CardDescription>{t('These look like replies but could not be matched to one email with confidence. Pick the email each one answers, or dismiss it.')}</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="divide-y divide-border">
          {list.data.map((u) => {
            const choice = picked[u.id] ?? u.candidates[0]?.id ?? '';
            return (
              <li key={u.id} className="flex flex-col gap-2 py-3 md:flex-row md:items-center md:justify-between">
                <div className="min-w-0">
                  <p className="text-sm font-medium">
                    {u.fromName ?? u.fromAddress} <span className="font-normal text-muted-foreground">· {u.subject}</span>
                  </p>
                  {u.snippet && <p className="line-clamp-2 text-xs text-muted-foreground">{u.snippet}</p>}
                  <p className="text-xs text-muted-foreground">{t('Received {when} in {mailbox}', { when: dt.short(u.receivedAt), mailbox: u.mailbox })}</p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {u.candidates.length > 0 && (
                    <select aria-label={t('The email it answers')} className="h-9 max-w-[18rem] rounded-md border border-input bg-surface px-2 text-sm" value={choice} onChange={(e) => setPicked({ ...picked, [u.id]: e.target.value })}>
                      {u.candidates.map((c) => (
                        <option key={c.id} value={c.id}>
                          {`${c.toName ?? c.toAddress} · ${c.subject}`}
                        </option>
                      ))}
                    </select>
                  )}
                  {u.candidates.length > 0 && (
                    <Button size="sm" disabled={!choice || assign.isPending} onClick={() => assign.mutate({ id: u.id, emailId: choice })}>
                      {t('Match')}
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" disabled={dismiss.isPending} onClick={() => dismiss.mutate(u.id)}>
                    {t('Dismiss')}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}
