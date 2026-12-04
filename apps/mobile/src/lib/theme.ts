import { MOBILE_PALETTE_DEFS, type MobilePaletteKey, type MobileResolvedConfig, type MobileThemeMode, readableTextOn } from '@dealflow/types';

/**
 * The app's colours (ADR 0122). A theme is a mode (light or dark) and a colour theme ("palette"): the organisation's
 * own brand colours or one of SampForce's palettes. The Super Workspace decides which are allowed and the default;
 * the person may pick among the allowed ones when the Super Workspace lets them (see look.ts).
 *
 * Every text colour here is checked against its background for WCAG AA (4.5:1) in test/theme.test.ts.
 */
export interface Theme {
  dark: boolean;
  palette: MobilePaletteKey;
  primary: string;
  onPrimary: string;
  /** The brand colour made dark or light enough to read as text on cards (WCAG AA, 4.5:1). */
  primaryText: string;
  accent: string;
  onAccent: string;
  /** The accent made readable as text on cards. */
  accentText: string;
  /** A light tint of the palette for glows and halos. */
  glow: string;
  /** Primary → accent: buttons, the header, the active tab. */
  gradient: [string, string];
  /** The screen's background, top to bottom. */
  backdrop: [string, string, string];
  background: string;
  card: string;
  /** A card drawn over the moving background: slightly see-through. */
  glass: string;
  /** A raised surface inside a card (chips, inputs). */
  raised: string;
  text: string;
  muted: string;
  border: string;
  shadow: string;
  /** Status colours, readable as text on cards. Green good, blue information, orange attention, red critical, purple achievement. */
  success: string;
  info: string;
  warning: string;
  danger: string;
  achievement: string;
}

/** SampForce's own colours, used before sign-in and when no configuration has loaded. */
export const BASE_PRIMARY = '#E11D48';

export interface LookChoice {
  mode: MobileThemeMode;
  palette: MobilePaletteKey;
}

/** The colours of a palette; 'brand' takes the organisation's primary and accent colours. */
export function paletteColors(palette: MobilePaletteKey, branding: Pick<MobileResolvedConfig['branding'], 'primaryColor' | 'accentColor'> | null): { primary: string; accent: string; glow: string } {
  if (palette === 'brand') {
    const primary = branding?.primaryColor ?? BASE_PRIMARY;
    const accent = branding?.accentColor ?? '#F97316';
    return { primary, accent, glow: mix(primary, '#FFFFFF', 0.45) };
  }
  return MOBILE_PALETTE_DEFS[palette];
}

/**
 * The theme for a look. `systemDark` is the phone's own setting, used when the mode is 'system'.
 * Older configurations without an appearance section pass the branding's own light/dark/system choice as the mode.
 */
export function themeFor(look: LookChoice, branding: Pick<MobileResolvedConfig['branding'], 'primaryColor' | 'accentColor'> | null, systemDark: boolean): Theme {
  const dark = look.mode === 'dark' || (look.mode === 'system' && systemDark);
  const { primary, accent, glow } = paletteColors(look.palette, branding);
  const card = dark ? '#101828' : '#FFFFFF';
  // Raised surfaces sit closer in tone to text than cards do, so readable-on-raised is readable on cards too.
  const raised = dark ? '#18223A' : '#F1F4F9';
  const background = dark ? '#070B16' : '#F5F7FB';
  const text = dark ? '#F8FAFC' : '#0B1220';
  return {
    dark,
    palette: look.palette,
    primary,
    onPrimary: readableTextOn(primary),
    primaryText: readableOn(primary, raised, dark ? '#FFFFFF' : '#000000'),
    accent,
    onAccent: readableTextOn(accent),
    accentText: readableOn(accent, raised, dark ? '#FFFFFF' : '#000000'),
    glow,
    gradient: [primary, accent],
    backdrop: dark ? [mix(primary, '#05070F', 0.78), '#070B16', mix(accent, '#05070F', 0.86)] : [mix(primary, '#FFFFFF', 0.86), '#F5F7FB', mix(accent, '#FFFFFF', 0.9)],
    background,
    card,
    glass: dark ? 'rgba(16,24,40,0.86)' : 'rgba(255,255,255,0.9)',
    raised,
    text,
    muted: dark ? '#A8B3C7' : '#4A5568',
    border: dark ? '#243049' : '#E2E8F0',
    shadow: dark ? '#000000' : mix(primary, '#0B1220', 0.6),
    success: dark ? '#4ADE80' : '#15803D',
    info: dark ? '#60A5FA' : '#1D4ED8',
    warning: dark ? '#FBBF24' : '#B45309',
    danger: dark ? '#FCA5A5' : '#B91C1C',
    achievement: dark ? '#C4B5FD' : '#6D28D9',
  };
}

const channel = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
function luminance(hex: string): number {
  const [r, g, b] = [0, 1, 2].map((i) => {
    const c = channel(hex, i) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m) as [number, number];
  return (x + 0.05) / (y + 0.05);
}
export const mix = (a: string, b: string, t: number) =>
  `#${[0, 1, 2].map((i) => Math.round(channel(a, i) * (1 - t) + channel(b, i) * t).toString(16).padStart(2, '0')).join('')}`.toUpperCase();

/** The colour with transparency, as #RRGGBBAA. */
export const alpha = (hex: string, a: number) => `${hex.slice(0, 7)}${Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, '0')}`;

/** The colour moved towards `toward` (black on light cards, white on dark) just until it reads on `background`. */
export function readableOn(color: string, background: string, toward: string): string {
  for (let t = 0; t <= 1; t += 0.05) {
    const c = mix(color, toward, t);
    if (contrast(c, background) >= 4.5) return c;
  }
  return toward;
}
