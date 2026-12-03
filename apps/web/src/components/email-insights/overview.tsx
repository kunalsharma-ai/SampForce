'use client';

import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, cn } from '@dealflow/ui';
import type { EmailInsightsOverview, InsightInterval, InsightNote } from '@dealflow/types';
import { AlertTriangle, CheckCircle2, Info, Lightbulb, XCircle } from 'lucide-react';
import Link from 'next/link';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { axisTick, ChartCard, tooltipStyle } from '@/components/command-center/chart-card';
import { useT } from '@/lib/i18n';
import { usePreferences } from '@/stores/preferences';
import { COLORS, Kpi, num, pctText, share, SplitBar, useDateTime, useDeliveryParts, useOpenParts } from './parts';

const NOTE_ICON = { good: CheckCircle2, warning: AlertTriangle, bad: XCircle, info: Info } as const;
const NOTE_TONE = { good: 'text-success', warning: 'text-warning', bad: 'text-critical', info: 'text-primary' } as const;

export function InsightsOverview({ data, interval, onInterval }: { data: EmailInsightsOverview; interval: InsightInterval; onInterval: (i: InsightInterval) => void }) {
  const t = useT();
  const animate = usePreferences((s) => s.appearance.motion !== 'off' && s.appearance.motion !== 'minimal');
  const dt = useDateTime();
  const x = data.totals;
  const r = data.rates;
  const deliveryParts = useDeliveryParts()(x);
  const openParts = useOpenParts()(x);
  const reached = x.delivered + x.acceptedNoEvidence;
  const trend = data.trend.map((p) => ({ ...p, label: dt.day(p.date) }));
  const companies = data.topCompanies.map((c) => ({
    name: c.name.length > 22 ? `${c.name.slice(0, 21)}…` : c.name,
    full: c.name,
    opened: c.totals.opened,
    notOpened: c.totals.sent - c.totals.opened - c.totals.softBounced - c.totals.hardBounced - c.totals.rejected,
    bounced: c.totals.softBounced + c.totals.hardBounced + c.totals.rejected,
  }));

  if (x.total === 0) {
    return (
      <Card>
        <CardContent className="py-12 text-center">
          <p className="font-medium">{t('No emails in this period yet.')}</p>
          <p className="mx-auto mt-1 max-w-lg text-sm text-muted-foreground">
            {t('Every email you send from SampForce (Mail, one-off emails, sequences and automations) appears here with what happened to it.')}
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Kpi testId="kpi-sent" label={t('Emails sent')} value={num(x.sent)} sub={t('{people} at {companies}', { people: t.plural('count.insightPeople', x.people), companies: t.plural('count.insightCompanies', x.companies) })} />
        <Kpi testId="kpi-delivered" label={t('Delivered (confirmed)')} value={pctText(r.deliveredConfirmed)} sub={t('{count} confirmed; {accepted} accepted, no bounce yet', { count: num(x.delivered), accepted: num(x.acceptedNoEvidence) })} tone="good" />
        <Kpi testId="kpi-opened" label={t('Opened')} value={pctText(r.open)} sub={`${t.plural('count.insightEmails', x.opened)} · ${t.plural('count.insightPeople', x.peopleOpened)}`} />
        <Kpi testId="kpi-clicked" label={t('Clicked')} value={pctText(r.click)} sub={t.plural('count.insightEmails', x.clicked)} />
        <Kpi testId="kpi-replied" label={t('Replied')} value={pctText(r.reply)} sub={t.plural('count.insightEmails', x.replied)} tone="good" />
        <Kpi testId="kpi-bounced" label={t('Bounced or rejected')} value={pctText(share(x.softBounced + x.hardBounced + x.rejected, x.sent))} sub={t.plural('count.insightEmails', x.softBounced + x.hardBounced + x.rejected)} tone={x.hardBounced + x.rejected > 0 ? 'bad' : 'default'} />
      </div>
      <p className="text-xs text-muted-foreground">{t('Percentages are of emails sent. Each email is counted once, in one group only.')}</p>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>{t('Delivery')}</CardTitle>
            <CardDescription>{t('What happened to all {count} emails after they left your mailbox.', { count: num(x.total) })}</CardDescription>
          </CardHeader>
          <CardContent>
            <SplitBar parts={deliveryParts} total={x.total} label={t('Delivery')} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>{t('Opens')}</CardTitle>
            <CardDescription>{t('Of the {count} emails that reached someone.', { count: num(reached) })}</CardDescription>
          </CardHeader>
          <CardContent>
            <SplitBar parts={openParts} total={reached} label={t('Opens')} />
          </CardContent>
        </Card>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{t('Trends and companies')}</h2>
        <div className="flex gap-1" role="group" aria-label={t('Group by')}>
          {(['day', 'week', 'month'] as const).map((i) => (
            <Button key={i} size="sm" variant={interval === i ? 'outline' : 'ghost'} aria-pressed={interval === i} onClick={() => onInterval(i)}>
              {{ day: t('Daily'), week: t('Weekly'), month: t('Monthly') }[i]}
            </Button>
          ))}
        </div>
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <ChartCard
          title={t('Email performance over time')}
          description={t('Emails by the day they were sent, and what they led to.')}
          summary={t('Line chart of {count} emails over {periods} periods.', { count: x.sent, periods: trend.length })}
          filename="email-performance.csv"
          table={{
            caption: t('Email performance over time'),
            header: [t('Period starting'), t('Sent'), t('Delivered'), t('Opened'), t('Clicked'), t('Replied'), t('Bounced')],
            rows: trend.map((p) => [p.date, p.sent, p.delivered, p.opened, p.clicked, p.replied, p.bounced]),
            display: trend.map((p) => [p.label, num(p.sent), num(p.delivered), num(p.opened), num(p.clicked), num(p.replied), num(p.bounced)]),
            numeric: [1, 2, 3, 4, 5, 6],
          }}
        >
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={trend} margin={{ left: 0, right: 8, top: 4 }}>
              <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
              <XAxis dataKey="label" tick={axisTick} tickLine={false} axisLine={false} minTickGap={16} />
              <YAxis allowDecimals={false} tick={axisTick} tickLine={false} axisLine={false} width={36} />
              <Tooltip contentStyle={tooltipStyle} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Line type="monotone" dataKey="sent" name={t('Sent')} stroke={COLORS.accepted} strokeWidth={2} dot={false} isAnimationActive={animate} />
              <Line type="monotone" dataKey="opened" name={t('Opened')} stroke={COLORS.opened} strokeWidth={2} dot={false} isAnimationActive={animate} />
              <Line type="monotone" dataKey="replied" name={t('Replied')} stroke={COLORS.replied} strokeWidth={2} dot={false} isAnimationActive={animate} />
              <Line type="monotone" dataKey="bounced" name={t('Bounced')} stroke={COLORS.bounced} strokeWidth={2} dot={false} isAnimationActive={animate} />
            </LineChart>
          </ResponsiveContainer>
        </ChartCard>

        <ChartCard
          title={t('Companies you email most')}
          description={t('Emails per company: opened, not opened and bounced.')}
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
            <BarChart data={companies} layout="vertical" margin={{ left: 8, right: 8 }}>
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
      </div>

      {data.notes.length > 0 && <Notes notes={data.notes} />}

      <Honesty spam={x.spamComplaints} junk={x.junk} uncertain={x.openedUncertain} />
      {data.truncated && <p className="text-xs text-warning">{t('This period holds more than 50,000 emails; the figures cover the newest 50,000. Pick a shorter period for exact totals.')}</p>}
    </div>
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
