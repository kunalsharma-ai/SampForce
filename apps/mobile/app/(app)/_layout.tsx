import Ionicons from '@expo/vector-icons/Ionicons';
import { MOBILE_MODULE_BY_KEY, MOBILE_RECORD_MODULES_LIVE, type MobileModuleKey } from '@dealflow/types';
import { Redirect, Tabs, useRouter } from 'expo-router';
import { useEffect } from 'react';
import { Text, View } from 'react-native';
import { AppLock } from '../../src/components/app-lock';
import { HeaderBell, NotificationBanner } from '../../src/components/notification-center';
import { Onboarding } from '../../src/components/onboarding';
import { SyncToast } from '../../src/components/sync-toast';
import { FloatingTabBar } from '../../src/components/tab-bar';
import { BrandMark, Loading } from '../../src/components/ui';
import { WelcomeScene } from '../../src/components/sign-in-scene';
import { t, tMaybe } from '../../src/lib/i18n';
import { MODULE_ICON } from '../../src/lib/modules';
import { badgeFor, NotificationCenterProvider, useNotificationCenter } from '../../src/lib/notification-center';
import { onNotificationTap, refreshPush } from '../../src/lib/push';
import { useController, useSession, useTheme } from '../../src/lib/session';

/**
 * Keeps a screen out of the tab bar but reachable from More. (`href: null` would also make the route unreachable in
 * this version of Expo Router.)
 */
const NOT_A_TAB = { tabBarButton: () => null, tabBarItemStyle: { display: 'none' } } as const;

const MODULE_ROUTES: MobileModuleKey[] = ['dashboard', 'companies', 'contacts', 'follow_ups', 'tasks', 'deals', 'targets', 'reports', 'attendance', 'chat', 'notifications', 'profile'];

/**
 * The bottom tabs come from the published Mobile Configuration for this person's level (ADR 0072, M2): up to five
 * tabs in the order the Super Workspace chose, then "More" for the rest, Help and
 * the person's questions to support. Modules the person may not use have no tab
 * and no route. There is deliberately no "Recent" list anywhere in the app.
 */
/** Keeps this phone's push token current, and opens the screen a tapped notification points to (ADR 0072, M8). */
function usePushBridge(signedIn: boolean) {
  const c = useController();
  const router = useRouter();
  useEffect(() => {
    if (!signedIn) return;
    void refreshPush(c.api).catch(() => undefined);
    return onNotificationTap((route) => router.push((route ?? '/notifications') as never));
  }, [c, router, signedIn]);
}

export default function AppLayout() {
  const s = useSession();
  usePushBridge(s.status === 'signedIn');
  // While the stored session loads, wait here so a link into the app keeps its place.
  if (s.status === 'starting') return <Loading />;
  if (s.status !== 'signedIn') return <Redirect href="/" />;
  return (
    <NotificationCenterProvider>
      <AppTabs />
      {/* Something new slides down over every screen; right after signing in, the level's welcome (ADR 0075). */}
      <NotificationBanner />
      <SyncToast />
      <Onboarding />
      <WelcomeScene />
      <AppLock />
    </NotificationCenterProvider>
  );
}

function AppTabs() {
  const s = useSession();
  const th = useTheme();
  const { summary } = useNotificationCenter();
  if (s.status !== 'signedIn') return null;
  const { tabs, modules, branding } = s.config;
  const allowed = new Set(modules.map((m) => m.key));
  const order = [...tabs, ...MODULE_ROUTES.filter((k) => !tabs.includes(k))];
  const bell = allowed.has('notifications');
  const visible = [...tabs.filter((k) => allowed.has(k)), 'more'];
  const icons = { ...MODULE_ICON, more: { on: 'menu', off: 'menu-outline' } } as const;

  return (
    <Tabs
      tabBar={(props) => <FloatingTabBar {...props} visible={visible} icons={icons} />}
      screenOptions={{
        // A calm header on the screen's own surface: big bold title, the bell in a round button (Ember design).
        headerStyle: { backgroundColor: th.background },
        headerShadowVisible: false,
        headerTitleAlign: 'left',
        headerTintColor: th.text,
        headerTitleStyle: { fontWeight: '800', fontSize: 22, color: th.text },
        tabBarActiveTintColor: th.primaryText,
        tabBarInactiveTintColor: th.muted,
        tabBarStyle: { backgroundColor: th.card, borderTopColor: th.border },
        sceneStyle: { backgroundColor: th.background },
        tabBarBadgeStyle: { backgroundColor: '#E02424', color: '#FFFFFF', fontSize: 11, fontWeight: '700' },
        // The bell on every screen's header, with the unread count.
        ...(bell ? { headerRight: () => <HeaderBell color={th.text} surface={th.card} /> } : {}),
      }}
    >
      {order.map((key) => (
        <Tabs.Screen
          key={key}
          name={key}
          options={{
            // Not a tab: reachable from More if the person may use it (the screen sends anyone else home).
            ...(tabs.includes(key) && allowed.has(key) ? {} : NOT_A_TAB),
            // Record modules and chat draw their own headers (list, record, form).
            ...((MOBILE_RECORD_MODULES_LIVE as readonly string[]).includes(key) || key === 'chat' ? { headerShown: false } : {}),
            title: tMaybe(MOBILE_MODULE_BY_KEY[key].label),
            // Unread notifications from this part of the app, on its tab.
            tabBarBadge: badgeFor(key, summary),
            tabBarIcon: ({ focused, color, size }) => <Ionicons aria-hidden name={focused ? MODULE_ICON[key].on : MODULE_ICON[key].off} color={color as string} size={size} />,
            ...(key === 'dashboard'
              ? {
                  headerTitle: () => (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      <BrandMark name={branding.appName} logo={branding.logoDataUrl} size={34} />
                      <Text style={{ color: th.text, fontSize: 20, fontWeight: '800', letterSpacing: -0.4 }}>{branding.appName}</Text>
                    </View>
                  ),
                }
              : {}),
          }}
        />
      ))}
      <Tabs.Screen
        name="more"
        options={{
          title: t('More'),
          tabBarIcon: ({ focused, color, size }) => <Ionicons aria-hidden name={focused ? 'menu' : 'menu-outline'} color={color as string} size={size} />,
        }}
      />
      <Tabs.Screen name="help" options={{ ...NOT_A_TAB, headerShown: false, title: t('Help') }} />
      <Tabs.Screen name="approvals" options={{ ...NOT_A_TAB, title: t('Approvals') }} />
      <Tabs.Screen name="appearance" options={{ ...NOT_A_TAB, title: t('Appearance and security') }} />
    </Tabs>
  );
}
