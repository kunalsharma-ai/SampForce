'use client';

import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input } from '@dealflow/ui';
import {
  MOBILE_BANNER_TONES,
  MOBILE_LEVELS,
  MOBILE_MODULE_DEFS,
  MOBILE_ONBOARDING_ICONS,
  MOBILE_PALETTE_DEFS,
  MOBILE_PALETTES,
  MOBILE_QUICK_ACTION_DEFS,
  MOBILE_QUICK_ACTIONS,
  MOBILE_SOUND_CATEGORIES,
  MOBILE_SOUND_CATEGORY_LABELS,
  MOBILE_SOUND_LABELS,
  MOBILE_SOUNDS,
  MOBILE_THEME_MODES,
  type MobileAppConfig,
  type MobileBannerTone,
  type MobileModuleKey,
  type MobilePaletteKey,
  type MobileSoundKey,
  type MobileThemeMode,
  type MobileWorkspaceLevel,
} from '@dealflow/types';
import { Play } from 'lucide-react';
import { useState } from 'react';
import { Field } from '@/components/revenue/tabs';
import { useT } from '@/lib/i18n';
import { MOBILE_BANNER_TONE_LABEL as TONE_LABEL, MOBILE_LEVEL_LABEL, MOBILE_MODE_LABEL as MODE_LABEL, MOBILE_MOTION_LABEL as MOTION_LABEL, MOBILE_SLIDE_ICON_LABEL as ICON_LABEL } from '@/lib/mobile';

/*
 * The Configuration Center's experience steps (ADR 0122): how the app looks, sounds, greets people and signs them in.
 * Each control edits the draft; phones change when it is published, within seconds through live sync.
 */

type EditProps = { draft: MobileAppConfig; edit: (fn: (c: MobileAppConfig) => void) => void };

function Check({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <label className={`inline-flex items-center gap-2 text-sm ${disabled ? 'opacity-60' : 'cursor-pointer'}`}>
      <input type="checkbox" className="size-4 accent-primary" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

const selectClass = 'h-control w-full rounded-md border border-input bg-surface px-3 text-sm';

/** The gradient swatch of a colour theme; 'brand' uses the organisation's own colours. */
function Swatch({ palette, draft }: { palette: MobilePaletteKey; draft: MobileAppConfig }) {
  const p = palette === 'brand' ? { primary: draft.branding.primaryColor, accent: draft.branding.accentColor } : MOBILE_PALETTE_DEFS[palette];
  return <span aria-hidden className="inline-block size-8 shrink-0 rounded-full border border-border shadow-sm" style={{ background: `linear-gradient(135deg, ${p.primary}, ${p.accent})` }} />;
}

export function AppearanceStep({ draft, edit }: EditProps) {
  const t = useT();
  const a = draft.appearance;
  const toggle = <T extends string>(list: T[], v: T, on: boolean) => (on ? [...list, v] : list.filter((x) => x !== v));
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>{t('Light, dark and colour themes')}</CardTitle>
          <CardDescription>{t('Choose which looks your people may pick in the app, and the one everybody starts with.')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t('Modes people may use')}</legend>
            <div className="flex flex-wrap gap-4">
              {MOBILE_THEME_MODES.map((m) => (
                <Check key={m} checked={a.modes.includes(m)} disabled={a.modes.length === 1 && a.modes.includes(m)} label={t.maybe(MODE_LABEL[m])} onChange={(v) => edit((c) => void (c.appearance.modes = toggle(c.appearance.modes, m, v)))} />
              ))}
            </div>
          </fieldset>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t('Colour themes people may use')}</legend>
            <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {MOBILE_PALETTES.map((p) => (
                <li key={p} className="flex items-center gap-3 rounded-md border border-border p-2">
                  <Swatch palette={p} draft={draft} />
                  <Check
                    checked={a.palettes.includes(p)}
                    disabled={a.palettes.length === 1 && a.palettes.includes(p)}
                    label={t.maybe(MOBILE_PALETTE_DEFS[p].label)}
                    onChange={(v) => edit((c) => void (c.appearance.palettes = toggle(c.appearance.palettes, p, v)))}
                  />
                </li>
              ))}
            </ul>
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field id="ma-mode" label={t('Starting mode')}>
              <select id="ma-mode" className={selectClass} value={a.defaultMode} onChange={(e) => edit((c) => void (c.appearance.defaultMode = e.target.value as MobileThemeMode))}>
                {a.modes.map((m) => (
                  <option key={m} value={m}>
                    {t.maybe(MODE_LABEL[m])}
                  </option>
                ))}
              </select>
            </Field>
            <Field id="ma-palette" label={t('Starting colour theme')}>
              <select id="ma-palette" className={selectClass} value={a.defaultPalette} onChange={(e) => edit((c) => void (c.appearance.defaultPalette = e.target.value as MobilePaletteKey))}>
                {a.palettes.map((p) => (
                  <option key={p} value={p}>
                    {t.maybe(MOBILE_PALETTE_DEFS[p].label)}
                  </option>
                ))}
              </select>
            </Field>
            <Field id="ma-motion" label={t('Animations')}>
              <select id="ma-motion" className={selectClass} value={a.motion} onChange={(e) => edit((c) => void (c.appearance.motion = e.target.value as typeof a.motion))}>
                {(['full', 'reduced', 'off'] as const).map((m) => (
                  <option key={m} value={m}>
                    {t.maybe(MOTION_LABEL[m])}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <Check checked={a.personalChoice} label={t('People may choose their own mode and colour theme from the allowed ones')} onChange={(v) => edit((c) => void (c.appearance.personalChoice = v))} />
          <p className="text-xs text-muted-foreground">{t('A phone set to reduce motion always gets gentle animations, whatever is chosen here.')}</p>
        </CardContent>
      </Card>
    </div>
  );
}

/** Plays one of the app's sounds in the browser, the same file the phone plays. */
function playSound(s: MobileSoundKey) {
  if (s === 'none' || typeof Audio === 'undefined') return;
  void new Audio(`/sounds/effects/${s}.wav`).play().catch(() => undefined);
}

export function SoundsStep({ draft, edit }: EditProps) {
  const t = useT();
  const s = draft.sounds;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('Notification sounds')}</CardTitle>
        <CardDescription>{t('Each kind of notification can have its own sound and vibration. Phones on silent or Do Not Disturb stay quiet.')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap gap-6">
          <Check checked={s.enabled} label={t('Play sounds for notifications')} onChange={(v) => edit((c) => void (c.sounds.enabled = v))} />
          <Check checked={s.personalChoice} disabled={!s.enabled} label={t('People may change sounds and vibration for themselves')} onChange={(v) => edit((c) => void (c.sounds.personalChoice = v))} />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[36rem] text-sm">
            <caption className="sr-only">{t('Sound for each kind of notification')}</caption>
            <thead>
              <tr className="border-b border-border text-start text-xs text-muted-foreground">
                <th scope="col" className="py-2 text-start font-medium">
                  {t('Kind of notification')}
                </th>
                <th scope="col" className="py-2 text-start font-medium">
                  {t('On')}
                </th>
                <th scope="col" className="py-2 text-start font-medium">
                  {t('Sound')}
                </th>
                <th scope="col" className="py-2 text-start font-medium">
                  {t('Vibrate')}
                </th>
              </tr>
            </thead>
            <tbody>
              {MOBILE_SOUND_CATEGORIES.map((cat) => {
                const row = s.categories[cat];
                const label = t.maybe(MOBILE_SOUND_CATEGORY_LABELS[cat]);
                return (
                  <tr key={cat} className="border-b border-border last:border-0">
                    <th scope="row" className="py-2 pe-3 text-start font-normal">
                      {label}
                    </th>
                    <td className="py-2 pe-3">
                      <input type="checkbox" className="size-4 accent-primary" aria-label={t('{kind}: on', { kind: label })} checked={row.enabled} disabled={!s.enabled} onChange={(e) => edit((c) => void (c.sounds.categories[cat].enabled = e.target.checked))} />
                    </td>
                    <td className="py-2 pe-3">
                      <div className="flex items-center gap-2">
                        <select
                          aria-label={t('{kind}: sound', { kind: label })}
                          className={`${selectClass} max-w-[12rem]`}
                          value={row.sound}
                          disabled={!s.enabled || !row.enabled}
                          onChange={(e) => {
                            const v = e.target.value as MobileSoundKey;
                            edit((c) => void (c.sounds.categories[cat].sound = v));
                            playSound(v);
                          }}
                        >
                          {MOBILE_SOUNDS.map((k) => (
                            <option key={k} value={k}>
                              {t.maybe(MOBILE_SOUND_LABELS[k])}
                            </option>
                          ))}
                        </select>
                        <Button variant="outline" size="sm" aria-label={t('Play the {kind} sound', { kind: label })} disabled={row.sound === 'none'} onClick={() => playSound(row.sound)}>
                          <Play className="size-4" aria-hidden />
                        </Button>
                      </div>
                    </td>
                    <td className="py-2">
                      <input type="checkbox" className="size-4 accent-primary" aria-label={t('{kind}: vibrate', { kind: label })} checked={row.vibrate} disabled={!row.enabled} onChange={(e) => edit((c) => void (c.sounds.categories[cat].vibrate = e.target.checked))} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-muted-foreground">{t('All sounds are made for SampForce, so there is nothing to license.')}</p>
      </CardContent>
    </Card>
  );
}

export function WelcomeStep({ draft, edit }: EditProps) {
  const t = useT();
  const w = draft.welcome;
  const slides = w.onboarding.slides;
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>{t('Greeting and welcome')}</CardTitle>
          <CardDescription>{t('The home screen greets each person by the time of day and their first name.')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Check checked={w.greeting} label={t('Greet people by name (Good morning, Good afternoon, Good evening)')} onChange={(v) => edit((c) => void (c.welcome.greeting = v))} />
          <Field id="mw-message" label={t('Line under the greeting')} hint={t('Leave empty for a different encouraging line each day.')}>
            <Input id="mw-message" value={w.message} maxLength={140} placeholder={t('Ready to make today productive?')} onChange={(e) => edit((c) => void (c.welcome.message = e.target.value))} />
          </Field>
          <Field id="mw-signin" label={t('Line on the sign-in screen')} hint={t('Leave empty for the standard welcome.')}>
            <Input id="mw-signin" value={w.signInMessage} maxLength={140} placeholder={t('Great to have you here!')} onChange={(e) => edit((c) => void (c.welcome.signInMessage = e.target.value))} />
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('Banner')}</CardTitle>
          <CardDescription>{t('A notice across the top of the home screen for everyone, until you switch it off.')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Check checked={w.banner.enabled} label={t('Show the banner')} onChange={(v) => edit((c) => void (c.welcome.banner.enabled = v))} />
          <Field id="mw-banner" label={t('Banner text')}>
            <Input id="mw-banner" value={w.banner.text} maxLength={160} disabled={!w.banner.enabled} onChange={(e) => edit((c) => void (c.welcome.banner.text = e.target.value))} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="mw-tone" label={t('Style')}>
              <select id="mw-tone" className={selectClass} value={w.banner.tone} disabled={!w.banner.enabled} onChange={(e) => edit((c) => void (c.welcome.banner.tone = e.target.value as MobileBannerTone))}>
                {MOBILE_BANNER_TONES.map((x) => (
                  <option key={x} value={x}>
                    {t.maybe(TONE_LABEL[x])}
                  </option>
                ))}
              </select>
            </Field>
            <Field id="mw-link" label={t('Opens when tapped')}>
              <select id="mw-link" className={selectClass} value={w.banner.module ?? ''} disabled={!w.banner.enabled} onChange={(e) => edit((c) => void (c.welcome.banner.module = (e.target.value || null) as MobileModuleKey | null))}>
                <option value="">{t('Nothing')}</option>
                {MOBILE_MODULE_DEFS.filter((m) => draft.modules[m.key].enabled).map((m) => (
                  <option key={m.key} value={m.key}>
                    {t.maybe(m.label)}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          {w.banner.enabled && !w.banner.text.trim() && <p className="text-sm text-warning">{t('Write the banner text, or the banner stays hidden.')}</p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('First-time introduction')}</CardTitle>
          <CardDescription>{t('Up to 5 slides shown once, before the first sign-in on a phone.')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Check checked={w.onboarding.enabled} label={t('Show the introduction')} onChange={(v) => edit((c) => void (c.welcome.onboarding.enabled = v))} />
          <ol className="space-y-3">
            {slides.map((s, i) => (
              <li key={i} className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-[1fr_1fr_10rem_auto] sm:items-end">
                <Field id={`mw-s${i}-title`} label={t('Slide {n} title', { n: i + 1 })}>
                  <Input id={`mw-s${i}-title`} value={s.title} maxLength={60} onChange={(e) => edit((c) => void (c.welcome.onboarding.slides[i]!.title = e.target.value))} />
                </Field>
                <Field id={`mw-s${i}-body`} label={t('Slide {n} text', { n: i + 1 })}>
                  <Input id={`mw-s${i}-body`} value={s.body} maxLength={200} onChange={(e) => edit((c) => void (c.welcome.onboarding.slides[i]!.body = e.target.value))} />
                </Field>
                <Field id={`mw-s${i}-icon`} label={t('Picture')}>
                  <select id={`mw-s${i}-icon`} className={selectClass} value={s.icon} onChange={(e) => edit((c) => void (c.welcome.onboarding.slides[i]!.icon = e.target.value as typeof s.icon))}>
                    {MOBILE_ONBOARDING_ICONS.map((x) => (
                      <option key={x} value={x}>
                        {t.maybe(ICON_LABEL[x])}
                      </option>
                    ))}
                  </select>
                </Field>
                <Button variant="outline" size="sm" onClick={() => edit((c) => void c.welcome.onboarding.slides.splice(i, 1))}>
                  {t('Remove')}
                </Button>
              </li>
            ))}
          </ol>
          {slides.length < 5 && (
            <Button variant="outline" size="sm" onClick={() => edit((c) => void c.welcome.onboarding.slides.push({ title: t('New slide'), body: '', icon: 'sparkles' }))}>
              {t('Add a slide')}
            </Button>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export function SignInStep({ draft, edit }: EditProps) {
  const t = useT();
  const s = draft.security;
  const [level, setLevel] = useState<MobileWorkspaceLevel>('EXECUTIVE');
  const chosen = draft.quickActions[level];
  const usable = (a: (typeof MOBILE_QUICK_ACTIONS)[number]) => {
    const def = MOBILE_QUICK_ACTION_DEFS[a];
    const m = draft.modules[def.module];
    return m.enabled && m.levels[level].view && (!def.needsCreate || m.levels[level].create);
  };
  const num = (v: string, min: number, max: number) => Math.max(min, Math.min(max, Math.round(Number(v) || min)));
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>{t('Sign-in and security')}</CardTitle>
          <CardDescription>{t('The server applies these: a phone is signed out when its session ends, whatever the app does.')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Check checked={s.rememberMe} label={t('Offer “Remember me” on the sign-in screen')} onChange={(v) => edit((c) => void (c.security.rememberMe = v))} />
          <div className="grid gap-4 sm:grid-cols-3">
            <Field id="ms-days" label={t('Remembered phones stay signed in (days)')}>
              <Input id="ms-days" type="number" min={1} max={90} value={s.rememberDays} disabled={!s.rememberMe} onChange={(e) => edit((c) => void (c.security.rememberDays = num(e.target.value, 1, 90)))} />
            </Field>
            <Field id="ms-hours" label={t('Other phones stay signed in (hours)')}>
              <Input id="ms-hours" type="number" min={1} max={24} value={s.sessionHours} onChange={(e) => edit((c) => void (c.security.sessionHours = num(e.target.value, 1, 24)))} />
            </Field>
            <Field id="ms-lock" label={t('Ask for fingerprint or face again after (minutes away, 0 = never)')}>
              <Input id="ms-lock" type="number" min={0} max={240} value={s.lockAfterMinutes} disabled={!s.biometrics} onChange={(e) => edit((c) => void (c.security.lockAfterMinutes = num(e.target.value, 0, 240)))} />
            </Field>
          </div>
          <Check checked={s.biometrics} label={t('Offer fingerprint or face unlock on phones that have it')} onChange={(v) => edit((c) => void (c.security.biometrics = v))} />
          <Check checked={s.offlineCache} label={t('Keep the last settings and opened records on the phone for use offline')} onChange={(v) => edit((c) => void (c.security.offlineCache = v))} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('Quick actions')}</CardTitle>
          <CardDescription>{t('Up to 6 shortcut buttons on the home screen of each level. Only actions the level may use are offered.')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Field id="mq-level" label={t('Workspace level')}>
            <select id="mq-level" className={`${selectClass} max-w-xs`} value={level} onChange={(e) => setLevel(e.target.value as MobileWorkspaceLevel)}>
              {MOBILE_LEVELS.map((l) => (
                <option key={l} value={l}>
                  {t.maybe(MOBILE_LEVEL_LABEL[l])}
                </option>
              ))}
            </select>
          </Field>
          <p className="text-sm">{chosen.length ? chosen.map((a) => t.maybe(MOBILE_QUICK_ACTION_DEFS[a].label)).join(' · ') : t('No quick actions for this level.')}</p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {MOBILE_QUICK_ACTIONS.map((a) => (
              <Check
                key={a}
                checked={chosen.includes(a)}
                disabled={!usable(a) || (!chosen.includes(a) && chosen.length >= 6)}
                label={t.maybe(MOBILE_QUICK_ACTION_DEFS[a].label)}
                onChange={(v) => edit((c) => void (c.quickActions[level] = v ? [...c.quickActions[level], a] : c.quickActions[level].filter((x) => x !== a)))}
              />
            ))}
          </div>
          <p className="text-xs text-muted-foreground">{t('Greyed out: the module is off for this level, or the level may not add records there.')}</p>
        </CardContent>
      </Card>
    </div>
  );
}
