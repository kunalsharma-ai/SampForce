'use client';

import { Button, cn, Dialog, DialogContent, DialogDescription, DialogTitle, Input } from '@dealflow/ui';
import {
  COMM_PROVIDER_INFO,
  COMM_PROVIDERS,
  type CommCapabilities,
  type CommProvider,
  type CommTestResult,
  EMAIL_PERMISSION_PRESETS,
  EMAIL_PRESET_LABELS,
  EMAIL_SYNC_MINUTES,
  type EmailAccountRow,
  type EmailPermission,
  type EmailPermissionPreset,
  type MailSecurity,
  normalisePermissions,
} from '@dealflow/types';
import { useMutation } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, Check, CheckCircle2, Info, Loader2, LogIn, Plus, Power, Trash2, Zap } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Select } from '@/components/crm/select';
import { Field } from '@/components/revenue/tabs';
import { api } from '@/lib/api';
import { useCommRefresh, useCommWorkspaces } from '@/lib/communication-settings';
import { useT } from '@/lib/i18n';
import { peopleOf } from './access-editor';
import { securityLabel, syncLabel, TestResultLine } from './connections-tab';
import { ProviderMark, providerName } from './parts';

const STEPS = ['Provider', 'Connect', 'SMTP', 'IMAP', 'Test', 'Workspace', 'Permissions', 'Activate'] as const;
type Step = (typeof STEPS)[number];

interface Server {
  on: boolean;
  host: string;
  port: string;
  security: MailSecurity;
}

/**
 * The 8-step "Add email account" wizard (ADR 0116): provider, sign-in, SMTP, IMAP, a live test of both, the managing
 * workspace and allocations, people with their permissions, then activate. Nothing is saved until the last step, and
 * the server tests again before saving.
 */
export function AccountWizard({ caps, onClose }: { caps: CommCapabilities; onClose: (createdName: string | null) => void }) {
  const t = useT();
  const refresh = useCommRefresh();
  const workspaces = useCommWorkspaces();
  const [step, setStep] = useState(0);
  const [provider, setProvider] = useState<CommProvider | null>(null);
  const info = provider ? COMM_PROVIDER_INFO[provider] : null;
  const microsoft = info?.signIn === 'microsoft';
  const [acct, setAcct] = useState({ name: '', address: '', displayName: '', username: '', password: '' });
  const [smtp, setSmtp] = useState<Server>({ on: true, host: '', port: '587', security: 'starttls' });
  const [imap, setImap] = useState<Server & { sync: string }>({ on: true, host: '', port: '993', security: 'tls', sync: '5' });
  const [tests, setTests] = useState<{ smtp: CommTestResult | null; imap: CommTestResult | null }>({ smtp: null, imap: null });
  const [ws, setWs] = useState(caps.isSuper ? 'super' : '');
  const [sharing, setSharing] = useState<'SHARED' | 'PRIVATE'>('SHARED');
  const [alloc, setAlloc] = useState<Set<string>>(new Set());
  const [access, setAccess] = useState<{ userId: string; preset: EmailPermissionPreset }[]>([]);
  const [makeDefault, setMakeDefault] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const people = useMemo(() => peopleOf(workspaces.data ?? []), [workspaces.data]);
  const managing = (workspaces.data ?? []).filter((w) => w.level !== 'EXECUTIVE');
  const allocatable = (workspaces.data ?? []).filter((w) => w.id !== 'super' && (caps.isSuper || w.level === 'EXECUTIVE'));

  const choose = (p: CommProvider) => {
    const i = COMM_PROVIDER_INFO[p];
    setProvider(p);
    setSmtp((s) => ({ ...s, host: i.smtp.host, port: String(i.smtp.port), security: i.smtp.security }));
    setImap((s) => ({ ...s, host: i.imap.host, port: String(i.imap.port), security: i.imap.security }));
    setTests({ smtp: null, imap: null });
  };

  const permsOf = (preset: EmailPermissionPreset): EmailPermission[] =>
    normalisePermissions(EMAIL_PERMISSION_PRESETS[preset]).filter((p) => (imap.on ? true : !['view_inbox', 'read', 'delete', 'download_attachments', 'manage_folders', 'view_sent', 'manage_imap'].includes(p)) && (smtp.on ? true : !['send', 'reply', 'reply_all', 'forward', 'compose', 'edit_drafts', 'manage_smtp'].includes(p)));

  const runTests = useMutation({
    mutationFn: async () => {
      const base = { provider: provider!, address: acct.address, username: acct.username || undefined, password: acct.password || undefined };
      const [s, i] = await Promise.all([
        smtp.on ? api<CommTestResult>('/communication-settings/test', { method: 'POST', json: { ...base, kind: 'SMTP', host: smtp.host, port: Number(smtp.port), security: smtp.security } }) : Promise.resolve(null),
        imap.on ? api<CommTestResult>('/communication-settings/test', { method: 'POST', json: { ...base, kind: 'IMAP', host: imap.host, port: Number(imap.port), security: imap.security } }) : Promise.resolve(null),
      ]);
      return { smtp: s, imap: i };
    },
    onSuccess: (r) => {
      setTests(r);
      setError(null);
    },
    onError: (e: Error) => setError(e.message),
  });

  const create = useMutation({
    mutationFn: () =>
      api<{ account: EmailAccountRow }>('/communication-settings/wizard', {
        method: 'POST',
        json: {
          provider,
          name: acct.name,
          address: acct.address,
          displayName: acct.displayName || undefined,
          username: acct.username || undefined,
          password: acct.password || undefined,
          smtp: smtp.on ? { host: smtp.host, port: Number(smtp.port), security: smtp.security } : null,
          imap: imap.on ? { host: imap.host, port: Number(imap.port), security: imap.security, syncMinutes: Number(imap.sync) } : null,
          sharing,
          workspaceNodeId: ws || null,
          allocations: [...alloc],
          access: access.map((a) => ({ userId: a.userId, permissions: permsOf(a.preset) })).filter((a) => a.permissions.length),
          makeDefault,
        },
      }),
    onSuccess: (r) => {
      void refresh();
      onClose(r.account.name);
    },
    onError: (e: Error) => setError(e.message),
  });

  const microsoftStart = useMutation({
    mutationFn: () => api<{ url: string }>('/communication-settings/microsoft/start', { method: 'POST', json: { provider, address: acct.address, name: acct.name, displayName: acct.displayName || undefined, workspaceNodeId: ws || null, sharing } }),
    onSuccess: (r) => window.location.assign(r.url),
    onError: (e: Error) => setError(e.message),
  });

  const testsPassed = (!smtp.on || tests.smtp?.ok) && (!imap.on || tests.imap?.ok);
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(acct.address);
  const canNext: Record<Step, boolean> = {
    Provider: !!provider,
    Connect: !!acct.name.trim() && emailOk && (microsoft || !!acct.password),
    SMTP: !smtp.on || (!!smtp.host.trim() && !!Number(smtp.port)),
    IMAP: (!imap.on || (!!imap.host.trim() && !!Number(imap.port))) && (smtp.on || imap.on),
    Test: !!testsPassed,
    Workspace: true,
    Permissions: sharing === 'SHARED' || access.length <= 1,
    Activate: true,
  };
  const current = STEPS[step]!;
  const next = () => {
    setError(null);
    // A change before the test step means testing again.
    if (current === 'Connect' || current === 'SMTP' || current === 'IMAP') setTests({ smtp: null, imap: null });
    setStep((s) => Math.min(STEPS.length - 1, s + 1));
  };
  const stepLabel: Record<Step, string> = {
    Provider: t('Provider'),
    Connect: t('Connect'),
    SMTP: t('SMTP'),
    IMAP: t('IMAP'),
    Test: t('Test'),
    Workspace: t('Workspace'),
    Permissions: t('Permissions'),
    Activate: t('Activate'),
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !create.isPending && onClose(null)}>
      <DialogContent className="max-w-3xl p-6">
        <DialogTitle>{t('Add email account')}</DialogTitle>
        <DialogDescription>{t('Step {n} of {total}: {name}', { n: step + 1, total: STEPS.length, name: stepLabel[current] })}</DialogDescription>

        {/* Progress: every step by name, done ones ticked. */}
        <ol className="mt-3 grid grid-cols-4 gap-1.5 sm:grid-cols-8" aria-label={t('Steps')}>
          {STEPS.map((s, i) => (
            <li key={s} className="min-w-0">
              <div className={cn('h-1.5 rounded-full transition-colors', i < step ? 'bg-success' : i === step ? 'bg-primary' : 'bg-muted')} aria-hidden />
              <p className={cn('mt-1 flex items-center gap-1 truncate text-[11px]', i === step ? 'font-semibold text-foreground' : 'text-muted-foreground')} aria-current={i === step ? 'step' : undefined}>
                {i < step && <Check className="size-3 shrink-0 text-success" aria-hidden />}
                {i + 1}. {stepLabel[s]}
              </p>
            </li>
          ))}
        </ol>

        <div className="mt-4 min-h-[300px]">
          {current === 'Provider' && (
            <div className="grid gap-2 sm:grid-cols-2">
              {COMM_PROVIDERS.map((p) => {
                const i = COMM_PROVIDER_INFO[p];
                return (
                  <button
                    key={p}
                    type="button"
                    onClick={() => choose(p)}
                    aria-pressed={provider === p}
                    className={cn('flex items-start gap-3 rounded-xl border p-3 text-start transition', provider === p ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'border-border hover:border-primary/40 hover:bg-muted/40')}
                  >
                    <ProviderMark provider={p} />
                    <span className="min-w-0">
                      <span className="block font-medium">{t.maybe(i.name)}</span>
                      <span className="block text-xs text-muted-foreground">{i.signIn === 'microsoft' ? t('Sign in with Microsoft') : t('Email address and (app) password')}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {current === 'Connect' && info && (
            <div className="space-y-4">
              <p className="flex items-start gap-2 rounded-lg bg-muted/50 p-3 text-sm text-muted-foreground">
                <Info className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden /> {t.maybe(info.help)}
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field id="wz-name" label={t('Account name')} hint={t('What people see, e.g. “Sales team”.')}>
                  <Input id="wz-name" value={acct.name} onChange={(e) => setAcct({ ...acct, name: e.target.value })} maxLength={120} autoFocus />
                </Field>
                <Field id="wz-address" label={t('Email address')}>
                  <Input id="wz-address" type="email" value={acct.address} onChange={(e) => setAcct({ ...acct, address: e.target.value.trim() })} placeholder="sales@yourcompany.com" />
                </Field>
                <Field id="wz-display" label={t('Sender name')} hint={t('Shown to recipients, e.g. “Sales Team”.')}>
                  <Input id="wz-display" value={acct.displayName} onChange={(e) => setAcct({ ...acct, displayName: e.target.value })} maxLength={120} />
                </Field>
                {!microsoft && (
                  <>
                    <Field id="wz-user" label={t('User name')} hint={t('Leave empty to use the email address.')}>
                      <Input id="wz-user" autoComplete="off" value={acct.username} onChange={(e) => setAcct({ ...acct, username: e.target.value })} />
                    </Field>
                    <Field id="wz-pass" label={t('Password or app password')} hint={t('Encrypted, stored once for everyone, never shown again.')} className="sm:col-span-2">
                      <Input id="wz-pass" type="password" autoComplete="new-password" value={acct.password} onChange={(e) => setAcct({ ...acct, password: e.target.value })} />
                    </Field>
                  </>
                )}
              </div>
              {microsoft && (
                <div className="space-y-3 rounded-xl border border-primary/30 bg-primary/5 p-4">
                  <div className="grid gap-3 sm:grid-cols-2">
                    {managing.length > 1 && (
                      <Field id="wz-ms-ws" label={t('Managed by')}>
                        <Select id="wz-ms-ws" value={ws} onChange={(e) => setWs(e.target.value)}>
                          {managing.map((w) => (
                            <option key={w.id} value={w.id}>
                              {w.id === 'super' ? t('Super Workspace') : w.name}
                            </option>
                          ))}
                        </Select>
                      </Field>
                    )}
                    <Field id="wz-ms-sharing" label={t('Sharing')}>
                      <Select id="wz-ms-sharing" value={sharing} onChange={(e) => setSharing(e.target.value as typeof sharing)}>
                        <option value="SHARED">{t('Shared')}</option>
                        <option value="PRIVATE">{t('Private')}</option>
                      </Select>
                    </Field>
                  </div>
                  <p className="text-sm text-muted-foreground">{t('Microsoft opens to sign in to this mailbox. When you come back, SampForce has tested sending and receiving and the account is active; then give people access on its card.')}</p>
                  {!caps.microsoftAvailable && <p className="text-sm text-warning">{t('Microsoft sign-in is not set up for your organisation yet. Ask the SampForce operator to add the Microsoft app, or connect the mailbox to Microsoft 365 under Integrations.')}</p>}
                  <Button disabled={!canNext.Connect || microsoftStart.isPending || !caps.microsoftAvailable} onClick={() => microsoftStart.mutate()}>
                    {microsoftStart.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <LogIn className="size-4" aria-hidden />} {t('Sign in with Microsoft')}
                  </Button>
                </div>
              )}
            </div>
          )}

          {current === 'SMTP' && (
            <ServerForm
              id="smtp"
              title={t('Sending (SMTP)')}
              toggle={t('Send email from this account')}
              offNote={t('Without SMTP the account can only be read.')}
              value={smtp}
              onChange={setSmtp}
              note={info?.serverSavesSent ? t('This provider files sent mail in Sent by itself.') : t('SampForce files a copy of each sent email in Sent.')}
            />
          )}

          {current === 'IMAP' && (
            <div className="space-y-4">
              <ServerForm id="imap" title={t('Receiving (IMAP)')} toggle={t('Read this mailbox in SampForce')} offNote={t('Without IMAP the account can only send.')} value={imap} onChange={(v) => setImap({ ...imap, ...v })} />
              {imap.on && (
                <Field id="wz-sync" label={t('Check for new email')} className="max-w-xs">
                  <Select id="wz-sync" value={imap.sync} onChange={(e) => setImap({ ...imap, sync: e.target.value })}>
                    {EMAIL_SYNC_MINUTES.map((m) => (
                      <option key={m} value={m}>
                        {syncLabel(t, m)}
                      </option>
                    ))}
                  </Select>
                </Field>
              )}
              {!smtp.on && !imap.on && <p className="text-sm text-critical">{t('Set up sending, receiving or both.')}</p>}
            </div>
          )}

          {current === 'Test' && (
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">{t('SampForce signs in to each server now, without sending any email. Both must pass before you continue.')}</p>
              <Button onClick={() => runTests.mutate()} disabled={runTests.isPending}>
                {runTests.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Zap className="size-4" aria-hidden />} {tests.smtp || tests.imap ? t('Test again') : t('Run the test')}
              </Button>
              <div className="space-y-2">
                {smtp.on && (
                  <TestRow label={t('Sending (SMTP)')} result={tests.smtp} pending={runTests.isPending} host={`${smtp.host}:${smtp.port}`} />
                )}
                {imap.on && <TestRow label={t('Receiving (IMAP)')} result={tests.imap} pending={runTests.isPending} host={`${imap.host}:${imap.port}`} />}
              </div>
              {info && info.notes.length > 0 && (
                <ul className="space-y-1 rounded-lg bg-muted/40 p-3 text-xs text-muted-foreground">
                  {info.notes.map((n) => (
                    <li key={n} className="flex items-start gap-1.5">
                      <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden /> {t.maybe(n)}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {current === 'Workspace' && (
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                {managing.length > 1 && (
                  <Field id="wz-ws" label={t('Managed by')} hint={t('The workspace that looks after this account.')}>
                    <Select id="wz-ws" value={ws} onChange={(e) => setWs(e.target.value)}>
                      {managing.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.id === 'super' ? t('Super Workspace') : w.name}
                        </option>
                      ))}
                    </Select>
                  </Field>
                )}
                <Field id="wz-sharing" label={t('Sharing')} hint={sharing === 'PRIVATE' ? t('Only one person may use it.') : t('Many people may use it, each with their own permissions.')}>
                  <Select id="wz-sharing" value={sharing} onChange={(e) => setSharing(e.target.value as typeof sharing)}>
                    <option value="SHARED">{t('Shared')}</option>
                    <option value="PRIVATE">{t('Private')}</option>
                  </Select>
                </Field>
              </div>
              <div>
                <p className="mb-2 text-sm font-medium">{t('Allocate to workspaces')}</p>
                {allocatable.length === 0 ? (
                  <p className="text-sm text-muted-foreground">{t('There are no workspaces to allocate to yet.')}</p>
                ) : (
                  <div className="grid max-h-56 gap-1.5 overflow-y-auto sm:grid-cols-2">
                    {allocatable.map((w) => (
                      <label key={w.id} className={cn('flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-2 text-sm', alloc.has(w.id) ? 'border-primary/50 bg-primary/5' : 'border-border hover:bg-muted/50')}>
                        <input
                          type="checkbox"
                          className="size-4 accent-[hsl(var(--primary))]"
                          checked={alloc.has(w.id)}
                          onChange={(e) => {
                            const n = new Set(alloc);
                            if (e.target.checked) n.add(w.id);
                            else n.delete(w.id);
                            setAlloc(n);
                          }}
                        />
                        <span className="min-w-0 flex-1 truncate">{w.name}</span>
                        <span className="text-[11px] text-muted-foreground">{w.level === 'MANAGER' ? t('Manager') : t('Executive')}</span>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {current === 'Permissions' && (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">{t('Give people access now, or later from the account. “Read only” lets someone read but not reply, send, forward or delete.')}</p>
              {access.map((a, i) => {
                const person = people.find((p) => p.userId === a.userId);
                return (
                  <div key={a.userId} className="flex flex-wrap items-center gap-2 rounded-lg border border-border p-2.5">
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">
                      {person?.name ?? a.userId} <span className="text-xs font-normal text-muted-foreground">· {person?.workspace}</span>
                    </span>
                    <Select aria-label={t('Permissions for {name}', { name: person?.name ?? '' })} className="w-auto" value={a.preset} onChange={(e) => setAccess(access.map((x, j) => (j === i ? { ...x, preset: e.target.value as EmailPermissionPreset } : x)))}>
                      {(Object.keys(EMAIL_PERMISSION_PRESETS) as EmailPermissionPreset[]).filter((p) => caps.isSuper || p !== 'owner').map((p) => (
                        <option key={p} value={p}>
                          {t.maybe(EMAIL_PRESET_LABELS[p])}
                        </option>
                      ))}
                    </Select>
                    <Button size="sm" variant="ghost" aria-label={t('Remove {name}', { name: person?.name ?? '' })} onClick={() => setAccess(access.filter((_, j) => j !== i))}>
                      <Trash2 className="size-4 text-critical" aria-hidden />
                    </Button>
                  </div>
                );
              })}
              <Select
                aria-label={t('Add a person')}
                value=""
                onChange={(e) => e.target.value && setAccess([...access, { userId: e.target.value, preset: imap.on ? 'read_only' : 'send_reply' }])}
              >
                <option value="">{t('+ Add a person')}</option>
                {people
                  .filter((p) => !access.some((a) => a.userId === p.userId))
                  .map((p) => (
                    <option key={p.userId} value={p.userId}>
                      {p.name} · {p.workspace}
                    </option>
                  ))}
              </Select>
              {sharing === 'PRIVATE' && access.length > 1 && <p className="text-sm text-critical">{t('A private account has one person. Make it shared to add more.')}</p>}
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Plus className="size-3.5" aria-hidden /> {t('Exact ticks for each permission are on the account after it is saved.')}
              </p>
            </div>
          )}

          {current === 'Activate' && (
            <div className="space-y-4">
              <dl className="grid gap-2 rounded-xl border border-border p-4 text-sm sm:grid-cols-2">
                <Summary label={t('Account')} value={`${acct.name} · ${acct.address}`} />
                <Summary label={t('Provider')} value={provider ? t.maybe(providerName(provider)) : ''} />
                <Summary label={t('Sending (SMTP)')} value={smtp.on ? `${smtp.host}:${smtp.port} · ${securityLabel(t, smtp.security)}` : t('No sending')} />
                <Summary label={t('Receiving (IMAP)')} value={imap.on ? `${imap.host}:${imap.port} · ${syncLabel(t, Number(imap.sync))}` : t('No inbox')} />
                <Summary label={t('Sharing')} value={sharing === 'SHARED' ? t('Shared') : t('Private')} />
                <Summary label={t('Workspaces')} value={alloc.size ? t('{count} workspaces', { count: alloc.size }) : t('Not allocated')} />
                <Summary label={t('People')} value={t('{count} people', { count: access.length })} />
              </dl>
              {caps.isSuper && smtp.on && (
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" className="size-4 accent-[hsl(var(--primary))]" checked={makeDefault} onChange={(e) => setMakeDefault(e.target.checked)} />
                  {t('Make it the organisation’s default sending account')}
                </label>
              )}
              <p className="flex items-start gap-2 text-sm text-muted-foreground">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" aria-hidden /> {t('Activating tests both servers once more, saves the password encrypted and starts checking the inbox.')}
              </p>
            </div>
          )}
        </div>

        {error && (
          <p role="alert" className="mt-3 text-sm text-critical">
            {t.maybe(error)}
          </p>
        )}

        <div className="mt-4 flex items-center justify-between gap-2 border-t border-border pt-4">
          <Button variant="ghost" onClick={() => (step === 0 ? onClose(null) : setStep(step - 1))} disabled={create.isPending}>
            <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden /> {step === 0 ? t('Cancel') : t('Back')}
          </Button>
          {current === 'Activate' ? (
            <Button onClick={() => create.mutate()} disabled={create.isPending}>
              {create.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Power className="size-4" aria-hidden />} {t('Activate account')}
            </Button>
          ) : !(current === 'Connect' && microsoft) ? (
            <Button onClick={next} disabled={!canNext[current]}>
              {t('Next')} <ArrowRight className="size-4 rtl:rotate-180" aria-hidden />
            </Button>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ServerForm({ id, title, toggle, offNote, value, onChange, note }: { id: string; title: string; toggle: string; offNote: string; value: Server; onChange: (v: Server) => void; note?: string }) {
  const t = useT();
  return (
    <div className="space-y-3">
      <label className="flex items-center gap-2 text-sm font-medium">
        <input type="checkbox" className="size-4 accent-[hsl(var(--primary))]" checked={value.on} onChange={(e) => onChange({ ...value, on: e.target.checked })} />
        {toggle}
      </label>
      {value.on ? (
        <fieldset className="grid gap-3 rounded-xl border border-border p-4 sm:grid-cols-[1fr_110px_190px]">
          <legend className="px-1 text-sm font-semibold">{title}</legend>
          <Field id={`${id}-host`} label={t('Server')}>
            <Input id={`${id}-host`} className="font-mono" value={value.host} onChange={(e) => onChange({ ...value, host: e.target.value.trim() })} placeholder={id === 'smtp' ? 'smtp.yourcompany.com' : 'imap.yourcompany.com'} />
          </Field>
          <Field id={`${id}-port`} label={t('Port')}>
            <Input id={`${id}-port`} inputMode="numeric" value={value.port} onChange={(e) => onChange({ ...value, port: e.target.value.replace(/\D/g, '') })} />
          </Field>
          <Field id={`${id}-sec`} label={t('Encryption')}>
            <Select id={`${id}-sec`} value={value.security} onChange={(e) => onChange({ ...value, security: e.target.value as MailSecurity })}>
              {(['tls', 'starttls', 'none'] as const).map((s) => (
                <option key={s} value={s}>
                  {securityLabel(t, s)}
                </option>
              ))}
            </Select>
          </Field>
        </fieldset>
      ) : (
        <p className="text-sm text-muted-foreground">{offNote}</p>
      )}
      {value.on && note && <p className="text-xs text-muted-foreground">{note}</p>}
    </div>
  );
}

function TestRow({ label, result, pending, host }: { label: string; result: CommTestResult | null; pending: boolean; host: string }) {
  const t = useT();
  return (
    <div className="rounded-lg border border-border p-3">
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="font-medium">{label}</span>
        <span className="font-mono text-xs text-muted-foreground">{host}</span>
      </div>
      <div className="mt-2">
        {pending ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden /> {t('Testing…')}
          </p>
        ) : result ? (
          <TestResultLine ok={result.ok} text={result.ok ? t('Signed in. It works.') : result.message} fix={result.fix} />
        ) : (
          <p className="text-sm text-muted-foreground">{t('Not tested yet.')}</p>
        )}
      </div>
    </div>
  );
}

function Summary({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="truncate font-medium">{value}</dd>
    </div>
  );
}
