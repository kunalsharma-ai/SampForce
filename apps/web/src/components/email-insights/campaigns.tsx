'use client';

import { Card, CardContent, CardDescription, CardHeader, CardTitle, Skeleton } from '@dealflow/ui';
import type { InsightCampaignRow } from '@dealflow/types';
import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { axisTick, ChartCard, tooltipStyle } from '@/components/command-center/chart-card';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { usePreferences } from '@/stores/preferences';
import { COLORS, num, pctText, useDateTime, useInsightParams } from './parts';

/** Campaigns, sequences, templates and one-off emails side by side. */
export function InsightsCampaigns() {
  const t = useT();
  const dt = useDateTime();
  const animate = usePreferences((s) => s.appearance.motion !== 'off' && s.appearance.motion !== 'minimal');
  const { set, query } = useInsightParams();
  const list = useQuery({
    queryKey: ['email-insights', 'campaigns', query()],
    queryFn: () => api<{ items: InsightCampaignRow[] }>(`/email-insights/campaigns?${query()}`),
    refetchInterval: 30_000,
  });
  if (!list.data) return <Skeleton className="h-96" />;
  const rows = list.data.items;
  const nameOf = (c: InsightCampaignRow) => (c.kind === 'single' ? t('One-off emails') : c.name);
  const kindOf = (c: InsightCampaignRow) => ({ campaign: t('Campaign'), sequence: t('Sequence'), template: t('Template'), single: t('One-off') })[c.kind];
  const chart = rows.slice(0, 10).map((c) => ({ name: nameOf(c).length > 20 ? `${nameOf(c).slice(0, 19)}…` : nameOf(c), full: nameOf(c), open: c.rates.open, click: c.rates.click, reply: c.rates.reply, bounce: c.rates.bounce + c.rates.rejected }));

  if (!rows.length) return <p className="py-10 text-center text-sm text-muted-foreground">{t('No emails match these filters.')}</p>;
  return (
    <div className="space-y-4">
      <ChartCard
        title={t('Compare campaigns')}
        description={t('Open, click, reply and bounce rates, as a share of emails sent.')}
        summary={t('Bar chart comparing {count} campaigns.', { count: chart.length })}
        filename="email-campaigns.csv"
        table={{
          caption: t('Compare campaigns'),
          header: [t('Campaign'), t('Open rate'), t('Click rate'), t('Reply rate'), t('Bounce rate')],
          rows: chart.map((c) => [c.full, c.open, c.click, c.reply, c.bounce]),
          display: chart.map((c) => [c.full, pctText(c.open), pctText(c.click), pctText(c.reply), pctText(c.bounce)]),
          numeric: [1, 2, 3, 4],
        }}
      >
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={chart} margin={{ left: 0, right: 8, top: 4 }}>
            <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
            <XAxis dataKey="name" tick={axisTick} tickLine={false} axisLine={false} interval={0} />
            <YAxis unit="%" tick={axisTick} tickLine={false} axisLine={false} width={44} />
            <Tooltip contentStyle={tooltipStyle} formatter={(v: number) => pctText(v)} cursor={{ fill: 'hsl(var(--muted) / 0.5)' }} />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            <Bar dataKey="open" name={t('Open rate')} fill={COLORS.opened} radius={[3, 3, 0, 0]} isAnimationActive={animate} />
            <Bar dataKey="click" name={t('Click rate')} fill={COLORS.clicked} radius={[3, 3, 0, 0]} isAnimationActive={animate} />
            <Bar dataKey="reply" name={t('Reply rate')} fill={COLORS.replied} radius={[3, 3, 0, 0]} isAnimationActive={animate} />
            <Bar dataKey="bounce" name={t('Bounce rate')} fill={COLORS.bounced} radius={[3, 3, 0, 0]} isAnimationActive={animate} />
          </BarChart>
        </ResponsiveContainer>
      </ChartCard>

      <Card>
        <CardHeader>
          <CardTitle>{t('Campaigns')}</CardTitle>
          <CardDescription>{t('Emails grouped by campaign, sequence or template. Select one to see its emails.')}</CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full min-w-[980px] text-sm" data-testid="insight-campaigns">
            <caption className="sr-only">{t('Campaigns')}</caption>
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b border-border">
                {[t('Campaign'), t('Type'), t('First sent'), t('Companies'), t('People'), t('Sent'), t('Delivered'), t('Open rate'), t('Click rate'), t('Reply rate'), t('Bounce rate'), t('Unsubscribed'), t('Spam complaints')].map((h, i) => (
                  <th key={h} scope="col" className={`py-2 pe-3 font-medium ${i >= 3 ? 'text-end' : 'text-start'}`}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.key} className="border-b border-border last:border-0 hover:bg-muted/40">
                  <th scope="row" className="py-2.5 pe-3 text-start font-normal">
                    <button type="button" className="font-medium text-primary hover:underline" onClick={() => set({ tab: 'emails', campaign: c.key })}>
                      {nameOf(c)}
                    </button>
                  </th>
                  <td className="py-2.5 pe-3 text-muted-foreground">{kindOf(c)}</td>
                  <td className="whitespace-nowrap py-2.5 pe-3 text-xs text-muted-foreground">{dt.short(c.firstSentAt)}</td>
                  <td className="py-2.5 pe-3 text-end tabular-nums">{num(c.totals.companies)}</td>
                  <td className="py-2.5 pe-3 text-end tabular-nums">{num(c.totals.people)}</td>
                  <td className="py-2.5 pe-3 text-end tabular-nums">{num(c.totals.sent)}</td>
                  <td className="py-2.5 pe-3 text-end tabular-nums">{pctText(c.rates.deliveredConfirmed)}</td>
                  <td className="py-2.5 pe-3 text-end tabular-nums">{pctText(c.rates.open)}</td>
                  <td className="py-2.5 pe-3 text-end tabular-nums">{pctText(c.rates.click)}</td>
                  <td className="py-2.5 pe-3 text-end tabular-nums">{pctText(c.rates.reply)}</td>
                  <td className="py-2.5 pe-3 text-end tabular-nums">{pctText(c.rates.bounce + c.rates.rejected)}</td>
                  <td className="py-2.5 pe-3 text-end tabular-nums">{pctText(c.rates.unsubscribe)}</td>
                  <td className="py-2.5 text-end tabular-nums">{pctText(c.rates.spamComplaint)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}
