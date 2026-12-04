import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import type { BottomTabBarProps } from 'expo-router/tabs';
import { useEffect, useRef } from 'react';
import { Animated, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../lib/session';
import { useMotion } from './fx';
import type { IconName } from './ui';

export interface TabIcon {
  on: IconName;
  off: IconName;
}

/**
 * The tab bar (ADR 0122): a glass pill lifted off the bottom edge (it takes its own space, so it never covers a
 * screen's last row), the open tab lifted on a gradient bubble with a
 * small spring, unread counts as badges. Only the tabs the Super Workspace chose for the person's level appear (the
 * rest stay reachable from More). Labels never wrap or overlap: at narrow widths they shrink and truncate, and on
 * tablets the bar keeps a comfortable width in the middle.
 */
export function FloatingTabBar({ state, descriptors, emitter, navigateToTab, visible, icons }: BottomTabBarProps & { visible: string[]; icons: Record<string, TabIcon> }) {
  const th = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const routes = state.routes.filter((r) => visible.includes(r.name));
  const compact = width < 360 || routes.length > 5;
  return (
    <View style={[styles.wrap, { paddingBottom: Math.max(insets.bottom, 10), backgroundColor: th.background }]}>
      <View role="tablist" style={[styles.bar, { backgroundColor: th.card, borderColor: th.dark ? th.border : 'transparent', shadowColor: th.shadow, shadowOpacity: th.dark ? 0.5 : 0.1 }]}>
        {routes.map((route) => {
          const index = state.routes.findIndex((r) => r.key === route.key);
          const focused = state.index === index;
          const { options } = descriptors[route.key]!;
          const label = typeof options.title === 'string' ? options.title : route.name;
          const badge = options.tabBarBadge;
          const icon = icons[route.name] ?? { on: 'ellipse', off: 'ellipse-outline' };
          const press = () => {
            const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
            if (!focused && !event.defaultPrevented) navigateToTab(route.key);
          };
          return <TabButton key={route.key} label={label} focused={focused} badge={badge} icon={focused ? icon.on : icon.off} compact={compact} onPress={press} onLongPress={() => emitter.emit({ type: 'tabLongPress', target: route.key })} />;
        })}
      </View>
    </View>
  );
}

function TabButton({ label, focused, badge, icon, compact, onPress, onLongPress }: { label: string; focused: boolean; badge: string | number | undefined; icon: IconName; compact: boolean; onPress: () => void; onLongPress: () => void }) {
  const th = useTheme();
  const motion = useMotion();
  const lift = useRef(new Animated.Value(focused ? 1 : 0)).current;
  useEffect(() => {
    if (motion === 'off') return lift.setValue(focused ? 1 : 0);
    Animated.spring(lift, { toValue: focused ? 1 : 0, friction: 6, tension: 120, useNativeDriver: Platform.OS !== 'web' }).start();
  }, [focused, lift, motion]);
  const scale = lift.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] });
  return (
    <Pressable
      role="tab"
      accessibilityRole="tab"
      accessibilityState={{ selected: focused }}
      aria-selected={focused}
      accessibilityLabel={badge ? `${label}, ${badge}` : label}
      onPress={onPress}
      onLongPress={onLongPress}
      style={styles.tab}
      testID={`tab-${label}`}
    >
      <View style={styles.iconBox}>
        <Animated.View style={[StyleSheet.absoluteFill, { opacity: lift, transform: [{ scale }] }]}>
          <LinearGradient colors={th.gradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[styles.bubble, { shadowColor: th.primary }]} />
        </Animated.View>
        <Ionicons aria-hidden name={icon} size={22} color={focused ? th.onPrimary : th.muted} />
        {badge !== undefined && badge !== null && badge !== '' ? (
          <View style={[styles.badge, { borderColor: th.card }]}>
            <Text style={styles.badgeText} numberOfLines={1}>
              {badge}
            </Text>
          </View>
        ) : null}
      </View>
      <Text numberOfLines={label.includes(' ') ? 2 : 1} style={[styles.label, { textAlign: 'center', lineHeight: compact ? 12 : 13 }, { color: focused ? th.primaryText : th.muted, fontSize: compact ? 10 : 11, fontWeight: focused ? '800' : '600', letterSpacing: compact ? -0.2 : 0 }]}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingHorizontal: 12, paddingTop: 6, alignItems: 'center' },
  bar: { flexDirection: 'row', width: '100%', maxWidth: 560, borderRadius: 28, borderWidth: 1, paddingVertical: 8, paddingHorizontal: 6, shadowRadius: 24, shadowOffset: { width: 0, height: 10 }, elevation: 12 },
  tab: { flex: 1, minWidth: 0, alignItems: 'center', gap: 3, minHeight: 48, justifyContent: 'center' },
  iconBox: { width: 52, height: 34, alignItems: 'center', justifyContent: 'center' },
  bubble: { flex: 1, borderRadius: 17, shadowOpacity: 0.35, shadowRadius: 10, shadowOffset: { width: 0, height: 4 } },
  badge: { position: 'absolute', top: -4, right: 0, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, backgroundColor: '#E02424', borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  badgeText: { color: '#FFFFFF', fontSize: 10, fontWeight: '800' },
  label: { maxWidth: '100%', paddingHorizontal: 2 },
});
