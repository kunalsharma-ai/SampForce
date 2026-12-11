'use client';

import { MS_EXPORT_COLUMNS, MS_EXPORT_DEFAULT, MS_SEGMENT_KINDS, MS_UNCLASSIFIED, type MsEligibility, type MsExportColumn, type MsFilter, type MsGroupRow, type MsSegmentKind } from '@dealflow/types';
import { Badge, Button, cn, Dialog, DialogContent, DialogDescription, DialogTitle, Field, Input } from '@dealflow/ui';
import { Bookmark, Check, Download, FileSpreadsheet, FileText, Megaphone, Sheet } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import * as React from 'react';
import { AnimatedNumber } from '@/components/command-center/animated-number';
import { Textarea } from '@/components/crm/select';
import { ApiError } from '@/lib/api';
import { formatKpi } from '@/lib/format';
import { type MessageKey, useT } from '@/lib/i18n';
import { CAMPAIGN_CREATE_URL, exportSphere, filterParams, handOffToCampaigns, useSegmentMutations, useSphereAudience, useSphereContacts } from '@/lib/market-sphere';
import { useCan } from '@/lib/session';

export const fmt = (n: number) => formatKpi(n, 'number', 'USD');

/** Accent colours that rotate across cards, so neighbouring cards differ. */
export const ACCENTS = ['#22d3ee', '#a78bfa', '#34d399', '#f59e0b', '#f472b6', '#60a5fa', '#fb7185', '#2dd4bf'];
export const accentOf = (name: string) => ACCENTS[[...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % ACCENTS.length]!;

/** A dashboard number that opens its list. */
export function StatCard({ icon: Icon, label, value, href, accent, hint }: { icon: React.ComponentType<{ className?: string }>; label: string; value: number; href: string; accent: string; hint?: string }) {
  return (
    <Link href={href} className="ms-tilt group relative block overflow-hidden rounded-xl border border-border bg-surface p-4 outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <span aria-hidden className="absolute inset-x-0 top-0 h-0.5" style={{ background: `linear-gradient(90deg, transparent, ${accent}, transparent)` }} />
      <span aria-hidden className="absolute -end-6 -top-6 size-20 rounded-full opacity-20 blur-2xl" style={{ background: accent }} />
      <div className="relative flex items-start justify-between gap-2">
        <p className="text-xs font-medium leading-snug text-muted-foreground">{label}</p>
        <span className="grid size-8 shrink-0 place-items-center rounded-lg" style={{ background: `${accent}22`, color: accent }}>
          <Icon className="size-4" />
        </span>
      </div>
      <p className="relative mt-2 text-2xl font-semibold tabular-nums tracking-tight">
        <AnimatedNumber value={value} format={fmt} />
      </p>
      {hint && <p className="relative mt-0.5 truncate text-xs text-muted-foreground">{hint}</p>}
    </Link>
  );
}

/** One value of a level as a card: counts, how many can be emailed, open it or tick it to combine with others. */
export function LevelCard({ row, max, selected, onOpen, onToggle, nextLabel }: { row: MsGroupRow; max: number; selected: boolean; onOpen: () => void; onToggle: () => void; nextLabel: string | null }) {
  const t = useT();
  const accent = row.name === MS_UNCLASSIFIED ? '#94a3b8' : accentOf(row.name);
  const share = max ? Math.max(4, Math.round((row.contacts / max) * 100)) : 0;
  const name = row.name === MS_UNCLASSIFIED ? t('Unclassified') : row.name;
  return (
    <li className={cn('ms-tilt relative flex min-w-0 flex-col overflow-hidden rounded-xl border bg-surface', selected ? 'border-primary ring-1 ring-primary' : 'border-border')}>
      <span aria-hidden className="absolute inset-y-0 start-0 w-1" style={{ background: accent }} />
      <div className="flex items-start gap-2 p-4 ps-5">
        <button type="button" onClick={onOpen} className="min-w-0 flex-1 text-start outline-none after:absolute after:inset-0 after:content-[''] focus-visible:after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-ring">
          <span className="line-clamp-2 break-words font-semibold leading-snug">{name}</span>
          <span className="sr-only">{nextLabel ? `, ${nextLabel}` : ''}</span>
        </button>
        <label className="relative z-10 flex shrink-0 cursor-pointer items-center" title={t('Combine with others')}>
          <input type="checkbox" checked={selected} onChange={onToggle} className="size-4 accent-[hsl(var(--primary))]" aria-label={t('Select {name}', { name })} />
        </label>
      </div>
      <div className="mt-auto space-y-2 px-4 pb-4 ps-5">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-2xl font-semibold tabular-nums">{fmt(row.contacts)}</span>
          <span className="text-xs text-muted-foreground">{t('contacts')}</span>
        </div>
        <div className="ms-bar h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
          <span className="block h-full rounded-full" style={{ width: `${share}%`, background: accent }} />
        </div>
        <dl className="grid grid-cols-3 gap-1 text-[11px] leading-tight text-muted-foreground">
          <div className="min-w-0">
            <dt className="truncate">{t('Companies')}</dt>
            <dd className="font-medium tabular-nums text-foreground">{fmt(row.companies)}</dd>
          </div>
          <div className="min-w-0">
            <dt className="truncate">{t('Designations')}</dt>
            <dd className="font-medium tabular-nums text-foreground">{fmt(row.titles)}</dd>
          </div>
          <div className="min-w-0">
            <dt className="truncate">{t('Can email')}</dt>
            <dd className="font-medium tabular-nums text-success">{fmt(row.eligible)}</dd>
          </div>
        </dl>
        {!row.listed && row.name !== MS_UNCLASSIFIED && (
          <Badge tone="warning" className="relative z-10">
            {t('Not in Master Data')}
          </Badge>
        )}
      </div>
    </li>
  );
}

/** A clickable horizontal bar list: readable labels, values beside the bars, each row opens its records. */
export function BarList({ rows, onPick, label, limit = 10 }: { rows: { name: string; value: number; hint?: string }[]; onPick: (name: string) => void; label: string; limit?: number }) {
  const t = useT();
  const shown = rows.slice(0, limit);
  const max = Math.max(1, ...shown.map((r) => r.value));
  if (!shown.length) return <p className="py-6 text-center text-sm text-muted-foreground">{t('Nothing to show yet.')}</p>;
  return (
    <ul aria-label={label} className="space-y-1.5">
      {shown.map((r) => (
        <li key={r.name}>
          <button type="button" onClick={() => onPick(r.name)} className="group grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-md px-2 py-1.5 text-start hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <span className="truncate text-sm">{r.name === MS_UNCLASSIFIED ? t('Unclassified') : r.name}</span>
            <span className="text-sm font-semibold tabular-nums">{fmt(r.value)}</span>
            <span className="ms-bar col-span-2 h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
              <span className="block h-full rounded-full" style={{ width: `${Math.max(3, (r.value / max) * 100)}%`, background: r.name === MS_UNCLASSIFIED ? '#94a3b8' : accentOf(r.name) }} />
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Who can be emailed in a campaign, and why the others cannot. */
export function EligibilityStrip({ e, className }: { e: MsEligibility; className?: string }) {
  const t = useT();
  const items: [MessageKey, number, string][] = [
    ['Matching contacts', e.total, 'text-foreground'],
    ['With email', e.withEmail, 'text-foreground'],
    ['Campaign-eligible', e.eligible, 'text-success'],
    ['No or invalid email', e.missing + e.invalid, 'text-warning'],
    ['Suppressed or opted out', e.suppressed + e.optedOut, 'text-critical'],
    ['Duplicates', e.duplicates, 'text-muted-foreground'],
  ];
  return (
    <dl className={cn('grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6', className)}>
      {items.map(([label, n, tone]) => (
        <div key={label} className="min-w-0 rounded-lg border border-border bg-muted/30 px-3 py-2">
          <dt className="truncate text-[11px] text-muted-foreground">{t(label)}</dt>
          <dd className={cn('text-lg font-semibold tabular-nums', tone)}>{fmt(n)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Export, save as a segment and start a campaign, for a filter (or the people ticked in it). */
export function SphereActions({ filter, label, compact }: { filter: MsFilter; label: string; compact?: boolean }) {
  const t = useT();
  const [open, setOpen] = React.useState<'export' | 'segment' | 'campaign' | null>(null);
  const canExport = useCan('data:export');
  return (
    <div className="flex flex-wrap gap-2">
      {canExport && (
        <Button type="button" variant="outline" size={compact ? 'sm' : 'default'} onClick={() => setOpen('export')}>
          <Download aria-hidden /> {t('Download')}
        </Button>
      )}
      <Button type="button" variant="outline" size={compact ? 'sm' : 'default'} onClick={() => setOpen('segment')}>
        <Bookmark aria-hidden /> {t('Save segment')}
      </Button>
      <Button type="button" size={compact ? 'sm' : 'default'} onClick={() => setOpen('campaign')}>
        <Megaphone aria-hidden /> {t('Create campaign')}
      </Button>
      {open === 'export' && <ExportDialog filter={filter} label={label} onClose={() => setOpen(null)} />}
      {open === 'segment' && <SegmentDialog filter={filter} label={label} onClose={() => setOpen(null)} />}
      {open === 'campaign' && <CampaignDialog filter={filter} label={label} onClose={() => setOpen(null)} />}
    </div>
  );
}

const COLUMN_LABELS: Record<MsExportColumn, MessageKey> = {
  name: 'Employee name',
  company: 'Company',
  industry: 'Industry',
  department: 'Department',
  title: 'Designation',
  jobTitle: 'As typed on the record',
  email: 'Email',
  phone: 'Phone',
  country: 'Country',
  state: 'State',
  city: 'City',
  website: 'Company website',
  owner: 'Contact owner',
  status: 'Contact status',
  emailStatus: 'Email status',
  eligibility: 'Campaign eligibility',
  remarks: 'Remarks',
  updatedAt: 'Last updated',
};

function SphereDialog({ title, description, children, onClose }: { title: string; description?: string; children: React.ReactNode; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="top-[4dvh] flex max-h-[92dvh] max-w-2xl translate-y-0 flex-col gap-0 p-0">
        <div className="border-b border-border p-5 pb-3">
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription className="mt-1">{description}</DialogDescription>}
        </div>
        {children}
      </DialogContent>
    </Dialog>
  );
}

/** Pick format and columns, see the first rows, then download exactly the filtered people. */
export function ExportDialog({ filter, label, onClose }: { filter: MsFilter; label: string; onClose: () => void }) {
  const t = useT();
  const [format, setFormat] = React.useState<'xlsx' | 'csv' | 'pdf'>('xlsx');
  const [columns, setColumns] = React.useState<MsExportColumn[]>(MS_EXPORT_DEFAULT);
  const [eligibleOnly, setEligibleOnly] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const preview = useSphereContacts(eligibleOnly ? { ...filter, eligibility: 'eligible' } : filter, { page: 1, pageSize: 10, sort: 'name', dir: 'asc' });
  const toggle = (c: MsExportColumn) => setColumns((cs) => (cs.includes(c) ? cs.filter((x) => x !== c) : MS_EXPORT_COLUMNS.filter((x) => cs.includes(x) || x === c)));
  const download = async () => {
    setBusy(true);
    setError(null);
    try {
      await exportSphere(filter, format, columns, eligibleOnly);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : t('Could not download.'));
    } finally {
      setBusy(false);
    }
  };
  const rows = preview.data?.rows.slice(0, 5) ?? [];
  const cell = (r: (typeof rows)[number], c: MsExportColumn): string =>
    ({ name: r.name, company: r.company?.name, industry: r.industries.join('; '), department: r.department, title: r.title, jobTitle: r.jobTitle, email: r.email, phone: r.phone, country: r.country, state: r.state, city: r.city, website: r.company?.website, owner: r.owner?.name, status: r.status?.name, emailStatus: r.emailStatus, eligibility: r.skip ?? '✓', remarks: r.remarks, updatedAt: r.updatedAt.slice(0, 10) })[c] ?? '';
  return (
    <SphereDialog title={t('Download {name}', { name: label })} description={t('{count} contacts match. Only they are in the file.', { count: fmt(preview.data?.total ?? 0) })} onClose={onClose}>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
        <fieldset>
          <legend className="mb-2 text-sm font-medium">{t('Format')}</legend>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                ['xlsx', 'Excel', FileSpreadsheet],
                ['csv', 'CSV', Sheet],
                ['pdf', 'PDF', FileText],
              ] as const
            ).map(([v, name, Icon]) => (
              <label key={v} className={cn('flex cursor-pointer items-center gap-2 rounded-lg border p-3 text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring', format === v ? 'border-primary bg-primary/5 font-semibold' : 'border-border')}>
                <input type="radio" name="ms-format" className="sr-only" checked={format === v} onChange={() => setFormat(v)} />
                <Icon className="size-4" aria-hidden /> {name}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="mb-2 text-sm font-medium">{t('Columns')}</legend>
          <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-3">
            {MS_EXPORT_COLUMNS.map((c) => (
              <label key={c} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={columns.includes(c)} onChange={() => toggle(c)} className="size-4" />
                {t(COLUMN_LABELS[c])}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={eligibleOnly} onChange={(e) => setEligibleOnly(e.target.checked)} className="size-4" />
          {t('Only campaign-eligible contacts')}
        </label>
        <div>
          <p className="mb-2 text-sm font-medium">{t('Preview')}</p>
          <div className="relative overflow-x-auto rounded-md border border-border">
            <table className="w-full text-xs">
              <caption className="sr-only">{t('Preview')}</caption>
              <thead className="bg-muted/50">
                <tr>
                  {columns.map((c) => (
                    <th key={c} scope="col" className="whitespace-nowrap px-2 py-1.5 text-start font-medium">
                      {t(COLUMN_LABELS[c])}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-t border-border">
                    {columns.map((c) => (
                      <td key={c} className="max-w-48 truncate px-2 py-1.5">
                        {cell(r, c)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        {error && (
          <p role="alert" className="text-sm text-critical">
            {error}
          </p>
        )}
      </div>
      <div className="flex justify-end gap-2 border-t border-border p-4">
        <Button type="button" variant="ghost" onClick={onClose}>
          {t('Cancel')}
        </Button>
        <Button type="button" onClick={download} disabled={busy || !columns.length || !preview.data?.total}>
          <Download aria-hidden /> {busy ? t('Preparing…') : t('Download')}
        </Button>
      </div>
    </SphereDialog>
  );
}

export function SegmentDialog({ filter, label, onClose }: { filter: MsFilter; label: string; onClose: () => void }) {
  const t = useT();
  const m = useSegmentMutations();
  const router = useRouter();
  const [name, setName] = React.useState(label);
  const [description, setDescription] = React.useState('');
  const [kind, setKind] = React.useState<MsSegmentKind>('LIVE');
  const [error, setError] = React.useState<string | null>(null);
  const { segmentId: _s, ...filters } = filter;
  const save = async () => {
    setError(null);
    try {
      await m.create.mutateAsync({ name: name.trim(), description: description.trim() || null, kind, filters });
      onClose();
      router.push('/app/market-sphere/segments');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('Could not save.'));
    }
  };
  return (
    <SphereDialog title={t('Save as a segment')} description={t('Open it again later, download it or start a campaign from it.')} onClose={onClose}>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
        <Field id="ms-seg-name" label={t('Segment name')} error={error ?? undefined}>
          <Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field id="ms-seg-desc" label={t('Description')}>
          <Textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <fieldset>
          <legend className="mb-2 text-sm font-medium">{t('Type')}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {MS_SEGMENT_KINDS.map((k) => (
              <label key={k} className={cn('flex cursor-pointer gap-2 rounded-lg border p-3 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring', kind === k ? 'border-primary bg-primary/5' : 'border-border')}>
                <input type="radio" name="ms-seg-kind" className="sr-only" checked={kind === k} onChange={() => setKind(k)} />
                {kind === k ? <Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden /> : <span className="size-4 shrink-0" />}
                <span>
                  <span className="block text-sm font-semibold">{k === 'LIVE' ? t('Dynamic (live)') : t('Static (snapshot)')}</span>
                  <span className="block text-xs text-muted-foreground">{k === 'LIVE' ? t('Updates itself as contacts are added or changed.') : t('Keeps exactly the people who match now.')}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      </div>
      <div className="flex justify-end gap-2 border-t border-border p-4">
        <Button type="button" variant="ghost" onClick={onClose}>
          {t('Cancel')}
        </Button>
        <Button type="button" onClick={save} disabled={!name.trim() || m.create.isPending}>
          <Bookmark aria-hidden /> {t('Save segment')}
        </Button>
      </div>
    </SphereDialog>
  );
}

/** Checks who can be emailed, then hands only those people to Campaigns, which sends and schedules. */
export function CampaignDialog({ filter, label, onClose }: { filter: MsFilter; label: string; onClose: () => void }) {
  const t = useT();
  const router = useRouter();
  const audience = useSphereAudience(filter, true);
  const a = audience.data;
  const go = () => {
    if (!a?.eligibleIds.length) return;
    handOffToCampaigns({ contactIds: a.eligibleIds, label, ...(filter.segmentId ? { segmentId: filter.segmentId } : {}) });
    router.push(CAMPAIGN_CREATE_URL);
  };
  return (
    <SphereDialog title={t('Create a campaign for {name}', { name: label })} description={t('Only people who can be emailed go to the campaign. Nobody is included twice.')} onClose={onClose}>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
        {!a ? (
          <p className="text-sm text-muted-foreground">{t('Checking the contacts…')}</p>
        ) : (
          <>
            <EligibilityStrip e={a} className="xl:grid-cols-3" />
            {a.capped && <p className="text-sm text-warning">{t('A campaign takes up to 5,000 people. The first 5,000 eligible ones are sent on; narrow the filter for the rest.')}</p>}
            <p className="text-sm text-muted-foreground">{t('Next, in Campaigns: name the campaign, choose a template, set batches and gaps, preview the recipients, then launch or schedule. Campaigns also leaves out people already in another running campaign.')}</p>
          </>
        )}
      </div>
      <div className="flex justify-end gap-2 border-t border-border p-4">
        <Button type="button" variant="ghost" onClick={onClose}>
          {t('Cancel')}
        </Button>
        <Button type="button" onClick={go} disabled={!a?.eligibleIds.length}>
          <Megaphone aria-hidden /> {t('Continue in Campaigns with {count}', { count: fmt(a?.eligibleIds.length ?? 0) })}
        </Button>
      </div>
    </SphereDialog>
  );
}

/** Link to the directory for a filter. */
export const directoryHref = (f: MsFilter) => {
  const q = filterParams(f).toString();
  return `/app/market-sphere/directory${q ? `?${q}` : ''}`;
};
