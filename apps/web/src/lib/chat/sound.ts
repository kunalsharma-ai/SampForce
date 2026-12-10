'use client';

import { create } from 'zustand';
import { playSoundEvent } from '../sound-effects';

/*
 * The new-message sound (redesign R9). Since ADR 0143 it is the "Messages" sound effect, with the sound and volume
 * the person chose in Sound and alerts (team chat and client chat alike); this switch, kept on this device, can still
 * silence chat alone. Browsers play sound only after the person has clicked or typed on the page once.
 */

const KEY = 'sf.chatSound';

function readOn(): boolean {
  try {
    return localStorage.getItem(KEY) !== 'off';
  } catch {
    return true;
  }
}

interface SoundState {
  on: boolean;
  set: (on: boolean) => void;
}

export const useChatSound = create<SoundState>((set) => ({
  on: typeof window === 'undefined' ? true : readOn(),
  set: (on) => {
    try {
      localStorage.setItem(KEY, on ? 'on' : 'off');
    } catch {
      // Storage may be refused; the choice then lasts until the page reloads.
    }
    set({ on });
  },
}));

let lastPlayed = 0;
/** How many chimes played on this page; tests read it, since a headless browser has no speakers. */
export function chimesPlayed(): number {
  return (globalThis as { __sfChimes?: number }).__sfChimes ?? 0;
}

/** Plays the message sound once, at most every 1.5 seconds so a burst of messages does not ring repeatedly. */
export function playMessageSound(): void {
  if (!useChatSound.getState().on) return;
  const now = Date.now();
  if (now - lastPlayed < 1500) return;
  lastPlayed = now;
  const g = globalThis as { __sfChimes?: number };
  g.__sfChimes = (g.__sfChimes ?? 0) + 1;
  playSoundEvent('message', 'chat');
}
