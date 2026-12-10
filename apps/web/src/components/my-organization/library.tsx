'use client';

import {
  ORG_CLIENT_ACCESS,
  ORG_CLIENT_ACCESS_LABELS,
  ORG_DOCUMENT_STATUSES,
  ORG_DOCUMENT_STATUS_LABELS,
  ORG_DOCUMENT_VISIBILITIES,
  ORG_DOCUMENT_VISIBILITY_LABELS,
  ORG_FOLDER_ICONS,
  ORG_FOLDER_TEMPLATES,
  ORG_FOLDER_TEMPLATE_KEYS,
  type OrgAccess,
  type OrgClientAccess,
  type OrgDocumentQuery,
  type OrgDocumentRow,
  type OrgDocumentStatus,
  type OrgDocumentVisibility,
  type OrgExpiryStatus,
  type OrgFolder,
  type OrgFolderIcon,
  type OrgFolderTemplate,
} from '@dealflow/types';
import { Button, cn, Dialog, DialogContent, DialogDescription, DialogTitle, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Field, Input } from '@dealflow/ui';
import {
  ArrowDown,
  ArrowUp,
  Award,
  BarChart3,
  BookOpen,
  Briefcase,
  Building2,
  ChevronRight,
  Download,
  EyeOff,
  FilePlus2,
  FileStack,
  FileText,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Globe2,
  HeartPulse,
  Home,
  Image as ImageIcon,
  LayoutGrid,
  List,
  Lock,
  MoreHorizontal,
  Pencil,
  Presentation,
  Scale,
  Search,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Star,
  Trash2,
  UploadCloud,
  Users,
  Video,
  X,
  type LucideIcon,
} from 'lucide-react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import * as React from 'react';
import { Select, Textarea } from '@/components/crm/select';
import { CountryFlag } from '@/components/crm/status-chip';
import { MultiCombobox } from '@/components/forms/combobox';
import { countryName } from '@/components/forms/locale-data';
import { CountryPicker, useCountryOptions } from '@/components/forms/place-pickers';
import { ConfirmDeletionDialog } from '@/components/security/confirm-deletion-dialog';
import { useT } from '@/lib/i18n';
import { downloadDocumentsZip, documentFileUrl, useLibraryMutations, useOrgDocuments, useOrgFolders } from '@/lib/my-organization';
import { CategorySelect } from './client-access';
import { DocumentCard, DocumentDialog, fileKind, UploadDialog, type UploadPreset } from './documents';
import { categoryStyle, EmptyState, ExpiryBadge, FileTypeIcon, formatDay, formatSize, TONES } from './parts';

const FOLDER_ICON: Record<OrgFolderIcon, LucideIcon> = {
  folder: Folder,
  book: BookOpen,
  globe: Globe2,
  briefcase: Briefcase,
  presentation: Presentation,
  shield: ShieldCheck,
  award: Award,
  file: FileText,
  users: Users,
  heart: HeartPulse,
  chart: BarChart3,
  image: ImageIcon,
  video: Video,
  scale: Scale,
  building: Building2,
  star: Star,
};

/** A folder's icon: the one chosen, else the built-in category's own, else a folder. */
export function folderIcon(f: Pick<OrgFolder, 'icon' | 'key' | 'builtin'>): LucideIcon {
  if (f.icon) return FOLDER_ICON[f.icon];
  return f.builtin ? categoryStyle(f.key).icon : Folder;
}

const EXPIRY_FILTERS: { key: OrgExpiryStatus | ''; label: 'Any expiry' | 'Expired' | 'Expiring soon' | 'Valid' | 'No expiry date' }[] = [
  { key: '', label: 'Any expiry' },
  { key: 'expired', label: 'Expired' },
  { key: 'expiring', label: 'Expiring soon' },
  { key: 'valid', label: 'Valid' },
  { key: 'none', label: 'No expiry date' },
];

type View = 'cards' | 'list';
const VIEW_KEY = 'sampforce.org-library.view';

/**
 * The document library (ADR 0152): folders down the side, the folder's own folders as tiles, its documents as cards or
 * a list (grouped by country in a country-wise folder), search and filters across the folder and everything inside
 * it, multi-file upload by drag and drop, and actions on many documents at once.
 */
export function LibraryPanel({ access, onShare }: { access: OrgAccess; onShare: (ids: string[]) => void }) {
  const t = useT();
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const folders = useOrgFolders(access.canEdit);
  const [folder, setFolderState] = React.useState<string>(params.get('folder') ?? params.get('category') ?? '');
  const [q, setQ] = React.useState('');
  const [search, setSearch] = React.useState('');
  const [country, setCountry] = React.useState('');
  const [clientAccess, setClientAccess] = React.useState<OrgClientAccess | ''>((params.get('clientAccess') as OrgClientAccess) ?? '');
  const [status, setStatus] = React.useState<OrgDocumentStatus | ''>('');
  const [expiry, setExpiry] = React.useState<OrgExpiryStatus | ''>((params.get('expiry') as OrgExpiryStatus) ?? '');
  const [shareable, setShareable] = React.useState(params.get('shareable') === 'true');
  const [sort, setSort] = React.useState<NonNullable<OrgDocumentQuery['sort']>>('recent');
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const [view, setView] = React.useState<View>('cards');
  const [selected, setSelected] = React.useState<string[]>([]);
  const [uploading, setUploading] = React.useState<UploadPreset | null>(params.get('upload') === '1' && access.canEdit ? {} : null);
  const [openId, setOpenId] = React.useState<string | null>(params.get('document'));
  const [folderForm, setFolderForm] = React.useState<{ parentKey: string | null; folder?: OrgFolder } | null>(null);
  const [removing, setRemoving] = React.useState<OrgFolder | null>(null);
  const [bulkEdit, setBulkEdit] = React.useState(false);
  const [bulkDeleting, setBulkDeleting] = React.useState(false);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [dropping, setDropping] = React.useState(false);
  const m = useLibraryMutations();

  React.useEffect(() => {
    const saved = window.localStorage.getItem(VIEW_KEY);
    if (saved === 'list' || saved === 'cards') setView(saved);
  }, []);
  React.useEffect(() => {
    const id = setTimeout(() => setSearch(q.trim()), 250);
    return () => clearTimeout(id);
  }, [q]);
  React.useEffect(() => {
    if (params.get('upload') === '1' && access.canEdit) setUploading({});
    if (params.get('document')) setOpenId(params.get('document'));
  }, [params, access.canEdit]);

  const clearParam = React.useCallback(
    (key: string) => {
      if (!params.get(key)) return;
      const next = new URLSearchParams(params.toString());
      next.delete(key);
      router.replace(`${pathname}?${next.toString()}`, { scroll: false });
    },
    [params, pathname, router],
  );
  const setFolder = (key: string) => {
    setFolderState(key);
    setSelected([]);
    setCountry('');
    const next = new URLSearchParams(params.toString());
    next.delete('category');
    if (key) next.set('folder', key);
    else next.delete('folder');
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };
  const chooseView = (v: View) => {
    setView(v);
    window.localStorage.setItem(VIEW_KEY, v);
  };

  const all = folders.data ?? [];
  const current = all.find((f) => f.key === folder) ?? null;
  const filtered = !!(search || country || clientAccess || status || expiry || shareable);
  // In a folder, searching and filtering cover every folder inside it; browsing shows the folder's own documents.
  const query: OrgDocumentQuery = {
    q: search || undefined,
    category: current ? current.key : undefined,
    deep: current && filtered ? 'true' : undefined,
    country: country || undefined,
    clientAccess: clientAccess || undefined,
    status: status || undefined,
    expiry: expiry || undefined,
    shareable: shareable ? 'true' : undefined,
    sort,
  };
  const docs = useOrgDocuments(query);
  const list = docs.data ?? [];
  const children = all.filter((f) => f.parentKey === (current?.key ?? null) && (!f.hidden || access.canEdit));
  const shareableIds = new Set(list.filter((d) => d.clientShareable).map((d) => d.id));
  const chosen = selected.filter((id) => list.some((d) => d.id === id));
  const toggle = (id: string, on: boolean) => setSelected((s) => (on ? [...new Set([...s, id])] : s.filter((x) => x !== id)));
  const clearFilters = () => {
    setQ('');
    setCountry('');
    setClientAccess('');
    setStatus('');
    setExpiry('');
    setShareable(false);
  };
  const upload = (preset: UploadPreset = {}) => setUploading({ category: current && !current.hidden ? current.key : undefined, ...preset });
  const move = async (f: OrgFolder, dir: -1 | 1) => {
    const siblings = all.filter((x) => x.parentKey === f.parentKey);
    const i = siblings.findIndex((x) => x.key === f.key);
    const j = i + dir;
    if (j < 0 || j >= siblings.length) return;
    const keys = siblings.map((x) => x.key);
    [keys[i], keys[j]] = [keys[j]!, keys[i]!];
    await m.reorderFolders.mutateAsync({ parentKey: f.parentKey, keys });
  };
  const zip = async (ids: string[]) => {
    setNotice(null);
    try {
      await downloadDocumentsZip(ids);
    } catch (e) {
      setNotice((e as Error).message);
    }
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[17rem_minmax(0,1fr)]">
      <FolderTree
        folders={all}
        loading={folders.isPending}
        current={folder}
        canEdit={access.canEdit}
        onOpen={setFolder}
        onNew={() => setFolderForm({ parentKey: null })}
        onTemplate={async (template) => {
          const rows = await m.template.mutateAsync({ template, parentKey: null });
          const top = rows.find((r) => r.depth === 1 && r.label === ORG_FOLDER_TEMPLATES[template].label);
          if (top) setFolder(top.key);
        }}
      />

      <div
        className={cn('min-w-0 space-y-4 rounded-2xl transition', dropping && 'ring-2 ring-primary ring-offset-2')}
        onDragOver={(e) => {
          if (!access.canEdit || !e.dataTransfer.types.includes('Files')) return;
          e.preventDefault();
          setDropping(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false);
        }}
        onDrop={(e) => {
          if (!access.canEdit || !e.dataTransfer.files.length) return;
          e.preventDefault();
          setDropping(false);
          upload({ files: Array.from(e.dataTransfer.files) });
        }}
      >
        <FolderHeader
          folders={all}
          current={current}
          canEdit={access.canEdit}
          canDelete={access.canDelete}
          onOpen={setFolder}
          onUpload={() => upload()}
          onNewFolder={() => setFolderForm({ parentKey: current?.key ?? null })}
          onEdit={(f) => setFolderForm({ parentKey: f.parentKey, folder: f })}
          onMove={move}
          onRemove={setRemoving}
          onHide={(f, hidden) => m.updateFolder.mutate({ key: f.key, input: { hidden } }, { onSuccess: () => hidden && setFolder('') })}
        />

        <div className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-3 shadow-sm">
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative min-w-[12rem] flex-1">
              <span className="sr-only">{t('Search documents')}</span>
              <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={current ? t('Search in {folder}', { folder: t.maybe(current.label) }) : t('Search by title, folder, country, tag or file name')} className="ps-9" />
            </label>
            <div className="w-56">
              <CountryPicker aria-label={t('Country')} value={country === 'NONE' ? '' : country} onChange={setCountry} allowAdd={false} />
            </div>
            <Select aria-label={t('Sort by')} value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} className="w-auto">
              <option value="recent">{t('Recently updated')}</option>
              <option value="created">{t('Recently uploaded')}</option>
              <option value="title">{t('Title A to Z')}</option>
              <option value="country">{t('Country')}</option>
              <option value="size">{t('Largest first')}</option>
              <option value="expiry">{t('Expiry date')}</option>
            </Select>
            <Button variant="outline" onClick={() => setFiltersOpen((v) => !v)} aria-expanded={filtersOpen}>
              <SlidersHorizontal className="size-4" aria-hidden /> {t('Filters')}
              {(clientAccess || status || expiry || shareable) && <span className="size-2 rounded-full bg-primary" aria-hidden />}
            </Button>
            <div role="group" aria-label={t('View')} className="inline-flex rounded-md border border-border p-0.5">
              <button type="button" aria-pressed={view === 'cards'} onClick={() => chooseView('cards')} className={cn('rounded p-1.5', view === 'cards' ? 'bg-muted text-foreground' : 'text-muted-foreground')} title={t('Cards')}>
                <LayoutGrid className="size-4" aria-hidden />
                <span className="sr-only">{t('Cards')}</span>
              </button>
              <button type="button" aria-pressed={view === 'list'} onClick={() => chooseView('list')} className={cn('rounded p-1.5', view === 'list' ? 'bg-muted text-foreground' : 'text-muted-foreground')} title={t('List')}>
                <List className="size-4" aria-hidden />
                <span className="sr-only">{t('List')}</span>
              </button>
            </div>
          </div>
          {filtersOpen && (
            <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
              <Select aria-label={t('Expiry')} value={expiry} onChange={(e) => setExpiry(e.target.value as OrgExpiryStatus | '')} className="w-auto">
                {EXPIRY_FILTERS.map((f) => (
                  <option key={f.key} value={f.key}>
                    {t(f.label)}
                  </option>
                ))}
              </Select>
              <Select aria-label={t('Client access')} value={clientAccess} onChange={(e) => setClientAccess(e.target.value as OrgClientAccess | '')} className="w-auto">
                <option value="">{t('Any client access')}</option>
                {ORG_CLIENT_ACCESS.map((x) => (
                  <option key={x} value={x}>
                    {t.maybe(ORG_CLIENT_ACCESS_LABELS[x])}
                  </option>
                ))}
              </Select>
              <Select aria-label={t('Status')} value={status} onChange={(e) => setStatus(e.target.value as OrgDocumentStatus | '')} className="w-auto">
                <option value="">{t('Any status')}</option>
                {ORG_DOCUMENT_STATUSES.map((x) => (
                  <option key={x} value={x}>
                    {t.maybe(ORG_DOCUMENT_STATUS_LABELS[x])}
                  </option>
                ))}
              </Select>
              <label className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-md border border-input bg-surface px-3 text-sm">
                <input type="checkbox" checked={country === 'NONE'} onChange={(e) => setCountry(e.target.checked ? 'NONE' : '')} className="size-4 accent-[hsl(var(--primary))]" />
                {t('Without a country')}
              </label>
              <label className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-md border border-input bg-surface px-3 text-sm">
                <input type="checkbox" checked={shareable} onChange={(e) => setShareable(e.target.checked)} className="size-4 accent-[hsl(var(--primary))]" />
                {t('Approved for clients')}
              </label>
              {filtered && (
                <Button variant="ghost" size="sm" onClick={clearFilters}>
                  <X className="size-4" aria-hidden /> {t('Clear filters')}
                </Button>
              )}
            </div>
          )}
        </div>

        {chosen.length > 0 && (
          <div className="sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-2xl border border-primary/30 bg-primary/10 px-4 py-2.5 text-sm shadow-sm backdrop-blur" role="region" aria-label={t('Selected documents')}>
            <span className="me-auto font-medium">{t('{count} selected', { count: chosen.length })}</span>
            <Button size="sm" variant="outline" onClick={() => zip(chosen)}>
              <Download className="size-4" aria-hidden /> {t('Download as ZIP')}
            </Button>
            {access.canEdit && (
              <Button size="sm" variant="outline" onClick={() => setBulkEdit(true)}>
                <FolderInput className="size-4" aria-hidden /> {t('Move or change')}
              </Button>
            )}
            {access.canShare && chosen.every((id) => shareableIds.has(id)) && (
              <Button size="sm" variant="outline" onClick={() => onShare(chosen)}>
                <Send className="size-4" aria-hidden /> {t('Share with a client')}
              </Button>
            )}
            {access.canDelete && (
              <Button size="sm" variant="outline" className="text-critical" onClick={() => setBulkDeleting(true)}>
                <Trash2 className="size-4" aria-hidden /> {t('Delete')}
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => setSelected([])}>
              {t('Clear')}
            </Button>
          </div>
        )}
        {notice && (
          <p role="status" className="rounded-xl border border-border bg-surface px-4 py-2 text-sm">
            {notice}
          </p>
        )}

        {!filtered && children.length > 0 && (
          <section aria-label={current ? t('Folders in {folder}', { folder: t.maybe(current.label) }) : t('Folders')}>
            <ul className="grid gap-3 sm:grid-cols-[repeat(auto-fill,minmax(16rem,1fr))]">
              {children.map((f) => (
                <FolderTile key={f.key} f={f} onOpen={() => setFolder(f.key)} />
              ))}
            </ul>
          </section>
        )}

        {docs.isPending ? (
          <ul className="grid gap-3 sm:grid-cols-[repeat(auto-fill,minmax(16rem,1fr))]" aria-busy>
            {Array.from({ length: 6 }, (_, i) => (
              <li key={i} className="h-44 animate-pulse rounded-2xl border border-border bg-muted/40 motion-reduce:animate-none" />
            ))}
          </ul>
        ) : docs.isError ? (
          <p className="rounded-xl border border-critical/40 bg-critical/5 p-4 text-sm">{t('Could not load the documents. Refresh to try again.')}</p>
        ) : current?.byCountry && !filtered ? (
          <CountryGroups folder={current} docs={list} view={view} access={access} selected={selected} onToggle={toggle} onOpen={setOpenId} onShare={(id) => onShare([id])} onUpload={(code) => upload({ countryCode: code })} />
        ) : list.length === 0 ? (
          children.length && !filtered ? null : (
            <EmptyState
              icon={current ? FolderOpen : FileStack}
              title={filtered ? t('No documents match') : current ? t('This folder is empty') : t('No documents yet')}
              text={filtered ? t('Try another search or clear the filters.') : current ? t('Drop files here, or upload them with the button.') : t('Keep registration certificates, tax documents, certifications, memberships, presentations and service profiles here, all in one place.')}
              action={
                filtered ? (
                  <Button variant="outline" onClick={clearFilters}>
                    {t('Clear filters')}
                  </Button>
                ) : access.canEdit && !current?.hidden ? (
                  <Button onClick={() => upload()}>
                    <UploadCloud className="size-4" aria-hidden /> {t('Upload documents')}
                  </Button>
                ) : undefined
              }
            />
          )
        ) : (
          <section aria-label={t('Documents')} className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  className="size-4 accent-[hsl(var(--primary))]"
                  checked={list.every((d) => selected.includes(d.id))}
                  onChange={(e) => setSelected(e.target.checked ? list.map((d) => d.id) : [])}
                />
                {t('Select all')}
              </label>
              <p className="text-xs text-muted-foreground" aria-live="polite">
                {t('{count} documents', { count: list.length })}
              </p>
            </div>
            <DocumentList docs={list} view={view} access={access} selected={selected} onToggle={toggle} onOpen={setOpenId} onShare={(id) => onShare([id])} showFolder={!current || filtered} />
          </section>
        )}
      </div>

      {access.canEdit && (
        <UploadDialog
          open={!!uploading}
          access={access}
          preset={uploading ?? undefined}
          onClose={() => {
            setUploading(null);
            clearParam('upload');
          }}
          onUploaded={(ids) => {
            if (ids.length === 1) setOpenId(ids[0]!);
            else if (ids.length) setNotice(t('{count} documents uploaded.', { count: ids.length }));
          }}
        />
      )}
      <DocumentDialog
        id={openId}
        access={access}
        onShare={(id) => onShare([id])}
        onClose={() => {
          setOpenId(null);
          clearParam('document');
        }}
      />
      {folderForm && <FolderDialog folders={all} access={access} parentKey={folderForm.parentKey} folder={folderForm.folder} onClose={() => setFolderForm(null)} onSaved={(f) => !folderForm.folder && setFolder(f.key)} />}
      {bulkEdit && (
        <BulkEditDialog
          ids={chosen}
          access={access}
          onClose={() => setBulkEdit(false)}
          onDone={(text) => {
            setBulkEdit(false);
            setSelected([]);
            setNotice(text);
          }}
        />
      )}
      <ConfirmDeletionDialog
        open={bulkDeleting}
        title={t('Delete {count} documents?', { count: chosen.length })}
        description={t('These documents and every version of their files will be deleted for every workspace. Client links stop showing them.')}
        onCancel={() => setBulkDeleting(false)}
        onConfirmed={async (pass) => {
          setBulkDeleting(false);
          try {
            const r = await m.bulkDelete.mutateAsync({ ids: chosen, pass });
            setSelected([]);
            setNotice(t('{count} documents deleted.', { count: r.changed }));
          } catch (e) {
            setNotice((e as Error).message);
          }
        }}
      />
      <ConfirmDeletionDialog
        open={!!removing}
        title={t('Delete the folder “{name}”?', { name: removing?.label ?? '' })}
        description={t('The folder and the folders inside it are deleted. Their documents are kept and move to the folder above.')}
        onCancel={() => setRemoving(null)}
        onConfirmed={async (pass) => {
          const f = removing!;
          setRemoving(null);
          try {
            const r = await m.removeFolder.mutateAsync({ id: f.id!, pass });
            setFolder(f.parentKey ?? '');
            setNotice(t('Folder deleted. {count} documents moved up.', { count: r.moved }));
          } catch (e) {
            setNotice((e as Error).message);
          }
        }}
      />
    </div>
  );
}

// ───────────── Folders down the side ─────────────

function FolderTree({
  folders,
  loading,
  current,
  canEdit,
  onOpen,
  onNew,
  onTemplate,
}: {
  folders: OrgFolder[];
  loading: boolean;
  current: string;
  canEdit: boolean;
  onOpen: (key: string) => void;
  onNew: () => void;
  onTemplate: (t: OrgFolderTemplate) => void;
}) {
  const t = useT();
  const [open, setOpen] = React.useState<Set<string>>(new Set());
  const [mobile, setMobile] = React.useState(false);
  // The path to the open folder is always expanded.
  React.useEffect(() => {
    const path = new Set<string>();
    let f = folders.find((x) => x.key === current);
    while (f?.parentKey) {
      path.add(f.parentKey);
      const parent = f.parentKey;
      f = folders.find((x) => x.key === parent);
    }
    if (path.size) setOpen((o) => new Set([...o, ...path]));
  }, [current, folders]);
  const total = folders.filter((f) => !f.parentKey).reduce((s, f) => s + f.totalDocuments, 0);
  const node = (f: OrgFolder): React.ReactNode => {
    const kids = folders.filter((x) => x.parentKey === f.key);
    const expanded = open.has(f.key);
    const Icon = folderIcon(f);
    return (
      <li key={f.key}>
        <div className={cn('group flex items-center rounded-lg', current === f.key ? 'bg-primary/10 text-foreground ring-1 ring-primary/30' : 'hover:bg-muted')}>
          {kids.length ? (
            <button type="button" onClick={() => setOpen((o) => (o.has(f.key) ? new Set([...o].filter((k) => k !== f.key)) : new Set([...o, f.key])))} aria-expanded={expanded} aria-label={expanded ? t('Collapse {folder}', { folder: f.label }) : t('Expand {folder}', { folder: f.label })} className="inline-flex size-7 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground">
              <ChevronRight className={cn('size-3.5 transition-transform', expanded && 'rotate-90')} aria-hidden />
            </button>
          ) : (
            <span className="size-7 shrink-0" />
          )}
          <button type="button" onClick={() => onOpen(f.key)} aria-current={current === f.key ? 'page' : undefined} className={cn('flex min-w-0 flex-1 items-center gap-2 py-1.5 pe-2 text-start text-sm', f.hidden && 'opacity-60')}>
            <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className="min-w-0 flex-1 truncate">{t.maybe(f.label)}</span>
            {f.hidden ? <EyeOff className="size-3.5 text-muted-foreground" aria-label={t('Hidden')} /> : f.visibility !== 'ALL' ? <Lock className="size-3 text-muted-foreground" aria-hidden /> : null}
            <span className="rounded-full bg-muted px-1.5 text-[11px] font-semibold tabular-nums text-muted-foreground">{f.totalDocuments}</span>
          </button>
        </div>
        {kids.length > 0 && expanded && <ul className="ms-3 border-s border-border ps-1">{kids.map(node)}</ul>}
      </li>
    );
  };
  return (
    <aside className="lg:sticky lg:top-4 lg:self-start" aria-label={t('Folders')}>
      <div className="rounded-2xl border border-border bg-surface p-2 shadow-sm">
        <div className="flex items-center gap-1 px-1 pb-2">
          <button type="button" className="me-auto flex items-center gap-1.5 text-sm font-semibold lg:pointer-events-none" onClick={() => setMobile((v) => !v)} aria-expanded={mobile}>
            <FolderOpen className="size-4 text-primary" aria-hidden /> {t('Folders')}
            <ChevronRight className={cn('size-3.5 transition-transform lg:hidden', mobile && 'rotate-90')} aria-hidden />
          </button>
          {canEdit && (
            <>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="sm" variant="ghost" aria-label={t('Ready-made folders')} title={t('Ready-made folders')}>
                    <Sparkles className="size-4" aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {ORG_FOLDER_TEMPLATE_KEYS.map((k) => (
                    <DropdownMenuItem key={k} onSelect={() => onTemplate(k)}>
                      <span>
                        <span className="block font-medium">{t.maybe(ORG_FOLDER_TEMPLATES[k].label)}</span>
                        <span className="block max-w-[16rem] text-xs text-muted-foreground">
                          {ORG_FOLDER_TEMPLATES[k].children.map((c) => t.maybe(c)).join(', ')}
                        </span>
                      </span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              <Button size="sm" variant="ghost" onClick={onNew} aria-label={t('New folder')} title={t('New folder')}>
                <FolderPlus className="size-4" aria-hidden />
              </Button>
            </>
          )}
        </div>
        <nav className={cn('lg:block', mobile ? 'block' : 'hidden')}>
          <ul className="max-h-[70vh] space-y-0.5 overflow-y-auto">
            <li>
              <button type="button" onClick={() => onOpen('')} aria-current={!current ? 'page' : undefined} className={cn('flex w-full items-center gap-2 rounded-lg py-1.5 pe-2 ps-2 text-start text-sm font-medium', !current ? 'bg-primary/10 ring-1 ring-primary/30' : 'hover:bg-muted')}>
                <Home className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="flex-1">{t('All documents')}</span>
                <span className="rounded-full bg-muted px-1.5 text-[11px] font-semibold tabular-nums text-muted-foreground">{total}</span>
              </button>
            </li>
            {loading ? (
              Array.from({ length: 6 }, (_, i) => <li key={i} className="mx-2 my-1 h-6 animate-pulse rounded bg-muted motion-reduce:animate-none" />)
            ) : (
              folders.filter((f) => !f.parentKey).map(node)
            )}
          </ul>
        </nav>
      </div>
    </aside>
  );
}

function FolderTile({ f, onOpen }: { f: OrgFolder; onOpen: () => void }) {
  const t = useT();
  const Icon = folderIcon(f);
  const tone = f.builtin ? categoryStyle(f.key).tone : 'primary';
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className={cn('group flex h-full w-full items-start gap-3 rounded-2xl border border-border bg-surface p-4 text-start shadow-sm transition hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none motion-reduce:hover:translate-y-0', f.hidden && 'opacity-60')}
      >
        <span className={cn('inline-flex size-11 shrink-0 items-center justify-center rounded-xl', TONES[tone])}>
          <Icon className="size-5" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{t.maybe(f.label)}</span>
          {f.description && <span className="line-clamp-2 text-xs text-muted-foreground">{f.description}</span>}
          <span className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <span className="rounded-full bg-muted px-2 py-0.5 font-medium">{t('{count} documents', { count: f.totalDocuments })}</span>
            {f.children > 0 && <span className="rounded-full bg-muted px-2 py-0.5 font-medium">{t('{count} folders', { count: f.children })}</span>}
            {f.byCountry && (
              <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/10 px-2 py-0.5 font-medium text-sky-800 dark:text-sky-300">
                <Globe2 className="size-3" aria-hidden /> {t('By country')}
              </span>
            )}
            {!f.clientVisible && (
              <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 font-medium">
                <EyeOff className="size-3" aria-hidden /> {t('Not for clients')}
              </span>
            )}
          </span>
        </span>
        <ChevronRight className="mt-1 size-4 shrink-0 text-muted-foreground transition group-hover:translate-x-0.5 rtl:rotate-180" aria-hidden />
      </button>
    </li>
  );
}

function FolderHeader({
  folders,
  current,
  canEdit,
  canDelete,
  onOpen,
  onUpload,
  onNewFolder,
  onEdit,
  onMove,
  onRemove,
  onHide,
}: {
  folders: OrgFolder[];
  current: OrgFolder | null;
  canEdit: boolean;
  canDelete: boolean;
  onOpen: (key: string) => void;
  onUpload: () => void;
  onNewFolder: () => void;
  onEdit: (f: OrgFolder) => void;
  onMove: (f: OrgFolder, dir: -1 | 1) => void;
  onRemove: (f: OrgFolder) => void;
  onHide: (f: OrgFolder, hidden: boolean) => void;
}) {
  const t = useT();
  const trail: OrgFolder[] = [];
  let f = current;
  while (f) {
    trail.unshift(f);
    const parent = f.parentKey;
    f = parent ? (folders.find((x) => x.key === parent) ?? null) : null;
  }
  const Icon = current ? folderIcon(current) : FileStack;
  const siblings = current ? folders.filter((x) => x.parentKey === current.parentKey) : [];
  const index = current ? siblings.findIndex((x) => x.key === current.key) : -1;
  return (
    <div className="rounded-2xl border border-border bg-surface p-4 shadow-sm">
      <nav aria-label={t('Folder path')} className="mb-2 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
        <button type="button" onClick={() => onOpen('')} className="hover:text-foreground hover:underline">
          {t('Document library')}
        </button>
        {trail.map((x) => (
          <React.Fragment key={x.key}>
            <ChevronRight className="size-3 rtl:rotate-180" aria-hidden />
            <button type="button" onClick={() => onOpen(x.key)} aria-current={x.key === current?.key ? 'page' : undefined} className={cn('hover:text-foreground hover:underline', x.key === current?.key && 'font-semibold text-foreground')}>
              {t.maybe(x.label)}
            </button>
          </React.Fragment>
        ))}
      </nav>
      <div className="flex flex-wrap items-start gap-3">
        <span className={cn('inline-flex size-12 shrink-0 items-center justify-center rounded-2xl', TONES[current?.builtin ? categoryStyle(current.key).tone : 'primary'])}>
          <Icon className="size-6" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="flex flex-wrap items-center gap-2 text-xl font-bold leading-tight">
            {current ? t.maybe(current.label) : t('All documents')}
            {current?.hidden && <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground">{t('Hidden')}</span>}
          </h2>
          <p className="text-sm text-muted-foreground">
            {current?.description ?? (current ? null : t('Every document your workspace can see. Open a folder to browse it.'))}
          </p>
          {current && (
            <p className="mt-1 flex flex-wrap gap-1.5 text-xs">
              <span className="rounded-full bg-muted px-2 py-0.5 font-medium">{t('{count} documents', { count: current.totalDocuments })}</span>
              {current.visibility !== 'ALL' && (
                <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 font-medium">
                  <Lock className="size-3" aria-hidden /> {t.maybe(ORG_DOCUMENT_VISIBILITY_LABELS[current.visibility])}
                </span>
              )}
              {!current.clientVisible && (
                <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 font-medium">
                  <EyeOff className="size-3" aria-hidden /> {t('Not for clients')}
                </span>
              )}
              {current.byCountry && (
                <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/10 px-2 py-0.5 font-medium text-sky-800 dark:text-sky-300">
                  <Globe2 className="size-3" aria-hidden /> {t('Documents grouped by country')}
                </span>
              )}
            </p>
          )}
        </div>
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            {!current?.hidden && (
              <Button onClick={onUpload}>
                <FilePlus2 className="size-4" aria-hidden /> {t('Upload documents')}
              </Button>
            )}
            {!current?.hidden && (
              <Button variant="outline" onClick={onNewFolder}>
                <FolderPlus className="size-4" aria-hidden /> {current ? t('New folder inside') : t('New folder')}
              </Button>
            )}
            {current && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" aria-label={t('Folder actions')}>
                    <MoreHorizontal className="size-4" aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => onEdit(current)}>
                    <Pencil className="size-4" aria-hidden /> {t('Edit folder')}
                  </DropdownMenuItem>
                  <DropdownMenuItem disabled={index <= 0} onSelect={() => onMove(current, -1)}>
                    <ArrowUp className="size-4" aria-hidden /> {t('Move up')}
                  </DropdownMenuItem>
                  <DropdownMenuItem disabled={index < 0 || index >= siblings.length - 1} onSelect={() => onMove(current, 1)}>
                    <ArrowDown className="size-4" aria-hidden /> {t('Move down')}
                  </DropdownMenuItem>
                  {current.builtin && current.key !== 'other' && (
                    <DropdownMenuItem onSelect={() => onHide(current, !current.hidden)}>
                      <EyeOff className="size-4" aria-hidden /> {current.hidden ? t('Show this folder again') : t('Hide this folder')}
                    </DropdownMenuItem>
                  )}
                  {!current.builtin && canDelete && (
                    <DropdownMenuItem onSelect={() => onRemove(current)} className="text-critical focus:text-critical">
                      <Trash2 className="size-4" aria-hidden /> {t('Delete folder')}
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ───────────── Documents ─────────────

function DocumentList({
  docs,
  view,
  access,
  selected,
  onToggle,
  onOpen,
  onShare,
  showFolder,
}: {
  docs: OrgDocumentRow[];
  view: View;
  access: OrgAccess;
  selected: string[];
  onToggle: (id: string, on: boolean) => void;
  onOpen: (id: string) => void;
  onShare: (id: string) => void;
  showFolder: boolean;
}) {
  const t = useT();
  if (view === 'cards')
    return (
      <ul className="grid gap-3 sm:grid-cols-[repeat(auto-fill,minmax(16rem,1fr))]">
        {docs.map((d) => (
          <DocumentCard key={d.id} doc={d} access={access} selected={selected.includes(d.id)} onSelect={(on) => onToggle(d.id, on)} onOpen={() => onOpen(d.id)} onShare={() => onShare(d.id)} />
        ))}
      </ul>
    );
  return (
    <div className="overflow-x-auto rounded-2xl border border-border bg-surface shadow-sm">
      <table className="w-full min-w-[44rem] text-sm">
        <thead className="border-b border-border bg-muted/40 text-xs text-muted-foreground">
          <tr>
            <th className="w-10 px-3 py-2">
              <span className="sr-only">{t('Select')}</span>
            </th>
            <th className="px-2 py-2 text-start font-medium">{t('Title')}</th>
            {showFolder && <th className="px-2 py-2 text-start font-medium">{t('Folder')}</th>}
            <th className="px-2 py-2 text-start font-medium">{t('Country')}</th>
            <th className="px-2 py-2 text-start font-medium">{t('Type')}</th>
            <th className="px-2 py-2 text-end font-medium">{t('Size')}</th>
            <th className="px-2 py-2 text-start font-medium">{t('Uploaded')}</th>
            <th className="px-2 py-2 text-start font-medium">{t('Last updated')}</th>
            <th className="px-3 py-2">
              <span className="sr-only">{t('Actions')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {docs.map((d) => (
            <tr key={d.id} data-document={d.title} className={cn('border-b border-border last:border-0 hover:bg-muted/30', selected.includes(d.id) && 'bg-primary/5')}>
              <td className="px-3 py-2">
                <input type="checkbox" aria-label={t('Select {title}', { title: d.title })} checked={selected.includes(d.id)} onChange={(e) => onToggle(d.id, e.target.checked)} className="size-4 accent-[hsl(var(--primary))]" />
              </td>
              <td className="max-w-[18rem] px-2 py-2">
                <button type="button" onClick={() => onOpen(d.id)} className="flex min-w-0 items-center gap-2 text-start font-medium hover:text-primary hover:underline">
                  <FileTypeIcon contentType={d.file.contentType} fileName={d.file.fileName} size="sm" />
                  <span className="truncate">{d.title}</span>
                </button>
                <span className="ms-9 flex flex-wrap gap-1">
                  <ExpiryBadge expiry={d.expiry} daysLeft={d.daysLeft} expiryDate={d.expiryDate} />
                  {d.versionCount > 1 && <span className="text-xs text-muted-foreground">{t('Version {n}', { n: d.file.version })}</span>}
                </span>
              </td>
              {showFolder && <td className="max-w-[12rem] truncate px-2 py-2 text-muted-foreground">{d.folderPath.map((x) => t.maybe(x)).join(' › ')}</td>}
              <td className="px-2 py-2">{d.countryCode ? <CountryFlag code={d.countryCode} withName /> : <span className="text-muted-foreground">—</span>}</td>
              <td className="px-2 py-2 text-muted-foreground">{d.media === 'link' ? t('Link') : fileKind(d.file.fileName)}</td>
              <td className="px-2 py-2 text-end tabular-nums text-muted-foreground">{d.file.sizeBytes ? formatSize(d.file.sizeBytes) : '—'}</td>
              <td className="whitespace-nowrap px-2 py-2 text-muted-foreground">{formatDay(d.createdAt.slice(0, 10), t.formatLocale)}</td>
              <td className="whitespace-nowrap px-2 py-2 text-muted-foreground">{formatDay(d.updatedAt.slice(0, 10), t.formatLocale)}</td>
              <td className="px-3 py-2">
                <span className="flex justify-end gap-1">
                  {d.media !== 'link' && (
                    <a href={documentFileUrl(d.id)} className="inline-flex size-8 items-center justify-center rounded-lg hover:bg-muted" aria-label={t('Download {title}', { title: d.title })} title={t('Download')}>
                      <Download className="size-4" aria-hidden />
                    </a>
                  )}
                  {d.clientShareable && access.canShare && (
                    <button type="button" onClick={() => onShare(d.id)} className="inline-flex size-8 items-center justify-center rounded-lg hover:bg-muted" aria-label={t('Share {title} with a client', { title: d.title })} title={t('Share')}>
                      <Send className="size-4" aria-hidden />
                    </button>
                  )}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * A country-wise folder: one group per country with its flag and documents. The folder's chosen countries are always
 * listed, in the order chosen, so an empty one shows where to upload; documents without a country come last.
 */
function CountryGroups({
  folder,
  docs,
  view,
  access,
  selected,
  onToggle,
  onOpen,
  onShare,
  onUpload,
}: {
  folder: OrgFolder;
  docs: OrgDocumentRow[];
  view: View;
  access: OrgAccess;
  selected: string[];
  onToggle: (id: string, on: boolean) => void;
  onOpen: (id: string) => void;
  onShare: (id: string) => void;
  onUpload: (code: string | null) => void;
}) {
  const t = useT();
  const [closed, setClosed] = React.useState<Set<string>>(new Set());
  const by = new Map<string, OrgDocumentRow[]>();
  for (const d of docs) {
    const k = d.countryCode ?? '';
    by.set(k, [...(by.get(k) ?? []), d]);
  }
  const extra = [...by.keys()].filter((k) => k && !folder.countries.includes(k)).sort((a, b) => countryName(a, t.formatLocale).localeCompare(countryName(b, t.formatLocale), t.formatLocale));
  const order = [...folder.countries, ...extra, ...(by.has('') ? [''] : [])];
  if (!order.length)
    return (
      <EmptyState
        icon={Globe2}
        title={t('No countries yet')}
        text={t('Upload documents with a country, or choose the countries this folder always lists in Edit folder.')}
        action={
          access.canEdit ? (
            <Button onClick={() => onUpload(null)}>
              <UploadCloud className="size-4" aria-hidden /> {t('Upload documents')}
            </Button>
          ) : undefined
        }
      />
    );
  return (
    <div className="space-y-3">
      {order.map((code) => {
        const list = by.get(code) ?? [];
        const isOpen = !closed.has(code);
        const label = code ? countryName(code, t.formatLocale) : t('Other countries and all markets');
        return (
          <section key={code || 'none'} className="rounded-2xl border border-border bg-surface shadow-sm" aria-label={label} data-country={code || 'none'}>
            <div className="flex items-center gap-3 px-4 py-3">
              <button type="button" onClick={() => setClosed((c) => (c.has(code) ? new Set([...c].filter((x) => x !== code)) : new Set([...c, code])))} aria-expanded={isOpen} className="flex min-w-0 flex-1 items-center gap-3 text-start">
                <ChevronRight className={cn('size-4 shrink-0 text-muted-foreground transition-transform', isOpen && 'rotate-90')} aria-hidden />
                {code ? <span className={`fi fi-${code.toLowerCase()} shrink-0 rounded-[3px] text-xl shadow-sm`} aria-hidden /> : <Globe2 className="size-5 shrink-0 text-muted-foreground" aria-hidden />}
                <span className="min-w-0 truncate font-semibold">{label}</span>
                <span className={cn('rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums', list.length ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground')}>{t('{count} documents', { count: list.length })}</span>
              </button>
              {access.canEdit && !folder.hidden && (
                <Button size="sm" variant="outline" onClick={() => onUpload(code || null)} aria-label={code ? t('Upload for {country}', { country: label }) : t('Upload documents')}>
                  <UploadCloud className="size-4" aria-hidden /> <span className="hidden sm:inline">{t('Upload')}</span>
                </Button>
              )}
            </div>
            {isOpen && (
              <div className="border-t border-border p-3">
                {list.length ? (
                  <DocumentList docs={list} view={view} access={access} selected={selected} onToggle={onToggle} onOpen={onOpen} onShare={onShare} showFolder={false} />
                ) : (
                  <p className="px-1 py-2 text-sm text-muted-foreground">{t('No documents for this country yet.')}</p>
                )}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

// ───────────── Folder settings ─────────────

function FolderDialog({ folders, access, parentKey, folder, onClose, onSaved }: { folders: OrgFolder[]; access: OrgAccess; parentKey: string | null; folder?: OrgFolder; onClose: () => void; onSaved: (f: OrgFolder) => void }) {
  const t = useT();
  const m = useLibraryMutations();
  const countryOptions = useCountryOptions(false);
  const [label, setLabel] = React.useState(folder ? t.maybe(folder.label) : '');
  const [parent, setParent] = React.useState<string>(folder?.parentKey ?? parentKey ?? '');
  const [description, setDescription] = React.useState(folder?.description ?? '');
  const [icon, setIcon] = React.useState<OrgFolderIcon | null>(folder?.icon ?? null);
  const [byCountry, setByCountry] = React.useState(folder?.byCountry ?? false);
  const [countries, setCountries] = React.useState<string[]>(folder?.countries ?? []);
  const [visibility, setVisibility] = React.useState<OrgDocumentVisibility>(folder?.visibility ?? 'ALL');
  const [clientVisible, setClientVisible] = React.useState(folder?.clientVisible ?? true);
  const [error, setError] = React.useState<string | null>(null);
  const busy = m.addFolder.isPending || m.updateFolder.isPending;
  // A folder cannot go inside itself or one of its own folders.
  const inside = React.useMemo(() => {
    if (!folder) return new Set<string>();
    const out = new Set([folder.key]);
    for (const f of folders) if (f.path.length > folder.path.length && folders.some((x) => x.key === f.parentKey && out.has(x.key))) out.add(f.key);
    return out;
  }, [folder, folders]);
  const parents = folders.filter((f) => !f.hidden && !inside.has(f.key));
  const visibilities = ORG_DOCUMENT_VISIBILITIES.filter((x) => x !== 'SUPER' || access.level === 'SUPER');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!label.trim()) return setError(t('Name the folder'));
    const common = { description: description.trim() || null, icon, byCountry, countries, visibility, clientVisible };
    try {
      const saved = folder
        ? await m.updateFolder.mutateAsync({ key: folder.key, input: { ...(label.trim() !== t.maybe(folder.label) ? { label: label.trim() } : {}), ...(!folder.builtin ? { parentKey: parent || null } : {}), ...common } })
        : await m.addFolder.mutateAsync({ label: label.trim(), parentKey: parent || null, ...common });
      onSaved(saved);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="top-[4%] max-h-[92vh] max-w-xl overflow-y-auto p-6">
        <DialogTitle className="text-lg font-semibold">{folder ? t('Edit folder') : t('New folder')}</DialogTitle>
        <DialogDescription className="mb-4 text-sm text-muted-foreground">{t('Folders can hold documents and other folders. Renaming or moving a folder keeps every document in it.')}</DialogDescription>
        <form onSubmit={submit} noValidate className="space-y-4">
          <Field id="org-folder-name" label={t('Folder name *')}>
            <Input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} placeholder={t('For example, B2B panel books')} autoFocus />
          </Field>
          {!folder?.builtin && (
            <Field id="org-folder-parent" label={t('Inside')}>
              <Select value={parent} onChange={(e) => setParent(e.target.value)}>
                <option value="">{t('Top level')}</option>
                {parents.map((f) => (
                  <option key={f.key} value={f.key}>
                    {'   '.repeat(f.depth - 1)}
                    {f.depth > 1 ? '└ ' : ''}
                    {t.maybe(f.label)}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field id="org-folder-description" label={t('Description')}>
            <Textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={1000} />
          </Field>
          <fieldset>
            <legend className="mb-2 text-sm font-medium">{t('Icon')}</legend>
            <div className="flex flex-wrap gap-1.5">
              {ORG_FOLDER_ICONS.map((k) => {
                const I = FOLDER_ICON[k];
                return (
                  <button key={k} type="button" aria-pressed={icon === k} onClick={() => setIcon(icon === k ? null : k)} aria-label={k} className={cn('inline-flex size-9 items-center justify-center rounded-lg border transition', icon === k ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground hover:border-primary/40')}>
                    <I className="size-4" aria-hidden />
                  </button>
                );
              })}
            </div>
          </fieldset>
          <div className="space-y-3 rounded-xl border border-border bg-background/60 p-3">
            <label className="flex cursor-pointer items-start gap-2.5 text-sm">
              <input type="checkbox" checked={byCountry} onChange={(e) => setByCountry(e.target.checked)} className="mt-0.5 size-4 accent-[hsl(var(--primary))]" />
              <span>
                <span className="block font-medium">{t('Country-wise collection')}</span>
                <span className="block text-xs text-muted-foreground">{t('Group the documents by country, with a flag for each, for example one panel book per country.')}</span>
              </span>
            </label>
            {byCountry && (
              <div className="space-y-1">
                <label htmlFor="org-folder-countries" className="text-sm font-medium">
                  {t('Countries always listed')}
                </label>
                <MultiCombobox id="org-folder-countries" options={countryOptions} value={countries} onChange={setCountries} placeholder={t('Search countries')} itemLabel="country" max={300} />
                <p className="text-xs text-muted-foreground">{t('Shown even before they have documents. Other countries appear as soon as a document names them.')}</p>
              </div>
            )}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="org-folder-visibility" label={t('Who in the team sees it')}>
              <Select value={visibility} onChange={(e) => setVisibility(e.target.value as OrgDocumentVisibility)}>
                {visibilities.map((x) => (
                  <option key={x} value={x}>
                    {t.maybe(ORG_DOCUMENT_VISIBILITY_LABELS[x])}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="space-y-2">
              <span className="text-sm font-medium">{t('Clients')}</span>
              <label className="flex min-h-10 cursor-pointer items-center gap-2 rounded-md border border-input bg-surface px-3 text-sm">
                <input type="checkbox" checked={clientVisible} onChange={(e) => setClientVisible(e.target.checked)} className="size-4 accent-[hsl(var(--primary))]" />
                {t('Show this folder in the Client Workspace')}
              </label>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">{t('Each document still decides which clients see it. A folder kept from clients, or for managers only, keeps everything inside it from them.')}</p>
          {error && (
            <p role="alert" className="text-sm text-critical">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              {t('Cancel')}
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? t('Saving…') : folder ? t('Save changes') : t('Create folder')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ───────────── Many documents at once ─────────────

const KEEP = '__keep__';

function BulkEditDialog({ ids, access, onClose, onDone }: { ids: string[]; access: OrgAccess; onClose: () => void; onDone: (text: string) => void }) {
  const t = useT();
  const m = useLibraryMutations();
  const [folder, setFolder] = React.useState('');
  const [countryMode, setCountryMode] = React.useState<'keep' | 'set' | 'clear'>('keep');
  const [country, setCountry] = React.useState('');
  const [clientAccess, setClientAccess] = React.useState<string>(KEEP);
  const [status, setStatus] = React.useState<string>(KEEP);
  const [visibility, setVisibility] = React.useState<string>(KEEP);
  const [tags, setTags] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const busy = m.bulk.isPending;
  const visibilities = ORG_DOCUMENT_VISIBILITIES.filter((x) => x !== 'SUPER' || access.level === 'SUPER');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const addTags = tags
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const update = {
      ...(countryMode === 'set' && country ? { countryCode: country } : countryMode === 'clear' ? { countryCode: null } : {}),
      ...(clientAccess !== KEEP ? { clientAccess: clientAccess as OrgClientAccess } : {}),
      ...(status !== KEEP ? { status: status as OrgDocumentStatus } : {}),
      ...(visibility !== KEEP ? { visibility: visibility as OrgDocumentVisibility } : {}),
      ...(addTags.length ? { addTags } : {}),
    };
    if (!folder && !Object.keys(update).length) return setError(t('Choose at least one change.'));
    try {
      let changed = 0;
      const skipped: string[] = [];
      if (folder) changed = (await m.bulk.mutateAsync({ action: 'move', ids, category: folder })).changed;
      if (Object.keys(update).length) {
        const r = await m.bulk.mutateAsync({ action: 'update', ids, ...update });
        changed = Math.max(changed, r.changed);
        skipped.push(...r.skipped.map((s) => (s.title ? `${s.title}: ${s.reason}` : s.reason)));
      }
      onDone([t('{count} documents changed.', { count: changed }), ...skipped].join(' '));
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="top-[6%] max-h-[90vh] max-w-lg overflow-y-auto p-6">
        <DialogTitle className="text-lg font-semibold">{t('Change {count} documents', { count: ids.length })}</DialogTitle>
        <DialogDescription className="mb-4 text-sm text-muted-foreground">{t('Only what you choose here changes; everything else stays as it is.')}</DialogDescription>
        <form onSubmit={submit} noValidate className="space-y-4">
          <div className="space-y-2">
            <label htmlFor="org-bulk-folder" className="text-sm font-medium">
              {t('Move to folder')}
            </label>
            {folder ? (
              <div className="flex gap-2">
                <div className="min-w-0 flex-1">
                  <CategorySelect id="org-bulk-folder" value={folder} onChange={setFolder} canAdd={false} />
                </div>
                <Button type="button" size="sm" variant="outline" onClick={() => setFolder('')}>
                  {t('Keep folders')}
                </Button>
              </div>
            ) : (
              <Button id="org-bulk-folder" type="button" variant="outline" className="w-full justify-start" onClick={() => setFolder('other')}>
                <FolderInput className="size-4" aria-hidden /> {t('Keep folders (choose one to move)')}
              </Button>
            )}
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t('Country')}</legend>
            <div className="flex flex-wrap gap-3 text-sm">
              {(['keep', 'set', 'clear'] as const).map((k) => (
                <label key={k} className="inline-flex items-center gap-1.5">
                  <input type="radio" name="org-bulk-country" checked={countryMode === k} onChange={() => setCountryMode(k)} className="size-4 accent-[hsl(var(--primary))]" />
                  {k === 'keep' ? t('Keep') : k === 'set' ? t('Set to') : t('No country')}
                </label>
              ))}
            </div>
            {countryMode === 'set' && <CountryPicker aria-label={t('Country')} value={country} onChange={setCountry} allowAdd={false} />}
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="org-bulk-access" label={t('Client access')}>
              <Select value={clientAccess} onChange={(e) => setClientAccess(e.target.value)}>
                <option value={KEEP}>{t('Keep')}</option>
                {ORG_CLIENT_ACCESS.filter((x) => x !== 'SELECTED' && x !== 'RESTRICTED').map((x) => (
                  <option key={x} value={x}>
                    {t.maybe(ORG_CLIENT_ACCESS_LABELS[x])}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="org-bulk-status" label={t('Status')}>
              <Select value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value={KEEP}>{t('Keep')}</option>
                {ORG_DOCUMENT_STATUSES.map((x) => (
                  <option key={x} value={x}>
                    {t.maybe(ORG_DOCUMENT_STATUS_LABELS[x])}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="org-bulk-visibility" label={t('Who can see it')}>
              <Select value={visibility} onChange={(e) => setVisibility(e.target.value)}>
                <option value={KEEP}>{t('Keep')}</option>
                {visibilities.map((x) => (
                  <option key={x} value={x}>
                    {t.maybe(ORG_DOCUMENT_VISIBILITY_LABELS[x])}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="org-bulk-tags" label={t('Add tags')} hint={t('Separate tags with commas.')}>
              <Input value={tags} onChange={(e) => setTags(e.target.value)} />
            </Field>
          </div>
          {error && (
            <p role="alert" className="text-sm text-critical">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              {t('Cancel')}
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? t('Saving…') : t('Apply')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
