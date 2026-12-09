'use client';

import { CLIENT_ACTIVITY_LABELS, CLIENT_MEETING_TYPE_LABELS, CLIENT_SECTION_LABELS, type ClientWorkspaceOverview } from '@dealflow/types';
import { Button, cn, Skeleton } from '@dealflow/ui';
import {
  Activity,
  CalendarClock,
  CalendarDays,
  Download,
  ExternalLink,
  Eye,
  LayoutGrid,
  LogIn,
  MessageCircle,
  MessagesSquare,
  Presentation,
  Settings2,
  ThumbsUp,
  UserPlus,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import * as React from 'react';
import { CopyButton, EmptyState, formatSize, HubCard, TONES, type Tone } from '@/components/my-organization/parts';
import { PageHelp } from '@/components/page-help';
import { useClientOverview } from '@/lib/client-workspace';
import { type MessageKey, useT } from '@/lib/i18n';
import { ClientsPanel } from './accounts';
import { ActivityLog } from './activity';
import { CalendarPanel } from './calendar';
import { ChatPanel } from './chat';
import { FeedbackPanel } from './feedback';
import { MeetingsPanel } from './meetings';
import { SettingsPanel } from './settings';

export type ClientHubTab = 'overview' | 'clients' | 'activity' | 'feedback' | 'chat' | 'meetings' | 'calendar' | 'settings';
const TABS: { key: ClientHubTab; label: MessageKey; icon: LucideIcon }[] = [
  { key: 'overview', label: 'Overview', icon: LayoutGrid },
  { key: 'clients', label: 'Clients', icon: Users },
  { key: 'activity', label: 'Activity', icon: Activity },
  { key: 'feedback', label: 'Comments and reactions', icon: ThumbsUp },
  { key: 'chat', label: 'Chat', icon: MessagesSquare },
  { key: 'meetings', label: 'Meetings', icon: CalendarClock },
  { key: 'calendar', label: 'Calendar', icon: CalendarDays },
  { key: 'settings', label: 'Settings', icon: Settings2 },
];

/**
 * Client Workspace (ADR 0134): sign-ins for clients to a read-only page of My Organization, and everything they do
 * there: what they open and download, comments, reactions, chat and meeting bookings on the company calendar.
 */
export function ClientWorkspaceHub() {
  const t = useT();
  const overview = useClientOverview();
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const tab = (TABS.find((x) => x.key === params.get('tab'))?.key ?? 'overview') as ClientHubTab;
  const go = React.useCallback(
    (next: ClientHubTab, extra: Record<string, string> = {}) => {
      const qs = new URLSearchParams({ ...(next === 'overview' ? {} : { tab: next }), ...extra }).toString();
      router.replace(`${pathname}${qs ? `?${qs}` : ''}`, { scroll: false });
    },
    [pathname, router],
  );

  if (overview.isPending)
    return (
      <div className="space-y-4">
        <Skeleton className="h-36 rounded-3xl" />
        <Skeleton className="h-12 rounded-2xl" />
        <Skeleton className="h-72 rounded-2xl" />
      </div>
    );
  if (overview.isError || !overview.data) return <p className="rounded-xl border border-critical/40 bg-critical/5 p-4 text-sm">{t('Could not load the Client Workspace. Refresh to try again.')}</p>;
  const o = overview.data;
  const badge: Partial<Record<ClientHubTab, number>> = { feedback: o.totals.pendingComments, chat: o.totals.unreadMessages, meetings: o.totals.requestedMeetings };

  return (
    <div className="space-y-6">
      <Header o={o} onAdd={() => go('clients', { add: '1' })} />
      <nav aria-label={t('Client Workspace sections')} className="-mx-1 overflow-x-auto px-1 pb-1">
        <div role="tablist" className="inline-flex min-w-full gap-1 rounded-2xl border border-border bg-surface p-1 shadow-sm sm:min-w-0">
          {TABS.map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              type="button"
              role="tab"
              id={`cw-tab-${key}`}
              aria-selected={tab === key}
              aria-controls={`cw-panel-${key}`}
              onClick={() => go(key)}
              className={cn(
                'inline-flex min-h-10 shrink-0 items-center gap-2 rounded-xl px-3.5 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                tab === key ? 'bg-primary text-primary-foreground shadow' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
              )}
            >
              <Icon className="size-4" aria-hidden />
              {t(label)}
              {!!badge[key] && (
                <span className={cn('min-w-5 rounded-full px-1.5 text-center text-xs font-bold tabular-nums', tab === key ? 'bg-primary-foreground/20' : 'bg-rose-500 text-white')}>{badge[key]}</span>
              )}
            </button>
          ))}
        </div>
      </nav>
      <div role="tabpanel" id={`cw-panel-${tab}`} aria-labelledby={`cw-tab-${tab}`}>
        {tab === 'overview' && <OverviewPanel o={o} go={go} />}
        {tab === 'clients' && <ClientsPanel access={o.access} loginUrl={o.loginUrl} mailConfigured={o.mailConfigured} />}
        {tab === 'activity' && <ActivityLog />}
        {tab === 'feedback' && <FeedbackPanel access={o.access} />}
        {tab === 'chat' && <ChatPanel />}
        {tab === 'meetings' && <MeetingsPanel />}
        {tab === 'calendar' && <CalendarPanel access={o.access} />}
        {tab === 'settings' && <SettingsPanel access={o.access} />}
      </div>
    </div>
  );
}

function Header({ o, onAdd }: { o: ClientWorkspaceOverview; onAdd: () => void }) {
  const t = useT();
  return (
    <section aria-labelledby="cw-title" className="relative overflow-hidden rounded-3xl border border-border bg-surface shadow-sm">
      <div aria-hidden className="absolute inset-x-0 top-0 h-40 bg-gradient-to-r from-violet-500/20 via-primary/15 to-transparent [mask-image:linear-gradient(to_bottom,black,transparent)]" />
      <div aria-hidden className="pointer-events-none absolute -end-16 -top-20 size-64 rounded-full bg-violet-500/10 blur-3xl" />
      <div className="relative flex flex-wrap items-start gap-5 p-5 sm:p-7">
        <span className="inline-flex size-14 items-center justify-center rounded-2xl bg-violet-500/15 text-violet-700 dark:text-violet-300">
          <Presentation className="size-7" aria-hidden />
        </span>
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex items-center gap-1.5">
            <h1 id="cw-title" className="text-3xl font-extrabold leading-tight tracking-tight">
              {t('Client Workspace')}
            </h1>
            <PageHelp />
          </div>
          <p className="max-w-2xl text-muted-foreground">{t('Give clients their own sign-in to a read-only page of your organisation, and see what they open, download, ask and book.')}</p>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <span className="text-xs font-medium text-muted-foreground">{t('Client sign-in page')}</span>
            <code className="max-w-full truncate rounded-lg border border-border bg-background/70 px-2 py-1 text-xs">{o.loginUrl}</code>
            <CopyButton value={o.loginUrl} label={t('Copy the sign-in address')} />
            <a href={o.loginUrl} target="_blank" rel="noreferrer" className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-border bg-background/70 px-2 text-xs font-medium text-muted-foreground hover:text-foreground">
              <ExternalLink className="size-3.5" aria-hidden /> {t('Open')}
            </a>
          </div>
        </div>
        {o.access.manageAll && (
          <Button onClick={onAdd}>
            <UserPlus className="size-4" aria-hidden /> {t('Add a client')}
          </Button>
        )}
      </div>
    </section>
  );
}

function OverviewPanel({ o, go }: { o: ClientWorkspaceOverview; go: (tab: ClientHubTab, extra?: Record<string, string>) => void }) {
  const t = useT();
  const stats: { label: MessageKey; value: number; icon: LucideIcon; tone: Tone; tab: ClientHubTab }[] = [
    { label: 'Clients', value: o.totals.clients, icon: Users, tone: 'violet', tab: 'clients' },
    { label: 'Online now', value: o.totals.online, icon: Eye, tone: 'emerald', tab: 'clients' },
    { label: 'Sign-ins, 7 days', value: o.totals.logins7d, icon: LogIn, tone: 'sky', tab: 'activity' },
    { label: 'Downloads, 7 days', value: o.totals.downloads7d, icon: Download, tone: 'teal', tab: 'activity' },
    { label: 'Comments to answer', value: o.totals.pendingComments, icon: MessageCircle, tone: 'amber', tab: 'feedback' },
    { label: 'Unread messages', value: o.totals.unreadMessages, icon: MessagesSquare, tone: 'rose', tab: 'chat' },
    { label: 'Meeting requests', value: o.totals.requestedMeetings, icon: CalendarClock, tone: 'primary', tab: 'meetings' },
  ];
  const max = Math.max(1, ...o.daily.map((d) => d.logins + d.views + d.downloads));
  return (
    <div className="space-y-5">
      {!o.mailConfigured && (
        <p className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm">{t('No email server is set up, so clients get no emails (password links, replies, meeting confirmations). Everything else works. Set one up in Communication Settings.')}</p>
      )}
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
        {stats.map((s) => (
          <li key={s.label}>
            <button type="button" onClick={() => go(s.tab)} className="flex h-full w-full flex-col items-start gap-2 rounded-2xl border border-border bg-surface p-4 text-start shadow-sm transition hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <span className={cn('inline-flex size-8 items-center justify-center rounded-xl', TONES[s.tone])}>
                <s.icon className="size-4" aria-hidden />
              </span>
              <span className="text-2xl font-bold tabular-nums">{s.value.toLocaleString(t.formatLocale)}</span>
              <span className="text-xs text-muted-foreground">{t(s.label)}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="grid gap-5 lg:grid-cols-3">
        <HubCard title={t('Online now')} icon={Eye} tone="emerald">
          {o.online.length ? (
            <ul className="space-y-2">
              {o.online.map((c) => (
                <li key={c.id} className="flex items-center gap-2 text-sm">
                  <span className="relative inline-flex size-2.5">
                    <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-60 motion-reduce:animate-none" />
                    <span className="relative inline-flex size-2.5 rounded-full bg-emerald-500" />
                  </span>
                  <span className="font-medium">{c.companyName}</span>
                  {c.viewing && <span className="text-xs text-muted-foreground">{t('viewing {section}', { section: t.maybe(CLIENT_SECTION_LABELS[c.viewing]) })}</span>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">{t('No client has the page open right now.')}</p>
          )}
          <p className="mt-3 text-xs text-muted-foreground">{t('Online means the page sent a heartbeat in the last 90 seconds. Clients are told on the sign-in page what is recorded.')}</p>
        </HubCard>
        <HubCard title={t('Last 14 days')} icon={Activity} tone="sky" className="lg:col-span-2">
          <div className="flex h-36 items-end gap-1.5" role="img" aria-label={t('Client activity per day for the last 14 days')}>
            {o.daily.map((d) => {
              const total = d.logins + d.views + d.downloads;
              return (
                <div key={d.day} className="flex flex-1 flex-col items-center gap-1" title={`${d.day}: ${total}`}>
                  <div className="flex w-full flex-col-reverse overflow-hidden rounded-md bg-muted" style={{ height: `${Math.max(4, (total / max) * 120)}px` }}>
                    <span className="bg-sky-500" style={{ height: `${(d.logins / Math.max(1, total)) * 100}%` }} />
                    <span className="bg-violet-500" style={{ height: `${(d.views / Math.max(1, total)) * 100}%` }} />
                    <span className="bg-teal-500" style={{ height: `${(d.downloads / Math.max(1, total)) * 100}%` }} />
                  </div>
                  <span className="text-[10px] tabular-nums text-muted-foreground">{d.day.slice(8)}</span>
                </div>
              );
            })}
          </div>
          <div className="mt-2 flex flex-wrap gap-3 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1"><span className="size-2 rounded-full bg-sky-500" /> {t('Sign-ins')}</span>
            <span className="inline-flex items-center gap-1"><span className="size-2 rounded-full bg-violet-500" /> {t('Views')}</span>
            <span className="inline-flex items-center gap-1"><span className="size-2 rounded-full bg-teal-500" /> {t('Downloads')}</span>
          </div>
        </HubCard>
      </div>
      <div className="grid gap-5 lg:grid-cols-3">
        <HubCard title={t('Recent activity')} icon={Activity} tone="violet" className="lg:col-span-2" action={<Button variant="ghost" size="sm" onClick={() => go('activity')}>{t('See all')}</Button>}>
          {o.recent.length ? (
            <ul className="divide-y divide-border">
              {o.recent.slice(0, 10).map((a) => (
                <li key={a.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 py-2 text-sm">
                  <span className="font-medium">{a.client.companyName}</span>
                  <span className="text-muted-foreground">{t.maybe(CLIENT_ACTIVITY_LABELS[a.type])}</span>
                  {a.subjectTitle && <span className="truncate font-medium">{a.subjectTitle}</span>}
                  <span className="ms-auto text-xs text-muted-foreground">{new Date(a.createdAt).toLocaleString(t.formatLocale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState icon={Activity} title={t('Nothing yet')} text={t('Once a client signs in, what they open and download shows here.')} />
          )}
        </HubCard>
        <div className="space-y-5">
          <HubCard title={t('Upcoming meetings')} icon={CalendarClock} tone="primary">
            {o.upcoming.length ? (
              <ul className="space-y-2">
                {o.upcoming.map((m) => (
                  <li key={m.id} className="rounded-xl border border-border bg-background/60 p-2.5 text-sm">
                    <p className="font-medium">{m.subject}</p>
                    <p className="text-xs text-muted-foreground">
                      {m.client.companyName} · {t.maybe(CLIENT_MEETING_TYPE_LABELS[m.type])}
                    </p>
                    <p className="text-xs">{new Date(m.startAt).toLocaleString(t.formatLocale, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">{t('No confirmed meetings coming up.')}</p>
            )}
          </HubCard>
          <HubCard title={t('Most downloaded, 30 days')} icon={Download} tone="teal">
            {o.topDocuments.length ? (
              <ol className="space-y-1.5 text-sm">
                {o.topDocuments.map((d) => (
                  <li key={d.id} className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate">{d.title}</span>
                    <span className="text-xs tabular-nums text-muted-foreground">{t('{downloads} downloads · {views} views', { downloads: d.downloads, views: d.views })}</span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-sm text-muted-foreground">{t('No downloads yet.')}</p>
            )}
            <p className="mt-3 text-xs text-muted-foreground">{t('Documents stored: {size}', { size: formatSize(o.storageBytes) })}</p>
          </HubCard>
        </div>
      </div>
    </div>
  );
}
