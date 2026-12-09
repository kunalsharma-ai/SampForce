'use client';

import { Badge, Button, Card, cn, Input, Skeleton } from '@dealflow/ui';
import { type ClientIntegrationAccess, type ConsoleClientIntegrationRow, INTEGRATION_AVAILABILITY_LABELS, INTEGRATION_CATEGORY_LABELS, ORG_INTEGRATION_STATE_LABELS } from '@dealflow/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatDateTime } from '@/components/crm/follow-ups';
import { ErrorText } from '@/components/revenue/tabs';
import { api } from '@/lib/api';
import { AVAILABILITY_TONE, STATE_TONE } from '@/lib/org-integrations';
import { IntegrationActivity } from './integration-activity';

/** The choices for one company (ADR 0137): give it, take it away, or leave the default (offered to all, or not given). */
const modes = (row: ConsoleClientIntegrationRow): { value: ClientIntegrationAccess['mode']; label: string }[] => [
  { value: 'default', label: row.offeredByDefault ? 'Default (on)' : 'Not given' },
  { value: 'allow', label: 'Given' },
  { value: 'block', label: 'Taken away' },
];

/** One company's choice for one integration: the default, Given to this company, or Taken away. Nothing else. */
function Override({ tenantId, row, admin }: { tenantId: string; row: ConsoleClientIntegrationRow; admin: boolean }) {
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: (mode: ClientIntegrationAccess['mode']) => api(`/operator/clients/${tenantId}/integrations/${row.key}`, { method: 'PUT', json: { mode, note: row.access?.note ?? null } }),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: ['operator', 'client-integrations', tenantId] }), qc.invalidateQueries({ queryKey: ['operator', 'integrations'] })]),
  });
  const mode = row.access?.mode ?? 'default';
  return (
    <div className="flex flex-col items-end gap-1">
      <div role="radiogroup" aria-label={`${row.name} for this company`} className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5">
        {modes(row).map((m) => (
          <button
            key={m.value}
            type="button"
            role="radio"
            aria-checked={mode === m.value}
            disabled={!admin || save.isPending}
            onClick={() => mode !== m.value && save.mutate(m.value)}
            className={cn('rounded-md px-2.5 py-1 text-xs font-medium transition-colors', mode === m.value ? (m.value === 'block' ? 'bg-critical text-critical-foreground' : m.value === 'allow' ? 'bg-success text-success-foreground' : 'bg-background shadow-sm') : 'text-muted-foreground hover:text-foreground')}
          >
            {m.label}
          </button>
        ))}
      </div>
      <ErrorText error={save.error} />
    </div>
  );
}

/**
 * The client's Integrations tab in the Console (ADR 0105): for each integration, whether this company may connect it
 * (its plan, or an override: Enabled / Disabled for this company), and what it has connected, read-only: account,
 * who connected it, when, and its state. The company's Super Workspace connects; SampForce never sees keys.
 */
export function ClientIntegrationsCard({ tenantId, admin }: { tenantId: string; admin: boolean }) {
  const rows = useQuery({ queryKey: ['operator', 'client-integrations', tenantId], queryFn: () => api<ConsoleClientIntegrationRow[]>(`/operator/clients/${tenantId}/integrations`) });
  const [q, setQ] = useState('');
  const [onlyUsed, setOnlyUsed] = useState(true);
  const [log, setLog] = useState(false);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (rows.data ?? [])
      .filter((r) => r.status !== 'coming_soon' && (!onlyUsed || needle || r.availability.state === 'available' || r.connections.length > 0 || r.access) && (!needle || r.name.toLowerCase().includes(needle)))
      .sort((a, b) => Number(b.availability.state === 'available') - Number(a.availability.state === 'available') || b.connections.length - a.connections.length || a.name.localeCompare(b.name));
  }, [rows.data, q, onlyUsed]);

  if (rows.isPending) return <Skeleton className="h-64" />;
  if (rows.error) return <ErrorText error={rows.error} />;
  const all = rows.data ?? [];
  const connected = all.reduce((n, r) => n + r.connections.filter((c) => c.state === 'connected' || c.state === 'untested').length, 0);
  const overrides = all.filter((r) => r.access && r.access.mode !== 'default').length;
  const given = all.filter((r) => r.availability.state === 'available').length;

  return (
    <Card className="space-y-4 p-5" aria-labelledby="ci-h" data-client-integrations>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="ci-h" className="font-medium">
            Integrations
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            What this company’s Super Workspace sees on its Integrations page ({given} given, {connected} connected, {overrides} choice{overrides === 1 ? '' : 's'} made here). Every company gets SampBidx, SampConnect, the SampConnect calendar and Email (SMTP); anything else appears only when you press Given. Search to give another tool. The company connects and tests; you see the state, never the keys.
          </p>
        </div>
        <Button size="sm" variant="outline" aria-expanded={log} onClick={() => setLog((x) => !x)}>
          {log ? 'Hide audit log' : 'Audit log'}
        </Button>
      </div>
      {log && <IntegrationActivity client={tenantId} />}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full max-w-xs">
          <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" aria-label="Search integrations" placeholder="Search integrations" value={q} onChange={(e) => setQ(e.target.value)} className="ps-9" />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-4 accent-primary" checked={onlyUsed} onChange={(e) => setOnlyUsed(e.target.checked)} /> Only what this company has
        </label>
      </div>
      <div className="divide-y divide-border rounded-lg border border-border">
        {shown.map((r) => (
          <div key={r.key} data-client-integration={r.key}>
            <div className="flex flex-wrap items-center gap-2 p-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{r.name}</p>
                <p className="text-xs text-muted-foreground">
                  {INTEGRATION_CATEGORY_LABELS[r.category]}
                  {r.access?.mode === 'allow' ? ' · given to this company' : r.access?.mode === 'block' ? ' · taken away from this company' : r.offeredByDefault ? ' · every company' : r.availability.via === 'kept' ? ' · connected before; keeps working' : r.availability.via === 'plan' ? ' · in its plan' : ''}
                </p>
              </div>
              <Badge tone={AVAILABILITY_TONE[r.availability.state]}>{r.availability.state === 'available' ? 'Has it' : INTEGRATION_AVAILABILITY_LABELS[r.availability.state]}</Badge>
              <Override tenantId={tenantId} row={r} admin={admin} />
            </div>
            {r.connections.length > 0 && (
              <ul className="space-y-1 px-3 pb-3">
                {r.connections.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center gap-2 text-sm" data-client-connection={c.state}>
                    <Badge tone={STATE_TONE[c.state]}>{ORG_INTEGRATION_STATE_LABELS[c.state]}</Badge>
                    <span className="font-medium">{c.label}</span>
                    <span className="text-xs text-muted-foreground">
                      {[c.account, c.connectedBy ? `by ${c.connectedBy}` : null, `since ${formatDateTime(c.createdAt)}`, c.lastTestedAt ? `tested ${formatDateTime(c.lastTestedAt)}` : null].filter(Boolean).join(' · ')}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
        {shown.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">Nothing matches.</p>}
      </div>
    </Card>
  );
}
