'use client';

import { Card, CardContent, CardHeader, CardTitle } from '@dealflow/ui';
import type { EmailCampaignOverview, EmailCampaignRow } from '@dealflow/types';
import { ArrowRight, Megaphone, Plus } from 'lucide-react';
import Link from 'next/link';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { axisTick, tooltipStyle } from '@/components/command-center/chart-card';
import { useT } from '@/lib/i18n';
import { CampaignStatusBadge, ProgressBar, Stat, useWhen } from './parts';

const C = { sent: 'hsl(var(--chart-1))', delivered: 'hsl(var(--chart-3))', replied: 'hsl(var(--chart-2))', bounced: 'hsl(var(--chart-5))', failed: 'hsl(var(--chart-4))', scheduled: 'hsl(var(--border))' };

const pct = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 1000) / 10}%` : '—');

/** Dashboard cards and charts: every campaign's emails, honestly split into accepted, delivered with evidence, bounced and replied. */
export function CampaignDashboard({ data, campaigns }: { data: EmailCampaignOverview | undefined; campaigns: EmailCampaignRow[] }) {
  const t = useT();
  const when = useWhen();
  const e = data?.emails;
  const active = campaigns.filter((c) => c.status === 'RUNNING' || c.status === 'SCHEDULED' || c.status === 'PAUSED');
  if (data && !campaigns.length) {
    return (
      <Card className="overflow-hidden">
        <div className="bg-gradient-to-br from-primary/20 via-primary/5 to-transparent p-10 text-center">
          <Megaphone className="mx-auto size-10 text-primary" />
          <h2 className="mt-3 text-xl font-semibold">{t('Send your first campaign')}</h2>
          <p className="mx-auto mt-1 max-w-lg text-sm text-muted-foreground">
            {t('Pick a company or several, split the people into batches, choose the gap between emails and between batches, and SampForce sends them one by one in your sending hours.')}
          </p>
          <Link href="/app/campaigns?view=create" className="mt-4 inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">
            <Plus className="size-4" /> {t('Create campaign')}
          </Link>
        </div>
      </Card>
    );
  }
  const daily = (data?.daily ?? []).map((d) => ({ ...d, label: d.date.slice(5) }));
  return (
    <div className="space-y-5" data-testid="campaign-dashboard">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
        <Stat testId="stat-active" label={t('Active campaigns')} value={data?.campaigns.active ?? '—'} tone="info" sub={t('{n} scheduled, {p} paused', { n: data?.campaigns.scheduled ?? 0, p: data?.campaigns.paused ?? 0 })} />
        <Stat testId="stat-scheduled" label={t('Emails scheduled')} value={e?.scheduled ?? '—'} />
        <Stat testId="stat-sent" label={t('Sent (accepted)')} value={e?.sent ?? '—'} tone="info" sub={t('Accepted by the mail server')} />
        <Stat testId="stat-delivered" label={t('Delivered (evidence)')} value={e?.delivered ?? '—'} tone="good" sub={e ? pct(e.delivered, e.sent) : undefined} />
        <Stat testId="stat-replied" label={t('Replied')} value={e?.replied ?? '—'} tone="good" sub={e ? pct(e.replied, e.sent) : undefined} />
        <Stat testId="stat-bounced" label={t('Bounced')} value={e?.bounced ?? '—'} tone={e?.bounced ? 'bad' : undefined} sub={e ? pct(e.bounced, e.sent) : undefined} />
        <Stat testId="stat-failed" label={t('Failed')} value={e?.failed ?? '—'} tone={e?.failed ? 'bad' : undefined} />
        <Stat testId="stat-skipped" label={t('Left out')} value={e?.skipped ?? '—'} sub={t('Invalid, unsubscribed…')} />
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">{t('Emails per day')}</CardTitle>
          </CardHeader>
          <CardContent className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={daily}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                <XAxis dataKey="label" tick={axisTick} />
                <YAxis allowDecimals={false} tick={axisTick} width={32} />
                <Tooltip contentStyle={tooltipStyle} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="sent" name={t('Sent (accepted)')} fill={C.sent} radius={[3, 3, 0, 0]} />
                <Bar dataKey="delivered" name={t('Delivered (evidence)')} fill={C.delivered} radius={[3, 3, 0, 0]} />
                <Bar dataKey="replied" name={t('Replied')} fill={C.replied} radius={[3, 3, 0, 0]} />
                <Bar dataKey="bounced" name={t('Bounced')} fill={C.bounced} radius={[3, 3, 0, 0]} />
                <Bar dataKey="failed" name={t('Failed')} fill={C.failed} radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center justify-between text-base">
              {t('Running now')}
              <Link href="/app/campaigns?view=all" className="flex items-center gap-1 text-xs font-normal text-primary">
                {t('All campaigns')} <ArrowRight className="size-3" />
              </Link>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {!active.length && <p className="text-sm text-muted-foreground">{t('No campaign is running.')}</p>}
            {active.slice(0, 6).map((c) => (
              <Link key={c.id} href={`/app/campaigns/${c.id}`} className="block rounded-lg border border-border p-3 hover:border-primary/50 hover:bg-primary/5" data-testid="active-campaign">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-medium">{c.name}</span>
                  <CampaignStatusBadge status={c.status} />
                </div>
                <div className="mt-2">
                  <ProgressBar sent={c.counts.sent} failed={c.counts.failed} total={c.counts.total - c.counts.skipped} />
                </div>
                <div className="mt-1 flex justify-between text-xs text-muted-foreground">
                  <span>{t('{sent} of {total} sent', { sent: c.counts.sent, total: c.counts.total - c.counts.skipped })}</span>
                  <span>{c.nextAt ? t('Next {when}', { when: when.short(c.nextAt) }) : ''}</span>
                </div>
              </Link>
            ))}
          </CardContent>
        </Card>
      </div>

      {data && data.bySender.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">{t('Sent by method')}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-6">
            {data.bySender.map((s) => (
              <div key={s.via}>
                <div className="text-xs text-muted-foreground">{s.via === 'SMTP' ? t('SMTP sent') : s.via === 'OUTLOOK' ? t('Outlook sent') : t('Gmail sent')}</div>
                <div className="text-xl font-semibold tabular-nums">{s.sent}</div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
