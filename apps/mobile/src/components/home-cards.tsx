import Ionicons from '@expo/vector-icons/Ionicons';
import { type AvailabilityMe, AVAILABILITY_LABEL, MOBILE_MODULE_BY_KEY, MOBILE_QUICK_ACTION_DEFS, type MobileQuickAction, type MobileBannerTone } from '@dealflow/types';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { t, tMaybe } from '../lib/i18n';
import { greetingFor, LEVEL_LABEL } from '../lib/labels';
import { useApi, useController, useSignedIn, useTheme } from '../lib/session';
import { alpha } from '../lib/theme';
import { SampForceMark } from './brand';
import { Enter, GradientIcon, PressScale } from './fx';
import { LiveClock } from './live-clock';
import { Avatar, Button, Card, Chip, type IconName, SectionLabel } from './ui';

/** Built-in lines under the greeting when the Super Workspace wrote none; one per day, the same all day. */
const LINES = ['Ready to make today productive?', 'Small steps, big results. Let’s go.', 'Your team is counting on you today.', 'One more call could be the one.', 'Focus on what moves the needle.'];

/**
 * The greeting at the top of home (ADR 0122): good morning/afternoon/evening with the first name, the photo, the
 * organisation and level, and the Super Workspace's welcome line, on the theme's gradient with a soft glow.
 */
export function GreetingHero({ clock }: { clock?: boolean }) {
  const s = useSignedIn();
  const th = useTheme();
  const first = s.session.user.name.split(/\s+/)[0] ?? s.session.user.name;
  const welcome = s.config.welcome;
  const day = Math.floor(Date.now() / 86_400_000);
  const line = welcome?.message?.trim() || t(LINES[day % LINES.length]!);
  const hour = new Date().getHours();
  const icon: IconName = hour < 12 ? 'sunny' : hour < 18 ? 'partly-sunny' : 'moon';
  return (
    <Enter>
      <LinearGradient colors={th.hero} locations={[0, 0.45, 1]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[styles.hero, { shadowColor: th.primary }]}>
        <View aria-hidden style={styles.heroGlow} />
        <View aria-hidden style={styles.heroGlow2} />
        <View aria-hidden style={styles.watermark}>
          <SampForceMark size={170} />
        </View>
        <View style={styles.heroRow}>
          <View style={styles.avatarRing}>
            <Avatar name={s.session.user.name} photoUrl={s.session.user.photoUrl} size={48} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <View style={styles.levelPill}>
              <Ionicons aria-hidden name={icon} size={13} color="#FFE7A3" />
              <Text style={styles.levelText} numberOfLines={1}>
                {tMaybe(LEVEL_LABEL[s.session.level])}
              </Text>
            </View>
          </View>
        </View>
        <View style={{ gap: 4 }}>
          <Text accessibilityRole="header" style={styles.hello}>
            {welcome?.greeting !== false ? t(greetingFor(hour), { name: first }) : first}
          </Text>
          <Text style={styles.org} numberOfLines={2}>
            {s.session.organisation.name} · {tMaybe(LEVEL_LABEL[s.session.level])}
          </Text>
        </View>
        {clock ? <LiveClock variant="hero" /> : null}
        <View style={styles.lineBox}>
          <Ionicons aria-hidden name="sparkles" size={15} color="#FFE7A3" />
          <Text style={styles.line}>{line}</Text>
        </View>
      </LinearGradient>
    </Enter>
  );
}

const TONE_ICON: Record<MobileBannerTone, IconName> = { info: 'information-circle', success: 'checkmark-circle', warning: 'warning', celebrate: 'sparkles' };

/** The Super Workspace's banner (ADR 0122), in its tone; tapping opens the module it points to. */
export function HomeBanner() {
  const s = useSignedIn();
  const th = useTheme();
  const router = useRouter();
  const b = s.config.welcome?.banner;
  if (!b?.enabled || !b.text.trim()) return null;
  const color = b.tone === 'success' ? th.success : b.tone === 'warning' ? th.warning : b.tone === 'celebrate' ? th.achievement : th.info;
  const body = (
    <View style={[styles.banner, { backgroundColor: alpha(color, th.dark ? 0.16 : 0.09) }]} testID="home-banner">
      <GradientIcon name={TONE_ICON[b.tone]} size={36} color={color} />
      <Text style={{ color: th.text, fontSize: 15, fontWeight: '600', flex: 1 }}>{b.text}</Text>
      {b.module ? <Ionicons aria-hidden name="chevron-forward" size={18} color={th.muted} /> : null}
    </View>
  );
  if (!b.module) return <Enter index={1}>{body}</Enter>;
  return (
    <Enter index={1}>
      <PressScale accessibilityRole="button" accessibilityLabel={`${b.text}. ${tMaybe(MOBILE_MODULE_BY_KEY[b.module].label)}`} onPress={() => router.push(`/${b.module}` as never)}>
        {body}
      </PressScale>
    </Enter>
  );
}

const ACTION_ICON: Record<MobileQuickAction, IconName> = {
  add_company: 'business',
  add_contact: 'person-add',
  add_follow_up: 'call',
  add_task: 'checkbox',
  check_in: 'time',
  ask_approval: 'checkmark-done-circle',
  open_chat: 'chatbubbles',
  open_targets: 'flag',
};
const ACTION_ROUTE: Record<MobileQuickAction, string> = {
  add_company: '/companies/form',
  add_contact: '/contacts/form',
  add_follow_up: '/follow_ups/form',
  add_task: '/tasks/form',
  check_in: '/attendance',
  ask_approval: '/approvals',
  open_chat: '/chat',
  open_targets: '/targets',
};
const ACTION_HUE = ['#E11D48', '#0284C7', '#059669', '#7C3AED', '#EA580C', '#DB2777', '#4F46E5', '#0D9488'];

/** The shortcut buttons the Super Workspace chose for this level, already narrowed by the server to what is allowed. */
export function QuickActions() {
  const s = useSignedIn();
  const th = useTheme();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const actions = s.config.quickActions ?? [];
  if (!actions.length) return null;
  const columns = width >= 700 ? 6 : width < 340 ? 2 : 3;
  return (
    <Card index={2}>
      <SectionLabel>{t('Quick actions')}</SectionLabel>
      <View style={styles.grid}>
        {actions.map((a, i) => (
          <PressScale key={a} accessibilityRole="button" accessibilityLabel={tMaybe(MOBILE_QUICK_ACTION_DEFS[a].label)} onPress={() => router.push(ACTION_ROUTE[a] as never)} style={[styles.action, { width: `${100 / columns - 3}%`, backgroundColor: th.raised }]} testID={`quick-${a}`}>
            <GradientIcon name={ACTION_ICON[a]} size={44} color={ACTION_HUE[i % ACTION_HUE.length]} />
            <Text style={{ color: th.text, fontSize: 12.5, fontWeight: '700', textAlign: 'center' }} numberOfLines={2}>
              {tMaybe(MOBILE_QUICK_ACTION_DEFS[a].label)}
            </Text>
          </PressScale>
        ))}
      </View>
    </Card>
  );
}

/** Today's attendance on home: the status, time worked, and one tap to check in, pause, resume or check out. */
export function AttendanceCard() {
  const s = useSignedIn();
  const c = useController();
  const th = useTheme();
  const router = useRouter();
  const on = s.config.modules.some((m) => m.key === 'attendance');
  const me = useApi<AvailabilityMe>(on ? '/availability/me' : null);
  const [now, setNow] = useState<AvailabilityMe | null>(null);
  const [busy, setBusy] = useState(false);
  if (!on) return null;
  const cur = now ?? me.data;
  if (!cur) return null;
  const open = !!cur.session && !cur.session.checkedOutAt;
  const step = !open ? 'check-in' : cur.status === 'ON_BREAK' ? 'resume' : 'break';
  const label = step === 'check-in' ? t('Check in') : step === 'resume' ? t('Back to work') : t('Take a break');
  const go = async () => {
    setBusy(true);
    try {
      setNow(await c.api.post<AvailabilityMe>(`/availability/${step}`));
    } catch (e) {
      c.report(e);
    } finally {
      setBusy(false);
    }
  };
  const worked = cur.session?.workedMinutes ?? 0;
  return (
    <Card index={3}>
      <PressScale accessibilityRole="button" accessibilityLabel={t('Attendance')} onPress={() => router.push('/attendance')} haptic={false} style={styles.attRow}>
        <GradientIcon name="time" size={42} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ color: th.text, fontSize: 16, fontWeight: '800' }}>{t('Attendance')}</Text>
          <Text style={{ color: th.muted, fontSize: 13 }}>{t('Worked {time}', { time: t('{h} h {m} min', { h: Math.floor(worked / 60), m: worked % 60 }) })}</Text>
        </View>
        <Chip label={tMaybe(AVAILABILITY_LABEL[cur.status])} tone={cur.status === 'WORKING' || cur.status === 'AVAILABLE' ? 'success' : cur.status === 'ON_BREAK' ? 'warning' : 'primary'} />
      </PressScale>
      <Button kind={step === 'check-in' ? 'primary' : 'secondary'} label={label} icon={step === 'check-in' ? 'log-in' : step === 'resume' ? 'play' : 'cafe'} busy={busy} onPress={() => void go()} />
    </Card>
  );
}

const styles = StyleSheet.create({
  hero: { borderRadius: 30, padding: 20, gap: 14, overflow: 'hidden', shadowOpacity: 0.35, shadowRadius: 28, shadowOffset: { width: 0, height: 14 }, elevation: 10 },
  heroGlow: { position: 'absolute', width: 260, height: 260, borderRadius: 130, right: -80, top: -120, backgroundColor: 'rgba(255,255,255,0.13)' },
  heroGlow2: { position: 'absolute', width: 200, height: 200, borderRadius: 100, left: -90, bottom: -110, backgroundColor: 'rgba(255,200,87,0.16)' },
  watermark: { position: 'absolute', right: -24, bottom: -18, opacity: 0.16, transform: [{ rotate: '-8deg' }] },
  heroRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatarRing: { padding: 2, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.85)' },
  levelPill: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', backgroundColor: 'rgba(255,255,255,0.18)', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5, maxWidth: '100%' },
  levelText: { color: '#FFFFFF', fontSize: 12.5, fontWeight: '700', flexShrink: 1 },
  hello: { color: '#FFFFFF', fontSize: 28, lineHeight: 33, fontWeight: '800', letterSpacing: -0.6 },
  org: { color: '#FFFFFF', fontSize: 14, opacity: 1 },
  lineBox: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: 'rgba(0,0,0,0.16)', borderRadius: 14, paddingHorizontal: 12, paddingVertical: 10 },
  line: { color: '#FFFFFF', fontSize: 14.5, lineHeight: 20, flex: 1, fontWeight: '600' },
  banner: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 20 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-start' },
  action: { alignItems: 'center', gap: 8, paddingVertical: 12, paddingHorizontal: 4, borderRadius: 18, minWidth: 92, flexGrow: 1 },
  attRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
});
