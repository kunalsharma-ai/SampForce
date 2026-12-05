import { useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { t } from '../lib/i18n';
import { configOwner } from '../lib/config-sync';
import { lookStore, useLook, useSession, useTheme } from '../lib/session';
import { Aurora, Enter, GradientButton, Illustration } from './fx';
import type { IconName } from './ui';

/** The web export runs the end-to-end tests; the slides only show there when a test asks for them. */
function shownOnWeb(): boolean {
  return Platform.OS !== 'web' || globalThis.localStorage?.getItem('sampforce.onboarding.test') === 'on';
}

/**
 * The welcome slides (ADR 0122): written by the Super Workspace (up to five, each with an icon), shown once to each
 * person on this phone after their first sign-in, after the level's welcome. "Skip" and "Get started" both close them
 * for good on this phone.
 */
export function Onboarding() {
  const s = useSession();
  const th = useTheme();
  const mine = useLook();
  const [page, setPage] = useState(0);
  if (s.status !== 'signedIn') return null;
  const ob = s.config.welcome?.onboarding;
  const owner = configOwner(s.session);
  if (!ob?.enabled || ob.slides.length === 0 || (mine.onboarded ?? []).includes(owner) || !shownOnWeb()) return null;
  const slide = ob.slides[Math.min(page, ob.slides.length - 1)]!;
  const last = page >= ob.slides.length - 1;
  const done = () => void lookStore.update({ onboarded: [...(mine.onboarded ?? []), owner].slice(-20) });
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: th.background, zIndex: 40 }]} accessibilityViewIsModal testID="onboarding">
      <Aurora intensity={1.3} />
      <SafeAreaView style={styles.safe}>
        <View style={styles.top}>
          <Text style={{ color: th.muted, fontSize: 14 }}>{t('{n} of {total}', { n: page + 1, total: ob.slides.length })}</Text>
          {!last ? (
            <Text accessibilityRole="button" onPress={done} style={{ color: th.primaryText, fontSize: 15, fontWeight: '700', padding: 8 }}>
              {t('Skip')}
            </Text>
          ) : null}
        </View>
        <Enter key={page} style={styles.middle}>
          <Illustration icon={slide.icon as IconName} size={170} />
          <Text accessibilityRole="header" style={[styles.title, { color: th.text }]}>
            {slide.title}
          </Text>
          {slide.body ? <Text style={[styles.body, { color: th.muted }]}>{slide.body}</Text> : null}
        </Enter>
        <View style={{ gap: 18 }}>
          <View style={styles.dots} aria-hidden>
            {ob.slides.map((_, i) => (
              <View key={i} style={[styles.dot, { width: i === page ? 26 : 8, backgroundColor: i === page ? th.primary : th.border }]} />
            ))}
          </View>
          <GradientButton label={last ? t('Get started') : t('Next')} icon={last ? 'rocket' : 'arrow-forward'} onPress={() => (last ? done() : setPage((p) => p + 1))} />
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, padding: 24, justifyContent: 'space-between', maxWidth: 560, width: '100%', alignSelf: 'center' },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 40 },
  middle: { alignItems: 'center', gap: 18 },
  title: { fontSize: 28, fontWeight: '800', textAlign: 'center' },
  body: { fontSize: 16, lineHeight: 23, textAlign: 'center' },
  dots: { flexDirection: 'row', gap: 6, justifyContent: 'center' },
  dot: { height: 8, borderRadius: 4 },
});
