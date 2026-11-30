'use client';

import { Badge, Button, Card, cn, Input, Skeleton } from '@dealflow/ui';
import {
  type ConsoleIntegrationRow,
  type ConsoleIntegrationTypeInput,
  INTEGRATION_CATEGORIES,
  INTEGRATION_CATEGORY_LABELS,
  INTEGRATION_FIELD_KINDS,
  INTEGRATION_STATUS_LABELS,
  type IntegrationCategory,
  type IntegrationFieldKind,
  type OperatorPlanRow,
  type PlatformIntegrationSettings,
} from '@dealflow/types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Search, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { PageHeader } from '@/components/page-header';
import { ErrorText, Field } from '@/components/revenue/tabs';
import { api } from '@/lib/api';
import { CATEGORY_TILE, initials, STATUS_TONE } from '@/lib/org-integrations';
import { selectClass, toLimit } from '../console-ui';
import { can, useOperator } from '../operator-shell';

const KEY = ['operator', 'integrations'] as const;

/** Who may use one catalogue entry: on or off, which plans, paid add-on, limits, and whether lower workspaces may use it. */
function SettingsEditor({ row, plans, onDone }: { row: ConsoleIntegrationRow; plans: OperatorPlanRow[]; onDone: () => void }) {
  const qc = useQueryClient();
  const [s, setS] = useState<PlatformIntegrationSettings>(row.settings);
  const [maxConn, setMaxConn] = useState(row.settings.maxConnections?.toString() ?? '');
  const [calls, setCalls] = useState(row.settings.monthlyCalls?.toString() ?? '');
  const save = useMutation({
    mutationFn: () => api<ConsoleIntegrationRow>(`/operator/integrations/${row.key}/settings`, { method: 'PUT', json: { ...s, maxConnections: toLimit(maxConn), monthlyCalls: toLimit(calls) } }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: KEY });
      onDone();
    },
  });
  const togglePlan = (code: string) => {
    const cur = s.plans ?? [];
    setS({ ...s, plans: cur.includes(code) ? cur.filter((p) => p !== code) : [...cur, code] });
  };
  return (
    <form
      className="space-y-3 border-t border-border p-4"
      data-settings-editor={row.key}
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" className="size-4 accent-primary" checked={s.enabled} onChange={(e) => setS({ ...s, enabled: e.target.checked })} />
        Offered to clients (off hides it from every Super Workspace)
      </label>
      <fieldset className="space-y-1.5">
        <legend className="text-sm font-medium">Plans that include it</legend>
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" name={`plans-${row.key}`} checked={s.plans === null} onChange={() => setS({ ...s, plans: null })} />
          Follow the catalogue’s tier ({row.tier === 'all' ? 'every plan' : `${row.tier} and up`})
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" name={`plans-${row.key}`} checked={s.plans !== null} onChange={() => setS({ ...s, plans: s.plans ?? [] })} />
          Only these plans
        </label>
        {s.plans !== null && (
          <div className="flex flex-wrap gap-3 ps-6">
            {plans.map((p) => (
              <label key={p.code} className="flex items-center gap-1.5 text-sm">
                <input type="checkbox" className="size-4 accent-primary" checked={s.plans?.includes(p.code) ?? false} onChange={() => togglePlan(p.code)} />
                {p.name}
              </label>
            ))}
          </div>
        )}
      </fieldset>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" className="size-4 accent-primary" checked={s.addOn} onChange={(e) => setS({ ...s, addOn: e.target.checked })} />
        Paid add-on (clients outside those plans see “Ask SampForce to add it”; turn it on per client)
      </label>
      {s.addOn && <Input aria-label="Add-on note" placeholder="Shown to clients, e.g. €19 a month" value={s.addOnNote ?? ''} maxLength={200} onChange={(e) => setS({ ...s, addOnNote: e.target.value || null })} />}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id={`max-${row.key}`} label="Connections per client" hint="Empty means no limit.">
          <Input id={`max-${row.key}`} inputMode="numeric" value={maxConn} onChange={(e) => setMaxConn(e.target.value)} />
        </Field>
        <Field id={`calls-${row.key}`} label="Calls per month per client" hint="Empty means no limit.">
          <Input id={`calls-${row.key}`} inputMode="numeric" value={calls} onChange={(e) => setCalls(e.target.value)} />
        </Field>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" className="size-4 accent-primary" checked={s.shareDown} onChange={(e) => setS({ ...s, shareDown: e.target.checked })} />
        The Super Workspace may share it with Manager and Executive workspaces
      </label>
      <ErrorText error={save.error} />
      <div className="flex gap-2">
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
    authType: a.type === 'custom' ? 'none' : a.type,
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
 * A new connection type the Console adds to the catalogue (Kunal: "Console prepares, Super activates"). It describes
 * the provider's address, how keys are sent and how to test them; each client's Super Workspace enters its own keys.
 */
function TypeForm({ row, onDone }: { row?: ConsoleIntegrationRow; onDone: () => void }) {
  const qc = useQueryClient();
  const [d, setD] = useState(row ? fromRow(row) : emptyType());
  const set = <K extends keyof typeof d>(k: K, v: (typeof d)[K]) => setD((s) => ({ ...s, [k]: v }));
  const setField = (i: number, patch: Partial<FieldDraft>) => setD((s) => ({ ...s, fields: s.fields.map((f, j) => (j === i ? { ...f, ...patch } : f)) }));
  const save = useMutation({
    mutationFn: () => (row ? api<ConsoleIntegrationRow>(`/operator/integrations/types/${row.key}`, { method: 'PUT', json: toInput(d) }) : api<ConsoleIntegrationRow>('/operator/integrations/types', { method: 'POST', json: toInput(d) })),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: KEY });
      onDone();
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
          <h2 className="font-semibold">{row ? `Edit ${row.name}` : 'New connection type'}</h2>
          <p className="text-sm text-muted-foreground">Write placeholders such as {'{api_key}'} or {'{subdomain}'} where a client’s value goes. Clients enter their own values and keys; SampForce never does.</p>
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
            {save.isPending ? 'Saving…' : row ? 'Save changes' : 'Add to the catalogue'}
          </Button>
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        </div>
      </form>
    </Card>
  );
}

/**
 * The integration catalogue in the Console (ADR 0104). SampForce staff decide what each client may use: on or off,
 * plans, paid add-ons, limits and sharing, and add new connection types. Connecting, keys and testing stay with each
 * client's Super Workspace; the Console only sees how many connections exist.
 */
export default function ConsoleIntegrationsPage() {
  const me = useOperator();
  const qc = useQueryClient();
  const rows = useQuery({ enabled: !!me.data, queryKey: KEY, queryFn: () => api<ConsoleIntegrationRow[]>('/operator/integrations') });
  const plans = useQuery({ enabled: !!me.data, queryKey: ['operator', 'plans'], queryFn: () => api<OperatorPlanRow[]>('/operator/plans') });
  const [q, setQ] = useState('');
  const [category, setCategory] = useState<IntegrationCategory | 'all'>('all');
  const [open, setOpen] = useState<string | null>(null);
  const [form, setForm] = useState<'new' | ConsoleIntegrationRow | null>(null);
  const remove = useMutation({
    mutationFn: (key: string) => api<void>(`/operator/integrations/types/${key}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (rows.data ?? []).filter((r) => (category === 'all' || r.category === category) && (!needle || `${r.name} ${r.description}`.toLowerCase().includes(needle)));
  }, [rows.data, q, category]);

  if (!me.data || rows.isPending) return <Skeleton className="h-96" />;
  if (rows.error) return <ErrorText error={rows.error} />;
  const admin = can(me.data, 'integrations.manage');
  const all = rows.data ?? [];
  const offered = all.filter((r) => r.settings.enabled && r.status !== 'coming_soon').length;
  const inUse = all.filter((r) => r.connections > 0).length;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Integration catalogue"
        description="Decide which integrations each client may use: on or off, plans, paid add-ons, limits and sharing. Each client's Super Workspace connects, tests and manages its own; SampForce never enters a client's keys. Platform keys (email delivery, payments, AI and the other providers) stay on the Providers page."
        actions={
          admin && !form ? (
            <Button onClick={() => setForm('new')}>
              <Plus aria-hidden className="size-4" /> New connection type
            </Button>
          ) : undefined
        }
      />
      <dl className="grid grid-cols-3 gap-3 sm:max-w-lg">
        {[
          ['In the catalogue', all.length],
          ['Offered to clients', offered],
          ['In use by clients', inUse],
        ].map(([label, value]) => (
          <Card key={label} className="p-3">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="text-2xl font-semibold tabular">{value}</dd>
          </Card>
        ))}
      </dl>
      {form && <TypeForm row={form === 'new' ? undefined : form} onDone={() => setForm(null)} />}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full max-w-sm">
          <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" aria-label="Search the catalogue" placeholder="Search the catalogue" value={q} onChange={(e) => setQ(e.target.value)} className="ps-9" />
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
      <ErrorText error={remove.error} />
      <Card className="divide-y divide-border">
        {shown.map((r) => {
          const s = r.settings;
          return (
            <div key={r.key} data-console-integration={r.key}>
              <div className="flex flex-wrap items-center gap-3 p-3">
                <span aria-hidden className={`flex size-9 shrink-0 items-center justify-center rounded-lg text-xs font-semibold ${CATEGORY_TILE[r.category]}`}>{initials(r.name)}</span>
                <div className="min-w-0 flex-1">
                  <p className="font-medium">
                    {r.name} {r.consoleMade && <Badge tone="accent">Made in the Console</Badge>}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {INTEGRATION_CATEGORY_LABELS[r.category]} · {s.plans ? (s.plans.length ? s.plans.join(', ') : 'No plan') : r.tier === 'all' ? 'Every plan' : `${r.tier} and up`}
                    {s.addOn ? ' · paid add-on' : ''}
                    {s.maxConnections !== null ? ` · ${s.maxConnections} per client` : ''}
                    {s.monthlyCalls !== null ? ` · ${s.monthlyCalls} calls a month` : ''}
                    {r.connections ? ` · ${r.clients} clients, ${r.connections} connections` : ''}
                  </p>
                </div>
                <Badge tone={STATUS_TONE[r.status]}>{INTEGRATION_STATUS_LABELS[r.status]}</Badge>
                {r.status !== 'coming_soon' && <Badge tone={s.enabled ? 'success' : 'neutral'}>{s.enabled ? 'Offered' : 'Off'}</Badge>}
                {admin && r.status !== 'coming_soon' && (
                  <Button size="sm" variant="outline" aria-expanded={open === r.key} onClick={() => setOpen(open === r.key ? null : r.key)}>
                    Settings
                  </Button>
                )}
                {admin && r.consoleMade && (
                  <>
                    <Button size="sm" variant="ghost" onClick={() => setForm(r)}>
                      Edit
                    </Button>
                    <Button size="sm" variant="ghost" className="text-critical" disabled={remove.isPending || r.connections > 0} title={r.connections > 0 ? 'Clients still use it' : undefined} onClick={() => remove.mutate(r.key)}>
                      Delete
                    </Button>
                  </>
                )}
              </div>
              {open === r.key && plans.data && <SettingsEditor row={r} plans={plans.data} onDone={() => setOpen(null)} />}
            </div>
          );
        })}
        {shown.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">Nothing matches.</p>}
      </Card>
    </div>
  );
}
