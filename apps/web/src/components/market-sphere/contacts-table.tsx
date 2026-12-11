'use client';

import { MS_UNCLASSIFIED, type MsContactRow, type MsFilter, type MsSkipReason } from '@dealflow/types';
import { Badge, Button, cn } from '@dealflow/ui';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Mail, Phone } from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';
import { StatusChip } from '@/components/crm/status-chip';
import { EmailStatusIcon } from '@/components/email/email-status-icon';
import { relativeTime } from '@/lib/format';
import { type MessageKey, useT } from '@/lib/i18n';
import { useSphereContacts } from '@/lib/market-sphere';
import { EligibilityStrip, fmt, SphereActions } from './sphere-parts';

const SKIP: Record<MsSkipReason, { label: MessageKey; tone: 'warning' | 'critical' | 'neutral' }> = {
  missing: { label: 'No email', tone: 'warning' },
  invalid: { label: 'Invalid email', tone: 'critical' },
  suppressed: { label: 'Suppressed', tone: 'critical' },
  opted_out: { label: 'Opted out', tone: 'critical' },
  duplicate: { label: 'Duplicate', tone: 'neutral' },
};

type SortKey = 'name' | 'company' | 'industry' | 'department' | 'title' | 'updated';

/**
 * The people of a filter, from the server a page at a time: tick some (or every match) to download them, save them
 * as a segment or start a campaign with them.
 */
export function ContactsTable({ filter, label }: { filter: MsFilter; label: string }) {
  const t = useT();
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(50);
  const [sort, setSort] = React.useState<{ key: SortKey; dir: 'asc' | 'desc' }>({ key: 'name', dir: 'asc' });
  const [picked, setPicked] = React.useState<Set<string>>(new Set());
  const key = JSON.stringify(filter);
  React.useEffect(() => {
    setPage(1);
    setPicked(new Set());
  }, [key]);
  const q = useSphereContacts(filter, { page, pageSize, sort: sort.key, dir: sort.dir });
  const data = q.data;
  const rows = data?.rows ?? [];
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const allOnPage = rows.length > 0 && rows.every((r) => picked.has(r.id));
  const actionFilter: MsFilter = picked.size ? { ...filter, contactIds: [...picked] } : filter;
  const actionLabel = picked.size ? t('{count} chosen from {name}', { count: fmt(picked.size), name: label }) : label;
  const toggle = (id: string) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const head = (k: SortKey, text: MessageKey) => {
    const on = sort.key === k;
    return (
      <th scope="col" aria-sort={on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined} className="whitespace-nowrap px-3 py-2 text-start font-medium">
        <button type="button" className="inline-flex items-center gap-1 hover:text-foreground" onClick={() => setSort((s) => ({ key: k, dir: s.key === k && s.dir === 'asc' ? 'desc' : 'asc' }))}>
          {t(text)}
          {on && (sort.dir === 'asc' ? <ArrowUp className="size-3" aria-hidden /> : <ArrowDown className="size-3" aria-hidden />)}
        </button>
      </th>
    );
  };
  return (
    <section aria-label={t('Contacts')} className="space-y-3">
      {data && <EligibilityStrip e={data.summary} />}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground" role="status">
          {picked.size ? t('{count} chosen', { count: fmt(picked.size) }) : t('{count} contacts', { count: fmt(data?.total ?? 0) })}
          {picked.size > 0 && (
            <Button type="button" variant="ghost" size="sm" className="ms-2" onClick={() => setPicked(new Set())}>
              {t('Clear choice')}
            </Button>
          )}
        </p>
        <SphereActions filter={actionFilter} label={actionLabel} compact />
      </div>
      <div className="relative overflow-x-auto rounded-xl border border-border bg-surface">
        <table className="w-full min-w-[1100px] text-sm">
          <caption className="sr-only">{label}</caption>
          <thead className="bg-muted/40 text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="w-10 px-3 py-2">
                <input
                  type="checkbox"
                  className="size-4"
                  aria-label={t('Select every contact on this page')}
                  checked={allOnPage}
                  onChange={() =>
                    setPicked((s) => {
                      const n = new Set(s);
                      for (const r of rows) {
                        if (allOnPage) n.delete(r.id);
                        else n.add(r.id);
                      }
                      return n;
                    })
                  }
                />
              </th>
              {head('name', 'Employee name')}
              {head('company', 'Company')}
              {head('industry', 'Industry')}
              {head('department', 'Department')}
              {head('title', 'Designation')}
              <th scope="col" className="px-3 py-2 text-start font-medium">
                {t('Email and phone')}
              </th>
              <th scope="col" className="px-3 py-2 text-start font-medium">
                {t('Location')}
              </th>
              <th scope="col" className="px-3 py-2 text-start font-medium">
                {t('Owner and status')}
              </th>
              <th scope="col" className="px-3 py-2 text-start font-medium">
                {t('Campaign')}
              </th>
              {head('updated', 'Last updated')}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <Row key={r.id} r={r} picked={picked.has(r.id)} onToggle={() => toggle(r.id)} />
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={11} className="px-3 py-10 text-center text-muted-foreground">
                  {q.isLoading ? t('Loading…') : t('No contacts match.')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <label className="flex items-center gap-2 text-muted-foreground">
          {t('Rows per page')}
          <select value={pageSize} onChange={(e) => (setPageSize(Number(e.target.value)), setPage(1))} className="h-8 rounded-md border border-input bg-surface px-2 text-sm">
            {[25, 50, 100, 200].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} aria-label={t('Previous page')}>
            <ChevronLeft aria-hidden className="rtl:rotate-180" />
          </Button>
          <span className="tabular-nums">{t('Page {page} of {pages}', { page: fmt(page), pages: fmt(pages) })}</span>
          <Button type="button" variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage((p) => p + 1)} aria-label={t('Next page')}>
            <ChevronRight aria-hidden className="rtl:rotate-180" />
          </Button>
        </div>
      </div>
    </section>
  );
}

function Row({ r, picked, onToggle }: { r: MsContactRow; picked: boolean; onToggle: () => void }) {
  const t = useT();
  const un = (v: string) => (v === MS_UNCLASSIFIED ? <span className="text-muted-foreground">{t('Unclassified')}</span> : v);
  return (
    <tr className={cn('border-t border-border align-top', picked && 'bg-primary/5')}>
      <td className="px-3 py-2.5">
        <input type="checkbox" className="size-4" checked={picked} onChange={onToggle} aria-label={t('Select {name}', { name: r.name })} />
      </td>
      <td className="px-3 py-2.5">
        <Link href={`/app/contacts/${r.id}`} className="font-medium hover:underline">
          {r.name}
        </Link>
        <div className="font-mono text-[11px] text-muted-foreground">{r.ref}</div>
      </td>
      <td className="max-w-48 px-3 py-2.5">
        {r.company ? (
          <Link href={`/app/companies/${r.company.id}`} className="hover:underline">
            {r.company.name}
          </Link>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
        {r.company?.website && <div className="truncate text-[11px] text-muted-foreground">{r.company.website.replace(/^https?:\/\/(www\.)?/, '')}</div>}
      </td>
      <td className="max-w-44 px-3 py-2.5">{r.industries.map((i) => <div key={i}>{un(i)}</div>)}</td>
      <td className="max-w-44 px-3 py-2.5">{un(r.department)}</td>
      <td className="max-w-48 px-3 py-2.5">
        {un(r.title)}
        {r.jobTitle && r.jobTitle !== r.title && <div className="text-[11px] text-muted-foreground">{r.jobTitle}</div>}
      </td>
      <td className="max-w-60 px-3 py-2.5">
        {r.email ? (
          <div className="flex min-w-0 items-center gap-1">
            <Mail className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <a href={`mailto:${r.email}`} className="truncate hover:underline">
              {r.email}
            </a>
            <EmailStatusIcon email={r.email} />
          </div>
        ) : (
          <span className="text-muted-foreground">{t('No email')}</span>
        )}
        {r.phone && (
          <div className="flex items-center gap-1 text-muted-foreground">
            <Phone className="size-3.5 shrink-0" aria-hidden />
            <a href={`tel:${r.phone.replace(/[^\d+]/g, '')}`} className="hover:underline">
              {r.phone}
            </a>
          </div>
        )}
        {r.remarks && <div className="mt-1 line-clamp-2 text-[11px] text-muted-foreground">{r.remarks}</div>}
      </td>
      <td className="px-3 py-2.5">{[r.city, r.state, r.country].filter(Boolean).join(', ') || <span className="text-muted-foreground">—</span>}</td>
      <td className="px-3 py-2.5">
        <div>{r.owner?.name ?? <span className="text-muted-foreground">{t('No owner')}</span>}</div>
        {r.status && <StatusChip status={r.status} />}
      </td>
      <td className="px-3 py-2.5">
        {r.skip ? (
          <Badge tone={SKIP[r.skip].tone} className="whitespace-nowrap">
            {t(SKIP[r.skip].label)}
          </Badge>
        ) : (
          <Badge tone="success" className="whitespace-nowrap">
            {t('Eligible')}
          </Badge>
        )}
      </td>
      <td className="whitespace-nowrap px-3 py-2.5 text-muted-foreground">{relativeTime(r.updatedAt)}</td>
    </tr>
  );
}
