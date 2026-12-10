'use client';

import {
  type NotificationPreferences,
  OWN_ACTION_SOUNDS,
  SOUND_EFFECT_LABELS,
  SOUND_EFFECTS,
  SOUND_EVENT_INFO,
  SOUND_EVENTS,
  type SoundChoice,
  type SoundEffectKey,
  type SoundEvent,
  soundLevel,
} from '@dealflow/types';
import { Button, cn } from '@dealflow/ui';
import { Play } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useT } from '@/lib/i18n';
import { previewSound } from '@/lib/sound-effects';

const selectClass = 'h-8 rounded-md border border-input bg-background px-2 text-sm disabled:opacity-50';

/**
 * Sound effects (ADR 0143): the sound and volume for each kind of event, a play button for each, and the switch for
 * sounds on the person's own finished actions. Every change saves at once, like the rest of Sound and alerts.
 */
export function SoundEffectsSettings({ prefs, update }: { prefs: NotificationPreferences; update: (patch: Partial<NotificationPreferences>) => void }) {
  const t = useT();
  const setChoice = (event: SoundEvent, choice: SoundChoice) => update({ soundChoices: { ...prefs.soundChoices, [event]: choice } });

  return (
    <div className="space-y-4 ps-7" data-sound-effects="">
      <fieldset disabled={!prefs.sound}>
        <legend className="text-sm font-medium">{t('A sound for each kind of event')}</legend>
        <p className="text-xs text-muted-foreground">{t('Each kind of event has its own sound, so you can tell what happened without looking. When several arrive together, you hear the most important one.')}</p>
        <ul className="mt-3 divide-y divide-border rounded-lg border border-border">
          {SOUND_EVENTS.map((e) => (
            <EventRow key={e} event={e} choice={prefs.soundChoices[e]} mainVolume={prefs.volume} onChange={(c) => setChoice(e, c)} />
          ))}
        </ul>
      </fieldset>

      <label className="flex items-start gap-3">
        <input
          type="checkbox"
          className="mt-1 size-4 accent-[hsl(var(--sf-red))]"
          checked={prefs.ownActionSounds}
          disabled={!prefs.sound}
          onChange={(e) => update({ ownActionSounds: e.target.checked })}
          data-own-action-sounds=""
        />
        <span>
          <span className="block text-sm font-medium">{t('Play a sound when I finish something myself')}</span>
          <span className="block text-xs text-muted-foreground">
            {t('For example:')} {[...new Set(OWN_ACTION_SOUNDS.map((a) => a.what))].slice(0, 6).map((w) => t.maybe(w)).join(', ')}.
          </span>
        </span>
      </label>
    </div>
  );
}

function EventRow({ event, choice, mainVolume, onChange }: { event: SoundEvent; choice: SoundChoice; mainVolume: number; onChange: (c: SoundChoice) => void }) {
  const t = useT();
  const info = SOUND_EVENT_INFO[event];
  // The slider keeps its own value while dragging and saves on release, so a drag is one save, not dozens.
  const [volume, setVolume] = useState(choice.volume);
  useEffect(() => setVolume(choice.volume), [choice.volume]);
  const silent = choice.sound === 'none';
  const id = `sound-${event}`;

  return (
    <li className="grid gap-2 p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center" data-sound-event={event}>
      <div className="min-w-0">
        <label htmlFor={`${id}-sound`} className="block text-sm font-medium">
          {t.maybe(info.label)}
        </label>
        <span className="block text-xs text-muted-foreground">{t.maybe(info.examples)}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <select
          id={`${id}-sound`}
          className={selectClass}
          value={choice.sound}
          onChange={(e) => {
            const sound = e.target.value as SoundEffectKey | 'none';
            onChange({ ...choice, sound });
            if (sound !== 'none') previewSound(sound, soundLevel(mainVolume, { sound, volume }));
          }}
        >
          {SOUND_EFFECTS.map((s) => (
            <option key={s} value={s}>
              {t.maybe(SOUND_EFFECT_LABELS[s])}
              {s === info.sound ? ` (${t('default')})` : ''}
            </option>
          ))}
          <option value="none">{t('No sound')}</option>
        </select>
        <input
          type="range"
          min={10}
          max={100}
          step={10}
          value={volume}
          disabled={silent}
          aria-label={t('Volume for {label}', { label: t.maybe(info.label) })}
          aria-valuetext={`${volume}%`}
          className={cn('w-24 accent-[hsl(var(--sf-red))]', silent && 'opacity-50')}
          onChange={(e) => setVolume(Number(e.target.value))}
          onPointerUp={() => volume !== choice.volume && onChange({ ...choice, volume })}
          onKeyUp={() => volume !== choice.volume && onChange({ ...choice, volume })}
          onBlur={() => volume !== choice.volume && onChange({ ...choice, volume })}
        />
        <span className="w-9 text-xs tabular text-muted-foreground">{volume}%</span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={silent}
          onClick={() => !silent && previewSound(choice.sound as SoundEffectKey, soundLevel(mainVolume, { ...choice, volume }))}
          aria-label={t('Play the {label} sound', { label: t.maybe(info.label) })}
        >
          <Play className="size-3.5" aria-hidden />
        </Button>
      </div>
    </li>
  );
}
