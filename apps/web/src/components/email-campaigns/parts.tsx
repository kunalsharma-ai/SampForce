'use client';

import { Badge, cn, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@dealflow/ui';
import type { EmailCampaignEmailRow, EmailCampaignStatus, EmailCampaignBatchRow } from '@dealflow/types';
import { Ban, CalendarClock, CheckCheck, Clock, Hourglass, Loader2, Mail, MailCheck, MailX, PauseCircle, RotateCcw, Send, ShieldAlert, UserX } from 'lucide-react';
import type { ReactNode } from 'react';
import { useT } from '@/lib/i18n';

type Tone = 'neutral' | 'primary' | 'accent' | 'success' | 'warning' | 'critical';

/** A badge with a short explanation on hover and keyboard focus. */
export function TipBadge({ tone, icon, label, tip, testId }: { tone: Tone; icon?: ReactNode; label: string; tip: string; testId?: string }) {
  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={0} className="inline-flex rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={`${label}. ${tip}`} data-testid={testId}>
            <Badge tone={tone} className="whitespace-nowrap">
              {icon}
              {label}
            </Badge>
          </span>
        </TooltipTrigger>
        <TooltipContent>{tip}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

const ic = 'size-3';

/**
 * One email's sending state. SMTP sent and Outlook sent are told apart, and neither is "delivered": delivery,
 * bounces and replies are shown as a separate outcome badge from Email Insights.
 */
export function EmailStatusBadge({ row }: { row: Pick<EmailCampaignEmailRow, 'status' | 'sentVia' | 'skipReason'> }) {
  const t = useT();
  switch (row.status) {
    case 'SENT':
      if (row.sentVia === 'OUTLOOK')
        return <TipBadge testId="badge-outlook-sent" tone="accent" icon={<MailCheck className={ic} />} label={t('Outlook sent')} tip={t('Sent from your Outlook (Microsoft 365) account. Outlook accepted it; delivery is shown separately once there is evidence.')} />;
      if (row.sentVia === 'GMAIL') return <TipBadge testId="badge-gmail-sent" tone="accent" icon={<MailCheck className={ic} />} label={t('Gmail sent')} tip={t('Sent from your Gmail account. Gmail accepted it; delivery is shown separately once there is evidence.')} />;
      return <TipBadge testId="badge-smtp-sent" tone="primary" icon={<Send className={ic} />} label={t('SMTP sent')} tip={t('The SMTP server accepted the email. That is not proof of delivery; delivery, bounces and replies are shown separately.')} />;
    case 'SCHEDULED':
      return <TipBadge testId="badge-scheduled" tone="neutral" icon={<CalendarClock className={ic} />} label={t('Scheduled')} tip={t('Waiting for its planned time, inside the sending hours and limits.')} />;
    case 'DRAFT':
      return <TipBadge tone="neutral" icon={<Mail className={ic} />} label={t('Queued')} tip={t('In the draft. It gets its time when the campaign is launched.')} />;
    case 'PROCESSING':
      return <TipBadge tone="primary" icon={<Loader2 className={cn(ic, 'animate-spin')} />} label={t('Sending')} tip={t('Being handed to the mail server right now.')} />;
    case 'RETRY':
      return <TipBadge testId="badge-retry" tone="warning" icon={<RotateCcw className={ic} />} label={t('Retry')} tip={t('The server was busy or unreachable. It is tried again automatically.')} />;
    case 'FAILED':
      return <TipBadge testId="badge-failed" tone="critical" icon={<MailX className={ic} />} label={t('Failed')} tip={t('Could not be sent. See the reason; you can send it again.')} />;
    case 'PAUSED':
      return <TipBadge tone="warning" icon={<PauseCircle className={ic} />} label={t('Paused')} tip={t('Its campaign or batch is paused.')} />;
    case 'CANCELLED':
      return <TipBadge tone="neutral" icon={<Ban className={ic} />} label={t('Cancelled')} tip={t('Will not be sent.')} />;
    case 'SKIPPED':
      return <TipBadge testId="badge-skipped" tone="neutral" icon={<UserX className={ic} />} label={t('Left out')} tip={row.skipReason ? t.maybe(SKIP[row.skipReason]) : t('Left out of this campaign.')} />;
    case 'REVIEW':
      return <TipBadge tone="warning" icon={<ShieldAlert className={ic} />} label={t('Needs review')} tip={t('Sending was cut off before the server answered, so it is not sent again automatically. Check your Sent folder, then send it again or leave it.')} />;
  }
}

const SKIP: Record<NonNullable<EmailCampaignEmailRow['skipReason']>, string> = {
  no_email: 'No email address',
  invalid_email: 'Email address is invalid',
  bounced_email: 'Email address bounced before',
  unsubscribed: 'Unsubscribed or on the do-not-email list',
  opted_out: 'Opted out of marketing email',
  already_emailed: 'Already in another campaign',
  duplicate_address: 'Same address as someone else here',
};

export function useSkipLabel() {
  const t = useT();
  return (r: keyof typeof SKIP) => t.maybe(SKIP[r]);
}

export function CampaignStatusBadge({ status }: { status: EmailCampaignStatus }) {
  const t = useT();
  const map: Record<EmailCampaignStatus, { tone: Tone; label: string; tip: string; icon: ReactNode }> = {
    DRAFT: { tone: 'neutral', label: t('Draft'), tip: t('Not launched yet. Nothing is sent.'), icon: <Mail className={ic} /> },
    SCHEDULED: { tone: 'primary', label: t('Scheduled'), tip: t('Launched; the first email waits for its time.'), icon: <CalendarClock className={ic} /> },
    RUNNING: { tone: 'success', label: t('Running'), tip: t('Sending one email at a time at the planned pace.'), icon: <Hourglass className={ic} /> },
    PAUSED: { tone: 'warning', label: t('Paused'), tip: t('Nothing is sent until it is resumed.'), icon: <PauseCircle className={ic} /> },
    COMPLETED: { tone: 'success', label: t('Completed'), tip: t('Every email was sent, failed or cancelled.'), icon: <CheckCheck className={ic} /> },
    CANCELLED: { tone: 'neutral', label: t('Cancelled'), tip: t('Stopped. Emails not sent yet were cancelled.'), icon: <Ban className={ic} /> },
  };
  const m = map[status];
  return <TipBadge testId={`campaign-status-${status.toLowerCase()}`} tone={m.tone} icon={m.icon} label={m.label} tip={m.tip} />;
}

export function BatchStateBadge({ state }: { state: EmailCampaignBatchRow['state'] }) {
  const t = useT();
  const map: Record<EmailCampaignBatchRow['state'], { tone: Tone; label: string; tip: string }> = {
    SCHEDULED: { tone: 'neutral', label: t('Waiting'), tip: t('Its first email has not gone yet.') },
    IN_PROGRESS: { tone: 'primary', label: t('Sending'), tip: t('Some of its emails have gone.') },
    DONE: { tone: 'success', label: t('Done'), tip: t('Every email in it was sent, failed or cancelled.') },
    PAUSED: { tone: 'warning', label: t('Paused'), tip: t('This batch waits until it is resumed.') },
    CANCELLED: { tone: 'neutral', label: t('Cancelled'), tip: t('Its unsent emails will not go.') },
  };
  const m = map[state];
  return <TipBadge tone={m.tone} icon={<Clock className={ic} />} label={m.label} tip={m.tip} />;
}

export function useWhen() {
  const fmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const full = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  return {
    short: (iso: string | null | undefined) => (iso ? fmt.format(new Date(iso)) : '—'),
    full: (iso: string | null | undefined) => (iso ? full.format(new Date(iso)) : '—'),
  };
}

/** "2 h 10 min", "3 days". */
export function useDuration() {
  const t = useT();
  return (ms: number) => {
    const min = Math.round(ms / 60_000);
    if (min < 60) return t('{n} min', { n: min });
    if (min < 48 * 60) return t('{h} h {m} min', { h: Math.floor(min / 60), m: min % 60 });
    return t('{n} days', { n: Math.round(min / 1440) });
  };
}

export function Stat({ label, value, tone, sub, testId }: { label: string; value: ReactNode; tone?: 'good' | 'bad' | 'warn' | 'info'; sub?: string; testId?: string }) {
  return (
    <div className="rounded-xl border border-border bg-surface p-4 shadow-sm" data-testid={testId}>
      <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className={cn('mt-1 text-2xl font-semibold tabular-nums', tone === 'good' && 'text-success', tone === 'bad' && 'text-critical', tone === 'warn' && 'text-warning', tone === 'info' && 'text-primary')}>{value}</div>
      {sub && <div className="mt-0.5 text-xs text-muted-foreground">{sub}</div>}
    </div>
  );
}

/** Progress of a campaign: sent, failed and still to go. */
export function ProgressBar({ sent, failed, total }: { sent: number; failed: number; total: number }) {
  const t = useT();
  const pct = (n: number) => `${total ? (n / total) * 100 : 0}%`;
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-muted" role="img" aria-label={t('{sent} of {total} sent, {failed} failed', { sent, total, failed })}>
      <div className="flex h-full">
        <div className="bg-success" style={{ width: pct(sent) }} />
        <div className="bg-critical" style={{ width: pct(failed) }} />
      </div>
    </div>
  );
}
