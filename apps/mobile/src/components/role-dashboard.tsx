import Ionicons from '@expo/vector-icons/Ionicons';
import {
  changeOf,
  type InsightActivity,
  INSIGHT_KPI_DEFS,
  INSIGHT_PERIOD_LABELS,
  INSIGHT_PERIODS,
  INSIGHT_SECTION_DEFS,
  type InsightPeriod,
  type InsightSection,
  type MobileInsights,
  type TargetPace,
  TARGET_METRIC_LABEL,
  TARGET_PERIOD_LABEL,
  type TargetMetric,
  type TargetPeriod,
} from '@dealflow/types';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppState, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { currentLanguage, t, tMaybe } from '../lib/i18n';
import { useApi, useSignedIn, useTheme } from '../lib/session';
import { alpha, mix, type Theme } from '../lib/theme';
import { Bars, CountUp, Enter, GradientIcon, PressScale, ProgressBar, ProgressRing, Sparkline } from './fx';
import { Avatar, Card, Chip, ErrorNote, Field, type IconName, Loading, SectionLabel } from './ui';

const SCOPE_TITLE: Record<MobileInsights['scope'], string> = { ORGANISATION: 'Organisation dashboard', TEAM: 'Team dashboard', SELF: 'My dashboard' };
const SCOPE_ICON: Record<MobileInsights['scope'], IconName> = { ORGANISATION: 'planet', TEAM: 'people', SELF: 'person' };
const PACE_LABEL: Record<TargetPace, string> = { achieved: 'Achieved', on_track: 'On track', attention: 'Needs attention', behind: 'Behind' };
const PACE_TONE: Record<TargetPace, 'success' | 'info' | 'warning' | 'danger'> = { achieved: 'success', on_track: 'info', attention: 'warning', behind: 'danger' };
const KPI_ICON: Record<string, IconName> = {
  leads_generated: 'business',
  leads_assigned: 'swap-horizontal',
  leads_contacted: 'chatbubbles',
  calls: 'call',
  emails_sent: 'paper-plane',
  emails_delivered: 'mail',
  emails_opened: 'mail-open',
  emails_replied: 'return-down-back',
  follow_ups_done: 'checkmark-done',
  follow_ups_pending: 'hourglass',
  meetings: 'calendar',
  rfqs_received: 'download',
  rfqs_submitted: 'cloud-upload',
  deals_won: 'trophy',
  deals_lost: 'close-circle',
  revenue: 'cash',
};
const KPI_HUE = ['#E11D48', '#0284C7', '#059669', '#7C3AED', '#EA580C', '#DB2777', '#4F46E5', '#0D9488'];
const ACTIVITY_ICON: Record<InsightActivity['kind'], IconName> = { company: 'business', call: 'call', email: 'mail', meeting: 'calendar', follow_up: 'checkmark-done', deal: 'briefcase', note: 'document-text', rfq: 'document-attach' };

const ymd = /^\d{4}-\d{2}-\d{2}$/;

function moneyOf(n: number, currency: string): string {
  try {
    return new Intl.NumberFormat(currentLanguage(), { style: 'currency', currency, maximumFractionDigits: 0 }).format(n);
  } catch {
    return `${currency} ${Math.round(n)}`;
  }
}
const short = (n: number) => (Math.abs(n) >= 10_000 ? new Intl.NumberFormat(currentLanguage(), { notation: 'compact', maximumFractionDigits: 1 }).format(n) : Math.round(n).toLocaleString(currentLanguage()));
const when = (iso: string) => {
  try {
    return new Date(iso).toLocaleString(currentLanguage(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  } catch {
    return iso.slice(0, 16).replace('T', ' ');
  }
};

/**
 * The role dashboard on home (ADR 0123): the organisation for the Super Workspace, the team for a manager, the person
 * for an executive, laid out in the sections and order the Super Workspace chose for the level. Every figure comes from
 * /mobile/insights, which works out the scope from the hierarchy; the phone only draws it, and refreshes as often as
 * the Super Workspace set while the screen is open.
 */
export function RoleDashboard() {
  const s = useSignedIn();
  const th = useTheme();
  const settings = s.config.insights;
  const [period, setPeriod] = useState<InsightPeriod>(settings?.defaultPeriod ?? 'today');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const tz = -new Date().getTimezoneOffset();
  const customReady = ymd.test(from) && ymd.test(to) && from <= to;
  const path = settings ? (period === 'custom' ? (customReady ? `/mobile/insights?period=custom&from=${from}&to=${to}&tz=${tz}` : null) : `/mobile/insights?period=${period}&tz=${tz}`) : null;
  const data = useApi<MobileInsights>(path);
  const reload = data.reload;
  useFocusEffect(useCallback(() => reload(), [reload]));

  // Refreshes while the screen is open and the app in front, as often as the Super Workspace chose.
  const every = settings?.refreshSeconds ?? 0;
  const [focused, setFocused] = useState(true);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  useEffect(() => {
    if (!every || !focused) return;
    const id = setInterval(() => {
      if (AppState.currentState === 'active') reload();
    }, every * 1000);
    return () => clearInterval(id);
  }, [every, focused, reload]);

  if (!settings) return null;
  const d = data.data;
  return (
    <View style={{ gap: 12 }} testID="role-dashboard">
      <Enter>
        <LinearGradient colors={[mix(th.primary, '#05070F', 0.45), mix(th.accent, '#05070F', 0.55)]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.header}>
          <View style={styles.headerRow}>
            <GradientIcon name={d ? SCOPE_ICON[d.scope] : 'stats-chart'} size={42} colors={['#FFFFFF33', '#FFFFFF11']} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text accessibilityRole="header" style={styles.headerTitle}>
                {d ? tMaybe(SCOPE_TITLE[d.scope]) : t('Performance dashboard')}
              </Text>
              {d ? (
                <Text style={styles.headerSub} numberOfLines={1}>
                  {d.title}
                </Text>
              ) : null}
            </View>
          </View>
          <View style={styles.periods} role="radiogroup" aria-label={t('Period')}>
            {INSIGHT_PERIODS.map((p) => {
              const on = p === period;
              return (
                <PressScale key={p} role="radio" aria-checked={on} accessibilityState={{ checked: on }} onPress={() => setPeriod(p)} style={[styles.period, { backgroundColor: on ? '#FFFFFF' : 'rgba(255,255,255,0.14)' }]}>
                  <Text style={{ color: on ? mix(th.primary, '#000000', 0.35) : '#FFFFFF', fontSize: 12.5, fontWeight: on ? '800' : '600' }}>{tMaybe(INSIGHT_PERIOD_LABELS[p])}</Text>
                </PressScale>
              );
            })}
          </View>
          {d && period !== 'custom' ? <Text style={styles.headerSub}>{t('Compared with the period before')}</Text> : null}
        </LinearGradient>
      </Enter>
      {period === 'custom' ? (
        <Card>
          <View style={styles.dates}>
            <View style={{ flex: 1, minWidth: 140 }}>
              <Field label={t('From (YYYY-MM-DD)')} value={from} onChangeText={setFrom} placeholder="2026-11-01" autoCapitalize="none" keyboardType="numbers-and-punctuation" error={from && !ymd.test(from) ? t('Use the form 2026-11-01.') : null} />
            </View>
            <View style={{ flex: 1, minWidth: 140 }}>
              <Field label={t('To (YYYY-MM-DD)')} value={to} onChangeText={setTo} placeholder="2026-11-30" autoCapitalize="none" keyboardType="numbers-and-punctuation" error={to && !ymd.test(to) ? t('Use the form 2026-11-01.') : ymd.test(from) && ymd.test(to) && from > to ? t('The end is before the start.') : null} />
            </View>
          </View>
        </Card>
      ) : null}
      {data.error && !d ? <ErrorNote message={tMaybe(data.error)} onRetry={reload} /> : null}
      {!d && data.loading ? <Loading /> : null}
      {d ? settings.sections.map((sec) => <Section key={sec} section={sec} d={d} th={th} charts={settings.charts} />) : null}
    </View>
  );
}

function Section({ section, d, th, charts }: { section: InsightSection; d: MobileInsights; th: Theme; charts: boolean }) {
  switch (section) {
    case 'today':
      return d.today ? <Today d={d} th={th} /> : null;
    case 'kpis':
      return d.kpis.length ? <Kpis d={d} th={th} /> : null;
    case 'team_size':
      return d.teamSize ? <TeamSize d={d} th={th} /> : null;
    case 'managers':
      return d.managers ? <Managers d={d} th={th} /> : null;
    case 'ranking':
      return d.ranking ? <Ranking d={d} th={th} /> : null;
    case 'inactive':
      return d.inactive ? <Inactive d={d} th={th} /> : null;
    case 'alerts':
      return d.alerts ? <Alerts d={d} th={th} /> : null;
    case 'targets':
      return d.targets ? <Targets d={d} th={th} /> : null;
    case 'queue':
      return d.queue ? <Queue d={d} th={th} /> : null;
    case 'trends':
      return d.trend && charts ? <Trends d={d} th={th} /> : null;
    case 'activity':
      return d.activity ? <Activity d={d} th={th} /> : null;
    case 'achievements':
      return d.achievements ? <Achievements d={d} th={th} /> : null;
  }
}

function Delta({ value, previous, th }: { value: number; previous: number | null; th: Theme }) {
  if (previous === null) return null;
  const c = changeOf(value, previous);
  if (c === null) return <Chip label={t('New')} tone="info" />;
  const up = c > 0;
  const flat = c === 0;
  const color = flat ? th.muted : up ? th.success : th.danger;
  return (
    <View style={[styles.delta, { backgroundColor: alpha(color, 0.12) }]} accessibilityLabel={flat ? t('No change') : t('{n}% compared with before', { n: (up ? '+' : '') + c })}>
      <Ionicons aria-hidden name={flat ? 'remove' : up ? 'arrow-up' : 'arrow-down'} size={11} color={color} />
      <Text style={{ color, fontSize: 11.5, fontWeight: '800' }}>{flat ? '0%' : `${Math.abs(c)}%`}</Text>
    </View>
  );
}

function Kpis({ d, th }: { d: MobileInsights; th: Theme }) {
  const { width } = useWindowDimensions();
  const cols = width >= 900 ? 4 : width >= 600 ? 3 : 2;
  return (
    <Card index={1}>
      <SectionLabel>{tMaybe(INSIGHT_SECTION_DEFS.kpis.label)}</SectionLabel>
      <View style={styles.grid}>
        {d.kpis.map((k, i) => {
          const def = INSIGHT_KPI_DEFS[k.key];
          const hue = KPI_HUE[i % KPI_HUE.length]!;
          return (
            <View key={k.key} style={[styles.kpi, { width: `${100 / cols - 2.5}%`, backgroundColor: th.raised, borderColor: alpha(hue, 0.25) }]} testID={`kpi-${k.key}`}>
              <View style={styles.kpiTop}>
                <GradientIcon name={KPI_ICON[k.key] ?? 'stats-chart'} size={30} color={hue} />
                <Delta value={k.value} previous={k.previous} th={th} />
              </View>
              <CountUp value={k.value} format={(n) => (def.money ? moneyOf(n, d.currency) : short(n))} style={[styles.kpiValue, { color: th.text }]} />
              <Text style={{ color: th.muted, fontSize: 12.5, fontWeight: '600' }} numberOfLines={2}>
                {tMaybe(def.label)}
              </Text>
              {k.key === 'emails_opened' && d.uncertainOpens ? <Text style={{ color: th.muted, fontSize: 11 }}>{t('+{n} possible (privacy proxy)', { n: d.uncertainOpens })}</Text> : null}
            </View>
          );
        })}
      </View>
    </Card>
  );
}

function Today({ d, th }: { d: MobileInsights; th: Theme }) {
  const x = d.today!;
  const ring = (label: string, value: number, target: number | null, icon: IconName, colors: [string, string]) => (
    <View style={styles.ringBox}>
      <ProgressRing progress={target ? value / target : value > 0 ? 1 : 0} size={92} stroke={10} colors={colors} label={target ? t('{label}: {n} of {target}', { label, n: value, target }) : `${label}: ${value}`}>
        <Ionicons aria-hidden name={icon} size={16} color={colors[0]} />
        <Text style={{ color: th.text, fontSize: 18, fontWeight: '800' }}>{value}</Text>
        {target ? <Text style={{ color: th.muted, fontSize: 11 }}>/ {target}</Text> : null}
      </ProgressRing>
      <Text style={{ color: th.text, fontSize: 12.5, fontWeight: '700', textAlign: 'center' }} numberOfLines={2}>
        {label}
      </Text>
    </View>
  );
  return (
    <Card index={0} accent>
      <SectionLabel>{tMaybe(INSIGHT_SECTION_DEFS.today.label)}</SectionLabel>
      <View style={styles.rings}>
        {ring(t('Leads'), x.leads, x.leadTarget, 'business', ['#F43F5E', '#F97316'])}
        {ring(t('Calls'), x.calls, x.callTarget, 'call', ['#0EA5E9', '#6366F1'])}
        {ring(t('Emails'), x.emails, null, 'paper-plane', ['#10B981', '#84CC16'])}
        {ring(t('Follow-ups'), x.followUpsDone, null, 'checkmark-done', ['#A855F7', '#EC4899'])}
      </View>
    </Card>
  );
}

function TeamSize({ d, th }: { d: MobileInsights; th: Theme }) {
  const x = d.teamSize!;
  const tile = (label: string, n: number, icon: IconName, color: string) => (
    <View style={[styles.sizeTile, { backgroundColor: th.raised }]}>
      <GradientIcon name={icon} size={36} color={color} />
      <CountUp value={n} style={{ color: th.text, fontSize: 22, fontWeight: '800' }} />
      <Text style={{ color: th.muted, fontSize: 12.5, fontWeight: '600', textAlign: 'center' }}>{label}</Text>
    </View>
  );
  return (
    <Card index={2}>
      <SectionLabel>{tMaybe(INSIGHT_SECTION_DEFS.team_size.label)}</SectionLabel>
      <View style={styles.sizeRow}>
        {tile(t('Employees'), x.employees, 'people', '#0284C7')}
        {tile(t('Managers'), x.managers, 'ribbon', '#7C3AED')}
        {tile(t('Executives'), x.executives, 'person', '#059669')}
      </View>
    </Card>
  );
}

function Managers({ d, th }: { d: MobileInsights; th: Theme }) {
  const rows = d.managers!;
  const max = Math.max(1, ...rows.map((r) => r.revenue || r.leads));
  return (
    <Card index={3}>
      <SectionLabel>{tMaybe(INSIGHT_SECTION_DEFS.managers.label)}</SectionLabel>
      {!rows.length ? <Text style={{ color: th.muted }}>{t('No manager workspaces yet.')}</Text> : null}
      {rows.map((r, i) => (
        <View key={r.workspaceId} style={[styles.mgr, { borderTopColor: th.border, borderTopWidth: i ? StyleSheet.hairlineWidth : 0 }]}>
          <View style={styles.rowBetween}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={{ color: th.text, fontSize: 15, fontWeight: '700' }} numberOfLines={1}>
                {r.name}
              </Text>
              <Text style={{ color: th.muted, fontSize: 12.5 }} numberOfLines={1}>
                {r.manager ?? '—'} · {t('{n} people', { n: r.people })}
              </Text>
            </View>
            {r.targetPercent !== null ? <Chip label={`${Math.round(r.targetPercent)}%`} tone={r.targetPercent >= 100 ? 'success' : 'primary'} /> : null}
          </View>
          <ProgressBar progress={(r.revenue || r.leads) / max} label={r.name} />
          <View style={styles.stats}>
            <Stat th={th} label={t('Leads')} value={short(r.leads)} />
            <Stat th={th} label={t('Contacted')} value={short(r.contacted)} />
            <Stat th={th} label={t('Emails')} value={short(r.emails)} />
            <Stat th={th} label={t('Follow-ups')} value={short(r.followUpsDone)} />
            <Stat th={th} label={t('Won')} value={short(r.dealsWon)} />
            <Stat th={th} label={t('Revenue')} value={moneyOf(r.revenue, d.currency)} />
          </View>
        </View>
      ))}
    </Card>
  );
}

function Stat({ th, label, value }: { th: Theme; label: string; value: string }) {
  return (
    <View style={styles.stat}>
      <Text style={{ color: th.text, fontSize: 14, fontWeight: '800' }}>{value}</Text>
      <Text style={{ color: th.muted, fontSize: 11 }}>{label}</Text>
    </View>
  );
}

const MEDAL = ['#F5B301', '#A8B3C7', '#D97706'];

function Ranking({ d, th }: { d: MobileInsights; th: Theme }) {
  const rows = d.ranking!.filter((p) => p.score > 0);
  const max = Math.max(1, ...rows.map((p) => p.score));
  return (
    <Card index={4}>
      <SectionLabel>{tMaybe(INSIGHT_SECTION_DEFS.ranking.label)}</SectionLabel>
      {!rows.length ? <Text style={{ color: th.muted }}>{t('Nobody has results in this period yet.')}</Text> : null}
      {rows.slice(0, 10).map((p, i) => (
        <View key={p.userId} style={styles.rankRow} testID={`rank-${i + 1}`}>
          <View style={[styles.rankNo, { backgroundColor: i < 3 ? MEDAL[i] : th.raised }]}>
            {i < 3 ? <Ionicons aria-hidden name="trophy" size={13} color="#FFFFFF" /> : <Text style={{ color: th.text, fontWeight: '800', fontSize: 12 }}>{i + 1}</Text>}
          </View>
          <Avatar name={p.name} photoUrl={p.photoUrl} size={36} />
          <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
            <View style={styles.rowBetween}>
              <Text style={{ color: th.text, fontSize: 14.5, fontWeight: '700', flexShrink: 1 }} numberOfLines={1}>
                {p.name}
              </Text>
              <Text style={{ color: th.primaryText, fontSize: 13, fontWeight: '800' }}>{short(p.score)}</Text>
            </View>
            <ProgressBar progress={p.score / max} height={6} label={p.name} />
            <Text style={{ color: th.muted, fontSize: 11.5 }} numberOfLines={1}>
              {t('{leads} leads · {emails} emails · {won} won', { leads: p.leads, emails: p.emails, won: p.dealsWon })}
            </Text>
          </View>
        </View>
      ))}
    </Card>
  );
}

function Inactive({ d, th }: { d: MobileInsights; th: Theme }) {
  const rows = d.inactive!;
  return (
    <Card index={5}>
      <SectionLabel>{tMaybe(INSIGHT_SECTION_DEFS.inactive.label)}</SectionLabel>
      {!rows.length ? (
        <View style={styles.rowStart}>
          <Ionicons aria-hidden name="sparkles" size={18} color={th.success} />
          <Text style={{ color: th.text }}>{t('Everyone has activity in this period.')}</Text>
        </View>
      ) : null}
      {rows.map((p) => (
        <View key={p.userId} style={styles.rowStart}>
          <Avatar name={p.name} photoUrl={p.photoUrl} size={32} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={{ color: th.text, fontSize: 14.5, fontWeight: '600' }} numberOfLines={1}>
              {p.name}
            </Text>
            <Text style={{ color: th.muted, fontSize: 12 }} numberOfLines={1}>
              {p.workspace ?? ''}
              {p.lastActiveAt ? ` · ${t('Last active {time}', { time: when(p.lastActiveAt) })}` : ` · ${t('Nothing logged yet')}`}
            </Text>
          </View>
        </View>
      ))}
    </Card>
  );
}

function Alerts({ d, th }: { d: MobileInsights; th: Theme }) {
  const rows = d.alerts!;
  const tone = (k: string) => (k === 'target_behind' || k === 'overdue_follow_ups' ? th.danger : th.warning);
  return (
    <Card index={6}>
      <SectionLabel>{tMaybe(INSIGHT_SECTION_DEFS.alerts.label)}</SectionLabel>
      {!rows.length ? (
        <View style={styles.rowStart}>
          <Ionicons aria-hidden name="shield-checkmark" size={18} color={th.success} />
          <Text style={{ color: th.text }}>{t('Nothing needs attention.')}</Text>
        </View>
      ) : null}
      {rows.map((a, i) => (
        <View key={`${a.kind}-${i}`} style={[styles.alert, { backgroundColor: alpha(tone(a.kind), 0.1), borderColor: alpha(tone(a.kind), 0.35) }]}>
          <Ionicons aria-hidden name={a.kind === 'no_activity' ? 'moon' : a.kind === 'target_behind' ? 'trending-down' : 'alarm'} size={18} color={tone(a.kind)} />
          <Text style={{ color: th.text, fontSize: 14, flex: 1 }}>
            {tMaybe(a.text)}
            {a.who ? ` · ${a.who}` : ''}
          </Text>
          <Text style={{ color: tone(a.kind), fontWeight: '800' }}>{a.kind === 'target_behind' ? `${a.count}%` : a.count}</Text>
        </View>
      ))}
    </Card>
  );
}

function Targets({ d, th }: { d: MobileInsights; th: Theme }) {
  const rows = d.targets!;
  return (
    <Card index={7}>
      <SectionLabel>{tMaybe(INSIGHT_SECTION_DEFS.targets.label)}</SectionLabel>
      {!rows.length ? <Text style={{ color: th.muted }}>{t('No targets are running.')}</Text> : null}
      <View style={styles.targetGrid}>
        {rows.map((x) => {
          const color = x.pace === 'achieved' ? th.success : x.pace === 'on_track' ? th.info : x.pace === 'attention' ? th.warning : th.danger;
          return (
            <View key={x.id} style={[styles.target, { backgroundColor: th.raised }]}>
              <ProgressRing progress={x.percent / 100} size={84} stroke={9} colors={[mix(color, '#FFFFFF', 0.2), color]} label={`${tMaybe(TARGET_METRIC_LABEL[x.metric as TargetMetric] ?? x.metric)} ${Math.round(x.percent)}%`}>
                <Text style={{ color: th.text, fontWeight: '800', fontSize: 16 }}>{Math.round(x.percent)}%</Text>
              </ProgressRing>
              <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                <Text style={{ color: th.text, fontWeight: '700', fontSize: 14 }} numberOfLines={2}>
                  {tMaybe(TARGET_METRIC_LABEL[x.metric as TargetMetric] ?? x.metric)} · {tMaybe(TARGET_PERIOD_LABEL[x.period as TargetPeriod] ?? x.period)}
                </Text>
                <Text style={{ color: th.muted, fontSize: 12.5 }} numberOfLines={1}>
                  {x.workspace} · {short(x.achieved)} / {short(x.amount)}
                </Text>
                <Chip label={tMaybe(PACE_LABEL[x.pace])} tone={PACE_TONE[x.pace]} />
              </View>
            </View>
          );
        })}
      </View>
    </Card>
  );
}

function Queue({ d, th }: { d: MobileInsights; th: Theme }) {
  const router = useRouter();
  const rows = d.queue!;
  return (
    <Card index={2} accent>
      <SectionLabel>{tMaybe(INSIGHT_SECTION_DEFS.queue.label)}</SectionLabel>
      {!rows.length ? (
        <View style={styles.rowStart}>
          <Ionicons aria-hidden name="happy" size={18} color={th.success} />
          <Text style={{ color: th.text }}>{t('All caught up. Nothing due today.')}</Text>
        </View>
      ) : null}
      {rows.map((q) => (
        <PressScale key={q.id} accessibilityRole="button" accessibilityLabel={`${q.title}${q.overdue ? `, ${t('Overdue')}` : ''}`} onPress={() => router.push(q.route as never)} style={[styles.queue, { borderColor: q.overdue ? alpha(th.danger, 0.45) : th.border, backgroundColor: th.raised }]}>
          <Ionicons aria-hidden name={q.kind === 'follow_up' ? 'call' : 'checkbox'} size={18} color={q.overdue ? th.danger : th.primaryText} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={{ color: th.text, fontSize: 14.5, fontWeight: '700' }} numberOfLines={2}>
              {q.title}
            </Text>
            <Text style={{ color: q.overdue ? th.danger : th.muted, fontSize: 12 }} numberOfLines={1}>
              {q.overdue ? t('Overdue') : t('Due today')}
              {q.company ? ` · ${q.company}` : ''}
            </Text>
          </View>
          <Ionicons aria-hidden name="chevron-forward" size={16} color={th.muted} />
        </PressScale>
      ))}
    </Card>
  );
}

function Trends({ d, th }: { d: MobileInsights; th: Theme }) {
  const points = d.trend!;
  const { width } = useWindowDimensions();
  const w = Math.min(520, width - 80);
  const first = points[0]?.day ?? '';
  const last = points.at(-1)?.day ?? '';
  const total = (k: 'leads' | 'emails' | 'followUps') => points.reduce((n, p) => n + p[k], 0);
  const line = useMemo(
    () => [
      { key: 'leads' as const, label: t('Leads'), color: '#F43F5E' },
      { key: 'emails' as const, label: t('Emails'), color: '#0EA5E9' },
      { key: 'followUps' as const, label: t('Follow-ups'), color: '#10B981' },
    ],
    [],
  );
  return (
    <Card index={8}>
      <SectionLabel>{tMaybe(INSIGHT_SECTION_DEFS.trends.label)}</SectionLabel>
      {points.length > 1 ? (
        <Bars values={points.map((p) => p.leads + p.emails + p.followUps)} height={70} labels={[first.slice(5), last.slice(5)]} />
      ) : null}
      {line.map((l) => (
        <View key={l.key} style={styles.trendRow}>
          <View style={{ width: 92 }}>
            <Text style={{ color: th.text, fontSize: 13.5, fontWeight: '700' }}>{l.label}</Text>
            <Text style={{ color: th.muted, fontSize: 12 }}>{short(total(l.key))}</Text>
          </View>
          <Sparkline values={points.map((p) => p[l.key])} width={Math.max(120, w - 110)} height={34} color={l.color} />
        </View>
      ))}
    </Card>
  );
}

function Activity({ d, th }: { d: MobileInsights; th: Theme }) {
  const rows = d.activity!;
  return (
    <Card index={9}>
      <SectionLabel>{tMaybe(INSIGHT_SECTION_DEFS.activity.label)}</SectionLabel>
      {!rows.length ? <Text style={{ color: th.muted }}>{t('No activity in this period.')}</Text> : null}
      {rows.map((a, i) => (
        <View key={a.id} style={styles.timeline}>
          <View style={styles.timelineRail}>
            <GradientIcon name={ACTIVITY_ICON[a.kind]} size={28} color={KPI_HUE[i % KPI_HUE.length]} />
            {i < rows.length - 1 ? <View style={[styles.rail, { backgroundColor: th.border }]} /> : null}
          </View>
          <View style={{ flex: 1, minWidth: 0, paddingBottom: 10 }}>
            <Text style={{ color: th.text, fontSize: 14, fontWeight: '600' }} numberOfLines={2}>
              {a.text}
            </Text>
            <Text style={{ color: th.muted, fontSize: 12 }} numberOfLines={1}>
              {d.scope === 'SELF' ? '' : `${a.who} · `}
              {when(a.at)}
            </Text>
          </View>
        </View>
      ))}
    </Card>
  );
}

function Achievements({ d, th }: { d: MobileInsights; th: Theme }) {
  const rows = d.achievements!;
  return (
    <Card index={10}>
      <SectionLabel>{tMaybe(INSIGHT_SECTION_DEFS.achievements.label)}</SectionLabel>
      {!rows.length ? <Text style={{ color: th.muted }}>{t('Your first badge is one good day away.')}</Text> : null}
      <View style={styles.badges}>
        {rows.map((a, i) => (
          <View key={a.id} style={[styles.badge, { backgroundColor: th.raised }]}>
            <GradientIcon name={i % 2 ? 'medal' : 'trophy'} size={40} color={MEDAL[i % 3]} />
            <Text style={{ color: th.text, fontSize: 12.5, fontWeight: '700', textAlign: 'center' }} numberOfLines={2}>
              {tMaybe(a.title)}
            </Text>
            <Text style={{ color: th.muted, fontSize: 11 }}>{when(a.at)}</Text>
          </View>
        ))}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  header: { borderRadius: 24, padding: 16, gap: 12 },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  headerTitle: { color: '#FFFFFF', fontSize: 20, fontWeight: '800' },
  headerSub: { color: 'rgba(255,255,255,0.85)', fontSize: 13 },
  periods: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  period: { paddingHorizontal: 11, paddingVertical: 7, borderRadius: 999 },
  dates: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  kpi: { flexGrow: 1, minWidth: 140, padding: 12, borderRadius: 18, gap: 6, borderWidth: 1 },
  kpiTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 6 },
  kpiValue: { fontSize: 22, fontWeight: '800' },
  delta: { flexDirection: 'row', alignItems: 'center', gap: 2, paddingHorizontal: 6, paddingVertical: 3, borderRadius: 999 },
  rings: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-around', rowGap: 12 },
  ringBox: { alignItems: 'center', gap: 6, width: 100 },
  sizeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  sizeTile: { flexGrow: 1, flexBasis: 90, alignItems: 'center', gap: 4, padding: 12, borderRadius: 18 },
  mgr: { gap: 8, paddingVertical: 10 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  rowStart: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4 },
  stats: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  stat: { minWidth: 70, flexGrow: 1 },
  rankRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 },
  rankNo: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  alert: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: 14, borderWidth: 1 },
  targetGrid: { gap: 10 },
  target: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 10, borderRadius: 18 },
  queue: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 14, borderWidth: 1 },
  trendRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  timeline: { flexDirection: 'row', gap: 10 },
  timelineRail: { alignItems: 'center', width: 28 },
  rail: { width: 2, flex: 1, marginTop: 2 },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  badge: { width: 104, flexGrow: 1, alignItems: 'center', gap: 4, padding: 10, borderRadius: 16 },
});
