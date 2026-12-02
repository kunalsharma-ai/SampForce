'use client';

import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
  Skeleton,
} from '@dealflow/ui';
import {
  type MemberRemoved,
  WORKSPACE_LEVEL_LABEL,
  type WorkspaceDeleted,
  type WorkspacePermissionsInput,
  type WorkspacePerson,
  type WorkspaceRow,
  type WorkspaceRules,
  type WorkspaceTree,
  workspaceLabel,
} from '@dealflow/types';
import { Ban, Building2, ChevronDown, Crown, KeyRound, Link2, Pencil, Plus, Power, PowerOff, Trash2, UserMinus, X } from 'lucide-react';
import { useState } from 'react';
import { Select } from '@/components/crm/select';
import { ErrorText, Field } from '@/components/revenue/tabs';
import { useMembers } from '@/lib/crm';
import { useT } from '@/lib/i18n';
import { fmtLocale } from '@/lib/i18n/locale';
import { useSession } from '@/lib/session';
import { useCanDelete } from '@/lib/features';
import { useWorkspaceMutations, useWorkspaceTree } from '@/lib/workspaces';
import { type CreateType, CreateWorkspaceSection } from './create-workspace';
import { InviteLinkDialog, RemovePersonDialog, SuperWorkspacePeople } from './people-actions';
import { GrantEverything, PermissionEditor, usePermissionDraft } from './permission-editor';
import { MemberPosition } from './member-position';
import { InfoTip } from '@/components/info-tip';
import { DeactivateWorkspaceDialog, DeleteWorkspaceDialog } from './workspace-lifecycle';


/**
 * Workspaces and the Permission Center (ADR 0071, part 3). The Super Workspace manages every workspace; a Manager
 * Workspace manages its own Executive Workspaces. Every rule is enforced by the API; this page only offers what it allows.
 */
export function WorkspacesManager() {
  const t = useT();
  const tree = useWorkspaceTree();
  const { reactivate, withdrawInvite } = useWorkspaceMutations();
  const canDelete = useCanDelete('workspace_management');
  const [creating, setCreating] = useState<CreateType | null>(null);
  const [createFor, setCreateFor] = useState<WorkspacePerson | null>(null);
  const [inviting, setInviting] = useState<WorkspaceRow | null>(null);
  const [removingPerson, setRemovingPerson] = useState<WorkspacePerson | null>(null);
  const [personRemoved, setPersonRemoved] = useState<MemberRemoved | null>(null);
  const [deactivating, setDeactivating] = useState<WorkspaceRow | null>(null);
  const [blacklisting, setBlacklisting] = useState<WorkspaceRow | null>(null);
  const [deleting, setDeleting] = useState<WorkspaceRow | null>(null);
  const [deleted, setDeleted] = useState<WorkspaceDeleted | null>(null);
  const [permissionsOf, setPermissionsOf] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);

  if (tree.isPending) return <Skeleton className="h-64" />;
  if (tree.error) return <ErrorText error={tree.error} />;
  const data = tree.data;
  const byId = new Map(data.workspaces.map((w) => [w.id, w]));
  const parentOf = (w: WorkspaceRow) => (w.parentId ? byId.get(w.parentId) : undefined);
  const selected = permissionsOf ? byId.get(permissionsOf) : undefined;
  const edited = editing ? byId.get(editing) : undefined;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex-row flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle>{data.organization.name}</CardTitle>
            <CardDescription>
              {t('You are in the {level} as {designation}.', { level: t.maybe(WORKSPACE_LEVEL_LABEL[data.mine.level]), designation: t.maybe(data.mine.designation) })}
            </CardDescription>
          </div>
          {(data.canCreate.managers || data.canCreate.executives) && (
            <Button size="sm" onClick={() => (setCreateFor(null), setCreating(data.canCreate.managers ? 'MANAGER' : 'EXECUTIVE'), document.getElementById('create')?.scrollIntoView({ behavior: 'smooth' }))}>
              <Plus className="size-4" aria-hidden />
              {t('Create a workspace')}
            </Button>
          )}
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Meter label={t('Manager Workspaces')} used={data.usage.managers.used} max={data.usage.managers.max} />
          <Meter label={t('Executive Workspaces')} used={data.usage.executives.used} max={data.usage.executives.max} />
          {!data.canCreate.managers && !data.canCreate.executives && data.mine.level !== 'EXECUTIVE' && (
            <p className="text-sm text-muted-foreground sm:col-span-2">{t('You cannot create workspaces right now: the limit is reached, or the workspace above yours has not allowed it.')}</p>
          )}
        </CardContent>
      </Card>

      {data.mine.level === 'SUPER' && (
        <div className="flex gap-3 rounded-lg border border-accent/40 bg-accent/5 p-4 text-sm" role="note" data-super-banner>
          <Crown className="mt-0.5 size-5 shrink-0 text-accent" aria-hidden />
          <div>
            <p className="font-medium">{t('{company} has one Super Workspace, and it is yours.', { company: data.organization.name })}</p>
            <p className="text-muted-foreground">{t('It holds the company’s settings, billing and every workspace below it. There is only ever one, so it cannot be created again, deactivated or deleted; closing the company is the only way to end it.')}</p>
          </div>
        </div>
      )}

      <SuperWorkspacePeople
        tree={data}
        onCreateFor={(p) => {
          setCreateFor(p);
          setCreating('EXECUTIVE');
          document.getElementById('create')?.scrollIntoView({ behavior: 'smooth' });
        }}
      />

      <CreateWorkspaceSection tree={data} chosen={creating} existing={createFor} onChoose={(c) => (setCreating(c), c === null && setCreateFor(null))} />

      <Card id="structure" className="scroll-mt-20">
        <CardHeader>
          <CardTitle>{t('Workspace structure')}</CardTitle>
          <CardDescription>{t('Who reports to whom. Use Actions on a workspace below yours to edit it, choose what it may use and do, deactivate or delete it.')}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="inline-flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm font-medium" data-company-node>
            <Building2 className="size-4 text-muted-foreground" aria-hidden />
            <span className="sr-only">{t('Company')}: </span>
            {data.organization.name}
          </div>
          <ul className="ms-5 mt-3 space-y-3 border-s border-border ps-5" aria-label={t('Workspace structure')} data-workspace-tree>
            {roots(data).map((w) => (
              <Branch
                key={w.id}
                row={w}
                tree={data}
                depth={1}
                canDelete={canDelete}
                onPermissions={setPermissionsOf}
                onEdit={setEditing}
                onDeactivate={setDeactivating}
                onBlacklist={setBlacklisting}
                onReactivate={(r) => reactivate.mutate(r.id)}
                onDelete={(r) => (setDeleted(null), setDeleting(r))}
                onInvite={setInviting}
                onWithdrawInvite={(r) => withdrawInvite.mutate(r.id)}
                onRemovePerson={(p) => (setPersonRemoved(null), setRemovingPerson(p))}
              />
            ))}
          </ul>
          <ErrorText error={reactivate.error ?? withdrawInvite.error} />
          {personRemoved && (
            <p role="status" className="mt-3 rounded-md bg-success/10 px-3 py-2 text-sm" data-member-removed>
              {personRemoved.handoverTo
                ? t('{name} was removed. {count} records and tasks now belong to {person}.', { name: personRemoved.name, count: personRemoved.recordsMoved, person: personRemoved.handoverTo })
                : t('{name} was removed.', { name: personRemoved.name })}
            </p>
          )}
          <p role="status" className="mt-3 text-sm text-muted-foreground" data-workspace-deleted>
            {deleted &&
              (deleted.handoverTo
                ? t('{name} was deleted. {records} records and {workspaces} workspaces went to {to}.', { name: deleted.name, records: deleted.recordsMoved, workspaces: deleted.workspacesMoved, to: deleted.handoverTo })
                : t('{name} was deleted.', { name: deleted.name }))}
          </p>
        </CardContent>
      </Card>

      {inviting && <InviteLinkDialog row={inviting} onClose={() => setInviting(null)} />}
      {removingPerson && <RemovePersonDialog person={removingPerson} onClose={() => setRemovingPerson(null)} onRemoved={setPersonRemoved} />}
      {selected && <PermissionCenter row={selected} parent={parentOf(selected) ?? data.mine} callerLevel={data.mine.level} rules={data.rules} onClose={() => setPermissionsOf(null)} />}
      {edited && <EditDialog row={edited} tree={data} onClose={() => setEditing(null)} />}
      {deactivating && <DeactivateWorkspaceDialog row={deactivating} onClose={() => setDeactivating(null)} />}
      {blacklisting && <DeactivateWorkspaceDialog blacklist row={blacklisting} onClose={() => setBlacklisting(null)} />}
      {deleting && <DeleteWorkspaceDialog row={deleting} onClose={() => setDeleting(null)} onDeleted={setDeleted} />}
    </div>
  );
}

/** Top of the visible tree: the caller's own workspace and anything whose parent the caller cannot see. */
function roots(tree: WorkspaceTree): WorkspaceRow[] {
  const ids = new Set(tree.workspaces.map((w) => w.id));
  return tree.workspaces.filter((w) => !w.parentId || !ids.has(w.parentId));
}

function Meter({ label, used, max }: { label: string; used: number; max: number | null }) {
  const t = useT();
  const pct = max ? Math.min(100, Math.round((used / max) * 100)) : 0;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span>{label}</span>
        <span className="tabular" data-usage={label}>
          {max === null ? t('{used} used, no limit', { used }) : t('{used} of {max} used', { used, max })}
        </span>
      </div>
      {max !== null && (
        <div className="mt-1 h-1.5 rounded-full bg-muted" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={used}>
          <div className={`h-full rounded-full ${used >= max ? 'bg-warning' : 'bg-primary'}`} style={{ width: `${pct}%` }} />
        </div>
      )}
    </div>
  );
}

type BranchProps = {
  row: WorkspaceRow;
  tree: WorkspaceTree;
  depth: number;
  canDelete: boolean;
  onPermissions: (id: string) => void;
  onEdit: (id: string) => void;
  onDeactivate: (row: WorkspaceRow) => void;
  onBlacklist: (row: WorkspaceRow) => void;
  onReactivate: (row: WorkspaceRow) => void;
  onDelete: (row: WorkspaceRow) => void;
  onInvite: (row: WorkspaceRow) => void;
  onWithdrawInvite: (row: WorkspaceRow) => void;
  onRemovePerson: (person: WorkspacePerson) => void;
};

function Branch(props: BranchProps) {
  const { row, tree, depth, canDelete, onPermissions, onEdit, onDeactivate, onBlacklist, onReactivate, onDelete, onInvite, onWithdrawInvite, onRemovePerson } = props;
  const me = useSession().data?.user.id;
  const t = useT();
  const children = tree.workspaces.filter((w) => w.parentId === row.id).sort((a, b) => (a.level === b.level ? a.name.localeCompare(b.name) : a.level === 'MANAGER' ? -1 : 1));
  const mine = row.id === tree.mine.id;
  const blocked = !!row.deactivatedAt || !!row.blacklistedUntil;
  const status = row.deactivatedAt
    ? { tone: 'warning' as const, label: t('Deactivated') }
    : row.blacklistedUntil
      ? { tone: 'critical' as const, label: t('Blacklisted until {date}', { date: fmtDay(row.blacklistedUntil) }) }
    : row.people.length
      ? { tone: 'success' as const, label: t('Active') }
      : row.pendingInvites.length
        ? { tone: 'primary' as const, label: t('Invited') }
        : { tone: 'neutral' as const, label: t('Empty') };
  const executives = tree.workspaces.filter((w) => w.parentId === row.id && w.level === 'EXECUTIVE').length;
  return (
    // Connector lines: each child hangs off the vertical line of the list it is in (see the ul below).
    <li className={depth > 0 ? 'relative before:absolute before:-start-5 before:top-7 before:w-5 before:border-t before:border-border' : undefined}>
      <div className={`flex flex-wrap items-start gap-3 rounded-lg border bg-card p-3 shadow-sm ${row.level === 'SUPER' ? 'border-accent/50' : 'border-border'}`} data-workspace={row.name} data-level={row.level}>
        <div className="min-w-0 flex-1 space-y-1">
          <p className="flex flex-wrap items-center gap-2 font-medium">
            {row.name}
            <Badge tone={row.level === 'SUPER' ? 'accent' : row.kind === 'HR' ? 'success' : row.level === 'MANAGER' ? 'primary' : 'neutral'} data-workspace-kind={row.kind ?? row.level}>
              {t.maybe(workspaceLabel(row.level, row.kind))}
            </Badge>
            <Badge tone={status.tone} data-workspace-status>
              {status.label}
            </Badge>
            {mine && <Badge tone="success">{t('Yours')}</Badge>}
          </p>
          {row.deactivatedAt && row.deactivationReason && <p className="text-xs text-warning" data-deactivation-reason>{t('Deactivated: {reason}', { reason: row.deactivationReason })}</p>}
          {row.blacklistedUntil && row.blacklistReason && <p className="text-xs text-critical" data-blacklist-reason>{t('Blacklisted: {reason}', { reason: row.blacklistReason })}</p>}
          {row.lockedByConsole && <p className="text-xs text-muted-foreground" data-console-lock>{t('SampForce support set this block, so only they can lift it.')}</p>}
          <p className="text-sm text-muted-foreground">
            {t.maybe(row.designation)}
            {row.department && <> · {row.department}</>}
          </p>
          <p className="text-sm" data-workspace-person>
            {row.people.length ? row.people.map((p) => `${p.name} (${p.email})`).join(', ') : row.pendingInvites.length ? t('Invited: {emails}', { emails: row.pendingInvites.join(', ') }) : t('Nobody in it yet')}
            {row.people.length > 0 && row.pendingInvites.length > 0 && <> · {t('Invited: {emails}', { emails: row.pendingInvites.join(', ') })}</>}
          </p>
          <p className="text-xs text-muted-foreground" data-workspace-usage>
            {row.level === 'SUPER' ? (
              <>
                {limitText(t, t('Manager Workspaces'), tree.usage.managers)} · {limitText(t, t('Executive Workspaces'), tree.usage.executives)}
              </>
            ) : row.level === 'MANAGER' ? (
              t('Executive Workspaces in its team: {count}', { count: executives })
            ) : (
              t('Counts towards the Executive Workspaces limit')
            )}
            {' · '}
            {t('Features: {count}', { count: row.features.length })}
            {row.restrictedFeatures.length > 0 && <> · {t('Not given: {count}', { count: row.restrictedFeatures.length })}</>}
          </p>
        </div>
        {row.editable && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="outline" aria-label={t('Actions for {name}', { name: row.name })}>
                {t('Actions')}
                <ChevronDown className="size-4" aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => onEdit(row.id)}>
                <Pencil aria-hidden />
                {t('Edit')}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onPermissions(row.id)}>
                <KeyRound aria-hidden />
                {t('Permissions')}
              </DropdownMenuItem>
              {(row.level === 'MANAGER' || row.people.length === 0) && (
                <DropdownMenuItem onSelect={() => onInvite(row)}>
                  <Link2 aria-hidden />
                  {t('New invitation link')}
                </DropdownMenuItem>
              )}
              {row.invitations.length > 0 && (
                <DropdownMenuItem onSelect={() => onWithdrawInvite(row)}>
                  <X aria-hidden />
                  {t('Withdraw invitation')}
                </DropdownMenuItem>
              )}
              {row.people
                .filter((p) => p.userId !== me)
                .map((p) => (
                  <DropdownMenuItem key={p.userId} onSelect={() => onRemovePerson(p)}>
                    <UserMinus aria-hidden />
                    {t('Remove {name}', { name: p.name })}
                  </DropdownMenuItem>
                ))}
              {blocked ? (
                !row.lockedByConsole && (
                  <DropdownMenuItem onSelect={() => onReactivate(row)}>
                    <Power aria-hidden />
                    {t('Reactivate')}
                  </DropdownMenuItem>
                )
              ) : (
                <>
                  <DropdownMenuItem onSelect={() => onDeactivate(row)}>
                    <PowerOff aria-hidden />
                    {t('Deactivate')}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => onBlacklist(row)}>
                    <Ban aria-hidden />
                    {t('Blacklist for a while')}
                  </DropdownMenuItem>
                </>
              )}
              {canDelete && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem className="text-critical focus:text-critical" onSelect={() => onDelete(row)}>
                    <Trash2 aria-hidden />
                    {t('Delete')}
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {children.length > 0 && (
        <ul className="ms-5 mt-3 space-y-3 border-s border-border ps-5">
          {children.map((c) => (
            <Branch key={c.id} {...props} row={c} depth={depth + 1} />
          ))}
        </ul>
      )}
    </li>
  );
}

function limitText(t: ReturnType<typeof useT>, label: string, u: { used: number; max: number | null }): string {
  return u.max === null ? t('{label}: {used}, no limit', { label, used: u.used }) : t('{label}: {used} of {max}', { label, used: u.used, max: u.max });
}

// ───────────── Permission Center ─────────────

function PermissionCenter({ row, parent, callerLevel, rules, onClose }: { row: WorkspaceRow; parent: WorkspaceRow; callerLevel: WorkspaceRow['level']; rules?: WorkspaceRules; onClose: () => void }) {
  const t = useT();
  const { permissions } = useWorkspaceMutations();
  const draft = usePermissionDraft({ level: row.level, parent, callerLevel, rules, start: row });
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const saved = savedAt !== null && savedAt === draft.dirty;
  const save = () => {
    const input = draft.choice() as WorkspacePermissionsInput;
    const at = draft.dirty;
    permissions.mutate({ id: row.id, input }, { onSuccess: () => setSavedAt(at) });
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="top-[5%] max-h-[90vh] max-w-4xl overflow-y-auto p-6">
        <DialogTitle className="text-lg font-semibold">{t('Permissions for {name}', { name: row.name })}</DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">
          {t('Choose what {name} may use and do. You can only hand down what {parent} has. Records it created stay; a feature you take away becomes unavailable to it at once.', { name: row.name, parent: parent.name })}
        </DialogDescription>
        <div className="mt-4">
          <GrantEverything draft={draft} name={row.name} />
        </div>
        <form
          className="mt-4 space-y-6"
          data-permission-center
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <PermissionEditor draft={draft} name={row.name} />
          <ErrorText error={permissions.error} />
          <div className="flex flex-wrap items-center justify-end gap-2">
            <p role="status" aria-live="polite" className="me-auto text-sm text-muted-foreground">
              {saved ? t('Saved. It applies on its next request.') : ''}
            </p>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('Close')}
            </Button>
            <Button type="submit" disabled={permissions.isPending}>
              {permissions.isPending ? t('Saving…') : t('Save permissions')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ───────────── Creating and editing ─────────────

function EditDialog({ row, tree, onClose }: { row: WorkspaceRow; tree: WorkspaceTree; onClose: () => void }) {
  const t = useT();
  const { update, move, assign } = useWorkspaceMutations();
  const members = useMembers();
  const me = useSession().data?.user.id;
  const isSuper = tree.mine.level === 'SUPER';
  const rootId = roots(tree).find((w) => w.level === 'SUPER')?.id ?? null;
  const [name, setName] = useState(row.name);
  const [designation, setDesignation] = useState(row.designation);
  const [parentId, setParentId] = useState(row.parentId === rootId ? '' : (row.parentId ?? ''));
  const [person, setPerson] = useState('');
  const inHere = new Set(row.people.map((p) => p.userId));
  const error = update.error ?? move.error ?? assign.error;
  const pending = update.isPending || move.isPending || assign.isPending;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="top-[5%] max-h-[85vh] max-w-lg overflow-y-auto p-6">
        <DialogTitle className="text-lg font-semibold">{t('Edit {name}', { name: row.name })}</DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">{t.maybe(WORKSPACE_LEVEL_LABEL[row.level])}</DialogDescription>
        <form
          className="mt-4 space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              const changes = { ...(name.trim() !== row.name ? { name } : {}), ...(designation.trim() !== row.designation ? { designation } : {}) };
              if (Object.keys(changes).length) await update.mutateAsync({ id: row.id, input: changes });
              const wantedParent = parentId || rootId;
              if (row.level === 'EXECUTIVE' && isSuper && wantedParent !== row.parentId) await move.mutateAsync({ id: row.id, parentId: parentId || null });
              if (person) await assign.mutateAsync({ id: row.id, userId: person });
              onClose();
            } catch {
              // Shown below from the mutation's error.
            }
          }}
        >
          <Field id="we-name" label={t('Workspace name')}>
            <Input id="we-name" required minLength={2} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field id="we-designation" label={t('Designation')}>
            <Input id="we-designation" required minLength={2} maxLength={80} value={designation} onChange={(e) => setDesignation(e.target.value)} />
          </Field>
          {row.level === 'EXECUTIVE' && isSuper && (
            <Field id="we-parent" label={t('Reports to')}>
              <Select id="we-parent" value={parentId} onChange={(e) => setParentId(e.target.value)}>
                <option value="">{t('The Super Workspace directly')}</option>
                {tree.workspaces
                  .filter((w) => w.level === 'MANAGER')
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
              </Select>
            </Field>
          )}
          {row.people.length > 0 && (
            <fieldset className="space-y-2" data-people-details>
              <legend className="inline-flex items-center gap-1 text-sm font-medium">
                {t('Its people')}
                <InfoTip topic="team.position" />
              </legend>
              <p className="text-xs text-muted-foreground">{t('Job title, department and reporting manager decide which Command Center each person gets.')}</p>
              {row.people.map((p) => (
                <MemberPosition key={p.userId} userId={p.userId} />
              ))}
            </fieldset>
          )}
          {isSuper && (row.level === 'MANAGER' || row.people.length === 0) && (
            <Field id="we-person" label={t('Move a member into it')} hint={t('They leave their current workspace.')}>
              <Select id="we-person" value={person} onChange={(e) => setPerson(e.target.value)}>
                <option value="">{t('Nobody')}</option>
                {members.data
                  ?.filter((m) => m.status === 'ACTIVE' && !inHere.has(m.userId) && m.userId !== me)
                  .map((m) => (
                    <option key={m.userId} value={m.userId}>
                      {m.name}
                    </option>
                  ))}
              </Select>
            </Field>
          )}
          <ErrorText error={error} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              {t('Cancel')}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? t('Saving…') : t('Save changes')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}


/** A day in the person's own format (a blacklist's end). */
function fmtDay(iso: string): string {
  return new Intl.DateTimeFormat(fmtLocale(), { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(iso));
}
