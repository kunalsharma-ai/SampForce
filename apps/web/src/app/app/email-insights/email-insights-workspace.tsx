'use client';

import { Button, cn, Input, Skeleton } from '@dealflow/ui';
import type { EmailInsightsOverview, InsightInterval, InsightSenderOption } from '@dealflow/types';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { InsightsDeliverability, InsightsReports, InsightsSettings, InsightsSuppression } from '@/components/email-insights/admin-views';
import { InsightsCampaigns } from '@/components/email-insights/campaigns';
import { InsightsCompanies } from '@/components/email-insights/companies';
import { InsightsEmails } from '@/components/email-insights/emails-table';
import { InsightsOverview } from '@/components/email-insights/overview';
import { useInsightParams } from '@/components/email-insights/parts';
import { PersonSheet } from '@/components/email-insights/person-sheet';
import { InsightsBounces, InsightsEngagement, InsightsReplies } from '@/components/email-insights/views';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { useCan } from '@/lib/session';

const TABS = ['overview', 'campaigns', 'emails', 'bounces', 'engagement', 'replies', 'companies', 'deliverability', 'suppression', 'reports', 'settings'] as const;
type Tab = (typeof TABS)[number];

const localDay = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

export function EmailInsightsWorkspace() {
  const t = useT();
  const qc = useQueryClient();
  const { get, set, query } = useInsightParams();
  const tab = (TABS as readonly string[]).includes(get('tab')) ? (get('tab') as Tab) : 'overview';
  const [interval, setInterval_] = useState<InsightInterval>('day');
  const [typed, setTyped] = useState(get('q'));
  const team = useCan('marketing:manage');
  const canExport = useCan('reports:write');

  useEffect(() => {
    const id = setTimeout(() => typed.trim() !== get('q') && set({ q: typed.trim() }), 350);
    return () => clearTimeout(id);
  }, [typed, get, set]);

  const overview = useQuery({
    queryKey: ['email-insights', 'overview', query({ interval })],
    queryFn: () => api<EmailInsightsOverview>(`/email-insights/overview?${query({ interval })}`),
    placeholderData: keepPreviousData,
    // Near real time: opens, clicks, replies and bounces arrive as they happen.
    refetchInterval: 30_000,
    enabled: tab === 'overview',
  });
  const senders = useQuery({ queryKey: ['email-insights', 'senders'], queryFn: () => api<InsightSenderOption[]>('/email-insights/senders'), enabled: team, staleTime: 300_000 });

  const today = new Date();
  const day = (offset: number) => localDay(new Date(today.getTime() - offset * 86_400_000));
  const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
  const prevStart = new Date(today.getFullYear(), today.getMonth() - 1, 1);
  const prevEnd = new Date(today.getFullYear(), today.getMonth(), 0);
  const presets: { key: string; label: string; range: { from: string; to: string } }[] = [
    { key: 'today', label: t('Today'), range: { from: day(0), to: day(0) } },
    { key: 'yesterday', label: t('Yesterday'), range: { from: day(1), to: day(1) } },
    { key: '7', label: t('Last 7 days'), range: { from: day(6), to: day(0) } },
    { key: '30', label: t('Last 30 days'), range: { from: day(29), to: day(0) } },
    { key: 'month', label: t('This month'), range: { from: localDay(monthStart), to: day(0) } },
    { key: 'prev', label: t('Previous month'), range: { from: localDay(prevStart), to: localDay(prevEnd) } },
    { key: '90', label: t('Last 90 days'), range: { from: day(89), to: day(0) } },
  ];
  const from = get('from') || day(29);
  const to = get('to') || day(0);
  const activePreset = presets.find((p) => p.range.from === from && p.range.to === to)?.key ?? 'custom';
  const labels: Record<Tab, string> = {
    overview: t('Overview'),
    campaigns: t('Campaigns'),
    emails: t('Every email'),
    bounces: t('Bounces'),
    engagement: t('Opens and clicks'),
    replies: t('Replies'),
    companies: t('Companies'),
    deliverability: t('Deliverability'),
    suppression: t('Suppression'),
    reports: t('Reports'),
    settings: t('Settings'),
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-1" role="group" aria-label={t('Period')}>
            {presets.map((p) => (
              <Button key={p.key} size="sm" variant={activePreset === p.key ? 'outline' : 'ghost'} aria-pressed={activePreset === p.key} onClick={() => set(p.range)}>
                {p.label}
              </Button>
            ))}
            {activePreset === 'custom' && (
              <Button size="sm" variant="outline" aria-pressed disabled>
                {t('Custom dates')}
              </Button>
            )}
          </div>
          <label className="flex items-center gap-1 text-xs text-muted-foreground">
            {t('From')}
            <Input type="date" className="h-9 w-[9.5rem]" value={from} max={to} onChange={(e) => e.target.value && set({ from: e.target.value, to })} />
          </label>
          <label className="flex items-center gap-1 text-xs text-muted-foreground">
            {t('To')}
            <Input type="date" className="h-9 w-[9.5rem]" value={to} min={from} onChange={(e) => e.target.value && set({ from, to: e.target.value })} />
          </label>
          {team && (
            <select aria-label={t('Sending account')} className="h-9 max-w-[12rem] rounded-md border border-input bg-surface px-2 text-sm" value={get('sender')} onChange={(e) => set({ sender: e.target.value })}>
              <option value="">{t('Everyone')}</option>
              <option value="me">{t('Only me')}</option>
              {(senders.data ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )}
        </div>
        <div className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1 lg:w-72">
            <Search aria-hidden className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input aria-label={t('Search people, addresses or companies')} placeholder={t('Search people, addresses or companies')} className="h-9 ps-8" value={typed} onChange={(e) => setTyped(e.target.value)} />
          </div>
          <Button variant="ghost" size="icon" aria-label={t('Refresh')} onClick={() => qc.invalidateQueries({ queryKey: ['email-insights'] })}>
            <RefreshCw className={cn('size-4', overview.isFetching && 'animate-spin')} aria-hidden />
          </Button>
        </div>
      </div>

      <div role="tablist" aria-label={t('Email Insights views')} className="flex gap-1 overflow-x-auto border-b border-border">
        {TABS.map((k) => (
          <button
            key={k}
            role="tab"
            type="button"
            aria-selected={tab === k}
            className={cn('-mb-px whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium', tab === k ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground')}
            onClick={() => set({ tab: k === 'overview' ? null : k, company: null, campaign: null, sort: null, status: null, open: null, clicked: null, replied: null, bounce: null, delivery: null, reply: null, unsubscribed: null, spam: null })}
          >
            {labels[k]}
          </button>
        ))}
      </div>

      <div role="tabpanel">
        {tab === 'overview' && (overview.data ? <InsightsOverview data={overview.data} interval={interval} onInterval={setInterval_} /> : <Skeleton className="h-96" />)}
        {tab === 'companies' && <InsightsCompanies />}
        {tab === 'emails' && <InsightsEmails />}
        {tab === 'campaigns' && <InsightsCampaigns />}
        {tab === 'bounces' && <InsightsBounces />}
        {tab === 'engagement' && <InsightsEngagement />}
        {tab === 'replies' && <InsightsReplies />}
        {tab === 'deliverability' && <InsightsDeliverability />}
        {tab === 'suppression' && <InsightsSuppression canManage={team} />}
        {tab === 'reports' && <InsightsReports canExport={canExport} />}
        {tab === 'settings' && <InsightsSettings canChange={team} />}
      </div>
      {overview.data?.scope === 'own' && tab === 'overview' && <p className="text-xs text-muted-foreground">{t('You see the emails you sent. People who manage marketing see the whole team.')}</p>}

      <PersonSheet />
    </div>
  );
}
