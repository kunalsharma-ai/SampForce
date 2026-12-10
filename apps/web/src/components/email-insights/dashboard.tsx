'use client';

import { Card, CardContent, CardDescription, CardHeader, CardTitle, cn } from '@dealflow/ui';
import type {
  EmailInsightsOverview,
  InsightCampaignRow,
  InsightInterval,
  InsightTotals,
} from '@dealflow/types';
import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';
import Link from 'next/link';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { axisTick, ChartCard, tooltipStyle } from '@/components/command-center/chart-card';
import { useT } from '@/lib/i18n';
import { usePreferences } from '@/stores/preferences';
import { COLORS, num, pctText, share, useDateTime, useInsightParams } from './parts';

/**
 * Outcome filters a drill-down replaces, so a click shows exactly the records behind the number. Context filters
 * (period, sender, company, campaign, source, subject, search) stay, because the number was counted with them.
 */
const DRILL_KEYS = [
  'status',
  'open',
  'clicked',
  'replied',
  'bounce',
  'delivery',
  'reply',
  'unsubscribed',
  'spam',
  'sort',
  'page',
] as const;

/** Opens the records behind a number: the right tab, with only these filters. */
export function useDrill() {
  const { set } = useInsightParams();
  return (tab: string, filters: Record<string, string> = {}) =>
    set({ ...Object.fromEntries(DRILL_KEYS.map((k) => [k, null])), tab, ...filters });
}

type Tone = 'good' | 'warn' | 'bad' | 'neutral';
const TONE_DOT: Record<Tone, string> = {
  good: 'bg-success',
  warn: 'bg-warning',
  bad: 'bg-critical',
  neutral: 'bg-muted-foreground/40',
};

interface KpiSpec {
  key: string;
  label: string;
  value: number;
  /** Percentage shown under the count, and what it is of. */
  percent: number | null;
  previous: number;
  /** Whether a rise is good news (replies) or bad (bounces). */
  upIsGood: boolean | null;
  tone: Tone;
  help: string;
  onOpen?: () => void;
  href?: string;
}

/** The headline cards: count, share of emails sent, change against the period before, a status dot, and a click to the records. */
export function KpiGrid({ data }: { data: EmailInsightsOverview }) {
  const t = useT();
  const drill = useDrill();
  const x = data.totals;
  const p = data.previous.totals;
  const v = data.verification;
  const of = (n: number) => share(n, x.sent);
  const cards: KpiSpec[] = [
    {
      key: 'sent',
      label: t('Total emails sent'),
      value: x.total,
      percent: null,
      previous: p.total,
      upIsGood: null,
      tone: 'neutral',
      help: t('Every email submitted for sending, one per recipient.'),
      onOpen: () => drill('emails'),
    },
    {
      key: 'delivered',
      label: t('Successfully delivered'),
      value: x.delivered,
      percent: data.rates.deliveredConfirmed,
      previous: p.delivered,
      upIsGood: true,
      tone: x.delivered > 0 ? 'good' : 'neutral',
      help: t(
        'Confirmed by the receiving side. {count} more were accepted by your mail server with no bounce yet.',
        { count: num(x.acceptedNoEvidence) },
      ),
      onOpen: () => drill('emails', { delivery: 'DELIVERED' }),
    },
    {
      key: 'valid',
      label: t('Valid email addresses'),
      value: v.valid,
      percent: share(v.valid, v.recipients),
      previous: -1,
      upIsGood: true,
      tone: v.valid > 0 ? 'good' : 'neutral',
      help: t('Recipients the Email Verifier checked as valid. {count} were never checked.', {
        count: num(v.unchecked),
      }),
      href: '/app/email-verifier',
    },
    {
      key: 'invalid',
      label: t('Invalid emails'),
      value: v.invalid,
      percent: share(v.invalid, v.recipients),
      previous: -1,
      upIsGood: false,
      tone: v.invalid > 0 ? 'bad' : 'good',
      help: t(
        'Recipients the Email Verifier found invalid. {count} more are risky or accept-all.',
        { count: num(v.risky) },
      ),
      href: '/app/email-verifier?status=invalid',
    },
    {
      key: 'opened',
      label: t('Opened emails'),
      value: x.opened,
      percent: data.rates.open,
      previous: p.opened,
      upIsGood: true,
      tone: 'good',
      help: t(
        'Emails with an open that looks like a person. {count} more have only automatic opens.',
        { count: num(x.openedUncertain) },
      ),
      onOpen: () => drill('emails', { open: 'opened' }),
    },
    {
      key: 'unopened',
      label: t('Unopened emails'),
      value: x.notOpened,
      percent: of(x.notOpened),
      previous: p.notOpened,
      upIsGood: false,
      tone: 'neutral',
      help: t(
        'Reached the recipient with tracking on, and no open recorded. Images may be blocked.',
      ),
      onOpen: () => drill('emails', { open: 'not_opened' }),
    },
    {
      key: 'clicked',
      label: t('Clicked emails'),
      value: x.clicked,
      percent: data.rates.click,
      previous: p.clicked,
      upIsGood: true,
      tone: 'good',
      help: t('{count} link clicks in all, by {people}.', {
        count: num(data.clicksTotal),
        people: t.plural('count.insightPeople', x.peopleClicked),
      }),
      onOpen: () => drill('engagement', { clicked: 'yes' }),
    },
    {
      key: 'replied',
      label: t('Client replies'),
      value: x.replied,
      percent: data.rates.reply,
      previous: p.replied,
      upIsGood: true,
      tone: x.replied > 0 ? 'good' : 'neutral',
      help: t('Replies seen in your synced Outlook or Gmail mailbox.'),
      onOpen: () => drill('replies', { reply: 'replied' }),
    },
    {
      key: 'hard',
      label: t('Hard bounces'),
      value: x.hardBounced,
      percent: of(x.hardBounced),
      previous: p.hardBounced,
      upIsGood: false,
      tone: of(x.hardBounced) >= 2 ? 'bad' : x.hardBounced ? 'warn' : 'good',
      help: t(
        'Permanent: the address or domain does not exist. These addresses go on the do-not-email list.',
      ),
      onOpen: () => drill('bounces', { bounce: 'hard' }),
    },
    {
      key: 'soft',
      label: t('Soft bounces'),
      value: x.softBounced,
      percent: of(x.softBounced),
      previous: p.softBounced,
      upIsGood: false,
      tone: x.softBounced ? 'warn' : 'good',
      help: t('Temporary: mailbox full, server busy or delayed.'),
      onOpen: () => drill('bounces', { bounce: 'soft' }),
    },
    {
      key: 'rejected',
      label: t('Rejected emails'),
      value: x.rejected,
      percent: data.rates.rejected,
      previous: p.rejected,
      upIsGood: false,
      tone: x.rejected ? 'bad' : 'good',
      help: t(
        'Refused by your sending server or the receiving server, often for policy or spam reasons.',
      ),
      onOpen: () => drill('bounces', { bounce: 'rejected' }),
    },
    {
      key: 'failed',
      label: t('Failed or suppressed'),
      value: x.failed + x.suppressed,
      percent: null,
      previous: p.failed + p.suppressed,
      upIsGood: false,
      tone: x.failed ? 'bad' : x.suppressed ? 'warn' : 'good',
      help: t(
        '{failed} could not be handed to your mail server; {suppressed} were not sent because the address is on the do-not-email list.',
        { failed: num(x.failed), suppressed: num(x.suppressed) },
      ),
      onOpen: () => drill('bounces', { bounce: x.failed ? 'failed' : 'suppressed' }),
    },
    {
      key: 'spam',
      label: t('Spam complaints'),
      value: x.spamComplaints,
      percent: data.rates.spamComplaint,
      previous: p.spamComplaints,
      upIsGood: false,
      tone: x.spamComplaints ? 'bad' : 'good',
      help: t('Recipients who pressed “Report spam”, when their provider tells you.'),
      onOpen: () => drill('emails', { spam: 'yes' }),
    },
    {
      key: 'unsubscribed',
      label: t('Unsubscribed'),
      value: x.unsubscribed,
      percent: data.rates.unsubscribe,
      previous: p.unsubscribed,
      upIsGood: false,
      tone: x.unsubscribed ? 'warn' : 'good',
      help: t('Recipients who asked not to be emailed again.'),
      onOpen: () => drill('emails', { unsubscribed: 'yes' }),
    },
  ];
  return (
    <section aria-label={t('Key figures')}>
      <div
        className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7"
        data-testid="insight-kpis"
      >
        {cards.map((c) => (
          <KpiCard key={c.key} c={c} />
        ))}
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        {t(
          'Percentages are of emails sent. Each card opens the emails behind it. Arrows compare with the same length of time just before.',
        )}
      </p>
    </section>
  );
}

function KpiCard({ c }: { c: KpiSpec }) {
  const t = useT();
  const delta = c.previous < 0 ? null : c.value - c.previous;
  const good =
    delta === null || delta === 0 || c.upIsGood === null ? null : delta > 0 === c.upIsGood;
  const Arrow = delta === null || delta === 0 ? Minus : delta > 0 ? ArrowUpRight : ArrowDownRight;
  const body = (
    <>
      <div className="flex items-start justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">{c.label}</span>
        <span aria-hidden className={cn('mt-1 size-2 shrink-0 rounded-full', TONE_DOT[c.tone])} />
      </div>
      <div className="mt-1 flex items-baseline gap-2">
        <span className="text-2xl font-semibold tabular-nums">{num(c.value)}</span>
        {c.percent !== null && (
          <span className="text-sm tabular-nums text-muted-foreground">{pctText(c.percent)}</span>
        )}
      </div>
      {delta !== null && (
        <div
          className={cn(
            'mt-1 flex items-center gap-1 text-xs',
            good === true && 'text-success',
            good === false && 'text-critical',
            good === null && 'text-muted-foreground',
          )}
        >
          <Arrow className="size-3" aria-hidden />
          <span className="tabular-nums">
            {t('{change} vs previous period', { change: `${delta > 0 ? '+' : ''}${num(delta)}` })}
          </span>
        </div>
      )}
      <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-muted-foreground">{c.help}</p>
    </>
  );
  const cls =
    'block h-full rounded-lg border border-border bg-surface p-3 text-start transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
  if (c.href) {
    return (
      <Link href={c.href} className={cls} data-testid={`kpi-${c.key}`}>
        {body}
      </Link>
    );
  }
  return (
    <button type="button" className={cls} onClick={c.onOpen} data-testid={`kpi-${c.key}`}>
      {body}
    </button>
  );
}

interface Slice {
  key: string;
  label: string;
  value: number;
  color: string;
  open: () => void;
}

/** A donut whose every slice opens the emails in it. */
function Donut({
  title,
  description,
  slices,
  center,
  centerLabel,
  facts,
  testId,
}: {
  title: string;
  description: string;
  slices: Slice[];
  center: string;
  centerLabel: string;
  facts?: [string, string][];
  testId: string;
}) {
  const t = useT();
  const animate = usePreferences(
    (s) => s.appearance.motion !== 'off' && s.appearance.motion !== 'minimal',
  );
  const shown = slices.filter((s) => s.value > 0);
  const total = slices.reduce((n, s) => n + s.value, 0);
  return (
    <Card className="flex flex-col" data-testid={testId}>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-3">
        <div
          className="relative mx-auto h-40 w-40"
          role="img"
          aria-label={`${title}: ${slices.map((s) => `${s.label} ${s.value}`).join(', ')}`}
        >
          {total > 0 ? (
            // The slices repeat the list below, which is what screen readers and keyboards use.
            <div aria-hidden className="size-full">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    rootTabIndex={-1}
                    data={shown}
                    dataKey="value"
                    nameKey="label"
                    innerRadius="62%"
                    outerRadius="100%"
                    paddingAngle={shown.length > 1 ? 2 : 0}
                    stroke="none"
                    isAnimationActive={animate}
                    onClick={(d: { payload?: Slice }) => d.payload?.open()}
                    className="cursor-pointer"
                  >
                    {shown.map((s) => (
                      <Cell key={s.key} fill={s.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={tooltipStyle}
                    formatter={(value: number, name: string) => [
                      `${num(value)} (${pctText(share(value, total))})`,
                      name,
                    ]}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="size-full rounded-full border-[14px] border-muted" />
          )}
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
            <span className="text-xl font-semibold tabular-nums">{center}</span>
            <span className="text-[11px] text-muted-foreground">{centerLabel}</span>
          </div>
        </div>
        <ul className="space-y-1 text-xs">
          {slices.map((s) => (
            <li key={s.key}>
              <button
                type="button"
                className="flex w-full items-center gap-2 rounded px-1 py-0.5 text-start hover:bg-muted/60 disabled:opacity-50"
                onClick={s.open}
                disabled={!s.value}
                title={t('Show the {count} emails: {label}', { count: s.value, label: s.label })}
              >
                <span
                  aria-hidden
                  className="inline-block size-2.5 shrink-0 rounded-full"
                  style={{ background: s.color }}
                />
                <span className="flex-1 truncate">{s.label}</span>
                <span className="font-medium tabular-nums">{num(s.value)}</span>
                <span className="w-12 text-end tabular-nums text-muted-foreground">
                  {pctText(share(s.value, total))}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {facts && (
          <dl className="mt-auto grid grid-cols-2 gap-2 border-t border-border pt-2 text-xs">
            {facts.map(([k, v]) => (
              <div key={k}>
                <dt className="text-muted-foreground">{k}</dt>
                <dd className="font-semibold tabular-nums">{v}</dd>
              </div>
            ))}
          </dl>
        )}
      </CardContent>
    </Card>
  );
}

/** Delivery, open, click and reply performance as four donuts. */
export function PerformanceDonuts({ data }: { data: EmailInsightsOverview }) {
  const t = useT();
  const drill = useDrill();
  const x: InsightTotals = data.totals;
  const reached = x.delivered + x.acceptedNoEvidence;
  const notClicked = Math.max(0, reached - x.clicked);
  const noReply = Math.max(0, x.sent - x.replied);
  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
      <Donut
        testId="donut-delivery"
        title={t('Email delivery performance')}
        description={t('What happened to all {count} emails.', { count: num(x.total) })}
        center={pctText(share(reached, x.total))}
        centerLabel={t('reached')}
        slices={[
          {
            key: 'delivered',
            label: t('Delivered (confirmed)'),
            value: x.delivered,
            color: COLORS.delivered,
            open: () => drill('emails', { delivery: 'DELIVERED' }),
          },
          {
            key: 'accepted',
            label: t('Accepted, no bounce yet'),
            value: x.acceptedNoEvidence,
            color: COLORS.accepted,
            open: () => drill('emails', { delivery: 'SENT' }),
          },
          {
            key: 'soft',
            label: t('Soft bounced'),
            value: x.softBounced,
            color: COLORS.soft,
            open: () => drill('bounces', { bounce: 'soft' }),
          },
          {
            key: 'hard',
            label: t('Hard bounced'),
            value: x.hardBounced,
            color: COLORS.hard,
            open: () => drill('bounces', { bounce: 'hard' }),
          },
          {
            key: 'rejected',
            label: t('Rejected'),
            value: x.rejected,
            color: COLORS.rejected,
            open: () => drill('bounces', { bounce: 'rejected' }),
          },
          {
            key: 'failed',
            label: t('Failed'),
            value: x.failed,
            color: COLORS.failed,
            open: () => drill('bounces', { bounce: 'failed' }),
          },
          {
            key: 'suppressed',
            label: t('Suppressed'),
            value: x.suppressed,
            color: COLORS.suppressed,
            open: () => drill('bounces', { bounce: 'suppressed' }),
          },
          ...(x.pending
            ? [
                {
                  key: 'pending',
                  label: t('Pending'),
                  value: x.pending,
                  color: COLORS.pending,
                  open: () => drill('emails', { delivery: 'PENDING' }),
                },
              ]
            : []),
        ]}
      />
      <Donut
        testId="donut-opens"
        title={t('Email open performance')}
        description={t('Of the {count} emails that reached someone.', { count: num(reached) })}
        center={pctText(data.rates.open)}
        centerLabel={t('opened')}
        slices={[
          {
            key: 'opened',
            label: t('Opened'),
            value: x.opened,
            color: COLORS.opened,
            open: () => drill('engagement', { open: 'opened' }),
          },
          {
            key: 'uncertain',
            label: t('Automatic opens only'),
            value: x.openedUncertain,
            color: COLORS.uncertain,
            open: () => drill('engagement', { open: 'uncertain' }),
          },
          {
            key: 'not',
            label: t('Not recorded as opened'),
            value: x.notOpened,
            color: COLORS.notOpened,
            open: () => drill('emails', { open: 'not_opened' }),
          },
          {
            key: 'unknown',
            label: t('Cannot be tracked'),
            value: x.openUnknown,
            color: COLORS.unknown,
            open: () => drill('emails', { open: 'not_tracked' }),
          },
        ]}
        facts={[
          [t('Recorded opens'), num(data.opensTotal)],
          [t('People who opened'), num(x.peopleOpened)],
        ]}
      />
      <Donut
        testId="donut-clicks"
        title={t('Email click performance')}
        description={t('Of the {count} emails that reached someone.', { count: num(reached) })}
        center={pctText(data.rates.click)}
        centerLabel={t('click-through')}
        slices={[
          {
            key: 'clicked',
            label: t('Clicked'),
            value: x.clicked,
            color: COLORS.clicked,
            open: () => drill('engagement', { clicked: 'yes' }),
          },
          {
            key: 'not',
            label: t('No click recorded'),
            value: notClicked,
            color: COLORS.notOpened,
            open: () => drill('emails', { clicked: 'no' }),
          },
        ]}
        facts={[
          [t('Unique clickers'), num(x.peopleClicked)],
          [t('Total link clicks'), num(data.clicksTotal)],
        ]}
      />
      <Donut
        testId="donut-replies"
        title={t('Email reply performance')}
        description={t('Of the {count} emails sent.', { count: num(x.sent) })}
        center={pctText(data.rates.reply)}
        centerLabel={t('reply rate')}
        slices={[
          {
            key: 'replied',
            label: t('Replies received'),
            value: x.replied,
            color: COLORS.replied,
            open: () => drill('replies', { reply: 'replied' }),
          },
          {
            key: 'none',
            label: t('No reply recorded'),
            value: noReply,
            color: COLORS.notOpened,
            open: () => drill('replies', { reply: 'not_replied' }),
          },
        ]}
        facts={[
          [t('People who replied'), num(x.peopleReplied)],
          [t('Emails sent'), num(x.sent)],
        ]}
      />
    </div>
  );
}

/** The days a chart point stands for, for its drill-down. */
function rangeOfPoint(date: string, interval: InsightInterval): { from: string; to: string } {
  if (interval === 'day') return { from: date, to: date };
  const d = new Date(`${date}T12:00:00Z`);
  if (interval === 'week') d.setUTCDate(d.getUTCDate() + 6);
  else d.setUTCMonth(d.getUTCMonth() + 1, 0);
  return { from: date, to: d.toISOString().slice(0, 10) };
}

export function DailyActivity({
  data,
  interval,
}: {
  data: EmailInsightsOverview;
  interval: InsightInterval;
}) {
  const t = useT();
  const dt = useDateTime();
  const drill = useDrill();
  const animate = usePreferences(
    (s) => s.appearance.motion !== 'off' && s.appearance.motion !== 'minimal',
  );
  const trend = data.trend.map((p) => ({ ...p, label: dt.day(p.date) }));
  return (
    <ChartCard
      title={
        interval === 'day'
          ? t('Daily email activity')
          : interval === 'week'
            ? t('Weekly email activity')
            : t('Monthly email activity')
      }
      description={t(
        'Sent, delivered, opened, bounced and replied. Select a point for that day’s emails.',
      )}
      summary={t('Line chart of {count} emails over {periods} periods.', {
        count: data.totals.sent,
        periods: trend.length,
      })}
      filename="email-activity.csv"
      table={{
        caption: t('Daily email activity'),
        header: [
          t('Period starting'),
          t('Sent'),
          t('Delivered'),
          t('Opened'),
          t('Bounced'),
          t('Replied'),
        ],
        rows: trend.map((p) => [p.date, p.sent, p.delivered, p.opened, p.bounced, p.replied]),
        display: trend.map((p) => [
          p.label,
          num(p.sent),
          num(p.delivered),
          num(p.opened),
          num(p.bounced),
          num(p.replied),
        ]),
        numeric: [1, 2, 3, 4, 5],
      }}
    >
      <ResponsiveContainer width="100%" height="100%">
        <LineChart
          data={trend}
          margin={{ left: 0, right: 8, top: 4 }}
          onClick={(e) => {
            const d = (e?.activePayload?.[0]?.payload as { date?: string } | undefined)?.date;
            if (d) drill('emails', rangeOfPoint(d, interval));
          }}
          className="cursor-pointer"
        >
          <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
          <XAxis
            dataKey="label"
            tick={axisTick}
            tickLine={false}
            axisLine={false}
            minTickGap={16}
          />
          <YAxis
            allowDecimals={false}
            tick={axisTick}
            tickLine={false}
            axisLine={false}
            width={36}
          />
          <Tooltip contentStyle={tooltipStyle} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Line
            type="monotone"
            dataKey="sent"
            name={t('Sent')}
            stroke={COLORS.accepted}
            strokeWidth={2}
            dot={trend.length < 20}
            activeDot={{ r: 5 }}
            isAnimationActive={animate}
          />
          <Line
            type="monotone"
            dataKey="delivered"
            name={t('Delivered')}
            stroke={COLORS.delivered}
            strokeWidth={2}
            dot={trend.length < 20}
            activeDot={{ r: 5 }}
            isAnimationActive={animate}
          />
          <Line
            type="monotone"
            dataKey="opened"
            name={t('Opened')}
            stroke={COLORS.opened}
            strokeWidth={2}
            dot={trend.length < 20}
            activeDot={{ r: 5 }}
            isAnimationActive={animate}
          />
          <Line
            type="monotone"
            dataKey="bounced"
            name={t('Bounced')}
            stroke={COLORS.bounced}
            strokeWidth={2}
            dot={trend.length < 20}
            activeDot={{ r: 5 }}
            isAnimationActive={animate}
          />
          <Line
            type="monotone"
            dataKey="replied"
            name={t('Replied')}
            stroke={COLORS.replied}
            strokeDasharray="4 3"
            strokeWidth={2}
            dot={trend.length < 20}
            activeDot={{ r: 5 }}
            isAnimationActive={animate}
          />
        </LineChart>
      </ResponsiveContainer>
    </ChartCard>
  );
}

export function BounceTrends({
  data,
  interval,
}: {
  data: EmailInsightsOverview;
  interval: InsightInterval;
}) {
  const t = useT();
  const dt = useDateTime();
  const drill = useDrill();
  const animate = usePreferences(
    (s) => s.appearance.motion !== 'off' && s.appearance.motion !== 'minimal',
  );
  const trend = data.trend.map((p) => ({ ...p, label: dt.day(p.date) }));
  const any = trend.some((p) => p.hardBounced + p.softBounced + p.rejected + p.failed > 0);
  return (
    <ChartCard
      title={t('Bounce and rejection trends')}
      description={t(
        'Hard and soft bounces, rejections and send failures. Select a bar for those emails.',
      )}
      summary={t('Stacked bar chart of bounces over {periods} periods.', { periods: trend.length })}
      filename="email-bounces.csv"
      empty={any ? null : t('No bounces, rejections or failures in this period.')}
      table={{
        caption: t('Bounce and rejection trends'),
        header: [
          t('Period starting'),
          t('Hard bounced'),
          t('Soft bounced'),
          t('Rejected'),
          t('Failed'),
        ],
        rows: trend.map((p) => [p.date, p.hardBounced, p.softBounced, p.rejected, p.failed]),
        display: trend.map((p) => [
          p.label,
          num(p.hardBounced),
          num(p.softBounced),
          num(p.rejected),
          num(p.failed),
        ]),
        numeric: [1, 2, 3, 4],
      }}
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={trend}
          margin={{ left: 0, right: 8, top: 4 }}
          onClick={(e) => {
            const d = (e?.activePayload?.[0]?.payload as { date?: string } | undefined)?.date;
            if (d) drill('bounces', { bounce: 'problem', ...rangeOfPoint(d, interval) });
          }}
          className="cursor-pointer"
        >
          <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
          <XAxis
            dataKey="label"
            tick={axisTick}
            tickLine={false}
            axisLine={false}
            minTickGap={16}
          />
          <YAxis
            allowDecimals={false}
            tick={axisTick}
            tickLine={false}
            axisLine={false}
            width={36}
          />
          <Tooltip contentStyle={tooltipStyle} cursor={{ fill: 'hsl(var(--muted) / 0.5)' }} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Bar
            dataKey="hardBounced"
            name={t('Hard bounced')}
            stackId="b"
            fill={COLORS.hard}
            isAnimationActive={animate}
          />
          <Bar
            dataKey="softBounced"
            name={t('Soft bounced')}
            stackId="b"
            fill={COLORS.soft}
            isAnimationActive={animate}
          />
          <Bar
            dataKey="rejected"
            name={t('Rejected')}
            stackId="b"
            fill={COLORS.rejected}
            isAnimationActive={animate}
          />
          <Bar
            dataKey="failed"
            name={t('Failed')}
            stackId="b"
            fill={COLORS.failed}
            radius={[4, 4, 0, 0]}
            isAnimationActive={animate}
          />
        </BarChart>
      </ResponsiveContainer>
    </ChartCard>
  );
}

/** Campaigns side by side on the six rates of the brief. */
export function CampaignComparison({
  campaigns,
  title,
}: {
  campaigns: InsightCampaignRow[];
  title?: string;
}) {
  const t = useT();
  const drill = useDrill();
  const animate = usePreferences(
    (s) => s.appearance.motion !== 'off' && s.appearance.motion !== 'minimal',
  );
  const rows = campaigns
    .filter((c) => c.totals.sent > 0)
    .slice(0, 8)
    .map((c) => ({
      key: c.key,
      name: c.name.length > 18 ? `${c.name.slice(0, 17)}…` : c.name,
      full: c.name,
      delivery: c.rates.notBounced,
      open: c.rates.open,
      click: c.rates.click,
      reply: c.rates.reply,
      bounce: Math.round((c.rates.bounce + c.rates.rejected) * 10) / 10,
      complaint: c.rates.spamComplaint,
      sent: c.totals.sent,
    }));
  const series: [keyof (typeof rows)[number], string, string][] = [
    ['delivery', t('Delivery rate'), COLORS.delivered],
    ['open', t('Open rate'), COLORS.opened],
    ['click', t('Click-through rate'), COLORS.clicked],
    ['reply', t('Reply rate'), COLORS.replied],
    ['bounce', t('Bounce rate'), COLORS.hard],
    ['complaint', t('Spam complaint rate'), COLORS.rejected],
  ];
  return (
    <ChartCard
      title={title ?? t('Campaign performance comparison')}
      description={t(
        'Delivery, open, click-through, reply, bounce and complaint rates (% of sent). Select a campaign for its report.',
      )}
      summary={t('Bar chart comparing {count} campaigns.', { count: rows.length })}
      filename="campaign-comparison.csv"
      empty={rows.length ? null : t('No campaigns in this period.')}
      table={{
        caption: t('Campaign performance comparison'),
        header: [t('Campaign'), t('Sent'), ...series.map((s) => s[1])],
        rows: rows.map((r) => [r.full, r.sent, ...series.map((s) => r[s[0]] as number)]),
        display: rows.map((r) => [
          r.full,
          num(r.sent),
          ...series.map((s) => pctText(r[s[0]] as number)),
        ]),
        numeric: [1, 2, 3, 4, 5, 6, 7],
      }}
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={rows}
          margin={{ left: 0, right: 8, top: 4 }}
          onClick={(e) => {
            const k = (e?.activePayload?.[0]?.payload as { key?: string } | undefined)?.key;
            if (k) drill('campaigns', { campaign: k });
          }}
          className="cursor-pointer"
        >
          <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
          <XAxis dataKey="name" tick={axisTick} tickLine={false} axisLine={false} interval={0} />
          <YAxis
            unit="%"
            tick={axisTick}
            tickLine={false}
            axisLine={false}
            width={40}
            domain={[0, 100]}
          />
          <Tooltip
            contentStyle={tooltipStyle}
            cursor={{ fill: 'hsl(var(--muted) / 0.5)' }}
            formatter={(v: number) => pctText(v)}
          />
          <Legend wrapperStyle={{ fontSize: 11 }} />
          {series.map(([k, label, color]) => (
            <Bar key={k} dataKey={k} name={label} fill={color} isAnimationActive={animate} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </ChartCard>
  );
}
