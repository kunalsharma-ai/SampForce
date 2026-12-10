'use client';

import { CLIENT_ACTIVITY_LABELS, CLIENT_ACTIVITY_TYPES, type ClientActivityType } from '@dealflow/types';
import { Button, cn, Input } from '@dealflow/ui';
import { Activity, Download, Eye, FileDown, Link2, LogIn, MessageCircle, Search, ThumbsUp, type LucideIcon } from 'lucide-react';
import * as React from 'react';
import { Select } from '@/components/crm/select';
import { EmptyState } from '@/components/my-organization/parts';
import { type ActivityFilter, activityExportUrl, useClientAccounts, useClientActivity } from '@/lib/client-workspace';
import { useT } from '@/lib/i18n';

const ICON: Partial<Record<ClientActivityType, { icon: LucideIcon; tone: string }>> = {
  login: { icon: LogIn, tone: 'bg-sky-500/10 text-sky-700 dark:text-sky-300' },
  login_failed: { icon: LogIn, tone: 'bg-rose-500/10 text-rose-700 dark:text-rose-300' },
  document_view: { icon: Eye, tone: 'bg-violet-500/10 text-violet-700 dark:text-violet-300' },
  section_view: { icon: Eye, tone: 'bg-violet-500/10 text-violet-700 dark:text-violet-300' },
  document_download: { icon: Download, tone: 'bg-teal-500/10 text-teal-700 dark:text-teal-300' },
  link_click: { icon: Link2, tone: 'bg-amber-500/15 text-amber-700 dark:text-amber-300' },
  comment: { icon: MessageCircle, tone: 'bg-primary/10 text-primary' },
  reaction: { icon: ThumbsUp, tone: 'bg-pink-500/10 text-pink-700 dark:text-pink-300' },
};

/** Every recorded client action, filterable and exportable as CSV. */
export function ActivityLog() {
  const t = useT();
  const accounts = useClientAccounts();
  const [f, setF] = React.useState<ActivityFilter>({});
  const [q, setQ] = React.useState('');
  React.useEffect(() => {
    const id = setTimeout(() => setF((p) => ({ ...p, q: q.trim() || undefined })), 300);
    return () => clearTimeout(id);
  }, [q]);
  const rows = useClientActivity(f);
  const set = (k: keyof ActivityFilter, v: string) => setF((p) => ({ ...p, [k]: v || undefined }));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-2">
        <label className="relative min-w-52 flex-1">
          <span className="sr-only">{t('Search activity')}</span>
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search documents, links and sections')} className="ps-9" />
        </label>
        <Select value={f.accountId ?? ''} onChange={(e) => set('accountId', e.target.value)} aria-label={t('Client')} className="w-auto">
          <option value="">{t('Every client')}</option>
          {(accounts.data ?? []).map((a) => (
            <option key={a.id} value={a.id}>
              {a.companyName}
            </option>
          ))}
        </Select>
        <Select value={f.type ?? ''} onChange={(e) => set('type', e.target.value)} aria-label={t('Action')} className="w-auto">
          <option value="">{t('Every action')}</option>
          {CLIENT_ACTIVITY_TYPES.map((k) => (
            <option key={k} value={k}>
              {t.maybe(CLIENT_ACTIVITY_LABELS[k])}
            </option>
          ))}
        </Select>
        <label className="text-xs text-muted-foreground">
          {t('From')}
          <Input type="date" value={f.from ?? ''} onChange={(e) => set('from', e.target.value)} className="mt-1 w-auto" />
        </label>
        <label className="text-xs text-muted-foreground">
          {t('To')}
          <Input type="date" value={f.to ?? ''} onChange={(e) => set('to', e.target.value)} className="mt-1 w-auto" />
        </label>
        <Button variant="outline" asChild>
          <a href={activityExportUrl(f)} download>
            <FileDown className="size-4" aria-hidden /> {t('Export CSV')}
          </a>
        </Button>
      </div>
      {rows.isPending ? (
        <p className="text-sm text-muted-foreground">{t('Loading…')}</p>
      ) : rows.isError ? (
        <p className="rounded-xl border border-critical/40 bg-critical/5 p-4 text-sm">{t('Could not load. Refresh to try again.')}</p>
      ) : rows.data.length === 0 ? (
        <EmptyState icon={Activity} title={t('No activity matches')} />
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-border bg-surface">
          <table className="w-full min-w-[44rem] text-sm">
            <thead className="bg-muted/40 text-start text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-start font-medium">{t('When')}</th>
                <th className="px-3 py-2 text-start font-medium">{t('Client')}</th>
                <th className="px-3 py-2 text-start font-medium">{t('Action')}</th>
                <th className="px-3 py-2 text-start font-medium">{t('What')}</th>
                <th className="px-3 py-2 text-start font-medium">{t('Device')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.data.map((a) => {
                const style = ICON[a.type] ?? { icon: Activity, tone: 'bg-muted text-muted-foreground' };
                return (
                  <tr key={a.id}>
                    <td className="whitespace-nowrap px-3 py-2 tabular-nums text-muted-foreground">{new Date(a.createdAt).toLocaleString(t.formatLocale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' })}</td>
                    <td className="px-3 py-2 font-medium">{a.client.companyName}</td>
                    <td className="px-3 py-2">
                      <span className={cn('inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium', style.tone)}>
                        <style.icon className="size-3.5" aria-hidden /> {t.maybe(CLIENT_ACTIVITY_LABELS[a.type])}
                      </span>
                    </td>
                    <td className="max-w-xs truncate px-3 py-2">{a.subjectTitle ?? '—'}</td>
                    <td className="max-w-[12rem] truncate px-3 py-2 text-xs text-muted-foreground" title={a.ip ?? undefined}>
                      {a.device ?? '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-muted-foreground">{t('Recorded: sign-ins, sections opened, documents viewed and downloaded, links and videos opened, comments, reactions, messages and meeting requests. Scrolling and reading time are not tracked.')}</p>
    </div>
  );
}
