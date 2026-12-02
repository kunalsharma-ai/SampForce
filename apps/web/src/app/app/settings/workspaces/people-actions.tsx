'use client';

import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Dialog, DialogContent, DialogDescription, DialogTitle, Input } from '@dealflow/ui';
import { type MemberRemoved, type MemberRow, type WorkspacePerson, type WorkspaceRow, type WorkspaceTree, workspaceLabel } from '@dealflow/types';
import { Check, Copy, MoveRight, UserMinus, X } from 'lucide-react';
import { useId, useState } from 'react';
import { Select } from '@/components/crm/select';
import { PersonPopover } from '@/components/people/person-popover';
import { UserAvatar } from '@/components/people/user-avatar';
import { ErrorText, Field } from '@/components/revenue/tabs';
import { useMembers } from '@/lib/crm';
import { formatDate } from '@/lib/crm';
import { useT } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { useWorkspaceMutations } from '@/lib/workspaces';
import { RemoveMemberDialog } from './remove-member';

/*
 * People and invitations on the Workspaces page (ADR 0112), replacing Team Management: a new invitation link for a
 * workspace's person (a lost link, or someone new), withdrawing an invitation, removing a person, and moving the people
 * still in the Super Workspace from before it became one person's into a Manager, HR or Executive Workspace.
 */

/** Makes a new link for the person invited into a workspace, or for a new email. Shown once, like every link. */
export function InviteLinkDialog({ row, onClose }: { row: WorkspaceRow; onClose: () => void }) {
  const t = useT();
  const id = useId();
  const { invite } = useWorkspaceMutations();
  const waiting = row.invitations[0] ?? null;
  const [email, setEmail] = useState(waiting?.email ?? '');
  const [name, setName] = useState(waiting?.name ?? '');
  const [copied, setCopied] = useState(false);
  const made = invite.data;
  const changed = !waiting || email.trim().toLowerCase() !== waiting.email;

  return (
    <Dialog open onOpenChange={(o) => !o && !invite.isPending && onClose()}>
      <DialogContent className="max-w-lg p-6" data-invite-dialog>
        <DialogTitle className="text-lg font-semibold">{t('New invitation link for {name}', { name: row.name })}</DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">
          {waiting
            ? t('{email} was invited and has not joined yet. A new link replaces the old one, which stops working at once.', { email: waiting.email })
            : t('Nobody is waiting to join this workspace. Enter who should get it.')}
        </DialogDescription>
        {made ? (
          <div className="mt-4 space-y-3" role="status" data-invite-link>
            <p className="text-sm">{t('Send this link to {email}. It works once, for seven days, and is shown only now.', { email: made.email })}</p>
            <div className="flex gap-2">
              <Input readOnly value={made.inviteUrl} aria-label={t('Invitation link')} className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  void navigator.clipboard
                    ?.writeText(made.inviteUrl)
                    .then(() => setCopied(true))
                    .catch(() => setCopied(false))
                }
              >
                {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
                {copied ? t('Copied') : t('Copy')}
              </Button>
            </div>
            <div className="flex justify-end">
              <Button type="button" onClick={onClose}>
                {t('Done')}
              </Button>
            </div>
          </div>
        ) : (
          <form
            className="mt-4 space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              invite.mutate({ id: row.id, input: { ...(changed ? { email: email.trim() } : {}), ...(changed && name.trim().length >= 2 ? { name: name.trim() } : {}) } });
            }}
          >
            <Field id={`${id}-email`} label={t('Work email')}>
              <Input id={`${id}-email`} type="email" required maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            {changed && (
              <Field id={`${id}-name`} label={t('Full name')}>
                <Input id={`${id}-name`} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
              </Field>
            )}
            <ErrorText error={invite.error} />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={onClose}>
                {t('Cancel')}
              </Button>
              <Button type="submit" disabled={invite.isPending || !email.trim()}>
                {invite.isPending ? t('Creating…') : t('Make a new link')}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Removing a person from a workspace (and the organisation): what moves, who receives it, then the password. */
export function RemovePersonDialog({ person, onClose, onRemoved }: { person: WorkspacePerson; onClose: () => void; onRemoved: (r: MemberRemoved) => void }) {
  const members = useMembers();
  const member = members.data?.find((m) => m.userId === person.userId);
  if (!member) return null;
  return <RemoveMemberDialog member={member} onClose={onClose} onRemoved={onRemoved} />;
}

/**
 * The people and invitations still in the Super Workspace besides its person, from before it became one person's.
 * Each moves into a Manager, HR or Executive Workspace (an existing one, or a new one made for them), or is removed.
 * Nothing moves by itself, so nobody loses access without the Super Workspace choosing it.
 */
export function SuperWorkspacePeople({ tree, onCreateFor }: { tree: WorkspaceTree; onCreateFor: (person: WorkspacePerson) => void }) {
  const t = useT();
  const me = useSession().data?.user.id;
  const { assign, revokeInvitation } = useWorkspaceMutations();
  const members = useMembers();
  const [target, setTarget] = useState<Record<string, string>>({});
  const [removing, setRemoving] = useState<WorkspacePerson | null>(null);
  const [removed, setRemoved] = useState<MemberRemoved | null>(null);
  if (tree.mine.level !== 'SUPER') return null;
  const others = tree.mine.people.filter((p) => p.userId !== me);
  const invites = tree.mine.invitations;
  if (!others.length && !invites.length && !removed) return null;
  const roleOf = (p: WorkspacePerson): MemberRow | undefined => members.data?.find((m) => m.userId === p.userId);
  const places = tree.workspaces.filter((w) => w.level !== 'SUPER' && !w.deactivatedAt && (w.level === 'MANAGER' || (w.people.length === 0 && w.invitations.length === 0)));

  return (
    <Card className="border-warning/50" data-super-people>
      <CardHeader>
        <CardTitle>{t('People still in the Super Workspace')}</CardTitle>
        <CardDescription>
          {t('The Super Workspace is for one person: you. These people joined it before that rule. Give each a Manager, HR or Executive Workspace so they get exactly what you choose. Until then they keep working as today.')}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {removed && (
          <p role="status" className="rounded-md bg-success/10 px-3 py-2 text-sm" data-member-removed>
            {removed.handoverTo
              ? t('{name} was removed. {count} records and tasks now belong to {person}.', { name: removed.name, count: removed.recordsMoved, person: removed.handoverTo })
              : t('{name} was removed.', { name: removed.name })}
          </p>
        )}
        <ErrorText error={assign.error ?? revokeInvitation.error} />
        <ul className="divide-y divide-border text-sm" aria-label={t('People still in the Super Workspace')}>
          {others.map((p) => (
            <li key={p.userId} className="flex flex-wrap items-center gap-3 py-3" data-super-person={p.email}>
              <PersonPopover userId={p.userId} name={p.name}>
                <button type="button" aria-label={t('View the profile of {name}', { name: p.name })} className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <UserAvatar userId={p.userId} name={p.name} className="size-9 text-[11px]" />
                </button>
              </PersonPopover>
              <span className="min-w-[12rem] flex-1">
                <span className="block font-medium">{p.name}</span>
                <span className="block text-muted-foreground">
                  {p.email}
                  {roleOf(p) && <> · {t('was {role}', { role: t.maybe(roleOf(p)!.roleName) })}</>}
                </span>
              </span>
              <Button type="button" size="sm" onClick={() => onCreateFor(p)}>
                {t('Create a workspace for them')}
              </Button>
              {places.length > 0 && (
                <span className="flex items-center gap-2">
                  <Select aria-label={t('Move {name} into', { name: p.name })} value={target[p.userId] ?? ''} onChange={(e) => setTarget((x) => ({ ...x, [p.userId]: e.target.value }))} className="h-9 max-w-52">
                    <option value="">{t('Move into…')}</option>
                    {places.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name} ({t.maybe(workspaceLabel(w.level, w.kind))})
                      </option>
                    ))}
                  </Select>
                  <Button type="button" size="sm" variant="outline" disabled={!target[p.userId] || assign.isPending} onClick={() => assign.mutate({ id: target[p.userId]!, userId: p.userId })}>
                    <MoveRight className="size-4" aria-hidden />
                    {t('Move')}
                  </Button>
                </span>
              )}
              <Button type="button" size="sm" variant="ghost" aria-label={t('Remove {name}', { name: p.name })} onClick={() => (setRemoved(null), setRemoving(p))}>
                <UserMinus className="size-4" aria-hidden />
                {t('Remove')}
              </Button>
            </li>
          ))}
          {invites.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center gap-3 py-3" data-super-invite={i.email}>
              <span className="min-w-[12rem] flex-1">
                <span className="block font-medium">{i.email}</span>
                <span className="block text-muted-foreground">{t('Invited to the Super Workspace; expires {date}', { date: formatDate(i.expiresAt) })}</span>
              </span>
              <Button type="button" size="sm" variant="ghost" onClick={() => revokeInvitation.mutate(i.id)} disabled={revokeInvitation.isPending} aria-label={t('Withdraw the invitation for {email}', { email: i.email })}>
                <X className="size-4" aria-hidden />
                {t('Withdraw')}
              </Button>
            </li>
          ))}
        </ul>
        {removing && <RemovePersonDialog person={removing} onClose={() => setRemoving(null)} onRemoved={setRemoved} />}
      </CardContent>
    </Card>
  );
}
