'use client';

import type { OrgAutofillPerson, OrgAutofillResult, OrgProfile, OrgProfileInput } from '@dealflow/types';
import { Button, cn, Field, Input } from '@dealflow/ui';
import { Check, ExternalLink, Globe, Loader2, Sparkles, UserRound, Wand2 } from 'lucide-react';
import * as React from 'react';
import { ApiError } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { useOrgMutations } from '@/lib/my-organization';

/** A data URL as a file, for the logo upload. */
async function fileOf(dataUrl: string, name: string): Promise<File> {
  const blob = await (await fetch(dataUrl)).blob();
  return new File([blob], name, { type: blob.type });
}

/**
 * "Find our details" (ADR 0134): with the company's name and website, the company auto-fill engine reads the website
 * and public sources. Everything found is shown with where it came from; what is ticked goes into the profile (and so
 * to clients in the Client Workspace), the logo and Our team.
 */
export function DetailsFinder({ profile }: { profile: OrgProfile }) {
  const t = useT();
  const { findDetails, applyDetails, uploadLogo } = useOrgMutations();
  const [name, setName] = React.useState(profile.exists ? profile.brandName : '');
  const [website, setWebsite] = React.useState(profile.website ?? '');
  const [result, setResult] = React.useState<OrgAutofillResult | null>(null);
  const [chosen, setChosen] = React.useState<Set<string>>(new Set());
  const [people, setPeople] = React.useState<Set<number>>(new Set());
  const [useLogo, setUseLogo] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState<string | null>(null);
  const busy = findDetails.isPending;
  const saving = applyDetails.isPending || uploadLogo.isPending;

  const find = async () => {
    setError(null);
    setDone(null);
    try {
      const r = await findDetails.mutateAsync({ name: name.trim(), website: website.trim() || null });
      setResult(r);
      setChosen(new Set(r.suggestions.filter((s) => !s.filledAlready).map((s) => s.id)));
      setPeople(new Set(r.people.map((_, i) => i)));
      setUseLogo(!!r.logo && !r.hasLogo);
    } catch (err) {
      setResult(null);
      setError(err instanceof ApiError ? err.message : t('Something went wrong. Please try again.'));
    }
  };

  const keep = async () => {
    if (!result) return;
    setError(null);
    const patch: OrgProfileInput = {};
    if (!profile.exists) patch.brandName = name.trim();
    for (const s of result.suggestions) if (chosen.has(s.id)) Object.assign(patch, s.patch);
    const team: OrgAutofillPerson[] = result.people.filter((_, i) => people.has(i));
    try {
      const out = await applyDetails.mutateAsync({ profile: patch, people: team });
      if (useLogo && result.logo) await uploadLogo.mutateAsync(await fileOf(result.logo.dataUrl, `logo.${result.logo.contentType.split('/')[1]?.replace('svg+xml', 'svg') ?? 'png'}`));
      setDone(t('Added {fields} details, {people} people and {logo}. Clients see them in the Client Workspace.', { fields: out.filled.filter((f) => f !== 'brandName').length, people: out.added, logo: useLogo && result.logo ? t('your logo') : t('no logo') }));
      setResult(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('Something went wrong. Please try again.'));
    }
  };

  const toggle = <T,>(set: Set<T>, v: T, on: boolean) => {
    const n = new Set(set);
    if (on) n.add(v);
    else n.delete(v);
    return n;
  };
  const count = chosen.size + people.size + (useLogo ? 1 : 0);

  return (
    <section aria-labelledby="org-finder" className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-violet-500/60 via-sky-500/50 to-emerald-500/50 p-px shadow-sm">
      <div className="relative space-y-4 rounded-[15px] bg-surface p-5">
        <div aria-hidden className="pointer-events-none absolute -end-10 -top-10 size-40 rounded-full bg-violet-500/10 blur-2xl motion-safe:animate-pulse" />
        <div className="relative flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="org-finder" className="flex items-center gap-2 text-base font-semibold">
              <span className="inline-flex size-8 items-center justify-center rounded-xl bg-gradient-to-br from-violet-500 to-sky-500 text-white">
                <Wand2 className="size-4" aria-hidden />
              </span>
              {t('Find our details automatically')}
            </h2>
            <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{t('Type your company name and website. We read your website and public sources, then you tick what to keep. Your legal documents, attachments and capabilities stay yours to add.')}</p>
          </div>
        </div>
        <form
          className="relative grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            void find();
          }}
        >
          <Field id="finder-name" label={t('Company name')}>
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={200} required placeholder={t('For example, Acme Research')} />
          </Field>
          <Field id="finder-website" label={t('Website')}>
            <Input value={website} onChange={(e) => setWebsite(e.target.value)} maxLength={500} inputMode="url" placeholder="https://www.example.com" />
          </Field>
          <Button type="submit" disabled={busy || !name.trim()}>
            {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Sparkles className="size-4" aria-hidden />} {busy ? t('Reading the website…') : result ? t('Find again') : t('Find details')}
          </Button>
        </form>
        {error && (
          <p role="alert" className="rounded-xl border border-critical/40 bg-critical/10 p-3 text-sm">
            {error}
          </p>
        )}
        {done && (
          <p role="status" className="flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm">
            <Check className="size-4 text-emerald-600" aria-hidden /> {done}
          </p>
        )}
        {result && (
          <div className="space-y-4">
            {!result.suggestions.length && !result.people.length && !result.logo && (
              <p role="status" className="text-sm text-muted-foreground">
                {result.error ? (result.error.startsWith('Could not reach ') ? t('Could not reach {site}', { site: result.error.slice('Could not reach '.length) }) : t.maybe(result.error)) : t('Nothing found. You can fill the details in yourself.')}
              </p>
            )}
            {result.logo && (
              <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-border p-3 hover:bg-muted/40">
                <input type="checkbox" className="size-4 accent-primary" checked={useLogo} onChange={(e) => setUseLogo(e.target.checked)} />
                {/* eslint-disable-next-line @next/next/no-img-element -- a data URL from the look-up, not yet stored */}
                <img src={result.logo.dataUrl} alt="" className="size-12 rounded-lg border border-border bg-white object-contain p-1" />
                <span className="text-sm">
                  <span className="font-medium">{t('Use this logo')}</span>
                  {result.hasLogo && <span className="block text-xs text-muted-foreground">{t('It replaces the logo you have now.')}</span>}
                </span>
              </label>
            )}
            {result.suggestions.length > 0 && (
              <fieldset>
                <legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('Found on {site}', { site: result.domain ?? website })}</legend>
                <ul className="grid gap-2 md:grid-cols-2">
                  {result.suggestions.map((s) => (
                    <li key={s.id}>
                      <label className={cn('flex h-full cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors', chosen.has(s.id) ? 'border-primary/50 bg-primary/5' : 'border-border hover:bg-muted/40')}>
                        <input type="checkbox" className="mt-0.5 size-4 accent-primary" checked={chosen.has(s.id)} onChange={(e) => setChosen((c) => toggle(c, s.id, e.target.checked))} />
                        <span className="min-w-0 flex-1 text-sm">
                          <span className="flex flex-wrap items-center gap-2 font-medium">
                            {t.maybe(s.label)}
                            {s.filledAlready && <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">{t('Replaces what you have')}</span>}
                          </span>
                          <span className="mt-0.5 line-clamp-3 block break-words text-muted-foreground">{s.display}</span>
                          {s.sourceUrl && (
                            <a href={s.sourceUrl} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-xs text-primary hover:underline" onClick={(e) => e.stopPropagation()}>
                              <Globe className="size-3" aria-hidden /> {(() => { try { return new URL(s.sourceUrl).hostname; } catch { return s.sourceUrl; } })()} <ExternalLink className="size-3" aria-hidden />
                            </a>
                          )}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              </fieldset>
            )}
            {result.people.length > 0 && (
              <fieldset>
                <legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('People for Our team ({count})', { count: result.people.length })}</legend>
                <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {result.people.map((p, i) => (
                    <li key={`${p.name}-${i}`}>
                      <label className={cn('flex cursor-pointer items-center gap-3 rounded-xl border p-2.5', people.has(i) ? 'border-primary/50 bg-primary/5' : 'border-border')}>
                        <input type="checkbox" className="size-4 accent-primary" checked={people.has(i)} onChange={(e) => setPeople((c) => toggle(c, i, e.target.checked))} />
                        <span className="inline-flex size-8 items-center justify-center rounded-full bg-sky-500/15 text-sky-700 dark:text-sky-300">
                          <UserRound className="size-4" aria-hidden />
                        </span>
                        <span className="min-w-0 text-sm">
                          <span className="block truncate font-medium">{p.name}</span>
                          {p.title && <span className="block truncate text-xs text-muted-foreground">{p.title}</span>}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
                <p className="mt-1 text-xs text-muted-foreground">{t('Their emails and phones stay hidden from clients until you tick them on the card.')}</p>
              </fieldset>
            )}
            {(result.suggestions.length > 0 || result.people.length > 0 || result.logo) && (
              <div className="flex flex-wrap items-center gap-2">
                <Button onClick={() => void keep()} disabled={!count || saving}>
                  {saving ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />} {t('Add {count} to my organization', { count })}
                </Button>
                <Button variant="ghost" onClick={() => setResult(null)}>
                  {t('Cancel')}
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
