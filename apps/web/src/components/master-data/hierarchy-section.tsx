'use client';

import type { MasterValueRow } from '@dealflow/types';
import { Badge, Button, cn, Input, Skeleton } from '@dealflow/ui';
import { Briefcase, Building2, ChevronRight, Factory, Network, Search, X } from 'lucide-react';
import * as React from 'react';
import { Combobox } from '@/components/forms/combobox';
import { useMasterMutations, useMasterValues } from '@/lib/master-data';
import { useT } from '@/lib/i18n';

/**
 * Master Data > Industry → Department → Designation (ADR 0151): the three lists side by side. Picking an industry
 * shows its departments, picking a department shows its designations. Administrators link and unlink values here;
 * a link is reused everywhere (contact forms, imports, MarketSphere, campaign targeting).
 */
export function HierarchySection() {
  const t = useT();
  const industries = useMasterValues('INDUSTRY');
  const allDepartments = useMasterValues('DEPARTMENT');
  const [industry, setIndustry] = React.useState<MasterValueRow | null>(null);
  const [department, setDepartment] = React.useState<MasterValueRow | null>(null);
  const departments = useMasterValues('DEPARTMENT', { parentId: industry?.id, enabled: !!industry });
  const designations = useMasterValues('DESIGNATION', { parentId: department?.id, enabled: !!department });
  const canManage = !!industries.data?.canManage;
  const m = useMasterMutations();
  const [notice, setNotice] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [designationSearch, setDesignationSearch] = React.useState('');
  const found = useMasterValues('DESIGNATION', { q: designationSearch.trim(), enabled: designationSearch.trim().length >= 2 });

  const link = (row: MasterValueRow, parentId: string, on: boolean, parentName: string) => {
    setError(null);
    const parentIds = on ? [...new Set([...row.parentIds, parentId])] : row.parentIds.filter((p) => p !== parentId);
    m.update.mutate(
      { id: row.id, input: { parentIds } },
      {
        onSuccess: () => setNotice(on ? t('{child} linked to {parent}.', { child: row.name, parent: parentName }) : t('{child} unlinked from {parent}.', { child: row.name, parent: parentName })),
        onError: (e) => setError(e.message),
      },
    );
  };

  const deptRows = industry ? (departments.data?.rows ?? []) : (allDepartments.data?.rows ?? []);
  const linkableDepartments = industry ? (allDepartments.data?.rows ?? []).filter((d) => !d.parentIds.includes(industry.id)) : [];
  const linkableDesignations = department ? (found.data?.rows ?? []).filter((d) => !d.parentIds.includes(department.id)) : [];

  return (
    <section aria-labelledby="md-heading" className="space-y-4">
      <header className="space-y-1">
        <h2 id="md-heading" className="flex items-center gap-2 text-xl font-semibold tracking-tight">
          <Network aria-hidden className="size-5 text-primary" /> {t('Industry → Department → Designation')}
        </h2>
        <p className="max-w-2xl text-sm text-muted-foreground">{t('Pick an industry to see its departments, then a department to see its designations. Links made here are used by contact forms, imports, MarketSphere and campaign targeting.')}</p>
      </header>
      <nav aria-label={t('Where you are')} className="flex flex-wrap items-center gap-1 text-sm">
        <button type="button" className="rounded px-1.5 py-0.5 hover:bg-muted" onClick={() => {
            setIndustry(null);
            setDepartment(null);
          }}>
          {t('All industries')}
        </button>
        {industry && (
          <>
            <ChevronRight aria-hidden className="size-4 text-muted-foreground rtl:rotate-180" />
            <button type="button" className="rounded px-1.5 py-0.5 font-medium hover:bg-muted" onClick={() => setDepartment(null)}>
              {industry.name}
            </button>
          </>
        )}
        {department && (
          <>
            <ChevronRight aria-hidden className="size-4 text-muted-foreground rtl:rotate-180" />
            <span className="px-1.5 font-medium">{department.name}</span>
          </>
        )}
      </nav>
      {notice && (
        <p role="status" className="text-sm text-success">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-critical">
          {error}
        </p>
      )}
      <div className="grid gap-3 lg:grid-cols-3">
        <Column
          title={t('Industries')}
          icon={Factory}
          rows={industries.data?.rows ?? []}
          loading={industries.isLoading}
          selected={industry?.id ?? null}
          onPick={(r) => {
            setIndustry(r);
            setDepartment(null);
          }}
        />
        <Column
          title={industry ? t('Departments in {name}', { name: industry.name }) : t('Every department')}
          icon={Building2}
          rows={deptRows}
          loading={industry ? departments.isLoading : allDepartments.isLoading}
          selected={department?.id ?? null}
          onPick={setDepartment}
          onUnlink={canManage && industry ? (r) => link(r, industry.id, false, industry.name) : undefined}
          footer={
            canManage && industry ? (
              <Combobox
                aria-label={t('Link a department to {name}', { name: industry.name })}
                options={linkableDepartments.map((d) => ({ value: d.id, label: d.name }))}
                value=""
                onChange={(id) => {
                  const d = linkableDepartments.find((x) => x.id === id);
                  if (d) link(d, industry.id, true, industry.name);
                }}
                placeholder={t('Link a department…')}
              />
            ) : null
          }
        />
        <Column
          title={department ? t('Designations in {name}', { name: department.name }) : t('Designations')}
          icon={Briefcase}
          rows={department ? (designations.data?.rows ?? []) : []}
          loading={!!department && designations.isLoading}
          empty={department ? undefined : t('Pick a department to see its designations.')}
          showAliases
          onUnlink={canManage && department ? (r) => link(r, department.id, false, department.name) : undefined}
          footer={
            canManage && department ? (
              <Combobox
                aria-label={t('Link a designation to {name}', { name: department.name })}
                options={linkableDesignations.map((d) => ({ value: d.id, label: d.name, hint: d.aliases?.slice(0, 3).join(', ') }))}
                value=""
                onTextChange={setDesignationSearch}
                onChange={(id) => {
                  const d = linkableDesignations.find((x) => x.id === id);
                  if (d) link(d, department.id, true, department.name);
                }}
                placeholder={t('Type to find a designation to link…')}
              />
            ) : null
          }
        />
      </div>
    </section>
  );
}

function Column({
  title,
  icon: Icon,
  rows,
  loading,
  selected,
  onPick,
  onUnlink,
  footer,
  empty,
  showAliases,
}: {
  title: string;
  icon: typeof Factory;
  rows: MasterValueRow[];
  loading: boolean;
  selected?: string | null;
  onPick?: (r: MasterValueRow) => void;
  onUnlink?: (r: MasterValueRow) => void;
  footer?: React.ReactNode;
  empty?: string;
  showAliases?: boolean;
}) {
  const t = useT();
  const [q, setQ] = React.useState('');
  const s = q.trim().toLowerCase();
  const shown = rows.filter((r) => !s || r.name.toLowerCase().includes(s) || (r.aliases ?? []).some((a) => a.toLowerCase().includes(s)));
  return (
    <div className="flex min-h-0 flex-col rounded-xl border border-border bg-surface" role="region" aria-label={title}>
      <div className="space-y-2 border-b border-border p-3">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <Icon aria-hidden className="size-4 text-primary" />
          <span className="min-w-0 flex-1 truncate">{title}</span>
          <Badge>{rows.length.toLocaleString()}</Badge>
        </h3>
        <div className="relative">
          <Search aria-hidden className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Filter')} aria-label={t('Filter {list}', { list: title })} className="h-8 ps-8 text-sm" />
        </div>
      </div>
      <ul className="max-h-[28rem] flex-1 overflow-y-auto p-1.5">
        {loading ? (
          <li className="p-2">
            <Skeleton className="h-40" />
          </li>
        ) : empty ? (
          <li className="p-6 text-center text-sm text-muted-foreground">{empty}</li>
        ) : shown.length === 0 ? (
          <li className="p-6 text-center text-sm text-muted-foreground">{t('None linked yet.')}</li>
        ) : (
          shown.slice(0, 300).map((r) => (
            <li key={r.id} className="group flex items-center gap-1">
              {onPick ? (
                <button
                  type="button"
                  onClick={() => onPick(r)}
                  aria-current={selected === r.id ? 'true' : undefined}
                  className={cn('flex min-w-0 flex-1 items-center gap-2 rounded-md px-2.5 py-1.5 text-start text-sm', selected === r.id ? 'bg-primary text-primary-foreground' : 'hover:bg-muted')}
                >
                  <span className="min-w-0 flex-1 truncate">{r.name}</span>
                  <ChevronRight aria-hidden className="size-3.5 shrink-0 opacity-60 rtl:rotate-180" />
                </button>
              ) : (
                <span className="min-w-0 flex-1 px-2.5 py-1.5 text-sm">
                  <span className="block truncate">{r.name}</span>
                  {showAliases && !!r.aliases?.length && <span className="block truncate text-xs text-muted-foreground">{t('Also: {list}', { list: r.aliases.slice(0, 6).join(', ') })}</span>}
                </span>
              )}
              {onUnlink && (
                <Button type="button" variant="ghost" size="icon" className="size-7 opacity-60 group-hover:opacity-100" onClick={() => onUnlink(r)} aria-label={t('Unlink {name}', { name: r.name })}>
                  <X aria-hidden className="size-3.5" />
                </Button>
              )}
            </li>
          ))
        )}
      </ul>
      {footer && <div className="border-t border-border p-2">{footer}</div>}
    </div>
  );
}
