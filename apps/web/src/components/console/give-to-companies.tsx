'use client';

import { Badge, Button, cn, Input, Skeleton } from '@dealflow/ui';
import { type ClientIntegrationMode, type ConsoleIntegrationClientRow, type ConsoleIntegrationRow, INTEGRATION_AVAILABILITY_LABELS } from '@dealflow/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { ErrorText } from '@/components/revenue/tabs';
import { api } from '@/lib/api';
import { AVAILABILITY_TONE } from '@/lib/org-integrations';

/** Back to "not given" where that hides it; otherwise (offered to all, in a plan, already connected) a block. */
function takeAway(row: ConsoleIntegrationRow, c: ConsoleIntegrationClientRow): ClientIntegrationMode {
  return c.mode === 'allow' && !row.offeredByDefault && row.permission === 'chosen_companies' && c.connections === 0 ? 'default' : 'block';
}

/**
 * Give one integration to chosen companies (ADR 0142): each company's Super Workspace sees it on its Integrations page
 * only once it is given here (or its plan includes it by the Console's choice). Take away hides it again; a company
 * that already connected it keeps its connection unless it is taken away.
 */
export function GiveToCompanies({ row, onDone }: { row: ConsoleIntegrationRow; onDone: () => void }) {
  const qc = useQueryClient();
  const key = ['operator', 'integration-clients', row.key] as const;
  const clients = useQuery({ queryKey: key, queryFn: () => api<ConsoleIntegrationClientRow[]>(`/operator/integrations/${row.key}/clients`) });
  const [q, setQ] = useState('');
  const save = useMutation({
    mutationFn: ({ tenantId, mode }: { tenantId: string; mode: ClientIntegrationMode }) => api(`/operator/clients/${tenantId}/integrations/${row.key}`, { method: 'PUT', json: { mode } }),
    onSuccess: (_, v) =>
      Promise.all([qc.invalidateQueries({ queryKey: key }), qc.invalidateQueries({ queryKey: ['operator', 'integrations'] }), qc.invalidateQueries({ queryKey: ['operator', 'client-integrations', v.tenantId] })]),
  });
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (clients.data ?? []).filter((c) => !needle || c.client.toLowerCase().includes(needle));
  }, [clients.data, q]);
  const given = (clients.data ?? []).filter((c) => c.state === 'available').length;

  return (
    <div className="space-y-3 border-t border-border bg-muted/20 p-4" data-give-to-companies={row.key}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-medium">Give {row.name} to companies</p>
          <p className="text-xs text-muted-foreground">
            {row.offeredByDefault
              ? 'Every company is offered this one. Take it away from a company here if it should not have it.'
              : 'Only the companies you give it to see it on their Integrations page. Their Super Workspace then connects it with its own keys.'}{' '}
            {given} of {clients.data?.length ?? 0} companies have it now.
          </p>
        </div>
        <Button size="sm" variant="ghost" onClick={onDone}>
          Close
        </Button>
      </div>
      <div className="relative max-w-xs">
        <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input type="search" aria-label="Search companies" placeholder="Search companies" value={q} onChange={(e) => setQ(e.target.value)} className="ps-9" />
      </div>
      <ErrorText error={save.error} />
      {clients.isPending ? (
        <Skeleton className="h-24" />
      ) : clients.error ? (
        <ErrorText error={clients.error} />
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border bg-surface" aria-label={`Companies for ${row.name}`}>
          {shown.map((c) => {
            const has = c.state === 'available';
            const busy = save.isPending && save.variables?.tenantId === c.tenantId;
            return (
              <li key={c.tenantId} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm" data-give-client={c.client} data-give-tenant={c.tenantId} data-give-state={c.state}>
                <span className="min-w-0 flex-1 truncate font-medium">{c.client}</span>
                {c.connections > 0 && <span className="text-xs text-muted-foreground">{c.connections} connected</span>}
                <Badge tone={AVAILABILITY_TONE[c.state]}>{has ? (c.mode === 'allow' ? 'Given' : 'Has it') : INTEGRATION_AVAILABILITY_LABELS[c.state]}</Badge>
                {has ? (
                  <Button size="sm" variant="outline" className={cn('text-critical')} disabled={busy} onClick={() => save.mutate({ tenantId: c.tenantId, mode: takeAway(row, c) })} aria-label={`Take ${row.name} away from ${c.client}`}>
                    Take away
                  </Button>
                ) : (
                  <Button size="sm" disabled={busy} onClick={() => save.mutate({ tenantId: c.tenantId, mode: 'allow' })} aria-label={`Give ${row.name} to ${c.client}`}>
                    Give
                  </Button>
                )}
              </li>
            );
          })}
          {shown.length === 0 && <li className="p-4 text-center text-sm text-muted-foreground">No company matches.</li>}
        </ul>
      )}
    </div>
  );
}
