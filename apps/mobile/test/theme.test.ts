import { MOBILE_PALETTES } from '@dealflow/types';
import { describe, expect, it } from 'vitest';
import { effectiveLook, effectiveSound } from '../src/lib/look';
import { contrast, readableOn, themeFor } from '../src/lib/theme';

describe('brand colours as text', () => {
  it('darkens a light brand colour just enough to read on a white card', () => {
    const c = readableOn('#0EA5E9', '#FFFFFF', '#000000');
    expect(contrast(c, '#FFFFFF')).toBeGreaterThanOrEqual(4.5);
    expect(contrast('#0EA5E9', '#FFFFFF')).toBeLessThan(4.5);
    // A colour that already reads is kept as it is.
    expect(readableOn('#B91C1C', '#FFFFFF', '#000000')).toBe('#B91C1C');
  });

  it('gives every brand colour a readable primary text colour, light and dark', () => {
    for (const primaryColor of ['#0EA5E9', '#E11D48', '#FACC15', '#1E293B']) {
      for (const mode of ['light', 'dark'] as const) {
        const th = themeFor({ mode, palette: 'brand' }, { primaryColor, accentColor: '#7C3AED' }, false);
        expect(contrast(th.primaryText, th.card), `${primaryColor} ${mode}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('keeps every text colour readable on its card in every colour theme, light and dark (WCAG AA)', () => {
    for (const palette of MOBILE_PALETTES) {
      for (const mode of ['light', 'dark'] as const) {
        const th = themeFor({ mode, palette }, { primaryColor: '#0EA5E9', accentColor: '#7C3AED' }, false);
        for (const k of ['text', 'muted', 'primaryText', 'accentText', 'success', 'info', 'warning', 'danger', 'achievement'] as const) {
          expect(contrast(th[k], th.card), `${palette} ${mode} ${k}`).toBeGreaterThanOrEqual(4.5);
          expect(contrast(th[k], th.raised), `${palette} ${mode} ${k} on raised`).toBeGreaterThanOrEqual(4.5);
        }
        expect(contrast(th.onPrimary, th.primary), `${palette} ${mode} onPrimary`).toBeGreaterThanOrEqual(3);
        // White text on the hero gradient, from its lightest stop.
        for (const stop of th.hero) expect(contrast('#FFFFFF', stop), `${palette} ${mode} hero ${stop}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

describe('the person’s look and sounds, inside the Super Workspace’s rules', () => {
  const appearance = { modes: ['light', 'dark'] as const, palettes: ['ember', 'ocean'] as const, defaultMode: 'dark' as const, defaultPalette: 'ember' as const, personalChoice: true };
  it('uses the person’s choice only when it is allowed', () => {
    expect(effectiveLook({ ...appearance, modes: [...appearance.modes], palettes: [...appearance.palettes] }, { mode: 'light', palette: 'ocean' })).toEqual({ mode: 'light', palette: 'ocean' });
    expect(effectiveLook({ ...appearance, modes: [...appearance.modes], palettes: [...appearance.palettes] }, { mode: 'system', palette: 'forest' })).toEqual({ mode: 'dark', palette: 'ember' });
    expect(effectiveLook({ ...appearance, modes: [...appearance.modes], palettes: [...appearance.palettes], personalChoice: false }, { mode: 'light', palette: 'ocean' })).toEqual({ mode: 'dark', palette: 'ember' });
  });
  it('lets the person quieten a sound, but never play one the organisation switched off', () => {
    const sounds = { enabled: true, personalChoice: true, categories: { approval: { enabled: true, sound: 'sparkle' as const, vibrate: true }, message: { enabled: false, sound: 'pop' as const, vibrate: true } } } as never;
    expect(effectiveSound(sounds, {}, 'approval')).toEqual({ play: true, sound: 'sparkle', vibrate: true });
    expect(effectiveSound(sounds, { sounds: { approval: { sound: 'bell', vibrate: false } } }, 'approval')).toEqual({ play: true, sound: 'bell', vibrate: false });
    expect(effectiveSound(sounds, { sounds: { approval: { enabled: false } } }, 'approval').play).toBe(false);
    expect(effectiveSound(sounds, { sounds: { message: { enabled: true } } }, 'message')).toEqual({ play: false, sound: 'pop', vibrate: false });
  });
});
