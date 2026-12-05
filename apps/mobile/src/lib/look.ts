import type { MobilePaletteKey, MobileResolvedConfig, MobileSoundCategory, MobileSoundKey, MobileThemeMode } from '@dealflow/types';
import type { KeyValueStore } from './config-sync';
import type { LookChoice } from './theme';

/**
 * The person's own choices on this phone (ADR 0122): light/dark, colour theme and their notification sounds. They are
 * kept on the phone only, and always narrowed to what the Super Workspace allows: a choice it no longer allows falls
 * back to its default straight away, without the person doing anything.
 */
export interface PersonalLook {
  mode?: MobileThemeMode;
  palette?: MobilePaletteKey;
  sounds?: Partial<Record<MobileSoundCategory, { enabled?: boolean; sound?: MobileSoundKey; vibrate?: boolean }>>;
  /** Ask for Face ID / fingerprint when the app opens (only where the Super Workspace allows biometrics). */
  lock?: boolean;
  /** Who has seen the onboarding slides on this phone (configuration owner keys). */
  onboarded?: string[];
}

export const LOOK_KEY = 'sampforce.look';

type Appearance = Pick<MobileResolvedConfig['appearance'], 'modes' | 'palettes' | 'defaultMode' | 'defaultPalette' | 'personalChoice'>;

/** The look to draw: the person's choice when allowed, otherwise the Super Workspace's default. */
export function effectiveLook(appearance: Appearance | null | undefined, mine: PersonalLook, legacyTheme?: MobileThemeMode): LookChoice {
  if (!appearance) return { mode: mine.mode ?? legacyTheme ?? 'system', palette: mine.palette ?? 'ember' };
  const free = appearance.personalChoice;
  const mode = free && mine.mode && appearance.modes.includes(mine.mode) ? mine.mode : appearance.defaultMode;
  const palette = free && mine.palette && appearance.palettes.includes(mine.palette) ? mine.palette : appearance.defaultPalette;
  return { mode, palette };
}

/** The sound, vibration and on/off of one category for this person, inside the Super Workspace's rules. */
export function effectiveSound(sounds: MobileResolvedConfig['sounds'] | null | undefined, mine: PersonalLook, category: MobileSoundCategory): { play: boolean; sound: MobileSoundKey; vibrate: boolean } {
  const org = sounds?.categories[category];
  if (!sounds || !org) return { play: false, sound: 'none', vibrate: false };
  const own = sounds.personalChoice ? (mine.sounds?.[category] ?? {}) : {};
  const enabled = sounds.enabled && org.enabled && own.enabled !== false;
  const sound = own.sound ?? org.sound;
  return { play: enabled && sound !== 'none', sound, vibrate: org.enabled && (own.vibrate ?? org.vibrate) };
}

export class LookStore {
  private value: PersonalLook = {};
  private readonly listeners = new Set<() => void>();
  private loaded = false;

  constructor(private readonly kv: KeyValueStore) {}

  get current(): PersonalLook {
    return this.value;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  async load(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const raw = await this.kv.getItem(LOOK_KEY);
      if (raw) this.value = JSON.parse(raw) as PersonalLook;
    } catch {
      this.value = {};
    }
    this.emit();
  }

  async update(patch: PersonalLook): Promise<void> {
    this.value = { ...this.value, ...patch, sounds: { ...this.value.sounds, ...patch.sounds } };
    this.emit();
    await this.kv.setItem(LOOK_KEY, JSON.stringify(this.value));
  }

  private emit() {
    for (const fn of this.listeners) fn();
  }
}
