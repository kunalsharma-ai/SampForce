'use client';

import { Button, cn, Input, Skeleton } from '@dealflow/ui';
import type { CommCapabilities, EmailAccountRow } from '@dealflow/types';
import { useMutation } from '@tanstack/react-query';
import { Check, ChevronDown, Crown, Search, UserRound, Users } from 'lucide-react';
import { useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { useCommAccounts, useCommRefresh, useCommWorkspaces } from '@/lib/communication-settings';
import { useT } from '@/lib/i18n';
import { Empty, ProviderMark, WorkspaceChip } from './parts';

/**
 * Workspace Email Allocation: which Manager and Executive Workspaces may use each account. Allocating makes the account
 * available to that workspace; people still get their own permissions on the Permissions tab.
 */
export function AllocationTab({ caps }: { caps: CommCapabilities }) {
  const t = useT();
  const accounts = useCommAccounts();
  const [open, setOpen] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const shared = (accounts.data ?? []).filter((a) => !a.personalOf);
  const rows = shared.filter((a) => !q.trim() || [a.name, a.address, ...a.allocations.map((w) => w.name)].some((s) => s.toLowerCase().includes(q.trim().toLowerCase())));
  const byWorkspace = useMemo(() => {
    const m = new Map<string, { ws: EmailAccountRow['workspace']; accounts: string[] }>();
    for (const a of shared) for (const w of a.allocations) m.set(w.id, { ws: w, accounts: [...(m.get(w.id)?.accounts ?? []), a.name] });
    return [...m.values()].sort((x, y) => y.accounts.length - x.accounts.length);
  }, [shared]);

  if (accounts.isLoading) return <Skeleton className="h-64" />;
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="space-y-3 lg:col-span-2">
        <div className="relative">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search accounts or workspaces')} aria-label={t('Search accounts or workspaces')} className="ps-9" />
        </div>
        {rows.length === 0 && <Empty title={t('No shared email accounts yet')} />}
        <ul className="space-y-2">
          {rows.map((a) => (
            <li key={a.id} className="rounded-xl border border-border bg-card">
              <button type="button" className="flex w-full items-center gap-3 p-3 text-start" aria-expanded={open === a.id} onClick={() => setOpen(open === a.id ? null : a.id)}>
                <ProviderMark provider={a.provider} className="size-8" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{a.name}</p>
                  <p className="truncate text-xs text-muted-foreground">{a.address}</p>
                </div>
                <div className="hidden max-w-[45%] flex-wrap justify-end gap-1 sm:flex">
                  {a.allocations.length === 0 ? <span className="text-xs text-muted-foreground">{t('Not allocated')}</span> : a.allocations.slice(0, 3).map((w) => <WorkspaceChip key={w.id} ws={w} />)}
                  {a.allocations.length > 3 && <span className="text-xs text-muted-foreground">+{a.allocations.length - 3}</span>}
                </div>
                <ChevronDown className={cn('size-4 shrink-0 text-muted-foreground transition-transform', open === a.id && 'rotate-180')} aria-hidden />
              </button>
              {open === a.id && (
                <div className="border-t border-border p-3">
                  <AllocationEditor account={a} caps={caps} />
                </div>
              )}
            </li>
          ))}
        </ul>
      </div>
      <aside className="space-y-2 rounded-xl border border-border bg-card p-4">
        <h3 className="text-sm font-semibold">{t('Allocated per workspace')}</h3>
        {byWorkspace.length === 0 && <p className="text-sm text-muted-foreground">{t('No account is allocated to a workspace yet.')}</p>}
        <ul className="space-y-2">
          {byWorkspace.map((w) => (
            <li key={w.ws.id} className="space-y-1">
              <WorkspaceChip ws={w.ws} />
              <p className="ps-1 text-xs text-muted-foreground">{w.accounts.join(', ')}</p>
            </li>
          ))}
        </ul>
      </aside>
    </div>
  );
}

const LEVEL_ICON = { SUPER: Crown, MANAGER: Users, EXECUTIVE: UserRound } as const;

export function AllocationEditor({ account, caps }: { account: EmailAccountRow; caps: CommCapabilities }) {
  const t = useT();
  const refresh = useCommRefresh();
  const workspaces = useCommWorkspaces(account.canAssign);
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(account.allocations.map((w) => w.id)));
  const [q, setQ] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const save = useMutation({
    mutationFn: () => api(`/communication-settings/accounts/${account.id}/allocations`, { method: 'PUT', json: { workspaceNodeIds: [...chosen] } }),
    onSuccess: () => {
      setMsg({ ok: true, text: t('Saved.') });
      void refresh();
    },
    onError: (e: Error) => setMsg({ ok: false, text: e.message }),
  });
  if (account.personalOf) return <p className="text-sm text-muted-foreground">{t('A person’s own mailbox is not allocated to workspaces.')}</p>;
  if (!account.canAssign) {
    return (
      <div className="flex flex-wrap gap-1.5">
        {account.allocations.length ? account.allocations.map((w) => <WorkspaceChip key={w.id} ws={w} />) : <span className="text-sm text-muted-foreground">{t('Not allocated')}</span>}
      </div>
    );
  }
  // Managers allocate to their own executives only; the Super Workspace to any Manager or Executive Workspace.
  const options = (workspaces.data ?? []).filter((w) => w.id !== 'super' && (caps.isSuper || w.level === 'EXECUTIVE'));
  const shown = options.filter((w) => !q.trim() || w.name.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">{t('Allocated workspaces may use the account. Give each person their permissions under People & permissions.')}</p>
      {options.length > 8 && <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search workspaces')} aria-label={t('Search workspaces')} />}
      {workspaces.isLoading ? (
        <Skeleton className="h-24" />
      ) : options.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('There are no workspaces to allocate to yet.')}</p>
      ) : (
        <div className="grid max-h-72 gap-1.5 overflow-y-auto sm:grid-cols-2">
          {shown.map((w) => {
            const Icon = LEVEL_ICON[w.level];
            return (
              <label key={w.id} className={cn('flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-2 text-sm transition-colors', chosen.has(w.id) ? 'border-primary/50 bg-primary/5' : 'border-border hover:bg-muted/50')}>
                <input
                  type="checkbox"
                  className="size-4 accent-[hsl(var(--primary))]"
                  checked={chosen.has(w.id)}
                  onChange={(e) => {
                    const next = new Set(chosen);
                    if (e.target.checked) next.add(w.id);
                    else next.delete(w.id);
                    setChosen(next);
                  }}
                />
                <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1 truncate">{w.name}</span>
                <span className="shrink-0 text-[11px] text-muted-foreground">{t('{count} people', { count: w.people.length })}</span>
              </label>
            );
          })}
        </div>
      )}
      <div className="flex items-center gap-3">
        <Button size="sm" disabled={save.isPending} onClick={() => save.mutate()}>
          <Check className="size-4" aria-hidden /> {t('Save allocation')}
        </Button>
        {msg && (
          <span role={msg.ok ? 'status' : 'alert'} className={cn('text-sm', msg.ok ? 'text-success' : 'text-critical')}>
            {msg.text}
          </span>
        )}
      </div>
    </div>
  );
}
