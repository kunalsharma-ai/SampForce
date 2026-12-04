import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useRef, useState } from 'react';
import { Animated, Platform, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { t } from '../lib/i18n';
import { useSync, useTheme } from '../lib/session';

/**
 * A short note when the Super Workspace publishes a change while the app is open (ADR 0122 live sync): the screens
 * have already followed it, this only says why something moved. It also says when the phone is offline and working
 * from its saved copy.
 */
export function SyncToast() {
  const sync = useSync();
  const th = useTheme();
  const insets = useSafeAreaInsets();
  const [shown, setShown] = useState<'updated' | 'offline' | null>(null);
  const seen = useRef(sync.lastChangeAt);
  const v = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (sync.lastChangeAt && sync.lastChangeAt !== seen.current) {
      seen.current = sync.lastChangeAt;
      setShown('updated');
    } else if (sync.status === 'offline') setShown('offline');
    else if (shown === 'offline') setShown(null);
  }, [sync, shown]);

  useEffect(() => {
    if (!shown) return;
    Animated.spring(v, { toValue: 1, useNativeDriver: Platform.OS !== 'web' }).start();
    if (shown === 'offline') return;
    const id = setTimeout(() => Animated.timing(v, { toValue: 0, duration: 250, useNativeDriver: Platform.OS !== 'web' }).start(() => setShown(null)), 3500);
    return () => clearTimeout(id);
  }, [shown, v]);

  if (!shown) return null;
  const updated = shown === 'updated';
  return (
    <View pointerEvents="none" style={[styles.wrap, { top: insets.top + 8 }]}>
      <Animated.View accessibilityRole="alert" testID="sync-toast" style={[styles.toast, { backgroundColor: th.card, borderColor: updated ? th.success : th.warning, shadowColor: th.shadow, opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [-20, 0] }) }] }]}>
        <Ionicons aria-hidden name={updated ? 'sparkles' : 'cloud-offline'} size={18} color={updated ? th.success : th.warning} />
        <Text style={{ color: th.text, fontSize: 14, fontWeight: '600', flexShrink: 1 }}>{updated ? t('Your organisation updated the app.') : t('Offline. Showing your saved copy.')}</Text>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 12, right: 12, alignItems: 'center', zIndex: 30 },
  toast: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 16, borderWidth: 1, maxWidth: 520, shadowOpacity: 0.2, shadowRadius: 14, elevation: 8 },
});
