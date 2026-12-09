'use client';

import { Badge, Button, Card, cn, Input, Skeleton } from '@dealflow/ui';
import {
  CONSOLE_INTEGRATION_PERMISSION_LABELS,
  type ConsoleConnectionRow,
  type ConsoleIntegrationPermission,
  type ConsoleIntegrationRow,
  type ConsoleIntegrationTypeInput,
  INTEGRATION_AVAILABILITY_LABELS,
  INTEGRATION_CATEGORIES,
  INTEGRATION_CATEGORY_LABELS,
  INTEGRATION_FIELD_KINDS,
  type IntegrationCategory,
  type IntegrationFieldKind,
  type IntegrationLimits,
  ORG_INTEGRATION_STATE_LABELS,
  type OperatorPlanRow,
} from '@dealflow/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Search, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { PageHeader } from '@/components/page-header';
import { GiveToCompanies } from '@/components/console/give-to-companies';
import { IntegrationActivity } from '@/components/console/integration-activity';
import { ErrorText, Field, Tabs } from '@/components/revenue/tabs';
import { api } from '@/lib/api';
import { formatDateTime } from '@/components/crm/follow-ups';
import { CATEGORY_TILE, initials, STATE_TONE } from '@/lib/org-integrations';
import { selectClass, toLimit } from '../console-ui';
import { can, useOperator } from '../operator-shell';

const KEY = ['operator', 'integrations'] as const;

/** The few offered to every company first, then tools added here, then given ones, then the rest (ADR 0137). */
const rank = (r: ConsoleIntegrationRow) => (r.offeredByDefault ? 0 : r.consoleMade ? 1 : r.permission !== 'chosen_companies' || r.overrides.allowed ? 2 : 3);

const PERMISSION_TONE: Record<ConsoleIntegrationPermission, 'success' | 'primary' | 'warning' | 'neutral' | 'accent'> = { enabled: 'success', selected_plans: 'primary', chosen_companies: 'accent', restricted: 'warning', disabled: 'neutral' };

function PermissionBadge({ p }: { p: ConsoleIntegrationPermission }) {
  return (
    <Badge tone={PERMISSION_TONE[p]} data-permission={p}>
      {CONSOLE_INTEGRATION_PERMISSION_LABELS[p]}
    </Badge>
  );
}

/**
 * The permission, and nothing else (Kunal, 2026-11-30): is the integration on, and for which plans. No keys, no
 * connections, no limits here: the company's Super Workspace connects, and limits have their own tab.
 */
function PermissionEditor({ row, plans, onDone }: { row: ConsoleIntegrationRow; plans: OperatorPlanRow[]; onDone: () => void }) {
  const qc = useQueryClient();
  const all = plans.map((p) => p.code as string);
  const [mode, setMode] = useState<ConsoleIntegrationPermission>(row.permission);
  const [picked, setPicked] = useState<string[]>(row.plansIncluded);
  const save = useMutation({
    mutationFn: () =>
      api<ConsoleIntegrationRow>(`/operator/integrations/${row.key}/permission`, {
        method: 'PUT',
        json:
          mode === 'disabled'
            ? { enabled: false, plans: row.settings.plans }
            : { enabled: true, plans: mode === 'chosen_companies' ? null : mode === 'enabled' ? all : mode === 'restricted' ? [] : all.filter((c) => picked.includes(c)) },
      }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: KEY });
      onDone();
    },
  });
  // Outside the few offered to everyone, an integration reaches only the companies it is given to (ADR 0137).
  const options: { value: ConsoleIntegrationPermission; label: string; hint: string }[] = [
    ...(row.offeredByDefault ? [] : [{ value: 'chosen_companies' as const, label: 'Chosen companies only', hint: 'Only the companies you give it to with Give to companies. Nobody else sees it.' }]),
    { value: 'enabled', label: 'Enabled', hint: 'Every plan can connect it.' },
    { value: 'selected_plans', label: 'Available for selected plans', hint: 'Only the plans you tick.' },
    ...(row.offeredByDefault ? [{ value: 'restricted' as const, label: 'Restricted', hint: 'No plan; only companies you give it to one by one.' }] : []),
    { value: 'disabled', label: 'Disabled', hint: 'Hidden from every company. Existing connections stop working.' },
  ];
  return (
    <form
      className="space-y-3 border-t border-border bg-muted/20 p-4"
      data-permission-editor={row.key}
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Who may connect {row.name}</legend>
        {options.map((o) => (
          <label key={o.value} className="flex items-start gap-2 text-sm">
            <input type="radio" className="mt-1" name={`perm-${row.key}`} checked={mode === o.value} onChange={() => setMode(o.value)} />
            <span>
              <span className="font-medium">{o.label}</span> <span className="text-muted-foreground">· {o.hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {mode === 'selected_plans' && (
        <div className="flex flex-wrap gap-3 ps-6" role="group" aria-label="Plans">
          {plans.map((p) => (
            <label key={p.code} className="flex items-center gap-1.5 text-sm">
              <input type="checkbox" className="size-4 accent-primary" checked={picked.includes(p.code)} onChange={() => setPicked((x) => (x.includes(p.code) ? x.filter((c) => c !== p.code) : [...x, p.code]))} />
              {p.name}
            </label>
          ))}
        </div>
      )}
      <p className="text-xs text-muted-foreground">Each company’s Super Workspace connects it with its own account or keys. SampForce never sees them.</p>
      <ErrorText error={save.error} />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={save.isPending || (mode === 'selected_plans' && picked.length === 0)}>
          {save.isPending ? 'Saving…' : 'Save permission'}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

interface FieldDraft {
  key: string;
  label: string;
  kind: IntegrationFieldKind;
  required: boolean;
}

const emptyType = (): { name: string; category: IntegrationCategory; description: string; baseUrl: string; authType: 'none' | 'bearer' | 'header' | 'basic' | 'query'; authName: string; authValue: string; authPass: string; fields: FieldDraft[]; testPath: string; testMethod: 'GET' | 'POST'; okPath: string; accountPath: string; setup: string; docsUrl: string; tier: 'all' | 'growth' | 'business' } => ({
  name: '',
  category: 'custom',
  description: '',
  baseUrl: 'https://',
  authType: 'bearer',
  authName: '',
  authValue: '{api_key}',
  authPass: '',
  fields: [{ key: 'api_key', label: 'API key', kind: 'secret', required: true }],
  testPath: '',
  testMethod: 'GET',
  okPath: '',
  accountPath: '',
  setup: '',
  docsUrl: '',
  tier: 'all',
});

function fromRow(r: ConsoleIntegrationRow): ReturnType<typeof emptyType> {
  const a = r.auth ?? { type: 'none' as const };
  return {
    name: r.name,
    category: r.category,
    description: r.description,
    baseUrl: r.baseUrl ?? '',
    authType: a.type === 'custom' || a.type === 'oauth2' ? 'none' : a.type,
    authName: a.type === 'header' ? a.header : a.type === 'query' ? a.param : a.type === 'basic' ? a.user : '',
    authValue: a.type === 'bearer' ? a.token : a.type === 'header' || a.type === 'query' ? a.value : '',
    authPass: a.type === 'basic' ? a.pass : '',
    fields: (r.fields ?? []).map((f) => ({ key: f.key, label: f.label, kind: f.kind, required: !!f.required })),
    testPath: r.test?.path ?? '',
    testMethod: r.test?.method === 'POST' ? 'POST' : 'GET',
    okPath: r.test?.okPath ?? '',
    accountPath: r.test?.accountPath ?? '',
    setup: (r.setup ?? []).join('\n'),
    docsUrl: r.docsUrl ?? '',
    tier: r.tier,
  };
}

function toInput(d: ReturnType<typeof emptyType>): ConsoleIntegrationTypeInput {
  const auth: ConsoleIntegrationTypeInput['auth'] =
    d.authType === 'bearer' ? { type: 'bearer', token: d.authValue } : d.authType === 'header' ? { type: 'header', header: d.authName, value: d.authValue } : d.authType === 'basic' ? { type: 'basic', user: d.authName, pass: d.authPass } : d.authType === 'query' ? { type: 'query', param: d.authName, value: d.authValue } : { type: 'none' };
  return {
    name: d.name,
    category: d.category,
    description: d.description,
    baseUrl: d.baseUrl,
    auth,
    fields: d.fields.map((f) => ({ key: f.key, label: f.label, kind: f.kind, ...(f.required ? { required: true } : {}) })),
    test: d.testPath.trim() ? { method: d.testMethod, path: d.testPath.trim(), ...(d.okPath.trim() ? { okPath: d.okPath.trim() } : {}), ...(d.accountPath.trim() ? { accountPath: d.accountPath.trim() } : {}) } : null,
    setup: d.setup.split('\n').map((l) => l.trim()).filter(Boolean),
    docsUrl: d.docsUrl.trim() || null,
    tier: d.tier,
  };
}

/**
 * A new connection type the Console adds to the catalogue. It describes the provider's address, how keys are sent and
 * how to test them; each company's Super Workspace enters its own keys (ADR 0104/0105).
 */
function TypeForm({ row, onDone }: { row?: ConsoleIntegrationRow; onDone: (saved?: ConsoleIntegrationRow) => void }) {
  const qc = useQueryClient();
  const [d, setD] = useState(row ? fromRow(row) : emptyType());
  const set = <K extends keyof typeof d>(k: K, v: (typeof d)[K]) => setD((s) => ({ ...s, [k]: v }));
  const setField = (i: number, patch: Partial<FieldDraft>) => setD((s) => ({ ...s, fields: s.fields.map((f, j) => (j === i ? { ...f, ...patch } : f)) }));
  const save = useMutation({
    mutationFn: () => (row ? api<ConsoleIntegrationRow>(`/operator/integrations/types/${row.key}`, { method: 'PUT', json: toInput(d) }) : api<ConsoleIntegrationRow>('/operator/integrations/types', { method: 'POST', json: toInput(d) })),
    onSuccess: async (saved) => {
      await qc.invalidateQueries({ queryKey: KEY });
      onDone(saved);
    },
  });
  return (
    <Card className="p-5" data-type-form>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <div>
          <h2 className="font-semibold">{row ? `Edit ${row.name}` : 'Add a new tool'}</h2>
          <p className="text-sm text-muted-foreground">Describe how the tool’s API works, then give it to the companies that should have it. Only those companies’ Super Workspaces see it. Write placeholders such as {'{api_key}'} or {'{subdomain}'} where a company’s value goes. Each company’s Super Workspace enters its own keys; SampForce never sees them.</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="t-name" label="Name">
            <Input id="t-name" required value={d.name} maxLength={80} onChange={(e) => set('name', e.target.value)} />
          </Field>
          <Field id="t-cat" label="Category">
            <select id="t-cat" className={selectClass} value={d.category} onChange={(e) => set('category', e.target.value as IntegrationCategory)}>
              {INTEGRATION_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {INTEGRATION_CATEGORY_LABELS[c]}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field id="t-desc" label="What it does (shown to clients)">
          <Input id="t-desc" required value={d.description} maxLength={300} onChange={(e) => set('description', e.target.value)} />
        </Field>
        <Field id="t-base" label="Address" hint="For example https://api.example.com or https://{subdomain}.example.com">
          <Input id="t-base" required value={d.baseUrl} onChange={(e) => set('baseUrl', e.target.value)} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field id="t-auth" label="How keys are sent">
            <select id="t-auth" className={selectClass} value={d.authType} onChange={(e) => set('authType', e.target.value as typeof d.authType)}>
              <option value="bearer">Bearer token</option>
              <option value="header">Header</option>
              <option value="basic">User and password</option>
              <option value="query">In the address</option>
              <option value="none">No keys</option>
            </select>
          </Field>
          {(d.authType === 'header' || d.authType === 'query' || d.authType === 'basic') && (
            <Field id="t-auth-name" label={d.authType === 'header' ? 'Header name' : d.authType === 'query' ? 'Parameter name' : 'User'}>
              <Input id="t-auth-name" value={d.authName} onChange={(e) => set('authName', e.target.value)} />
            </Field>
          )}
          {d.authType !== 'none' && (
            <Field id="t-auth-value" label={d.authType === 'basic' ? 'Password' : 'Value'}>
              <Input id="t-auth-value" value={d.authType === 'basic' ? d.authPass : d.authValue} onChange={(e) => (d.authType === 'basic' ? set('authPass', e.target.value) : set('authValue', e.target.value))} />
            </Field>
          )}
        </div>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Fields the client fills in</legend>
          {d.fields.map((f, i) => (
            <div key={i} className="grid grid-cols-[1fr_1fr_8rem_auto_auto] items-center gap-2" data-type-field={i}>
              <Input aria-label="Field key" value={f.key} placeholder="api_key" onChange={(e) => setField(i, { key: e.target.value })} />
              <Input aria-label="Field label" value={f.label} placeholder="API key" onChange={(e) => setField(i, { label: e.target.value })} />
              <select aria-label="Field kind" className={selectClass} value={f.kind} onChange={(e) => setField(i, { kind: e.target.value as IntegrationFieldKind })}>
                {INTEGRATION_FIELD_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
              <label className="flex items-center gap-1 text-xs">
                <input type="checkbox" checked={f.required} onChange={(e) => setField(i, { required: e.target.checked })} /> required
              </label>
              <Button type="button" size="icon" variant="ghost" aria-label="Remove field" disabled={d.fields.length === 1} onClick={() => setD((s) => ({ ...s, fields: s.fields.filter((_, j) => j !== i) }))}>
                <Trash2 aria-hidden className="size-4" />
              </Button>
            </div>
          ))}
          <Button type="button" size="sm" variant="outline" disabled={d.fields.length >= 15} onClick={() => setD((s) => ({ ...s, fields: [...s.fields, { key: '', label: '', kind: 'text', required: false }] }))}>
            <Plus aria-hidden className="size-4" /> Add field
          </Button>
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-[6rem_1fr_1fr_1fr]">
          <Field id="t-method" label="Test">
            <select id="t-method" className={selectClass} value={d.testMethod} onChange={(e) => set('testMethod', e.target.value as 'GET' | 'POST')}>
              <option>GET</option>
              <option>POST</option>
            </select>
          </Field>
          <Field id="t-path" label="Test path" hint="Empty means no test.">
            <Input id="t-path" value={d.testPath} placeholder="/v1/me" onChange={(e) => set('testPath', e.target.value)} />
          </Field>
          <Field id="t-ok" label="Success field (optional)">
            <Input id="t-ok" value={d.okPath} placeholder="ok" onChange={(e) => set('okPath', e.target.value)} />
          </Field>
          <Field id="t-account" label="Account name field (optional)">
            <Input id="t-account" value={d.accountPath} placeholder="name" onChange={(e) => set('accountPath', e.target.value)} />
          </Field>
        </div>
        <Field id="t-setup" label="How to get the keys (one step per line)">
          <textarea id="t-setup" rows={3} className="w-full rounded-md border border-input bg-surface p-2 text-sm" value={d.setup} onChange={(e) => set('setup', e.target.value)} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="t-docs" label="Docs link (optional)">
            <Input id="t-docs" type="url" value={d.docsUrl} onChange={(e) => set('docsUrl', e.target.value)} />
          </Field>
          <Field id="t-tier" label="Plans">
            <select id="t-tier" className={selectClass} value={d.tier} onChange={(e) => set('tier', e.target.value as typeof d.tier)}>
              <option value="all">Every plan</option>
              <option value="growth">Growth and up</option>
              <option value="business">Business</option>
            </select>
          </Field>
        </div>
        <ErrorText error={save.error} />
        <div className="flex gap-2">
          <Button type="submit" disabled={save.isPending}>
            {save.isPending ? 'Saving…' : row ? 'Save changes' : 'Add the tool'}
          </Button>
          <Button type="button" variant="ghost" onClick={() => onDone()}>
            Cancel
          </Button>
        </div>
      </form>
    </Card>
  );
}

/** Plans × integrations: one click includes an integration in a plan or takes it out. */
function PlanMatrix({ rows, plans, admin }: { rows: ConsoleIntegrationRow[]; plans: OperatorPlanRow[]; admin: boolean }) {
  const qc = useQueryClient();
  const toggle = useMutation({
    mutationFn: ({ key, plan, included }: { key: string; plan: string; included: boolean }) => api<ConsoleIntegrationRow>(`/operator/integrations/${key}/plans/${plan}`, { method: 'PUT', json: { included } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });
  return (
    <Card className="overflow-x-auto">
      <ErrorText error={toggle.error} />
      <table className="w-full min-w-[40rem] text-sm" aria-label="Plan matrix">
        <thead>
          <tr className="border-b border-border text-xs text-muted-foreground">
            <th scope="col" className="sticky start-0 bg-surface px-3 py-2 text-start font-medium">Integration</th>
            {plans.map((p) => (
              <th key={p.code} scope="col" className="px-3 py-2 text-center font-medium">
                {p.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((r) => (
            <tr key={r.key} data-matrix-row={r.key} className={cn(!r.settings.enabled && 'opacity-60')}>
              <th scope="row" className="sticky start-0 bg-surface px-3 py-2 text-start font-medium">
                {r.name} {!r.settings.enabled && <span className="text-xs font-normal text-muted-foreground">(disabled)</span>}
              </th>
              {plans.map((p) => {
                const on = r.plansIncluded.includes(p.code);
                return (
                  <td key={p.code} className="px-3 py-2 text-center">
                    <input
                      type="checkbox"
                      className="size-4 accent-primary"
                      aria-label={`${r.name} in ${p.name}`}
                      checked={on}
                      disabled={!admin || toggle.isPending}
                      onChange={() => toggle.mutate({ key: r.key, plan: p.code, included: !on })}
                    />
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

/** Limits, apart from the permission: connections per company and calls a month, for every plan or per plan. */
function LimitsEditor({ row, plans, onDone }: { row: ConsoleIntegrationRow; plans: OperatorPlanRow[]; onDone: () => void }) {
  const qc = useQueryClient();
  const s = row.settings;
  const str = (n: number | null | undefined) => (n === null || n === undefined ? '' : String(n));
  const [maxConn, setMaxConn] = useState(str(s.maxConnections));
  const [calls, setCalls] = useState(str(s.monthlyCalls));
  const [per, setPer] = useState<Record<string, { maxConnections: string; monthlyCalls: string }>>(() => Object.fromEntries(plans.map((p) => [p.code, { maxConnections: str(s.planLimits[p.code]?.maxConnections), monthlyCalls: str(s.planLimits[p.code]?.monthlyCalls) }])));
  const save = useMutation({
    mutationFn: () =>
      api<ConsoleIntegrationRow>(`/operator/integrations/${row.key}/limits`, {
        method: 'PUT',
        json: {
          maxConnections: toLimit(maxConn),
          monthlyCalls: toLimit(calls),
          planLimits: Object.fromEntries(Object.entries(per).map(([code, l]) => [code, { maxConnections: toLimit(l.maxConnections), monthlyCalls: toLimit(l.monthlyCalls) } satisfies IntegrationLimits])),
        },
      }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: KEY });
      onDone();
    },
  });
  return (
    <form
      className="space-y-3 border-t border-border bg-muted/20 p-4"
      data-limits-editor={row.key}
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <p className="text-sm text-muted-foreground">Empty means no limit. A plan’s own limit wins over the one for every plan.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id={`max-${row.key}`} label="Connections per company (every plan)">
          <Input id={`max-${row.key}`} inputMode="numeric" value={maxConn} onChange={(e) => setMaxConn(e.target.value)} />
        </Field>
        <Field id={`calls-${row.key}`} label="Calls a month per company (every plan)">
          <Input id={`calls-${row.key}`} inputMode="numeric" value={calls} onChange={(e) => setCalls(e.target.value)} />
        </Field>
      </div>
      <table className="w-full text-sm">
        <thead>
          <tr className="text-xs text-muted-foreground">
            <th className="py-1 text-start font-medium">Plan</th>
            <th className="py-1 text-start font-medium">Connections</th>
            <th className="py-1 text-start font-medium">Calls a month</th>
          </tr>
        </thead>
        <tbody>
          {plans.map((p) => (
            <tr key={p.code}>
              <td className="py-1 pe-2">{p.name}</td>
              <td className="py-1 pe-2">
                <Input aria-label={`${p.name} connections`} inputMode="numeric" value={per[p.code]?.maxConnections ?? ''} onChange={(e) => setPer((x) => ({ ...x, [p.code]: { ...x[p.code]!, maxConnections: e.target.value } }))} />
              </td>
              <td className="py-1">
                <Input aria-label={`${p.name} calls a month`} inputMode="numeric" value={per[p.code]?.monthlyCalls ?? ''} onChange={(e) => setPer((x) => ({ ...x, [p.code]: { ...x[p.code]!, monthlyCalls: e.target.value } }))} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <ErrorText error={save.error} />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={save.isPending}>
          {save.isPending ? 'Saving…' : 'Save limits'}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function limitSummary(r: ConsoleIntegrationRow): string {
  const s = r.settings;
  const parts: string[] = [];
  if (s.maxConnections !== null) parts.push(`${s.maxConnections} connection${s.maxConnections === 1 ? '' : 's'}`);
  if (s.monthlyCalls !== null) parts.push(`${s.monthlyCalls.toLocaleString()} calls/month`);
  const per = Object.keys(s.planLimits).length;
  if (per) parts.push(`${per} plan limit${per === 1 ? '' : 's'}`);
  return parts.length ? parts.join(' · ') : 'No limit';
}

/** Every company's connections: who connected what, its state and when. Metadata only; keys stay with the company. */
function ConnectionsTab() {
  const rows = useQuery({ queryKey: [...KEY, 'connections'], queryFn: () => api<ConsoleConnectionRow[]>('/operator/integrations/connections') });
  const [q, setQ] = useState('');
  const shown = (rows.data ?? []).filter((r) => !q.trim() || `${r.client} ${r.integration} ${r.label} ${r.account ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()));
  if (rows.isPending) return <Skeleton className="h-64" />;
  if (rows.error) return <ErrorText error={rows.error} />;
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">Read only. Each company’s Super Workspace connects, tests and disconnects its own integrations; their keys and sign-ins are never shown here.</p>
      <div className="relative w-full max-w-sm">
        <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input type="search" aria-label="Search connections" placeholder="Search company or integration" value={q} onChange={(e) => setQ(e.target.value)} className="ps-9" />
      </div>
      <Card className="overflow-x-auto">
        <table className="w-full min-w-[56rem] text-sm" aria-label="Company connections">
          <thead>
            <tr className="border-b border-border text-xs text-muted-foreground">
              {['Company', 'Plan', 'Integration', 'Permission', 'Status', 'Account', 'Connected by', 'Connected', 'Last tested'].map((h) => (
                <th key={h} scope="col" className="px-3 py-2 text-start font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {shown.map((r) => (
              <tr key={r.id} data-console-connection={r.key}>
                <td className="px-3 py-2 font-medium">
                  <a className="hover:underline" href={`/operator/clients/${r.tenantId}?tab=integrations`}>
                    {r.client}
                  </a>
                </td>
                <td className="px-3 py-2 text-muted-foreground">{r.planCode ?? '—'}</td>
                <td className="px-3 py-2">
                  {r.integration}
                  {r.label !== r.integration && <span className="block text-xs text-muted-foreground">{r.label}</span>}
                </td>
                <td className="px-3 py-2">
                  <Badge tone={r.permission === 'available' ? 'success' : 'critical'}>{r.permission === 'available' ? 'Allowed' : INTEGRATION_AVAILABILITY_LABELS[r.permission]}</Badge>
                </td>
                <td className="px-3 py-2">
                  <Badge tone={STATE_TONE[r.state]}>{ORG_INTEGRATION_STATE_LABELS[r.state]}</Badge>
                </td>
                <td className="max-w-[12rem] truncate px-3 py-2 text-muted-foreground">{r.account ?? '—'}</td>
                <td className="px-3 py-2 text-muted-foreground">{r.connectedBy ?? '—'}</td>
                <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">{formatDateTime(r.connectedAt)}</td>
                <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">{r.lastTestedAt ? formatDateTime(r.lastTestedAt) : 'Never'}</td>
              </tr>
            ))}
            {shown.length === 0 && (
              <tr>
                <td colSpan={9} className="p-6 text-center text-muted-foreground">
                  No company has connected an integration yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Card>
    </div>
  );
}

type ConsoleTab = 'catalogue' | 'plans' | 'limits' | 'connections' | 'activity';

/**
 * API & Integrations in the Console (ADR 0105). SampForce only grants: which integrations exist, which plans include
 * them, company overrides (on a client's page), and limits apart from the permission. It sees every company's
 * connections and their history read-only. Connecting, keys and sign-ins stay with each company's Super Workspace.
 * Platform keys SampForce itself needs stay on the Providers page.
 */
export default function ConsoleIntegrationsPage() {
  const me = useOperator();
  const qc = useQueryClient();
  const rows = useQuery({ enabled: !!me.data, queryKey: KEY, queryFn: () => api<ConsoleIntegrationRow[]>('/operator/integrations') });
  const plans = useQuery({ enabled: !!me.data, queryKey: ['operator', 'plans'], queryFn: () => api<OperatorPlanRow[]>('/operator/plans') });
  const [tab, setTab] = useState<ConsoleTab>('catalogue');
  const [q, setQ] = useState('');
  const [category, setCategory] = useState<IntegrationCategory | 'all'>('all');
  const [open, setOpen] = useState<{ key: string; what: 'permission' | 'limits' | 'give' } | null>(null);
  const [form, setForm] = useState<'new' | ConsoleIntegrationRow | null>(null);
  const remove = useMutation({
    mutationFn: (key: string) => api<void>(`/operator/integrations/types/${key}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });
  const offerable = useMemo(() => (rows.data ?? []).filter((r) => r.status !== 'coming_soon').sort((a, b) => rank(a) - rank(b)), [rows.data]);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return offerable.filter((r) => (category === 'all' || r.category === category) && (!needle || `${r.name} ${r.description}`.toLowerCase().includes(needle)));
  }, [offerable, q, category]);

  if (!me.data || rows.isPending) return <Skeleton className="h-96" />;
  if (rows.error) return <ErrorText error={rows.error} />;
  const admin = can(me.data, 'integrations.manage');
  const inUse = offerable.filter((r) => r.connections > 0).length;

  const filters = (
    <div className="flex flex-wrap items-center gap-3">
      <div className="relative w-full max-w-sm">
        <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input type="search" aria-label="Search integrations" placeholder="Search integrations" value={q} onChange={(e) => setQ(e.target.value)} className="ps-9" />
      </div>
      <select aria-label="Category" className={cn(selectClass, 'w-48')} value={category} onChange={(e) => setCategory(e.target.value as IntegrationCategory | 'all')}>
        <option value="all">All categories</option>
        {INTEGRATION_CATEGORIES.map((c) => (
          <option key={c} value={c}>
            {INTEGRATION_CATEGORY_LABELS[c]}
          </option>
        ))}
      </select>
    </div>
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="API & Integrations"
        description="Every company is offered SampBidx, SampConnect, the SampConnect calendar and Email (SMTP). Anything else reaches a company only when you give it: add a new tool here, then Give to companies. The company’s Super Workspace connects it with its own keys; SampForce never sees them. Keys SampForce itself needs (email delivery, payments, AI) stay on the Providers page."
        actions={
          admin && !form && tab === 'catalogue' ? (
            <Button onClick={() => setForm('new')}>
              <Plus aria-hidden className="size-4" /> Add a new tool
            </Button>
          ) : undefined
        }
      />
      <dl className="grid grid-cols-2 gap-3 sm:max-w-3xl sm:grid-cols-4">
        {[
          ['Integrations', offerable.length],
          ['Offered to every company', offerable.filter((r) => r.offeredByDefault && r.permission !== 'disabled').length],
          ['Given to chosen companies', offerable.filter((r) => !r.offeredByDefault && (r.overrides.allowed > 0 || (r.permission !== 'disabled' && r.permission !== 'chosen_companies'))).length],
          ['In use by companies', inUse],
        ].map(([label, value]) => (
          <Card key={label} className="p-3">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="text-2xl font-semibold tabular">{value}</dd>
          </Card>
        ))}
      </dl>
      <Tabs
        label="API & Integrations"
        value={tab}
        onChange={(k) => {
          setTab(k);
          setOpen(null);
        }}
        tabs={[
          { key: 'catalogue', label: 'Catalogue' },
          { key: 'plans', label: 'Plan matrix' },
          { key: 'limits', label: 'Limits' },
          { key: 'connections', label: 'Company connections' },
          { key: 'activity', label: 'Audit log' },
        ]}
      />
      {tab === 'catalogue' && (
        <>
          {form && (
            <TypeForm
              row={form === 'new' ? undefined : form}
              onDone={(saved) => {
                const wasNew = form === 'new';
                setForm(null);
                // A new tool goes straight to "Give to companies": nobody sees it until it is given.
                if (wasNew && saved) setOpen({ key: saved.key, what: 'give' });
              }}
            />
          )}
          {filters}
          <ErrorText error={remove.error} />
          <Card className="overflow-x-auto">
            <div className="min-w-[48rem] divide-y divide-border">
              <div className="grid grid-cols-[minmax(0,2fr)_9rem_minmax(0,1.4fr)_7rem_7rem_auto] gap-3 px-3 py-2 text-xs font-medium text-muted-foreground">
                <span>Integration</span>
                <span>Permission</span>
                <span>Plans</span>
                <span>Companies using</span>
                <span>Overrides</span>
                <span className="sr-only">Actions</span>
              </div>
              {shown.map((r) => (
                <div key={r.key} data-console-integration={r.key}>
                  <div className="grid grid-cols-[minmax(0,2fr)_9rem_minmax(0,1.4fr)_7rem_7rem_auto] items-center gap-3 px-3 py-2.5 text-sm">
                    <div className="flex min-w-0 items-center gap-2">
                      <span aria-hidden className={`flex size-8 shrink-0 items-center justify-center rounded-lg text-xs font-semibold ${CATEGORY_TILE[r.category]}`}>{initials(r.name)}</span>
                      <div className="min-w-0">
                        <p className="truncate font-medium">
                          {r.name} {r.consoleMade && <Badge tone="accent">Made in the Console</Badge>} {r.offeredByDefault && <Badge tone="success">Every company</Badge>}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">
                          {INTEGRATION_CATEGORY_LABELS[r.category]}
                          {r.updatedAt ? ` · changed ${formatDateTime(r.updatedAt)}` : ''}
                        </p>
                      </div>
                    </div>
                    <PermissionBadge p={r.permission} />
                    <span className="truncate text-xs text-muted-foreground">
                      {r.permission === 'disabled'
                        ? '—'
                        : r.permission === 'chosen_companies'
                          ? `Given to ${r.overrides.allowed} compan${r.overrides.allowed === 1 ? 'y' : 'ies'}`
                          : r.permission === 'enabled'
                            ? 'Every plan'
                            : r.plansIncluded.length
                              ? r.plansIncluded.map((c) => plans.data?.find((p) => p.code === c)?.name ?? c).join(', ')
                              : 'No plan'}
                    </span>
                    <span className="tabular">{r.clients}</span>
                    <span className="text-xs text-muted-foreground">{r.overrides.allowed || r.overrides.blocked ? `${r.overrides.allowed} on · ${r.overrides.blocked} off` : '—'}</span>
                    <div className="flex justify-end gap-1">
                      {admin && r.permission !== 'disabled' && (
                        <Button size="sm" aria-expanded={open?.key === r.key && open.what === 'give'} onClick={() => setOpen(open?.key === r.key && open.what === 'give' ? null : { key: r.key, what: 'give' })}>
                          Give to companies
                        </Button>
                      )}
                      {admin && (
                        <Button size="sm" variant="outline" aria-expanded={open?.key === r.key && open.what === 'permission'} onClick={() => setOpen(open?.key === r.key && open.what === 'permission' ? null : { key: r.key, what: 'permission' })}>
                          Permission
                        </Button>
                      )}
                      {admin && r.consoleMade && (
                        <>
                          <Button size="sm" variant="ghost" onClick={() => setForm(r)}>
                            Edit
                          </Button>
                          <Button size="sm" variant="ghost" className="text-critical" disabled={remove.isPending || r.connections > 0} title={r.connections > 0 ? 'Companies still use it' : undefined} onClick={() => remove.mutate(r.key)}>
                            Delete
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                  {open?.key === r.key && open.what === 'permission' && plans.data && <PermissionEditor row={r} plans={plans.data} onDone={() => setOpen(null)} />}
                  {open?.key === r.key && open.what === 'give' && <GiveToCompanies row={r} onDone={() => setOpen(null)} />}
                </div>
              ))}
              {shown.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">Nothing matches.</p>}
            </div>
          </Card>
        </>
      )}
      {tab === 'plans' && (plans.data ? <><p className="text-sm text-muted-foreground">Tick a box to include an integration in a plan. Companies on that plan see it as Available and connect it themselves.</p><PlanMatrix rows={offerable} plans={plans.data} admin={admin} /></> : <Skeleton className="h-64" />)}
      {tab === 'limits' && (
        <>
          {filters}
          <Card className="divide-y divide-border">
            {shown.map((r) => (
              <div key={r.key} data-limits-row={r.key}>
                <div className="flex flex-wrap items-center gap-3 p-3 text-sm">
                  <span className="min-w-0 flex-1 font-medium">{r.name}</span>
                  <span className="text-xs text-muted-foreground">{limitSummary(r)}</span>
                  {admin && (
                    <Button size="sm" variant="outline" aria-expanded={open?.key === r.key && open.what === 'limits'} onClick={() => setOpen(open?.key === r.key && open.what === 'limits' ? null : { key: r.key, what: 'limits' })}>
                      Limits
                    </Button>
                  )}
                </div>
                {open?.key === r.key && open.what === 'limits' && plans.data && <LimitsEditor row={r} plans={plans.data} onDone={() => setOpen(null)} />}
              </div>
            ))}
          </Card>
        </>
      )}
      {tab === 'connections' && <ConnectionsTab />}
      {tab === 'activity' && <IntegrationActivity />}
    </div>
  );
}
