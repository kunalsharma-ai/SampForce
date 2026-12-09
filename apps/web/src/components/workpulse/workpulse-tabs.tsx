'use client';

import { Skeleton } from '@dealflow/ui';
import { useRouter, useSearchParams } from 'next/navigation';
import { Tabs } from '@/components/revenue/tabs';
import { ErrorText } from '@/components/revenue/tabs';
import { useT } from '@/lib/i18n';
import { useMyWorkDay, useWorkOverview } from '@/lib/workpulse';
import { AnalyticsTab, CalendarTab, HistoryTab } from './history';
import { Overview, ReviewInbox } from './overview';
import { ReportLoading, ReportView } from './report';
import { SettingsTab } from './settings';

type Tab = 'overview' | 'my' | 'pending' | 'history' | 'calendar' | 'analytics' | 'settings';
const TABS: Tab[] = ['overview', 'my', 'pending', 'history', 'calendar', 'analytics', 'settings'];

/**
 * The WorkPulse page (ADR 0126). Executives land on their own daily status; managers and the Super Workspace on the
 * overview of the people who report to them. `?tab=` picks a tab and `?day=` a day of the caller's own status.
 */
export function WorkPulseTabs() {
  const t = useT();
  const router = useRouter();
  const params = useSearchParams();
  const overview = useWorkOverview(null);
  if (overview.isPending) return <Skeleton className="h-96" />;
  if (overview.error) return <ErrorText error={overview.error} />;
  const v = overview.data;
  const leads = v.scope !== 'SELF';
  const reports = !!v.me;
  const shown = TABS.filter((k) => (k === 'overview' || k === 'pending' ? leads : k === 'my' ? reports : true));
  const asked = params.get('tab') as Tab | null;
  const tab: Tab = asked && shown.includes(asked) ? asked : leads ? 'overview' : 'my';
  const day = params.get('day');
  const go = (next: Tab, nextDay: string | null = null) => {
    const q = new URLSearchParams();
    q.set('tab', next);
    if (nextDay) q.set('day', nextDay);
    router.replace(`/app/workpulse?${q.toString()}`, { scroll: false });
  };
  const label: Record<Tab, string> = {
    overview: t('Overview'),
    my: t('My daily status'),
    pending: t('Awaiting review'),
    history: t('Work history'),
    calendar: t('Calendar'),
    analytics: t('Analytics'),
    settings: t('Settings'),
  };
  return (
    <div data-workpulse-tab={tab}>
      <Tabs label={t('WorkPulse')} value={tab} onChange={(k) => go(k)} tabs={shown.map((k) => ({ key: k, label: label[k] }))} />
      {tab === 'overview' ? (
        <Overview onOpenMine={() => go('my')} />
      ) : tab === 'my' ? (
        <MyDay day={day} today={v.today} onDay={(d) => go('my', d)} />
      ) : tab === 'pending' ? (
        <ReviewInbox />
      ) : tab === 'history' ? (
        <HistoryTab />
      ) : tab === 'calendar' ? (
        <CalendarTab today={v.today} />
      ) : tab === 'analytics' ? (
        <AnalyticsTab />
      ) : (
        <SettingsTab />
      )}
    </div>
  );
}

function MyDay({ day, today, onDay }: { day: string | null; today: string; onDay: (d: string | null) => void }) {
  const q = useMyWorkDay(day);
  if (q.isPending) return <ReportLoading />;
  if (q.error) return <ErrorText error={q.error} />;
  return <ReportView key={q.data.header.day} r={q.data} today={today} onDay={onDay} />;
}
