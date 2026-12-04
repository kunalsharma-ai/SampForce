'use client';

import {
  COMPANY_SIZES,
  type CompanySize,
  DISCOVERY_CITIES,
  DISCOVERY_SOURCE_DEFS,
  DISCOVERY_SOURCES,
  DISCOVERY_STATES,
  type DiscoveryOptionKind,
  type DiscoveryProfileInput,
  type DiscoveryProfileRow,
  type DiscoverySource,
  discoveryProfileInputSchema,
} from '@dealflow/types';
import { Button, cn, Dialog, DialogContent, DialogDescription, DialogTitle, Input, Label } from '@dealflow/ui';
import { Building2, Check, Globe2, KeyRound, MapPin, Radar, Tags } from 'lucide-react';
import * as React from 'react';
import { type ComboOption, MultiCombobox } from '@/components/forms/combobox';
import { countryOptions } from '@/components/forms/locale-data';
import { ApiError } from '@/lib/api';
import { useDiscoveryOptions, useDiscoverySettings, useProfileMutations } from '@/lib/company-discovery';
import { type MessageKey, useT } from '@/lib/i18n';

const EMPTY: DiscoveryProfileInput = {
  name: '',
  industries: [],
  services: [],
  countries: [],
  regions: [],
  states: [],
  cities: [],
  sizes: [],
  foundedFrom: null,
  foundedTo: null,
  audiences: [],
  includeKeywords: [],
  excludeKeywords: [],
  requireWebsite: true,
  sources: [...DISCOVERY_SOURCES],
  autoRefill: true,
};

function fromRow(p: DiscoveryProfileRow): DiscoveryProfileInput {
  const { name, industries, services, countries, regions, states, cities, sizes, foundedFrom, foundedTo, audiences, includeKeywords, excludeKeywords, requireWebsite, sources, autoRefill } = p;
  return { name, industries, services, countries, regions, states, cities, sizes, foundedFrom, foundedTo, audiences, includeKeywords, excludeKeywords, requireWebsite, sources, autoRefill };
}

/** Creating or changing a profile: every filter is a list to pick from, and anything typed that is not there is added. */
export function ProfileEditor({ profile, onClose, onSaved }: { profile: DiscoveryProfileRow | null; onClose: () => void; onSaved: (p: DiscoveryProfileRow) => void }) {
  const t = useT();
  const [form, setForm] = React.useState<DiscoveryProfileInput>(profile ? fromRow(profile) : EMPTY);
  const [problems, setProblems] = React.useState<Record<string, string>>({});
  const options = useDiscoveryOptions();
  const settings = useDiscoverySettings();
  const m = useProfileMutations();
  const set = <K extends keyof DiscoveryProfileInput>(k: K, v: DiscoveryProfileInput[K]) => setForm((f) => ({ ...f, [k]: v }));

  const optionsOf = (kind: DiscoveryOptionKind, extra: string[] = []): ComboOption[] => {
    const own = (options.data?.options ?? []).filter((o) => o.kind === kind && !o.hidden).map((o) => o.label);
    return [...new Set([...extra, ...own])].map((v) => ({ value: v, label: v }));
  };
  const placeExtra = (table: Readonly<Record<string, readonly string[]>>) => (form.countries.length ? form.countries.flatMap((c) => table[c] ?? []) : []);
  const ready = new Map((settings.data?.usage.sources ?? []).map((s) => [s.source, s.ready]));

  const save = () => {
    const parsed = discoveryProfileInputSchema.safeParse(form);
    if (!parsed.success) {
      setProblems(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0] ?? 'name'), i.message])));
      return;
    }
    setProblems({});
    m.save.mutate(
      { id: profile?.id ?? null, body: parsed.data },
      {
        onSuccess: onSaved,
        onError: (e) => {
          if (e instanceof ApiError && e.details?.length) setProblems(Object.fromEntries(e.details.map((d) => [d.path.split('.')[0]!, d.message])));
        },
      },
    );
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="top-[5%] flex max-h-[90dvh] max-w-3xl flex-col overflow-hidden p-0">
        <form
          className="flex min-h-0 flex-1 flex-col"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <div className="shrink-0 space-y-1 border-b border-border px-5 py-4 pe-12">
            <DialogTitle className="text-lg font-semibold">{profile ? t('Edit discovery profile') : t('New discovery profile')}</DialogTitle>
            <DialogDescription className="text-sm text-muted-foreground">{t('Pick from the lists or type your own value and press Enter. Your own values are saved for next time.')}</DialogDescription>
          </div>

          <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-5">
            <Field id="cd-name" label={t('Profile name')} error={problems.name}>
              <Input id="cd-name" value={form.name} maxLength={80} onChange={(e) => set('name', e.target.value)} placeholder={t('For example: Healthcare research, India')} aria-invalid={!!problems.name} />
            </Field>

            <Section icon={Building2} title="What companies do">
              <Field id="cd-industries" label={t('Industries')} hint={t('Only companies in these industries are shown.')} error={problems.industries}>
                <MultiCombobox id="cd-industries" aria-label={t('Industries')} options={optionsOf('industry')} maxShown={200} value={form.industries} onChange={(v) => set('industries', v)} creatable max={20} maxLength={80} placeholder={t('Choose or type an industry')} />
              </Field>
              <Field id="cd-services" label={t('Services & segments')} hint={t('For example Market Research or Clinical Trials. A company must mention at least one.')}>
                <MultiCombobox id="cd-services" aria-label={t('Services & segments')} options={optionsOf('service')} maxShown={400} value={form.services} onChange={(v) => set('services', v)} creatable max={30} maxLength={80} placeholder={t('Choose or type a service')} />
              </Field>
              <Field id="cd-audiences" label={t('Who they serve')} hint={t('Their audience or market, such as B2B, SMEs, patients or doctors. Leave empty for anyone; when chosen, a company must mention one.')}>
                <MultiCombobox id="cd-audiences" aria-label={t('Who they serve')} options={optionsOf('audience')} maxShown={200} value={form.audiences} onChange={(v) => set('audiences', v)} creatable max={20} maxLength={80} placeholder={t('Choose or type an audience')} />
              </Field>
            </Section>

            <Section icon={MapPin} title="Where">
              <div className="grid gap-4 md:grid-cols-2">
                <Field id="cd-countries" label={t('Countries')}>
                  <MultiCombobox id="cd-countries" aria-label={t('Countries')} options={countryOptions(t.formatLocale)} value={form.countries} onChange={(v) => set('countries', v)} max={60} placeholder={t('Any country')} />
                </Field>
                <Field id="cd-regions" label={t('Regions')}>
                  <MultiCombobox id="cd-regions" aria-label={t('Regions')} options={optionsOf('region')} maxShown={200} value={form.regions} onChange={(v) => set('regions', v)} creatable max={10} maxLength={80} placeholder={t('For example Gulf (GCC) or Europe')} />
                </Field>
                <Field id="cd-states" label={t('States or provinces')}>
                  <MultiCombobox id="cd-states" aria-label={t('States or provinces')} options={optionsOf('state', placeExtra(DISCOVERY_STATES))} value={form.states} onChange={(v) => set('states', v)} creatable max={20} maxLength={80} placeholder={t('Any state')} />
                </Field>
                <Field id="cd-cities" label={t('Cities')}>
                  <MultiCombobox id="cd-cities" aria-label={t('Cities')} options={optionsOf('city', placeExtra(DISCOVERY_CITIES))} value={form.cities} onChange={(v) => set('cities', v)} creatable max={30} maxLength={80} placeholder={t('Any city')} />
                </Field>
              </div>
            </Section>

            <Section icon={Tags} title="Company size and age">
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">{t('People working there')}</legend>
                <div className="flex flex-wrap gap-2">
                  {COMPANY_SIZES.map((s) => {
                    const on = form.sizes.includes(s);
                    return (
                      <button
                        key={s}
                        type="button"
                        aria-pressed={on}
                        onClick={() => set('sizes', on ? form.sizes.filter((x) => x !== s) : ([...form.sizes, s] as CompanySize[]))}
                        className={cn('inline-flex min-h-9 items-center gap-1 rounded-full border px-3 text-sm tabular-nums', on ? 'border-violet-500/60 bg-violet-500/10 font-medium' : 'border-border hover:bg-muted')}
                      >
                        {on && <Check className="size-3.5" aria-hidden />}
                        {s}
                      </button>
                    );
                  })}
                </div>
                <p className="text-xs text-muted-foreground">{t('Companies whose head count is not known are still shown.')}</p>
              </fieldset>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field id="cd-from" label={t('Founded from (year)')}>
                  <Input id="cd-from" type="number" inputMode="numeric" min={1600} max={2100} value={form.foundedFrom ?? ''} onChange={(e) => set('foundedFrom', e.target.value ? Number(e.target.value) : null)} />
                </Field>
                <Field id="cd-to" label={t('Founded until (year)')} error={problems.foundedTo}>
                  <Input id="cd-to" type="number" inputMode="numeric" min={1600} max={2100} value={form.foundedTo ?? ''} onChange={(e) => set('foundedTo', e.target.value ? Number(e.target.value) : null)} aria-invalid={!!problems.foundedTo} />
                </Field>
              </div>
            </Section>

            <Section icon={KeyRound} title="Keywords">
              <div className="grid gap-4 md:grid-cols-2">
                <Field id="cd-include" label={t('Must mention one of')}>
                  <MultiCombobox id="cd-include" aria-label={t('Must mention one of')} options={optionsOf('keyword')} value={form.includeKeywords} onChange={(v) => set('includeKeywords', v)} creatable max={20} maxLength={60} placeholder={t('Type a word and press Enter')} />
                </Field>
                <Field id="cd-exclude" label={t('Leave out companies that mention')}>
                  <MultiCombobox id="cd-exclude" aria-label={t('Leave out companies that mention')} options={optionsOf('keyword')} value={form.excludeKeywords} onChange={(v) => set('excludeKeywords', v)} creatable max={30} maxLength={60} placeholder={t('For example: jobs, hospital')} />
                </Field>
              </div>
            </Section>

            <Section icon={Radar} title="Sources">
              <ul className="grid gap-2 sm:grid-cols-2">
                {DISCOVERY_SOURCE_DEFS.map((s) => {
                  const on = form.sources.includes(s.key);
                  const isReady = ready.get(s.key) ?? !s.needsSetup;
                  return (
                    <li key={s.key}>
                      <label className={cn('flex h-full cursor-pointer gap-3 rounded-xl border p-3', on ? 'border-violet-500/60 bg-violet-500/5' : 'border-border')}>
                        <input
                          type="checkbox"
                          className="mt-0.5 size-4 shrink-0 accent-violet-600"
                          checked={on}
                          onChange={() => set('sources', on ? form.sources.filter((x) => x !== s.key) : ([...form.sources, s.key] as DiscoverySource[]))}
                        />
                        <span className="min-w-0 space-y-0.5">
                          <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
                            {t.maybe(s.label)}
                            {!isReady && <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-xs text-amber-900 dark:text-amber-100">{t('Not set up')}</span>}
                          </span>
                          <span className="block text-xs text-muted-foreground">{t.maybe(s.description)}</span>
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
              <div className="space-y-2">
                <Toggle checked={form.requireWebsite} onChange={(v) => set('requireWebsite', v)} label={t('Only companies with a website')} hint={t('Turn off to include registered companies from GLEIF, which has no websites.')} />
                <Toggle checked={form.autoRefill} onChange={(v) => set('autoRefill', v)} label={t('Refill the backlog in the background')} hint={t('When fewer than 20 are waiting, SampForce searches again by itself, within the daily limits.')} />
              </div>
            </Section>
            {m.save.isError && (
              <p role="alert" className="text-sm text-critical">
                {m.save.error.message}
              </p>
            )}
          </div>

          <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-border bg-popover px-5 py-3">
            {profile && (
              <Button
                type="button"
                variant="ghost"
                className="me-auto text-critical"
                disabled={m.remove.isPending}
                onClick={() => {
                  if (window.confirm(t('Delete this profile? Companies it found are still never suggested again.'))) m.remove.mutate(profile.id, { onSuccess: onClose });
                }}
              >
                {t('Delete profile')}
              </Button>
            )}
            <Button type="button" variant="outline" onClick={onClose}>
              {t('Cancel')}
            </Button>
            <Button type="submit" disabled={m.save.isPending}>
              <Globe2 aria-hidden />
              {profile ? t('Save changes') : t('Save and find companies')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Section({ icon: Icon, title, children }: { icon: typeof Building2; title: MessageKey; children: React.ReactNode }) {
  const t = useT();
  return (
    <section className="space-y-3">
      <h3 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
        <Icon className="size-4" aria-hidden />
        {t(title)}
      </h3>
      {children}
    </section>
  );
}

function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: string; error?: string | undefined; children: React.ReactNode }) {
  const t = useT();
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      {error && (
        <p className="text-xs text-critical" role="alert">
          {t.maybe(error)}
        </p>
      )}
    </div>
  );
}

function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-lg p-1">
      <input type="checkbox" role="switch" className="mt-0.5 size-4 shrink-0 accent-violet-600" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="min-w-0">
        <span className="block text-sm font-medium">{label}</span>
        <span className="block text-xs text-muted-foreground">{hint}</span>
      </span>
    </label>
  );
}
