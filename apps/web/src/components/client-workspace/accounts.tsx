'use client';

import {
  CLIENT_ACCOUNT_STATE_LABELS,
  CLIENT_PASSWORD_MIN,
  CLIENT_SECTION_LABELS,
  CLIENT_SECTIONS,
  type ClientAccountInput,
  type ClientAccountRow,
  type ClientCredentials,
  type ClientSection,
  type ClientWorkspaceAccess,
  suggestClientUsername,
} from '@dealflow/types';
import { Button, cn, Dialog, DialogContent, DialogDescription, DialogTitle, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Field, Input } from '@dealflow/ui';
import { Ban, CheckCircle2, Clock, KeyRound, Link2, Loader2, LogOut, MoreHorizontal, Pencil, Search, ShieldCheck, Trash2, UserPlus, Users, Wand2 } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import * as React from 'react';
import { Select, Textarea } from '@/components/crm/select';
import { CopyButton, EmptyState } from '@/components/my-organization/parts';
import { ConfirmDeletionDialog } from '@/components/security/confirm-deletion-dialog';
import { ApiError } from '@/lib/api';
import { checkUsername, useClientAccounts, useClientTeam, useClientWorkspaceMutations } from '@/lib/client-workspace';
import { useRecordList } from '@/lib/crm';
import { useT } from '@/lib/i18n';

const STATE_STYLE: Record<ClientAccountRow['state'], string> = {
  active: 'bg-emerald-500/15 text-emerald-800 ring-emerald-500/30 dark:text-emerald-300',
  disabled: 'bg-slate-500/15 text-slate-700 ring-slate-500/30 dark:text-slate-300',
  expired: 'bg-amber-500/15 text-amber-800 ring-amber-500/30 dark:text-amber-300',
  locked: 'bg-rose-500/15 text-rose-800 ring-rose-500/30 dark:text-rose-300',
};

/** Client sign-ins: create, edit, new password, one-time password link, disable, end sessions, delete. */
export function ClientsPanel({ access, loginUrl, mailConfigured }: { access: ClientWorkspaceAccess; loginUrl: string; mailConfigured: boolean }) {
  const t = useT();
  const params = useSearchParams();
  const accounts = useClientAccounts();
  const m = useClientWorkspaceMutations();
  const [q, setQ] = React.useState('');
  const [state, setState] = React.useState('');
  const [editing, setEditing] = React.useState<ClientAccountRow | 'new' | null>(params.get('add') === '1' && access.manageAll ? 'new' : null);
  const [creds, setCreds] = React.useState<(ClientCredentials & { emailed?: boolean }) | null>(null);
  const [resetting, setResetting] = React.useState<ClientAccountRow | null>(null);
  const [deleting, setDeleting] = React.useState<ClientAccountRow | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  if (accounts.isPending) return <p className="text-sm text-muted-foreground">{t('Loading…')}</p>;
  if (accounts.isError) return <p className="rounded-xl border border-critical/40 bg-critical/5 p-4 text-sm">{t('Could not load. Refresh to try again.')}</p>;
  const needle = q.trim().toLowerCase();
  const rows = accounts.data.filter(
    (a) => (!state || a.state === state) && (!needle || [a.companyName, a.brandName, a.contactName, a.email, a.username].some((v) => v?.toLowerCase().includes(needle))),
  );
  const fail = (e: unknown) => setNotice(e instanceof Error ? e.message : t('Something went wrong. Please try again.'));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-56 flex-1">
          <span className="sr-only">{t('Search clients')}</span>
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search by company, contact, email or username')} className="ps-9" />
        </label>
        <Select value={state} onChange={(e) => setState(e.target.value)} aria-label={t('Status')} className="w-auto">
          <option value="">{t('Every status')}</option>
          {Object.entries(CLIENT_ACCOUNT_STATE_LABELS).map(([k, v]) => (
            <option key={k} value={k}>
              {t.maybe(v)}
            </option>
          ))}
        </Select>
        {access.manageAll && (
          <Button onClick={() => setEditing('new')}>
            <UserPlus className="size-4" aria-hidden /> {t('Add a client')}
          </Button>
        )}
      </div>
      {notice && (
        <p role="status" className="rounded-xl border border-border bg-muted/40 p-3 text-sm">
          {notice}
        </p>
      )}
      {!access.manageAll && <p className="text-xs text-muted-foreground">{t('You see the clients assigned to you. The Super Workspace, and Managers who manage Administration, add and change clients.')}</p>}
      {rows.length === 0 ? (
        <EmptyState
          icon={Users}
          title={accounts.data.length ? t('No client matches') : t('No clients yet')}
          text={accounts.data.length ? undefined : t('Add a client to make their username and password. They sign in at the Client Workspace page and see only what you allow.')}
          action={access.manageAll && !accounts.data.length ? <Button onClick={() => setEditing('new')}>{t('Add a client')}</Button> : undefined}
        />
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {rows.map((a) => (
            <li key={a.id} className="rounded-2xl border border-border bg-surface p-4 shadow-sm">
              <div className="flex items-start gap-3">
                <span className="relative inline-flex size-11 shrink-0 items-center justify-center rounded-xl bg-violet-500/10 font-bold text-violet-700 dark:text-violet-300">
                  {(a.brandName ?? a.companyName).slice(0, 2).toUpperCase()}
                  {a.online && <span className="absolute -end-0.5 -top-0.5 size-3 rounded-full border-2 border-surface bg-emerald-500" title={t('Online now')} />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{a.companyName}</p>
                  <p className="truncate text-sm text-muted-foreground">{[a.contactName, a.designation, a.email].filter(Boolean).join(' · ') || '—'}</p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
                    <span className={cn('rounded-full px-2 py-0.5 font-semibold ring-1', STATE_STYLE[a.state])}>{t.maybe(CLIENT_ACCOUNT_STATE_LABELS[a.state])}</span>
                    <code className="rounded-md bg-muted px-1.5 py-0.5">{a.username}</code>
                    <CopyButton value={a.username} label={t('Copy the username')} compact />
                    {a.online && a.viewing && <span className="text-emerald-700 dark:text-emerald-300">{t('viewing {section}', { section: t.maybe(CLIENT_SECTION_LABELS[a.viewing]) })}</span>}
                    {a.expiresAt && (
                      <span className="inline-flex items-center gap-1 text-muted-foreground">
                        <Clock className="size-3" aria-hidden /> {t('Access until {date}', { date: a.expiresAt })}
                      </span>
                    )}
                  </div>
                </div>
                {access.manageAll && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon" aria-label={t('Actions for {name}', { name: a.companyName })}>
                        <MoreHorizontal className="size-4" aria-hidden />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => setEditing(a)}>
                        <Pencil className="size-4" aria-hidden /> {t('Edit')}
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => setResetting(a)}>
                        <KeyRound className="size-4" aria-hidden /> {t('New password')}
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => m.passwordLink.mutateAsync({ id: a.id, email: mailConfigured && !!a.email }).then(setCreds, fail)}>
                        <Link2 className="size-4" aria-hidden /> {mailConfigured && a.email ? t('Email a one-time password link') : t('Make a one-time password link')}
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => m.update.mutateAsync({ id: a.id, input: { status: a.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE' } }).then(() => setNotice(a.status === 'ACTIVE' ? t('{name} can no longer sign in.', { name: a.companyName }) : t('{name} can sign in again.', { name: a.companyName })), fail)}>
                        {a.status === 'ACTIVE' ? <Ban className="size-4" aria-hidden /> : <CheckCircle2 className="size-4" aria-hidden />} {a.status === 'ACTIVE' ? t('Disable access') : t('Enable access')}
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => m.endSessions.mutateAsync(a.id).then((r) => setNotice(t('Signed out of {count} sessions.', { count: r.ended })), fail)}>
                        <LogOut className="size-4" aria-hidden /> {t('Sign out everywhere')}
                      </DropdownMenuItem>
                      {access.canDelete && (
                        <DropdownMenuItem onSelect={() => setDeleting(a)} className="text-critical">
                          <Trash2 className="size-4" aria-hidden /> {t('Delete')}
                        </DropdownMenuItem>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </div>
              <dl className="mt-3 grid grid-cols-4 gap-2 text-center text-xs">
                {[
                  [t('Sign-ins'), a.stats.logins],
                  [t('Views'), a.stats.documentViews + a.stats.sectionViews],
                  [t('Downloads'), a.stats.downloads],
                  [t('Comments'), a.stats.comments],
                ].map(([label, n]) => (
                  <div key={String(label)} className="rounded-lg bg-muted/50 px-1 py-1.5">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="text-sm font-semibold tabular-nums">{n}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-2 text-xs text-muted-foreground">
                {a.lastLoginAt ? t('Last signed in {when}', { when: new Date(a.lastLoginAt).toLocaleString(t.formatLocale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) }) : t('Has not signed in yet')}
                {a.assigned.length > 0 && <> · {t('Looked after by {names}', { names: a.assigned.map((p) => p.name).join(', ') })}</>}
                {a.hiddenSections.length > 0 && <> · {t('{count} sections hidden', { count: a.hiddenSections.length })}</>}
              </p>
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <AccountDialog
          account={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onCreated={(c) => {
            setEditing(null);
            setCreds(c);
          }}
        />
      )}
      {resetting && (
        <ResetDialog
          account={resetting}
          onClose={() => setResetting(null)}
          onDone={(c) => {
            setResetting(null);
            setCreds(c);
          }}
        />
      )}
      {creds && <CredentialsDialog creds={creds} loginUrl={loginUrl} onClose={() => setCreds(null)} />}
      <ConfirmDeletionDialog
        open={!!deleting}
        title={t('Delete {name}?', { name: deleting?.companyName ?? '' })}
        description={t('Their sign-in stops at once. Their comments, chat, meetings and activity history are deleted too.')}
        onCancel={() => setDeleting(null)}
        onConfirmed={(pass) => {
          const id = deleting!.id;
          setDeleting(null);
          m.remove.mutateAsync({ id, pass }).catch(fail);
        }}
      />
    </div>
  );
}

type Form = Omit<Required<ClientAccountInput>, 'assignedUserIds' | 'hiddenSections' | 'companyId' | 'expiresAt' | 'username' | 'password'> & {
  companyId: string | null;
  companyLabel: string;
  expiresAt: string;
  assignedUserIds: string[];
  hiddenSections: ClientSection[];
  username: string;
  passwordMode: 'generate' | 'type';
  password: string;
};

const toForm = (a: ClientAccountRow | null): Form => ({
  companyName: a?.companyName ?? '',
  brandName: a?.brandName ?? '',
  contactName: a?.contactName ?? '',
  designation: a?.designation ?? '',
  email: a?.email ?? '',
  phone: a?.phone ?? '',
  website: a?.website ?? '',
  industry: a?.industry ?? '',
  address: a?.address ?? '',
  internalNotes: a?.internalNotes ?? '',
  companyId: a?.company?.id ?? null,
  companyLabel: a?.company?.name ?? '',
  expiresAt: a?.expiresAt ?? '',
  assignedUserIds: a?.assigned.map((p) => p.id) ?? [],
  hiddenSections: a?.hiddenSections ?? [],
  username: a?.username ?? '',
  passwordMode: 'generate',
  password: '',
});

function AccountDialog({ account, onClose, onCreated }: { account: ClientAccountRow | null; onClose: () => void; onCreated: (c: ClientCredentials) => void }) {
  const t = useT();
  const m = useClientWorkspaceMutations();
  const team = useClientTeam();
  const [f, setF] = React.useState<Form>(() => toForm(account));
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [busy, setBusy] = React.useState(false);
  const [userCheck, setUserCheck] = React.useState<{ username: string; available: boolean; suggestion: string } | null>(null);
  const [companySearch, setCompanySearch] = React.useState('');
  const companies = useRecordList<{ id: string; name: string; website?: string | null }>('companies', { q: companySearch, pageSize: 6 }, companySearch.length > 1);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((p) => ({ ...p, [k]: v }));
  const suggested = suggestClientUsername(f.brandName || f.companyName || 'client');

  React.useEffect(() => {
    const name = f.username.trim().toLowerCase();
    if (!name || name === account?.username) return setUserCheck(null);
    const id = setTimeout(() => void checkUsername(name).then(setUserCheck, () => setUserCheck(null)), 350);
    return () => clearTimeout(id);
  }, [f.username, account?.username]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    const input = {
      companyName: f.companyName,
      brandName: f.brandName || null,
      contactName: f.contactName || null,
      designation: f.designation || null,
      email: f.email || null,
      phone: f.phone || null,
      website: f.website || null,
      industry: f.industry || null,
      address: f.address || null,
      internalNotes: f.internalNotes || null,
      companyId: f.companyId,
      assignedUserIds: f.assignedUserIds,
      hiddenSections: f.hiddenSections,
      expiresAt: f.expiresAt || null,
      ...(f.username.trim() && f.username.trim() !== account?.username ? { username: f.username.trim().toLowerCase() } : {}),
    };
    try {
      if (account) {
        await m.update.mutateAsync({ id: account.id, input });
        onClose();
      } else {
        onCreated(await m.create.mutateAsync({ ...input, ...(f.passwordMode === 'type' ? { password: f.password } : {}) }));
      }
    } catch (err) {
      const out: Record<string, string> = {};
      if (err instanceof ApiError) for (const d of err.details ?? []) out[d.path.split('.').pop() ?? ''] ??= d.message;
      setErrors(Object.keys(out).length ? out : { form: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="top-[4%] max-h-[92vh] max-w-3xl overflow-y-auto p-6">
        <DialogTitle className="text-lg font-semibold">{account ? t('Edit {name}', { name: account.companyName }) : t('Add a client')}</DialogTitle>
        <DialogDescription className="mb-4 text-sm text-muted-foreground">{t('The client signs in with a username and password and sees a read-only page of your organisation. Passwords are stored hashed: you see a new one once, then never again.')}</DialogDescription>
        <form onSubmit={submit} className="space-y-5" noValidate>
          <fieldset className="grid gap-3 sm:grid-cols-2">
            <legend className="mb-2 text-sm font-semibold">{t('Client details')}</legend>
            <Field id="cw-company" label={t('Company name *')} error={errors.companyName}>
              <Input value={f.companyName} onChange={(e) => set('companyName', e.target.value)} required autoFocus />
            </Field>
            <Field id="cw-brand" label={t('Brand name')} error={errors.brandName}>
              <Input value={f.brandName ?? ''} onChange={(e) => set('brandName', e.target.value)} />
            </Field>
            <Field id="cw-contact" label={t('Contact person')} error={errors.contactName}>
              <Input value={f.contactName ?? ''} onChange={(e) => set('contactName', e.target.value)} />
            </Field>
            <Field id="cw-designation" label={t('Designation')} error={errors.designation}>
              <Input value={f.designation ?? ''} onChange={(e) => set('designation', e.target.value)} />
            </Field>
            <Field id="cw-email" label={t('Email')} error={errors.email} hint={t('Password links, replies and meeting emails go here.')}>
              <Input type="email" value={f.email ?? ''} onChange={(e) => set('email', e.target.value)} />
            </Field>
            <Field id="cw-phone" label={t('Phone')} error={errors.phone}>
              <Input type="tel" value={f.phone ?? ''} onChange={(e) => set('phone', e.target.value)} />
            </Field>
            <Field id="cw-website" label={t('Website')} error={errors.website}>
              <Input value={f.website ?? ''} onChange={(e) => set('website', e.target.value)} placeholder="https://" />
            </Field>
            <Field id="cw-industry" label={t('Industry')} error={errors.industry}>
              <Input value={f.industry ?? ''} onChange={(e) => set('industry', e.target.value)} />
            </Field>
            <div className="sm:col-span-2">
              <Field id="cw-address" label={t('Address')} error={errors.address}>
                <Textarea rows={2} value={f.address ?? ''} onChange={(e) => set('address', e.target.value)} />
              </Field>
            </div>
            <div className="space-y-2 sm:col-span-2">
              <p className="text-sm font-medium">{t('Linked company in your CRM')}</p>
              {f.companyId ? (
                <p className="flex items-center gap-2 text-sm">
                  <span className="rounded-lg bg-muted px-2 py-1 font-medium">{f.companyLabel}</span>
                  <Button type="button" variant="ghost" size="sm" onClick={() => setF((p) => ({ ...p, companyId: null, companyLabel: '' }))}>
                    {t('Remove')}
                  </Button>
                </p>
              ) : (
                <div className="space-y-1.5">
                  <Input value={companySearch} onChange={(e) => setCompanySearch(e.target.value)} placeholder={t('Search Companies (optional)')} aria-label={t('Search Companies (optional)')} />
                  {companies.data?.items.length ? (
                    <ul className="max-h-40 overflow-y-auto rounded-xl border border-border">
                      {companies.data.items.map((c) => (
                        <li key={c.id}>
                          <button
                            type="button"
                            className="w-full px-3 py-2 text-start text-sm hover:bg-muted"
                            onClick={() => {
                              setF((p) => ({ ...p, companyId: c.id, companyLabel: c.name, companyName: p.companyName || c.name, website: p.website || c.website || '' }));
                              setCompanySearch('');
                            }}
                          >
                            {c.name}
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              )}
            </div>
          </fieldset>

          <fieldset className="grid gap-3 rounded-2xl border border-border bg-muted/20 p-4 sm:grid-cols-2">
            <legend className="px-1 text-sm font-semibold">
              <ShieldCheck className="me-1 inline size-4 text-primary" aria-hidden />
              {t('Sign-in')}
            </legend>
            <Field id="cw-username" label={t('Username')} error={errors.username} hint={userCheck ? (userCheck.available ? t('{name} is free.', { name: userCheck.username }) : t('Taken. Try {name}.', { name: userCheck.suggestion })) : account ? undefined : t('Leave empty to use {name}.', { name: suggested })}>
              <Input value={f.username} onChange={(e) => set('username', e.target.value.toLowerCase())} placeholder={suggested} autoComplete="off" spellCheck={false} />
            </Field>
            <Field id="cw-expires" label={t('Access ends on')} error={errors.expiresAt} hint={t('Leave empty for no end date.')}>
              <Input type="date" value={f.expiresAt} onChange={(e) => set('expiresAt', e.target.value)} />
            </Field>
            {!account && (
              <div className="space-y-2 sm:col-span-2">
                <p className="text-sm font-medium">{t('Password')}</p>
                <div role="radiogroup" className="flex flex-wrap gap-2">
                  {(['generate', 'type'] as const).map((mode) => (
                    <label key={mode} className={cn('inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-xl border px-3 text-sm', f.passwordMode === mode ? 'border-primary bg-primary/5' : 'border-border')}>
                      <input type="radio" name="cw-pw" checked={f.passwordMode === mode} onChange={() => set('passwordMode', mode)} />
                      {mode === 'generate' ? (
                        <>
                          <Wand2 className="size-4" aria-hidden /> {t('Make a strong password for me')}
                        </>
                      ) : (
                        t('I will type one')
                      )}
                    </label>
                  ))}
                </div>
                {f.passwordMode === 'type' && (
                  <Field id="cw-password" label={t('Password *')} error={errors.password} hint={t('At least {count} characters.', { count: CLIENT_PASSWORD_MIN })}>
                    <Input type="text" value={f.password} onChange={(e) => set('password', e.target.value)} autoComplete="new-password" spellCheck={false} />
                  </Field>
                )}
              </div>
            )}
          </fieldset>

          <fieldset className="space-y-2">
            <legend className="text-sm font-semibold">{t('Sections this client sees')}</legend>
            <p className="text-xs text-muted-foreground">{t('Untick a section to hide it from this client. Documents and cards also follow their own client access.')}</p>
            <div className="grid gap-1.5 sm:grid-cols-3">
              {CLIENT_SECTIONS.map((s) => (
                <label key={s} className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-border px-2.5 text-sm">
                  <input type="checkbox" checked={!f.hiddenSections.includes(s)} onChange={(e) => set('hiddenSections', e.target.checked ? f.hiddenSections.filter((x) => x !== s) : [...f.hiddenSections, s])} />
                  {t.maybe(CLIENT_SECTION_LABELS[s])}
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset className="space-y-2">
            <legend className="text-sm font-semibold">{t('Who looks after this client')}</legend>
            <p className="text-xs text-muted-foreground">{t('They get this client’s notifications and see the client in their Client Workspace.')}</p>
            <div className="grid max-h-40 gap-1.5 overflow-y-auto sm:grid-cols-2">
              {(team.data ?? []).map((p) => (
                <label key={p.id} className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-border px-2.5 text-sm">
                  <input type="checkbox" checked={f.assignedUserIds.includes(p.id)} onChange={(e) => set('assignedUserIds', e.target.checked ? [...f.assignedUserIds, p.id] : f.assignedUserIds.filter((x) => x !== p.id))} />
                  <span className="truncate">{p.name}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <Field id="cw-notes" label={t('Internal notes')} error={errors.internalNotes} hint={t('Only your team sees these.')}>
            <Textarea rows={2} value={f.internalNotes ?? ''} onChange={(e) => set('internalNotes', e.target.value)} />
          </Field>

          {errors.form && (
            <p role="alert" className="text-sm text-critical">
              {errors.form}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              {t('Cancel')}
            </Button>
            <Button type="submit" disabled={busy || !f.companyName.trim()}>
              {busy && <Loader2 className="size-4 animate-spin" aria-hidden />} {account ? t('Save') : t('Create sign-in')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ResetDialog({ account, onClose, onDone }: { account: ClientAccountRow; onClose: () => void; onDone: (c: ClientCredentials) => void }) {
  const t = useT();
  const m = useClientWorkspaceMutations();
  const [mode, setMode] = React.useState<'generate' | 'type'>('generate');
  const [password, setPassword] = React.useState('');
  const [newUsername, setNewUsername] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      onDone(await m.resetPassword.mutateAsync({ id: account.id, password: mode === 'type' ? password : undefined, regenerateUsername: newUsername }));
    } catch (err) {
      setError((err as Error).message);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg p-6">
        <DialogTitle className="text-lg font-semibold">{t('New password for {name}', { name: account.companyName })}</DialogTitle>
        <DialogDescription className="mb-4 text-sm text-muted-foreground">{t('The old password stops working and the client is signed out everywhere.')}</DialogDescription>
        <form onSubmit={submit} className="space-y-3">
          <label className="flex items-center gap-2 text-sm">
            <input type="radio" checked={mode === 'generate'} onChange={() => setMode('generate')} /> {t('Make a strong password for me')}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="radio" checked={mode === 'type'} onChange={() => setMode('type')} /> {t('I will type one')}
          </label>
          {mode === 'type' && (
            <Field id="cw-reset-pw" label={t('Password *')} hint={t('At least {count} characters.', { count: CLIENT_PASSWORD_MIN })}>
              <Input value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" spellCheck={false} />
            </Field>
          )}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={newUsername} onChange={(e) => setNewUsername(e.target.checked)} /> {t('Also make a new username')}
          </label>
          {error && (
            <p role="alert" className="text-sm text-critical">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              {t('Cancel')}
            </Button>
            <Button type="submit" disabled={m.resetPassword.isPending || (mode === 'type' && password.length < CLIENT_PASSWORD_MIN)}>
              {t('Set the new password')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The sign-in details, shown once: the password is never shown again. */
function CredentialsDialog({ creds, loginUrl, onClose }: { creds: ClientCredentials & { emailed?: boolean }; loginUrl: string; onClose: () => void }) {
  const t = useT();
  const m = useClientWorkspaceMutations();
  const [link, setLink] = React.useState<{ url: string; until: string | null } | null>(creds.passwordLink ? { url: creds.passwordLink, until: creds.passwordLinkExpiresAt ?? null } : null);
  // Making a link sets a new password, so the one shown before stops working.
  const [password, setPassword] = React.useState(creds.password);
  const all = [t('Sign in at: {url}', { url: creds.loginUrl || loginUrl }), t('Username: {name}', { name: creds.username }), password ? t('Password: {password}', { password }) : null, link ? t('Password link (opens once): {url}', { url: link.url }) : null]
    .filter(Boolean)
    .join('\n');
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg p-6">
        <DialogTitle className="text-lg font-semibold">{t('Sign-in details for {name}', { name: creds.account.companyName })}</DialogTitle>
        <DialogDescription className="mb-4 text-sm text-muted-foreground">
          {password ? t('Copy the password now. It is stored hashed and cannot be shown again.') : t('The password is inside the one-time link. Whoever opens the link first sees it once.')}
        </DialogDescription>
        <dl className="space-y-2">
          {[
            [t('Sign-in page'), creds.loginUrl || loginUrl],
            [t('Username'), creds.username],
            ...(password ? [[t('Password'), password]] : []),
            ...(link ? [[t('One-time password link'), link.url]] : []),
          ].map(([label, value]) => (
            <div key={label} className="flex items-center gap-2 rounded-xl border border-border bg-background/60 p-2.5">
              <div className="min-w-0 flex-1">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="truncate font-mono text-sm">{value}</dd>
              </div>
              <CopyButton value={value!} label={t('Copy {what}', { what: label! })} />
            </div>
          ))}
        </dl>
        {link?.until && <p className="mt-2 text-xs text-muted-foreground">{t('The link works once, until {when}.', { when: new Date(link.until).toLocaleString(t.formatLocale) })}</p>}
        {creds.emailed && <p className="mt-2 text-sm text-emerald-700 dark:text-emerald-300">{t('Emailed to the client, without the password. The password is only behind the link.')}</p>}
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          {!link && (
            <Button
              variant="outline"
              disabled={m.passwordLink.isPending}
              onClick={() => m.passwordLink.mutateAsync({ id: creds.account.id, email: false }).then((r) => {
                  setPassword(null);
                  setLink({ url: r.passwordLink!, until: r.passwordLinkExpiresAt ?? null });
                })}
              title={t('Makes a new password that only the link shows, so you can send the link instead of the password.')}
            >
              <Link2 className="size-4" aria-hidden /> {t('Use a one-time link instead')}
            </Button>
          )}
          <CopyButton value={all} label={t('Copy all')} className="min-h-10 px-3" />
          <Button onClick={onClose}>{t('Done')}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
