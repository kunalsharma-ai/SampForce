'use client';

import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  loudestSoundEvent,
  type NotificationPreferences,
  ownActionSoundOf,
  type SoundEffectKey,
  soundEffectUrl,
  type SoundEvent,
  soundLevel,
} from '@dealflow/types';

/*
 * The browser's sound effects (ADR 0143). One player for every sound SampForce makes in a workspace: notifications,
 * team and client chat, and the person's own finished actions. Each kind of event has its own short sound and
 * volume (the person's notification preferences), and the main switch silences all of them.
 *
 * Browsers only play sound after the person has clicked or typed on the page. Until then the newest sound waits and
 * plays at the next click or key press, within a minute, or is dropped; nothing ever plays when SampForce first opens.
 * Sounds closer together than SPACING_MS are merged into one, so a burst of notifications never rings repeatedly.
 */

/** The longest any one sound plays, and the gap within which a second sound is merged into the first. */
const SPACING_MS = 900;
/** A sound that could not play yet still plays at the next interaction within this time. */
const WAIT_MS = 60_000;
/** The loudest a sound plays at 100 % main volume and 100 % event volume; well below full scale. */
const PEAK = 0.6;

let prefs: NotificationPreferences = DEFAULT_NOTIFICATION_PREFERENCES;
let ctx: AudioContext | null = null;
const buffers = new Map<SoundEffectKey, Promise<AudioBuffer | null>>();
let pending: { sound: SoundEffectKey; level: number; at: number } | null = null;
let lastAt = 0;
let unlockBound = false;

/** The person's current preferences; the notification hook keeps them up to date. */
export function setSoundPreferences(p: NotificationPreferences | undefined): void {
  prefs = p ?? DEFAULT_NOTIFICATION_PREFERENCES;
}
export function soundPreferences(): NotificationPreferences {
  return prefs;
}

/** What was played, for tests: a headless browser has no speakers, so specs read this instead. */
export interface PlayedSound {
  event: SoundEvent | 'preview';
  sound: SoundEffectKey;
  level: number;
  source: 'notification' | 'own' | 'chat' | 'preview';
}
function record(p: PlayedSound) {
  const g = globalThis as { __sfSounds?: PlayedSound[] };
  (g.__sfSounds ??= []).push(p);
}

function context(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  try {
    ctx ??= new AC();
    return ctx;
  } catch {
    return null;
  }
}

function load(c: AudioContext, sound: SoundEffectKey): Promise<AudioBuffer | null> {
  let b = buffers.get(sound);
  if (!b) {
    b = fetch(soundEffectUrl(sound))
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
      .then((data) => c.decodeAudioData(data))
      .catch(() => {
        buffers.delete(sound);
        return null;
      });
    buffers.set(sound, b);
  }
  return b;
}

function bindUnlock() {
  if (unlockBound || typeof window === 'undefined') return;
  unlockBound = true;
  const unlock = () => {
    const c = context();
    if (!c || !pending) return;
    void c.resume().then(() => {
      if (pending && Date.now() - pending.at < WAIT_MS) void output(c, pending.sound, pending.level);
      pending = null;
    });
  };
  window.addEventListener('pointerdown', unlock, { capture: true });
  window.addEventListener('keydown', unlock, { capture: true });
}

async function output(c: AudioContext, sound: SoundEffectKey, level: number): Promise<void> {
  const buffer = await load(c, sound);
  if (!buffer) return;
  const src = c.createBufferSource();
  const gain = c.createGain();
  src.buffer = buffer;
  gain.gain.value = PEAK * level;
  src.connect(gain).connect(c.destination);
  src.start();
}

/** Plays a sound at a level (0 to 1) now if the browser allows it, otherwise at the next click (within a minute). */
function play(sound: SoundEffectKey, level: number): 'played' | 'waiting' | 'unavailable' {
  const c = context();
  if (!c || level <= 0) return 'unavailable';
  bindUnlock();
  if (c.state === 'running') {
    void output(c, sound, level);
    return 'played';
  }
  pending = { sound, level, at: Date.now() };
  void c
    .resume()
    .then(() => {
      if (c.state === 'running' && pending) {
        void output(c, pending.sound, pending.level);
        pending = null;
      }
    })
    .catch(() => undefined);
  return 'waiting';
}

/**
 * Plays the sound the person chose for this kind of event, if their main switch is on and the event is not silent.
 * Returns whether anything was (or will be) played.
 */
export function playSoundEvent(event: SoundEvent, source: PlayedSound['source']): boolean {
  if (!prefs.sound || prefs.volume <= 0) return false;
  if (source === 'own' && !prefs.ownActionSounds) return false;
  const choice = prefs.soundChoices[event];
  const level = soundLevel(prefs.volume, choice);
  if (choice.sound === 'none' || level <= 0) return false;
  const now = Date.now();
  if (now - lastAt < SPACING_MS) return false;
  lastAt = now;
  record({ event, sound: choice.sound, level, source });
  play(choice.sound, level);
  return true;
}

/** The one sound for several events that arrived together: the one that matters most. */
export function playSoundEvents(events: SoundEvent[], source: PlayedSound['source']): boolean {
  const e = loudestSoundEvent(events);
  return e ? playSoundEvent(e, source) : false;
}

/** The settings screen's preview: always plays (ignores the switch and spacing), at the given level. */
export function previewSound(sound: SoundEffectKey, level: number): void {
  record({ event: 'preview', sound, level, source: 'preview' });
  play(sound, level);
}

/** Called by the API helper after a request succeeded: the person's own finished actions make their sound. */
export function soundForOwnRequest(method: string, path: string, body: unknown): void {
  if (typeof window === 'undefined') return;
  const event = ownActionSoundOf(method, path, body);
  if (event) playSoundEvent(event, 'own');
}
