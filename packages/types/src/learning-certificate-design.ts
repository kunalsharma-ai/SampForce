import type { CertificateTemplate } from './learning';
import { CERTIFICATE_WORDING } from './learning-certificate-templates';

/*
 * The design of a learning certificate (ADR 0103), as a list of shapes, text and images on an A4 landscape page
 * (841.89 x 595.28 points). The server draws the list into the PDF; the app draws the same list as SVG, so what people
 * see on screen is the certificate they download. Everything branded comes in: the organisation's name, tagline, logo
 * and colours from My Organization, so every organisation gets its own certificate rather than one generic design.
 */

export const CERT_W = 841.89;
export const CERT_H = 595.28;

export type CertFont = 'serif' | 'serifBold' | 'serifItalic' | 'serifBoldItalic' | 'sans' | 'sansSemi' | 'sansBold';

export type CertElement =
  | { kind: 'rect'; x: number; y: number; w: number; h: number; fill?: string; stroke?: string; lw?: number; opacity?: number; radius?: number }
  | { kind: 'gradient'; x: number; y: number; w: number; h: number; from: string; to: string; opacity?: number; vertical?: boolean }
  | { kind: 'line'; x1: number; y1: number; x2: number; y2: number; stroke: string; lw: number; opacity?: number; dash?: number }
  | { kind: 'circle'; cx: number; cy: number; r: number; fill?: string; stroke?: string; lw?: number; opacity?: number; dash?: number }
  | { kind: 'poly'; points: [number, number][]; fill?: string; stroke?: string; lw?: number; opacity?: number }
  | { kind: 'path'; d: string; stroke?: string; fill?: string; lw?: number; opacity?: number }
  | {
      kind: 'text';
      text: string;
      /** The anchor: the middle of the text for center, its start for left, its end for right. */
      x: number;
      /** The baseline. */
      y: number;
      font: CertFont;
      size: number;
      color: string;
      align: 'center' | 'left' | 'right';
      /** Letter spacing in points. */
      spacing?: number;
      opacity?: number;
      /** The text never runs wider than this (the PDF shrinks it further if the real glyphs need it). */
      maxWidth: number;
    }
  | { kind: 'image'; image: 'logo' | 'qr' | 'signature' | 'signatureLight'; x: number; y: number; w: number; h: number; opacity?: number };

export interface CertDesignInput {
  template: CertificateTemplate;
  primary: string;
  secondary: string;
  organisation: string;
  tagline: string | null;
  hasLogo: boolean;
  /** Width / height of the logo, to place it without stretching. */
  logoRatio: number | null;
  recipientName: string;
  moduleTitle: string;
  category: string | null;
  score: number;
  completedAt: string;
  issuedAt: string;
  number: string;
  code: string;
  signatoryName: string | null;
  signatoryTitle: string | null;
  verifyUrl: string;
  revoked: boolean;
  /** The words on it (ADR 0127); left out = the standard wording. */
  title?: string | null;
  certificateType?: string | null;
  presentedLine?: string | null;
  bodyLine?: string | null;
  /** A drawn or uploaded signature image, and its width / height. */
  hasSignature?: boolean;
  signatureRatio?: number | null;
}

// ── Colour ──

export function normaliseHex(v: string | null | undefined): string | null {
  if (!v) return null;
  const s = v.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(s)) return s;
  if (/^#[0-9a-f]{3}$/.test(s)) return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
  return null;
}

const rgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const toHex = (r: number, g: number, b: number) => `#${[r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')}`;

/** a moved towards b by t (0..1). */
export function mixHex(a: string, b: string, t: number): string {
  const [r1, g1, b1] = rgb(a);
  const [r2, g2, b2] = rgb(b);
  return toHex(r1 + (r2 - r1) * t, g1 + (g2 - g1) * t, b1 + (b2 - b1) * t);
}

export function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

/** The colour itself when it reads well on the background; otherwise moved towards black or white until it does. */
export function certReadableOn(color: string, background: string, min = 4.5): string {
  if (contrast(color, background) >= min) return color;
  const towards = luminance(background) > 0.4 ? '#000000' : '#ffffff';
  for (let t = 0.1; t <= 1; t += 0.1) {
    const c = mixHex(color, towards, t);
    if (contrast(c, background) >= min) return c;
  }
  return towards;
}

/** A second brand colour when the organisation gave only one: a deeper shade of the first. */
export function secondaryFor(primary: string): string {
  return luminance(primary) > 0.5 ? mixHex(primary, '#000000', 0.45) : mixHex(primary, '#ffffff', 0.35);
}

export function initialsOf(name: string): string {
  const words = name.replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  const pick = words.length > 1 ? [words[0]!, words[words.length - 1]!] : words;
  return pick.map((w) => [...w][0]!.toUpperCase()).join('').slice(0, 2) || '·';
}

// ── Text measuring (an estimate shared by both drawings) ──

const WIDE: Record<CertFont, number> = { serif: 0.53, serifBold: 0.56, serifItalic: 0.51, serifBoldItalic: 0.55, sans: 0.56, sansSemi: 0.58, sansBold: 0.59 };

export function estimateWidth(text: string, font: CertFont, size: number, spacing = 0): number {
  const chars = [...text].length;
  const upper = text === text.toUpperCase() && /\p{Lu}/u.test(text);
  return chars * size * (WIDE[font] + (upper ? 0.1 : 0)) + spacing * chars;
}

/** The largest size from max down to min at which the text fits the width. */
export function fitSize(text: string, font: CertFont, max: number, min: number, width: number, spacing = 0): number {
  for (let s = max; s > min; s -= 0.5) if (estimateWidth(text, font, s, spacing) <= width) return s;
  return min;
}

/** Splits text into at most `lines` lines that fit the width at this size; the last line ends with … if it must. */
export function wrapText(text: string, font: CertFont, size: number, width: number, lines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const out: string[] = [];
  let cur = '';
  for (const word of words) {
    const next = cur ? `${cur} ${word}` : word;
    if (estimateWidth(next, font, size) <= width || !cur) cur = next;
    else {
      out.push(cur);
      cur = word;
    }
  }
  if (cur) out.push(cur);
  if (out.length <= lines) return out;
  const kept = out.slice(0, lines);
  let last = `${kept[lines - 1]} ${out.slice(lines).join(' ')}`;
  while (last.length > 1 && estimateWidth(`${last}…`, font, size) > width) last = last.slice(0, -1).trimEnd();
  kept[lines - 1] = `${last}…`;
  return kept;
}

const dateText = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

// ── Decorations ──

/** A wavy security line (guilloché) between two points, as SVG path data. */
function wave(x1: number, y1: number, x2: number, y2: number, amp: number, period: number, phase: number): string {
  const len = Math.hypot(x2 - x1, y2 - y1);
  const ux = (x2 - x1) / len;
  const uy = (y2 - y1) / len;
  const steps = Math.max(2, Math.round(len / 3));
  const pts: string[] = [];
  for (let i = 0; i <= steps; i++) {
    const d = (len * i) / steps;
    const o = amp * Math.sin(((d + phase) / period) * Math.PI * 2);
    pts.push(`${(x1 + ux * d - uy * o).toFixed(2)} ${(y1 + uy * d + ux * o).toFixed(2)}`);
  }
  return `M ${pts.join(' L ')}`;
}

function starburst(cx: number, cy: number, outer: number, inner: number, points: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 ? inner : outer;
    const a = (Math.PI * i) / points - Math.PI / 2;
    out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return out;
}

const diamond = (cx: number, cy: number, r: number): [number, number][] => [
  [cx, cy - r],
  [cx + r, cy],
  [cx, cy + r],
  [cx - r, cy],
];

interface Palette {
  bg: string;
  ink: string;
  muted: string;
  accent: string;
  /** The brand colour made readable as text on the background. */
  accentText: string;
  second: string;
  foil: string;
  /** The name is drawn in white on dark designs. */
  dark: boolean;
}

const hexagon = (cx: number, cy: number, r: number): [number, number][] =>
  Array.from({ length: 6 }, (_, i) => {
    const a = (Math.PI / 3) * i + Math.PI / 6;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)] as [number, number];
  });

function paletteFor(t: CertificateTemplate, primary: string, secondary: string): Palette {
  const light = (bg: string, foil = '#b88a2e', ink = '#16181d', muted = '#5b6170'): Palette => ({ bg, ink, muted, accent: primary, accentText: certReadableOn(primary, bg), second: secondary, foil, dark: false });
  switch (t) {
    case 'EXECUTIVE': {
      const bg = mixHex(mixHex(primary, '#0b1020', 0.82), '#000000', 0.15);
      return { bg, ink: '#f8fafc', muted: '#cbd5e1', accent: primary, accentText: certReadableOn(mixHex(primary, '#ffffff', 0.25), bg), second: secondary, foil: '#d6b25e', dark: true };
    }
    case 'PRESTIGE': {
      const bg = '#0d0d10';
      return { bg, ink: '#f6efdc', muted: '#bdb39a', accent: primary, accentText: '#d9b45a', second: secondary, foil: '#d4af37', dark: true };
    }
    case 'CLASSIC':
      return light('#fffdf7');
    case 'ROYAL':
      return light('#fffdf8', '#c9a24a');
    case 'MINIMAL':
      return { ...light('#ffffff', primary, '#111827', '#6b7280'), foil: certReadableOn(primary, '#ffffff', 3) };
    case 'ACADEMIC':
      return light('#fbf5e6', '#9c7a2b', '#2b2118', '#6b5b45');
    case 'RIBBON':
      return light('#fffefb', '#b88a2e');
    default:
      return light('#ffffff');
  }
}

type Composition = 'center' | 'side' | 'left' | 'banner';
const COMPOSITION: Record<CertificateTemplate, Composition> = {
  CLASSIC: 'center',
  MODERN: 'center',
  EXECUTIVE: 'center',
  ROYAL: 'side',
  MINIMAL: 'left',
  AURORA: 'center',
  RIBBON: 'center',
  GEOMETRIC: 'left',
  ACADEMIC: 'center',
  WAVE: 'center',
  PRESTIGE: 'center',
  CORPORATE: 'banner',
};

/** The width of the coloured panel of the side composition. */
const PANEL = 250;

function frame(t: CertificateTemplate, p: Palette): CertElement[] {
  const W = CERT_W;
  const H = CERT_H;
  const e: CertElement[] = [{ kind: 'rect', x: 0, y: 0, w: W, h: H, fill: p.bg }];
  const corners = (inset: number): [number, number, number, number][] => [
    [inset, inset, 1, 1],
    [W - inset, inset, -1, 1],
    [inset, H - inset, 1, -1],
    [W - inset, H - inset, -1, -1],
  ];
  if (t === 'CLASSIC') {
    // A brand-coloured outer band, a guilloché border like security paper, a fine foil rule and corner diamonds.
    e.push({ kind: 'rect', x: 14, y: 14, w: W - 28, h: H - 28, fill: p.accent });
    e.push({ kind: 'gradient', x: 14, y: 14, w: W - 28, h: H - 28, from: p.accent, to: p.second, opacity: 0.55 });
    e.push({ kind: 'rect', x: 22, y: 22, w: W - 44, h: H - 44, fill: p.bg });
    for (const [phase, op] of [
      [0, 0.55],
      [5, 0.35],
      [10, 0.22],
    ] as const) {
      const c = 33;
      e.push({ kind: 'path', d: wave(c, c, W - c, c, 3.2, 14, phase), stroke: p.accent, lw: 0.45, opacity: op });
      e.push({ kind: 'path', d: wave(c, H - c, W - c, H - c, 3.2, 14, phase), stroke: p.accent, lw: 0.45, opacity: op });
      e.push({ kind: 'path', d: wave(c, c, c, H - c, 3.2, 14, phase), stroke: p.accent, lw: 0.45, opacity: op });
      e.push({ kind: 'path', d: wave(W - c, c, W - c, H - c, 3.2, 14, phase), stroke: p.accent, lw: 0.45, opacity: op });
    }
    e.push({ kind: 'rect', x: 44, y: 44, w: W - 88, h: H - 88, stroke: p.foil, lw: 0.9 });
    e.push({ kind: 'rect', x: 48, y: 48, w: W - 96, h: H - 96, stroke: p.foil, lw: 0.35, opacity: 0.8 });
    for (const [x, y] of corners(44)) {
      e.push({ kind: 'poly', points: diamond(x, y, 7), fill: p.foil });
      e.push({ kind: 'poly', points: diamond(x, y, 3.2), fill: p.bg });
    }
  } else if (t === 'MODERN') {
    // Layered brand-coloured shapes in two corners, a dotted grid and a fine rounded border.
    e.push({ kind: 'poly', points: [[0, 0], [300, 0], [0, 210]], fill: p.accent, opacity: 0.12 });
    e.push({ kind: 'poly', points: [[0, 0], [210, 0], [0, 150]], fill: p.second, opacity: 0.9 });
    e.push({ kind: 'poly', points: [[0, 0], [140, 0], [0, 96]], fill: p.accent });
    e.push({ kind: 'poly', points: [[W, H], [W - 260, H], [W, H - 178]], fill: p.second, opacity: 0.12 });
    e.push({ kind: 'poly', points: [[W, H], [W - 170, H], [W, H - 116]], fill: p.accent, opacity: 0.92 });
    e.push({ kind: 'poly', points: [[W, H], [W - 100, H], [W, H - 68]], fill: p.second });
    for (let i = 0; i < 7; i++) for (let j = 0; j < 5; j++) e.push({ kind: 'circle', cx: W - 150 + i * 16, cy: 46 + j * 16, r: 1.6, fill: p.accent, opacity: 0.28 });
    e.push({ kind: 'rect', x: 26, y: 26, w: W - 52, h: H - 52, stroke: p.accent, lw: 0.8, opacity: 0.35, radius: 14 });
  } else if (t === 'EXECUTIVE') {
    // Deep brand-tinted background, fine diagonal lines, a double foil frame and corner brackets.
    for (let x = -H; x < W; x += 18) e.push({ kind: 'line', x1: x, y1: H, x2: x + H, y2: 0, stroke: '#ffffff', lw: 0.4, opacity: 0.035 });
    e.push({ kind: 'gradient', x: 0, y: 0, w: W, h: 10, from: p.foil, to: mixHex(p.foil, '#ffffff', 0.35) });
    e.push({ kind: 'gradient', x: 0, y: H - 10, w: W, h: 10, from: mixHex(p.foil, '#ffffff', 0.35), to: p.foil });
    e.push({ kind: 'rect', x: 26, y: 26, w: W - 52, h: H - 52, stroke: p.foil, lw: 1.1 });
    e.push({ kind: 'rect', x: 33, y: 33, w: W - 66, h: H - 66, stroke: p.foil, lw: 0.4, opacity: 0.7 });
    const L = 34;
    for (const [x, y, sx, sy] of corners(40)) {
      e.push({ kind: 'path', d: `M ${x} ${y + sy * L} L ${x} ${y} L ${x + sx * L} ${y}`, stroke: p.foil, lw: 2 });
      e.push({ kind: 'poly', points: diamond(x + sx * 8, y + sy * 8, 3), fill: p.foil });
    }
  } else if (t === 'ROYAL') {
    // A deep brand-coloured panel down the left with a foil edge and a lattice, and a fine frame round the rest.
    const panel = mixHex(p.accent, '#000000', 0.35);
    e.push({ kind: 'rect', x: 0, y: 0, w: PANEL, h: H, fill: panel });
    e.push({ kind: 'gradient', x: 0, y: 0, w: PANEL, h: H, from: p.accent, to: mixHex(p.second, '#000000', 0.3), opacity: 0.55, vertical: true });
    for (let y = 18; y < H; y += 26) for (let x = 18; x < PANEL; x += 26) e.push({ kind: 'poly', points: diamond(x + ((y / 26) % 2 ? 13 : 0), y, 2.2), fill: '#ffffff', opacity: 0.08 });
    e.push({ kind: 'rect', x: PANEL, y: 0, w: 4, h: H, fill: p.foil });
    e.push({ kind: 'line', x1: PANEL + 9, y1: 0, x2: PANEL + 9, y2: H, stroke: p.foil, lw: 0.7 });
    e.push({ kind: 'rect', x: PANEL + 24, y: 22, w: W - PANEL - 46, h: H - 44, stroke: p.foil, lw: 0.8 });
    e.push({ kind: 'rect', x: PANEL + 29, y: 27, w: W - PANEL - 56, h: H - 54, stroke: p.foil, lw: 0.3, opacity: 0.7 });
  } else if (t === 'MINIMAL') {
    // Almost nothing: a hairline frame, a block of brand colour and a short rule.
    e.push({ kind: 'rect', x: 24, y: 24, w: W - 48, h: H - 48, stroke: '#e5e7eb', lw: 1 });
    e.push({ kind: 'rect', x: 24, y: 24, w: 8, h: 120, fill: p.accent });
    e.push({ kind: 'rect', x: W - 24 - 160, y: H - 27, w: 160, h: 3, fill: p.second });
  } else if (t === 'AURORA') {
    // Soft glowing colour behind a white card with rounded corners.
    e.push({ kind: 'rect', x: 0, y: 0, w: W, h: H, fill: mixHex(p.accent, '#ffffff', 0.85) });
    e.push({ kind: 'circle', cx: 90, cy: 70, r: 250, fill: p.accent, opacity: 0.38 });
    e.push({ kind: 'circle', cx: W - 60, cy: H - 30, r: 290, fill: p.second, opacity: 0.38 });
    e.push({ kind: 'circle', cx: W - 190, cy: 40, r: 150, fill: mixHex(p.accent, p.second, 0.5), opacity: 0.3 });
    e.push({ kind: 'circle', cx: 160, cy: H + 20, r: 140, fill: mixHex(p.second, '#ffffff', 0.3), opacity: 0.35 });
    e.push({ kind: 'rect', x: 36, y: 36, w: W - 72, h: H - 72, fill: '#ffffff', opacity: 0.93, radius: 22 });
    e.push({ kind: 'rect', x: 44, y: 44, w: W - 88, h: H - 88, stroke: p.accent, lw: 0.6, opacity: 0.3, radius: 16 });
  } else if (t === 'RIBBON') {
    // A frame in brand colour, a sash across one corner; the title sits on a ribbon (drawn with the title).
    e.push({ kind: 'rect', x: 18, y: 18, w: W - 36, h: H - 36, stroke: p.accent, lw: 2.2 });
    e.push({ kind: 'rect', x: 26, y: 26, w: W - 52, h: H - 52, stroke: p.foil, lw: 0.6 });
    e.push({ kind: 'poly', points: [[W - 170, 18], [W - 118, 18], [W - 18, 118], [W - 18, 170]], fill: p.accent });
    e.push({ kind: 'poly', points: [[W - 112, 18], [W - 96, 18], [W - 18, 96], [W - 18, 112]], fill: p.second });
    e.push({ kind: 'poly', points: [[18, H - 170], [18, H - 118], [118, H - 18], [170, H - 18]], fill: p.accent, opacity: 0.15 });
  } else if (t === 'GEOMETRIC') {
    // Brand-coloured triangles on the right, hexagon outlines and a bar down the left.
    e.push({ kind: 'poly', points: [[W, 0], [W - 270, 0], [W, 310]], fill: p.accent, opacity: 0.18 });
    e.push({ kind: 'poly', points: [[W, 0], [W - 200, 0], [W, 210]], fill: p.accent });
    e.push({ kind: 'poly', points: [[W, 0], [W - 110, 0], [W, 120]], fill: p.second });
    e.push({ kind: 'poly', points: [[W, H], [W - 330, H], [W, H - 190]], fill: p.second, opacity: 0.12 });
    for (const [x, y, r, op] of [
      [W - 250, 250, 26, 0.35],
      [W - 205, 276, 26, 0.2],
      [W - 295, 276, 14, 0.3],
      [W - 60, H - 210, 20, 0.3],
    ] as const)
      e.push({ kind: 'poly', points: hexagon(x, y, r), stroke: p.accent, lw: 1.2, opacity: op });
    e.push({ kind: 'rect', x: 40, y: 56, w: 6, h: H - 112, fill: p.accent });
    e.push({ kind: 'rect', x: 40, y: 56, w: 6, h: 90, fill: p.second });
  } else if (t === 'ACADEMIC') {
    // Ivory parchment, a heavy and a fine border, a dotted inner line and flourishes in the corners.
    e.push({ kind: 'gradient', x: 0, y: 0, w: W, h: H, from: '#f8f0dc', to: '#fdf9ee', opacity: 1, vertical: true });
    e.push({ kind: 'rect', x: 16, y: 16, w: W - 32, h: H - 32, stroke: p.foil, lw: 3.2 });
    e.push({ kind: 'rect', x: 24, y: 24, w: W - 48, h: H - 48, stroke: p.foil, lw: 0.8 });
    e.push({ kind: 'rect', x: 30, y: 30, w: W - 60, h: H - 60, stroke: p.accent, lw: 0.5, opacity: 0.5 });
    for (let x = 52; x <= W - 52; x += 14) {
      e.push({ kind: 'circle', cx: x, cy: 38, r: 1.1, fill: p.foil, opacity: 0.7 });
      e.push({ kind: 'circle', cx: x, cy: H - 38, r: 1.1, fill: p.foil, opacity: 0.7 });
    }
    for (const [x, y, sx, sy] of corners(30)) {
      for (const r of [16, 24, 32]) e.push({ kind: 'path', d: `M ${x + sx * r} ${y} A ${r} ${r} 0 0 ${sx * sy > 0 ? 1 : 0} ${x} ${y + sy * r}`, stroke: p.foil, lw: r === 24 ? 1.2 : 0.6 });
      e.push({ kind: 'circle', cx: x + sx * 8, cy: y + sy * 8, r: 3, fill: p.accent });
    }
  } else if (t === 'WAVE') {
    // Flowing waves in brand colours across the top, a fine wave along the bottom.
    e.push({ kind: 'path', d: `M 0 0 L ${W} 0 L ${W} 34 C ${W * 0.75} 70 ${W * 0.55} 6 ${W * 0.3} 40 C ${W * 0.18} 56 ${W * 0.08} 46 0 36 Z`, fill: p.accent, opacity: 0.18 });
    e.push({ kind: 'path', d: `M 0 0 L ${W} 0 L ${W} 22 C ${W * 0.7} 52 ${W * 0.5} 0 ${W * 0.25} 28 C ${W * 0.12} 42 ${W * 0.05} 32 0 24 Z`, fill: p.second, opacity: 0.85 });
    e.push({ kind: 'path', d: `M 0 0 L ${W} 0 L ${W} 10 C ${W * 0.66} 30 ${W * 0.45} 0 ${W * 0.2} 16 C ${W * 0.1} 22 ${W * 0.04} 16 0 12 Z`, fill: p.accent });
    for (const [phase, op] of [
      [0, 0.5],
      [8, 0.3],
    ] as const)
      e.push({ kind: 'path', d: wave(30, H - 22, W - 30, H - 22, 4, 60, phase), stroke: p.accent, lw: 0.8, opacity: op });
    e.push({ kind: 'rect', x: 22, y: 60, w: W - 44, h: H - 100, stroke: p.accent, lw: 0.5, opacity: 0.25, radius: 10 });
  } else if (t === 'PRESTIGE') {
    // Black and gold: art-deco fans in the corners, a gold frame and chevrons at the top and bottom.
    e.push({ kind: 'rect', x: 22, y: 22, w: W - 44, h: H - 44, stroke: p.foil, lw: 1.3 });
    e.push({ kind: 'rect', x: 30, y: 30, w: W - 60, h: H - 60, stroke: p.foil, lw: 0.5, opacity: 0.8 });
    for (const [x, y, sx, sy] of corners(30)) {
      for (let i = 0; i <= 8; i++) {
        const a = (Math.PI / 2) * (i / 8);
        e.push({ kind: 'line', x1: x, y1: y, x2: x + sx * 56 * Math.cos(a), y2: y + sy * 56 * Math.sin(a), stroke: p.foil, lw: 0.6, opacity: 0.6 });
      }
      for (const r of [30, 44, 56]) e.push({ kind: 'path', d: `M ${x + sx * r} ${y} A ${r} ${r} 0 0 ${sx * sy > 0 ? 1 : 0} ${x} ${y + sy * r}`, stroke: p.foil, lw: r === 56 ? 1.4 : 0.6 });
    }
    for (const y of [30, H - 30]) for (const dx of [-24, 0, 24]) e.push({ kind: 'poly', points: diamond(W / 2 + dx, y, dx ? 3 : 5), fill: p.foil });
  } else {
    // CORPORATE: a full-width header band in brand colours with a foil rule, and a thin band at the foot.
    e.push({ kind: 'gradient', x: 0, y: 0, w: W, h: 150, from: p.accent, to: p.second });
    for (let x = -150; x < W; x += 22) e.push({ kind: 'line', x1: x, y1: 150, x2: x + 150, y2: 0, stroke: '#ffffff', lw: 0.6, opacity: 0.06 });
    e.push({ kind: 'rect', x: 0, y: 150, w: W, h: 3, fill: p.foil });
    e.push({ kind: 'gradient', x: 0, y: H - 12, w: W, h: 12, from: p.second, to: p.accent });
  }
  return e;
}

/** The round seal: a starburst around a brand-coloured medallion with the score, ribbons below. */
function seal(e: CertElement[], c: CertDesignInput, p: Palette, sx: number, scy: number, ring: string, edge: string): void {
  const score = `${Math.round(c.score * 10) / 10}%`;
  e.push({ kind: 'circle', cx: sx, cy: scy, r: 56, fill: edge });
  e.push({ kind: 'poly', points: [[sx - 26, scy + 30], [sx - 40, scy + 66], [sx - 26, scy + 58], [sx - 18, scy + 70], [sx - 8, scy + 38]], fill: p.second, stroke: edge, lw: 1 });
  e.push({ kind: 'poly', points: [[sx + 26, scy + 30], [sx + 40, scy + 66], [sx + 26, scy + 58], [sx + 18, scy + 70], [sx + 8, scy + 38]], fill: p.accent, stroke: edge, lw: 1 });
  e.push({ kind: 'poly', points: starburst(sx, scy, 50, 44, 30), fill: ring });
  e.push({ kind: 'circle', cx: sx, cy: scy, r: 40, fill: p.accent });
  e.push({ kind: 'circle', cx: sx, cy: scy, r: 35.5, stroke: '#ffffff', lw: 0.9, opacity: 0.85 });
  e.push({ kind: 'circle', cx: sx, cy: scy, r: 31.5, stroke: '#ffffff', lw: 0.5, opacity: 0.6, dash: 1.5 });
  e.push({ kind: 'text', text: 'CERTIFIED', x: sx, y: scy - 13, font: 'sansBold', size: 6, color: '#ffffff', align: 'center', spacing: 1.6, maxWidth: 60 });
  e.push({ kind: 'text', text: score, x: sx, y: scy + 7, font: 'serifBold', size: Math.round(c.score * 10) % 10 ? 15 : 18, color: '#ffffff', align: 'center', maxWidth: 60 });
  e.push({ kind: 'text', text: c.revoked ? 'REVOKED' : 'PASSED', x: sx, y: scy + 19, font: 'sansBold', size: 5.8, color: '#ffffff', align: 'center', spacing: 1.4, maxWidth: 60 });
}

/** The QR code with the certificate ID and verification code under it. */
function qrBlock(e: CertElement[], c: CertDesignInput, qx: number, qy: number, ink: string, muted: string): void {
  const qs = 66;
  e.push({ kind: 'rect', x: qx - 4, y: qy - 4, w: qs + 8, h: qs + 8, fill: '#ffffff', radius: 4 });
  e.push({ kind: 'image', image: 'qr', x: qx, y: qy, w: qs, h: qs });
  const tx = qx + qs / 2;
  e.push({ kind: 'text', text: `ID ${c.number}`, x: tx, y: qy + qs + 16, font: 'sansSemi', size: 7.5, color: ink, align: 'center', maxWidth: 150 });
  e.push({ kind: 'text', text: `Verification code ${c.code}`, x: tx, y: qy + qs + 26, font: 'sans', size: 6.5, color: muted, align: 'center', maxWidth: 150 });
  e.push({ kind: 'text', text: 'Scan to verify', x: tx, y: qy + qs + 35, font: 'sans', size: 6.5, color: muted, align: 'center', maxWidth: 150 });
}

/** The logo (on a white chip when it sits on colour), or a monogram. `x` is the middle for center, the start for left. */
function logoBlock(e: CertElement[], c: CertDesignInput, p: Palette, x: number, top: number, align: 'center' | 'left', chip: boolean): void {
  if (c.hasLogo) {
    const r = c.logoRatio ?? 3;
    const bw = chip ? 170 : 210;
    const bh = chip ? 44 : 54;
    const w = Math.min(bw, bh * r);
    const h = w / r;
    const left = align === 'center' ? x - w / 2 : x;
    if (chip) e.push({ kind: 'rect', x: left - 10, y: top - 8, w: w + 20, h: bh + 16, fill: '#ffffff', radius: 8 });
    e.push({ kind: 'image', image: 'logo', x: left, y: top + (bh - h) / 2, w, h });
  } else {
    const mx = align === 'center' ? x : x + 25;
    e.push({ kind: 'circle', cx: mx, cy: top + 27, r: 25, fill: chip ? '#ffffff' : p.accent });
    e.push({ kind: 'circle', cx: mx, cy: top + 27, r: 21, stroke: chip ? p.accent : '#ffffff', lw: 0.8, opacity: 0.7 });
    e.push({ kind: 'text', text: initialsOf(c.organisation), x: mx, y: top + 34, font: 'serifBold', size: 19, color: chip ? p.accent : '#ffffff', align: 'center', maxWidth: 40 });
  }
}

/** Everything on the certificate, in drawing order. */
export function certificateDesign(c: CertDesignInput): CertElement[] {
  const W = CERT_W;
  const H = CERT_H;
  const t = c.template;
  const p = paletteFor(t, c.primary, c.secondary);
  const e = frame(t, p);
  const comp = COMPOSITION[t] ?? 'center';
  const title = (c.title?.trim() || CERTIFICATE_WORDING.title).toUpperCase();
  const type = (c.certificateType ?? CERTIFICATE_WORDING.certificateType).trim().toUpperCase();
  const presented = (c.presentedLine ?? CERTIFICATE_WORDING.presentedLine).trim();
  const body = (c.bodyLine ?? CERTIFICATE_WORDING.bodyLine).trim();
  const nameInk = p.dark ? '#ffffff' : p.ink;

  // Where the text goes: a middle line for centred designs, a left edge for left-aligned ones.
  const left = comp === 'left';
  const align: 'center' | 'left' = left ? 'left' : 'center';
  const cx = comp === 'side' ? PANEL + (W - PANEL) / 2 : left ? 90 : W / 2;
  const width = comp === 'side' ? 470 : left ? (t === 'GEOMETRIC' ? 470 : 520) : 620;
  const at = (x: number) => (left ? x : cx);

  // Watermark: the logo (or the organisation's initials) large and faint behind the text.
  const watermarkOpacity = p.dark ? 0.06 : 0.04;
  const wx = left ? 330 : cx;
  if (c.hasLogo) {
    const box = comp === 'side' ? 260 : 300;
    const r = c.logoRatio ?? 1;
    const w = r >= 1 ? box : box * r;
    const h = r >= 1 ? box / r : box;
    e.push({ kind: 'image', image: 'logo', x: wx - w / 2, y: H / 2 + 20 - h / 2, w, h, opacity: watermarkOpacity });
  } else {
    e.push({ kind: 'text', text: initialsOf(c.organisation), x: wx, y: H / 2 + 110, font: 'serifBold', size: 260, color: p.accent, align: 'center', opacity: watermarkOpacity, maxWidth: 600 });
  }

  // Header: logo (or a monogram), organisation name and tagline. On the panel or band it is white.
  const org = c.organisation.toUpperCase();
  let y0 = 200;
  if (comp === 'side') {
    logoBlock(e, c, p, PANEL / 2, 62, 'center', true);
    const lines = wrapText(org, 'sansSemi', 10, 200, 2);
    lines.forEach((l, i) => e.push({ kind: 'text', text: l, x: PANEL / 2, y: 150 + i * 14, font: 'sansSemi', size: 10, color: '#ffffff', align: 'center', spacing: 2.2, maxWidth: 210 }));
    if (c.tagline) e.push({ kind: 'text', text: c.tagline, x: PANEL / 2, y: 150 + lines.length * 14 + 4, font: 'serifItalic', size: fitSize(c.tagline, 'serifItalic', 9.5, 7, 210), color: '#ffffff', opacity: 0.8, align: 'center', maxWidth: 210 });
    y0 = 165;
  } else if (comp === 'banner') {
    logoBlock(e, c, p, W / 2, 30, 'center', true);
    e.push({ kind: 'text', text: org, x: W / 2, y: 112, font: 'sansSemi', size: fitSize(org, 'sansSemi', 11, 7, 600, 2.6), color: '#ffffff', align: 'center', spacing: 2.6, maxWidth: 600 });
    if (c.tagline) e.push({ kind: 'text', text: c.tagline, x: W / 2, y: 129, font: 'serifItalic', size: fitSize(c.tagline, 'serifItalic', 10, 7.5, 520), color: '#ffffff', opacity: 0.85, align: 'center', maxWidth: 520 });
    y0 = 210;
  } else {
    // On dark designs the logo sits on a white chip, so a dark logo stays readable.
    logoBlock(e, c, p, at(cx), 60, align, p.dark);
    e.push({ kind: 'text', text: org, x: at(cx), y: 131, font: 'sansSemi', size: fitSize(org, 'sansSemi', 10.5, 7, 520, 2.6), color: p.accentText, align, spacing: 2.6, maxWidth: 520 });
    if (c.tagline) e.push({ kind: 'text', text: c.tagline, x: at(cx), y: 146, font: 'serifItalic', size: fitSize(c.tagline, 'serifItalic', 10, 7.5, 460), color: p.muted, align, maxWidth: 460 });
  }

  // Title and certificate type. The ribbon design puts the title on a ribbon banner.
  const titleFont: CertFont = t === 'MINIMAL' || t === 'GEOMETRIC' || t === 'CORPORATE' ? 'sansBold' : 'serifBold';
  const titleSpacing = titleFont === 'sansBold' ? 4 : 7;
  const titleSize = fitSize(title, titleFont, t === 'MINIMAL' ? 40 : 44, 22, width - 40, titleSpacing);
  let typeY = y0 + 23;
  if (t === 'RIBBON') {
    const rw = Math.min(520, Math.max(360, estimateWidth(title, titleFont, titleSize, titleSpacing) + 90));
    const top = y0 - 42;
    const rh = 56;
    const dark = mixHex(p.accent, '#000000', 0.35);
    e.push({ kind: 'poly', points: [[cx - rw / 2 - 40, top + 12], [cx - rw / 2 + 6, top + 12], [cx - rw / 2 + 6, top + rh + 12], [cx - rw / 2 - 40, top + rh + 12], [cx - rw / 2 - 24, top + rh / 2 + 12]], fill: p.second });
    e.push({ kind: 'poly', points: [[cx + rw / 2 + 40, top + 12], [cx + rw / 2 - 6, top + 12], [cx + rw / 2 - 6, top + rh + 12], [cx + rw / 2 + 40, top + rh + 12], [cx + rw / 2 + 24, top + rh / 2 + 12]], fill: p.second });
    e.push({ kind: 'poly', points: [[cx - rw / 2 + 6, top + rh + 12], [cx - rw / 2 + 6, top + rh], [cx - rw / 2 + 18, top + rh]], fill: dark });
    e.push({ kind: 'poly', points: [[cx + rw / 2 - 6, top + rh + 12], [cx + rw / 2 - 6, top + rh], [cx + rw / 2 - 18, top + rh]], fill: dark });
    e.push({ kind: 'rect', x: cx - rw / 2 + 6, y: top, w: rw - 12, h: rh, fill: p.accent });
    e.push({ kind: 'line', x1: cx - rw / 2 + 14, y1: top + 5, x2: cx + rw / 2 - 14, y2: top + 5, stroke: '#ffffff', lw: 0.6, opacity: 0.6, dash: 2 });
    e.push({ kind: 'line', x1: cx - rw / 2 + 14, y1: top + rh - 5, x2: cx + rw / 2 - 14, y2: top + rh - 5, stroke: '#ffffff', lw: 0.6, opacity: 0.6, dash: 2 });
    e.push({ kind: 'text', text: title, x: cx, y: top + rh / 2 + titleSize * 0.36, font: titleFont, size: Math.min(titleSize, 34), color: '#ffffff', align: 'center', spacing: titleSpacing, maxWidth: rw - 50 });
    typeY = y0 + 36;
  } else {
    e.push({ kind: 'text', text: title, x: at(cx), y: y0, font: titleFont, size: titleSize, color: p.ink, align, spacing: titleSpacing, maxWidth: width - 40 });
  }
  if (type) {
    const typeW = Math.min(width - 60, estimateWidth(type, 'sansSemi', 10.5, 4.2) + 4);
    const typeSize = fitSize(type, 'sansSemi', 10.5, 7, width - 60, 4.2);
    if (left) {
      e.push({ kind: 'line', x1: 90, y1: typeY + 8, x2: 90 + Math.min(typeW, 200), y2: typeY + 8, stroke: p.foil, lw: 0.9 });
    } else {
      const half = typeW / 2 + 12;
      e.push({ kind: 'line', x1: cx - half - 68, y1: typeY - 4, x2: cx - half, y2: typeY - 4, stroke: p.foil, lw: 0.9 });
      e.push({ kind: 'line', x1: cx + half, y1: typeY - 4, x2: cx + half + 68, y2: typeY - 4, stroke: p.foil, lw: 0.9 });
      e.push({ kind: 'poly', points: diamond(cx - half - 70, typeY - 4, 2.4), fill: p.foil });
      e.push({ kind: 'poly', points: diamond(cx + half + 70, typeY - 4, 2.4), fill: p.foil });
    }
    e.push({ kind: 'text', text: type, x: at(cx), y: typeY, font: 'sansSemi', size: typeSize, color: p.accentText, align, spacing: 4.2, maxWidth: width - 60 });
  }

  // The person.
  const py = y0 + 58 + (t === 'RIBBON' ? 10 : 0);
  if (presented) e.push({ kind: 'text', text: presented, x: at(cx), y: py, font: 'serifItalic', size: fitSize(presented, 'serifItalic', 13, 9, width - 80), color: p.muted, align, maxWidth: width - 80 });
  const nameSize = fitSize(c.recipientName, 'serifBoldItalic', 40, 22, width);
  e.push({ kind: 'text', text: c.recipientName, x: at(cx), y: py + 44, font: 'serifBoldItalic', size: nameSize, color: nameInk, align, maxWidth: width });
  const ruleW = left ? 300 : 380;
  const rx = left ? 90 : cx - ruleW / 2;
  e.push({ kind: 'gradient', x: rx, y: py + 57, w: ruleW, h: 1.4, from: p.accent, to: p.second });
  e.push({ kind: 'poly', points: diamond(left ? rx + ruleW : cx, py + 57.7, 4), fill: p.foil });

  // The module.
  const by = py + 82;
  if (body) e.push({ kind: 'text', text: body, x: at(cx), y: by, font: 'sans', size: fitSize(body, 'sans', 10.5, 7.5, width - 80), color: p.muted, align, maxWidth: width - 80 });
  const mSize = fitSize(c.moduleTitle, 'serifBold', 22, 16, width - 20);
  const mLines = wrapText(c.moduleTitle, 'serifBold', mSize, width - 20, 2);
  mLines.forEach((l, i) => e.push({ kind: 'text', text: l, x: at(cx), y: by + 28 + i * (mSize + 5), font: 'serifBold', size: mSize, color: p.accentText, align, maxWidth: width - 20 }));
  const afterTitle = by + 28 + (mLines.length - 1) * (mSize + 5);

  // Details: date, score, category (or the ID).
  const dy = Math.max(y0 + 202, afterTitle + 30);
  const cols: [string, string][] = [
    ['DATE OF COMPLETION', dateText(c.completedAt)],
    ['FINAL SCORE', `${Math.round(c.score * 10) / 10}%`],
    c.category ? ['CATEGORY', c.category] : ['CERTIFICATE ID', c.number],
  ];
  const colGap = comp === 'side' ? 150 : 165;
  cols.forEach(([label, value], i) => {
    const x = left ? 90 + i * 150 : cx + (i - 1) * colGap;
    e.push({ kind: 'text', text: label, x, y: dy, font: 'sansSemi', size: 7, color: p.muted, align, spacing: 1.6, maxWidth: 140 });
    e.push({ kind: 'text', text: value, x, y: dy + 18, font: 'serif', size: fitSize(value, 'serif', 13, 9, 140), color: p.ink, align, maxWidth: 140 });
  });
  if (!left) for (const x of [cx - colGap / 2, cx + colGap / 2]) e.push({ kind: 'line', x1: x, y1: dy - 9, x2: x, y2: dy + 22, stroke: p.foil, lw: 0.6, opacity: 0.7 });

  // Signature at the bottom: the drawn or uploaded signature above the line, else the name in italics.
  const sy = 502;
  const sx = left ? 205 : cx;
  if (c.hasSignature) {
    const r = c.signatureRatio ?? 3;
    const h = Math.min(44, 190 / r);
    const w = h * r;
    // Dark designs get the signature in white, so dark ink does not vanish into the background.
    e.push({ kind: 'image', image: p.dark ? 'signatureLight' : 'signature', x: sx - w / 2, y: sy - 3 - h, w, h });
  } else if (c.signatoryName) {
    e.push({ kind: 'text', text: c.signatoryName, x: sx, y: sy - 8, font: 'serifItalic', size: fitSize(c.signatoryName, 'serifItalic', 19, 12, 220), color: p.ink, align: 'center', opacity: 0.85, maxWidth: 220 });
  }
  e.push({ kind: 'line', x1: sx - 115, y1: sy, x2: sx + 115, y2: sy, stroke: p.muted, lw: 0.7 });
  const signer = c.signatoryName ?? c.organisation;
  e.push({ kind: 'text', text: signer, x: sx, y: sy + 14, font: 'sansSemi', size: fitSize(signer, 'sansSemi', 9.5, 7, 230), color: p.ink, align: 'center', maxWidth: 230 });
  e.push({ kind: 'text', text: c.signatoryName ? (c.signatoryTitle || 'Authorised signatory') : 'Issuing organisation', x: sx, y: sy + 26, font: 'sans', size: 8, color: p.muted, align: 'center', maxWidth: 230 });
  e.push({ kind: 'text', text: `Issued ${dateText(c.issuedAt)}`, x: sx, y: sy + 37, font: 'sans', size: 7, color: p.muted, align: 'center', maxWidth: 230 });

  // Seal and QR code: on the panel for the side design, on the right for left-aligned ones, else seal right, QR left.
  const ring = t === 'MODERN' || t === 'GEOMETRIC' || t === 'WAVE' ? p.second : p.foil;
  if (comp === 'side') {
    const panel = mixHex(p.accent, '#000000', 0.35);
    seal(e, c, p, PANEL / 2, 305, p.foil, panel);
    qrBlock(e, c, PANEL / 2 - 33, 418, '#ffffff', '#e5e7eb');
  } else if (left) {
    seal(e, c, p, W - 150, t === 'GEOMETRIC' ? 340 : 150, ring, p.bg);
    qrBlock(e, c, W - 183, 424, p.ink, p.muted);
  } else {
    seal(e, c, p, W - 132, 462, ring, t === 'AURORA' ? '#ffffff' : p.bg);
    qrBlock(e, c, t === 'PRESTIGE' ? 98 : 86, 424, p.ink, p.muted);
  }

  if (c.revoked) e.push({ kind: 'text', text: 'REVOKED', x: W / 2, y: H / 2 + 30, font: 'sansBold', size: 96, color: '#dc2626', align: 'center', opacity: 0.22, spacing: 8, maxWidth: 700 });
  return e;
}
