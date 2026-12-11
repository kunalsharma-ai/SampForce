'use client';

import { ORG_CLIENT_ACCESS_HELP, ORG_CLIENT_ACCESS_LABELS, type OrgClientAccess } from '@dealflow/types';
import { Button, cn, Input } from '@dealflow/ui';
import { Building, Globe2, Lock, Plus, Users } from 'lucide-react';
import * as React from 'react';
import { Select } from '@/components/crm/select';
import { useClientAccounts } from '@/lib/client-workspace';
import { useT } from '@/lib/i18n';
import { useOrgFolders, useShowcaseMutations } from '@/lib/my-organization';

const ICONS: Record<OrgClientAccess, typeof Lock> = { INTERNAL: Lock, ALL: Globe2, SELECTED: Users, RESTRICTED: Building };

/**
 * Who among clients sees a document or a card (ADR 0134): nobody, every client, the clients picked, or (documents)
 * everyone sees the title and asks, and only the clients granted open it.
 */
export function ClientAccessPicker({
  idPrefix,
  access,
  clientIds,
  levels,
  disabled = false,
  onChange,
}: {
  idPrefix: string;
  access: OrgClientAccess;
  clientIds: string[];
  levels: readonly OrgClientAccess[];
  disabled?: boolean;
  onChange: (access: OrgClientAccess, clientIds: string[]) => void;
}) {
  const t = useT();
  const picking = access === 'SELECTED' || access === 'RESTRICTED';
  const clients = useClientAccounts(picking && !disabled);
  const [q, setQ] = React.useState('');
  const list = (clients.data ?? []).filter((c) => !q || `${c.companyName} ${c.brandName ?? ''}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <fieldset className={cn('space-y-2', disabled && 'pointer-events-none opacity-60')} disabled={disabled}>
      <legend className="mb-1 text-sm font-medium">{t('Client access')}</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {levels.map((level) => {
          const Icon = ICONS[level];
          const on = access === level;
          return (
            <label key={level} className={cn('flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-sm transition', on ? 'border-primary/60 bg-primary/10' : 'border-border bg-background/60 hover:border-primary/30')}>
              <input type="radio" name={`${idPrefix}-client-access`} className="mt-0.5 size-4 accent-[hsl(var(--primary))]" checked={on} onChange={() => onChange(level, clientIds)} />
              <span>
                <span className="flex items-center gap-1.5 font-medium">
                  <Icon className="size-3.5" aria-hidden /> {t.maybe(ORG_CLIENT_ACCESS_LABELS[level])}
                </span>
                <span className="block text-xs text-muted-foreground">{t.maybe(ORG_CLIENT_ACCESS_HELP[level])}</span>
              </span>
            </label>
          );
        })}
      </div>
      {picking && !disabled && (
        <div className="rounded-xl border border-border bg-background/60 p-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="text-sm font-medium">{access === 'SELECTED' ? t('Clients who see it') : t('Clients who may open it')}</p>
            <span className="text-xs text-muted-foreground">{t('{count} chosen', { count: clientIds.length })}</span>
          </div>
          {(clients.data?.length ?? 0) > 6 && <Input type="search" aria-label={t('Search clients')} placeholder={t('Search clients')} value={q} onChange={(e) => setQ(e.target.value)} className="mb-2" />}
          {clients.isPending ? (
            <p className="text-xs text-muted-foreground">{t('Loading…')}</p>
          ) : !clients.data?.length ? (
            <p className="text-xs text-muted-foreground">{t('No client logins yet. Add clients under Client Workspace first.')}</p>
          ) : (
            <ul className="max-h-48 space-y-1 overflow-y-auto">
              {list.map((c) => (
                <li key={c.id}>
                  <label className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-muted">
                    <input
                      type="checkbox"
                      className="size-4 accent-[hsl(var(--primary))]"
                      checked={clientIds.includes(c.id)}
                      onChange={(e) => onChange(access, e.target.checked ? [...clientIds, c.id] : clientIds.filter((x) => x !== c.id))}
                    />
                    <span className="truncate">{c.brandName ? `${c.brandName} (${c.companyName})` : c.companyName}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </fieldset>
  );
}

/**
 * The document folder: the built-in ones and the organisation's own, folders inside folders shown indented (ADR 0152),
 * with a quick "new folder" at the top level for editors.
 */
export function CategorySelect({ id, value, onChange, canAdd }: { id?: string; value: string; onChange: (key: string) => void; canAdd: boolean }) {
  const t = useT();
  const categories = useOrgFolders();
  const { addCategory } = useShowcaseMutations();
  const [adding, setAdding] = React.useState(false);
  const [label, setLabel] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const rows = categories.data ?? [];
  const save = async () => {
    setError(null);
    try {
      const row = await addCategory.mutateAsync(label.trim());
      onChange(row.key);
      setAdding(false);
      setLabel('');
    } catch (err) {
      setError((err as Error).message);
    }
  };
  if (adding) {
    return (
      <div className="space-y-1">
        <div className="flex gap-2">
          <Input
            autoFocus
            aria-label={t('New category name')}
            value={label}
            maxLength={60}
            onChange={(e) => setLabel(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void save();
              }
            }}
          />
          <Button type="button" size="sm" onClick={save} disabled={label.trim().length < 2 || addCategory.isPending}>
            {t('Add')}
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => setAdding(false)}>
            {t('Cancel')}
          </Button>
        </div>
        {error && <p role="alert" className="text-xs text-critical">{error}</p>}
      </div>
    );
  }
  return (
    <div className="flex gap-2">
      <Select id={id} value={value} onChange={(e) => onChange(e.target.value)} className="flex-1">
        {rows.map((c) => (
          <option key={c.key} value={c.key}>
            {'\u00a0\u00a0\u00a0'.repeat(c.depth - 1)}
            {c.depth > 1 ? '└ ' : ''}
            {c.custom ? c.label : t.maybe(c.label)}
          </option>
        ))}
        {!rows.some((c) => c.key === value) && <option value={value}>{value}</option>}
      </Select>
      {canAdd && (
        <Button type="button" size="sm" variant="outline" onClick={() => setAdding(true)} aria-label={t('New category')} title={t('New category')}>
          <Plus className="size-4" aria-hidden />
        </Button>
      )}
    </div>
  );
}
