import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { type ComponentProps, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform, Pressable, type PressableProps, StyleSheet, Text, type TextStyle, View, type ViewStyle } from 'react-native';
import Svg, { Circle, Defs, G, Path, Pattern, RadialGradient, Rect, Stop, LinearGradient as SvgLinear } from 'react-native-svg';
import { useSession, useTheme } from '../lib/session';
import { alpha, mix } from '../lib/theme';

/*
 * The redesign's visual effects (ADR 0122): moving gradient backdrops, glassy 3D-feeling cards, glossy gradient icons,
 * count-up figures, progress rings and small charts. Everything animates with React Native's Animated on the native
 * driver (transforms and opacity only), loops only where it is worth it, and stops entirely when the Super Workspace
 * chose "off" or the phone asks to reduce motion.
 */

type IconName = ComponentProps<typeof Ionicons>['name'];
export type Motion = 'full' | 'reduced' | 'off';

let systemReduced = false;
void AccessibilityInfo.isReduceMotionEnabled?.()
  .then((v) => (systemReduced = v))
  .catch(() => undefined);
AccessibilityInfo.addEventListener?.('reduceMotionChanged', (v) => (systemReduced = v));

/** How much to move: the Super Workspace's choice, never more than the phone's own reduce-motion setting allows. */
export function useMotion(): Motion {
  const s = useSession();
  const [reduced, setReduced] = useState(systemReduced);
  useEffect(() => {
    const sub = AccessibilityInfo.addEventListener?.('reduceMotionChanged', setReduced);
    return () => sub?.remove();
  }, []);
  const chosen = s.status === 'signedIn' ? (s.config.appearance?.motion ?? 'full') : 'full';
  if (chosen === 'off') return 'off';
  return reduced ? 'reduced' : chosen;
}

const native = Platform.OS !== 'web';

/** A value that goes 0 → 1 → 0 forever while motion is full; still otherwise. */
function useDrift(ms: number, motion: Motion, start = 0) {
  const v = useRef(new Animated.Value(start)).current;
  useEffect(() => {
    if (motion !== 'full') return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(v, { toValue: 1, duration: ms, easing: Easing.inOut(Easing.sin), useNativeDriver: native }),
        Animated.timing(v, { toValue: 0, duration: ms, easing: Easing.inOut(Easing.sin), useNativeDriver: native }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [ms, motion, v]);
  return v;
}

/** A soft round glow drawn with a radial gradient, used for the moving blobs. */
function Blob({ color, size }: { color: string; size: number }) {
  const id = useMemo(() => `b${Math.random().toString(36).slice(2, 8)}`, []);
  return (
    <Svg width={size} height={size} pointerEvents="none">
      <Defs>
        <RadialGradient id={id} cx="50%" cy="50%" r="50%">
          <Stop offset="0" stopColor={color} stopOpacity={0.55} />
          <Stop offset="0.6" stopColor={color} stopOpacity={0.18} />
          <Stop offset="1" stopColor={color} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Circle cx={size / 2} cy={size / 2} r={size / 2} fill={`url(#${id})`} />
    </Svg>
  );
}

/**
 * The moving background behind every screen: the theme's gradient, three glowing blobs drifting slowly, and a faint
 * dot pattern. Purely decorative and hidden from screen readers.
 */
export function Aurora({ intensity = 1 }: { intensity?: number }) {
  const th = useTheme();
  const motion = useMotion();
  const a = useDrift(9000, motion);
  const b = useDrift(12000, motion, 1);
  const c = useDrift(15000, motion, 0.5);
  const move = (v: Animated.Value, x: number, y: number) => ({ transform: [{ translateX: v.interpolate({ inputRange: [0, 1], outputRange: [-x, x] }) }, { translateY: v.interpolate({ inputRange: [0, 1], outputRange: [y, -y] }) }] });
  return (
    <View pointerEvents="none" aria-hidden importantForAccessibility="no-hide-descendants" style={StyleSheet.absoluteFill}>
      <LinearGradient colors={th.backdrop} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      <Animated.View style={[{ position: 'absolute', top: -120, left: -100, opacity: 0.9 * intensity }, move(a, 40, 30)]}>
        <Blob color={th.primary} size={380} />
      </Animated.View>
      <Animated.View style={[{ position: 'absolute', top: 160, right: -140, opacity: 0.75 * intensity }, move(b, 30, 40)]}>
        <Blob color={th.accent} size={420} />
      </Animated.View>
      <Animated.View style={[{ position: 'absolute', bottom: -160, left: 20, opacity: 0.6 * intensity }, move(c, 50, 20)]}>
        <Blob color={th.glow} size={360} />
      </Animated.View>
      <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
        <Defs>
          <Pattern id="dots" width={22} height={22} patternUnits="userSpaceOnUse">
            <Circle cx={2} cy={2} r={1} fill={th.dark ? '#FFFFFF' : th.primary} opacity={th.dark ? 0.06 : 0.07} />
          </Pattern>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#dots)" />
      </Svg>
    </View>
  );
}

/**
 * A glossy, layered "3D" icon: a gradient tile with a light top edge, a darker base and a soft coloured shadow.
 * `color` picks the tile's hue; by default the theme's primary → accent.
 */
export function GradientIcon({ name, size = 44, color, colors, label }: { name: IconName; size?: number; color?: string; colors?: [string, string]; label?: string }) {
  const th = useTheme();
  const [from, to] = colors ?? (color ? [mix(color, '#FFFFFF', 0.12), mix(color, '#000000', 0.18)] : th.gradient);
  const r = size * 0.3;
  return (
    <View accessibilityLabel={label} role={label ? 'img' : undefined} aria-hidden={label ? undefined : true} style={{ width: size, height: size, borderRadius: r, shadowColor: from, shadowOpacity: th.dark ? 0.55 : 0.35, shadowRadius: size * 0.22, shadowOffset: { width: 0, height: size * 0.12 }, elevation: 6 }}>
      <LinearGradient colors={[from, to]} start={{ x: 0.1, y: 0 }} end={{ x: 0.9, y: 1 }} style={{ flex: 1, borderRadius: r, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
        <LinearGradient colors={['rgba(255,255,255,0.45)', 'rgba(255,255,255,0)']} start={{ x: 0.5, y: 0 }} end={{ x: 0.5, y: 0.55 }} style={{ position: 'absolute', top: 0, left: 0, right: 0, height: size * 0.55 }} />
        <View style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: size * 0.18, backgroundColor: 'rgba(0,0,0,0.12)' }} />
        <Ionicons aria-hidden name={name} size={size * 0.52} color="#FFFFFF" style={{ textShadowColor: 'rgba(0,0,0,0.25)', textShadowRadius: 3, textShadowOffset: { width: 0, height: 1 } }} />
      </LinearGradient>
    </View>
  );
}

/**
 * Enters with a short lift and a 3D tilt that settles flat (cards flip up into place); `index` staggers a list.
 * With reduced motion it only fades; with motion off it simply appears.
 */
export function Enter({ children, index = 0, style }: { children: ReactNode; index?: number; style?: ViewStyle | ViewStyle[] }) {
  const motion = useMotion();
  const v = useRef(new Animated.Value(motion === 'off' ? 1 : 0)).current;
  useEffect(() => {
    if (motion === 'off') return;
    Animated.timing(v, { toValue: 1, duration: motion === 'full' ? 520 : 240, delay: Math.min(index, 8) * 60, easing: Easing.out(Easing.cubic), useNativeDriver: native }).start();
  }, [index, motion, v]);
  const transform =
    motion === 'full'
      ? [{ perspective: 900 }, { translateY: v.interpolate({ inputRange: [0, 1], outputRange: [26, 0] }) }, { rotateX: v.interpolate({ inputRange: [0, 1], outputRange: ['18deg', '0deg'] }) }, { scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1] }) }]
      : [];
  return <Animated.View style={[style, { opacity: v, transform }]}>{children}</Animated.View>;
}

/** A pressable that dips slightly when touched and taps the phone's haptics (where it has them). */
export function PressScale({ children, style, onPress, haptic = true, ...rest }: PressableProps & { children: ReactNode; style?: ViewStyle | ViewStyle[]; haptic?: boolean }) {
  const motion = useMotion();
  const s = useRef(new Animated.Value(1)).current;
  const to = (x: number) => motion !== 'off' && Animated.spring(s, { toValue: x, useNativeDriver: native, speed: 40, bounciness: 6 }).start();
  return (
    <Pressable
      {...rest}
      onPressIn={(e) => {
        to(0.96);
        rest.onPressIn?.(e);
      }}
      onPressOut={(e) => {
        to(1);
        rest.onPressOut?.(e);
      }}
      onPress={(e) => {
        if (haptic && Platform.OS !== 'web') void Haptics.selectionAsync().catch(() => undefined);
        onPress?.(e);
      }}
    >
      <Animated.View style={[style, { transform: [{ scale: s }] }]}>{children}</Animated.View>
    </Pressable>
  );
}

/** A figure that counts up to its value when it appears (and to each new value). Screen readers get the final value. */
export function CountUp({ value, style, format = (n) => Math.round(n).toLocaleString() }: { value: number; style?: TextStyle | TextStyle[]; format?: (n: number) => string }) {
  const motion = useMotion();
  const [shown, setShown] = useState(motion === 'full' ? 0 : value);
  const from = useRef(motion === 'full' ? 0 : value);
  useEffect(() => {
    if (motion !== 'full' || !Number.isFinite(value)) {
      setShown(value);
      return;
    }
    const start = from.current;
    const began = Date.now();
    const ms = 700;
    let frame: ReturnType<typeof requestAnimationFrame>;
    const step = () => {
      const t = Math.min(1, (Date.now() - began) / ms);
      const eased = 1 - (1 - t) ** 3;
      setShown(start + (value - start) * eased);
      if (t < 1) frame = requestAnimationFrame(step);
      else from.current = value;
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [motion, value]);
  return (
    <Text style={style} accessibilityLabel={format(value)}>
      {format(shown)}
    </Text>
  );
}

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

/** A ring that fills to `progress` (0–1, more than 1 shows full with a glow), with content in the middle. */
export function ProgressRing({ progress, size = 96, stroke = 10, colors, children, label }: { progress: number; size?: number; stroke?: number; colors?: [string, string]; children?: ReactNode; label?: string }) {
  const th = useTheme();
  const motion = useMotion();
  const p = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
  const v = useRef(new Animated.Value(motion === 'off' ? p : 0)).current;
  useEffect(() => {
    if (motion === 'off') return v.setValue(p);
    Animated.timing(v, { toValue: p, duration: motion === 'full' ? 900 : 300, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
  }, [motion, p, v]);
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const id = useMemo(() => `ring${Math.random().toString(36).slice(2, 8)}`, []);
  const [c1, c2] = colors ?? th.gradient;
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }} accessibilityRole="progressbar" accessibilityLabel={label} accessibilityValue={{ min: 0, max: 100, now: Math.round(p * 100) }}>
      <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
        <Defs>
          <SvgLinear id={id} x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor={c1} />
            <Stop offset="1" stopColor={c2} />
          </SvgLinear>
        </Defs>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={alpha(th.muted, 0.18)} strokeWidth={stroke} fill="none" />
        <G rotation={-90} origin={`${size / 2}, ${size / 2}`}>
          <AnimatedCircle cx={size / 2} cy={size / 2} r={r} stroke={`url(#${id})`} strokeWidth={stroke} strokeLinecap="round" fill="none" strokeDasharray={`${circ} ${circ}`} strokeDashoffset={v.interpolate({ inputRange: [0, 1], outputRange: [circ, 0] })} />
        </G>
      </Svg>
      {children}
    </View>
  );
}

/** A thin bar that fills to `progress` with the theme's gradient (or a status colour). */
export function ProgressBar({ progress, color, height = 8, label }: { progress: number; color?: string; height?: number; label?: string }) {
  const th = useTheme();
  const motion = useMotion();
  const p = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
  const v = useRef(new Animated.Value(motion === 'off' ? p : 0)).current;
  useEffect(() => {
    if (motion === 'off') return v.setValue(p);
    Animated.timing(v, { toValue: p, duration: motion === 'full' ? 800 : 250, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
  }, [motion, p, v]);
  return (
    <View accessibilityRole="progressbar" accessibilityLabel={label} accessibilityValue={{ min: 0, max: 100, now: Math.round(p * 100) }} style={{ height, borderRadius: height, backgroundColor: alpha(th.muted, 0.18), overflow: 'hidden' }}>
      <Animated.View style={{ height, width: v.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }), borderRadius: height, overflow: 'hidden' }}>
        <LinearGradient colors={color ? [mix(color, '#FFFFFF', 0.15), color] : th.gradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ flex: 1 }} />
      </Animated.View>
    </View>
  );
}

/** Columns for a short series (a week, a month), growing in when shown. Labels under the first and last bars. */
export function Bars({ values, height = 72, color, labels }: { values: number[]; height?: number; color?: string; labels?: [string, string] }) {
  const th = useTheme();
  const motion = useMotion();
  const v = useRef(new Animated.Value(motion === 'off' ? 1 : 0)).current;
  useEffect(() => {
    if (motion === 'off') return;
    Animated.timing(v, { toValue: 1, duration: motion === 'full' ? 700 : 200, easing: Easing.out(Easing.cubic), useNativeDriver: native }).start();
  }, [motion, v]);
  const max = Math.max(1, ...values);
  const c = color ?? th.primary;
  return (
    <View aria-hidden>
      <Animated.View style={{ height, flexDirection: 'row', alignItems: 'flex-end', gap: 3, transform: [{ scaleY: v }], transformOrigin: 'bottom' } as ViewStyle}>
        {values.map((x, i) => (
          <View key={i} style={{ flex: 1, height: Math.max(3, (x / max) * height), borderRadius: 4, overflow: 'hidden' }}>
            <LinearGradient colors={[mix(c, '#FFFFFF', 0.25), c]} style={{ flex: 1 }} />
          </View>
        ))}
      </Animated.View>
      {labels ? (
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 }}>
          <Text style={{ color: th.muted, fontSize: 11 }}>{labels[0]}</Text>
          <Text style={{ color: th.muted, fontSize: 11 }}>{labels[1]}</Text>
        </View>
      ) : null}
    </View>
  );
}

/** A smooth line with a soft fill under it, for trends. */
export function Sparkline({ values, width = 120, height = 36, color }: { values: number[]; width?: number; height?: number; color?: string }) {
  const th = useTheme();
  const c = color ?? th.primary;
  const id = useMemo(() => `sp${Math.random().toString(36).slice(2, 8)}`, []);
  if (values.length < 2) return <View style={{ width, height }} />;
  const max = Math.max(1, ...values);
  const pts = values.map((x, i) => [(i / (values.length - 1)) * width, height - 3 - (x / max) * (height - 6)] as const);
  const d = pts.reduce((acc, [x, y], i) => {
    if (i === 0) return `M${x},${y}`;
    const [px, py] = pts[i - 1]!;
    const mx = (px + x) / 2;
    return `${acc} C${mx},${py} ${mx},${y} ${x},${y}`;
  }, '');
  return (
    <Svg width={width} height={height} aria-hidden>
      <Defs>
        <SvgLinear id={id} x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={c} stopOpacity={0.35} />
          <Stop offset="1" stopColor={c} stopOpacity={0} />
        </SvgLinear>
      </Defs>
      <Path d={`${d} L${width},${height} L0,${height} Z`} fill={`url(#${id})`} />
      <Path d={d} stroke={c} strokeWidth={2.2} fill="none" strokeLinecap="round" />
    </Svg>
  );
}

/** A placeholder block that shimmers while its content loads. */
export function Shimmer({ height = 16, width = '100%', radius = 10 }: { height?: number; width?: number | `${number}%`; radius?: number }) {
  const th = useTheme();
  const motion = useMotion();
  const v = useDrift(900, motion === 'off' ? 'off' : 'full');
  return <Animated.View aria-hidden style={{ height, width, borderRadius: radius, backgroundColor: th.raised, opacity: motion === 'off' ? 0.8 : v.interpolate({ inputRange: [0, 1], outputRange: [0.45, 1] }) }} />;
}

/** A small illustration for empty lists and errors: layered rings with an icon, in the theme's colours. */
export function Illustration({ icon, size = 120, tone }: { icon: IconName; size?: number; tone?: string }) {
  const th = useTheme();
  const motion = useMotion();
  const v = useDrift(2400, motion);
  const c = tone ?? th.primary;
  return (
    <View aria-hidden style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
        <Circle cx={size / 2} cy={size / 2} r={size / 2 - 2} fill={alpha(c, 0.08)} />
        <Circle cx={size / 2} cy={size / 2} r={size / 2.8} fill={alpha(c, 0.14)} />
        <Circle cx={size * 0.82} cy={size * 0.2} r={5} fill={alpha(th.accent, 0.7)} />
        <Circle cx={size * 0.16} cy={size * 0.74} r={4} fill={alpha(th.glow, 0.8)} />
      </Svg>
      <Animated.View style={{ transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [-4, 4] }) }] }}>
        <GradientIcon name={icon} size={size * 0.42} color={c} />
      </Animated.View>
    </View>
  );
}

/** A full-width button filled with the theme's gradient, with a glow underneath. */
export function GradientButton({ label, onPress, busy, disabled, icon, testID }: { label: string; onPress: () => void; busy?: boolean; disabled?: boolean; icon?: IconName; testID?: string }) {
  const th = useTheme();
  const off = disabled || busy;
  return (
    <PressScale accessibilityRole="button" accessibilityState={{ disabled: off, busy }} disabled={off} onPress={onPress} testID={testID} style={{ borderRadius: 16, shadowColor: th.primary, shadowOpacity: off ? 0 : 0.45, shadowRadius: 14, shadowOffset: { width: 0, height: 6 }, elevation: off ? 0 : 6, opacity: disabled ? 0.55 : 1 }}>
      <LinearGradient colors={th.gradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ minHeight: 54, borderRadius: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 18 }}>
        {icon ? <Ionicons aria-hidden name={icon} size={20} color={th.onPrimary} /> : null}
        <Text style={{ color: th.onPrimary, fontSize: 17, fontWeight: '800', textAlign: 'center', flexShrink: 1 }}>{label}</Text>
      </LinearGradient>
    </PressScale>
  );
}
