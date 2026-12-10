'use client';

import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, cn } from '@dealflow/ui';
import type { EmailInsightsOverview, InsightInterval, InsightNote } from '@dealflow/types';
import { AlertTriangle, CheckCircle2, Info, Lightbulb, XCircle } from 'lucide-react';
import Link from 'next/link';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { axisTick, ChartCard, tooltipStyle } from '@/components/command-center/chart-card';
import { useT } from '@/lib/i18n';
import { usePreferences } from '@/stores/preferences';
import { BounceTrends, CampaignComparison, DailyActivity, KpiGrid, PerformanceDonuts } from './dashboard';
import { COLORS, num, useInsightParams } from './parts';

const NOTE_ICON = { good: CheckCircle2, warning: AlertTriangle, bad: XCircle, info: Info } as const;
const NOTE_TONE = { good: 'text-success', warning: 'text-warning', bad: 'text-critical', info: 'text-primary' } as const;

export function InsightsOverview({ data, interval, onInterval }: { data: EmailInsightsOverview; interval: InsightInterval; onInterval: (i: InsightInterval) => void }) {
  const t = useT();
  const x = data.totals;

  if (x.total === 0) {
    return (
      <div className="space-y-6">
        <Card>
          <CardContent className="py-12 text-center">
            <p className="font-medium">{t('No emails in this period yet.')}</p>
            <p className="mx-auto mt-1 max-w-xl text-sm text-muted-foreground">
              {t('Every email sent from SampForce (campaigns, one-off emails, sequences and automations) appears here with what happened to it. Emails you write yourself in Outlook or Gmail appear too once that mailbox is connected in Integrations.')}
            </p>
            {data.previous.totals.total > 0 && (
              <p className="mt-2 text-sm text-muted-foreground">{t('The period before held {count} emails.', { count: num(data.previous.totals.total) })}</p>
            )}
          </CardContent>
        </Card>
        <SetupChecklist />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <KpiGrid data={data} />
      <PerformanceDonuts data={data} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{t('Email Performance Analytics')}</h2>
        <div className="flex gap-1" role="group" aria-label={t('Group by')}>
          {(['day', 'week', 'month'] as const).map((i) => (
            <Button key={i} size="sm" variant={interval === i ? 'outline' : 'ghost'} aria-pressed={interval === i} onClick={() => onInterval(i)}>
              {{ day: t('Daily'), week: t('Weekly'), month: t('Monthly') }[i]}
            </Button>
          ))}
        </div>
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <DailyActivity data={data} interval={interval} />
        <BounceTrends data={data} interval={interval} />
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <CampaignComparison campaigns={data.campaigns} />
        <TopCompanies data={data} />
      </div>

      {data.notes.length > 0 && <Notes notes={data.notes} />}

      <Honesty spam={x.spamComplaints} junk={x.junk} uncertain={x.openedUncertain} />
      {data.truncated && <p className="text-xs text-warning">{t('This period holds more than 50,000 emails; the figures cover the newest 50,000. Pick a shorter period for exact totals.')}</p>}
    </div>
  );
}

/** What has to be in place for emails to show up here. */
function SetupChecklist() {
  const t = useT();
  const items = [
    { href: '/app/campaigns', title: t('Send a campaign'), text: t('Campaigns send through your mail server (SMTP) or Outlook, and every email is tracked.') },
    { href: '/app/integrations', title: t('Connect Outlook or Gmail'), text: t('Replies and bounce reports are read from that mailbox, and emails you write there yourself are counted too.') },
    { href: '/app/communication-settings', title: t('Check your sending account'), text: t('Communication Settings holds the SMTP accounts campaigns send from.') },
  ];
  return (
    <ul className="grid gap-3 md:grid-cols-3">
      {items.map((i) => (
        <li key={i.href}>
          <Link href={i.href} className="block h-full rounded-lg border border-border bg-surface p-4 hover:border-primary">
            <span className="block text-sm font-medium text-primary">{i.title}</span>
            <span className="mt-1 block text-xs text-muted-foreground">{i.text}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function TopCompanies({ data }: { data: EmailInsightsOverview }) {
  const t = useT();
  const { set } = useInsightParams();
  const animate = usePreferences((s) => s.appearance.motion !== 'off' && s.appearance.motion !== 'minimal');
  const companies = data.topCompanies.map((c) => ({
    key: c.key,
    name: c.name.length > 22 ? `${c.name.slice(0, 21)}…` : c.name,
    full: c.name,
    opened: c.totals.opened,
    notOpened: Math.max(0, c.totals.sent - c.totals.opened - c.totals.softBounced - c.totals.hardBounced - c.totals.rejected),
    bounced: c.totals.softBounced + c.totals.hardBounced + c.totals.rejected,
  }));
  const open = (key?: string) => key && set({ tab: 'companies', company: key });
  return (
    <ChartCard
      title={t('Companies you email most')}
      description={t('Emails per company: opened, not opened and bounced. Select a bar for the company.')}
      summary={t('Bar chart of the {count} companies you emailed most.', { count: companies.length })}
      filename="email-companies.csv"
      table={{
        caption: t('Companies you email most'),
        header: [t('Company'), t('Opened'), t('Not opened'), t('Bounced')],
        rows: companies.map((c) => [c.full, c.opened, c.notOpened, c.bounced]),
        display: companies.map((c) => [c.full, num(c.opened), num(c.notOpened), num(c.bounced)]),
        numeric: [1, 2, 3],
      }}
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={companies} layout="vertical" margin={{ left: 8, right: 8 }} onClick={(e) => open((e?.activePayload?.[0]?.payload as { key?: string } | undefined)?.key)} className="cursor-pointer">
          <CartesianGrid horizontal={false} stroke="hsl(var(--border))" />
          <XAxis type="number" allowDecimals={false} tick={axisTick} tickLine={false} axisLine={false} />
          <YAxis type="category" dataKey="name" tick={axisTick} tickLine={false} axisLine={false} width={130} />
          <Tooltip contentStyle={tooltipStyle} cursor={{ fill: 'hsl(var(--muted) / 0.5)' }} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Bar dataKey="opened" name={t('Opened')} stackId="a" fill={COLORS.opened} isAnimationActive={animate} />
          <Bar dataKey="notOpened" name={t('Not opened')} stackId="a" fill={COLORS.notOpened} isAnimationActive={animate} />
          <Bar dataKey="bounced" name={t('Bounced')} stackId="a" fill={COLORS.bounced} radius={[0, 4, 4, 0]} isAnimationActive={animate} />
        </BarChart>
      </ResponsiveContainer>
    </ChartCard>
  );
}

export function Notes({ notes }: { notes: InsightNote[] }) {
  const t = useT();
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Lightbulb className="size-4 text-warning" aria-hidden />
          {t('What the numbers say')}
        </CardTitle>
        <CardDescription>{t('Worked out from your own tracking data. No AI is involved.')}</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="grid gap-3 md:grid-cols-2" data-testid="insight-notes">
          {notes.map((n) => {
            const Icon = NOTE_ICON[n.tone];
            return (
              <li key={n.key} className="flex gap-3 rounded-lg border border-border p-3">
                <Icon className={cn('mt-0.5 size-4 shrink-0', NOTE_TONE[n.tone])} aria-hidden />
                <div className="min-w-0">
                  <p className="text-sm font-medium">{n.title}</p>
                  <p className="text-sm text-muted-foreground">{n.detail}</p>
                  {n.link && (
                    <Link href={n.link} className="mt-1 inline-block text-xs font-medium text-primary hover:underline">
                      {t('Show me')}
                    </Link>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}

/** What can and cannot be known, next to the numbers rather than in a help page. */
function Honesty({ spam, junk, uncertain }: { spam: number; junk: number; uncertain: number }) {
  const t = useT();
  return (
    <Card className="bg-muted/30">
      <CardHeader>
        <CardTitle className="text-base">{t('How to read these numbers')}</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="grid gap-3 text-sm md:grid-cols-2">
          <div>
            <dt className="font-medium">{t('Delivered')}</dt>
            <dd className="text-muted-foreground">{t('Counted only with evidence from the receiving side: an open, a click, a reply, an automatic reply or a delivery report. Being accepted by your mail server is not proof of delivery.')}</dd>
          </div>
          <div>
            <dt className="font-medium">{t('Uncertain opens ({count})', { count: num(uncertain) })}</dt>
            <dd className="text-muted-foreground">{t('Apple Mail Privacy Protection and company security scanners open emails automatically. Those opens are shown apart and never counted as opened.')}</dd>
          </div>
          <div>
            <dt className="font-medium">{t('Junk folder ({count})', { count: num(junk) })}</dt>
            <dd className="text-muted-foreground">{t('Gmail, Microsoft 365 and other mail servers do not tell senders which folder an email landed in, so junk placement is only shown when an email provider reports it.')}</dd>
          </div>
          <div>
            <dt className="font-medium">{t('Spam complaints ({count})', { count: num(spam) })}</dt>
            <dd className="text-muted-foreground">{t('A recipient pressing “Report spam”, when the email provider reports it. Deleting an email without opening it cannot be seen by any sender.')}</dd>
          </div>
        </dl>
      </CardContent>
    </Card>
  );
}
