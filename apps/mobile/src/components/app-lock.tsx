import * as LocalAuthentication from 'expo-local-authentication';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform, StyleSheet, Text, View } from 'react-native';
import { t } from '../lib/i18n';
import { useController, useLook, useSession, useTheme } from '../lib/session';
import { SampForceLogo } from './brand';
import { Aurora, Enter, GradientButton, GradientIcon } from './fx';
import { Button } from './ui';

/** Whether this phone can unlock with Face ID, Touch ID or a fingerprint, with one enrolled. */
export async function biometricsReady(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  try {
    return (await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync());
  } catch {
    return false;
  }
}

/**
 * The biometric lock (ADR 0122): when the Super Workspace allows biometrics and the person switched the lock on in
 * Appearance & security, the app covers itself on opening and after it has been in the background longer than the
 * organisation's "lock after" minutes, until Face ID / fingerprint (or the phone's passcode) unlocks it. "Sign out"
 * is always there for someone who cannot unlock. The session itself stays protected by the server either way.
 */
export function AppLock() {
  const s = useSession();
  const c = useController();
  const th = useTheme();
  const mine = useLook();
  const security = s.status === 'signedIn' ? s.config.security : null;
  const enabled = !!security?.biometrics && !!mine.lock;
  const [locked, setLocked] = useState(enabled);
  const [failed, setFailed] = useState(false);
  const leftAt = useRef<number | null>(null);
  const after = (security?.lockAfterMinutes ?? 0) * 60_000;

  const unlock = useCallback(async () => {
    setFailed(false);
    try {
      const r = await LocalAuthentication.authenticateAsync({ promptMessage: t('Unlock SampForce'), cancelLabel: t('Cancel') });
      if (r.success) setLocked(false);
      else setFailed(true);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return setLocked(false);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background') leftAt.current = Date.now();
      if (state === 'active' && leftAt.current !== null) {
        if (Date.now() - leftAt.current >= after) setLocked(true);
        leftAt.current = null;
      }
    });
    return () => sub.remove();
  }, [enabled, after]);

  useEffect(() => {
    if (locked && enabled) void unlock();
  }, [locked, enabled, unlock]);

  if (!locked || !enabled) return null;
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: th.background, zIndex: 50 }]} accessibilityViewIsModal testID="app-lock">
      <Aurora intensity={1.2} />
      <View style={styles.body}>
        <Enter>
          <View style={{ alignItems: 'center', gap: 14 }}>
            <SampForceLogo height={44} />
            <GradientIcon name="finger-print" size={88} />
            <Text accessibilityRole="header" style={[styles.title, { color: th.text }]}>
              {t('SampForce is locked')}
            </Text>
            <Text style={{ color: th.muted, fontSize: 15, textAlign: 'center' }}>{t('Unlock with Face ID, your fingerprint or your phone’s passcode.')}</Text>
            {failed ? <Text style={{ color: th.danger, fontSize: 14 }}>{t('Not unlocked. Try again.')}</Text> : null}
          </View>
        </Enter>
        <View style={{ gap: 10, alignSelf: 'stretch' }}>
          <GradientButton label={t('Unlock')} icon="lock-open" onPress={() => void unlock()} />
          <Button kind="secondary" label={t('Sign out')} onPress={() => void c.signOut()} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  body: { flex: 1, padding: 28, justifyContent: 'space-evenly', alignItems: 'center', maxWidth: 480, width: '100%', alignSelf: 'center' },
  title: { fontSize: 24, fontWeight: '800', textAlign: 'center' },
});
