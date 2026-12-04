import { MOBILE_DASHBOARD_CARD_DEFS, type MobileDashboard, type MobileDashboardCard, WORKSPACE_DASHBOARD_PERIOD_LABEL, WORKSPACE_DASHBOARD_PERIODS, type WorkspaceDashboardPeriod } from '@dealflow/types';
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { DashboardCard } from '../../src/components/dashboard';
import { HomeNotificationsCard } from '../../src/components/notification-center';
import { LiveClock, SpecialDayCard } from '../../src/components/live-clock';
import { Chips } from '../../src/components/records';
import { BirthdayCard } from '../../src/components/birthdays';
import { View } from 'react-native';
import { AttendanceCard, GreetingHero, HomeBanner, QuickActions } from '../../src/components/home-cards';
import { RoleDashboard } from '../../src/components/role-dashboard';
import { Body, Card, ErrorNote, Loading, Screen } from '../../src/components/ui';
import { t, tMaybe } from '../../src/lib/i18n';
import { useApi, useController, useSignedIn } from '../../src/lib/session';

/**
 * The home screen: a greeting and the dashboard cards the Super Workspace chose for this level, in its order, with
 * figures counted from the same records as the web (ADR 0072, M5). Pulling down refreshes the figures and checks for
 * a new configuration. There is no recent list.
 */
export default function Dashboard() {
  const s = useSignedIn();
  const c = useController();
  const [period, setPeriod] = useState<WorkspaceDashboardPeriod>('MONTH');
  const data = useApi<MobileDashboard>(`/mobile/dashboard?period=${period}`);
  const [refreshing, setRefreshing] = useState(false);
  const reload = data.reload;
  // Fresh figures each time the home screen comes back into view.
  useFocusEffect(useCallback(() => reload(), [reload]));
  const refresh = async () => {
    setRefreshing(true);
    await c.reload();
    data.reload();
    setRefreshing(false);
  };
  // Cards follow the configuration on the phone, in the Super Workspace's order (ADR 0122). The greeting, quick
  // actions, attendance, newest notifications and special days are drawn here; the rest carry figures from the server.
  const figures = new Map((data.data?.cards ?? []).map((x) => [x.card, x]));
  const order = s.config.dashboard.map((d) => d.card);
  return (
    <Screen refreshing={refreshing} onRefresh={refresh}>
      {order.includes('greeting') ? null : <GreetingHero />}
      <HomeBanner />
      {order.length === 0 ? (
        <Card>
          <Body muted>{t('Your administrator has not chosen any cards for your home screen.')}</Body>
        </Card>
      ) : null}
      {order.map((card) => {
        switch (card) {
          case 'greeting':
            return (
              <View key={card} style={{ gap: 12 }}>
                <GreetingHero />
                <LiveClock />
              </View>
            );
          case 'quick_actions':
            return <QuickActions key={card} />;
          case 'attendance':
            return <AttendanceCard key={card} />;
          case 'role_dashboard':
            return <RoleDashboard key={card} />;
          case 'recent_notifications':
            // The second way to a notification (ADR 0075): the newest unread, on the home screen.
            return s.config.modules.some((m) => m.key === 'notifications') ? <HomeNotificationsCard key={card} /> : null;
          case 'special_days':
            return (
              <View key={card} style={{ gap: 12 }}>
                <SpecialDayCard />
                <BirthdayCard />
              </View>
            );
          default: {
            const f = figures.get(card);
            if (card === firstFigure(order)) {
              return (
                <View key={card} style={{ gap: 12 }}>
                  <Chips label={t('Period')} value={period} onChange={(v) => v && setPeriod(v as WorkspaceDashboardPeriod)} options={WORKSPACE_DASHBOARD_PERIODS.map((p) => ({ value: p, label: tMaybe(WORKSPACE_DASHBOARD_PERIOD_LABEL[p]) }))} />
                  {data.error && !data.data ? <ErrorNote message={data.error} onRetry={data.reload} /> : null}
                  {!data.data && data.loading ? <Loading /> : null}
                  {f ? <DashboardCard data={f} title={tMaybe(MOBILE_DASHBOARD_CARD_DEFS[card].label)} /> : null}
                </View>
              );
            }
            return f ? <DashboardCard key={card} data={f} title={tMaybe(MOBILE_DASHBOARD_CARD_DEFS[card].label)} /> : null;
          }
        }
      })}
    </Screen>
  );
}

/** Cards the phone draws itself, with no figures from /mobile/dashboard. */
const HOME_ONLY = new Set<MobileDashboardCard>(['greeting', 'quick_actions', 'attendance', 'role_dashboard', 'recent_notifications', 'special_days']);
const firstFigure = (order: MobileDashboardCard[]) => order.find((k) => !HOME_ONLY.has(k));
