'use client';

import {
  ORG_ITEM_CLIENT_ACCESS,
  ORG_SHOWCASE_IMAGE_MAX_BYTES,
  ORG_WEBSITE_CATEGORIES,
  ORG_WEBSITE_CATEGORY_LABELS,
  ORG_WEBSITE_LAYOUTS,
  ORG_WEBSITE_MAX,
  ORG_WEBSITE_SOCIALS,
  type OrgAccess,
  type OrgItemClientAccess,
  type OrgPresentationSettings,
  type OrgWebsite,
  type OrgWebsiteCategory,
  type OrgWebsiteInput,
  type OrgWebsiteLayout,
  type OrgWebsiteSocial,
  normalizeSocialLink,
  SOCIAL_PLATFORM_LABELS,
} from '@dealflow/types';
import { Button, cn, Dialog, DialogContent, DialogDescription, DialogTitle, Field, Input } from '@dealflow/ui';
import { ArrowDown, ArrowUp, Camera, Eye, EyeOff, Globe2, Loader2, Pencil, Plus, Settings2, Trash2, X, type LucideIcon } from 'lucide-react';
import * as React from 'react';
import { SocialMark } from '@/components/client-workspace/brand-icon';
import { Select, Textarea } from '@/components/crm/select';
import { MultiCombobox } from '@/components/forms/combobox';
import { useCountryOptions } from '@/components/forms/place-pickers';
import { ConfirmDeletionDialog } from '@/components/security/confirm-deletion-dialog';
import { ApiError } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { useLibraryMutations, useOrgPresentation, useOrgWebsites, useWebsiteMutations } from '@/lib/my-organization';
import { ClientAccessPicker } from './client-access';
import { AccessChip } from './showcase';
import { EmptyState } from './parts';
import { TagInput } from './profile-form';
import { WebsiteCard, WebsiteRow } from './website-card';

/** Websites & digital presence: every website or brand the organisation runs, as showcase cards. */
export function WebsitesPanel({ access }: { access: OrgAccess }) {
  const t = useT();
  const sites = useOrgWebsites();
  const settings = useOrgPresentation();
  const m = useWebsiteMutations();
  const [editing, setEditing] = React.useState<OrgWebsite | 'new' | null>(null);
  const [deleting, setDeleting] = React.useState<OrgWebsite | null>(null);
  const [setup, setSetup] = React.useState(false);
  const [show, setShow] = React.useState<'all' | 'ACTIVE' | 'INACTIVE'>('all');
  const [notice, setNotice] = React.useState<string | null>(null);
  if (sites.isPending) return <p className="text-sm text-muted-foreground">{t('Loading…')}</p>;
  if (sites.isError) return <p className="rounded-xl border border-critical/40 bg-critical/5 p-4 text-sm">{t('Could not load. Refresh to try again.')}</p>;
  const all = sites.data;
  const list = all.filter((s) => show === 'all' || s.status === show);
  const layout: OrgWebsiteLayout = settings.data?.websitesLayout ?? 'cards';
  const move = (site: OrgWebsite, by: -1 | 1) => {
    const ids = all.map((s) => s.id);
    const i = ids.indexOf(site.id);
    const j = i + by;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j]!, ids[i]!];
    m.reorder.mutate(ids);
  };
  const actions = (site: OrgWebsite) =>
    access.canEdit ? (
      <div className="flex flex-wrap items-center gap-1 border-t border-border pt-2">
        <Small label={t('Move {name} up', { name: site.name })} icon={ArrowUp} disabled={all[0]?.id === site.id || m.reorder.isPending} onClick={() => move(site, -1)} />
        <Small label={t('Move {name} down', { name: site.name })} icon={ArrowDown} disabled={all.at(-1)?.id === site.id || m.reorder.isPending} onClick={() => move(site, 1)} />
        <span className="flex-1" />
        <Small label={t('Edit {title}', { title: site.name })} icon={Pencil} onClick={() => setEditing(site)} />
        <Small
          label={site.status === 'ACTIVE' ? t('Hide {title}', { title: site.name }) : t('Show {title}', { title: site.name })}
          icon={site.status === 'ACTIVE' ? EyeOff : Eye}
          onClick={() => m.update.mutate({ id: site.id, input: { status: site.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE' } })}
        />
        {access.canDelete && <Small label={t('Delete {title}', { title: site.name })} icon={Trash2} onClick={() => setDeleting(site)} danger />}
      </div>
    ) : null;
  const badge = (site: OrgWebsite) => (
    <>
      {site.status === 'INACTIVE' && <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">{t('Hidden')}</span>}
      <AccessChip access={site.clientAccess} count={site.clientIds.length} />
    </>
  );
  return (
    <div className="space-y-5">
      <section className="relative overflow-hidden rounded-3xl border border-border bg-surface p-5 shadow-sm">
        <div aria-hidden className="absolute -end-20 -top-20 size-56 rounded-full bg-gradient-to-br from-sky-400/30 to-violet-500/30 blur-2xl" />
        <div className="relative flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <span className="inline-flex size-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-sky-500 to-violet-600 text-white shadow-lg">
              <Globe2 className="size-6" aria-hidden />
            </span>
            <div>
              <h2 className="text-xl font-bold tracking-tight">{settings.data?.websitesTitle ?? t('Websites & digital presence')}</h2>
              <p className="max-w-2xl text-sm text-muted-foreground">{settings.data?.websitesIntro ?? t('Every website and brand you run, with what each one offers, where it works and its social channels. Clients see the ones you share.')}</p>
            </div>
          </div>
          {access.canEdit && (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => setSetup(true)}>
                <Settings2 className="size-4" aria-hidden /> {t('Section settings')}
              </Button>
              <Button size="sm" onClick={() => setEditing('new')} disabled={all.length >= ORG_WEBSITE_MAX}>
                <Plus className="size-4" aria-hidden /> {t('Add new website')}
              </Button>
            </div>
          )}
        </div>
        {all.length > 0 && (
          <div role="group" aria-label={t('Show')} className="relative mt-4 flex flex-wrap gap-1.5">
            {(
              [
                ['all', t('All ({count})', { count: all.length })],
                ['ACTIVE', t('Active ({count})', { count: all.filter((s) => s.status === 'ACTIVE').length })],
                ['INACTIVE', t('Hidden ({count})', { count: all.filter((s) => s.status === 'INACTIVE').length })],
              ] as const
            ).map(([k, label]) => (
              <button key={k} type="button" aria-pressed={show === k} onClick={() => setShow(k)} className={cn('rounded-full border px-3 py-1 text-xs font-medium transition', show === k ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background hover:border-primary/40')}>
                {label}
              </button>
            ))}
          </div>
        )}
      </section>
      {notice && (
        <p role="status" className="rounded-xl border border-border bg-muted/50 p-3 text-sm">
          {notice}
        </p>
      )}
      {all.length === 0 ? (
        <EmptyState
          icon={Globe2}
          title={t('No websites yet')}
          text={t('Add each website or brand once: its logo, tagline, features, countries and social links. It shows as a card here and, if you share it, in the Client Workspace.')}
          action={
            access.canEdit && (
              <Button onClick={() => setEditing('new')}>
                <Plus className="size-4" aria-hidden /> {t('Add new website')}
              </Button>
            )
          }
        />
      ) : list.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">{t('Nothing here yet.')}</p>
      ) : layout === 'list' ? (
        <ul className="space-y-3">
          {list.map((s) => (
            <WebsiteRow key={s.id} site={s} badge={badge(s)} actions={actions(s)} />
          ))}
        </ul>
      ) : (
        <div className="grid gap-5 md:grid-cols-2 2xl:grid-cols-3">
          {list.map((s, i) => (
            <WebsiteCard key={s.id} site={s} index={i} badge={badge(s)} actions={actions(s)} />
          ))}
        </div>
      )}
      {editing && <WebsiteDialog site={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={(name) => setNotice(t('{name} saved.', { name }))} />}
      {setup && settings.data && <PresentationDialog settings={settings.data} onClose={() => setSetup(false)} />}
      <ConfirmDeletionDialog
        open={!!deleting}
        title={t('Delete {title}?', { title: deleting?.name ?? '' })}
        description={t('The website profile, its logo and social links are deleted for every workspace and disappear from the Client Workspace. To keep it for later, hide it instead.')}
        onCancel={() => setDeleting(null)}
        onConfirmed={async (pass) => {
          const s = deleting!;
          setDeleting(null);
          try {
            await m.remove.mutateAsync({ id: s.id, pass });
            setNotice(t('{name} deleted.', { name: s.name }));
          } catch (e) {
            setNotice((e as Error).message);
          }
        }}
      />
    </div>
  );
}

function Small({ label, icon: Icon, onClick, disabled, danger }: { label: string; icon: LucideIcon; onClick: () => void; disabled?: boolean; danger?: boolean }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} disabled={disabled} className={cn('inline-flex size-9 items-center justify-center rounded-lg text-muted-foreground transition hover:bg-muted hover:text-foreground disabled:opacity-40', danger && 'hover:bg-critical/10 hover:text-critical')}>
      <Icon className="size-4" aria-hidden />
    </button>
  );
}

type SocialDraft = { key: number; platform: OrgWebsiteSocial; label: string; url: string };
type FactDraft = { key: number; label: string; value: string };
type Form = {
  name: string;
  url: string;
  tagline: string;
  shortDescription: string;
  description: string;
  category: OrgWebsiteCategory;
  features: string[];
  usps: string[];
  targetAudience: string;
  countries: string[];
  worldwide: boolean;
  facts: FactDraft[];
  socials: SocialDraft[];
  active: boolean;
  brandColor: string;
  clientAccess: OrgItemClientAccess;
  clientIds: string[];
};
let seq = 0;
const formOf = (s: OrgWebsite | null): Form => ({
  name: s?.name ?? '',
  url: s?.url ?? '',
  tagline: s?.tagline ?? '',
  shortDescription: s?.shortDescription ?? '',
  description: s?.description ?? '',
  category: s?.category ?? 'corporate',
  features: s?.features ?? [],
  usps: s?.usps ?? [],
  targetAudience: s?.targetAudience ?? '',
  countries: s?.countries ?? [],
  worldwide: s?.worldwide ?? false,
  facts: (s?.facts ?? []).map((f) => ({ key: ++seq, ...f })),
  socials: (s?.socials ?? []).map((x) => ({ key: ++seq, platform: x.platform, label: x.label ?? '', url: x.url })),
  active: (s?.status ?? 'ACTIVE') === 'ACTIVE',
  brandColor: s?.brandColor ?? '',
  clientAccess: s?.clientAccess ?? 'INTERNAL',
  clientIds: s?.clientIds ?? [],
});

const socialName = (p: OrgWebsiteSocial) => (p === 'custom' ? 'Other platform' : SOCIAL_PLATFORM_LABELS[p]);

/** Add or edit one website: the basics, what it offers, where, facts, social links, logo and client access. */
function WebsiteDialog({ site, onClose, onSaved }: { site: OrgWebsite | null; onClose: () => void; onSaved: (name: string) => void }) {
  const t = useT();
  const m = useWebsiteMutations();
  const countryOptions = useCountryOptions(false);
  const [f, setF] = React.useState<Form>(() => formOf(site));
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [logo, setLogo] = React.useState<File | null>(null);
  const [logoGone, setLogoGone] = React.useState(false);
  const logoInput = React.useRef<HTMLInputElement>(null);
  const preview = React.useMemo(() => (logo ? URL.createObjectURL(logo) : null), [logo]);
  React.useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  const busy = m.create.isPending || m.update.isPending || m.setLogo.isPending || m.removeLogo.isPending;
  const n = (v: string) => v.trim() || null;
  const setSocial = (key: number, patch: Partial<SocialDraft>) => set('socials', f.socials.map((s) => (s.key === key ? { ...s, ...patch } : s)));
  const setFact = (key: number, patch: Partial<FactDraft>) => set('facts', f.facts.map((s) => (s.key === key ? { ...s, ...patch } : s)));
  const used = new Set(f.socials.map((s) => s.platform));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const local: Record<string, string> = {};
    if (!f.name.trim()) local.name = t('Enter the website or brand name');
    if (!f.url.trim()) local.url = t('Enter the website address');
    f.socials.forEach((s, i) => {
      if (!s.url.trim()) return;
      const r = normalizeSocialLink(s.platform, s.url);
      if ('error' in r) local[`socials.${i}.url`] = t.maybe(r.error);
      if (s.platform === 'custom' && !s.label.trim()) local[`socials.${i}.label`] = t('Name the platform');
    });
    if (f.brandColor.trim() && !/^#[0-9a-f]{6}$/i.test(f.brandColor.trim())) local.brandColor = t('Use a colour like #1F6FEB');
    if (Object.keys(local).length) return setErrors(local);
    const input: OrgWebsiteInput = {
      name: f.name.trim(),
      url: f.url.trim(),
      tagline: n(f.tagline),
      shortDescription: n(f.shortDescription),
      description: n(f.description),
      category: f.category,
      features: f.features,
      usps: f.usps,
      targetAudience: n(f.targetAudience),
      countries: f.countries,
      worldwide: f.worldwide,
      facts: f.facts.filter((x) => x.label.trim() || x.value.trim()).map(({ label, value }) => ({ label: label.trim(), value: value.trim() })),
      socials: f.socials.filter((x) => x.url.trim()).map(({ platform, label, url }) => ({ platform, label: platform === 'custom' ? label.trim() : null, url: url.trim() })),
      status: f.active ? 'ACTIVE' : 'INACTIVE',
      brandColor: f.brandColor.trim() || null,
      clientAccess: f.clientAccess,
      clientIds: f.clientAccess === 'SELECTED' ? f.clientIds : [],
    };
    try {
      const row = site ? await m.update.mutateAsync({ id: site.id, input }) : await m.create.mutateAsync(input);
      if (logo) await m.setLogo.mutateAsync({ id: row.id, file: logo });
      else if (logoGone && site?.logoUrl) await m.removeLogo.mutateAsync(row.id);
      onSaved(row.name);
      onClose();
    } catch (err) {
      const out: Record<string, string> = {};
      if (err instanceof ApiError) for (const d of err.details ?? []) out[d.path] ??= d.message;
      setErrors(Object.keys(out).length ? out : { form: (err as Error).message });
    }
  };

  const shownLogo = preview ?? (logoGone ? null : site?.logoUrl);
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="top-[3%] max-h-[94vh] max-w-3xl overflow-y-auto p-6">
        <DialogTitle className="text-lg font-semibold">{site ? t('Edit {title}', { title: site.name }) : t('Add new website')}</DialogTitle>
        <DialogDescription className="mb-4 text-sm text-muted-foreground">{t('Only the name and address are needed. Everything else makes the card richer.')}</DialogDescription>
        <form onSubmit={submit} noValidate className="space-y-6">
          <Group title={t('Basics')}>
            <div className="flex items-center gap-3 rounded-xl border border-border bg-background/60 p-3 sm:col-span-2">
              {shownLogo ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={shownLogo} alt={t('Logo')} className="size-14 rounded-xl border border-border bg-white object-contain p-1" />
              ) : (
                <span className="inline-flex size-14 items-center justify-center rounded-xl border border-dashed border-border text-muted-foreground">
                  <Globe2 className="size-6" aria-hidden />
                </span>
              )}
              <div className="flex-1 text-sm">
                <p className="font-medium">{t('Logo')}</p>
                <p className="text-xs text-muted-foreground">{t('PNG, JPEG, WebP, GIF or SVG, up to 2 MB.')}</p>
                {errors.logo && (
                  <p role="alert" className="text-xs text-critical">
                    {errors.logo}
                  </p>
                )}
              </div>
              <input
                ref={logoInput}
                type="file"
                accept="image/*"
                className="sr-only"
                aria-label={t('Choose a logo')}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  if (file.size > ORG_SHOWCASE_IMAGE_MAX_BYTES) return setErrors((x) => ({ ...x, logo: t('Pictures can be up to 2 MB.') }));
                  setErrors(({ logo: _, ...x }) => x);
                  setLogo(file);
                  setLogoGone(false);
                }}
              />
              <Button type="button" size="sm" variant="outline" onClick={() => logoInput.current?.click()}>
                <Camera className="size-4" aria-hidden /> {shownLogo ? t('Change') : t('Upload')}
              </Button>
              {shownLogo && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setLogo(null);
                    setLogoGone(true);
                  }}
                >
                  {t('Remove')}
                </Button>
              )}
            </div>
            <Field id="ws-name" label={t('Website or brand name *')} error={errors.name}>
              <Input value={f.name} onChange={(e) => set('name', e.target.value)} maxLength={120} autoFocus />
            </Field>
            <Field id="ws-url" label={t('Website address *')} error={errors.url}>
              <Input type="url" placeholder="https://" value={f.url} onChange={(e) => set('url', e.target.value)} maxLength={500} />
            </Field>
            <Field id="ws-category" label={t('Category')}>
              <Select value={f.category} onChange={(e) => set('category', e.target.value as OrgWebsiteCategory)}>
                {ORG_WEBSITE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {t.maybe(ORG_WEBSITE_CATEGORY_LABELS[c])}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="flex items-start gap-2">
              <input type="color" aria-label={t('Pick a colour')} value={/^#[0-9a-f]{6}$/i.test(f.brandColor) ? f.brandColor : '#6366f1'} onChange={(e) => set('brandColor', e.target.value)} className="mt-7 h-10 w-12 shrink-0 cursor-pointer rounded-lg border border-border bg-background p-1" />
              <div className="min-w-0 flex-1">
                <Field id="ws-color" label={t('Brand colour')} hint={t('Used for the card. Leave empty for the app colour.')} error={errors.brandColor}>
                  <Input value={f.brandColor} onChange={(e) => set('brandColor', e.target.value)} placeholder="#1F6FEB" maxLength={7} />
                </Field>
              </div>
            </div>
            <div className="sm:col-span-2">
            <Field id="ws-tagline" label={t('Tagline')} error={errors.tagline}>
              <Input value={f.tagline} onChange={(e) => set('tagline', e.target.value)} maxLength={160} />
            </Field>
            </div>
            <div className="sm:col-span-2">
            <Field id="ws-short" label={t('Short description')} hint={t('One or two lines, shown on the card.')} error={errors.shortDescription}>
              <Textarea rows={2} value={f.shortDescription} onChange={(e) => set('shortDescription', e.target.value)} maxLength={400} />
            </Field>
            </div>
            <div className="sm:col-span-2">
            <Field id="ws-description" label={t('Detailed description')} hint={t('Shown under More details.')} error={errors.description}>
              <Textarea rows={4} value={f.description} onChange={(e) => set('description', e.target.value)} maxLength={10000} />
            </Field>
            </div>
          </Group>

          <Group title={t('What it offers')}>
            <TagInput id="ws-features" label={t('Key features')} values={f.features} onChange={(v) => set('features', v)} />
            <TagInput id="ws-usps" label={t('Why choose it (USPs)')} values={f.usps} onChange={(v) => set('usps', v)} />
            <div className="sm:col-span-2">
            <Field id="ws-audience" label={t('Target audience')} error={errors.targetAudience}>
              <Textarea rows={2} value={f.targetAudience} onChange={(e) => set('targetAudience', e.target.value)} maxLength={500} />
            </Field>
            </div>
          </Group>

          <Group title={t('Where it works')}>
            <label className="flex cursor-pointer items-center gap-2 text-sm sm:col-span-2">
              <input type="checkbox" className="size-4 accent-[hsl(var(--primary))]" checked={f.worldwide} onChange={(e) => set('worldwide', e.target.checked)} />
              {t('Serves every country (worldwide)')}
            </label>
            <div className="sm:col-span-2">
            <Field id="ws-countries" label={f.worldwide ? t('Key markets') : t('Countries served')} error={errors.countries}>
              <MultiCombobox id="ws-countries" options={countryOptions} value={f.countries} onChange={(v) => set('countries', v)} placeholder={t('Search countries')} itemLabel="country" max={300} />
            </Field>
            </div>
          </Group>

          <Group title={t('Business information')} hint={t('Facts such as Founded, Panel size or Head office. Shown under More details.')}>
            <ul className="space-y-2 sm:col-span-2">
              {f.facts.map((x, i) => (
                <li key={x.key} className="flex flex-wrap items-start gap-2">
                  <Input aria-label={t('Fact {n} name', { n: i + 1 })} placeholder={t('For example, Panel size')} value={x.label} onChange={(e) => setFact(x.key, { label: e.target.value })} maxLength={60} className="w-full sm:w-48" />
                  <Input aria-label={t('Fact {n} value', { n: i + 1 })} placeholder={t('For example, 2 million members')} value={x.value} onChange={(e) => setFact(x.key, { value: e.target.value })} maxLength={200} className="min-w-0 flex-1" />
                  <Small label={t('Remove fact {n}', { n: i + 1 })} icon={X} onClick={() => set('facts', f.facts.filter((y) => y.key !== x.key))} />
                  {(errors[`facts.${i}.label`] || errors[`facts.${i}.value`]) && <p className="w-full text-xs text-critical">{errors[`facts.${i}.label`] ?? errors[`facts.${i}.value`]}</p>}
                </li>
              ))}
            </ul>
            <div className="sm:col-span-2">
              <Button type="button" size="sm" variant="outline" disabled={f.facts.length >= 20} onClick={() => set('facts', [...f.facts, { key: ++seq, label: '', value: '' }])}>
                <Plus className="size-4" aria-hidden /> {t('Add a fact')}
              </Button>
            </div>
          </Group>

          <Group title={t('Social media')} hint={t('Paste the address or type a handle such as @brand. WhatsApp also takes a phone number.')}>
            <ul className="space-y-3 sm:col-span-2">
              {f.socials.map((s, i) => {
                const check = s.url.trim() ? normalizeSocialLink(s.platform, s.url) : null;
                const err = errors[`socials.${i}.url`] ?? (check && 'error' in check ? t.maybe(check.error) : undefined);
                return (
                  <li key={s.key} className="rounded-xl border border-border bg-background/60 p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <SocialMark platform={s.platform === 'custom' ? 'other' : s.platform} size="sm" />
                      <Select aria-label={t('Platform {n}', { n: i + 1 })} value={s.platform} onChange={(e) => setSocial(s.key, { platform: e.target.value as OrgWebsiteSocial })} className="w-auto">
                        {ORG_WEBSITE_SOCIALS.map((p) => (
                          <option key={p} value={p}>
                            {t.maybe(socialName(p))}
                          </option>
                        ))}
                      </Select>
                      {s.platform === 'custom' && <Input aria-label={t('Platform {n} name', { n: i + 1 })} placeholder={t('Platform name')} value={s.label} onChange={(e) => setSocial(s.key, { label: e.target.value })} maxLength={60} className="w-40" />}
                      <Input
                        aria-label={t('Platform {n} address or handle', { n: i + 1 })}
                        aria-invalid={!!err || undefined}
                        placeholder={s.platform === 'whatsapp' ? t('Phone number or wa.me link') : t('Address or @handle')}
                        value={s.url}
                        onChange={(e) => setSocial(s.key, { url: e.target.value })}
                        maxLength={500}
                        className="min-w-0 flex-1"
                      />
                      <Small label={t('Remove platform {n}', { n: i + 1 })} icon={X} onClick={() => set('socials', f.socials.filter((y) => y.key !== s.key))} />
                    </div>
                    {err ? (
                      <p className="mt-1 text-xs text-critical">{err}</p>
                    ) : errors[`socials.${i}.label`] ? (
                      <p className="mt-1 text-xs text-critical">{errors[`socials.${i}.label`]}</p>
                    ) : check && 'url' in check && check.url !== s.url.trim() ? (
                      <p className="mt-1 truncate text-xs text-muted-foreground">{t('Saved as {url}', { url: check.url })}</p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
            <div className="sm:col-span-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={f.socials.length >= 30}
                onClick={() => set('socials', [...f.socials, { key: ++seq, platform: ORG_WEBSITE_SOCIALS.find((p) => !used.has(p)) ?? 'custom', label: '', url: '' }])}
              >
                <Plus className="size-4" aria-hidden /> {t('Add a social link')}
              </Button>
            </div>
          </Group>

          <Group title={t('Who sees it')}>
            <div className="sm:col-span-2">
              <ClientAccessPicker idPrefix="ws" access={f.clientAccess} clientIds={f.clientIds} levels={ORG_ITEM_CLIENT_ACCESS} onChange={(a, ids) => setF((x) => ({ ...x, clientAccess: a as OrgItemClientAccess, clientIds: ids }))} />
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-sm sm:col-span-2">
              <input type="checkbox" className="size-4 accent-[hsl(var(--primary))]" checked={f.active} onChange={(e) => set('active', e.target.checked)} />
              {t('Active (untick to hide it everywhere and keep it for later)')}
            </label>
          </Group>

          {errors.form && (
            <p role="alert" className="text-sm text-critical">
              {errors.form}
            </p>
          )}
          <div className="sticky bottom-0 -mx-6 -mb-6 flex justify-end gap-2 border-t border-border bg-surface/95 px-6 py-3 backdrop-blur">
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              {t('Cancel')}
            </Button>
            <Button type="submit" disabled={busy}>
              {busy && <Loader2 className="size-4 animate-spin" aria-hidden />} {t('Save')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Group({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <fieldset className="space-y-3">
      <legend className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">{title}</legend>
      {hint && <p className="-mt-1 text-xs text-muted-foreground">{hint}</p>}
      <div className="grid gap-4 sm:grid-cols-2">{children}</div>
    </fieldset>
  );
}

/** How the websites and the document library are named and shown, here and in the Client Workspace. */
export function PresentationDialog({ settings, onClose }: { settings: OrgPresentationSettings; onClose: () => void }) {
  const t = useT();
  const m = useLibraryMutations();
  const [s, setS] = React.useState(settings);
  const set = <K extends keyof OrgPresentationSettings>(k: K, v: OrgPresentationSettings[K]) => setS((x) => ({ ...x, [k]: v }));
  const n = (v: string | null) => v?.trim() || null;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await m.saveSettings.mutateAsync({
        websitesTitle: n(s.websitesTitle),
        websitesIntro: n(s.websitesIntro),
        websitesLayout: s.websitesLayout,
        websitesForClients: s.websitesForClients,
        libraryTitle: n(s.libraryTitle),
        libraryIntro: n(s.libraryIntro),
        libraryForClients: s.libraryForClients,
      });
      onClose();
    } catch {
      /* shown below */
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && !m.saveSettings.isPending && onClose()}>
      <DialogContent className="top-[4%] max-h-[92vh] max-w-xl overflow-y-auto p-6">
        <DialogTitle className="text-lg font-semibold">{t('Section settings')}</DialogTitle>
        <DialogDescription className="mb-4 text-sm text-muted-foreground">{t('Names, introductions and layout for Websites and the document library, here and in the Client Workspace.')}</DialogDescription>
        <form onSubmit={submit} className="space-y-6">
          <Group title={t('Websites & digital presence')}>
            <div className="sm:col-span-2">
            <Field id="ps-wt" label={t('Section name')} hint={t('Leave empty for “Websites & digital presence”.')}>
              <Input value={s.websitesTitle ?? ''} onChange={(e) => set('websitesTitle', e.target.value)} maxLength={80} />
            </Field>
            </div>
            <div className="sm:col-span-2">
            <Field id="ps-wi" label={t('Introduction')}>
              <Textarea rows={2} value={s.websitesIntro ?? ''} onChange={(e) => set('websitesIntro', e.target.value)} maxLength={500} />
            </Field>
            </div>
            <Field id="ps-wl" label={t('Layout')}>
              <Select value={s.websitesLayout} onChange={(e) => set('websitesLayout', e.target.value as OrgWebsiteLayout)}>
                {ORG_WEBSITE_LAYOUTS.map((l) => (
                  <option key={l} value={l}>
                    {l === 'cards' ? t('Showcase cards') : t('Compact list')}
                  </option>
                ))}
              </Select>
            </Field>
            <label className="flex cursor-pointer items-center gap-2 self-end pb-2 text-sm">
              <input type="checkbox" className="size-4 accent-[hsl(var(--primary))]" checked={s.websitesForClients} onChange={(e) => set('websitesForClients', e.target.checked)} />
              {t('Show this section in the Client Workspace')}
            </label>
          </Group>
          <Group title={t('Document library')}>
            <div className="sm:col-span-2">
            <Field id="ps-lt" label={t('Section name')} hint={t('Leave empty for “Document library”.')}>
              <Input value={s.libraryTitle ?? ''} onChange={(e) => set('libraryTitle', e.target.value)} maxLength={80} />
            </Field>
            </div>
            <div className="sm:col-span-2">
            <Field id="ps-li" label={t('Introduction')}>
              <Textarea rows={2} value={s.libraryIntro ?? ''} onChange={(e) => set('libraryIntro', e.target.value)} maxLength={500} />
            </Field>
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-sm sm:col-span-2">
              <input type="checkbox" className="size-4 accent-[hsl(var(--primary))]" checked={s.libraryForClients} onChange={(e) => set('libraryForClients', e.target.checked)} />
              {t('Show the folders you created in the Client Workspace')}
            </label>
          </Group>
          {m.saveSettings.error && (
            <p role="alert" className="text-sm text-critical">
              {m.saveSettings.error.message}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={m.saveSettings.isPending}>
              {t('Cancel')}
            </Button>
            <Button type="submit" disabled={m.saveSettings.isPending}>
              {m.saveSettings.isPending && <Loader2 className="size-4 animate-spin" aria-hidden />} {t('Save')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
