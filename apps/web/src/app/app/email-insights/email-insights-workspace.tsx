'use client';

import { Button, cn, Dialog, DialogContent, DialogDescription, DialogTitle, Input, Skeleton } from '@dealflow/ui';
import type { EmailInsightsOverview, EmailTrackingSettingsRow, InsightInterval, InsightSenderOption } from '@dealflow/types';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw, Search, Settings2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { InsightsCampaigns } from '@/components/email-insights/campaigns';
import { InsightsCompanies } from '@/components/email-insights/companies';
import { InsightsEmails } from '@/components/email-insights/emails-table';
import { InsightsOverview } from '@/components/email-insights/overview';
import { useInsightParams } from '@/components/email-insights/parts';
import { PersonSheet } from '@/components/email-insights/person-sheet';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { useCan } from '@/lib/session';

const TABS = ['overview', 'companies', 'emails', 'campaigns'] as const;
type Tab = (typeof TABS)[number];

const localDay = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

export function EmailInsightsWorkspace() {
  const t = useT();
  const qc = useQueryClient();
  const { get, set, query } = useInsightParams();
  const tab = (TABS as readonly string[]).includes(get('tab')) ? (get('tab') as Tab) : 'overview';
  const [interval, setInterval_] = useState<InsightInterval>('day');
  const [typed, setTyped] = useState(get('q'));
  const [settingsOpen, setSettingsOpen] = useState(false);
  const team = useCan('marketing:manage');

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
  const preset = (days: number) => ({ from: localDay(new Date(today.getTime() - (days - 1) * 86_400_000)), to: localDay(today) });
  const presets: { key: string; label: string; range: { from: string; to: string } }[] = [
    { key: '7', label: t('Last 7 days'), range: preset(7) },
    { key: '30', label: t('Last 30 days'), range: preset(30) },
    { key: '90', label: t('Last 90 days'), range: preset(90) },
    { key: 'year', label: t('Last 12 months'), range: preset(365) },
  ];
  const from = get('from') || preset(30).from;
  const to = get('to') || preset(30).to;
  const activePreset = presets.find((p) => p.range.from === from && p.range.to === to)?.key ?? 'custom';

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label={t('Period')}
            className="h-9 rounded-md border border-input bg-surface px-2 text-sm"
            value={activePreset}
            onChange={(e) => {
              const p = presets.find((x) => x.key === e.target.value);
              if (p) set(p.range);
            }}
          >
            {presets.map((p) => (
              <option key={p.key} value={p.key}>
                {p.label}
              </option>
            ))}
            <option value="custom" disabled>
              {t('Custom dates')}
            </option>
          </select>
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
          <Button variant="ghost" size="icon" aria-label={t('Tracking settings')} onClick={() => setSettingsOpen(true)}>
            <Settings2 className="size-4" aria-hidden />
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
            onClick={() => set({ tab: k === 'overview' ? null : k, company: null, sort: null })}
          >
            {{ overview: t('Overview'), companies: t('Companies'), emails: t('Every email'), campaigns: t('Campaigns') }[k]}
          </button>
        ))}
      </div>

      <div role="tabpanel">
        {tab === 'overview' && (overview.data ? <InsightsOverview data={overview.data} interval={interval} onInterval={setInterval_} /> : <Skeleton className="h-96" />)}
        {tab === 'companies' && <InsightsCompanies />}
        {tab === 'emails' && <InsightsEmails />}
        {tab === 'campaigns' && <InsightsCampaigns />}
      </div>
      {overview.data?.scope === 'own' && tab === 'overview' && <p className="text-xs text-muted-foreground">{t('You see the emails you sent. People who manage marketing see the whole team.')}</p>}

      <PersonSheet />
      <TrackingSettings open={settingsOpen} onOpenChange={setSettingsOpen} canChange={team} />
    </div>
  );
}

function TrackingSettings({ open, onOpenChange, canChange }: { open: boolean; onOpenChange: (o: boolean) => void; canChange: boolean }) {
  const t = useT();
  const qc = useQueryClient();
  const settings = useQuery({ queryKey: ['email-insights', 'settings'], queryFn: () => api<EmailTrackingSettingsRow>('/email-insights/settings'), enabled: open });
  const [draft, setDraft] = useState<EmailTrackingSettingsRow | null>(null);
  useEffect(() => {
    if (settings.data) setDraft(settings.data);
  }, [settings.data]);
  const save = useMutation({
    mutationFn: (body: Omit<EmailTrackingSettingsRow, 'updatedAt'>) => api<EmailTrackingSettingsRow>('/email-insights/settings', { method: 'PUT', json: body }),
    onSuccess: (s) => {
      qc.setQueryData(['email-insights', 'settings'], s);
      onOpenChange(false);
    },
  });
  const rows: { key: 'trackOpens' | 'trackClicks' | 'skipInternal'; label: string; help: string }[] = [
    { key: 'trackOpens', label: t('Track opens'), help: t('Adds a tiny invisible image to one-off and Mail emails. Sequences have their own setting.') },
    { key: 'trackClicks', label: t('Track link clicks'), help: t('Links go through SampForce first, then straight on to the page.') },
    { key: 'skipInternal', label: t('Leave colleagues out'), help: t('Emails to your own company’s domain are not tracked or counted.') },
  ];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <div className="space-y-4 p-6">
          <DialogTitle className="text-lg font-semibold">{t('Tracking settings')}</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">{t('Applies to everyone in this workspace.')}</DialogDescription>
          {!draft ? (
            <Skeleton className="h-32" />
          ) : (
            <ul className="space-y-3">
              {rows.map((r) => (
                <li key={r.key}>
                  <label className="flex items-start gap-3">
                    <input type="checkbox" className="mt-1 size-4" checked={draft[r.key]} disabled={!canChange} onChange={(e) => setDraft({ ...draft, [r.key]: e.target.checked })} />
                    <span>
                      <span className="block text-sm font-medium">{r.label}</span>
                      <span className="block text-xs text-muted-foreground">{r.help}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          {!canChange && <p className="text-xs text-muted-foreground">{t('Only people who manage marketing can change these.')}</p>}
          {save.isError && <p className="text-sm text-critical">{t('Could not save. Try again.')}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              {t('Cancel')}
            </Button>
            {canChange && (
              <Button disabled={!draft || save.isPending} onClick={() => draft && save.mutate({ trackOpens: draft.trackOpens, trackClicks: draft.trackClicks, skipInternal: draft.skipInternal })}>
                {t('Save')}
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
