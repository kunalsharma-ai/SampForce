'use client';

import { type Appearance, getTheme, THEMES, type ThemeDefinition } from '@dealflow/types';
import { cn, Popover, PopoverContent, PopoverTrigger } from '@dealflow/ui';
import { Check, Monitor, Moon, SlidersHorizontal, Sun } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { type MessageKey, useT } from '@/lib/i18n';
import { usePreferences } from '@/stores/preferences';

/** Whether the page is painted dark now: the person's choice, or the device's when they chose Automatic. */
export function useIsDark(): boolean {
  const mode = usePreferences((s) => s.appearance.mode);
  const [systemDark, setSystemDark] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    setSystemDark(mq.matches);
    const on = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return mode === 'dark' || (mode === 'system' && systemDark);
}

/** The four colours that make a theme recognisable, in the mode the page is in; the person's own overrides win. */
function swatch(th: ThemeDefinition, dark: boolean, a?: Appearance): string[] {
  const base = dark ? th.dark : th.light;
  return [a?.primary ?? base.primary, a?.secondary ?? base.secondary, a?.accent ?? base.accent, base.chart[2]];
}

const MODES: { value: Appearance['mode']; label: MessageKey; icon: typeof Sun }[] = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'Automatic', icon: Monitor },
];

/**
 * The header's colour theme picker (Kunal, 2026-12-09): a multicolour swatch of the current theme that opens every
 * Theme Studio theme (ADR 0040) as a colour card, with Light, Dark and Automatic on top. A choice paints the page at
 * once and is saved to the person's account like any Theme Studio change.
 */
export function HeaderThemePicker() {
  const t = useT();
  const appearance = usePreferences((s) => s.appearance);
  const update = usePreferences((s) => s.update);
  const dark = useIsDark();
  const [open, setOpen] = useState(false);
  const current = getTheme(appearance.themeId);
  const colours = swatch(current, dark, appearance);
  const themes = THEMES.filter((th) => th.id !== 'custom' || th.id === appearance.themeId);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={t('Colour theme: {name}', { name: current.name })}
          data-header-theme={current.id}
          className="group flex h-9 shrink-0 items-center gap-2 rounded-full border border-border bg-surface/70 p-1 text-xs font-semibold shadow-sm transition hover:border-primary/40 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring 2xl:pe-3"
        >
          <span
            aria-hidden
            className="sf-theme-orb size-7 shrink-0 rounded-full ring-2 ring-background"
            style={{ background: `conic-gradient(from 210deg, ${colours[0]}, ${colours[1]}, ${colours[2]}, ${colours[3]}, ${colours[0]})` }}
          />
          <span className="hidden max-w-[9rem] truncate 2xl:inline" data-header-theme-name="">
            {current.name}
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[22rem] p-0" data-theme-picker="">
        <div className="space-y-3 p-4">
          <p className="text-sm font-semibold">{t('Colour theme')}</p>
          <div role="radiogroup" aria-label={t('Colour mode')} className="grid grid-cols-3 gap-1 rounded-full border border-border bg-muted/50 p-1">
            {MODES.map((m) => {
              const on = appearance.mode === m.value;
              return (
                <button
                  key={m.value}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => update({ mode: m.value })}
                  data-theme-mode={m.value}
                  className={cn(
                    'flex h-8 items-center justify-center gap-1.5 rounded-full text-xs font-medium transition',
                    on ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:bg-surface hover:text-foreground',
                  )}
                >
                  <m.icon className="size-3.5" aria-hidden /> {t(m.label)}
                </button>
              );
            })}
          </div>
        </div>
        <div role="radiogroup" aria-label={t('Colour theme')} className="grid max-h-[50vh] grid-cols-2 gap-2 overflow-y-auto border-t border-border p-3">
          {themes.map((th) => {
            const on = th.id === appearance.themeId;
            const c = swatch(th, dark);
            const bg = dark ? th.dark.background : th.light.background;
            return (
              <button
                key={th.id}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => update({ themeId: th.id })}
                data-theme-option={th.id}
                className={cn(
                  'group relative flex flex-col gap-1.5 rounded-lg border p-2 text-start text-xs font-medium transition hover:-translate-y-0.5 hover:shadow-md',
                  on ? 'border-primary ring-2 ring-primary/30' : 'border-border hover:border-primary/40',
                )}
              >
                <span aria-hidden className="flex h-6 overflow-hidden rounded-md border border-black/10" style={{ background: bg }}>
                  {c.map((col, i) => (
                    <span key={i} className="flex-1" style={{ background: col, marginInlineStart: i === 0 ? '30%' : 0 }} />
                  ))}
                </span>
                <span className="flex items-center gap-1">
                  <span className="truncate">{th.name}</span>
                  {on && <Check className="ms-auto size-3.5 shrink-0 text-primary" aria-hidden />}
                </span>
              </button>
            );
          })}
        </div>
        <Link
          href="/app/settings/appearance"
          onClick={() => setOpen(false)}
          className="flex items-center gap-2 border-t border-border px-4 py-2.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <SlidersHorizontal className="size-4" aria-hidden /> {t('Open Theme Studio')}
        </Link>
      </PopoverContent>
    </Popover>
  );
}

/** One click between light and dark, with the sun and moon trading places. */
export function HeaderModeToggle() {
  const t = useT();
  const dark = useIsDark();
  const update = usePreferences((s) => s.update);
  const label = dark ? t('Switch to light mode') : t('Switch to dark mode');
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={() => update({ mode: dark ? 'light' : 'dark' })}
      data-header-mode={dark ? 'dark' : 'light'}
      className="sf-mode-toggle relative grid size-9 shrink-0 place-items-center overflow-hidden rounded-full border border-border bg-surface/70 shadow-sm transition hover:border-primary/40 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Sun className={cn('sf-mode-icon absolute size-4 text-amber-600 dark:text-amber-400', dark && 'sf-mode-off')} aria-hidden />
      <Moon className={cn('sf-mode-icon absolute size-4 text-indigo-300', !dark && 'sf-mode-off')} aria-hidden />
    </button>
  );
}
