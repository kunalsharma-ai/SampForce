'use client';

import {
  FREQUENT_RESEARCH_PLATFORMS,
  ORG_ITEM_CLIENT_ACCESS,
  ORG_MEDIA_TYPE_LABELS,
  ORG_MEDIA_TYPES,
  ORG_SHOWCASE_IMAGE_MAX_BYTES,
  ORG_SHOWCASE_ITEM_LABELS,
  ORG_SHOWCASE_KIND_LABELS,
  ORG_SOCIAL_PLATFORMS,
  type OrgAccess,
  type OrgClientAccess,
  type OrgItemClientAccess,
  type OrgMediaType,
  type OrgShowcaseDetails,
  type OrgShowcaseInput,
  type OrgShowcaseItem,
  type OrgShowcaseKind,
  type OrgSocialPlatform,
  parseVideoUrl,
  SOCIAL_PLATFORM_LABELS,
} from '@dealflow/types';
import { Button, cn, Dialog, DialogContent, DialogDescription, DialogTitle, Field, Input } from '@dealflow/ui';
import {
  ArrowDown,
  ArrowUp,
  Briefcase,
  Building2,
  Camera,
  Clapperboard,
  EyeOff,
  Globe2,
  Layers,
  Loader2,
  Lock,
  Pencil,
  Plus,
  Share2,
  Sparkles,
  Trash2,
  Trophy,
  UserPlus,
  Users,
  type LucideIcon,
} from 'lucide-react';
import * as React from 'react';
import { SocialMark } from '@/components/client-workspace/brand-icon';
import { Select, Textarea } from '@/components/crm/select';
import { ConfirmDeletionDialog } from '@/components/security/confirm-deletion-dialog';
import { ApiError } from '@/lib/api';
import { useRecordList } from '@/lib/crm';
import { type MessageKey, useT } from '@/lib/i18n';
import { useOrgShowcase, useShowcaseMutations } from '@/lib/my-organization';
import { ClientAccessPicker } from './client-access';
import { EmptyState, HubCard, type Tone } from './parts';
import { TagInput } from './profile-form';

const SECTIONS: { kind: OrgShowcaseKind; icon: LucideIcon; tone: Tone; intro: MessageKey }[] = [
  { kind: 'service', icon: Briefcase, tone: 'primary', intro: 'What you offer. Clients open each service with its description, case studies and documents.' },
  { kind: 'case_study', icon: Trophy, tone: 'amber', intro: 'Projects you are proud of: the challenge, your approach and the results.' },
  { kind: 'platform', icon: Layers, tone: 'violet', intro: 'Your own websites, panels and apps. A platform can list its product families.' },
  { kind: 'team', icon: Users, tone: 'emerald', intro: 'The people clients deal with. Email and phone are only shown to clients when you tick them.' },
  { kind: 'media', icon: Clapperboard, tone: 'rose', intro: 'Introduction and corporate videos (YouTube, Vimeo or any link), presentations and photos.' },
  { kind: 'social', icon: Share2, tone: 'sky', intro: 'Your social channels, shown as icons that open in a new tab.' },
  { kind: 'custom', icon: Sparkles, tone: 'teal', intro: 'Any other section you want clients to see, with your own title.' },
];

const SOCIAL_LABEL = (p: OrgSocialPlatform): string => (p === 'website' ? 'Website' : p === 'email' ? 'Email' : p === 'other' ? 'Other' : SOCIAL_PLATFORM_LABELS[p]);

/**
 * My Organization showcase (ADR 0134): services, case studies, platforms with product families, the team, media,
 * social channels and custom sections. Each card can be hidden, reordered and limited to some clients.
 */
export function ShowcasePanel({ access, brandName }: { access: OrgAccess; brandName: string }) {
  const t = useT();
  const items = useOrgShowcase();
  const [editing, setEditing] = React.useState<{ kind: OrgShowcaseKind; item: OrgShowcaseItem | null; parentId?: string | null } | null>(null);
  const [importing, setImporting] = React.useState(false);
  if (items.isPending) return <p className="text-sm text-muted-foreground">{t('Loading…')}</p>;
  if (items.isError) return <p className="rounded-xl border border-critical/40 bg-critical/5 p-4 text-sm">{t('Could not load. Refresh to try again.')}</p>;
  const all = items.data;
  const of = (kind: OrgShowcaseKind, parentId: string | null = null) => all.filter((i) => i.kind === kind && (kind !== 'product_family' || i.parentId === parentId)).sort((a, b) => a.sortOrder - b.sortOrder);
  return (
    <div className="space-y-5">
      <nav aria-label={t('Showcase sections')} className="flex flex-wrap gap-1.5">
        {SECTIONS.map((s) => (
          <a key={s.kind} href={`#showcase-${s.kind}`} className="rounded-full border border-border bg-surface px-3 py-1 text-xs font-medium hover:border-primary/40">
            {t.maybe(ORG_SHOWCASE_KIND_LABELS[s.kind])} <span className="tabular-nums text-muted-foreground">{of(s.kind).length}</span>
          </a>
        ))}
      </nav>
      {SECTIONS.map((s) => (
        <HubCard
          key={s.kind}
          id={`showcase-${s.kind}`}
          title={t.maybe(ORG_SHOWCASE_KIND_LABELS[s.kind])}
          icon={s.icon}
          tone={s.tone}
          action={
            access.canEdit && (
              <div className="flex flex-wrap gap-2">
                {s.kind === 'team' && (
                  <Button size="sm" variant="outline" onClick={() => setImporting(true)}>
                    <UserPlus className="size-4" aria-hidden /> {t('Bring in from a company')}
                  </Button>
                )}
                <Button size="sm" onClick={() => setEditing({ kind: s.kind, item: null })}>
                  <Plus className="size-4" aria-hidden /> {t('Add {item}', { item: t.maybe(ORG_SHOWCASE_ITEM_LABELS[s.kind]).toLowerCase() })}
                </Button>
              </div>
            )
          }
        >
          <p className="-mt-2 mb-3 text-sm text-muted-foreground">{t(s.intro)}</p>
          {s.kind === 'platform' && access.canEdit && of('platform').length === 0 && /frequent\s*research/i.test(brandName) && <PlatformStarter />}
          <ItemList
            items={of(s.kind)}
            kind={s.kind}
            canEdit={access.canEdit}
            canDelete={access.canDelete}
            onEdit={(item) => setEditing({ kind: s.kind, item })}
            renderExtra={
              s.kind === 'platform'
                ? (p) => (
                    <div className="mt-3 rounded-xl border border-dashed border-border bg-background/50 p-3">
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t.maybe(ORG_SHOWCASE_KIND_LABELS.product_family)}</p>
                        {access.canEdit && <FamilyAdder parentId={p.id} onOne={() => setEditing({ kind: 'product_family', item: null, parentId: p.id })} />}
                      </div>
                      <ItemList items={of('product_family', p.id)} kind="product_family" parentId={p.id} canEdit={access.canEdit} canDelete={access.canDelete} onEdit={(item) => setEditing({ kind: 'product_family', item, parentId: p.id })} compact />
                    </div>
                  )
                : undefined
            }
          />
        </HubCard>
      ))}
      {editing && <ItemDialog kind={editing.kind} item={editing.item} parentId={editing.parentId ?? null} caseStudies={of('case_study')} onClose={() => setEditing(null)} />}
      {importing && <ImportCompanyDialog onClose={() => setImporting(false)} />}
    </div>
  );
}

function ItemList({
  items,
  kind,
  parentId = null,
  canEdit,
  canDelete,
  onEdit,
  renderExtra,
  compact = false,
}: {
  items: OrgShowcaseItem[];
  kind: OrgShowcaseKind;
  parentId?: string | null;
  canEdit: boolean;
  canDelete: boolean;
  onEdit: (item: OrgShowcaseItem) => void;
  renderExtra?: (item: OrgShowcaseItem) => React.ReactNode;
  compact?: boolean;
}) {
  const t = useT();
  const { reorder, update, remove } = useShowcaseMutations();
  const [deleting, setDeleting] = React.useState<OrgShowcaseItem | null>(null);
  if (!items.length) return compact ? <p className="text-xs text-muted-foreground">{t('None yet.')}</p> : <EmptyState icon={Sparkles} title={t('Nothing here yet')} text={canEdit ? t('Add the first one with the button above.') : undefined} />;
  const move = (i: number, by: -1 | 1) => {
    const ids = items.map((x) => x.id);
    const [moved] = ids.splice(i, 1);
    ids.splice(i + by, 0, moved!);
    reorder.mutate({ kind, parentId, ids });
  };
  return (
    <>
      <ul className={cn('grid gap-3', compact ? 'sm:grid-cols-2 lg:grid-cols-3' : kind === 'social' ? 'sm:grid-cols-2 lg:grid-cols-3' : 'lg:grid-cols-2')} data-showcase-kind={kind}>
        {items.map((item, i) => (
          <li key={item.id} className={cn('rounded-2xl border bg-background/60 p-3', item.active ? 'border-border' : 'border-dashed border-border opacity-70')}>
            <div className="flex items-start gap-3">
              <ItemThumb item={item} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold">{item.title}</p>
                {item.subtitle && <p className="truncate text-xs text-muted-foreground">{item.subtitle}</p>}
                {kind === 'social' && item.url && <p className="truncate text-xs text-muted-foreground">{item.url.replace(/^https?:\/\/(www\.)?/, '')}</p>}
                {!compact && item.summary && <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{item.summary}</p>}
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {!item.active && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                      <EyeOff className="size-3" aria-hidden /> {t('Hidden')}
                    </span>
                  )}
                  <AccessChip access={item.clientAccess} count={item.clientIds.length} />
                  {item.documents.length > 0 && <span className="rounded-full bg-sky-500/10 px-2 py-0.5 text-[11px] font-medium text-sky-800 dark:text-sky-300">{t('{count} documents', { count: item.documents.length })}</span>}
                </div>
              </div>
              {canEdit && (
                <div className="flex shrink-0 flex-col gap-1">
                  <div className="flex gap-1">
                    <SmallButton label={t('Move up')} icon={ArrowUp} disabled={i === 0 || reorder.isPending} onClick={() => move(i, -1)} />
                    <SmallButton label={t('Move down')} icon={ArrowDown} disabled={i === items.length - 1 || reorder.isPending} onClick={() => move(i, 1)} />
                  </div>
                  <div className="flex gap-1">
                    <SmallButton label={t('Edit {title}', { title: item.title })} icon={Pencil} onClick={() => onEdit(item)} />
                    <SmallButton label={item.active ? t('Hide {title}', { title: item.title }) : t('Show {title}', { title: item.title })} icon={EyeOff} onClick={() => update.mutate({ id: item.id, input: { active: !item.active } })} />
                  </div>
                  {canDelete && <SmallButton label={t('Delete {title}', { title: item.title })} icon={Trash2} onClick={() => setDeleting(item)} danger />}
                </div>
              )}
            </div>
            {renderExtra?.(item)}
          </li>
        ))}
      </ul>
      <ConfirmDeletionDialog
        open={!!deleting}
        title={t('Delete {title}?', { title: deleting?.title ?? '' })}
        description={kind === 'platform' ? t('The platform and its product families are deleted for every workspace and disappear from the Client Workspace.') : t('It is deleted for every workspace and disappears from the Client Workspace.')}
        onCancel={() => setDeleting(null)}
        onConfirmed={async (pass) => {
          const id = deleting!.id;
          setDeleting(null);
          await remove.mutateAsync({ id, pass }).catch(() => undefined);
        }}
      />
    </>
  );
}

function SmallButton({ label, icon: Icon, onClick, disabled, danger }: { label: string; icon: LucideIcon; onClick: () => void; disabled?: boolean; danger?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className={cn('inline-flex size-7 items-center justify-center rounded-lg border border-border bg-surface text-muted-foreground transition hover:text-foreground disabled:opacity-40', danger && 'hover:border-critical/50 hover:text-critical')}
    >
      <Icon className="size-3.5" aria-hidden />
    </button>
  );
}

export function AccessChip({ access, count }: { access: OrgClientAccess | OrgItemClientAccess; count: number }) {
  const t = useT();
  if (access === 'INTERNAL')
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-slate-500/10 px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:text-slate-300">
        <Lock className="size-3" aria-hidden /> {t('Internal only')}
      </span>
    );
  if (access === 'ALL')
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-800 dark:text-emerald-300">
        <Globe2 className="size-3" aria-hidden /> {t('All clients')}
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-violet-500/10 px-2 py-0.5 text-[11px] font-medium text-violet-800 dark:text-violet-300">
      <Users className="size-3" aria-hidden /> {access === 'RESTRICTED' ? t('Restricted: {count} granted', { count }) : t('{count} clients', { count })}
    </span>
  );
}

function ItemThumb({ item }: { item: OrgShowcaseItem }) {
  if (item.kind === 'social') return <SocialMark platform={item.details.platform ?? 'other'} />;
  const video = item.videoUrl ? parseVideoUrl(item.videoUrl) : null;
  const thumb = item.imageUrl ?? (video?.provider === 'YOUTUBE' && video.videoId ? `https://i.ytimg.com/vi/${video.videoId}/mqdefault.jpg` : null);
  if (thumb) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={thumb} alt="" className={cn('shrink-0 object-cover', item.kind === 'team' ? 'size-12 rounded-full' : 'h-12 w-16 rounded-lg')} />;
  }
  const initials = item.title
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
  return <span className={cn('inline-flex shrink-0 items-center justify-center bg-primary/10 text-sm font-bold text-primary', item.kind === 'team' ? 'size-12 rounded-full' : 'h-12 w-16 rounded-lg')}>{initials || '•'}</span>;
}

/** Frequent Research's own platforms, offered once as a starting point (only when the organisation is Frequent Research). */
function PlatformStarter() {
  const t = useT();
  const { bulk } = useShowcaseMutations();
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/30 bg-primary/5 p-3 text-sm">
      <span>{t('Start with your platforms: {names}', { names: FREQUENT_RESEARCH_PLATFORMS.join(', ') })}</span>
      <Button size="sm" onClick={() => bulk.mutate({ kind: 'platform', titles: [...FREQUENT_RESEARCH_PLATFORMS] })} disabled={bulk.isPending}>
        {bulk.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Plus className="size-4" aria-hidden />} {t('Add these platforms')}
      </Button>
    </div>
  );
}

/** Product families of a platform: one with full details, or several at once by name (one per line). */
function FamilyAdder({ parentId, onOne }: { parentId: string; onOne: () => void }) {
  const t = useT();
  const { bulk } = useShowcaseMutations();
  const [open, setOpen] = React.useState(false);
  const [names, setNames] = React.useState('');
  const titles = names
    .split(/\n|,/)
    .map((s) => s.trim())
    .filter(Boolean);
  return (
    <div className="flex flex-wrap gap-1.5">
      <Button size="sm" variant="outline" onClick={onOne}>
        <Plus className="size-3.5" aria-hidden /> {t('Add product family')}
      </Button>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
        {t('Add several')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md p-6">
          <DialogTitle className="text-lg font-semibold">{t('Add several product families')}</DialogTitle>
          <DialogDescription className="mb-3 text-sm text-muted-foreground">{t('One name per line. You can add descriptions and pictures afterwards.')}</DialogDescription>
          <Textarea rows={8} value={names} onChange={(e) => setNames(e.target.value)} aria-label={t('Product family names')} />
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>
              {t('Cancel')}
            </Button>
            <Button
              disabled={!titles.length || bulk.isPending}
              onClick={async () => {
                await bulk.mutateAsync({ kind: 'product_family', parentId, titles: titles.slice(0, 30) });
                setNames('');
                setOpen(false);
              }}
            >
              {t('Add {count}', { count: titles.length })}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ───────────── Add and edit one card ─────────────

interface ItemForm {
  title: string;
  subtitle: string;
  summary: string;
  body: string;
  url: string;
  videoUrl: string;
  active: boolean;
  clientAccess: OrgItemClientAccess;
  clientIds: string[];
  details: OrgShowcaseDetails;
}

const formOf = (item: OrgShowcaseItem | null, kind: OrgShowcaseKind): ItemForm => ({
  title: item?.title ?? '',
  subtitle: item?.subtitle ?? '',
  summary: item?.summary ?? '',
  body: item?.body ?? '',
  url: item?.url ?? '',
  videoUrl: item?.videoUrl ?? '',
  active: item?.active ?? true,
  clientAccess: item?.clientAccess ?? (kind === 'team' ? 'INTERNAL' : 'ALL'),
  clientIds: item?.clientIds ?? [],
  details: item?.details ?? (kind === 'social' ? { platform: 'linkedin' } : kind === 'media' ? { mediaType: 'introduction' } : {}),
});

function ItemDialog({ kind, item, parentId, caseStudies, onClose }: { kind: OrgShowcaseKind; item: OrgShowcaseItem | null; parentId: string | null; caseStudies: OrgShowcaseItem[]; onClose: () => void }) {
  const t = useT();
  const { create, update, setImage, removeImage } = useShowcaseMutations();
  const [f, setF] = React.useState<ItemForm>(() => formOf(item, kind));
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [saved, setSaved] = React.useState<OrgShowcaseItem | null>(item);
  const set = <K extends keyof ItemForm>(k: K, v: ItemForm[K]) => setF((x) => ({ ...x, [k]: v }));
  const setD = <K extends keyof OrgShowcaseDetails>(k: K, v: OrgShowcaseDetails[K]) => setF((x) => ({ ...x, details: { ...x.details, [k]: v } }));
  const busy = create.isPending || update.isPending;
  const n = (v: string) => v.trim() || null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!f.title.trim()) return setErrors({ title: t('Give it a name') });
    const input: OrgShowcaseInput = {
      kind,
      parentId: kind === 'product_family' ? parentId : null,
      title: f.title.trim(),
      subtitle: n(f.subtitle),
      summary: n(f.summary),
      body: n(f.body),
      url: n(f.url),
      videoUrl: n(f.videoUrl),
      active: f.active,
      clientAccess: f.clientAccess,
      clientIds: f.clientAccess === 'SELECTED' ? f.clientIds : [],
      details: f.details,
    };
    try {
      const row = saved ? await update.mutateAsync({ id: saved.id, input: { ...input, kind: undefined } as never }) : await create.mutateAsync(input);
      setSaved(row);
      onClose();
    } catch (err) {
      const out: Record<string, string> = {};
      if (err instanceof ApiError) for (const d of err.details ?? []) out[d.path.split('.').pop() ?? ''] ??= d.message;
      setErrors(Object.keys(out).length ? out : { form: (err as Error).message });
    }
  };

  const titleLabel: MessageKey = kind === 'team' ? 'Name *' : kind === 'social' ? 'Channel name *' : 'Title *';
  const subtitleLabel: MessageKey | null = kind === 'team' ? 'Designation' : kind === 'service' || kind === 'platform' ? 'Tagline' : kind === 'case_study' ? 'Short result line' : null;
  const summaryLabel: MessageKey = kind === 'team' ? 'Short introduction' : 'Short description';
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="top-[4%] max-h-[92vh] max-w-2xl overflow-y-auto p-6">
        <DialogTitle className="text-lg font-semibold">{item ? t('Edit {title}', { title: item.title }) : t('Add {item}', { item: t.maybe(ORG_SHOWCASE_ITEM_LABELS[kind]).toLowerCase() })}</DialogTitle>
        <DialogDescription className="mb-4 text-sm text-muted-foreground">{t.maybe(ORG_SHOWCASE_KIND_LABELS[kind])}</DialogDescription>
        <form onSubmit={submit} noValidate className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            {kind === 'social' && (
              <Field id="sc-platform" label={t('Platform')}>
                <Select
                  value={f.details.platform ?? 'linkedin'}
                  onChange={(e) => {
                    const p = e.target.value as OrgSocialPlatform;
                    setF((x) => ({ ...x, details: { ...x.details, platform: p }, title: x.title || SOCIAL_LABEL(p) }));
                  }}
                >
                  {ORG_SOCIAL_PLATFORMS.map((p) => (
                    <option key={p} value={p}>
                      {t.maybe(SOCIAL_LABEL(p))}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            <Field id="sc-title" label={t(titleLabel)} error={errors.title}>
              <Input value={f.title} onChange={(e) => set('title', e.target.value)} maxLength={200} autoFocus />
            </Field>
            {subtitleLabel && (
              <Field id="sc-subtitle" label={t(subtitleLabel)} error={errors.subtitle}>
                <Input value={f.subtitle} onChange={(e) => set('subtitle', e.target.value)} maxLength={200} />
              </Field>
            )}
            {kind === 'team' && (
              <>
                <Field id="sc-dept" label={t('Department')}>
                  <Input value={f.details.department ?? ''} onChange={(e) => setD('department', e.target.value)} maxLength={120} />
                </Field>
                <Field id="sc-email" label={t('Email')} error={errors.email}>
                  <Input type="email" value={f.details.email ?? ''} onChange={(e) => setD('email', e.target.value)} />
                </Field>
                <Field id="sc-phone" label={t('Phone')} error={errors.phone}>
                  <Input type="tel" value={f.details.phone ?? ''} onChange={(e) => setD('phone', e.target.value)} />
                </Field>
                <Field id="sc-linkedin" label={t('LinkedIn profile')} error={errors.linkedinUrl}>
                  <Input type="url" placeholder="https://" value={f.details.linkedinUrl ?? ''} onChange={(e) => setD('linkedinUrl', e.target.value)} />
                </Field>
                <div className="flex flex-col gap-2 sm:col-span-2">
                  <Check label={t('Show the email to clients')} checked={!!f.details.showEmail} onChange={(v) => setD('showEmail', v)} />
                  <Check label={t('Show the phone number to clients')} checked={!!f.details.showPhone} onChange={(v) => setD('showPhone', v)} />
                </div>
              </>
            )}
            {(kind === 'service' || kind === 'platform') && (
              <Field id="sc-category" label={t('Category')}>
                <Input value={f.details.category ?? ''} onChange={(e) => setD('category', e.target.value)} maxLength={120} />
              </Field>
            )}
            {kind === 'case_study' && (
              <>
                <Field id="sc-client" label={t('Client (or "Confidential")')}>
                  <Input value={f.details.client ?? ''} onChange={(e) => setD('client', e.target.value)} maxLength={160} />
                </Field>
                <Field id="sc-industry" label={t('Industry')}>
                  <Input value={f.details.industry ?? ''} onChange={(e) => setD('industry', e.target.value)} maxLength={120} />
                </Field>
              </>
            )}
            {kind === 'media' && (
              <Field id="sc-media" label={t('Type')}>
                <Select value={f.details.mediaType ?? 'introduction'} onChange={(e) => setD('mediaType', e.target.value as OrgMediaType)}>
                  {ORG_MEDIA_TYPES.map((m) => (
                    <option key={m} value={m}>
                      {t.maybe(ORG_MEDIA_TYPE_LABELS[m])}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
          </div>
          {kind !== 'social' && (
            <Field id="sc-summary" label={t(summaryLabel)} error={errors.summary}>
              <Textarea rows={2} value={f.summary} onChange={(e) => set('summary', e.target.value)} maxLength={1500} />
            </Field>
          )}
          {kind === 'case_study' &&
            (['challenge', 'approach', 'methodology', 'execution', 'deliverables', 'outcomes'] as const).map((k) => (
              <Field key={k} id={`sc-${k}`} label={t(CASE_LABELS[k])}>
                <Textarea rows={2} value={(f.details[k] as string | null | undefined) ?? ''} onChange={(e) => setD(k, e.target.value)} maxLength={5000} />
              </Field>
            ))}
          {kind === 'platform' && (
            <div className="grid gap-4 sm:grid-cols-2">
              <TagInput id="sc-features" label={t('Key features')} values={f.details.features ?? []} onChange={(v) => setD('features', v)} />
              <TagInput id="sc-services" label={t('Services offered')} values={f.details.services ?? []} onChange={(v) => setD('services', v)} />
              <Field id="sc-cta" label={t('Button label')} hint={t('For example, Visit platform')}>
                <Input value={f.details.ctaLabel ?? ''} onChange={(e) => setD('ctaLabel', e.target.value)} maxLength={60} />
              </Field>
            </div>
          )}
          {kind === 'product_family' && (
            <Field id="sc-more" label={t('Additional information')}>
              <Textarea rows={2} value={f.details.additionalInfo ?? ''} onChange={(e) => setD('additionalInfo', e.target.value)} maxLength={3000} />
            </Field>
          )}
          {(kind === 'service' || kind === 'platform' || kind === 'custom' || kind === 'case_study' || kind === 'product_family') && (
            <Field id="sc-body" label={t('Full description')} error={errors.body}>
              <Textarea rows={4} value={f.body} onChange={(e) => set('body', e.target.value)} maxLength={20000} />
            </Field>
          )}
          {kind === 'service' && caseStudies.length > 0 && (
            <fieldset className="space-y-1">
              <legend className="text-sm font-medium">{t('Related case studies')}</legend>
              {caseStudies.map((c) => (
                <Check
                  key={c.id}
                  label={c.title}
                  checked={(f.details.caseStudyIds ?? []).includes(c.id)}
                  onChange={(on) => setD('caseStudyIds', on ? [...(f.details.caseStudyIds ?? []), c.id] : (f.details.caseStudyIds ?? []).filter((x) => x !== c.id))}
                />
              ))}
            </fieldset>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            {kind !== 'team' && (
              <Field id="sc-url" label={kind === 'social' ? t('Profile address *') : kind === 'platform' ? t('Website address') : t('Link')} error={errors.url}>
                <Input type="url" placeholder="https://" value={f.url} onChange={(e) => set('url', e.target.value)} />
              </Field>
            )}
            {(kind === 'media' || kind === 'service' || kind === 'case_study' || kind === 'platform' || kind === 'custom') && (
              <Field id="sc-video" label={t('Video link')} hint={t('YouTube, Vimeo, Loom or Google Drive. Plays inside the Client Workspace.')} error={errors.videoUrl}>
                <Input type="url" placeholder="https://" value={f.videoUrl} onChange={(e) => set('videoUrl', e.target.value)} />
              </Field>
            )}
          </div>
          {kind !== 'social' && saved && <ImageField item={saved} onChange={setSaved} setImage={setImage} removeImage={removeImage} />}
          {kind !== 'social' && !saved && <p className="text-xs text-muted-foreground">{t('You can add a picture after saving.')}</p>}
          <ClientAccessPicker idPrefix="sc" access={f.clientAccess} clientIds={f.clientIds} levels={ORG_ITEM_CLIENT_ACCESS} onChange={(a, ids) => setF((x) => ({ ...x, clientAccess: a as OrgItemClientAccess, clientIds: ids }))} />
          <Check label={t('Shown (untick to keep it as a draft)')} checked={f.active} onChange={(v) => set('active', v)} />
          {errors.form && (
            <p role="alert" className="text-sm text-critical">
              {errors.form}
            </p>
          )}
          <div className="flex justify-end gap-2">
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

const CASE_LABELS = { challenge: 'Client challenge', approach: 'Our approach', methodology: 'Methodology', execution: 'Execution', deliverables: 'Deliverables', outcomes: 'Results and outcomes' } as const satisfies Record<string, MessageKey>;

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-sm">
      <input type="checkbox" className="size-4 accent-[hsl(var(--primary))]" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

function ImageField({ item, onChange, setImage, removeImage }: { item: OrgShowcaseItem; onChange: (i: OrgShowcaseItem) => void; setImage: ReturnType<typeof useShowcaseMutations>['setImage']; removeImage: ReturnType<typeof useShowcaseMutations>['removeImage'] }) {
  const t = useT();
  const input = React.useRef<HTMLInputElement>(null);
  const [error, setError] = React.useState<string | null>(null);
  return (
    <div className="flex items-center gap-3 rounded-xl border border-border bg-background/60 p-3">
      <ItemThumb item={item} />
      <div className="flex-1 text-sm">
        <p className="font-medium">{item.kind === 'team' ? t('Photo') : t('Picture')}</p>
        <p className="text-xs text-muted-foreground">{t('PNG, JPEG, WebP, GIF or SVG, up to 2 MB.')}</p>
        {error && <p role="alert" className="text-xs text-critical">{error}</p>}
      </div>
      <input
        ref={input}
        type="file"
        accept="image/*"
        className="sr-only"
        aria-label={t('Choose a picture')}
        onChange={async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          if (file.size > ORG_SHOWCASE_IMAGE_MAX_BYTES) return setError(t('Pictures can be up to 2 MB.'));
          setError(null);
          try {
            onChange(await setImage.mutateAsync({ id: item.id, file }));
          } catch (err) {
            setError((err as Error).message);
          }
        }}
      />
      <Button type="button" size="sm" variant="outline" onClick={() => input.current?.click()} disabled={setImage.isPending}>
        <Camera className="size-4" aria-hidden /> {item.imageUrl ? t('Change') : t('Upload')}
      </Button>
      {item.imageUrl && (
        <Button type="button" size="sm" variant="ghost" onClick={async () => onChange(await removeImage.mutateAsync(item.id))}>
          {t('Remove')}
        </Button>
      )}
    </div>
  );
}

/** Our team (and empty profile fields) from a company record in the CRM: its employees become team cards. */
function ImportCompanyDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const { importCompany } = useShowcaseMutations();
  const [q, setQ] = React.useState('');
  const [search, setSearch] = React.useState('');
  const [companyId, setCompanyId] = React.useState<string | null>(null);
  const [profile, setProfile] = React.useState(false);
  const [team, setTeam] = React.useState(true);
  React.useEffect(() => {
    const id = setTimeout(() => setSearch(q.trim()), 250);
    return () => clearTimeout(id);
  }, [q]);
  const list = useRecordList<{ id: string; name: string; domain: string | null }>('companies', { q: search, pageSize: 8 }, search.length > 0);
  const result = importCompany.data;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg p-6">
        <DialogTitle className="text-lg font-semibold">{t('Bring in from a company')}</DialogTitle>
        <DialogDescription className="mb-3 text-sm text-muted-foreground">{t('Pick your own company in Companies. Its employees become team cards (internal only until you share them), and empty profile fields can be filled from it.')}</DialogDescription>
        {result ? (
          <div className="space-y-3 text-sm">
            <p className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3">{t('{added} team members added, {skipped} already there. {filled} profile fields filled.', { added: result.added, skipped: result.skipped, filled: result.filled.length })}</p>
            <div className="flex justify-end">
              <Button onClick={onClose}>{t('Done')}</Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <Input type="search" aria-label={t('Search companies')} placeholder={t('Search companies')} value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
            <ul className="max-h-56 space-y-1 overflow-y-auto">
              {(list.data?.items ?? []).map((c) => (
                <li key={c.id}>
                  <button type="button" onClick={() => setCompanyId(c.id)} className={cn('flex w-full items-center gap-2 rounded-lg px-3 py-2 text-start text-sm', companyId === c.id ? 'bg-primary/10 ring-1 ring-primary/40' : 'hover:bg-muted')}>
                    <Building2 className="size-4 text-muted-foreground" aria-hidden />
                    <span className="truncate font-medium">{c.name}</span>
                    {c.domain && <span className="truncate text-xs text-muted-foreground">{c.domain}</span>}
                  </button>
                </li>
              ))}
            </ul>
            <Check label={t('Add its employees to Our team')} checked={team} onChange={setTeam} />
            <Check label={t('Fill empty profile fields from it')} checked={profile} onChange={setProfile} />
            {importCompany.error && <p role="alert" className="text-sm text-critical">{importCompany.error.message}</p>}
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={onClose}>
                {t('Cancel')}
              </Button>
              <Button disabled={!companyId || (!team && !profile) || importCompany.isPending} onClick={() => importCompany.mutate({ companyId: companyId!, profile, team })}>
                {importCompany.isPending && <Loader2 className="size-4 animate-spin" aria-hidden />} {t('Bring in')}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
