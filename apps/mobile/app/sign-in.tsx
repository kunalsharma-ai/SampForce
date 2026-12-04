import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { Redirect } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Animated, Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, type TextInputProps, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Aurora, Enter, GradientButton } from '../src/components/fx';
import { markWelcome, ResultMark, SceneGreeting, SceneStage, useLastVariant, WorkspaceBadge } from '../src/components/sign-in-scene';
import { t, tMaybe } from '../src/lib/i18n';
import { useController, useSession, useTheme } from '../src/lib/session';
import { alpha, mix, type Theme } from '../src/lib/theme';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** A field on the sign-in card, with an icon and a check once the value is right; it glows while typing. */
function SignInField({ th, label, icon, valid, invalid, right, ...input }: TextInputProps & { th: Theme; label: string; icon: 'mail' | 'lock-closed' | 'keypad' | 'server'; valid?: boolean; invalid?: string | null; right?: React.ReactNode }) {
  const [focus, setFocus] = useState(false);
  const edge = invalid ? th.danger : focus ? th.primary : valid ? th.success : th.border;
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ color: th.text, fontSize: 14, fontWeight: '600' }}>{label}</Text>
      <View style={[styles.inputWrap, { borderColor: edge, backgroundColor: th.raised, shadowColor: th.primary, shadowOpacity: focus ? 0.3 : 0, shadowRadius: 10 }]}>
        <Ionicons aria-hidden name={icon} size={18} color={focus ? th.primaryText : th.muted} />
        <TextInput
          accessibilityLabel={label}
          placeholderTextColor={th.muted}
          {...input}
          onFocus={(e) => {
            setFocus(true);
            input.onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocus(false);
            input.onBlur?.(e);
          }}
          style={[styles.input, { color: th.text }]}
          aria-invalid={invalid ? true : undefined}
        />
        {valid ? <Ionicons aria-hidden name="checkmark-circle" size={18} color={th.success} /> : null}
        {right}
      </View>
      {invalid ? <Text style={{ color: th.danger, fontSize: 13 }}>{invalid}</Text> : null}
    </View>
  );
}

function LinkButton({ th, label, onPress }: { th: Theme; label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={styles.link} hitSlop={6}>
      <Text style={{ color: th.primaryText, fontSize: 15, fontWeight: '700' }}>{label}</Text>
    </Pressable>
  );
}

/** A tick box drawn to match the theme ("Remember me"). */
function Check({ th, label, value, onChange, hint }: { th: Theme; label: string; value: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: value }} aria-checked={value} accessibilityLabel={label} onPress={() => onChange(!value)} style={styles.check} hitSlop={6}>
      <View style={[styles.box, { borderColor: value ? th.primary : th.border, backgroundColor: value ? th.primary : 'transparent' }]}>
        {value ? <Ionicons aria-hidden name="checkmark" size={16} color={th.onPrimary} /> : null}
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ color: th.text, fontSize: 15, fontWeight: '600' }}>{label}</Text>
        {hint ? <Text style={{ color: th.muted, fontSize: 12 }}>{hint}</Text> : null}
      </View>
    </Pressable>
  );
}

/**
 * Sign-in with the same SampForce account as the web (ADR 0072), redesigned (ADR 0122): the organisation's own colours
 * and sign-in message from the last session on this phone, the level's animated scene and greeting, "Remember me"
 * (only when the Super Workspace allows it; the server decides how long the session lasts), a password eye, and
 * "Forgot your password?" right here, which emails a reset link. A wrong password shakes the card with a red cross; the
 * right one draws a green tick before the welcome. The server address is for organisations with their own server.
 */
export default function SignIn() {
  const s = useSession();
  const c = useController();
  const th = useTheme();
  const variant = useLastVariant();
  const look = c.rememberedLook;
  const rememberAllowed = look?.rememberMe ?? true;
  const [server, setServer] = useState('');
  const [showServer, setShowServer] = useState(false);
  const [email, setEmail] = useState('');
  const [emailLeft, setEmailLeft] = useState(false);
  const [password, setPassword] = useState('');
  const [shown, setShown] = useState(false);
  const [remember, setRemember] = useState(true);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<'idle' | 'success' | 'error'>('idle');
  const [forgot, setForgot] = useState<'closed' | 'open' | 'sending' | 'sent' | 'failed'>('closed');
  const shake = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if ((s.status === 'signedOut' || s.status === 'mfa') && !server) setServer(s.server);
  }, [s, server]);
  useEffect(() => {
    let live = true;
    void c.rememberedEmail().then((e) => live && e && setEmail((now) => now || e));
    return () => {
      live = false;
    };
  }, [c]);

  // Held on the tick for a moment, then the app opens (and the welcome plays there).
  if (result !== 'success' && (s.status === 'signedIn' || s.status === 'blocked' || s.status === 'unreachable')) return <Redirect href="/" />;

  const settle = async () => {
    const now = c.state;
    if (now.status === 'signedIn') {
      markWelcome();
      setResult('success');
      await new Promise((r) => setTimeout(r, 950));
      setResult('idle');
    } else if ((now.status === 'signedOut' || now.status === 'mfa') && now.error) {
      setResult('error');
      Animated.sequence([10, -10, 7, -7, 3, 0].map((x) => Animated.timing(shake, { toValue: x, duration: 55, useNativeDriver: Platform.OS !== 'web' }))).start();
    }
  };
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setResult('idle');
    try {
      await fn();
    } finally {
      setBusy(false);
    }
    await settle();
  };
  const error = s.status === 'signedOut' || s.status === 'mfa' ? s.error : null;
  const emailOk = EMAIL.test(email.trim());
  const emailInvalid = emailLeft && email.trim() !== '' && !emailOk ? t('Enter a valid email address.') : null;
  const typed = () => result === 'error' && setResult('idle');
  const signIn = () => run(() => c.signIn(server, email, password, rememberAllowed && remember));
  const sendReset = async () => {
    setForgot('sending');
    try {
      await c.forgotPassword(server, email);
      setForgot('sent');
    } catch {
      setForgot('failed');
    }
  };
  const hero = [mix(th.primary, '#05070F', 0.55), mix(th.accent, '#05070F', 0.7)] as const;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: th.background }}>
      <Aurora />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
          <View style={styles.column}>
            <Enter>
              <LinearGradient colors={hero} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.hero}>
                <View style={styles.brandRow}>
                  {look?.logoDataUrl ? (
                    <Image source={{ uri: look.logoDataUrl }} style={styles.logoImage} accessibilityIgnoresInvertColors aria-hidden />
                  ) : (
                    <LinearGradient colors={th.gradient} style={styles.logo}>
                      <Ionicons aria-hidden name="flash" size={18} color="#FFFFFF" />
                    </LinearGradient>
                  )}
                  {look && look.appName !== 'SampForce' ? (
                    <Text style={styles.brand} numberOfLines={1}>
                      {look.appName}
                    </Text>
                  ) : (
                    <Text style={styles.brand}>
                      Samp<Text style={{ color: mix(th.primary, '#FFFFFF', 0.45) }}>Force</Text>
                    </Text>
                  )}
                </View>
                <SceneGreeting variant={variant} />
                {look?.message ? (
                  <Text style={styles.message} testID="sign-in-message">
                    {look.message}
                  </Text>
                ) : null}
                <SceneStage variant={variant} />
                <WorkspaceBadge variant={variant} />
              </LinearGradient>
            </Enter>
            <Enter index={1}>
              <Animated.View style={[styles.card, { backgroundColor: th.glass, borderColor: alpha(th.primary, 0.35), shadowColor: th.shadow, transform: [{ translateX: shake }] }]} testID="sign-in-card">
                <LinearGradient colors={th.gradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={styles.edge} />
                <View style={{ gap: 2 }}>
                  <Text accessibilityRole="header" style={[styles.title, { color: th.text }]}>
                    {s.status === 'mfa' ? t('Two-step verification') : forgot !== 'closed' ? t('Reset your password') : t('Sign in')}
                  </Text>
                  <Text style={{ color: th.muted, fontSize: 14 }}>{forgot !== 'closed' && s.status !== 'mfa' ? t('We’ll email you a link to choose a new password.') : t('Sign in with your SampForce account.')}</Text>
                </View>
                {s.status === 'mfa' ? (
                  <>
                    <Text style={{ color: th.text, fontSize: 15 }}>{t('Enter the 6-digit code from your authenticator app, or one of your backup codes.')}</Text>
                    <SignInField th={th} label={t('Code')} icon="keypad" value={code} onChangeText={(v) => { setCode(v); typed(); }} keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" autoFocus />
                    {result === 'error' ? <ResultMark kind="error" /> : null}
                    {error ? <Text accessibilityRole="alert" style={[styles.error, { color: th.danger, backgroundColor: alpha(th.danger, 0.12) }]}>{tMaybe(error)}</Text> : null}
                    <GradientButton label={busy ? t('Signing in…') : t('Verify')} busy={busy} disabled={code.replace(/\s/g, '').length < 6} onPress={() => run(() => c.verifyMfa(code))} />
                    <LinkButton th={th} label={t('Back')} onPress={() => run(() => c.signOut())} />
                  </>
                ) : forgot !== 'closed' ? (
                  <>
                    <SignInField th={th} label={t('Email')} icon="mail" value={email} onChangeText={(v) => { setEmail(v); if (forgot !== 'sending') setForgot('open'); }} valid={emailOk} autoCapitalize="none" autoComplete="email" keyboardType="email-address" textContentType="username" />
                    {forgot === 'sent' ? (
                      <View accessibilityRole="alert" style={[styles.notice, { backgroundColor: alpha(th.success, 0.12), borderColor: alpha(th.success, 0.4) }]}>
                        <Ionicons aria-hidden name="mail-unread" size={20} color={th.success} />
                        <Text style={{ color: th.text, fontSize: 14, flex: 1 }}>{t('If an account uses this email, a reset link is on its way. Check your inbox.')}</Text>
                      </View>
                    ) : null}
                    {forgot === 'failed' ? <Text accessibilityRole="alert" style={[styles.error, { color: th.danger, backgroundColor: alpha(th.danger, 0.12) }]}>{t('The server could not be reached. Check the address and your connection.')}</Text> : null}
                    <GradientButton label={forgot === 'sending' ? t('Sending…') : t('Send reset link')} icon="paper-plane" busy={forgot === 'sending'} disabled={!emailOk} onPress={() => void sendReset()} />
                    <LinkButton th={th} label={t('Back to sign in')} onPress={() => setForgot('closed')} />
                  </>
                ) : (
                  <>
                    <SignInField
                      th={th}
                      label={t('Email')}
                      icon="mail"
                      value={email}
                      onChangeText={(v) => { setEmail(v); typed(); }}
                      onBlur={() => setEmailLeft(true)}
                      valid={emailOk}
                      invalid={emailInvalid}
                      autoCapitalize="none"
                      autoComplete="email"
                      keyboardType="email-address"
                      textContentType="username"
                    />
                    <SignInField
                      th={th}
                      label={t('Password')}
                      icon="lock-closed"
                      value={password}
                      onChangeText={(v) => { setPassword(v); typed(); }}
                      secureTextEntry={!shown}
                      autoComplete="password"
                      textContentType="password"
                      onSubmitEditing={() => void signIn()}
                      right={
                        // Named "Show characters", so the field alone answers to "Password".
                        <Pressable accessibilityRole="button" accessibilityLabel={shown ? t('Hide characters') : t('Show characters')} aria-pressed={shown} onPress={() => setShown((v) => !v)} hitSlop={8} testID="reveal-password">
                          <Ionicons aria-hidden name={shown ? 'eye-off' : 'eye'} size={20} color={th.muted} />
                        </Pressable>
                      }
                    />
                    <View style={styles.between}>
                      {rememberAllowed ? (
                        <View style={{ flex: 1, minWidth: 160 }}>
                          <Check th={th} label={t('Remember me')} value={remember} onChange={setRemember} hint={remember ? t('Stay signed in on this phone.') : t('Sign out when the app closes.')} />
                        </View>
                      ) : null}
                      <Pressable accessibilityRole="button" onPress={() => setForgot('open')} hitSlop={6} style={{ paddingVertical: 6 }}>
                        <Text style={{ color: th.primaryText, fontSize: 14, fontWeight: '700' }}>{t('Forgot your password?')}</Text>
                      </Pressable>
                    </View>
                    {result === 'error' ? <ResultMark kind="error" /> : null}
                    {error ? (
                      <Text accessibilityRole="alert" style={[styles.error, { color: th.danger, backgroundColor: alpha(th.danger, 0.12) }]}>
                        {tMaybe(error)}
                      </Text>
                    ) : null}
                    <GradientButton label={busy ? t('Signing in…') : t('Sign in')} icon="log-in" busy={busy} disabled={!email.trim() || !password || result === 'success'} onPress={() => void signIn()} testID="sign-in-button" />
                    <LinkButton th={th} label={showServer ? t('Hide server address') : t('Use another server')} onPress={() => setShowServer((v) => !v)} />
                    {showServer ? <SignInField th={th} label={t('Server address')} icon="server" value={server} onChangeText={setServer} autoCapitalize="none" keyboardType="url" autoCorrect={false} /> : null}
                    {showServer ? <Text style={[styles.small, { color: th.muted }]}>{t('Only if your organisation runs its own SampForce server.')}</Text> : null}
                    <Text style={[styles.small, { color: th.muted }]}>{t('Your organisation’s administrator must switch on the mobile app first.')}</Text>
                  </>
                )}
                <View style={[styles.trust, { borderTopColor: th.border }]}>
                  <Ionicons aria-hidden name="shield-checkmark" size={13} color={th.success} />
                  <Text style={{ color: th.muted, fontSize: 12 }}>{t('Secure, encrypted sign-in')}</Text>
                </View>
                {result === 'success' ? (
                  <View style={[styles.successCover, { backgroundColor: alpha(th.card, 0.97) }]} testID="sign-in-success">
                    <ResultMark kind="success" />
                    <Text accessibilityRole="alert" style={{ color: th.text, fontSize: 20, fontWeight: '800', marginTop: 10 }}>
                      {t('Signed in')}
                    </Text>
                    <Text style={{ color: th.muted, fontSize: 14 }}>{t('Opening your workspace…')}</Text>
                  </View>
                ) : null}
              </Animated.View>
            </Enter>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 16, paddingBottom: 40, flexGrow: 1, justifyContent: 'center' },
  // Tablets: one comfortable column in the middle instead of a stretched form.
  column: { width: '100%', maxWidth: 520, alignSelf: 'center', gap: 14 },
  hero: { borderRadius: 26, padding: 18, gap: 12, overflow: 'hidden' },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  logo: { width: 34, height: 34, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  logoImage: { width: 34, height: 34, borderRadius: 11, backgroundColor: '#FFFFFF' },
  brand: { color: '#FFFFFF', fontSize: 19, fontWeight: '800', flexShrink: 1 },
  message: { color: '#FFF7ED', fontSize: 14, lineHeight: 20 },
  card: { borderRadius: 24, padding: 18, paddingTop: 22, gap: 14, overflow: 'hidden', borderWidth: 1, shadowOpacity: 0.18, shadowRadius: 24, shadowOffset: { width: 0, height: 10 }, elevation: 8 },
  edge: { position: 'absolute', top: 0, left: 0, right: 0, height: 4 },
  title: { fontSize: 24, fontWeight: '800' },
  inputWrap: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52, borderRadius: 14, borderWidth: 1.5, paddingHorizontal: 12 },
  input: { flex: 1, fontSize: 16, paddingVertical: 10, minWidth: 0 },
  link: { alignSelf: 'center', padding: 8 },
  between: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  check: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4 },
  box: { width: 24, height: 24, borderRadius: 7, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  notice: { flexDirection: 'row', gap: 10, alignItems: 'center', borderRadius: 12, borderWidth: 1, padding: 12 },
  error: { fontSize: 15, textAlign: 'center', borderRadius: 10, padding: 10 },
  small: { fontSize: 13, textAlign: 'center' },
  trust: { flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10 },
  successCover: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', gap: 4 },
});
