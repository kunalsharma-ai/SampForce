import { AVAILABILITY_LABEL, type AvailabilityMe, type AvailabilityStatus, type AvailabilityTeam } from '@dealflow/types';
import { Redirect, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { GradientIcon, ProgressRing } from '../../src/components/fx';
import { Avatar, Body, Button, Card, Chip, ErrorNote, Loading, Screen, SectionLabel, Title } from '../../src/components/ui';
import { currentLanguage, t, tMaybe } from '../../src/lib/i18n';
import { useApi, useController, useSignedIn, useTheme } from '../../src/lib/session';

const TONE: Record<AvailabilityStatus, 'success' | 'info' | 'warning' | 'danger' | 'primary'> = {
  AVAILABLE: 'success',
  WORKING: 'info',
  ON_BREAK: 'warning',
  AWAY: 'danger',
  CHECKED_OUT: 'primary',
};
const ICON: Record<AvailabilityStatus, 'checkmark-circle' | 'laptop' | 'cafe' | 'moon' | 'log-out'> = {
  AVAILABLE: 'checkmark-circle',
  WORKING: 'laptop',
  ON_BREAK: 'cafe',
  AWAY: 'moon',
  CHECKED_OUT: 'log-out',
};
/** A working day for the ring: 8 hours. */
const DAY_MINUTES = 8 * 60;

const time = (iso: string | null | undefined) => {
  if (!iso) return '–';
  try {
    return new Date(iso).toLocaleTimeString(currentLanguage(), { hour: '2-digit', minute: '2-digit' });
  } catch {
    return iso.slice(11, 16);
  }
};
const hm = (minutes: number) => t('{h} h {m} min', { h: Math.floor(minutes / 60), m: minutes % 60 });

/**
 * Attendance on the phone (ADR 0122): check in, take a break, resume and check out, the same working session the web
 * header records (ADR 0081), with today's worked and break time. The Super Workspace switches the module on or off per
 * level; with it off the server refuses these requests from phones. People who may see others (a manager's team, the
 * Super Workspace's organisation) also see who is in, as the server scopes it.
 */
export default function Attendance() {
  const s = useSignedIn();
  const c = useController();
  const th = useTheme();
  const on = s.config.modules.some((m) => m.key === 'attendance');
  const me = useApi<AvailabilityMe>(on ? '/availability/me' : null);
  const team = useApi<AvailabilityTeam>(on ? '/availability/team' : null);
  const [now, setNow] = useState<AvailabilityMe | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reloadMe = me.reload;
  const reloadTeam = team.reload;
  useFocusEffect(
    useCallback(() => {
      reloadMe();
      reloadTeam();
    }, [reloadMe, reloadTeam]),
  );
  useEffect(() => setNow(me.data), [me.data]);
  // The clock keeps moving while the screen is open.
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((x) => x + 1), 30_000);
    return () => clearInterval(id);
  }, []);

  if (!on) return <Redirect href="/" />;
  const act = async (path: string) => {
    setBusy(path);
    setError(null);
    try {
      setNow(await c.api.post<AvailabilityMe>(`/availability/${path}`));
      reloadTeam();
    } catch (e) {
      if (!c.report(e)) setError(e instanceof Error ? e.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(null);
    }
  };

  const status = now?.status ?? 'CHECKED_OUT';
  const session = now?.session ?? null;
  const open = !!session && !session.checkedOutAt;
  const worked = session?.workedMinutes ?? 0;
  const others = (team.data?.people ?? []).filter((p) => !p.isMe);

  return (
    <Screen refreshing={me.loading && !!me.data} onRefresh={() => { reloadMe(); reloadTeam(); }}>
      {me.error && !me.data ? <ErrorNote message={me.error} onRetry={reloadMe} /> : null}
      {!me.data && me.loading ? <Loading /> : null}
      {now ? (
        <Card accent>
          <View style={styles.hero}>
            <ProgressRing progress={Math.min(1, worked / DAY_MINUTES)} size={132} stroke={12} label={t('Worked today: {time}', { time: hm(worked) })}>
              <GradientIcon name={ICON[status]} size={46} />
            </ProgressRing>
            <View style={{ flex: 1, minWidth: 160, gap: 6 }}>
              <Title>{tMaybe(AVAILABILITY_LABEL[status])}</Title>
              {now.since ? <Body muted>{t('Since {time}', { time: time(now.since) })}</Body> : null}
              {now.autoAway ? <Body muted>{t('Away because SampForce was not open for a while.')}</Body> : null}
              <View style={styles.chips}>
                <Chip icon="time" label={t('Worked {time}', { time: hm(worked) })} tone="info" />
                <Chip icon="cafe" label={t('Breaks {time}', { time: hm(session?.breakMinutes ?? 0) })} tone="warning" />
              </View>
            </View>
          </View>
          {error ? <ErrorNote message={tMaybe(error)} /> : null}
          <View style={{ gap: 10 }}>
            {!open ? <Button label={t('Check in')} icon="log-in" busy={busy === 'check-in'} onPress={() => void act('check-in')} /> : null}
            {open && status !== 'ON_BREAK' ? <Button kind="secondary" label={t('Take a break')} icon="cafe" busy={busy === 'break'} onPress={() => void act('break')} /> : null}
            {open && status === 'ON_BREAK' ? <Button label={t('Back to work')} icon="play" busy={busy === 'resume'} onPress={() => void act('resume')} /> : null}
            {open ? <Button kind="danger" label={t('Check out')} icon="log-out" busy={busy === 'check-out'} onPress={() => void act('check-out')} /> : null}
          </View>
        </Card>
      ) : null}
      {session ? (
        <Card index={1}>
          <SectionLabel>{t('Today')}</SectionLabel>
          <View style={styles.timeline}>
            <Line th={th} icon="log-in" label={t('Checked in')} value={time(session.checkedInAt)} />
            {session.breaks.map((b, i) => (
              <Line key={b.start} th={th} icon="cafe" label={t('Break {n}', { n: i + 1 })} value={`${time(b.start)} – ${b.end ? time(b.end) : t('now')}`} />
            ))}
            {session.checkedOutAt ? <Line th={th} icon="log-out" label={t('Checked out')} value={time(session.checkedOutAt)} /> : null}
          </View>
        </Card>
      ) : null}
      {team.data && team.data.scope !== 'SELF' && others.length ? (
        <Card index={2}>
          <SectionLabel>{team.data.scope === 'ORGANISATION' ? t('Whole organisation') : t('Your team')}</SectionLabel>
          <View style={styles.chips}>
            {(['WORKING', 'AVAILABLE', 'ON_BREAK', 'AWAY', 'CHECKED_OUT'] as const).map((k) => (
              <Chip key={k} tone={TONE[k]} label={`${tMaybe(AVAILABILITY_LABEL[k])} ${team.data!.counts[k] ?? 0}`} />
            ))}
          </View>
          {others.map((p) => (
            <View key={p.userId} style={styles.person}>
              <Avatar name={p.name} photoUrl={p.photoUrl} size={36} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={{ color: th.text, fontSize: 15, fontWeight: '600' }} numberOfLines={1}>
                  {p.name}
                </Text>
                <Text style={{ color: th.muted, fontSize: 13 }} numberOfLines={1}>
                  {p.checkedInAt ? t('In at {time}', { time: time(p.checkedInAt) }) : t('Not checked in today')} · {hm(p.workedMinutes)}
                </Text>
              </View>
              <Chip tone={TONE[p.status]} label={tMaybe(AVAILABILITY_LABEL[p.status])} />
            </View>
          ))}
        </Card>
      ) : null}
    </Screen>
  );
}

function Line({ th, icon, label, value }: { th: ReturnType<typeof useTheme>; icon: 'log-in' | 'log-out' | 'cafe'; label: string; value: string }) {
  return (
    <View style={styles.line}>
      <GradientIcon name={icon} size={30} />
      <Text style={{ color: th.text, fontSize: 15, flex: 1 }}>{label}</Text>
      <Text style={{ color: th.muted, fontSize: 14 }}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  hero: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 16 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  timeline: { gap: 10 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  person: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 },
});
