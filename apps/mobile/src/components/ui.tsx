import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps, ReactNode } from 'react';
import { LinearGradient } from 'expo-linear-gradient';
import { useState } from 'react';
import { ActivityIndicator, Image, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, type TextInputProps, View } from 'react-native';
import { t } from '../lib/i18n';
import { usePhoto } from '../lib/photos';
import { useTheme } from '../lib/session';
import { alpha, mix, readableOn } from '../lib/theme';
import { SampForceMark, SampForcePulse } from './brand';
import { Aurora, Enter, GradientButton, Illustration, PressScale, Shimmer, TintIcon } from './fx';

/**
 * Building blocks shared by every screen (ADR 0122): glass cards over a moving gradient backdrop, gradient buttons,
 * glossy icons, and fields that glow when focused. All colours come from the person's theme, so every screen follows
 * light, dark and the colour themes. Text never sits on a fixed height, so long words and large font sizes wrap
 * instead of overlapping.
 */

export type IconName = ComponentProps<typeof Ionicons>['name'];

export function Screen({ children, refreshing, onRefresh }: { children: ReactNode; refreshing?: boolean; onRefresh?: () => void }) {
  const th = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: th.background }}>
      <Aurora />
      <ScrollView
        // Keyboard users can scroll the screen on the web build (screen readers on phones scroll natively).
        tabIndex={0}
        style={{ backgroundColor: 'transparent' }}
        contentContainerStyle={styles.screen}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={th.primary} /> : undefined}
      >
        {children}
      </ScrollView>
    </View>
  );
}

/** A glass card with a soft shadow. `accent` adds a gradient edge; `index` staggers its entrance in a list. */
export function Card({ children, accent, index }: { children: ReactNode; accent?: boolean; index?: number }) {
  const th = useTheme();
  return (
    <Enter index={index ?? 0}>
      <View style={[styles.card, { backgroundColor: th.card, borderColor: th.dark ? th.border : 'transparent', shadowColor: th.shadow, shadowOpacity: th.dark ? 0.35 : 0.07 }]}>
        {accent ? <LinearGradient aria-hidden colors={th.gradient} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={styles.accentEdge} /> : null}
        {children}
      </View>
    </Enter>
  );
}

export function Title({ children }: { children: ReactNode }) {
  const th = useTheme();
  return (
    <Text accessibilityRole="header" style={[styles.title, { color: th.text }]}>
      {children}
    </Text>
  );
}

/** A friendly empty or "nothing here yet" state with an illustration and an optional action. */
export function EmptyState({ icon, title, body, action }: { icon: IconName; title: string; body?: string; action?: { label: string; onPress: () => void } }) {
  const th = useTheme();
  return (
    <View style={{ alignItems: 'center', gap: 10, paddingVertical: 24, paddingHorizontal: 12 }}>
      <Illustration icon={icon} />
      <Text accessibilityRole="header" style={{ color: th.text, fontSize: 18, fontWeight: '800', textAlign: 'center' }}>
        {title}
      </Text>
      {body ? <Text style={{ color: th.muted, fontSize: 15, lineHeight: 21, textAlign: 'center' }}>{body}</Text> : null}
      {action ? <Button label={action.label} onPress={action.onPress} /> : null}
    </View>
  );
}

/** A small rounded label, coloured by tone. */
export function Chip({ label, tone, icon }: { label: string; tone?: 'success' | 'info' | 'warning' | 'danger' | 'achievement' | 'primary'; icon?: IconName }) {
  const th = useTheme();
  const base = tone === 'primary' || !tone ? th.primaryText : th[tone];
  const bg = mix(th.card, base, th.dark ? 0.2 : 0.1);
  // Readable on its own tinted background (WCAG AA), not just on the card.
  const c = readableOn(base, bg, th.dark ? '#FFFFFF' : '#000000');
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, backgroundColor: bg, maxWidth: '100%' }}>
      {icon ? <Ionicons aria-hidden name={icon} size={13} color={c} /> : null}
      <Text style={{ color: c, fontSize: 12.5, fontWeight: '700', flexShrink: 1 }} numberOfLines={2}>
        {label}
      </Text>
    </View>
  );
}

export function Body({ children, muted, style }: { children: ReactNode; muted?: boolean; style?: object }) {
  const th = useTheme();
  return <Text style={[styles.body, { color: muted ? th.muted : th.text }, style]}>{children}</Text>;
}

export function SectionLabel({ children }: { children: ReactNode }) {
  const th = useTheme();
  return (
    <Text accessibilityRole="header" style={[styles.section, { color: th.text }]}>
      {children}
    </Text>
  );
}

export function Button({ label, onPress, kind = 'primary', busy, disabled, icon }: { label: string; onPress: () => void; kind?: 'primary' | 'secondary' | 'danger'; busy?: boolean; disabled?: boolean; icon?: IconName }) {
  const th = useTheme();
  if (kind === 'primary') return busy ? <GradientButton label={label} onPress={onPress} busy disabled /> : <GradientButton label={label} onPress={onPress} disabled={disabled} {...(icon ? { icon } : {})} />;
  const fg = kind === 'danger' ? th.danger : th.text;
  return (
    <PressScale
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled || busy, busy }}
      disabled={disabled || busy}
      onPress={onPress}
      style={[styles.button, { backgroundColor: kind === 'danger' ? alpha(th.danger, 0.1) : th.raised, borderColor: 'transparent', opacity: disabled ? 0.5 : 1 }]}
    >
      {busy ? (
        <ActivityIndicator color={fg} aria-hidden importantForAccessibility="no-hide-descendants" />
      ) : (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {icon ? <Ionicons aria-hidden name={icon} size={18} color={fg} /> : null}
          <Text style={[styles.buttonText, { color: fg }]}>{label}</Text>
        </View>
      )}
    </PressScale>
  );
}

export function Field({ label, hint, error, icon, hideLabel, ...input }: TextInputProps & { label: string; hint?: string; error?: string | null; icon?: IconName; hideLabel?: boolean }) {
  const th = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <View style={styles.field}>
      {hideLabel ? null : <Text style={[styles.label, { color: th.text }]}>{label}</Text>}
      <View style={{ justifyContent: 'center' }}>
      {icon ? <Ionicons aria-hidden name={icon} size={19} color={focused ? th.primaryText : th.muted} style={{ position: 'absolute', left: 14, zIndex: 1 }} /> : null}
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={th.muted}
        {...input}
        onFocus={(e) => {
          setFocused(true);
          input.onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          input.onBlur?.(e);
        }}
        style={[
          styles.input,
          { color: th.text, borderColor: error ? th.danger : focused ? th.primary : 'transparent', backgroundColor: focused ? th.card : th.raised },
          icon ? { paddingLeft: 44 } : null,
          focused && { shadowColor: th.primary, shadowOpacity: 0.18, shadowRadius: 10, shadowOffset: { width: 0, height: 2 } },
          input.multiline && { minHeight: 110, textAlignVertical: 'top' },
        ]}
      />
      </View>
      {hint ? <Text style={[styles.hint, { color: th.muted }]}>{hint}</Text> : null}
      {error ? <Text style={[styles.hint, { color: th.danger }]}>{error}</Text> : null}
    </View>
  );
}

export function Row({ icon, label, detail, onPress, last, leading, trailing }: { icon?: IconName; label: string; detail?: string; onPress?: () => void; last?: boolean; leading?: ReactNode; trailing?: ReactNode }) {
  const th = useTheme();
  return (
    <Pressable accessibilityRole={onPress ? 'button' : 'text'} onPress={onPress} style={({ pressed }) => [styles.row, !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: th.border }, pressed && onPress && { opacity: 0.7 }]}>
      {leading ?? (icon ? <TintIcon name={icon} size={38} /> : null)}
      <View style={styles.rowText}>
        <Text style={[styles.rowLabel, { color: th.text }]}>{label}</Text>
        {detail ? <Text style={[styles.hint, { color: th.muted }]}>{detail}</Text> : null}
      </View>
      {trailing}
      {onPress ? <Ionicons aria-hidden name="chevron-forward" size={18} color={alpha(th.muted, 0.8)} /> : null}
    </Pressable>
  );
}

export function ErrorNote({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const th = useTheme();
  return (
    <Card>
      <Text accessibilityRole="alert" style={[styles.body, { color: th.danger }]}>
        {message}
      </Text>
      {onRetry ? <Button kind="secondary" label={t('Try again')} onPress={onRetry} /> : null}
    </Card>
  );
}

/** Shimmering placeholders shaped like cards, while a screen's data loads. */
export function Loading() {
  const th = useTheme();
  return (
    <View style={styles.loading} accessibilityRole="progressbar" accessibilityLabel={t('Loading')}>
      <SampForcePulse size={40} />
      {[0, 1, 2].map((i) => (
        <View key={i} style={[styles.card, { backgroundColor: th.card, borderColor: th.dark ? th.border : 'transparent', shadowColor: th.shadow, alignSelf: 'stretch' }]}>
          <Shimmer height={18} width="55%" />
          <Shimmer height={12} />
          <Shimmer height={12} width="80%" />
        </View>
      ))}
    </View>
  );
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');

/**
 * A person's photo, or their initials while it loads or when they have none. Others' photos follow the
 * organisation's "show profile pictures" setting; the server applies it too.
 */
export function Avatar({ name, photoUrl, size = 40, label }: { name: string; photoUrl: string | null | undefined; size?: number; label?: string }) {
  const th = useTheme();
  const src = usePhoto(photoUrl);
  const box = { width: size, height: size, borderRadius: size / 2 };
  if (src) return <Image source={{ uri: src }} accessibilityLabel={label} accessibilityIgnoresInvertColors style={[box, { backgroundColor: th.border }]} />;
  return (
    <View accessibilityLabel={label} role={label ? 'img' : undefined} style={[box, { overflow: 'hidden' }]}>
      <LinearGradient colors={th.gradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: th.onPrimary, fontWeight: '800', fontSize: size * 0.38 }}>{initials(name)}</Text>
      </LinearGradient>
    </View>
  );
}

/** A coloured initials tile for a record (a company, a contact): the same name always gets the same colour. */
const MONO = ['#E02424', '#EA580C', '#D97706', '#059669', '#0891B2', '#2563EB', '#7C3AED', '#DB2777'];
export function Monogram({ name, size = 42 }: { name: string; size?: number }) {
  const th = useTheme();
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const c = MONO[h % MONO.length]!;
  return (
    <View aria-hidden style={{ width: size, height: size, borderRadius: size * 0.3, backgroundColor: mix(th.card, c, th.dark ? 0.28 : 0.12), alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: th.dark ? mix(c, '#FFFFFF', 0.72) : mix(c, '#000000', 0.5), fontWeight: '800', fontSize: size * 0.36 }}>{initials(name) || '•'}</Text>
    </View>
  );
}

/** The organisation's own logo when the Super Workspace set one, otherwise the SampForce logo mark. */
export function BrandMark({ logo, size = 32 }: { name: string; logo: string | null; size?: number; color?: string }) {
  if (logo) return <Image source={{ uri: logo }} accessibilityIgnoresInvertColors style={{ width: size, height: size, borderRadius: 6, backgroundColor: '#FFFFFF' }} resizeMode="contain" />;
  return (
    <View style={{ width: size, height: size, borderRadius: size * 0.28, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' }}>
      <SampForceMark size={size * 0.86} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 16, gap: 16, paddingBottom: 48, width: '100%', maxWidth: 760, alignSelf: 'center' },
  card: { borderRadius: 24, borderWidth: 1, padding: 18, gap: 12, shadowRadius: 24, shadowOffset: { width: 0, height: 10 }, elevation: 3, overflow: 'hidden' },
  accentEdge: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 4 },
  title: { fontSize: 28, fontWeight: '800', letterSpacing: -0.6 },
  body: { fontSize: 16, lineHeight: 22 },
  section: { fontSize: 18, fontWeight: '800', letterSpacing: -0.3, marginTop: 6 },
  button: { minHeight: 52, borderRadius: 16, borderWidth: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  buttonText: { fontSize: 16, fontWeight: '600' },
  field: { gap: 6 },
  label: { fontSize: 14, fontWeight: '700' },
  input: { minHeight: 52, borderRadius: 16, borderWidth: 1.5, paddingHorizontal: 14, paddingVertical: 10, fontSize: 16 },
  hint: { fontSize: 13, lineHeight: 18 },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 60, paddingVertical: 12, gap: 14 },
  rowLabel: { fontSize: 16, lineHeight: 21, fontWeight: '700' },
  rowIcon: { width: 22 },
  rowText: { flex: 1, gap: 2 },
  loading: { padding: 16, alignItems: 'center', gap: 12 },
});
