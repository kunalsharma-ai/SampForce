import Ionicons from '@expo/vector-icons/Ionicons';
import { MOBILE_PALETTE_DEFS, MOBILE_SOUND_CATEGORY_LABELS, MOBILE_SOUND_LABELS, MOBILE_SOUNDS, type MobilePaletteKey, type MobileSoundCategory, type MobileSoundKey, type MobileThemeMode } from '@dealflow/types';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { biometricsReady } from '../../src/components/app-lock';
import { PressScale } from '../../src/components/fx';
import { Body, Card, Chip, Screen, SectionLabel } from '../../src/components/ui';
import { currentLanguage, t, tMaybe } from '../../src/lib/i18n';
import { effectiveLook, effectiveSound } from '../../src/lib/look';
import { lookStore, useLook, useSignedIn, useSync, useTheme } from '../../src/lib/session';
import { previewSound } from '../../src/lib/sounds';
import { alpha, paletteColors } from '../../src/lib/theme';

const MODE_LABEL: Record<MobileThemeMode, string> = { system: 'Match my phone', light: 'Light', dark: 'Dark' };
const MODE_ICON: Record<MobileThemeMode, 'phone-portrait' | 'sunny' | 'moon'> = { system: 'phone-portrait', light: 'sunny', dark: 'moon' };

/**
 * Appearance and security on this phone (ADR 0122): light, dark or the phone's own setting, a colour theme, the sound
 * of each kind of notification, and the biometric lock. Only the choices the Super Workspace allows are offered; when
 * it does not let people choose, the screen shows what it set instead. Every change applies at once, and choices stay
 * on this phone.
 */
export default function Appearance() {
  const s = useSignedIn();
  const th = useTheme();
  const mine = useLook();
  const sync = useSync();
  const { appearance, sounds, security, branding } = s.config;
  const look = effectiveLook(appearance, mine, branding.theme);
  const free = appearance.personalChoice;
  const [canLock, setCanLock] = useState(false);
  useEffect(() => {
    void biometricsReady().then(setCanLock);
  }, []);
  const categories = Object.keys(sounds.categories) as MobileSoundCategory[];

  return (
    <Screen>
      <Card accent>
        <SectionLabel>{t('Light or dark')}</SectionLabel>
        {!free ? <Body muted>{t('Your organisation chose the look for everyone.')}</Body> : null}
        <View role="radiogroup" aria-label={t('Light or dark')} style={styles.row}>
          {appearance.modes.map((m) => {
            const on = look.mode === m;
            return (
              <PressScale key={m} role="radio" aria-checked={on} accessibilityState={{ checked: on, disabled: !free }} disabled={!free} onPress={() => void lookStore.update({ mode: m })} outerStyle={{ flexGrow: 1, flexBasis: 90 }} style={[styles.mode, { borderColor: on ? th.primary : th.border, backgroundColor: on ? alpha(th.primary, 0.12) : th.raised }]}>
                <Ionicons aria-hidden name={MODE_ICON[m]} size={22} color={on ? th.primaryText : th.muted} />
                <Text style={{ color: on ? th.primaryText : th.text, fontWeight: on ? '800' : '600', fontSize: 14, textAlign: 'center' }}>{tMaybe(MODE_LABEL[m])}</Text>
              </PressScale>
            );
          })}
        </View>
      </Card>
      <Card index={1}>
        <SectionLabel>{t('Colour theme')}</SectionLabel>
        <View role="radiogroup" aria-label={t('Colour theme')} style={styles.grid}>
          {appearance.palettes.map((p: MobilePaletteKey) => {
            const on = look.palette === p;
            const c = paletteColors(p, branding);
            const label = p === 'brand' ? branding.appName : tMaybe(MOBILE_PALETTE_DEFS[p].label);
            return (
              <Pressable key={p} role="radio" aria-checked={on} aria-label={label} accessibilityState={{ checked: on, disabled: !free }} disabled={!free} onPress={() => void lookStore.update({ palette: p })} style={[styles.swatch, { borderColor: on ? th.text : 'transparent' }]}>
                <LinearGradient colors={[c.primary, c.accent]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.swatchFill}>
                  {on ? <Ionicons aria-hidden name="checkmark-circle" size={26} color="#FFFFFF" /> : null}
                </LinearGradient>
                <Text numberOfLines={1} style={{ color: th.text, fontSize: 12.5, fontWeight: on ? '800' : '600', textAlign: 'center' }}>
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </Card>
      <Card index={2}>
        <SectionLabel>{t('Notification sounds')}</SectionLabel>
        {!sounds.enabled || !categories.length ? <Body muted>{t('Your organisation turned notification sounds off.')}</Body> : <Body muted>{t('Sounds follow your phone’s silent mode and Do Not Disturb.')}</Body>}
        {sounds.enabled
          ? categories.map((k) => {
              const now = effectiveSound(sounds, mine, k);
              const own = mine.sounds?.[k];
              return (
                <View key={k} style={[styles.sound, { borderTopColor: th.border }]}>
                  <View style={styles.soundHead}>
                    <Text style={{ color: th.text, fontSize: 15, fontWeight: '700', flex: 1 }}>{tMaybe(MOBILE_SOUND_CATEGORY_LABELS[k])}</Text>
                    {sounds.personalChoice ? <Switch accessibilityLabel={t('Sound for {kind}', { kind: tMaybe(MOBILE_SOUND_CATEGORY_LABELS[k]) })} value={own?.enabled !== false} onValueChange={(v) => void lookStore.update({ sounds: { [k]: { ...own, enabled: v } } })} trackColor={{ true: th.primary, false: th.border }} /> : <Chip label={now.play ? tMaybe(MOBILE_SOUND_LABELS[now.sound]) : t('Silent')} />}
                  </View>
                  {sounds.personalChoice && own?.enabled !== false ? (
                    <View style={styles.chips}>
                      {MOBILE_SOUNDS.filter((x) => x !== 'none').map((x: MobileSoundKey) => {
                        const on = now.sound === x;
                        return (
                          <PressScale key={x} accessibilityRole="button" aria-pressed={on} accessibilityLabel={t('{sound} for {kind}', { sound: tMaybe(MOBILE_SOUND_LABELS[x]), kind: tMaybe(MOBILE_SOUND_CATEGORY_LABELS[k]) })} onPress={() => { void lookStore.update({ sounds: { [k]: { ...own, sound: x } } }); void previewSound(x); }} style={[styles.pill, { borderColor: on ? th.primary : th.border, backgroundColor: on ? alpha(th.primary, 0.14) : th.raised }]}>
                            <Ionicons aria-hidden name={on ? 'volume-high' : 'musical-note'} size={13} color={on ? th.primaryText : th.muted} />
                            <Text style={{ color: on ? th.primaryText : th.text, fontSize: 13, fontWeight: on ? '800' : '600' }}>{tMaybe(MOBILE_SOUND_LABELS[x])}</Text>
                          </PressScale>
                        );
                      })}
                    </View>
                  ) : null}
                </View>
              );
            })
          : null}
      </Card>
      <Card index={3}>
        <SectionLabel>{t('Security')}</SectionLabel>
        {security.biometrics ? (
          <View style={styles.soundHead}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: th.text, fontSize: 15, fontWeight: '700' }}>{t('Lock with Face ID or fingerprint')}</Text>
              <Text style={{ color: th.muted, fontSize: 13 }}>
                {canLock ? (security.lockAfterMinutes ? t('Locks after {n} minutes away from the app.', { n: security.lockAfterMinutes }) : t('Locks every time you leave the app.')) : t('Set up Face ID or a fingerprint on this phone first.')}
              </Text>
            </View>
            <Switch accessibilityLabel={t('Lock with Face ID or fingerprint')} disabled={!canLock} value={!!mine.lock && canLock} onValueChange={(v) => void lookStore.update({ lock: v })} trackColor={{ true: th.primary, false: th.border }} />
          </View>
        ) : (
          <Body muted>{t('Your organisation does not use biometric unlock.')}</Body>
        )}
        <Body muted>{security.rememberMe ? t('“Remember me” keeps you signed in for up to {n} days.', { n: security.rememberDays }) : t('You sign in again after {n} hours.', { n: security.sessionHours })}</Body>
      </Card>
      <Card index={4}>
        <SectionLabel>{t('Your organisation’s settings')}</SectionLabel>
        <View style={styles.soundHead}>
          <Ionicons aria-hidden name={sync.status === 'live' ? 'cloud-done' : sync.status === 'offline' ? 'cloud-offline' : 'cloud'} size={20} color={sync.status === 'live' ? th.success : th.warning} />
          <Text style={{ color: th.text, fontSize: 14, flex: 1 }} testID="sync-status">
            {sync.status === 'live' ? t('Live: changes arrive within seconds.') : sync.status === 'offline' ? t('Offline. Showing your saved copy.') : t('Paused while the app is in the background.')}
          </Text>
        </View>
        {sync.lastSyncedAt ? <Body muted>{t('Last checked {time}', { time: new Date(sync.lastSyncedAt).toLocaleTimeString(currentLanguage(), { hour: '2-digit', minute: '2-digit' }) })}</Body> : null}
        <Body muted>{t('Version {n}', { n: s.configVersion })}</Body>
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  mode: { flexGrow: 1, flexBasis: 90, alignItems: 'center', gap: 6, paddingVertical: 12, paddingHorizontal: 8, borderRadius: 16, borderWidth: 2 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  swatch: { width: 84, gap: 6, padding: 4, borderRadius: 18, borderWidth: 2 },
  swatchFill: { height: 56, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  sound: { gap: 8, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth },
  soundHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 999, borderWidth: 1.5 },
});
