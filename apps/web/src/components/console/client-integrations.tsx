'use client';

import { Badge, Button, Card, cn, Input, Skeleton } from '@dealflow/ui';
import {
  type ClientIntegrationAccess,
  type ConsoleClientIntegrationRow,
  type ConsoleIntegrationRow,
  INTEGRATION_AVAILABILITY_LABELS,
  INTEGRATION_CATEGORY_LABELS,
  ORG_INTEGRATION_STATE_LABELS,
} from '@dealflow/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { ErrorText, Field } from '@/components/revenue/tabs';
import { api } from '@/lib/api';
import { AVAILABILITY_TONE, STATE_TONE } from '@/lib/org-integrations';
import { selectClass, toLimit } from '@/app/operator/console-ui';

const MODE_LABEL: Record<ClientIntegrationAccess['mode'], string> = { default: 'Follow the plan', allow: 'Always allow', block: 'Block' };

/** One client's access to one entry: follow the plan, allow or block, the paid add-on, and its own limits. */
function AccessEditor({ tenantId, row, onDone }: { tenantId: string; row: ConsoleClientIntegrationRow; onDone: () => void }) {
  const qc = useQueryClient();
  const a = row.access;
  const [mode, setMode] = useState<ClientIntegrationAccess['mode']>(a?.mode ?? 'default');
  const [addOn, setAddOn] = useState(a?.addOn ?? false);
  const [maxConn, setMaxConn] = useState(a?.maxConnections?.toString() ?? '');
  const [calls, setCalls] = useState(a?.monthlyCalls?.toString() ?? '');
  const [note, setNote] = useState(a?.note ?? '');
  const save = useMutation({
    mutationFn: () => api(`/operator/clients/${tenantId}/integrations/${row.key}`, { method: 'PUT', json: { mode, addOn, maxConnections: toLimit(maxConn), monthlyCalls: toLimit(calls), note: note.trim() || null } }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['operator', 'client-integrations', tenantId] });
      onDone();
    },
  });
  return (
    <form
      className="grid gap-3 border-t border-border p-4 sm:grid-cols-2"
      data-access-editor={row.key}
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <Field id={`mode-${row.key}`} label="Access">
        <select id={`mode-${row.key}`} className={selectClass} value={mode} onChange={(e) => setMode(e.target.value as ClientIntegrationAccess['mode'])}>
          {Object.entries(MODE_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </Field>
      <label className="flex items-center gap-2 self-end pb-2 text-sm">
        <input type="checkbox" className="size-4 accent-primary" checked={addOn} onChange={(e) => setAddOn(e.target.checked)} />
        Paid add-on bought (recorded in the subscription history)
      </label>
      <Field id={`cmax-${row.key}`} label="Connections (empty: catalogue limit)">
        <Input id={`cmax-${row.key}`} inputMode="numeric" value={maxConn} onChange={(e) => setMaxConn(e.target.value)} />
      </Field>
      <Field id={`ccalls-${row.key}`} label="Calls per month (empty: catalogue limit)">
        <Input id={`ccalls-${row.key}`} inputMode="numeric" value={calls} onChange={(e) => setCalls(e.target.value)} />
      </Field>
      <Field id={`cnote-${row.key}`} label="Note for SampForce staff" className="sm:col-span-2">
        <Input id={`cnote-${row.key}`} value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <ErrorText error={save.error} />
      <div className="flex gap-2 sm:col-span-2">
        <Button type="submit" size="sm" disabled={save.isPending}>
          {save.isPending ? 'Saving…' : 'Save'}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/**
 * Prepares a connection for the client (Kunal: "Console prepares, Super activates"): a name and the non-secret values
 * only. The client's Super Workspace sees it as "Prepared by SampForce", adds its keys, tests and switches it on.
 */
function PrepareForm({ tenantId, entry, editing, onDone }: { tenantId: string; entry: ConsoleIntegrationRow; editing?: { id: string; label: string; values: Record<string, string> }; onDone: () => void }) {
  const qc = useQueryClient();
  const plain = (entry.fields ?? []).filter((f) => f.kind !== 'secret');
  const [label, setLabel] = useState(editing?.label ?? entry.name);
  const [values, setValues] = useState<Record<string, string>>(editing?.values ?? {});
  const save = useMutation({
    mutationFn: () => {
      const json = { key: entry.key, label, values: Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim())) };
      return editing
        ? api(`/operator/clients/${tenantId}/integrations/prepared/${editing.id}`, { method: 'PUT', json })
        : api(`/operator/clients/${tenantId}/integrations/prepared`, { method: 'POST', json });
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['operator', 'client-integrations', tenantId] });
      onDone();
    },
  });
  return (
    <form
      className="space-y-3 border-t border-border bg-muted/30 p-4"
      data-prepare-form={entry.key}
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <p className="text-sm text-muted-foreground">Fill in what you know. Keys and passwords are left for the client: SampForce never enters them, and the client tests and switches the connection on.</p>
      <Field id={`p-label-${entry.key}`} label="Name for the connection">
        <Input id={`p-label-${entry.key}`} required value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} />
      </Field>
      {plain.map((f) => (
        <Field key={f.key} id={`p-${entry.key}-${f.key}`} label={f.label}>
          {f.kind === 'select' ? (
            <select id={`p-${entry.key}-${f.key}`} className={selectClass} value={values[f.key] ?? f.defaultValue ?? ''} onChange={(e) => setValues((s) => ({ ...s, [f.key]: e.target.value }))}>
              {(f.options ?? []).map((o) => (
                <option key={o}>{o}</option>
              ))}
            </select>
          ) : (
            <Input id={`p-${entry.key}-${f.key}`} value={values[f.key] ?? ''} placeholder={f.placeholder} onChange={(e) => setValues((s) => ({ ...s, [f.key]: e.target.value }))} />
          )}
        </Field>
      ))}
      <ErrorText error={save.error} />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={save.isPending || !label.trim()}>
          {save.isPending ? 'Saving…' : editing ? 'Save' : 'Prepare for the client'}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** The client's Integrations tab: what it may use, its own limits and add-ons, and its connections (state only). */
export function ClientIntegrationsCard({ tenantId, admin }: { tenantId: string; admin: boolean }) {
  const qc = useQueryClient();
  const rows = useQuery({ queryKey: ['operator', 'client-integrations', tenantId], queryFn: () => api<ConsoleClientIntegrationRow[]>(`/operator/clients/${tenantId}/integrations`) });
  const catalogue = useQuery({ enabled: admin, queryKey: ['operator', 'integrations'], queryFn: () => api<ConsoleIntegrationRow[]>('/operator/integrations') });
  const [q, setQ] = useState('');
  const [onlyUsed, setOnlyUsed] = useState(false);
  const [open, setOpen] = useState<{ key: string; what: 'access' | 'prepare'; edit?: { id: string; label: string; values: Record<string, string> } } | null>(null);
  const withdraw = useMutation({
    mutationFn: (id: string) => api(`/operator/clients/${tenantId}/integrations/prepared/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['operator', 'client-integrations', tenantId] }),
  });
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (rows.data ?? []).filter((r) => r.status !== 'built_in' && r.status !== 'coming_soon' && (!onlyUsed || r.connections.length > 0 || r.access) && (!needle || r.name.toLowerCase().includes(needle)));
  }, [rows.data, q, onlyUsed]);

  if (rows.isPending) return <Skeleton className="h-64" />;
  if (rows.error) return <ErrorText error={rows.error} />;
  const connected = (rows.data ?? []).reduce((n, r) => n + r.connections.filter((c) => c.state === 'connected').length, 0);

  return (
    <Card className="space-y-4 p-5" aria-labelledby="ci-h" data-client-integrations>
      <div>
        <h2 id="ci-h" className="font-medium">
          Integrations
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          What this client may connect, its add-ons and limits, and its connections ({connected} connected). The client’s Super Workspace enters keys, tests and switches connections on; you see only their state.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full max-w-xs">
          <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" aria-label="Search integrations" placeholder="Search integrations" value={q} onChange={(e) => setQ(e.target.value)} className="ps-9" />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-4 accent-primary" checked={onlyUsed} onChange={(e) => setOnlyUsed(e.target.checked)} /> Only connected or changed
        </label>
      </div>
      <ErrorText error={withdraw.error} />
      <div className="divide-y divide-border rounded-lg border border-border">
        {shown.map((r) => {
          const entry = catalogue.data?.find((e) => e.key === r.key);
          return (
            <div key={r.key} data-client-integration={r.key}>
              <div className="flex flex-wrap items-center gap-2 p-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{r.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {INTEGRATION_CATEGORY_LABELS[r.category]}
                    {r.access ? ` · ${MODE_LABEL[r.access.mode]}${r.access.addOn ? ', add-on bought' : ''}` : ''}
                    {r.availability.maxConnections !== null ? ` · up to ${r.availability.maxConnections}` : ''}
                  </p>
                </div>
                <Badge tone={AVAILABILITY_TONE[r.availability.state]}>{INTEGRATION_AVAILABILITY_LABELS[r.availability.state]}</Badge>
                {admin && (
                  <>
                    <Button size="sm" variant="outline" onClick={() => setOpen(open?.key === r.key && open.what === 'access' ? null : { key: r.key, what: 'access' })}>
                      Access
                    </Button>
                    {entry && (
                      <Button size="sm" variant="outline" onClick={() => setOpen(open?.key === r.key && open.what === 'prepare' ? null : { key: r.key, what: 'prepare' })}>
                        Prepare
                      </Button>
                    )}
                  </>
                )}
              </div>
              {r.connections.length > 0 && (
                <ul className="space-y-1 px-3 pb-3">
                  {r.connections.map((c) => (
                    <li key={c.id} className={cn('flex flex-wrap items-center gap-2 text-sm')} data-client-connection={c.state}>
                      <Badge tone={STATE_TONE[c.state]}>{ORG_INTEGRATION_STATE_LABELS[c.state]}</Badge>
                      <span>{c.label}</span>
                      {c.prepared && admin && (
                        <>
                          {entry && (
                            <Button size="sm" variant="ghost" onClick={() => setOpen({ key: r.key, what: 'prepare', edit: { id: c.id, label: c.label, values: c.values ?? {} } })}>
                              Edit
                            </Button>
                          )}
                          <Button size="sm" variant="ghost" className="text-critical" disabled={withdraw.isPending} onClick={() => withdraw.mutate(c.id)}>
                            Withdraw
                          </Button>
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {open?.key === r.key && open.what === 'access' && <AccessEditor tenantId={tenantId} row={r} onDone={() => setOpen(null)} />}
              {open?.key === r.key && open.what === 'prepare' && entry && <PrepareForm key={open.edit?.id ?? 'new'} tenantId={tenantId} entry={entry} editing={open.edit} onDone={() => setOpen(null)} />}
            </div>
          );
        })}
        {shown.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">Nothing matches.</p>}
      </div>
    </Card>
  );
}
