'use client';

import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, cn, Input, Skeleton } from '@dealflow/ui';
import { type CommCapabilities, type CommWorkspaceOption, EMAIL_DELEGATION_INFO, EMAIL_DELEGATION_RIGHTS, type EmailDelegationRight } from '@dealflow/types';
import { useMutation } from '@tanstack/react-query';
import { Check, Search, ShieldCheck, Users } from 'lucide-react';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useCommAccounts, useCommRefresh, useCommWorkspaces } from '@/lib/communication-settings';
import { useT } from '@/lib/i18n';
import { AccessEditor } from './access-editor';
import { Empty, ProviderMark } from './parts';

/**
 * Permissions & Access Control: who may use each account and what they may do, and (Super Workspace) what each
 * Manager Workspace may do itself.
 */
export function PermissionsTab({ caps }: { caps: CommCapabilities }) {
  const t = useT();
  const accounts = useCommAccounts();
  const [q, setQ] = useState('');
  const list = (accounts.data ?? []).filter((a) => !a.personalOf);
  const shown = list.filter((a) => !q.trim() || [a.name, a.address, ...a.access.map((x) => x.name)].some((s) => s.toLowerCase().includes(q.trim().toLowerCase())));
  const [chosen, setChosen] = useState<string | null>(null);
  const current = list.find((a) => a.id === chosen) ?? shown[0] ?? null;

  if (accounts.isLoading) return <Skeleton className="h-64" />;
  return (
    <div className="space-y-6">
      {caps.isSuper && <Delegation />}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Users className="size-4 text-primary" aria-hidden /> {t('People and their permissions')}
          </CardTitle>
          <CardDescription>{t('Choose an account, then who may use it and exactly what they may do. Everything not ticked is hidden in Mail and refused by the server.')}</CardDescription>
        </CardHeader>
        <CardContent>
          {list.length === 0 ? (
            <Empty title={t('No shared email accounts yet')} />
          ) : (
            <div className="grid gap-4 md:grid-cols-[minmax(220px,280px)_1fr]">
              <div className="space-y-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                  <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search accounts or people')} aria-label={t('Search accounts or people')} className="ps-9" />
                </div>
                <ul className="max-h-[420px] space-y-1 overflow-y-auto" role="listbox" aria-label={t('Email accounts')}>
                  {shown.map((a) => {
                    const people = a.access.filter((x) => x.status === 'ACTIVE').length;
                    return (
                      <li key={a.id}>
                        <button
                          type="button"
                          role="option"
                          aria-selected={current?.id === a.id}
                          onClick={() => setChosen(a.id)}
                          className={cn('flex w-full items-center gap-2 rounded-lg border px-2.5 py-2 text-start text-sm transition-colors', current?.id === a.id ? 'border-primary/50 bg-primary/5' : 'border-transparent hover:bg-muted/60')}
                        >
                          <ProviderMark provider={a.provider} className="size-7 text-xs" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium">{a.name}</span>
                            <span className="block truncate text-xs text-muted-foreground">{a.address}</span>
                          </span>
                          <span className="shrink-0 rounded-full bg-muted px-1.5 text-[11px] text-muted-foreground">{people}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
              <div className="min-w-0">{current && <AccessEditor key={current.id} account={current} caps={caps} />}</div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

/** What each Manager Workspace may do in Communication Settings itself (Super Workspace only). */
function Delegation() {
  const t = useT();
  const workspaces = useCommWorkspaces();
  const managers = (workspaces.data ?? []).filter((w) => w.level === 'MANAGER');
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <ShieldCheck className="size-4 text-primary" aria-hidden /> {t('Manager Workspace delegation')}
        </CardTitle>
        <CardDescription>{t('Choose, for each manager, what they may do with their own team’s email. Managers never see other managers’ accounts.')}</CardDescription>
      </CardHeader>
      <CardContent>
        {workspaces.isLoading ? (
          <Skeleton className="h-32" />
        ) : managers.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('There are no Manager Workspaces yet.')}</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="bg-muted/50 text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-start font-medium">{t('Manager Workspace')}</th>
                  {EMAIL_DELEGATION_RIGHTS.map((r) => (
                    <th key={r} className="px-2 py-2 text-center font-medium" title={t.maybe(EMAIL_DELEGATION_INFO[r].description)}>
                      {t.maybe(EMAIL_DELEGATION_INFO[r].label)}
                    </th>
                  ))}
                  <th className="px-3 py-2">
                    <span className="sr-only">{t('Save')}</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {managers.map((m) => (
                  <DelegationRow key={m.id} ws={m} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function DelegationRow({ ws }: { ws: CommWorkspaceOption }) {
  const t = useT();
  const refresh = useCommRefresh();
  const [rights, setRights] = useState<Set<EmailDelegationRight>>(() => new Set(ws.rights ?? []));
  const [state, setState] = useState<'idle' | 'saved' | string>('idle');
  const dirty = [...rights].sort().join() !== [...(ws.rights ?? [])].sort().join();
  const save = useMutation({
    mutationFn: () => api(`/communication-settings/delegations/${ws.id}`, { method: 'PUT', json: { rights: [...rights] } }),
    onSuccess: () => {
      setState('saved');
      void refresh();
    },
    onError: (e: Error) => setState(e.message),
  });
  return (
    <tr>
      <td className="px-3 py-2">
        <p className="font-medium">{ws.name}</p>
        <p className="text-xs text-muted-foreground">{t('{count} people', { count: ws.people.length })}</p>
      </td>
      {EMAIL_DELEGATION_RIGHTS.map((r) => (
        <td key={r} className="px-2 py-2 text-center">
          <input
            type="checkbox"
            className="size-4 accent-[hsl(var(--primary))]"
            aria-label={t('{right} for {name}', { right: t.maybe(EMAIL_DELEGATION_INFO[r].label), name: ws.name })}
            checked={rights.has(r)}
            onChange={(e) => {
              const next = new Set(rights);
              if (e.target.checked) next.add(r);
              else next.delete(r);
              setRights(next);
              setState('idle');
            }}
          />
        </td>
      ))}
      <td className="px-3 py-2 text-end">
        {state !== 'idle' && state !== 'saved' ? (
          <span role="alert" className="text-xs text-critical">
            {state}
          </span>
        ) : state === 'saved' && !dirty ? (
          <span role="status" className="text-xs text-success">
            {t('Saved.')}
          </span>
        ) : (
          <Button size="sm" variant={dirty ? 'default' : 'outline'} disabled={!dirty || save.isPending} onClick={() => save.mutate()}>
            <Check className="size-3.5" aria-hidden /> {t('Save')}
          </Button>
        )}
      </td>
    </tr>
  );
}
