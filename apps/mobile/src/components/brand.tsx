import { useEffect, useRef } from 'react';
import { AccessibilityInfo, Animated, Easing, Image, View } from 'react-native';
import { useTheme } from '../lib/session';
import logoDark from '../../assets/brand/sampforce-logo-dark.png';
import logoLight from '../../assets/brand/sampforce-logo-light.png';
import mark from '../../assets/brand/sampforce-mark.png';

/*
 * The real SampForce logo (the same files as the website and the web app, apps/web/public/brand), bundled with the
 * app so it shows offline and before sign-in. An organisation's own logo from the Configuration Center still wins
 * where the app shows the organisation (BrandMark in ui.tsx).
 */

/** The SampForce mark: the lightning bolt with its speed lines and spark. */
export function SampForceMark({ size = 32, label }: { size?: number; label?: string }) {
  return (
    <Image
      source={mark}
      resizeMode="contain"
      accessibilityIgnoresInvertColors
      {...(label ? { accessibilityLabel: label, accessible: true, role: 'img' as const } : { 'aria-hidden': true })}
      style={{ width: size, height: size }}
      testID="sampforce-mark"
    />
  );
}

/** The full logo: mark, "SampForce", "Sell. Close. Grow. by Sampledge". `tone` follows the background behind it. */
export function SampForceLogo({ height = 48, tone }: { height?: number; tone?: 'onLight' | 'onDark' }) {
  const th = useTheme();
  const dark = tone ? tone === 'onDark' : th.dark;
  return <Image source={dark ? logoDark : logoLight} resizeMode="contain" accessibilityIgnoresInvertColors accessible role="img" accessibilityLabel="SampForce by Sampledge" style={{ height, width: (height * 711) / 192 }} testID="sampforce-logo" />;
}

/** The mark, gently pulsing: shown while something loads. Still when the person asked for less motion. */
export function SampForcePulse({ size = 44 }: { size?: number }) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    let stop = false;
    void AccessibilityInfo.isReduceMotionEnabled().then((reduce) => {
      if (stop || reduce) return;
      Animated.loop(Animated.sequence([Animated.timing(v, { toValue: 1, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true }), Animated.timing(v, { toValue: 0, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true })])).start();
    });
    return () => {
      stop = true;
      v.stopAnimation();
    };
  }, [v]);
  return (
    <View aria-hidden importantForAccessibility="no-hide-descendants" style={{ alignItems: 'center' }}>
      <Animated.View style={{ opacity: v.interpolate({ inputRange: [0, 1], outputRange: [0.7, 1] }), transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.92, 1.06] }) }] }}>
        <SampForceMark size={size} />
      </Animated.View>
    </View>
  );
}
