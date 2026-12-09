'use client';

import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, cn, Skeleton } from '@dealflow/ui';
import {
  EMAIL_INSIGHT_STATUS_LABELS,
  EMAIL_INSIGHT_STATUSES,
  PROBLEM_STOPPED_BY_LABELS,
  TRACKED_EMAIL_SOURCE_LABELS,
  TRACKED_EMAIL_SOURCES,
  type EmailInsightsListQuery,
  type InsightCampaignRow,
  type TrackedEmailRow,
} from '@dealflow/types';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { num, StatusBadge, useDateTime, useInsightParams, useOpenState } from './parts';

export type EmailsVariant = 'all' | 'bounces' | 'engagement' | 'replies';

type EmailPage = { items: TrackedEmailRow[]; total: number; page: number; pageSize: number; truncated: boolean };

const selectClass = 'h-9 rounded-md border border-input bg-surface px-2 text-sm';

/** Every email, one row per recipient, with the columns of the brief and every filter. */
export function InsightsEmails({ variant = 'all', title, description }: { variant?: EmailsVariant; title?: string; description?: string } = {}) {
  const t = useT();
  const dt = useDateTime();
  const openState = useOpenState();
  const { get, set, query } = useInsightParams();
  const sort = (get('sort') || 'sent_desc') as EmailInsightsListQuery['sort'];
  const page = Number(get('page') || 1);
  // The bounce view always lists emails that did not arrive, unless a narrower bounce filter is picked.
  const scoped = variant === 'bounces' && !get('bounce') ? { bounce: 'problem' } : {};
  const list = useQuery({
    queryKey: ['email-insights', 'emails', query({ sort, page, ...scoped })],
    queryFn: () => api<EmailPage>(`/email-insights/emails?${query({ sort, page, pageSize: 50, ...scoped })}`),
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
  });
  const campaigns = useQuery({
    queryKey: ['email-insights', 'campaign-options', query({}, ['campaign'])],
    queryFn: () => api<{ items: InsightCampaignRow[] }>(`/email-insights/campaigns?${query({}, ['campaign', 'status', 'open', 'clicked', 'replied', 'bounce'])}`),
    staleTime: 60_000,
  });

  const active = (['status', 'open', 'clicked', 'replied', 'bounce', 'delivery', 'reply', 'unsubscribed', 'spam', 'campaign', 'source', 'subject', 'company'] as const).filter((k) => get(k));

  return (
    <Card>
      <CardHeader>
        <CardTitle>{title ?? t('Every email')}</CardTitle>
        <CardDescription>{description ?? t('One row for each person each email went to. Select a name for the full timeline.')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t('Filters')}>
          <select aria-label={t('Status')} className={selectClass} value={get('status')} onChange={(e) => set({ status: e.target.value })}>
            <option value="">{t('Any status')}</option>
            {EMAIL_INSIGHT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t.maybe(EMAIL_INSIGHT_STATUS_LABELS[s])}
              </option>
            ))}
          </select>
          <select aria-label={t('Opens')} className={selectClass} value={get('open')} onChange={(e) => set({ open: e.target.value })}>
            <option value="">{t('Opened or not')}</option>
            <option value="opened">{t('Opened')}</option>
            <option value="not_opened">{t('Not opened')}</option>
            <option value="uncertain">{t('Uncertain opens only')}</option>
            <option value="not_tracked">{t('Not tracked')}</option>
          </select>
          <select aria-label={t('Clicks')} className={selectClass} value={get('clicked')} onChange={(e) => set({ clicked: e.target.value })}>
            <option value="">{t('Clicked or not')}</option>
            <option value="yes">{t('Clicked')}</option>
            <option value="no">{t('Not clicked')}</option>
          </select>
          <select aria-label={t('Replies')} className={selectClass} value={get('replied')} onChange={(e) => set({ replied: e.target.value })}>
            <option value="">{t('Replied or not')}</option>
            <option value="yes">{t('Replied')}</option>
            <option value="no">{t('Not replied')}</option>
          </select>
          <select aria-label={t('Bounces')} className={selectClass} value={get('bounce')} onChange={(e) => set({ bounce: e.target.value })}>
            <option value="">{t('Bounced or not')}</option>
            <option value="any">{t('Any bounce or rejection')}</option>
            <option value="hard">{t('Hard bounced')}</option>
            <option value="soft">{t('Soft bounced')}</option>
            <option value="rejected">{t('Rejected')}</option>
            <option value="failed">{t('Failed')}</option>
            <option value="suppressed">{t('Suppressed')}</option>
            <option value="problem">{t('Any delivery problem')}</option>
          </select>
          <select aria-label={t('Reply state')} className={selectClass} value={get('reply')} onChange={(e) => set({ reply: e.target.value })}>
            <option value="">{t('Any reply state')}</option>
            <option value="replied">{t('Replied')}</option>
            <option value="not_replied">{t('Not replied')}</option>
            <option value="awaiting">{t('Awaiting reply')}</option>
            <option value="follow_up">{t('Follow-up required')}</option>
          </select>
          <select aria-label={t('Campaign')} className={cn(selectClass, 'max-w-[14rem]')} value={get('campaign')} onChange={(e) => set({ campaign: e.target.value })}>
            <option value="">{t('Any campaign')}</option>
            {(campaigns.data?.items ?? []).map((c) => (
              <option key={c.key} value={c.key}>
                {c.kind === 'single' ? t('One-off emails') : c.name}
              </option>
            ))}
          </select>
          <select aria-label={t('Sent from')} className={selectClass} value={get('source')} onChange={(e) => set({ source: e.target.value })}>
            <option value="">{t('Sent from anywhere')}</option>
            {TRACKED_EMAIL_SOURCES.map((s) => (
              <option key={s} value={s}>
                {t.maybe(TRACKED_EMAIL_SOURCE_LABELS[s])}
              </option>
            ))}
          </select>
          <input
            aria-label={t('Subject contains')}
            placeholder={t('Subject contains')}
            className={cn(selectClass, 'w-44')}
            defaultValue={get('subject')}
            onKeyDown={(e) => {
              if (e.key === 'Enter') set({ subject: (e.target as HTMLInputElement).value.trim() });
            }}
            onBlur={(e) => e.target.value.trim() !== get('subject') && set({ subject: e.target.value.trim() })}
          />
          <select aria-label={t('Sort emails')} className={selectClass} value={sort} onChange={(e) => set({ sort: e.target.value })}>
            <option value="sent_desc">{t('Newest first')}</option>
            <option value="sent_asc">{t('Oldest first')}</option>
            <option value="opens_desc">{t('Most opens')}</option>
            <option value="name_asc">{t('Name')}</option>
            <option value="company_asc">{t('Company')}</option>
          </select>
          {active.length > 0 && (
            <Button variant="ghost" size="sm" onClick={() => set(Object.fromEntries(active.map((k) => [k, null])))}>
              <X aria-hidden /> {t('Clear filters')}
            </Button>
          )}
        </div>

        {!list.data ? (
          <Skeleton className="h-72" />
        ) : list.data.items.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground">{t('No emails match these filters.')}</p>
        ) : (
          <>
            <p className="text-xs text-muted-foreground">{t.plural('count.insightEmails', list.data.total)}</p>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1200px] text-sm" data-testid="insight-emails">
                <caption className="sr-only">{t('Every email')}</caption>
                <thead className="text-xs text-muted-foreground">
                  <tr className="border-b border-border">
                    {(variant === 'bounces'
                      ? [t('Employee'), t('Company'), t('Subject'), t('Sent'), t('Status'), t('Stopped by'), t('Code'), t('Reason'), t('What to do'), t('Campaign')]
                      : [t('Employee'), t('Company'), t('Subject'), t('Sent'), t('Status'), t('Open'), t('First opened'), t('Last opened'), t('Opens'), t('Click'), t('Reply'), t('Bounce reason'), t('Campaign')]
                    ).map((h, i) => (
                      <th key={h} scope="col" className={cn('py-2 pe-3 font-medium', variant !== 'bounces' && i === 8 ? 'text-end' : 'text-start')}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {list.data.items.map((r) => {
                    const open = openState(r);
                    return (
                      <tr key={r.id} className="border-b border-border align-top last:border-0 hover:bg-muted/40">
                        <th scope="row" className="py-2.5 pe-3 text-start font-normal">
                          <button type="button" className="text-start hover:underline" onClick={() => set({ person: r.toAddress, email: r.id })}>
                            <span className="block font-medium text-primary">{r.toName ?? r.toAddress}</span>
                            <span className="block text-xs text-muted-foreground">{r.toName ? r.toAddress : null}</span>
                            {r.designation && <span className="block text-xs text-muted-foreground">{r.designation}</span>}
                          </button>
                        </th>
                        <td className="py-2.5 pe-3">
                          <button type="button" className="text-start hover:underline" onClick={() => set({ tab: 'companies', company: r.companyKey })}>
                            {r.companyName}
                          </button>
                        </td>
                        <td className="max-w-[16rem] py-2.5 pe-3">
                          <span className="line-clamp-2">{r.subject}</span>
                        </td>
                        <td className="whitespace-nowrap py-2.5 pe-3 text-xs">{dt.short(r.sentAt ?? r.queuedAt)}</td>
                        <td className="py-2.5 pe-3">
                          <StatusBadge status={r.status} />
                        </td>
                        {variant === 'bounces' ? (
                          <>
                            <td className="py-2.5 pe-3 text-xs">{r.problem ? t.maybe(PROBLEM_STOPPED_BY_LABELS[r.problem.stoppedBy]) : '—'}</td>
                            <td className="py-2.5 pe-3 font-mono text-xs">{r.problem?.code ?? '—'}</td>
                            <td className="max-w-[16rem] py-2.5 pe-3 text-xs text-muted-foreground">
                              <span className="line-clamp-3">{r.bounceReason ?? r.failureReason ?? '—'}</span>
                            </td>
                            <td className="max-w-[18rem] py-2.5 pe-3 text-xs">{r.problem ? t.maybe(r.problem.recommendation) : '—'}</td>
                          </>
                        ) : (
                          <>
                        <td className={cn('py-2.5 pe-3 text-xs', open.tone === 'success' && 'text-success', open.tone === 'warning' && 'text-warning', open.tone === 'muted' && 'text-muted-foreground')}>{open.label}</td>
                        <td className="whitespace-nowrap py-2.5 pe-3 text-xs text-muted-foreground">{dt.short(r.firstOpenedAt)}</td>
                        <td className="whitespace-nowrap py-2.5 pe-3 text-xs text-muted-foreground">{dt.short(r.lastOpenedAt)}</td>
                        <td className="py-2.5 pe-3 text-end tabular-nums">{num(r.openCount)}</td>
                        <td className="py-2.5 pe-3 text-xs">{r.clickCount > 0 ? t('Clicked') : t('Not clicked')}</td>
                        <td className="py-2.5 pe-3 text-xs">{r.repliedAt ? t('Replied') : t('Not replied')}</td>
                        <td className="max-w-[14rem] py-2.5 pe-3 text-xs text-muted-foreground">
                          <span className="line-clamp-2">{r.bounceReason ?? r.failureReason ?? '—'}</span>
                        </td>
                          </>
                        )}
                        <td className="py-2.5 text-xs text-muted-foreground">{r.campaignName ?? r.sequenceName ?? r.templateName ?? t('One-off')}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {list.data.total > list.data.pageSize && (
              <div className="flex items-center justify-end gap-2 text-sm">
                <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => set({ page: String(page - 1) })} aria-label={t('Previous page')}>
                  <ChevronLeft aria-hidden />
                </Button>
                <span className="tabular-nums">{t('Page {page} of {pages}', { page, pages: Math.ceil(list.data.total / list.data.pageSize) })}</span>
                <Button size="sm" variant="ghost" disabled={page * list.data.pageSize >= list.data.total} onClick={() => set({ page: String(page + 1) })} aria-label={t('Next page')}>
                  <ChevronRight aria-hidden />
                </Button>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
