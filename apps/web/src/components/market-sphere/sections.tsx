'use client';

import { MS_UNCLASSIFIED, type MsFilter, type MsGroupBy, type MsGroupRow, type MsSegmentRow } from '@dealflow/types';
import { Badge, Button, cn, Dialog, DialogContent, DialogDescription, DialogTitle, Field, Input } from '@dealflow/ui';
import { Archive, ArchiveRestore, BookOpen, Building, Copy, Database, Download, Layers, Megaphone, Pencil, RefreshCw, Tag, Users, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import * as React from 'react';
import { Combobox, MultiCombobox } from '@/components/forms/combobox';
import { Textarea } from '@/components/crm/select';
import { useCrmStatuses } from '@/lib/company-crm';
import { useMembers } from '@/lib/crm';
import { relativeTime } from '@/lib/format';
import { type MessageKey, useT } from '@/lib/i18n';
import { exportSphere, filterFromParams, filterParams, useSegmentMutations, useSegments, useSphereGroups, useSphereOverview } from '@/lib/market-sphere';
import { useCan } from '@/lib/session';
import { ContactsTable } from './contacts-table';
import { CampaignDialog, directoryHref, EligibilityStrip, ExportDialog, fmt } from './sphere-parts';

function useUrlFilter(): [MsFilter, (f: MsFilter) => void] {
  const params = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const filter = React.useMemo(() => filterFromParams(new URLSearchParams(params.toString())), [params]);
  const set = (f: MsFilter) => {
    const qs = filterParams(f).toString();
    router.replace(qs ? `${path}?${qs}` : path, { scroll: false });
  };
  return [filter, set];
}

const names = (rows?: MsGroupRow[]) => (rows ?? []).filter((r) => r.name !== MS_UNCLASSIFIED).map((r) => ({ value: r.name, label: r.name, hint: fmt(r.contacts) }));

/** Contact Directory: every contact the person may see, with the advanced filters, paging and actions. */
export function SphereDirectory() {
  const t = useT();
  const [filter, setFilter] = useUrlFilter();
  const industries = useSphereGroups('industry', {});
  const departments = useSphereGroups('department', {});
  const titles = useSphereGroups('title', {});
  const companies = useSphereGroups('company', {});
  const members = useMembers();
  const statuses = useCrmStatuses('EMPLOYEE');
  const segments = useSegments();
  const [q, setQ] = React.useState(filter.q ?? '');
  React.useEffect(() => {
    const id = setTimeout(() => (q.trim() || undefined) !== filter.q && setFilter({ ...filter, q: q.trim() || undefined }), 350);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);
  const patch = (p: Partial<MsFilter>) => setFilter({ ...filter, ...p });
  const list = (v: string[]) => (v.length ? v : undefined);
  const segment = segments.data?.find((s) => s.id === filter.segmentId);
  const label = segment?.name ?? ([filter.industries, filter.departments, filter.titles].flat().filter(Boolean).join(' · ') || t('All contacts'));
  return (
    <div className="space-y-4">
      <section aria-label={t('Filters')} className="space-y-3 rounded-xl border border-border bg-surface p-4">
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          <Field id="ms-f-q" label={t('Search')}>
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Name, company, email or job title')} />
          </Field>
          <Field id="ms-f-ind" label={t('Industry')}>
            <MultiCombobox options={names(industries.data?.rows)} value={filter.industries ?? []} onChange={(v) => patch({ industries: list(v) })} itemLabel="industry" maxLength={160} placeholder={t('Any industry')} />
          </Field>
          <Field id="ms-f-dep" label={t('Department')}>
            <MultiCombobox options={names(departments.data?.rows)} value={filter.departments ?? []} onChange={(v) => patch({ departments: list(v) })} itemLabel="department" maxLength={160} placeholder={t('Any department')} />
          </Field>
          <Field id="ms-f-tit" label={t('Designation')}>
            <MultiCombobox options={names(titles.data?.rows)} value={filter.titles ?? []} onChange={(v) => patch({ titles: list(v) })} itemLabel="job title" maxLength={160} placeholder={t('Any job title')} />
          </Field>
          <Field id="ms-f-co" label={t('Company')}>
            <MultiCombobox
              options={(companies.data?.rows ?? []).filter((r) => r.companyId).map((r) => ({ value: r.companyId!, label: r.name, hint: fmt(r.contacts) }))}
              value={filter.companyIds ?? []}
              onChange={(v) => patch({ companyIds: list(v) })}
              itemLabel="company"
              maxLength={60}
              placeholder={t('Any company')}
            />
          </Field>
          <Field id="ms-f-owner" label={t('Contact owner')}>
            <MultiCombobox options={(members.data ?? []).map((m) => ({ value: m.userId, label: m.name }))} value={filter.ownerIds ?? []} onChange={(v) => patch({ ownerIds: list(v) })} itemLabel="owner" maxLength={60} placeholder={t('Anyone')} />
          </Field>
          <Field id="ms-f-country" label={t('Country')}>
            <MultiCombobox creatable value={filter.countries ?? []} onChange={(v) => patch({ countries: list(v) })} itemLabel="country" placeholder={t('Type a country code, e.g. IN')} />
          </Field>
          <Field id="ms-f-state" label={t('State')}>
            <MultiCombobox creatable value={filter.states ?? []} onChange={(v) => patch({ states: list(v) })} itemLabel="state" maxLength={120} placeholder={t('Type a state')} />
          </Field>
          <Field id="ms-f-city" label={t('City')}>
            <MultiCombobox creatable value={filter.cities ?? []} onChange={(v) => patch({ cities: list(v) })} itemLabel="city" maxLength={120} placeholder={t('Type a city')} />
          </Field>
          <Field id="ms-f-email" label={t('Email')}>
            <select value={filter.email ?? 'any'} onChange={(e) => patch({ email: e.target.value === 'any' ? undefined : (e.target.value as MsFilter['email']) })} className="h-10 w-full rounded-md border border-input bg-surface px-3 text-sm">
              <option value="any">{t('Any')}</option>
              <option value="with">{t('Has an email')}</option>
              <option value="missing">{t('No email')}</option>
            </select>
          </Field>
          <Field id="ms-f-elig" label={t('Campaign eligibility')}>
            <select value={filter.eligibility ?? 'any'} onChange={(e) => patch({ eligibility: e.target.value === 'any' ? undefined : (e.target.value as MsFilter['eligibility']) })} className="h-10 w-full rounded-md border border-input bg-surface px-3 text-sm">
              <option value="any">{t('Any')}</option>
              <option value="eligible">{t('Eligible')}</option>
              <option value="not_eligible">{t('Not eligible')}</option>
              <option value="suppressed">{t('Suppressed')}</option>
              <option value="opted_out">{t('Opted out')}</option>
              <option value="invalid">{t('Invalid email')}</option>
              <option value="duplicate">{t('Duplicate')}</option>
            </select>
          </Field>
          <Field id="ms-f-status" label={t('Contact status')}>
            <select value={filter.statusIds?.[0] ?? ''} onChange={(e) => patch({ statusIds: e.target.value ? [e.target.value] : undefined })} className="h-10 w-full rounded-md border border-input bg-surface px-3 text-sm">
              <option value="">{t('Any')}</option>
              {(statuses.data ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {t.maybe(s.name)}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {segment && (
            <Badge tone="primary">
              {t('Segment')}: {segment.name}
            </Badge>
          )}
          <span>{t('Within a level: any of the chosen (OR). Across levels: all must match (AND).')}</span>
          <Button type="button" variant="ghost" size="sm" className="ms-auto" onClick={() => (setQ(''), setFilter({}))}>
            <X aria-hidden /> {t('Clear all')}
          </Button>
        </div>
      </section>
      <ContactsTable filter={filter} label={label} />
    </div>
  );
}

/** Saved Segments: open, edit, download, campaign, duplicate, refresh (snapshots) and archive. */
export function SphereSegments() {
  const t = useT();
  const [archived, setArchived] = React.useState(false);
  const segments = useSegments(archived);
  const m = useSegmentMutations();
  const [editing, setEditing] = React.useState<MsSegmentRow | null>(null);
  const [action, setAction] = React.useState<{ kind: 'export' | 'campaign'; s: MsSegmentRow } | null>(null);
  const canExport = useCan('data:export');
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{t('Dynamic segments follow their filter as contacts change; static segments keep the people they had when saved.')}</p>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-4" checked={archived} onChange={(e) => setArchived(e.target.checked)} />
          {t('Show archived')}
        </label>
      </div>
      <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {(segments.data ?? []).map((s) => (
          <li key={s.id} className="ms-tilt flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-surface p-4">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h2 className="break-words font-semibold leading-snug">{s.name}</h2>
                {s.description && <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{s.description}</p>}
              </div>
              <Badge tone={s.kind === 'LIVE' ? 'success' : 'accent'} className="shrink-0">
                {s.kind === 'LIVE' ? t('Dynamic') : t('Static')}
              </Badge>
            </div>
            <dl className="grid grid-cols-2 gap-2 text-sm">
              <div>
                <dt className="text-xs text-muted-foreground">{t('Contacts')}</dt>
                <dd className="text-xl font-semibold tabular-nums">{fmt(s.contacts)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">{t('Campaign-eligible')}</dt>
                <dd className="text-xl font-semibold tabular-nums text-success">{fmt(s.eligible)}</dd>
              </div>
            </dl>
            <FilterChips f={s.filters} />
            <p className="text-[11px] text-muted-foreground">
              {t('By {name}, {when}', { name: s.createdBy?.name ?? '—', when: relativeTime(s.createdAt) })} · {s.kind === 'SNAPSHOT' ? t('Taken {when}', { when: relativeTime(s.refreshedAt) }) : t('Counted just now')}
            </p>
            <div className="mt-auto flex flex-wrap gap-1.5">
              <Button asChild size="sm">
                <Link href={directoryHref({ segmentId: s.id })}>{t('Open')}</Link>
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={() => setAction({ kind: 'campaign', s })}>
                <Megaphone aria-hidden /> {t('Campaign')}
              </Button>
              {canExport && (
                <Button type="button" size="sm" variant="outline" onClick={() => setAction({ kind: 'export', s })} aria-label={t('Download {name}', { name: s.name })}>
                  <Download aria-hidden />
                </Button>
              )}
              <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(s)} aria-label={t('Edit {name}', { name: s.name })}>
                <Pencil aria-hidden />
              </Button>
              {s.kind === 'SNAPSHOT' && (
                <Button type="button" size="sm" variant="ghost" onClick={() => m.update.mutate({ id: s.id, input: { refresh: true } })} aria-label={t('Take {name} again now', { name: s.name })}>
                  <RefreshCw aria-hidden />
                </Button>
              )}
              <Button type="button" size="sm" variant="ghost" onClick={() => m.duplicate.mutate(s.id)} aria-label={t('Duplicate {name}', { name: s.name })}>
                <Copy aria-hidden />
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => m.update.mutate({ id: s.id, input: { archived: !s.archived } })} aria-label={s.archived ? t('Restore {name}', { name: s.name }) : t('Archive {name}', { name: s.name })}>
                {s.archived ? <ArchiveRestore aria-hidden /> : <Archive aria-hidden />}
              </Button>
            </div>
          </li>
        ))}
        {segments.data && !segments.data.length && (
          <li className="col-span-full rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
            {archived ? t('No archived segments.') : t('No segments yet. In any explorer or the directory, choose Save segment.')}
          </li>
        )}
      </ul>
      {editing && <EditSegment s={editing} onClose={() => setEditing(null)} />}
      {action?.kind === 'export' && <ExportDialog filter={{ segmentId: action.s.id }} label={action.s.name} onClose={() => setAction(null)} />}
      {action?.kind === 'campaign' && <CampaignDialog filter={{ segmentId: action.s.id }} label={action.s.name} onClose={() => setAction(null)} />}
    </div>
  );
}

function FilterChips({ f }: { f: MsFilter }) {
  const t = useT();
  const parts: [MessageKey, string | undefined][] = [
    ['Industry', f.industries?.join(' / ')],
    ['Department', f.departments?.join(' / ')],
    ['Designation', f.titles?.join(' / ')],
    ['Companies', f.companyIds?.length ? String(f.companyIds.length) : undefined],
    ['Country', f.countries?.join(' / ')],
    ['City', f.cities?.join(' / ')],
    ['Search', f.q],
  ];
  const shown = parts.filter(([, v]) => v);
  if (!shown.length) return <p className="text-xs text-muted-foreground">{t('All contacts')}</p>;
  return (
    <ul className="flex flex-wrap gap-1">
      {shown.map(([k, v]) => (
        <li key={k} className="max-w-full truncate rounded-full bg-muted px-2 py-0.5 text-[11px]">
          {t(k)}: {v}
        </li>
      ))}
    </ul>
  );
}

function EditSegment({ s, onClose }: { s: MsSegmentRow; onClose: () => void }) {
  const t = useT();
  const m = useSegmentMutations();
  const [name, setName] = React.useState(s.name);
  const [description, setDescription] = React.useState(s.description ?? '');
  const [kind, setKind] = React.useState(s.kind);
  const save = async () => {
    await m.update.mutateAsync({ id: s.id, input: { name: name.trim(), description: description.trim() || null, kind } });
    onClose();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogTitle>{t('Edit {name}', { name: s.name })}</DialogTitle>
        <DialogDescription>{t('To change the filter, open the segment, change it and save it as a new segment.')}</DialogDescription>
        <div className="space-y-3">
          <Field id="ms-edit-name" label={t('Segment name')}>
            <Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field id="ms-edit-desc" label={t('Description')}>
            <Textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
          </Field>
          <Field id="ms-edit-kind" label={t('Type')}>
            <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} className="h-10 w-full rounded-md border border-input bg-surface px-3 text-sm">
              <option value="LIVE">{t('Dynamic (live)')}</option>
              <option value="SNAPSHOT">{t('Static (snapshot)')}</option>
            </select>
          </Field>
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button type="button" onClick={save} disabled={!name.trim() || m.update.isPending}>
            {t('Save')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Campaign Targeting: quick ways to pick an audience, each checked and handed to Campaigns. */
export function SphereTargeting() {
  const t = useT();
  const industries = useSphereGroups('industry', {});
  const departments = useSphereGroups('department', {});
  const titles = useSphereGroups('title', {});
  const companies = useSphereGroups('company', {});
  const segments = useSegments();
  const [f, setF] = React.useState<MsFilter>({});
  const [open, setOpen] = React.useState(false);
  const preview = useSphereGroups('company', f);
  const opts = (rows?: MsGroupRow[]) => (rows ?? []).filter((r) => r.name !== MS_UNCLASSIFIED).map((r) => ({ value: r.name, label: r.name, hint: fmt(r.eligible) }));
  const label = [f.industries, f.departments, f.titles].flat().filter(Boolean).join(' · ') || (f.segmentId ? (segments.data?.find((s) => s.id === f.segmentId)?.name ?? '') : t('All contacts'));
  const quick: { icon: React.ComponentType<{ className?: string }>; title: MessageKey; text: MessageKey }[] = [
    { icon: Building, title: 'Target an entire industry', text: 'Pick one or more industries below.' },
    { icon: Layers, title: 'Target a department', text: 'Pick departments, alone or within industries.' },
    { icon: Tag, title: 'Target job titles', text: 'Pick one or several job titles.' },
    { icon: Users, title: 'Target chosen companies', text: 'Pick the companies whose people you want.' },
    { icon: BookOpen, title: 'Target a saved segment', text: 'Start from a segment you saved.' },
  ];
  return (
    <div className="space-y-4">
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {quick.map((q) => (
          <li key={q.title} className="rounded-xl border border-border bg-surface p-3">
            <q.icon className="mb-2 size-5 text-primary" aria-hidden />
            <p className="text-sm font-semibold">{t(q.title)}</p>
            <p className="text-xs text-muted-foreground">{t(q.text)}</p>
          </li>
        ))}
      </ul>
      <section aria-label={t('Audience')} className="grid gap-3 rounded-xl border border-border bg-surface p-4 md:grid-cols-2 xl:grid-cols-3">
        <Field id="ms-t-ind" label={t('Industries')}>
          <MultiCombobox options={opts(industries.data?.rows)} value={f.industries ?? []} onChange={(v) => setF({ ...f, industries: v.length ? v : undefined })} itemLabel="industry" maxLength={160} placeholder={t('Any industry')} />
        </Field>
        <Field id="ms-t-dep" label={t('Departments')}>
          <MultiCombobox options={opts(departments.data?.rows)} value={f.departments ?? []} onChange={(v) => setF({ ...f, departments: v.length ? v : undefined })} itemLabel="department" maxLength={160} placeholder={t('Any department')} />
        </Field>
        <Field id="ms-t-tit" label={t('Designations')}>
          <MultiCombobox options={opts(titles.data?.rows)} value={f.titles ?? []} onChange={(v) => setF({ ...f, titles: v.length ? v : undefined })} itemLabel="job title" maxLength={160} placeholder={t('Any job title')} />
        </Field>
        <Field id="ms-t-co" label={t('Companies')}>
          <MultiCombobox
            options={(companies.data?.rows ?? []).filter((r) => r.companyId).map((r) => ({ value: r.companyId!, label: r.name, hint: fmt(r.eligible) }))}
            value={f.companyIds ?? []}
            onChange={(v) => setF({ ...f, companyIds: v.length ? v : undefined })}
            itemLabel="company"
            maxLength={60}
            placeholder={t('Any company')}
          />
        </Field>
        <Field id="ms-t-seg" label={t('Saved segment')}>
          <Combobox options={(segments.data ?? []).map((s) => ({ value: s.id, label: s.name, hint: fmt(s.eligible) }))} value={f.segmentId ?? ''} onChange={(v) => setF({ ...f, segmentId: v || undefined })} placeholder={t('None')} />
        </Field>
        <div className="flex items-end">
          <Button type="button" className="w-full" onClick={() => setOpen(true)} disabled={!preview.data?.summary.eligible}>
            <Megaphone aria-hidden /> {t('Check and create campaign')}
          </Button>
        </div>
        {preview.data && <EligibilityStrip e={preview.data.summary} className="md:col-span-2 xl:col-span-3" />}
      </section>
      {open && <CampaignDialog filter={f} label={label} onClose={() => setOpen(false)} />}
    </div>
  );
}

const REPORTS: { by: MsGroupBy; title: MessageKey }[] = [
  { by: 'industry', title: 'Contacts by industry' },
  { by: 'department', title: 'Contacts by department' },
  { by: 'title', title: 'Contacts by job title' },
  { by: 'company', title: 'Contacts by company' },
];

/** Market Intelligence Reports: the levels as tables with email availability and eligibility, for a date range. */
export function SphereReports() {
  const t = useT();
  const [filter, setFilter] = useUrlFilter();
  const [by, setBy] = React.useState<MsGroupBy>('industry');
  const groups = useSphereGroups(by, filter);
  const rows = groups.data?.rows ?? [];
  const canExport = useCan('data:export');
  const [exportOpen, setExportOpen] = React.useState(false);
  const csv = () => {
    const head = [t('Name'), t('Contacts'), t('Companies'), t('Departments'), t('Designations'), t('With email'), t('Email availability'), t('Campaign-eligible')];
    const body = rows.map((r) => [r.name, r.contacts, r.companies, r.departments, r.titles, r.withEmail, r.contacts ? `${Math.round((r.withEmail / r.contacts) * 100)}%` : '', r.eligible]);
    const text = '﻿' + [head, ...body].map((l) => l.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `marketsphere-${by}-report.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <div className="space-y-4">
      <section aria-label={t('Filters')} className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-surface p-4">
        <Field id="ms-r-from" label={t('Added from')}>
          <Input type="date" value={filter.from ?? ''} onChange={(e) => setFilter({ ...filter, from: e.target.value || undefined })} />
        </Field>
        <Field id="ms-r-to" label={t('Added to')}>
          <Input type="date" value={filter.to ?? ''} onChange={(e) => setFilter({ ...filter, to: e.target.value || undefined })} />
        </Field>
        <div role="radiogroup" aria-label={t('Report')} className="flex flex-wrap gap-1">
          {REPORTS.map((r) => (
            <button key={r.by} type="button" role="radio" aria-checked={by === r.by} onClick={() => setBy(r.by)} className={cn('rounded-lg border px-3 py-2 text-sm', by === r.by ? 'border-primary bg-primary/10 font-semibold' : 'border-border hover:bg-muted/60')}>
              {t(r.title)}
            </button>
          ))}
        </div>
        <div className="ms-auto flex gap-2">
          <Button type="button" variant="outline" onClick={csv} disabled={!rows.length}>
            <Download aria-hidden /> {t('Report as CSV')}
          </Button>
          {canExport && (
            <Button type="button" variant="outline" onClick={() => setExportOpen(true)}>
              <Download aria-hidden /> {t('Contacts (Excel, CSV, PDF)')}
            </Button>
          )}
        </div>
      </section>
      {groups.data && <EligibilityStrip e={groups.data.summary} />}
      <div className="relative overflow-x-auto rounded-xl border border-border bg-surface">
        <table className="w-full min-w-[760px] text-sm">
          <caption className="sr-only">{t(REPORTS.find((r) => r.by === by)!.title)}</caption>
          <thead className="bg-muted/40 text-xs text-muted-foreground">
            <tr>
              {(['Name', 'Contacts', 'Companies', 'Departments', 'Designations', 'With email', 'Email availability', 'Campaign-eligible'] as const).map((h, i) => (
                <th key={h} scope="col" className={cn('px-3 py-2 font-medium', i ? 'text-end' : 'text-start')}>
                  {t(h)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, 500).map((r) => {
              const pct = r.contacts ? Math.round((r.withEmail / r.contacts) * 100) : 0;
              const f: MsFilter = by === 'company' ? { ...filter, companyIds: r.companyId ? [r.companyId] : undefined } : { ...filter, [by === 'industry' ? 'industries' : by === 'department' ? 'departments' : 'titles']: [r.name] };
              return (
                <tr key={r.name + (r.companyId ?? '')} className="border-t border-border">
                  <td className="max-w-72 px-3 py-2">
                    <Link href={directoryHref(f)} className="hover:underline">
                      {r.name === MS_UNCLASSIFIED ? t('Unclassified') : r.name}
                    </Link>
                  </td>
                  <td className="px-3 py-2 text-end tabular-nums">{fmt(r.contacts)}</td>
                  <td className="px-3 py-2 text-end tabular-nums">{fmt(r.companies)}</td>
                  <td className="px-3 py-2 text-end tabular-nums">{fmt(r.departments)}</td>
                  <td className="px-3 py-2 text-end tabular-nums">{fmt(r.titles)}</td>
                  <td className="px-3 py-2 text-end tabular-nums">{fmt(r.withEmail)}</td>
                  <td className="px-3 py-2 text-end">
                    <span className="inline-flex items-center gap-2">
                      <span className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-muted sm:block" aria-hidden>
                        <span className="block h-full rounded-full bg-success" style={{ width: `${pct}%` }} />
                      </span>
                      <span className="tabular-nums">{pct}%</span>
                    </span>
                  </td>
                  <td className="px-3 py-2 text-end tabular-nums text-success">{fmt(r.eligible)}</td>
                </tr>
              );
            })}
            {!rows.length && (
              <tr>
                <td colSpan={8} className="px-3 py-8 text-center text-muted-foreground">
                  {groups.isLoading ? t('Loading…') : t('Nothing to show yet.')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">{t('A contact whose company is in several industries is counted in each of them; the totals above count every contact once.')}</p>
      {exportOpen && <ExportDialog filter={filter} label={t('Market intelligence report')} onClose={() => setExportOpen(false)} />}
    </div>
  );
}

/** MarketSphere Settings: where the lists live (Master Data) and what still needs classifying. */
export function SphereSettings() {
  const t = useT();
  const o = useSphereOverview();
  const canManage = useCan('crm:configure');
  const links: { href: string; title: MessageKey; text: MessageKey }[] = [
    { href: '/app/master-data/manage?section=industries', title: 'Industry master', text: 'Add, rename or turn off industries. Companies carry them.' },
    { href: '/app/master-data/manage?section=departments', title: 'Department master', text: 'Departments and the industries they belong to.' },
    { href: '/app/master-data/manage?section=designations', title: 'Designation master', text: 'One list of designations, their departments and the other names each goes by (HR Manager for Human Resource Manager).' },
    { href: '/app/master-data/manage?section=hierarchy', title: 'Industry → Department → Designation', text: 'How industries, departments and designations link together.' },
  ];
  const u = o.data?.unclassified;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <section className="space-y-3 rounded-xl border border-border bg-surface p-4">
        <h2 className="flex items-center gap-2 font-semibold">
          <Database className="size-4 text-primary" aria-hidden /> {t('Industry & Workforce Classification')}
        </h2>
        <p className="text-sm text-muted-foreground">{t('MarketSphere has no lists of its own: industries, departments and job titles come from Master Data, so a value added there shows here and in the company and contact forms at once.')}</p>
        <ul className="space-y-2">
          {links.map((l) => (
            <li key={l.href}>
              <Link href={l.href} className="block rounded-lg border border-border p-3 hover:bg-muted/50">
                <span className="block text-sm font-semibold">{t(l.title)}</span>
                <span className="block text-xs text-muted-foreground">{t(l.text)}</span>
              </Link>
            </li>
          ))}
        </ul>
        {!canManage && <p className="text-xs text-muted-foreground">{t('Only administrators can change the lists; everyone can add a missing value from the forms.')}</p>}
      </section>
      <section className="space-y-3 rounded-xl border border-border bg-surface p-4">
        <h2 className="font-semibold">{t('How contacts are sorted')}</h2>
        <ol className="list-decimal space-y-1.5 ps-5 text-sm text-muted-foreground">
          <li>{t("Industry: the industries of the contact's company. A company in two industries puts its people in both.")}</li>
          <li>{t('Department: the department on the contact when the list knows it (older names such as Sales map to their new name), else the one its job title points to.')}</li>
          <li>{t('Designation: the listed designation the typed title matches (exactly, by another name or short form, or contained in it), else the title as typed.')}</li>
        </ol>
        <h2 className="pt-2 font-semibold">{t('To classify')}</h2>
        {u ? (
          <ul className="space-y-2 text-sm">
            {(
              [
                ['industries', u.industry, 'Contacts whose company has no industry'],
                ['departments', u.department, 'Contacts with no department'],
                ['titles', u.title, 'Contacts with no job title'],
              ] as const
            ).map(([k, n, text]) => (
              <li key={k} className="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2">
                <span>{t(text)}</span>
                <Link href={directoryHref({ [k]: [MS_UNCLASSIFIED] })} className="font-semibold tabular-nums text-primary hover:underline">
                  {fmt(n)}
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
      </section>
    </div>
  );
}

export { exportSphere };
