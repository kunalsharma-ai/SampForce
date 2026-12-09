#!/usr/bin/env node
/**
 * Generates the app's notification sounds (ADR 0122) as small WAV files. Every sound is synthesised here from sine
 * waves and envelopes, so SampForce owns them outright: no samples, no third-party audio, no licence to track.
 * Run: node apps/mobile/scripts/make-sounds.mjs
 * Writes the phone's sounds to apps/mobile/assets/sounds and the whole library (the phone's plus the browser-only
 * extras: knock, tick, launch, stamp; ADR 0143) to apps/web/public/sounds/effects, which the web app plays and the
 * phone configuration screen previews.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RATE = 22050;
const here = dirname(fileURLToPath(import.meta.url));
const mobileOut = join(here, '../assets/sounds');
const webOut = join(here, '../../web/public/sounds/effects');

/** A note: frequency (Hz), start and length (s), loudness, optional pitch glide and harmonics. */
function render(notes, seconds) {
  const n = Math.round(RATE * seconds);
  const buf = new Float32Array(n);
  for (const { f, at, len, gain = 0.5, glide = 0, attack = 0.005, harm = [1], decay = 6 } of notes) {
    const s0 = Math.round(at * RATE);
    const sl = Math.round(len * RATE);
    let phase = 0;
    for (let i = 0; i < sl && s0 + i < n; i++) {
      const t = i / RATE;
      const freq = f * (1 + glide * (t / len));
      phase += (2 * Math.PI * freq) / RATE;
      const env = Math.min(1, t / attack) * Math.exp(-decay * t / len) * (1 - i / sl) ** 0.5;
      let v = 0;
      harm.forEach((h, k) => (v += (h * Math.sin(phase * (k + 1))) / harm.length));
      buf[s0 + i] += v * gain * env;
    }
  }
  // Soft limit and short fade-out so nothing clicks.
  const peak = buf.reduce((m, v) => Math.max(m, Math.abs(v)), 0) || 1;
  const scale = Math.min(1, 0.8 / peak);
  for (let i = 0; i < n; i++) buf[i] = Math.tanh(buf[i] * scale * 1.2) * (i > n - 200 ? (n - i) / 200 : 1);
  return buf;
}

function wav(samples) {
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((v, i) => data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), i * 2));
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(RATE, 24);
  h.writeUInt32LE(RATE * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

const bell = [1, 0.6, 0.35, 0.2];
export const SOUNDS = {
  chime: render([{ f: 784, at: 0, len: 0.7, harm: bell }, { f: 1175, at: 0.12, len: 0.8, harm: bell, gain: 0.4 }], 0.95),
  pop: render([{ f: 520, at: 0, len: 0.09, glide: 0.9, decay: 3, gain: 0.7 }, { f: 880, at: 0.07, len: 0.08, glide: 0.5, decay: 3, gain: 0.4 }], 0.2),
  bell: render([{ f: 659, at: 0, len: 1.1, harm: [1, 0.5, 0.45, 0.3, 0.2], decay: 4 }], 1.15),
  ding: render([{ f: 1319, at: 0, len: 0.6, harm: [1, 0.3], decay: 5 }], 0.65),
  marimba: render([{ f: 523, at: 0, len: 0.25, harm: [1, 0.1, 0.4], decay: 8 }, { f: 659, at: 0.11, len: 0.25, harm: [1, 0.1, 0.4], decay: 8 }, { f: 784, at: 0.22, len: 0.35, harm: [1, 0.1, 0.4], decay: 8 }], 0.6),
  sparkle: render([0, 1, 2, 3, 4].map((i) => ({ f: [1047, 1319, 1568, 2093, 2637][i], at: i * 0.055, len: 0.35, harm: [1, 0.2], gain: 0.35, decay: 7 })), 0.6),
  soft: render([{ f: 440, at: 0, len: 0.18, harm: [1, 0.2], decay: 6, attack: 0.01 }, { f: 554, at: 0.09, len: 0.2, harm: [1, 0.2], decay: 6, gain: 0.35 }], 0.32),
  alert: render([{ f: 880, at: 0, len: 0.14, harm: [1, 0.5, 0.3], decay: 2 }, { f: 880, at: 0.18, len: 0.14, harm: [1, 0.5, 0.3], decay: 2 }, { f: 1175, at: 0.36, len: 0.22, harm: [1, 0.5, 0.3], decay: 3 }], 0.62),
  swoosh: render([{ f: 300, at: 0, len: 0.35, glide: 2.5, harm: [1, 0.6, 0.5, 0.4, 0.3, 0.3], gain: 0.4, decay: 3, attack: 0.08 }], 0.4),
  drop: render([{ f: 880, at: 0, len: 0.22, glide: -0.55, decay: 4 }, { f: 440, at: 0.16, len: 0.3, glide: -0.3, decay: 5, gain: 0.35 }], 0.5),
};

/** Browser-only sounds (ADR 0143). Not bundled in the phone app, whose sound list is fixed by its native build. */
export const WEB_SOUNDS = {
  // Calendar and meetings: two short wooden knocks, then a soft high note.
  knock: render([
    { f: 330, at: 0, len: 0.07, harm: [1, 0.6, 0.2], decay: 9, gain: 0.8 },
    { f: 330, at: 0.13, len: 0.07, harm: [1, 0.6, 0.2], decay: 9, gain: 0.8 },
    { f: 1047, at: 0.28, len: 0.45, harm: [1, 0.25], decay: 6, gain: 0.35 },
  ], 0.78),
  // Completed: a quick, bright fifth going up, like a tick in a box.
  tick: render([
    { f: 1175, at: 0, len: 0.06, harm: [1, 0.3], decay: 6, gain: 0.5 },
    { f: 1760, at: 0.06, len: 0.28, harm: [1, 0.25], decay: 7, gain: 0.55 },
  ], 0.38),
  // Campaigns: a rising whoosh that lands on a ping.
  launch: render([
    { f: 220, at: 0, len: 0.32, glide: 3, harm: [1, 0.5, 0.4, 0.3], gain: 0.35, decay: 2, attack: 0.1 },
    { f: 1568, at: 0.3, len: 0.4, harm: [1, 0.3], decay: 6, gain: 0.45 },
  ], 0.75),
  // Work status: a low thud and a light click, like a stamp on a page.
  stamp: render([
    { f: 150, at: 0, len: 0.12, glide: -0.4, harm: [1, 0.4], decay: 6, gain: 0.9 },
    { f: 2200, at: 0.01, len: 0.03, decay: 8, gain: 0.25 },
    { f: 784, at: 0.14, len: 0.3, harm: [1, 0.2], decay: 6, gain: 0.3 },
  ], 0.48),
};

const write = (dir, set) => {
  mkdirSync(dir, { recursive: true });
  for (const [name, s] of Object.entries(set)) writeFileSync(join(dir, `${name}.wav`), wav(s));
  console.log(`Wrote ${Object.keys(set).length} sounds to ${dir}`);
};
write(mobileOut, SOUNDS);
write(webOut, { ...SOUNDS, ...WEB_SOUNDS });
