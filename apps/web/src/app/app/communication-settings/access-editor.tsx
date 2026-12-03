'use client';

import { Button, cn } from '@dealflow/ui';
import {
  type CommCapabilities,
  type CommWorkspaceOption,
  EMAIL_PERMISSION_INFO,
  EMAIL_PERMISSION_PRESETS,
  EMAIL_PERMISSIONS,
  EMAIL_PRESET_LABELS,
  EMAIL_READ_PERMISSIONS,
  EMAIL_SEND_PERMISSIONS,
  type EmailAccountRow,
  type EmailPermission,
  type EmailPermissionPreset,
  normalisePermissions,
  presetOf,
} from '@dealflow/types';
import { useMutation } from '@tanstack/react-query';
import { Check, Trash2, UserPlus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Select } from '@/components/crm/select';
import { api } from '@/lib/api';
import { useCommRefresh, useCommWorkspaces } from '@/lib/communication-settings';
import { relativeTime } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { PermissionChips, PresetLabel, WorkspaceChip } from './parts';

const GROUPS: { title: 'Reading' | 'Sending' | 'Settings'; perms: EmailPermission[] }[] = [
  { title: 'Reading', perms: ['view_inbox', 'read', 'view_sent', 'download_attachments', 'manage_folders', 'delete', 'view_tracking'] },
  { title: 'Sending', perms: ['send', 'compose', 'reply', 'reply_all', 'forward', 'edit_drafts'] },
  { title: 'Settings', perms: ['manage_smtp', 'manage_imap'] },
];

const PRESETS = Object.keys(EMAIL_PERMISSION_PRESETS) as EmailPermissionPreset[];

/**
 * Ticks for each permission, with presets on top ("Read only", "Read + reply"...). Permissions the account cannot
 * give (no IMAP: nothing to read; no SMTP: nothing to send) are shown switched off with the reason.
 */
export function PermissionPicker({ value, onChange, account, ceiling }: { value: EmailPermission[]; onChange: (v: EmailPermission[]) => void; account: Pick<EmailAccountRow, 'smtp' | 'imap'> | null; ceiling?: Set<EmailPermission> | null }) {
  const t = useT();
  const set = new Set(value);
  const blocked = (p: EmailPermission): string | null => {
    if (account && !account.imap && EMAIL_READ_PERMISSIONS.includes(p)) return t('This account has no IMAP connection.');
    if (account && !account.smtp && EMAIL_SEND_PERMISSIONS.includes(p)) return t('This account has no SMTP connection.');
    if (ceiling && !ceiling.has(p)) return t('You cannot give this permission.');
    return null;
  };
  const allowed = (perms: readonly EmailPermission[]) => perms.filter((p) => !blocked(p));
  const current = presetOf(value);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('Presets')}>
        {PRESETS.map((p) => {
          const perms = allowed(EMAIL_PERMISSION_PRESETS[p]);
          const disabled = perms.length !== EMAIL_PERMISSION_PRESETS[p].length;
          return (
            <button
              key={p}
              type="button"
              disabled={disabled}
              onClick={() => onChange(normalisePermissions(perms))}
              aria-pressed={current === p}
              className={cn(
                'rounded-full border px-2.5 py-1 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40',
                current === p ? 'border-primary bg-primary text-primary-foreground' : 'border-border hover:border-primary/50 hover:bg-primary/5',
              )}
            >
              {t.maybe(EMAIL_PRESET_LABELS[p])}
            </button>
          );
        })}
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {GROUPS.map((g) => (
          <fieldset key={g.title} className="space-y-1.5 rounded-lg border border-border p-2.5">
            <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t(g.title)}</legend>
            {g.perms.map((p) => {
              const why = blocked(p);
              return (
                <label key={p} className={cn('flex cursor-pointer items-start gap-2 rounded px-1 py-0.5 text-sm hover:bg-muted/60', why && 'cursor-not-allowed opacity-50')} title={why ?? t.maybe(EMAIL_PERMISSION_INFO[p].description)}>
                  <input
                    type="checkbox"
                    className="mt-0.5 size-4 accent-[hsl(var(--primary))]"
                    checked={set.has(p)}
                    disabled={!!why && !set.has(p)}
                    onChange={(e) => {
                      const next = new Set(set);
                      if (e.target.checked) next.add(p);
                      else next.delete(p);
                      onChange(normalisePermissions([...next]));
                    }}
                  />
                  <span className="min-w-0">
                    <span className="block leading-tight">{t.maybe(EMAIL_PERMISSION_INFO[p].label)}</span>
                    <span className="block text-[11px] leading-tight text-muted-foreground">{t.maybe(EMAIL_PERMISSION_INFO[p].description)}</span>
                  </span>
                </label>
              );
            })}
          </fieldset>
        ))}
      </div>
      {value.length > 0 && !value.includes('read') && value.includes('view_inbox') && <p className="text-xs text-warning">{t('Without “Read emails” the person sees the list but cannot open an email.')}</p>}
    </div>
  );
}

/** People with access to one account: change, add or remove, within what the caller may give. */
export function AccessEditor({ account, caps }: { account: EmailAccountRow; caps: CommCapabilities }) {
  const t = useT();
  const refresh = useCommRefresh();
  const workspaces = useCommWorkspaces(account.canAssign);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<EmailPermission[]>([]);
  const [adding, setAdding] = useState('');
  const [error, setError] = useState<string | null>(null);
  const active = account.access.filter((a) => a.status === 'ACTIVE');
  const people = useMemo(() => peopleOf(workspaces.data ?? []), [workspaces.data]);
  const free = people.filter((p) => !active.some((a) => a.userId === p.userId));

  const save = useMutation({
    mutationFn: (v: { userId: string; permissions: EmailPermission[] }) => api(`/communication-settings/accounts/${account.id}/access`, { method: 'PUT', json: v }),
    onSuccess: () => {
      setEditing(null);
      setAdding('');
      setError(null);
      void refresh();
    },
    onError: (e: Error) => setError(e.message),
  });
  const revoke = useMutation({
    mutationFn: (userId: string) => api(`/communication-settings/accounts/${account.id}/access/${userId}`, { method: 'DELETE' }),
    onSuccess: () => void refresh(),
    onError: (e: Error) => setError(e.message),
  });

  return (
    <div className="space-y-3">
      {error && (
        <p role="alert" className="text-sm text-critical">
          {error}
        </p>
      )}
      {active.length === 0 && <p className="text-sm text-muted-foreground">{t('Nobody has access yet.')}</p>}
      <ul className="divide-y divide-border rounded-lg border border-border">
        {active.map((a) => (
          <li key={a.id} className="space-y-2 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{a.name}</p>
                <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                  <span className="truncate">{a.email}</span>
                  <WorkspaceChip ws={a.workspace} />
                  {a.grantedBy && <span>· {t('given by {name} {time}', { name: a.grantedBy, time: relativeTime(a.updatedAt) })}</span>}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
                  <PresetLabel preset={a.preset} />
                </span>
                {a.canChange && editing !== a.userId && (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setEditing(a.userId);
                        setDraft(a.permissions);
                      }}
                    >
                      {t('Change')}
                    </Button>
                    <Button size="sm" variant="ghost" aria-label={t('Remove access for {name}', { name: a.name })} disabled={revoke.isPending} onClick={() => revoke.mutate(a.userId)}>
                      <Trash2 className="size-4 text-critical" aria-hidden />
                    </Button>
                  </>
                )}
              </div>
            </div>
            {editing === a.userId ? (
              <div className="space-y-2 rounded-lg bg-muted/40 p-3">
                <PermissionPicker value={draft} onChange={setDraft} account={account} ceiling={ceilingOf(caps)} />
                <div className="flex gap-2">
                  <Button size="sm" disabled={save.isPending} onClick={() => save.mutate({ userId: a.userId, permissions: draft })}>
                    <Check className="size-4" aria-hidden /> {t('Save permissions')}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
                    {t('Cancel')}
                  </Button>
                </div>
              </div>
            ) : (
              <PermissionChips permissions={a.permissions} max={10} />
            )}
          </li>
        ))}
      </ul>
      {account.canAssign && (
        <div className="space-y-2 rounded-lg border border-dashed border-border p-3">
          <label className="flex items-center gap-2 text-sm font-medium" htmlFor={`add-${account.id}`}>
            <UserPlus className="size-4 text-primary" aria-hidden /> {t('Give someone access')}
          </label>
          <Select
            id={`add-${account.id}`}
            value={adding}
            onChange={(e) => {
              setAdding(e.target.value);
              setDraft([...EMAIL_PERMISSION_PRESETS.read_only].filter((p) => (account.imap ? true : !EMAIL_READ_PERMISSIONS.includes(p))));
            }}
          >
            <option value="">{workspaces.isLoading ? t('Loading…') : t('Choose a person')}</option>
            {free.map((p) => (
              <option key={p.userId} value={p.userId}>
                {p.name} · {p.workspace}
              </option>
            ))}
          </Select>
          {adding && (
            <>
              <PermissionPicker value={draft} onChange={setDraft} account={account} ceiling={ceilingOf(caps)} />
              <Button size="sm" disabled={save.isPending || draft.length === 0} onClick={() => save.mutate({ userId: adding, permissions: draft })}>
                <Check className="size-4" aria-hidden /> {t('Give access')}
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** Settings permissions only for those holding the matching delegated right. */
export function ceilingOf(caps: CommCapabilities): Set<EmailPermission> | null {
  if (caps.isSuper) return null;
  const c = new Set<EmailPermission>(EMAIL_PERMISSIONS);
  if (!caps.rights.includes('manage_smtp')) c.delete('manage_smtp');
  if (!caps.rights.includes('manage_imap')) c.delete('manage_imap');
  return c;
}

export function peopleOf(ws: CommWorkspaceOption[]): { userId: string; name: string; email: string; workspace: string; workspaceId: string }[] {
  const out = new Map<string, { userId: string; name: string; email: string; workspace: string; workspaceId: string }>();
  for (const w of ws) for (const p of w.people) if (!out.has(p.userId)) out.set(p.userId, { ...p, workspace: w.name, workspaceId: w.id });
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}
