'use client';

import { type ConsoleClientUsage, USAGE_METER_DEFS, USAGE_PERIOD_LABEL, USAGE_PERIODS, type UsageLimitsOverride, type UsageMeterKey, type UsagePeriod } from '@dealflow/types';
import { Badge, Button, Card, Input } from '@dealflow/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ErrorText, Field } from '@/components/revenue/tabs';
import { api } from '@/lib/api';

type Cells = Record<string, string>;
const key = (m: UsageMeterKey, p: UsagePeriod) => `${m}.${p}`;

function cellsOf(override: UsageLimitsOverride | null): Cells {
  const out: Cells = {};
  for (const [m, periods] of Object.entries(override ?? {})) for (const [p, v] of Object.entries(periods ?? {})) out[`${m}.${p}`] = v === null ? 'none' : String(v);
  return out;
}

/** Empty = the plan's; a number = this client's limit; "none" = no limit for this client. */
export function overrideFrom(cells: Cells): UsageLimitsOverride | null {
  const out: UsageLimitsOverride = {};
  for (const [k, raw] of Object.entries(cells)) {
    const v = raw.trim().toLowerCase();
    if (!v) continue;
    const [m, p] = k.split('.') as [UsageMeterKey, UsagePeriod];
    if (v === 'none') (out[m] ??= {})[p] = null;
    else if (/^\d+$/.test(v)) (out[m] ??= {})[p] = Number(v);
  }
  return Object.keys(out).length ? out : null;
}

/**
 * The client's usage limits (ADR 0140): the plan's limit, this client's own (over the plan's) and what it has used in
 * the current day, week, month and in total. Changes apply on the client's next request and are audited.
 */
export function ClientUsageLimitsCard({ tenantId, admin }: { tenantId: string; admin: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['operator', 'usage-limits', tenantId], queryFn: () => api<ConsoleClientUsage>(`/operator/usage-limits/clients/${tenantId}`) });
  const [cells, setCells] = useState<Cells | null>(null);
  const [reason, setReason] = useState('');
  const editing = cells !== null;
  const save = useMutation({
    mutationFn: () => api<ConsoleClientUsage>(`/operator/usage-limits/clients/${tenantId}`, { method: 'PUT', json: { override: overrideFrom(cells ?? {}), reason } }),
    onSuccess: (row) => {
      qc.setQueryData(['operator', 'usage-limits', tenantId], row);
      setCells(null);
      setReason('');
    },
  });
  const u = q.data;
  return (
    <Card className="p-5" aria-labelledby="usage-h" data-client-usage="">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="usage-h" className="font-medium">
            Usage limits
          </h2>
          <p className="text-sm text-muted-foreground">
            How many times this client may press each counted button. {u ? `Periods follow the client’s time zone (${u.timeZone}).` : ''}
          </p>
        </div>
        {admin && u && !editing && (
          <Button size="sm" variant="outline" onClick={() => setCells(cellsOf(u.override))}>
            Change limits
          </Button>
        )}
      </div>
      <ErrorText error={q.error} />
      {u && (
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
                  <tr key={m.key} className="border-t border-border/60 align-top" data-usage-row={m.key}>
                    <th scope="row" className="py-2 pe-3 text-start font-normal" title={m.description}>
                      {m.label}
                    </th>
                    {USAGE_PERIODS.map((p) => {
                      const plan = u.planUsage[m.key]?.[p];
                      const own = u.override?.[m.key]?.[p];
                      const limit = u.effective[m.key]?.[p];
                      const used = u.used[m.key]?.[p] ?? 0;
                      const spent = limit !== undefined && used >= limit;
                      return (
                        <td key={p} className="px-2 py-2">
                          {editing ? (
                            <Input
                              className="h-8 w-24"
                              inputMode="numeric"
                              aria-label={`${m.label}, ${USAGE_PERIOD_LABEL[p].toLowerCase()}`}
                              placeholder={plan === undefined ? 'Plan: none' : `Plan: ${plan}`}
                              value={cells[key(m.key, p)] ?? ''}
                              onChange={(e) => setCells({ ...cells, [key(m.key, p)]: e.target.value })}
                            />
                          ) : (
                            <div className="space-y-0.5">
                              <p className="tabular">
                                <span className={spent ? 'font-semibold text-critical' : ''}>{used}</span>
                                <span className="text-muted-foreground"> / {limit === undefined ? '∞' : limit}</span>
                              </p>
                              {own !== undefined && (
                                <Badge tone="primary" className="text-[10px]">
                                  Client’s own
                                </Badge>
                              )}
                            </div>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {editing ? (
            <div className="mt-4 space-y-3">
              <p className="text-xs text-muted-foreground">Empty: the plan’s limit ({u.planName.replace('SampForce ', '')}). A number: this client’s own limit. Type none for no limit.</p>
              <Field id="usage-reason" label="Reason" hint="Recorded in the audit log.">
                <Input id="usage-reason" required minLength={3} value={reason} onChange={(e) => setReason(e.target.value)} />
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
          ) : (
            <p className="mt-3 text-xs text-muted-foreground">Used now / limit. ∞ means no limit.</p>
          )}
        </form>
      )}
    </Card>
  );
}
