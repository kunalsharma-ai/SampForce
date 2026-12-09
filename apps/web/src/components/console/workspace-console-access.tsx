'use client';

import {
  type ConsoleClientUsage,
  type ConsoleSectionAccess,
  type ConsoleSectionState,
  type ConsoleWorkspaceDetail,
  FEATURE_GROUPS,
  type FeatureKey,
  FEATURES,
  USAGE_METER_DEFS,
  USAGE_PERIOD_LABEL,
  USAGE_PERIODS,
  type UsageMeterKey,
  type UsagePeriod,
} from '@dealflow/types';
import { Badge, Button, Card, Input } from '@dealflow/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ErrorText, Field } from '@/components/revenue/tabs';
import { api } from '@/lib/api';
import { overrideFrom } from './client-usage-limits';

const STATE_LABEL: Record<ConsoleSectionState | '', string> = { '': 'As given above', allow: 'Allow', hide: 'Hide', lock: 'Lock (view only)', remove: 'Remove' };
const selectClass = 'h-8 rounded-md border border-input bg-surface px-2 text-sm';

/**
 * The Console's say on one Manager or Executive Workspace's sections (ADR 0140): allow, hide, lock or remove each of
 * the client's sections, over what the Super Workspace gave. Applies on the workspace's next request and below it.
 */
export function WorkspaceSectionsCard({ w, manage }: { w: ConsoleWorkspaceDetail; manage: boolean }) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState<ConsoleSectionAccess | null>(null);
  const [reason, setReason] = useState('');
  const editing = draft !== null;
  const save = useMutation({
    mutationFn: () => api<ConsoleWorkspaceDetail>(`/operator/workspaces/${encodeURIComponent(w.id)}/sections`, { method: 'PUT', json: { access: draft ?? {}, reason } }),
    onSuccess: (row) => {
      qc.setQueryData(['operator', 'workspaces', 'detail', w.id], row);
      void qc.invalidateQueries({ queryKey: ['operator', 'workspaces'] });
      setDraft(null);
      setReason('');
    },
  });
  const org = new Set(w.organisationFeatures);
  const inUse = new Set(w.features);
  const hidden = new Set(w.consoleHidden);
  const locked = new Set(w.consoleLocked);
  const access = draft ?? w.consoleAccess;
  const status = (k: FeatureKey) =>
    !inUse.has(k) ? <Badge tone="neutral">Not given</Badge> : hidden.has(k) ? <Badge tone="warning">Hidden</Badge> : locked.has(k) ? <Badge tone="warning">View only</Badge> : <Badge tone="success">In use</Badge>;
  const said = Object.keys(w.consoleAccess).length;
  return (
    <Card className="p-5" aria-labelledby="ws-sections-h" data-workspace-sections="">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id="ws-sections-h" className="font-medium">
            Sections from SampForce {said > 0 && <Badge tone="primary">{said} set here</Badge>}
          </h2>
          <p className="text-sm text-muted-foreground">What this workspace may use. The Console’s choice here wins over the Super Workspace’s and applies to the workspaces below it too.</p>
        </div>
        {manage && !editing && (
          <Button size="sm" variant="outline" onClick={() => setDraft({ ...w.consoleAccess })}>
            Change sections
          </Button>
        )}
      </div>
      <form
        className="mt-4 space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <div className="grid gap-x-6 gap-y-4 md:grid-cols-2">
          {FEATURE_GROUPS.map((group) => {
            const rows = FEATURES.filter((f) => f.group === group && org.has(f.key));
            if (!rows.length) return null;
            return (
              <fieldset key={group}>
                <legend className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{group}</legend>
                <ul className="divide-y divide-border/60 text-sm">
                  {rows.map((f) => (
                    <li key={f.key} className={`flex items-center justify-between gap-2 py-1.5 ${f.parent ? 'ps-4' : ''}`} data-section-row={f.key}>
                      <span title={f.description}>{f.label}</span>
                      {editing ? (
                        <select
                          className={selectClass}
                          aria-label={`${f.label} in ${w.name}`}
                          value={access[f.key] ?? ''}
                          onChange={(e) => {
                            const next = { ...access };
                            if (e.target.value) next[f.key] = e.target.value as ConsoleSectionState;
                            else delete next[f.key];
                            setDraft(next);
                          }}
                        >
                          {(Object.keys(STATE_LABEL) as (ConsoleSectionState | '')[]).map((s) => (
                            <option key={s} value={s}>
                              {STATE_LABEL[s]}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="flex items-center gap-1.5">
                          {access[f.key] && <span className="text-xs text-muted-foreground">Console: {STATE_LABEL[access[f.key]!].toLowerCase()}</span>}
                          {status(f.key)}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </fieldset>
            );
          })}
        </div>
        {editing && (
          <div className="space-y-3">
            <Field id="ws-sections-reason" label="Reason" hint="Recorded in the audit log, and in the client’s.">
              <Input id="ws-sections-reason" required minLength={3} value={reason} onChange={(e) => setReason(e.target.value)} />
            </Field>
            <ErrorText error={save.error} />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setDraft(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={save.isPending}>
                Save sections
              </Button>
            </div>
          </div>
        )}
      </form>
    </Card>
  );
}

type Cells = Record<string, string>;

/** Usage limits for this one workspace (ADR 0140), on top of the client's, with what its people used. */
export function WorkspaceUsageCard({ w, manage }: { w: ConsoleWorkspaceDetail; manage: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['operator', 'usage-limits', w.tenantId], queryFn: () => api<ConsoleClientUsage>(`/operator/usage-limits/clients/${w.tenantId}`) });
  const [cells, setCells] = useState<Cells | null>(null);
  const [reason, setReason] = useState('');
  const save = useMutation({
    mutationFn: () => api<ConsoleClientUsage>(`/operator/usage-limits/clients/${w.tenantId}/workspaces/${w.id}`, { method: 'PUT', json: { override: overrideFrom(cells ?? {}), reason } }),
    onSuccess: (row) => {
      qc.setQueryData(['operator', 'usage-limits', w.tenantId], row);
      setCells(null);
      setReason('');
    },
  });
  const mine = q.data?.workspaces.find((x) => x.id === w.id);
  const start = () => {
    const out: Cells = {};
    for (const [m, periods] of Object.entries(mine?.override ?? {})) for (const [p, v] of Object.entries(periods ?? {})) if (v !== null) out[`${m}.${p}`] = String(v);
    setCells(out);
  };
  return (
    <Card className="p-5" aria-labelledby="ws-usage-h" data-workspace-usage="">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id="ws-usage-h" className="font-medium">
            Usage limits for this workspace
          </h2>
          <p className="text-sm text-muted-foreground">Counted on this workspace’s own people, on top of the client’s limits. Empty: only the client’s.</p>
        </div>
        {manage && mine && cells === null && (
          <Button size="sm" variant="outline" onClick={start}>
            Change limits
          </Button>
        )}
      </div>
      <ErrorText error={q.error} />
      {q.data && mine && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs text-muted-foreground">
                  <th scope="col" className="py-1 pe-3 text-start font-medium">
                    Action
                  </th>
                  {USAGE_PERIODS.map((p) => (
                    <th key={p} scope="col" className="px-2 py-1 text-start font-medium">
                      {USAGE_PERIOD_LABEL[p]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {USAGE_METER_DEFS.map((m) => (
                  <tr key={m.key} className="border-t border-border/60" data-usage-row={m.key}>
                    <th scope="row" className="py-1.5 pe-3 text-start font-normal">
                      {m.label}
                    </th>
                    {USAGE_PERIODS.map((p) => {
                      const k = `${m.key as UsageMeterKey}.${p as UsagePeriod}`;
                      const limit = mine.override?.[m.key]?.[p];
                      return (
                        <td key={p} className="px-2 py-1.5">
                          {cells ? (
                            <Input
                              className="h-8 w-24"
                              inputMode="numeric"
                              aria-label={`${m.label}, ${USAGE_PERIOD_LABEL[p].toLowerCase()}, this workspace`}
                              placeholder="Client’s"
                              value={cells[k] ?? ''}
                              onChange={(e) => setCells({ ...cells, [k]: e.target.value })}
                            />
                          ) : (
                            <span className="tabular">
                              {mine.used[m.key]?.[p] ?? 0}
                              <span className="text-muted-foreground"> / {limit === undefined || limit === null ? 'client’s' : limit}</span>
                            </span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {cells && (
            <div className="mt-4 space-y-3">
              <Field id="ws-usage-reason" label="Reason" hint="Recorded in the audit log.">
                <Input id="ws-usage-reason" required minLength={3} value={reason} onChange={(e) => setReason(e.target.value)} />
              </Field>
              <ErrorText error={save.error} />
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setCells(null)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={save.isPending}>
                  Save limits
                </Button>
              </div>
            </div>
          )}
        </form>
      )}
    </Card>
  );
}
