'use client';

import { Card, CardContent, CardHeader, CardTitle, cn } from '@dealflow/ui';
import type { EmailCampaignRow } from '@dealflow/types';
import { BarChart3, CalendarClock, CircleAlert, Inbox, LayoutDashboard, Layers, ListChecks, PlusCircle, Repeat, Send, Server, Settings2, Target } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { CampaignsWorkspace as AttributionWorkspace } from '@/app/app/campaigns/campaigns-workspace';
import { FirstEmailPending } from '@/components/crm/first-email-pending';
import { useCampaign, useCampaignActions, useCampaignList, useCampaignOverview } from '@/lib/email-campaigns';
import { useT } from '@/lib/i18n';
import { BatchCard } from './campaign-detail';
import { CampaignDashboard } from './dashboard';
import { CampaignEmails } from './emails-table';
import { CampaignStatusBadge } from './parts';
import { CampaignList, CampaignSettingsPanel, CreateButton, SendersPanel } from './sections';
import { CampaignWizard } from './wizard';

const VIEWS = [
  { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { key: 'create', label: 'Create', icon: PlusCircle },
  { key: 'all', label: 'All campaigns', icon: ListChecks },
  { key: 'batches', label: 'Email batches', icon: Layers },
  { key: 'scheduled', label: 'Scheduled', icon: CalendarClock },
  { key: 'fresh', label: 'Fresh pending', icon: Inbox },
  { key: 'sent', label: 'Sent', icon: Send },
  { key: 'failed', label: 'Failed', icon: CircleAlert },
  { key: 'follow-up', label: 'Follow-up automation', icon: Repeat },
  { key: 'analytics', label: 'Analytics', icon: BarChart3 },
  { key: 'settings', label: 'Settings', icon: Settings2 },
  { key: 'senders', label: 'SMTP & Outlook', icon: Server },
  { key: 'attribution', label: 'Attribution', icon: Target },
] as const;
type View = (typeof VIEWS)[number]['key'];

/** The Campaign section (ADR 0132): one place for batched email campaigns, with a submenu for each part. */
export function EmailCampaignsWorkspace() {
  const t = useT();
  const params = useSearchParams();
  const router = useRouter();
  const v = params.get('view');
  const view: View = VIEWS.some((x) => x.key === v) ? (v as View) : 'dashboard';
  const list = useCampaignList();
  const overview = useCampaignOverview();
  const campaigns = list.data ?? [];

  return (
    <div className="grid gap-5 lg:grid-cols-[200px_1fr]">
      <nav aria-label={t('Campaign sections')} className="lg:sticky lg:top-4 lg:self-start">
        <ul className="flex gap-1 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible">
          {VIEWS.map((x) => {
            const Icon = x.icon;
            return (
              <li key={x.key}>
                <button
                  type="button"
                  onClick={() => router.replace(`/app/campaigns?view=${x.key}`, { scroll: false })}
                  aria-current={view === x.key ? 'page' : undefined}
                  className={cn('flex w-full items-center gap-2 whitespace-nowrap rounded-lg px-3 py-2 text-sm transition-colors', view === x.key ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:bg-muted hover:text-foreground')}
                >
                  <Icon className="size-4" /> {t.maybe(x.label)}
                </button>
              </li>
            );
          })}
        </ul>
      </nav>
      <div className="min-w-0 space-y-4">
        {view !== 'create' && view !== 'dashboard' && (
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">{t.maybe(VIEWS.find((x) => x.key === view)!.label)}</h2>
            {view !== 'attribution' && <CreateButton />}
          </div>
        )}
        {view === 'dashboard' && (
          <>
            <div className="flex justify-end">
              <CreateButton />
            </div>
            <CampaignDashboard data={overview.data} campaigns={campaigns} />
          </>
        )}
        {view === 'create' && <CampaignWizard />}
        {view === 'all' && <CampaignList campaigns={campaigns} />}
        {view === 'batches' && <BatchesView campaigns={campaigns} />}
        {view === 'scheduled' && (
          <>
            <CampaignList campaigns={campaigns} statuses={['SCHEDULED', 'RUNNING', 'PAUSED']} emptyText={t('No campaign is waiting to send.')} />
            <CampaignEmails view="scheduled" emptyText={t('No emails are scheduled.')} />
          </>
        )}
        {view === 'fresh' && (
          <>
            <p className="text-sm text-muted-foreground">{t('People whose first email has not gone yet. Add them to a campaign, or send by hand from Outlook: SampForce finds it in Sent Items and moves them on.')}</p>
            <FirstEmailPending scope="mine" />
          </>
        )}
        {view === 'sent' && <CampaignEmails view="sent" emptyText={t('No campaign email has been sent yet.')} />}
        {view === 'failed' && <CampaignEmails view="failed" emptyText={t('No failed emails. Good.')} />}
        {view === 'follow-up' && <FollowUpView />}
        {view === 'analytics' && <AnalyticsView campaigns={campaigns} />}
        {view === 'settings' && <CampaignSettingsPanel />}
        {view === 'senders' && <SendersPanel />}
        {view === 'attribution' && <AttributionWorkspace />}
      </div>
    </div>
  );
}

function BatchesView({ campaigns }: { campaigns: EmailCampaignRow[] }) {
  const t = useT();
  const live = campaigns.filter((c) => c.status === 'RUNNING' || c.status === 'SCHEDULED' || c.status === 'PAUSED');
  if (!live.length) return <Card className="p-10 text-center text-sm text-muted-foreground">{t('No campaign is sending right now, so there are no batches to show.')}</Card>;
  return (
    <div className="space-y-6">
      {live.map((c) => (
        <CampaignBatches key={c.id} id={c.id} />
      ))}
    </div>
  );
}

function CampaignBatches({ id }: { id: string }) {
  const q = useCampaign(id);
  const actions = useCampaignActions();
  const c = q.data;
  if (!c) return null;
  return (
    <section>
      <div className="mb-2 flex items-center gap-2">
        <Link href={`/app/campaigns/${c.id}`} className="font-medium hover:underline">
          {c.name}
        </Link>
        <CampaignStatusBadge status={c.status} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {c.batches.map((b) => (
          <BatchCard key={b.no} c={c} b={b} active={false} onView={() => window.location.assign(`/app/campaigns/${c.id}`)} onAction={(action) => actions.batch.mutate({ id: c.id, batchNo: b.no, action })} />
        ))}
      </div>
    </section>
  );
}

function FollowUpView() {
  const t = useT();
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t('After the first email')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <p>{t('Every campaign email counts as the first email. When the follow-up period passes without a reply, follow-up 1 is created for the owner automatically.')}</p>
          <Link href="/app/follow-ups" className="text-primary underline">
            {t('Open Follow-ups')}
          </Link>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t('Automatic follow-up emails')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <p>{t('For follow-up emails that send themselves, put the people in a sequence. A reply stops it.')}</p>
          <Link href="/app/sequences" className="text-primary underline">
            {t('Open Sequences')}
          </Link>
        </CardContent>
      </Card>
    </div>
  );
}

function AnalyticsView({ campaigns }: { campaigns: EmailCampaignRow[] }) {
  const t = useT();
  const overview = useCampaignOverview();
  const rate = (a: number, b: number) => (b ? `${Math.round((a / b) * 1000) / 10}%` : '—');
  return (
    <div className="space-y-4">
      <CampaignDashboard data={overview.data} campaigns={campaigns} />
      <Card className="overflow-x-auto">
        <table className="w-full text-sm" data-testid="campaign-analytics">
          <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
            <tr>
              <th className="p-2.5">{t('Campaign')}</th>
              <th className="p-2.5">{t('Status')}</th>
              <th className="p-2.5 text-right">{t('Sent')}</th>
              <th className="p-2.5 text-right">{t('Delivered (evidence)')}</th>
              <th className="p-2.5 text-right">{t('Opened')}</th>
              <th className="p-2.5 text-right">{t('Replied')}</th>
              <th className="p-2.5 text-right">{t('Bounced')}</th>
              <th className="p-2.5 text-right">{t('Failed')}</th>
            </tr>
          </thead>
          <tbody>
            {campaigns.map((c) => (
              <tr key={c.id} className="border-t border-border">
                <td className="p-2.5">
                  <Link href={`/app/campaigns/${c.id}`} className="font-medium hover:underline">
                    {c.name}
                  </Link>
                </td>
                <td className="p-2.5">
                  <CampaignStatusBadge status={c.status} />
                </td>
                <td className="p-2.5 text-right tabular-nums">{c.counts.sent}</td>
                <td className="p-2.5 text-right tabular-nums">{rate(c.counts.delivered, c.counts.sent)}</td>
                <td className="p-2.5 text-right tabular-nums">{rate(c.counts.opened, c.counts.sent)}</td>
                <td className="p-2.5 text-right tabular-nums">{rate(c.counts.replied, c.counts.sent)}</td>
                <td className="p-2.5 text-right tabular-nums">{rate(c.counts.bounced, c.counts.sent)}</td>
                <td className="p-2.5 text-right tabular-nums">{c.counts.failed}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
