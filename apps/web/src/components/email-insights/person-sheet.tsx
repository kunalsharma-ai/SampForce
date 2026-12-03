'use client';

import { Badge, cn, Dialog, DialogContent, DialogDescription, DialogTitle, Skeleton } from '@dealflow/ui';
import {
  DELIVERY_EVIDENCE_LABELS,
  EVENT_CERTAINTY_LABELS,
  EVENT_SOURCE_LABELS,
  TRACKED_EVENT_LABELS,
  UNCERTAIN_REASON_LABELS,
  type InsightPersonDetail,
  type TrackedEmailEventRow,
  type TrackedEventType,
  type UncertainReason,
} from '@dealflow/types';
import { useQuery } from '@tanstack/react-query';
import {
  AlertOctagon,
  Ban,
  CheckCheck,
  Clock,
  Eye,
  HelpCircle,
  type LucideIcon,
  MailCheck,
  MailWarning,
  MousePointerClick,
  Reply,
  Send,
  ShieldAlert,
  UserMinus,
} from 'lucide-react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { num, pctText, share, StatusBadge, useDateTime, useInsightParams } from './parts';

const EVENT_ICON: Record<TrackedEventType, LucideIcon> = {
  queued: Clock,
  sent: Send,
  accepted: MailCheck,
  delivered: CheckCheck,
  deferred: Clock,
  soft_bounce: MailWarning,
  hard_bounce: AlertOctagon,
  rejected: Ban,
  failed: AlertOctagon,
  opened: Eye,
  clicked: MousePointerClick,
  replied: Reply,
  auto_reply: Reply,
  unsubscribed: UserMinus,
  spam_complaint: ShieldAlert,
  junk: ShieldAlert,
};
const BAD = new Set<TrackedEventType>(['soft_bounce', 'hard_bounce', 'rejected', 'failed', 'spam_complaint', 'junk', 'unsubscribed']);

/** One person's full email history: every email to them and every event, with date, time and time zone. */
export function PersonSheet() {
  const t = useT();
  const { get, set } = useInsightParams();
  const address = get('person');
  const focus = get('email');
  const person = useQuery({
    queryKey: ['email-insights', 'person', address],
    queryFn: () => api<InsightPersonDetail>(`/email-insights/person?address=${encodeURIComponent(address)}`),
    enabled: !!address,
    refetchInterval: 30_000,
  });
  return (
    <Dialog open={!!address} onOpenChange={(open) => !open && set({ person: null, email: null })}>
      <DialogContent side="right" className="w-full max-w-xl overflow-y-auto p-0 sm:max-w-xl">
        {!person.data ? (
          <div className="space-y-3 p-6">
            <DialogTitle>{address}</DialogTitle>
            <DialogDescription className="sr-only">{t('Email history')}</DialogDescription>
            {person.isError ? <p className="text-sm text-muted-foreground">{t('No emails to this address yet.')}</p> : <Skeleton className="h-64" />}
          </div>
        ) : (
          <PersonBody p={person.data} focus={focus} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function PersonBody({ p, focus }: { p: InsightPersonDetail; focus: string }) {
  const t = useT();
  const dt = useDateTime();
  const { set } = useInsightParams();
  const x = p.totals;
  const record = p.contactId ? `/app/contacts/${p.contactId}` : p.leadId ? `/app/leads/${p.leadId}` : null;
  return (
    <div data-testid="insight-person">
      <div className="border-b border-border p-6 pe-12">
        <DialogTitle className="text-lg font-semibold">{p.name ?? p.address}</DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">
          {[p.designation, p.companyName, p.name ? p.address : null].filter(Boolean).join(' · ')}
        </DialogDescription>
        <div className="mt-3 flex flex-wrap gap-2 text-xs">
          {p.companyKey && (
            <button type="button" className="text-primary hover:underline" onClick={() => set({ tab: 'companies', company: p.companyKey, person: null, email: null })}>
              {t('All of {company}', { company: p.companyName ?? '' })}
            </button>
          )}
          {record && (
            <Link href={record} className="text-primary hover:underline">
              {t('Open their record')}
            </Link>
          )}
        </div>
        <dl className="mt-4 grid grid-cols-4 gap-2 text-center">
          {[
            [t('Emails'), num(x.total)],
            [t('Opened'), pctText(share(x.opened, x.sent))],
            [t('Clicked'), num(x.clicked)],
            [t('Replied'), num(x.replied)],
          ].map(([label, value]) => (
            <div key={label} className="rounded-md bg-muted/50 p-2">
              <dt className="text-[11px] text-muted-foreground">{label}</dt>
              <dd className="font-semibold tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      </div>

      <section className="border-b border-border p-6">
        <h3 className="mb-3 text-sm font-semibold">{t('Emails to {name}', { name: p.name ?? p.address })}</h3>
        <ul className="space-y-2">
          {p.emails.map((e) => (
            <li key={e.id} className={cn('rounded-lg border border-border p-3', focus === e.id && 'border-primary ring-1 ring-primary/40')}>
              <div className="flex items-start justify-between gap-2">
                <p className="min-w-0 text-sm font-medium">{e.subject}</p>
                <StatusBadge status={e.status} />
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {t('Sent {when} by {sender}', { when: dt.full(e.sentAt ?? e.queuedAt), sender: e.senderName ?? e.senderAddress })}
                {(e.campaignName ?? e.sequenceName) ? ` · ${e.campaignName ?? e.sequenceName}` : ''}
              </p>
              {e.deliveryEvidence && <p className="mt-1 text-xs text-muted-foreground">{t.maybe(DELIVERY_EVIDENCE_LABELS[e.deliveryEvidence])}</p>}
              {e.sharedTracking && <p className="mt-1 text-xs text-warning">{t('Sent to several people at once, so opens cannot be put down to one of them.')}</p>}
              {e.bounceReason && <p className="mt-1 text-xs text-critical">{e.bounceReason}</p>}
            </li>
          ))}
        </ul>
      </section>

      <section className="p-6">
        <h3 className="mb-3 text-sm font-semibold">{t('Timeline')}</h3>
        <ol className="relative space-y-4 border-s border-border ps-5" data-testid="insight-timeline">
          {p.timeline.map((ev) => (
            <TimelineItem key={ev.id} ev={ev} subject={ev.subject} highlight={focus === ev.emailId} />
          ))}
        </ol>
      </section>
    </div>
  );
}

function TimelineItem({ ev, subject, highlight }: { ev: TrackedEmailEventRow; subject: string; highlight: boolean }) {
  const t = useT();
  const dt = useDateTime();
  const Icon = EVENT_ICON[ev.type] ?? HelpCircle;
  const uncertain = ev.certainty === 'uncertain';
  return (
    <li className={cn('relative', highlight ? '' : 'opacity-90')}>
      <span className={cn('absolute -start-[1.95rem] flex size-6 items-center justify-center rounded-full border bg-surface', BAD.has(ev.type) ? 'border-critical/40 text-critical' : uncertain ? 'border-warning/40 text-warning' : 'border-border text-primary')}>
        <Icon className="size-3.5" aria-hidden />
      </span>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">{t.maybe(TRACKED_EVENT_LABELS[ev.type])}</span>
        <Badge tone={uncertain ? 'warning' : ev.certainty === 'verified' ? 'success' : 'primary'}>{t.maybe(EVENT_CERTAINTY_LABELS[ev.certainty])}</Badge>
      </div>
      <time dateTime={ev.at} className="block text-xs tabular-nums text-muted-foreground">
        {dt.full(ev.at)}
      </time>
      <p className="text-xs text-muted-foreground">
        {subject} · {t.maybe(EVENT_SOURCE_LABELS[ev.source])}
      </p>
      {uncertain && ev.reason && ev.reason in UNCERTAIN_REASON_LABELS && <p className="text-xs text-warning">{t.maybe(UNCERTAIN_REASON_LABELS[ev.reason as UncertainReason])}</p>}
      {ev.detail && <p className="text-xs text-muted-foreground">{ev.detail}</p>}
      {ev.url && <p className="truncate text-xs text-muted-foreground">{ev.url}</p>}
    </li>
  );
}
