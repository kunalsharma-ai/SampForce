'use client';

import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, Input, Skeleton } from '@dealflow/ui';
import type { CommCapabilities, EmailAccountRow } from '@dealflow/types';
import { useMutation } from '@tanstack/react-query';
import { Inbox, Lock, Plus, Search, Send, Settings2, Trash2, Users } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Select } from '@/components/crm/select';
import { Field } from '@/components/revenue/tabs';
import { api } from '@/lib/api';
import { useCommAccounts, useCommConnections, useCommRefresh } from '@/lib/communication-settings';
import { useT } from '@/lib/i18n';
import { AccessEditor } from './access-editor';
import { AllocationEditor } from './allocation-tab';
import { Empty, HealthChip, ProviderMark, providerName, StatusChip, WorkspaceChip } from './parts';

/** Connected email accounts: each is an address with its SMTP and IMAP connections, workspaces and people. */
export function AccountsTab({ caps, onAdd }: { caps: CommCapabilities; onAdd: (() => void) | null }) {
  const t = useT();
  const accounts = useCommAccounts();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<'all' | 'shared' | 'personal' | 'failing' | 'off'>('all');
  const [open, setOpen] = useState<string | null>(null);
  const rows = useMemo(() => {
    const term = q.trim().toLowerCase();
    return (accounts.data ?? []).filter((a) => {
      if (term && ![a.name, a.address, a.workspace.name, ...a.access.map((x) => x.name)].some((s) => s.toLowerCase().includes(term))) return false;
      if (filter === 'shared') return !a.personalOf;
      if (filter === 'personal') return !!a.personalOf;
      if (filter === 'failing') return a.smtp?.health === 'error' || a.imap?.health === 'error';
      if (filter === 'off') return a.status !== 'ACTIVE';
      return true;
    });
  }, [accounts.data, q, filter]);
  const current = accounts.data?.find((a) => a.id === open) ?? null;

  if (accounts.isLoading) return <Skeleton className="h-64" />;
  if (accounts.isError) return <p role="alert" className="text-sm text-critical">{accounts.error.message}</p>;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search name, address, workspace or person')} aria-label={t('Search email accounts')} className="ps-9" />
        </div>
        <Select value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} aria-label={t('Show')} className="w-auto">
          <option value="all">{t('All accounts')}</option>
          <option value="shared">{t('Shared accounts')}</option>
          <option value="personal">{t('People’s own mailboxes')}</option>
          <option value="failing">{t('Failing')}</option>
          <option value="off">{t('Inactive or suspended')}</option>
        </Select>
      </div>

      {(accounts.data ?? []).length === 0 ? (
        <Empty title={t('No email accounts yet')}>
          {onAdd ? (
            <Button className="mt-3" onClick={onAdd}>
              <Plus className="size-4" aria-hidden /> {t('Add email account')}
            </Button>
          ) : (
            t('Nothing has been shared with you yet.')
          )}
        </Empty>
      ) : rows.length === 0 ? (
        <Empty title={t('No accounts match')} />
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {rows.map((a) => (
            <li key={a.id}>
              <AccountCard account={a} onOpen={() => setOpen(a.id)} />
            </li>
          ))}
        </ul>
      )}
      {current && <AccountDialog account={current} caps={caps} onClose={() => setOpen(null)} />}
    </div>
  );
}

function AccountCard({ account: a, onOpen }: { account: EmailAccountRow; onOpen: () => void }) {
  const t = useT();
  const people = a.access.filter((x) => x.status === 'ACTIVE');
  return (
    <button type="button" onClick={onOpen} className="group flex h-full w-full flex-col gap-3 rounded-xl border border-border bg-card p-4 text-start shadow-sm transition hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <div className="flex items-start gap-3">
        <ProviderMark provider={a.provider} />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 truncate font-semibold">
            <span className="truncate">{a.name}</span>
            {a.isDefault && <span className="rounded bg-primary/10 px-1.5 text-[11px] font-medium text-primary">{t('Default')}</span>}
            {a.sharing === 'PRIVATE' && <Lock className="size-3.5 shrink-0 text-muted-foreground" aria-label={t('Private')} />}
          </p>
          <p className="truncate text-sm text-muted-foreground">{a.address}</p>
        </div>
        <StatusChip status={a.status} />
      </div>
      <div className="grid grid-cols-2 gap-2 text-xs">
        <div className="flex items-center gap-1.5 rounded-lg bg-muted/50 px-2 py-1.5">
          <Send className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="text-muted-foreground">{t('SMTP')}</span>
          {a.smtp ? <HealthChip state={a.smtp.health} className="ms-auto" /> : <span className="ms-auto text-muted-foreground">{t('None')}</span>}
        </div>
        <div className="flex items-center gap-1.5 rounded-lg bg-muted/50 px-2 py-1.5">
          <Inbox className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="text-muted-foreground">{t('IMAP')}</span>
          {a.imap ? <HealthChip state={a.imap.health} className="ms-auto" /> : <span className="ms-auto text-muted-foreground">{t('None')}</span>}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <WorkspaceChip ws={a.workspace} />
        {a.personalOf && <span>{t('{name}’s own mailbox', { name: a.personalOf })}</span>}
        <span className="ms-auto inline-flex items-center gap-1">
          <Users className="size-3.5" aria-hidden /> {t('{count} people', { count: people.length })}
        </span>
      </div>
    </button>
  );
}

function AccountDialog({ account: a, caps, onClose }: { account: EmailAccountRow; caps: CommCapabilities; onClose: () => void }) {
  const t = useT();
  const refresh = useCommRefresh();
  const [section, setSection] = useState<'people' | 'settings' | 'workspaces'>('people');
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl p-6">
        <div className="flex items-start gap-3 pe-8">
          <ProviderMark provider={a.provider} />
          <div className="min-w-0">
            <DialogTitle className="truncate">{a.name}</DialogTitle>
            <DialogDescription className="truncate">
              {a.address} · {providerName(a.provider)}
            </DialogDescription>
          </div>
        </div>
        <div role="tablist" aria-label={t('Account sections')} className="mt-2 inline-flex rounded-lg border border-border bg-muted/40 p-1">
          {(
            [
              ['people', t('People & permissions')],
              ['workspaces', t('Workspaces')],
              ['settings', t('Settings')],
            ] as const
          ).map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={section === k} onClick={() => setSection(k)} className={`rounded-md px-3 py-1.5 text-sm font-medium ${section === k ? 'bg-background shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}>
              {label}
            </button>
          ))}
        </div>
        <div className="mt-3">
          {section === 'people' &&
            (a.personalOf ? (
              <div className="space-y-3">
                <p className="rounded-lg bg-muted/50 p-3 text-sm text-muted-foreground">{t('This is {name}’s own mailbox, connected under Mail. It stays private to them; the Super Workspace can suspend it but not share it.', { name: a.personalOf })}</p>
                <AccessEditor account={a} caps={caps} />
              </div>
            ) : (
              <AccessEditor account={a} caps={caps} />
            ))}
          {section === 'workspaces' && <AllocationEditor account={a} caps={caps} />}
          {section === 'settings' && <AccountSettings account={a} caps={caps} onDeleted={onClose} onSaved={() => void refresh()} />}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function AccountSettings({ account: a, caps, onDeleted, onSaved }: { account: EmailAccountRow; caps: CommCapabilities; onDeleted: () => void; onSaved: () => void }) {
  const t = useT();
  const refresh = useCommRefresh();
  const conns = useCommConnections();
  const [name, setName] = useState(a.name);
  const [displayName, setDisplayName] = useState(a.displayName ?? '');
  const [smtpId, setSmtpId] = useState(a.smtp?.id ?? '');
  const [imapId, setImapId] = useState(a.imap?.id ?? '');
  const [sharing, setSharing] = useState(a.sharing);
  const [status, setStatus] = useState(a.status);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const smtps = (conns.data ?? []).filter((c) => c.kind === 'SMTP' && (c.canManage || c.id === a.smtp?.id));
  const imaps = (conns.data ?? []).filter((c) => c.kind === 'IMAP' && (c.canManage || c.id === a.imap?.id) && (!c.personalOf || c.id === a.imap?.id));
  const save = useMutation({
    mutationFn: () =>
      api(`/communication-settings/accounts/${a.id}`, {
        method: 'PATCH',
        json: { name, displayName: displayName || undefined, smtpId: smtpId || null, imapId: imapId || null, ...(a.personalOf ? {} : { sharing }), status },
      }),
    onSuccess: () => {
      setError(null);
      setSaved(true);
      onSaved();
    },
    onError: (e: Error) => setError(e.message),
  });
  const remove = useMutation({
    mutationFn: () => api(`/communication-settings/accounts/${a.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void refresh();
      onDeleted();
    },
    onError: (e: Error) => setError(e.message),
  });
  if (!a.canManage) {
    return <p className="text-sm text-muted-foreground">{t('Only the Super Workspace, or a manager it allowed, changes this account.')}</p>;
  }
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        setSaved(false);
        save.mutate();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="acct-name" label={t('Account name')}>
          <Input id="acct-name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} />
        </Field>
        <Field id="acct-display" label={t('Sender name')} hint={t('Shown to recipients, e.g. “Sales Team”.')}>
          <Input id="acct-display" value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={120} />
        </Field>
        <Field id="acct-smtp" label={t('Sending (SMTP)')}>
          <Select id="acct-smtp" value={smtpId} onChange={(e) => setSmtpId(e.target.value)}>
            <option value="">{t('No sending')}</option>
            {smtps.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} · {c.address}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="acct-imap" label={t('Receiving (IMAP)')}>
          <Select id="acct-imap" value={imapId} onChange={(e) => setImapId(e.target.value)}>
            <option value="">{t('No inbox')}</option>
            {imaps.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} · {c.address}
              </option>
            ))}
          </Select>
        </Field>
        {!a.personalOf && (
          <Field id="acct-sharing" label={t('Sharing')} hint={sharing === 'PRIVATE' ? t('Only one person may use it.') : t('Many people may use it, each with their own permissions.')}>
            <Select id="acct-sharing" value={sharing} onChange={(e) => setSharing(e.target.value as typeof sharing)}>
              <option value="SHARED">{t('Shared')}</option>
              <option value="PRIVATE">{t('Private')}</option>
            </Select>
          </Field>
        )}
        <Field id="acct-status" label={t('Status')} hint={status === 'ACTIVE' ? undefined : t('Nobody can read or send with it until it is active again.')}>
          <Select id="acct-status" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
            <option value="ACTIVE">{t('Active')}</option>
            <option value="INACTIVE">{t('Inactive')}</option>
            {caps.isSuper && <option value="SUSPENDED">{t('Suspended')}</option>}
          </Select>
        </Field>
      </div>
      {error && (
        <p role="alert" className="text-sm text-critical">
          {error}
        </p>
      )}
      {saved && !error && <p role="status" className="text-sm text-success">{t('Saved.')}</p>}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
        <Button type="submit" disabled={save.isPending}>
          <Settings2 className="size-4" aria-hidden /> {t('Save changes')}
        </Button>
        {!a.personalOf && (
          <Button type="button" variant="outline" className="text-critical" disabled={remove.isPending} onClick={() => remove.mutate()}>
            <Trash2 className="size-4" aria-hidden /> {t('Delete account')}
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">{t('Deleting the account removes everyone’s access to it. Its SMTP and IMAP connections stay until you delete them too.')}</p>
    </form>
  );
}
