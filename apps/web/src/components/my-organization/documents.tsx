'use client';

import {
  ORG_DOCUMENT_MAX_BYTES,
  ORG_DOCUMENT_VISIBILITIES,
  ORG_DOCUMENT_VISIBILITY_LABELS,
  type OrgAccess,
  type OrgDocumentDetail,
  type OrgDocumentMeta,
  type OrgDocumentRow,
  type OrgDocumentVisibility,
  ORG_CLIENT_ACCESS,
  ORG_CLIENT_ACCESS_LABELS,
  ORG_CLIENT_ACCESS_HELP,
  ORG_DOCUMENT_STATUSES,
  ORG_DOCUMENT_STATUS_LABELS,
  type OrgClientAccess,
  type OrgDocumentStatus,
} from '@dealflow/types';
import { Button, cn, Dialog, DialogContent, DialogDescription, DialogTitle, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Field, Input } from '@dealflow/ui';
import { CheckCircle2, Download, Eye, History, Lock, MoreHorizontal, Pencil, RefreshCw, Send, ShieldCheck, Trash2, UploadCloud, X } from 'lucide-react';
import * as React from 'react';
import { Select, Textarea } from '@/components/crm/select';
import { CountryFlag } from '@/components/crm/status-chip';
import { CountryPicker } from '@/components/forms/place-pickers';
import { CategorySelect, ClientAccessPicker } from './client-access';
import { ConfirmDeletionDialog } from '@/components/security/confirm-deletion-dialog';
import { ApiError } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { documentFileUrl, useOrgDocument, useOrgMutations, useShowcaseMutations } from '@/lib/my-organization';
import { categoryStyle, ExpiryBadge, FileTypeIcon, formatDay, formatSize, formatWhen, TONES } from './parts';

export function DocumentCard({ doc: d, access, selected, onSelect, onOpen, onShare }: { doc: OrgDocumentRow; access: OrgAccess; selected: boolean; onSelect: (on: boolean) => void; onOpen: () => void; onShare: () => void }) {
  const t = useT();
  const style = categoryStyle(d.category);
  return (
    <li
      className={cn(
        'group relative flex flex-col gap-3 rounded-2xl border bg-surface p-4 shadow-sm transition hover:shadow-md motion-reduce:transition-none',
        selected ? 'border-primary ring-2 ring-primary/30' : 'border-border',
        d.expiry === 'expired' && !selected && 'border-rose-500/40',
      )}
      data-document={d.title}
    >
      <div className="flex items-start gap-3">
        <FileTypeIcon contentType={d.file.contentType} fileName={d.file.fileName} />
        <div className="min-w-0 flex-1">
          <button type="button" onClick={onOpen} className="block text-start font-semibold leading-snug hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <span className="line-clamp-2 break-words">{d.title}</span>
            <span className="absolute inset-0" aria-hidden />
          </button>
          <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
            <span className={cn('inline-flex max-w-full items-center gap-1 truncate rounded-full px-2 py-0.5 font-medium', TONES[style.tone])} title={d.folderPath.map((x) => t.maybe(x)).join(' › ')}>
              <style.icon className="size-3 shrink-0" aria-hidden />
              <span className="truncate">{t.maybe(d.categoryLabel)}</span>
            </span>
            {d.countryCode && (
              <span className="inline-flex items-center gap-1 rounded-full border border-border bg-background/70 px-2 py-0.5 font-medium">
                <CountryFlag code={d.countryCode} withName />
              </span>
            )}
            {d.visibility !== 'ALL' && (
              <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 font-medium text-muted-foreground" title={t.maybe(ORG_DOCUMENT_VISIBILITY_LABELS[d.visibility])}>
                <Lock className="size-3" aria-hidden />
                {d.visibility === 'SUPER' ? t('Super only') : t('Managers')}
              </span>
            )}
          </p>
        </div>
        <label className="relative z-[1] inline-flex size-8 cursor-pointer items-center justify-center rounded-lg hover:bg-muted" title={t('Select')}>
          <span className="sr-only">{t('Select {title}', { title: d.title })}</span>
          <input type="checkbox" checked={selected} onChange={(e) => onSelect(e.target.checked)} className="size-4 accent-[hsl(var(--primary))]" />
        </label>
      </div>
      {d.description && <p className="line-clamp-2 text-sm text-muted-foreground">{d.description}</p>}
      <div className="flex flex-wrap items-center gap-1.5">
        <ExpiryBadge expiry={d.expiry} daysLeft={d.daysLeft} expiryDate={d.expiryDate} />
        {d.clientShareable && (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-500/30 dark:text-emerald-300">
            <CheckCircle2 className="size-3" aria-hidden /> {t.maybe(ORG_CLIENT_ACCESS_LABELS[d.clientAccess])}
          </span>
        )}
        {d.status !== 'ACTIVE' && <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:text-amber-300">{t.maybe(ORG_DOCUMENT_STATUS_LABELS[d.status])}</span>}
        {d.media === 'link' && <span className="rounded-full bg-sky-500/15 px-2 py-0.5 text-xs font-semibold text-sky-800 dark:text-sky-300">{t('Link')}</span>}
        {d.versionCount > 1 && (
          <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
            <History className="size-3" aria-hidden /> {t('Version {n}', { n: d.file.version })}
          </span>
        )}
      </div>
      <div className="mt-auto flex items-center justify-between gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
        <span className="min-w-0 truncate" title={t('Uploaded {date}', { date: formatDay(d.createdAt.slice(0, 10), t.formatLocale) })}>
          {t('Updated {date}', { date: formatDay(d.updatedAt.slice(0, 10), t.formatLocale) })}
          {d.file.sizeBytes > 0 && ` · ${fileKind(d.file.fileName)} · ${formatSize(d.file.sizeBytes)}`}
        </span>
        <span className="relative z-[1] flex shrink-0 gap-1">
          <IconLink href={documentFileUrl(d.id)} label={t('Download {title}', { title: d.title })} icon={Download} />
          {d.clientShareable && access.canShare && <IconButton onClick={onShare} label={t('Share {title} with a client', { title: d.title })} icon={Send} />}
          <IconButton onClick={onOpen} label={t('Open {title}', { title: d.title })} icon={Eye} />
        </span>
      </div>
    </li>
  );
}

/** "PDF", "DOCX"... from a file name, for the type indicator. */
export function fileKind(name: string): string {
  const ext = /\.([a-z0-9]{1,6})$/i.exec(name)?.[1];
  return ext ? ext.toUpperCase() : '';
}

function IconButton({ onClick, label, icon: Icon }: { onClick: () => void; label: string; icon: typeof Eye }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label} className="inline-flex size-8 items-center justify-center rounded-lg border border-border bg-background/70 text-muted-foreground transition hover:border-primary/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <Icon className="size-4" aria-hidden />
    </button>
  );
}

function IconLink({ href, label, icon: Icon }: { href: string; label: string; icon: typeof Eye }) {
  return (
    <a href={href} aria-label={label} title={label} className="inline-flex size-8 items-center justify-center rounded-lg border border-border bg-background/70 text-muted-foreground transition hover:border-primary/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <Icon className="size-4" aria-hidden />
    </a>
  );
}

// ───────────── Upload and edit ─────────────

export interface MetaForm {
  title: string;
  category: string;
  countryCode: string;
  description: string;
  issuer: string;
  referenceNumber: string;
  issueDate: string;
  expiryDate: string;
  tags: string;
  visibility: OrgDocumentVisibility;
  clientShareable: boolean;
  clientAccess: OrgClientAccess;
  clientIds: string[];
  status: OrgDocumentStatus;
  internalNotes: string;
}

export const emptyMeta = (): MetaForm => ({ title: '', category: 'registration', countryCode: '', description: '', issuer: '', referenceNumber: '', issueDate: '', expiryDate: '', tags: '', visibility: 'ALL', clientShareable: false, clientAccess: 'INTERNAL', clientIds: [], status: 'ACTIVE', internalNotes: '' });
const metaOf = (d: OrgDocumentRow): MetaForm => ({
  title: d.title,
  category: d.category,
  countryCode: d.countryCode ?? '',
  description: d.description ?? '',
  issuer: d.issuer ?? '',
  referenceNumber: d.referenceNumber ?? '',
  issueDate: d.issueDate ?? '',
  expiryDate: d.expiryDate ?? '',
  tags: d.tags.join(', '),
  visibility: d.visibility,
  clientShareable: d.clientShareable,
  clientAccess: d.clientAccess,
  clientIds: d.clientIds,
  status: d.status,
  internalNotes: d.internalNotes ?? '',
});
const toMeta = (f: MetaForm): OrgDocumentMeta => ({
  title: f.title.trim(),
  category: f.category,
  countryCode: f.countryCode || null,
  description: f.description.trim() || null,
  issuer: f.issuer.trim() || null,
  referenceNumber: f.referenceNumber.trim() || null,
  issueDate: f.issueDate || null,
  expiryDate: f.expiryDate || null,
  tags: f.tags
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  visibility: f.visibility,
  // Client access (ADR 0134) decides what clients see; only documents every workspace sees can reach clients.
  clientAccess: f.visibility === 'ALL' ? f.clientAccess : 'INTERNAL',
  clientIds: f.clientAccess === 'SELECTED' || f.clientAccess === 'RESTRICTED' ? f.clientIds : [],
  status: f.status,
  internalNotes: f.internalNotes.trim() || null,
});

/** A title from a file name: "iso-9001_certificate.pdf" becomes "Iso 9001 certificate". */
function titleFromFile(name: string): string {
  const base = name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  return base ? base[0]!.toUpperCase() + base.slice(1) : '';
}

function errorsOf(e: unknown): Record<string, string> {
  if (!(e instanceof ApiError) || !e.details) return {};
  const out: Record<string, string> = {};
  for (const d of e.details) out[d.path.split('.')[0] ?? ''] ??= d.message;
  return out;
}

function MetaFields({ value: v, onChange, access, errors, idPrefix, many = false }: { value: MetaForm; onChange: (v: MetaForm) => void; access: OrgAccess; errors: Record<string, string>; idPrefix: string; many?: boolean }) {
  const t = useT();
  const set = <K extends keyof MetaForm>(k: K, val: MetaForm[K]) => onChange({ ...v, [k]: val });
  const visibilities = ORG_DOCUMENT_VISIBILITIES.filter((x) => x !== 'SUPER' || access.level === 'SUPER');
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {!many && (
        <div className="sm:col-span-2">
          <Field id={`${idPrefix}-title`} label={t('Title *')} error={errors.title}>
            <Input value={v.title} onChange={(e) => set('title', e.target.value)} maxLength={200} placeholder={t('For example, Certificate of incorporation')} />
          </Field>
        </div>
      )}
      <Field id={`${idPrefix}-category`} label={t('Folder')} error={errors.category}>
        <CategorySelect id={`${idPrefix}-category`} value={v.category} onChange={(c) => set('category', c)} canAdd={access.canEdit} />
      </Field>
      <div className="space-y-2">
        <label htmlFor={`${idPrefix}-country`} className="text-sm font-medium leading-none">
          {many ? t('Country (for every file)') : t('Country')}
        </label>
        <div className="flex gap-2">
          <div className="min-w-0 flex-1">
            <CountryPicker id={`${idPrefix}-country`} value={v.countryCode} onChange={(c) => set('countryCode', c)} allowAdd={false} aria-invalid={!!errors.countryCode} />
          </div>
          {v.countryCode && (
            <Button type="button" size="sm" variant="outline" onClick={() => set('countryCode', '')} aria-label={t('No country')} title={t('No country')}>
              <X className="size-4" aria-hidden />
            </Button>
          )}
        </div>
        {errors.countryCode ? <p className="text-xs text-critical">{errors.countryCode}</p> : <p className="text-xs text-muted-foreground">{t('For country-wise collections, such as a panel book per country.')}</p>}
      </div>
      <Field id={`${idPrefix}-issuer`} label={t('Issued by')} error={errors.issuer}>
        <Input value={v.issuer} onChange={(e) => set('issuer', e.target.value)} maxLength={200} placeholder={t('For example, Registrar of Companies')} />
      </Field>
      <Field id={`${idPrefix}-reference`} label={t('Reference or certificate number')} error={errors.referenceNumber}>
        <Input value={v.referenceNumber} onChange={(e) => set('referenceNumber', e.target.value)} maxLength={120} />
      </Field>
      <Field id={`${idPrefix}-tags`} label={t('Tags')} hint={t('Separate tags with commas.')} error={errors.tags}>
        <Input value={v.tags} onChange={(e) => set('tags', e.target.value)} />
      </Field>
      <Field id={`${idPrefix}-issued`} label={t('Issue date')} error={errors.issueDate}>
        <Input type="date" value={v.issueDate} onChange={(e) => set('issueDate', e.target.value)} />
      </Field>
      <Field id={`${idPrefix}-expires`} label={t('Expiry date')} hint={t('We remind the Super and Manager Workspaces 30 days and 7 days before.')} error={errors.expiryDate}>
        <Input type="date" value={v.expiryDate} onChange={(e) => set('expiryDate', e.target.value)} min={v.issueDate || undefined} />
      </Field>
      <div className="sm:col-span-2">
        <Field id={`${idPrefix}-description`} label={t('Description')} error={errors.description}>
          <Textarea rows={3} value={v.description} onChange={(e) => set('description', e.target.value)} maxLength={2000} />
        </Field>
      </div>
      <Field id={`${idPrefix}-visibility`} label={t('Who can see it')} error={errors.visibility}>
        <Select value={v.visibility} onChange={(e) => set('visibility', e.target.value as OrgDocumentVisibility)}>
          {visibilities.map((x) => (
            <option key={x} value={x}>
              {t.maybe(ORG_DOCUMENT_VISIBILITY_LABELS[x])}
            </option>
          ))}
        </Select>
      </Field>
      <Field id={`${idPrefix}-status`} label={t('Status')} error={errors.status}>
        <Select value={v.status} onChange={(e) => set('status', e.target.value as OrgDocumentStatus)}>
          {ORG_DOCUMENT_STATUSES.map((x) => (
            <option key={x} value={x}>
              {t.maybe(ORG_DOCUMENT_STATUS_LABELS[x])}
            </option>
          ))}
        </Select>
      </Field>
      <div className="sm:col-span-2">
        <ClientAccessPicker
          idPrefix={idPrefix}
          access={v.visibility === 'ALL' ? v.clientAccess : 'INTERNAL'}
          clientIds={v.clientIds}
          disabled={v.visibility !== 'ALL'}
          levels={ORG_CLIENT_ACCESS}
          onChange={(clientAccess, clientIds) => onChange({ ...v, clientAccess: clientAccess as OrgClientAccess, clientIds, clientShareable: clientAccess !== 'INTERNAL' })}
        />
        {v.visibility !== 'ALL' && <p className="mt-1 text-xs text-muted-foreground">{t('Only documents every workspace can see can be shared with clients.')}</p>}
      </div>
      <div className="sm:col-span-2">
        <Field id={`${idPrefix}-notes`} label={t('Internal notes')} hint={t('Only your team sees these notes, never clients.')} error={errors.internalNotes}>
          <Textarea rows={2} value={v.internalNotes} onChange={(e) => set('internalNotes', e.target.value)} maxLength={5000} />
        </Field>
      </div>
    </div>
  );
}

interface PendingFile {
  key: string;
  file: File;
  title: string;
  countryCode: string;
  state: 'waiting' | 'uploading' | 'done' | 'failed';
  error?: string;
}

export interface UploadPreset {
  category?: string;
  countryCode?: string | null;
  files?: File[];
}

/**
 * Uploads one file or many at once (ADR 0152): drop or pick several files, give each its own title (and country),
 * and the details below apply to all of them. Files go one after another; a file that fails can be tried again.
 */
export function UploadDialog({ open, access, preset, onClose, onUploaded }: { open: boolean; access: OrgAccess; preset?: UploadPreset; onClose: () => void; onUploaded: (ids: string[]) => void }) {
  const t = useT();
  const { upload } = useOrgMutations();
  const { addLink } = useShowcaseMutations();
  const [kind, setKind] = React.useState<'file' | 'link'>('file');
  const [url, setUrl] = React.useState('');
  const [files, setFiles] = React.useState<PendingFile[]>([]);
  const [meta, setMeta] = React.useState<MetaForm>(emptyMeta);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [dragging, setDragging] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const input = React.useRef<HTMLInputElement>(null);
  const uploaded = React.useRef<string[]>([]);

  const add = React.useCallback(
    (list: FileList | File[] | undefined | null, base?: MetaForm) => {
      if (!list) return;
      const next: PendingFile[] = [];
      const errs: string[] = [];
      for (const f of Array.from(list)) {
        if (f.size > ORG_DOCUMENT_MAX_BYTES) {
          errs.push(t('{name} is larger than 100 MB.', { name: f.name }));
          continue;
        }
        next.push({ key: `${f.name}-${f.size}-${f.lastModified}-${Math.random().toString(36).slice(2)}`, file: f, title: titleFromFile(f.name), countryCode: '', state: 'waiting' });
      }
      setErrors(errs.length ? { file: errs.join(' ') } : {});
      setFiles((cur) => [...cur, ...next].slice(0, 100));
      if (base && next.length === 1) setMeta((m) => (m.title ? m : { ...m, title: next[0]!.title }));
    },
    [t],
  );

  React.useEffect(() => {
    if (!open) return;
    setKind('file');
    setUrl('');
    setFiles([]);
    setErrors({});
    setBusy(false);
    uploaded.current = [];
    const base = { ...emptyMeta(), ...(preset?.category ? { category: preset.category } : {}), countryCode: preset?.countryCode ?? '' };
    setMeta(base);
    if (preset?.files?.length) add(preset.files, base);
    upload.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const many = files.length > 1;
  const setFile = (key: string, patch: Partial<PendingFile>) => setFiles((cur) => cur.map((f) => (f.key === key ? { ...f, ...patch } : f)));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (kind === 'link') {
      if (!url.trim()) return setErrors({ url: t('Paste the address of the file or video.') });
      if (!meta.title.trim()) return setErrors({ title: t('Give the document a title') });
      try {
        const doc = await addLink.mutateAsync({ ...toMeta(meta), url: url.trim() });
        onClose();
        onUploaded([doc.id]);
      } catch (err) {
        setErrors(errorsOf(err));
      }
      return;
    }
    const todo = files.filter((f) => f.state !== 'done');
    if (!files.length) return setErrors({ file: t('Choose a file to upload.') });
    if (!many && !meta.title.trim()) return setErrors({ title: t('Give the document a title') });
    if (many && todo.some((f) => !f.title.trim())) return setErrors({ file: t('Give every file a title.') });
    setErrors({});
    setBusy(true);
    let failed = 0;
    for (const f of todo) {
      setFile(f.key, { state: 'uploading', error: undefined });
      const m = toMeta({ ...meta, title: many ? f.title : meta.title, countryCode: (many && f.countryCode) || meta.countryCode });
      try {
        const doc = await upload.mutateAsync({ file: f.file, meta: m });
        uploaded.current.push(doc.id);
        setFile(f.key, { state: 'done' });
      } catch (err) {
        failed++;
        const fields = errorsOf(err);
        if (!many && Object.keys(fields).length) setErrors(fields);
        setFile(f.key, { state: 'failed', error: err instanceof Error ? err.message : String(err) });
      }
    }
    setBusy(false);
    if (!failed) {
      onClose();
      onUploaded(uploaded.current);
    }
  };

  const done = files.filter((f) => f.state === 'done').length;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="top-[4%] max-h-[92vh] max-w-2xl overflow-y-auto p-6">
        <DialogTitle className="text-lg font-semibold">{t('Upload documents')}</DialogTitle>
        <DialogDescription className="mb-4 text-sm text-muted-foreground">{t('Documents, images, videos, audio, presentations or ZIP, up to 100 MB each. Drop several files at once. Programs and scripts are refused.')}</DialogDescription>
        <form onSubmit={submit} noValidate className="space-y-5">
          <div role="radiogroup" aria-label={t('What to add')} className="inline-flex gap-1 rounded-xl border border-border bg-background/60 p-1">
            {(['file', 'link'] as const).map((k) => (
              <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)} className={cn('rounded-lg px-3 py-1.5 text-sm font-medium', kind === k ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted')}>
                {k === 'file' ? t('Upload files') : t('Add a link (YouTube, Vimeo, Drive…)')}
              </button>
            ))}
          </div>
          {kind === 'link' ? (
            <Field id="org-upload-url" label={t('Link address *')} hint={t('Large videos and files kept elsewhere: clients open them from the link.')} error={errors.url}>
              <Input type="url" inputMode="url" placeholder="https://" value={url} onChange={(e) => setUrl(e.target.value)} />
            </Field>
          ) : (
            <div className="space-y-3">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  add(e.dataTransfer.files, meta);
                }}
                className={cn('rounded-2xl border-2 border-dashed p-5 text-center transition', dragging ? 'border-primary bg-primary/10' : errors.file ? 'border-critical/60' : 'border-border bg-background/60')}
              >
                <input ref={input} type="file" multiple className="sr-only" id="org-upload-file" onChange={(e) => {
                  add(e.target.files, meta);
                  e.target.value = '';
                }} aria-describedby={errors.file ? 'org-upload-file-error' : undefined} />
                <label htmlFor="org-upload-file" className="flex cursor-pointer flex-col items-center gap-2">
                  <span className="inline-flex size-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                    <UploadCloud className="size-6" aria-hidden />
                  </span>
                  <span className="font-medium">{files.length ? t('Drop more files here or choose them') : t('Drop files here or choose them')}</span>
                  <span className="text-xs text-muted-foreground">{t('The file stays private to your organization until you share it.')}</span>
                </label>
                {errors.file && (
                  <p id="org-upload-file-error" role="alert" className="mt-2 text-xs text-critical">
                    {errors.file}
                  </p>
                )}
              </div>
              {files.length > 0 && (
                <ul className="space-y-2" aria-label={t('Files to upload')}>
                  {files.map((f, i) => (
                    <li key={f.key} className={cn('flex flex-wrap items-center gap-2 rounded-xl border p-2.5', f.state === 'failed' ? 'border-critical/50 bg-critical/5' : f.state === 'done' ? 'border-emerald-500/40 bg-emerald-500/5' : 'border-border bg-background/60')}>
                      <FileTypeIcon contentType={f.file.type} fileName={f.file.name} size="sm" />
                      <div className="min-w-0 flex-1 basis-48">
                        {many ? (
                          <Input aria-label={t('Title of file {n}', { n: i + 1 })} value={f.title} maxLength={200} disabled={f.state === 'done' || busy} onChange={(e) => setFile(f.key, { title: e.target.value })} className="h-8" />
                        ) : (
                          <p className="truncate text-sm font-medium">{f.file.name}</p>
                        )}
                        <p className="mt-0.5 truncate text-xs text-muted-foreground">
                          {many && `${f.file.name} · `}
                          {formatSize(f.file.size)}
                          {f.state === 'uploading' && ` · ${t('Uploading…')}`}
                          {f.state === 'done' && ` · ${t('Uploaded')}`}
                        </p>
                        {f.error && <p className="text-xs text-critical">{f.error}</p>}
                      </div>
                      {many && (
                        <div className="w-44">
                          <CountryPicker aria-label={t('Country of file {n}', { n: i + 1 })} value={f.countryCode} onChange={(c) => setFile(f.key, { countryCode: c })} allowAdd={false} disabled={f.state === 'done' || busy} />
                        </div>
                      )}
                      {f.state !== 'done' && !busy && (
                        <button type="button" onClick={() => setFiles((cur) => cur.filter((x) => x.key !== f.key))} aria-label={t('Remove {name}', { name: f.file.name })} className="rounded p-1 hover:bg-muted">
                          <X className="size-4" aria-hidden />
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {many && <p className="text-xs text-muted-foreground">{t('Each file becomes its own document. Titles may repeat, for example one panel book per country.')}</p>}
            </div>
          )}
          <MetaFields value={meta} onChange={setMeta} access={access} errors={errors} idPrefix="org-upload" many={kind === 'file' && many} />
          {addLink.error && !Object.keys(errorsOf(addLink.error)).length && (
            <p role="alert" className="text-sm text-critical">
              {addLink.error.message}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2">
            {busy && many && (
              <span className="me-auto text-sm text-muted-foreground" aria-live="polite">
                {t('{done} of {count} uploaded', { done, count: files.length })}
              </span>
            )}
            <Button type="button" variant="outline" onClick={() => (done ? (onClose(), onUploaded(uploaded.current)) : onClose())} disabled={busy}>
              {done ? t('Close') : t('Cancel')}
            </Button>
            <Button type="submit" disabled={busy || addLink.isPending}>
              <UploadCloud className="size-4" aria-hidden />{' '}
              {busy || addLink.isPending ? t('Uploading…') : kind === 'link' ? t('Add link') : many ? t('Upload {count} files', { count: files.filter((f) => f.state !== 'done').length }) : t('Upload')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ───────────── One document ─────────────

type Mode = 'view' | 'edit' | 'replace';

export function DocumentDialog({ id, access, onShare, onClose }: { id: string | null; access: OrgAccess; onShare: (id: string) => void; onClose: () => void }) {
  const t = useT();
  const doc = useOrgDocument(id);
  const [mode, setMode] = React.useState<Mode>('view');
  React.useEffect(() => setMode('view'), [id]);
  const d = doc.data;
  return (
    <Dialog open={!!id} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="top-[3%] max-h-[94vh] max-w-4xl overflow-y-auto p-0">
        {doc.isPending ? (
          <div className="space-y-3 p-6" aria-busy>
            <DialogTitle className="sr-only">{t('Loading the document')}</DialogTitle>
            <div className="h-8 w-1/2 animate-pulse rounded bg-muted motion-reduce:animate-none" />
            <div className="h-72 animate-pulse rounded-2xl bg-muted motion-reduce:animate-none" />
          </div>
        ) : !d ? (
          <div className="p-6">
            <DialogTitle className="text-lg font-semibold">{t('Document not found')}</DialogTitle>
            <DialogDescription className="mt-1 text-sm text-muted-foreground">{t('It may have been deleted, or it is kept for other workspaces.')}</DialogDescription>
          </div>
        ) : mode === 'edit' ? (
          <EditDocument doc={d} access={access} onDone={() => setMode('view')} />
        ) : mode === 'replace' ? (
          <ReplaceDocument doc={d} onDone={() => setMode('view')} />
        ) : (
          <DocumentView doc={d} access={access} onEdit={() => setMode('edit')} onReplace={() => setMode('replace')} onShare={() => onShare(d.id)} onDeleted={onClose} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function DocumentView({ doc: d, access, onEdit, onReplace, onShare, onDeleted }: { doc: OrgDocumentDetail; access: OrgAccess; onEdit: () => void; onReplace: () => void; onShare: () => void; onDeleted: () => void }) {
  const t = useT();
  const { update, remove } = useOrgMutations();
  const [confirming, setConfirming] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const style = categoryStyle(d.category);
  const canApprove = access.canEdit && d.visibility === 'ALL';

  const toggleApproval = async () => {
    setError(null);
    try {
      await update.mutateAsync({ id: d.id, input: { clientShareable: !d.clientShareable } });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="grid lg:grid-cols-[1fr_20rem]">
      <div className="min-w-0 border-b border-border p-5 lg:border-b-0 lg:border-e">
        <div className="mb-4 flex items-start gap-3 pe-8">
          <FileTypeIcon contentType={d.file.contentType} fileName={d.file.fileName} size="lg" />
          <div className="min-w-0">
            <DialogTitle className="break-words text-xl font-bold leading-tight">{d.title}</DialogTitle>
            <DialogDescription className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
              <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium', TONES[style.tone])}>
                <style.icon className="size-3" aria-hidden />
                {t.maybe(d.categoryLabel)}
              </span>
              <span className="text-muted-foreground">
                {d.file.fileName} · {formatSize(d.file.sizeBytes)}
              </span>
            </DialogDescription>
          </div>
        </div>
        <Preview doc={d} />
      </div>
      <aside className="space-y-5 p-5">
        <div className="flex flex-wrap gap-2">
          <Button asChild size="sm">
            <a href={documentFileUrl(d.id)}>
              <Download className="size-4" aria-hidden /> {t('Download')}
            </a>
          </Button>
          {d.clientShareable && access.canShare && (
            <Button size="sm" variant="outline" onClick={onShare}>
              <Send className="size-4" aria-hidden /> {t('Share')}
            </Button>
          )}
          {access.canEdit && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outline" aria-label={t('More actions')}>
                  <MoreHorizontal className="size-4" aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={onEdit}>
                  <Pencil className="size-4" aria-hidden /> {t('Edit details')}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={onReplace}>
                  <RefreshCw className="size-4" aria-hidden /> {t('Replace file')}
                </DropdownMenuItem>
                {access.canDelete && (
                  <DropdownMenuItem onSelect={() => setConfirming(true)} className="text-critical focus:text-critical">
                    <Trash2 className="size-4" aria-hidden /> {t('Delete document')}
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>

        <div className={cn('rounded-xl border p-3 text-sm', d.clientShareable ? 'border-emerald-500/40 bg-emerald-500/10' : 'border-border bg-background/60')}>
          <p className="flex items-center gap-1.5 font-semibold">
            {d.clientShareable ? <CheckCircle2 className="size-4 text-emerald-600" aria-hidden /> : <ShieldCheck className="size-4 text-muted-foreground" aria-hidden />}
            {t.maybe(ORG_CLIENT_ACCESS_LABELS[d.clientAccess])}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">{t.maybe(ORG_CLIENT_ACCESS_HELP[d.clientAccess])}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {d.clientShareable
              ? d.approvedBy
                ? t('Approved by {name} on {date}', { name: d.approvedBy.name, date: formatDay((d.approvedAt ?? d.updatedAt).slice(0, 10), t.formatLocale) })
                : t('Anyone in the team can share it with a client.')
              : d.visibility === 'ALL'
                ? t('Not shared with clients until it is approved.')
                : t.maybe(ORG_DOCUMENT_VISIBILITY_LABELS[d.visibility])}
          </p>
          {canApprove && (
            <Button size="sm" variant="outline" className="mt-2 w-full" onClick={toggleApproval} disabled={update.isPending}>
              {d.clientShareable ? t('Withdraw from clients') : t('Approve for clients')}
            </Button>
          )}
        </div>

        <dl className="grid grid-cols-2 gap-3 text-sm">
          <Meta label={t('Folder')}>{d.folderPath.map((x) => t.maybe(x)).join(' › ')}</Meta>
          <Meta label={t('Country')}>{d.countryCode ? <CountryFlag code={d.countryCode} withName /> : null}</Meta>
          <Meta label={t('Expiry')}>{d.expiryDate ? <ExpiryBadge expiry={d.expiry} daysLeft={d.daysLeft} expiryDate={d.expiryDate} /> : t('Does not expire')}</Meta>
          <Meta label={t('Issue date')}>{d.issueDate && formatDay(d.issueDate, t.formatLocale)}</Meta>
          <Meta label={t('Issued by')}>{d.issuer}</Meta>
          <Meta label={t('Reference')}>{d.referenceNumber}</Meta>
          <Meta label={t('Who can see it')}>{t.maybe(ORG_DOCUMENT_VISIBILITY_LABELS[d.visibility])}</Meta>
          <Meta label={t('Last updated')}>{formatWhen(d.updatedAt, t.formatLocale)}</Meta>
          <Meta label={t('Uploaded')}>{d.createdBy ? t('{date} by {name}', { date: formatDay(d.createdAt.slice(0, 10), t.formatLocale), name: d.createdBy.name }) : formatDay(d.createdAt.slice(0, 10), t.formatLocale)}</Meta>
        </dl>
        {d.description && <p className="whitespace-pre-line text-sm text-muted-foreground">{d.description}</p>}
        {d.tags.length > 0 && (
          <ul className="flex flex-wrap gap-1.5" aria-label={t('Tags')}>
            {d.tags.map((tag) => (
              <li key={tag} className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium">
                {tag}
              </li>
            ))}
          </ul>
        )}

        <section aria-labelledby="org-doc-versions">
          <h3 id="org-doc-versions" className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
            <History className="size-4" aria-hidden /> {t('Version history')}
          </h3>
          <ol className="space-y-1.5">
            {d.versions.map((v) => (
              <li key={v.id} className="flex items-center gap-2 rounded-lg border border-border bg-background/60 px-2.5 py-2 text-xs">
                <span className={cn('inline-flex h-6 min-w-6 items-center justify-center rounded-md px-1 font-bold', v.version === d.file.version ? 'bg-primary text-primary-foreground' : 'bg-muted')}>v{v.version}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{v.fileName}</span>
                  <span className="block text-muted-foreground">
                    {formatWhen(v.createdAt, t.formatLocale)}
                    {v.uploadedBy && ` · ${v.uploadedBy.name}`}
                  </span>
                  {v.note && <span className="block text-muted-foreground">“{v.note}”</span>}
                </span>
                <a href={documentFileUrl(d.id, { version: v.version })} className="inline-flex size-7 items-center justify-center rounded-md hover:bg-muted" aria-label={t('Download version {n}', { n: v.version })} title={t('Download version {n}', { n: v.version })}>
                  <Download className="size-3.5" aria-hidden />
                </a>
              </li>
            ))}
          </ol>
        </section>
        {(error || remove.error) && (
          <p role="alert" className="text-sm text-critical">
            {error ?? remove.error?.message}
          </p>
        )}
      </aside>
      <ConfirmDeletionDialog
        open={confirming}
        title={t('Delete this document?')}
        description={t('“{title}” and all {count} versions of its file will be deleted for every workspace. Client links stop showing it.', { title: d.title, count: d.versionCount })}
        onCancel={() => setConfirming(false)}
        onConfirmed={async (pass) => {
          setConfirming(false);
          try {
            await remove.mutateAsync({ id: d.id, pass });
            onDeleted();
          } catch {
            // Shown above from remove.error.
          }
        }}
      />
    </div>
  );
}

function Meta({ label, children }: { label: string; children: React.ReactNode }) {
  if (children === null || children === undefined || children === '') return null;
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 break-words font-medium">{children}</dd>
    </div>
  );
}

/** The file in the page when the browser can show it: PDFs and text in a frame, images as they are. */
function Preview({ doc: d }: { doc: OrgDocumentDetail }) {
  const t = useT();
  const url = documentFileUrl(d.id, { version: d.file.version, inline: true });
  if (!d.file.previewable)
    return (
      <div className="flex h-72 flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-border bg-background/60 p-6 text-center">
        <FileTypeIcon contentType={d.file.contentType} fileName={d.file.fileName} size="lg" />
        <p className="text-sm text-muted-foreground">{t('This kind of file cannot be shown here. Download it to open it.')}</p>
        <Button asChild size="sm" variant="outline">
          <a href={documentFileUrl(d.id)}>
            <Download className="size-4" aria-hidden /> {t('Download')}
          </a>
        </Button>
      </div>
    );
  if (d.file.contentType.startsWith('image/'))
    return (
      <div className="flex max-h-[70vh] min-h-72 items-center justify-center overflow-auto rounded-2xl border border-border bg-[repeating-conic-gradient(hsl(var(--muted))_0%_25%,transparent_0%_50%)] bg-[length:20px_20px] p-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={url} alt={t('Preview of {title}', { title: d.title })} className="max-h-[66vh] max-w-full rounded-lg object-contain shadow" />
      </div>
    );
  return <iframe src={url} title={t('Preview of {title}', { title: d.title })} className="h-[70vh] min-h-72 w-full rounded-2xl border border-border bg-white" />;
}

function EditDocument({ doc, access, onDone }: { doc: OrgDocumentDetail; access: OrgAccess; onDone: () => void }) {
  const t = useT();
  const { update } = useOrgMutations();
  const [meta, setMeta] = React.useState<MetaForm>(() => metaOf(doc));
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!meta.title.trim()) return setErrors({ title: t('Give the document a title') });
    try {
      await update.mutateAsync({ id: doc.id, input: toMeta(meta) });
      onDone();
    } catch (err) {
      setErrors(errorsOf(err));
    }
  };
  return (
    <form onSubmit={submit} noValidate className="space-y-5 p-6">
      <div>
        <DialogTitle className="text-lg font-semibold">{t('Edit document details')}</DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">{t('The file stays the same. Use Replace file to upload a new version.')}</DialogDescription>
      </div>
      <MetaFields value={meta} onChange={setMeta} access={access} errors={errors} idPrefix="org-edit" />
      {update.error && !Object.keys(errorsOf(update.error)).length && (
        <p role="alert" className="text-sm text-critical">
          {update.error.message}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onDone}>
          {t('Cancel')}
        </Button>
        <Button type="submit" disabled={update.isPending}>
          {update.isPending ? t('Saving…') : t('Save changes')}
        </Button>
      </div>
    </form>
  );
}

function ReplaceDocument({ doc, onDone }: { doc: OrgDocumentDetail; onDone: () => void }) {
  const t = useT();
  const { replace } = useOrgMutations();
  const [file, setFile] = React.useState<File | null>(null);
  const [note, setNote] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) return setError(t('Choose a file to upload.'));
    if (file.size > ORG_DOCUMENT_MAX_BYTES) return setError(t('Files can be up to 15 MB.'));
    setError(null);
    try {
      await replace.mutateAsync({ id: doc.id, file, note: note.trim() || undefined });
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };
  return (
    <form onSubmit={submit} noValidate className="space-y-5 p-6">
      <div>
        <DialogTitle className="text-lg font-semibold">{t('Replace “{title}”', { title: doc.title })}</DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">{t('The new file becomes version {n}. Earlier versions stay in the history.', { n: doc.file.version + 1 })}</DialogDescription>
      </div>
      <Field id="org-replace-file" label={t('New file')} error={error ?? undefined}>
        <Input type="file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      </Field>
      {file && (
        <div className="flex items-center gap-3 rounded-xl border border-border bg-background/60 p-3">
          <FileTypeIcon contentType={file.type} fileName={file.name} size="sm" />
          <span className="min-w-0 flex-1 truncate text-sm font-medium">{file.name}</span>
          <span className="text-xs text-muted-foreground">{formatSize(file.size)}</span>
          <button type="button" onClick={() => setFile(null)} aria-label={t('Remove')} className="rounded p-1 hover:bg-muted">
            <X className="size-4" aria-hidden />
          </button>
        </div>
      )}
      <Field id="org-replace-note" label={t('What changed (optional)')}>
        <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder={t('For example, Renewed for 2027')} />
      </Field>
      <p className="text-xs text-muted-foreground">{t('If the renewed document has a new expiry date, edit the details after replacing it.')}</p>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onDone}>
          {t('Cancel')}
        </Button>
        <Button type="submit" disabled={replace.isPending}>
          <RefreshCw className="size-4" aria-hidden /> {replace.isPending ? t('Uploading…') : t('Replace file')}
        </Button>
      </div>
    </form>
  );
}
