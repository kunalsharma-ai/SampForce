'use client';

import { Button, cn, Dialog, DialogContent, DialogDescription, DialogTitle, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Input, Skeleton } from '@dealflow/ui';
import { COMM_PROVIDER_INFO, COMM_PROVIDERS, type CommCapabilities, type CommProvider, type CommTestResult, type EmailConnectionRow, type MailSecurity } from '@dealflow/types';
import { useMutation } from '@tanstack/react-query';
import { CheckCircle2, Loader2, MoreHorizontal, Pencil, Plus, Power, Search, ShieldAlert, Star, Trash2, Wrench, XCircle, Zap } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Select } from '@/components/crm/select';
import { Field } from '@/components/revenue/tabs';
import { api } from '@/lib/api';
import { useCommConnections, useCommRefresh, useCommWorkspaces } from '@/lib/communication-settings';
import { relativeTime } from '@/lib/format';
import { type Translator, useT } from '@/lib/i18n';
import { Empty, HealthChip, ProviderMark, providerName, StatusChip, WorkspaceChip } from './parts';

export function authLabel(t: Translator, c: Pick<EmailConnectionRow, 'authMethod'>): string {
  return { password: t('Password'), none: t('No sign-in (relay)') }[c.authMethod];
}

/** SMTP Management: every sending connection the caller may see. */
export function ConnectionsTab({ caps }: { caps: CommCapabilities }) {
  const t = useT();
  const conns = useCommConnections();
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<EmailConnectionRow | 'new' | null>(null);
  const rows = useMemo(() => {
    const term = q.trim().toLowerCase();
    return (conns.data ?? []).filter((c) => !term || [c.name, c.address, c.host ?? '', c.workspace.name, ...c.accounts.map((a) => a.name)].some((s) => s.toLowerCase().includes(term)));
  }, [conns.data, q]);
  const canAdd = caps.isSuper || (caps.rights.includes('connect_own') && caps.rights.includes('manage_smtp'));

  if (conns.isLoading) return <Skeleton className="h-64" />;
  if (conns.isError) return <p role="alert" className="text-sm text-critical">{conns.error.message}</p>;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search name, address, server or workspace')} aria-label={t('Search SMTP connections')} className="ps-9" />
        </div>
        {canAdd && (
          <Button variant="outline" onClick={() => setEditing('new')}>
            <Plus className="size-4" aria-hidden /> {t('Add SMTP connection')}
          </Button>
        )}
      </div>
      <p className="text-sm text-muted-foreground">
        {t('SMTP connections send email. The organisation’s default sends system email such as invitations.')}
      </p>
      {rows.length === 0 ? (
        <Empty title={t('No SMTP connections yet')} />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full min-w-[860px] text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-start font-medium">{t('Connection')}</th>
                <th className="px-3 py-2 text-start font-medium">{t('Server')}</th>
                <th className="px-3 py-2 text-start font-medium">{t('Workspace')}</th>
                <th className="px-3 py-2 text-start font-medium">{t('Used by')}</th>
                <th className="px-3 py-2 text-start font-medium">{t('Health')}</th>
                <th className="px-3 py-2 text-start font-medium">{t('Last sent')}</th>
                <th className="px-3 py-2">
                  <span className="sr-only">{t('Actions')}</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((c) => (
                <ConnectionRow key={c.id} c={c} caps={caps} onEdit={() => setEditing(c)} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && <ConnectionDialog connection={editing === 'new' ? null : editing} caps={caps} onClose={() => setEditing(null)} />}
    </div>
  );
}

function ConnectionRow({ c, caps, onEdit }: { c: EmailConnectionRow; caps: CommCapabilities; onEdit: () => void }) {
  const t = useT();
  const refresh = useCommRefresh();
  const [result, setResult] = useState<{ ok: boolean; text: string; fix?: string | null } | null>(null);
  const done = (r: { ok: boolean; text: string; fix?: string | null }) => {
    setResult(r);
    void refresh();
  };
  const test = useMutation({
    mutationFn: () => api<CommTestResult>(`/communication-settings/connections/${c.id}/test`, { method: 'POST' }),
    onSuccess: (r) => done({ ok: r.ok, text: r.ok ? t('Test passed.') : r.message, fix: r.fix }),
    onError: (e: Error) => done({ ok: false, text: e.message }),
  });
  const status = useMutation({
    mutationFn: (s: 'ACTIVE' | 'INACTIVE' | 'SUSPENDED') => api(`/communication-settings/connections/${c.id}/status`, { method: 'POST', json: { status: s } }),
    onSuccess: () => done({ ok: true, text: t('Saved.') }),
    onError: (e: Error) => done({ ok: false, text: e.message }),
  });
  const makeDefault = useMutation({
    mutationFn: () => api(`/communication-settings/connections/${c.id}/default`, { method: 'POST' }),
    onSuccess: () => done({ ok: true, text: t('This is now the organisation’s default sender.') }),
    onError: (e: Error) => done({ ok: false, text: e.message }),
  });
  const remove = useMutation({
    mutationFn: () => api(`/communication-settings/connections/${c.id}`, { method: 'DELETE' }),
    onSuccess: () => void refresh(),
    onError: (e: Error) => done({ ok: false, text: e.message }),
  });
  const busy = test.isPending || status.isPending || makeDefault.isPending || remove.isPending;
  const off = c.status === 'INACTIVE' || c.status === 'SUSPENDED';
  return (
    <>
      <tr className={cn('align-top', off && 'opacity-70')}>
        <td className="px-3 py-3">
          <div className="flex items-start gap-2.5">
            <ProviderMark provider={c.provider} className="size-8 text-xs" />
            <div className="min-w-0">
              <p className="flex flex-wrap items-center gap-1.5 font-medium">
                <span className="truncate">{c.name}</span>
                {c.isDefault && (
                  <span className="inline-flex items-center gap-0.5 rounded bg-primary/10 px-1.5 text-[11px] text-primary">
                    <Star className="size-3" aria-hidden /> {t('Default')}
                  </span>
                )}
                {c.systemSender && <span className="rounded bg-muted px-1.5 text-[11px] text-muted-foreground">{t('System email')}</span>}
              </p>
              <p className="truncate text-xs text-muted-foreground">{c.address}</p>
              <div className="mt-1">
                <StatusChip status={c.status} />
              </div>
            </div>
          </div>
        </td>
        <td className="px-3 py-3 text-xs">
          <p className="font-mono">{c.host ? `${c.host}:${c.port}` : '—'}</p>
          <p className="text-muted-foreground">
            {c.security ? c.security.toUpperCase() : ''} · {authLabel(t, c)}
            {c.hasSecret && c.authMethod === 'password' && <span> · {t('password saved')}</span>}
          </p>
        </td>
        <td className="px-3 py-3">
          <WorkspaceChip ws={c.workspace} />
        </td>
        <td className="px-3 py-3 text-xs">
          <p>{c.accounts.map((a) => a.name).join(', ') || <span className="text-muted-foreground">{t('No account')}</span>}</p>
          <p className="text-muted-foreground">{t('{count} people', { count: c.people.length })}</p>
        </td>
        <td className="px-3 py-3">
          <HealthChip state={c.health.state} />
          {c.health.state === 'error' && c.health.lastError && <p className="mt-1 line-clamp-2 max-w-[220px] text-xs text-critical">{c.health.lastError}</p>}
        </td>
        <td className="px-3 py-3 text-xs text-muted-foreground">
          {c.lastSentAt ? relativeTime(c.lastSentAt) : t('Never')}
        </td>
        <td className="px-3 py-3">
          <div className="flex items-center justify-end gap-1">
            <Button size="sm" variant="outline" disabled={busy || off} onClick={() => test.mutate()}>
              {test.isPending ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Zap className="size-3.5" aria-hidden />} {t('Test')}
            </Button>
            {(c.canManage || caps.isSuper) && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="sm" variant="ghost" aria-label={t('More actions for {name}', { name: c.name })} disabled={busy}>
                    <MoreHorizontal className="size-4" aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {c.canManage && (
                    <DropdownMenuItem onSelect={onEdit}>
                      <Pencil className="size-4" aria-hidden /> {t('Edit settings')}
                    </DropdownMenuItem>
                  )}
                  {c.status !== 'ACTIVE' && c.status !== 'ERROR' && (caps.isSuper || c.status !== 'SUSPENDED') && (
                    <DropdownMenuItem onSelect={() => status.mutate('ACTIVE')}>
                      <Power className="size-4" aria-hidden /> {t('Activate')}
                    </DropdownMenuItem>
                  )}
                  {(c.status === 'ACTIVE' || c.status === 'ERROR') && c.canManage && (
                    <DropdownMenuItem onSelect={() => status.mutate('INACTIVE')}>
                      <Power className="size-4" aria-hidden /> {t('Deactivate')}
                    </DropdownMenuItem>
                  )}
                  {caps.isSuper && c.status !== 'SUSPENDED' && (
                    <DropdownMenuItem onSelect={() => status.mutate('SUSPENDED')}>
                      <ShieldAlert className="size-4" aria-hidden /> {t('Suspend for everyone')}
                    </DropdownMenuItem>
                  )}
                  {caps.isSuper && !c.isDefault && (
                    <DropdownMenuItem onSelect={() => makeDefault.mutate()}>
                      <Star className="size-4" aria-hidden /> {t('Make the default sender')}
                    </DropdownMenuItem>
                  )}
                  {c.canManage && (
                    <DropdownMenuItem className="text-critical" onSelect={() => remove.mutate()}>
                      <Trash2 className="size-4" aria-hidden /> {t('Delete connection')}
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </td>
      </tr>
      {result && (
        <tr>
          <td colSpan={7} className="px-3 pb-3 pt-0">
            <TestResultLine ok={result.ok} text={result.text} fix={result.fix ?? null} onClose={() => setResult(null)} />
          </td>
        </tr>
      )}
    </>
  );
}

export function TestResultLine({ ok, text, fix, onClose }: { ok: boolean; text: string; fix: string | null; onClose?: () => void }) {
  const t = useT();
  return (
    <div role={ok ? 'status' : 'alert'} className={cn('flex items-start gap-2 rounded-lg border px-3 py-2 text-sm', ok ? 'border-success/30 bg-success/10 text-success' : 'border-critical/30 bg-critical/10 text-critical')}>
      {ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden /> : <XCircle className="mt-0.5 size-4 shrink-0" aria-hidden />}
      <div className="min-w-0 flex-1">
        <p className="break-words">{t.maybe(text)}</p>
        {fix && (
          <p className="mt-1 flex items-start gap-1.5 text-xs text-foreground/80">
            <Wrench className="mt-0.5 size-3.5 shrink-0" aria-hidden /> {t.maybe(fix)}
          </p>
        )}
      </div>
      {onClose && (
        <button type="button" onClick={onClose} className="text-xs underline-offset-2 hover:underline">
          {t('Close')}
        </button>
      )}
    </div>
  );
}

const SECURITIES: MailSecurity[] = ['tls', 'starttls', 'none'];
export function securityLabel(t: Translator, s: MailSecurity): string {
  return { tls: t('SSL/TLS'), starttls: t('STARTTLS'), none: t('None (private network only)') }[s];
}

/** Adds or changes one SMTP connection. A changed server or password is tested before it is saved. */
function ConnectionDialog({ connection: c, caps, onClose }: { connection: EmailConnectionRow | null; caps: CommCapabilities; onClose: () => void }) {
  const t = useT();
  const refresh = useCommRefresh();
  const workspaces = useCommWorkspaces(!c);
  const [provider, setProvider] = useState<CommProvider>(c?.provider ?? 'custom');
  const preset = COMM_PROVIDER_INFO[provider];
  const server = preset.smtp;
  const [f, setF] = useState({
    name: c?.name ?? '',
    address: c?.address ?? '',
    displayName: c?.displayName ?? '',
    host: c?.host ?? server.host,
    port: String(c?.port ?? server.port),
    security: (c?.security ?? server.security) as MailSecurity,
    authMethod: (c?.authMethod === 'none' ? 'none' : 'password') as 'password' | 'none',
    username: c?.username ?? '',
    password: '',
    workspaceNodeId: c?.workspace.id ?? (caps.isSuper ? 'super' : ''),
  });
  const set = (k: keyof typeof f, v: string | boolean) => setF((x) => ({ ...x, [k]: v }));
  const [error, setError] = useState<{ text: string; fix?: string | null } | null>(null);
  const save = useMutation({
    mutationFn: () => {
      const body: Record<string, unknown> = { name: f.name, address: f.address, provider, host: f.host, port: Number(f.port), security: f.security };
      Object.assign(body, { displayName: f.displayName || undefined, authMethod: f.authMethod, username: f.username || undefined, ...(f.password ? { password: f.password } : {}) });
      if (!c) body.workspaceNodeId = f.workspaceNodeId || null;
      return c ? api(`/communication-settings/connections/${c.id}`, { method: 'PATCH', json: body }) : api('/communication-settings/smtp', { method: 'POST', json: body });
    },
    onSuccess: () => {
      void refresh();
      onClose();
    },
    onError: (e: Error & { details?: { message: string }[] }) => setError({ text: e.message }),
  });
  const choosable = (workspaces.data ?? []).filter((w) => w.level !== 'EXECUTIVE');
  return (
    <Dialog open onOpenChange={(o) => !o && !save.isPending && onClose()}>
      <DialogContent className="max-w-2xl p-6">
        <DialogTitle>{c ? t('Edit {name}', { name: c.name }) : t('Add SMTP connection')}</DialogTitle>
        <DialogDescription>{t('SampForce tests the server before saving. Passwords are encrypted and never shown again.')}</DialogDescription>
        <form
          className="mt-3 space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            save.mutate();
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="cx-provider" label={t('Provider')}>
              <Select
                id="cx-provider"
                value={provider}
                onChange={(e) => {
                  const p = e.target.value as CommProvider;
                  setProvider(p);
                  const s = COMM_PROVIDER_INFO[p].smtp;
                  setF((x) => ({ ...x, host: s.host || x.host, port: String(s.port), security: s.security }));
                }}
              >
                {COMM_PROVIDERS.map((p) => (
                  <option key={p} value={p}>
                    {t.maybe(providerName(p))}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="cx-name" label={t('Connection name')}>
              <Input id="cx-name" required maxLength={120} value={f.name} onChange={(e) => set('name', e.target.value)} placeholder={t('e.g. Sales sender')} />
            </Field>
            <Field id="cx-address" label={t('Email address')}>
              <Input id="cx-address" type="email" required value={f.address} onChange={(e) => set('address', e.target.value)} placeholder="sales@yourcompany.com" />
            </Field>
            <Field id="cx-display" label={t('Sender name')}>
              <Input id="cx-display" maxLength={120} value={f.displayName} onChange={(e) => set('displayName', e.target.value)} />
            </Field>
            <Field id="cx-host" label={t('Server')}>
              <Input id="cx-host" required value={f.host} onChange={(e) => set('host', e.target.value)} placeholder="smtp.yourcompany.com" className="font-mono" />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field id="cx-port" label={t('Port')}>
                <Input id="cx-port" required inputMode="numeric" value={f.port} onChange={(e) => set('port', e.target.value.replace(/\D/g, ''))} />
              </Field>
              <Field id="cx-sec" label={t('Encryption')}>
                <Select id="cx-sec" value={f.security} onChange={(e) => set('security', e.target.value)}>
                  {SECURITIES.map((s) => (
                    <option key={s} value={s}>
                      {securityLabel(t, s)}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <Field id="cx-auth" label={t('Sign-in')}>
              <Select id="cx-auth" value={f.authMethod} onChange={(e) => set('authMethod', e.target.value)}>
                <option value="password">{t('User name and password')}</option>
                <option value="none">{t('No sign-in (relay)')}</option>
              </Select>
            </Field>
            {f.authMethod === 'password' && (
              <>
                <Field id="cx-user" label={t('User name')} hint={t('Usually the email address.')}>
                  <Input id="cx-user" autoComplete="off" value={f.username} onChange={(e) => set('username', e.target.value)} placeholder={f.address} />
                </Field>
                <Field id="cx-pass" label={c?.hasSecret ? t('New password') : t('Password or app password')} hint={c?.hasSecret ? t('Leave empty to keep the saved one.') : undefined}>
                  <Input id="cx-pass" type="password" autoComplete="new-password" value={f.password} onChange={(e) => set('password', e.target.value)} required={!c?.hasSecret} />
                </Field>
              </>
            )}
            {!c && choosable.length > 1 && (
              <Field id="cx-ws" label={t('Managed by')}>
                <Select id="cx-ws" value={f.workspaceNodeId} onChange={(e) => set('workspaceNodeId', e.target.value)}>
                  {choosable.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.id === 'super' ? t('Super Workspace') : w.name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
          </div>
          <p className="text-xs text-muted-foreground">{t.maybe(preset.help)}</p>
          {error && <TestResultLine ok={false} text={error.text} fix={error.fix ?? null} />}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose} disabled={save.isPending}>
              {t('Cancel')}
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Zap className="size-4" aria-hidden />} {t('Test and save')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
