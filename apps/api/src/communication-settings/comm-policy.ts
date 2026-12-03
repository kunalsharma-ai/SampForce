import { ForbiddenException } from '@nestjs/common';
import type { EmailAccess, EmailAccount, EmailAllocation, EmailConnection, TenantTx } from '@dealflow/database';
import {
  type EmailDelegationRight,
  EMAIL_DELEGATION_RIGHTS,
  type EmailPermission,
  EMAIL_PERMISSIONS,
  normalisePermissions,
  type WorkspaceLevel,
} from '@dealflow/types';
import type { AuthContext } from '../common/auth-context';
import { branchIds, deactivatedAbove, levelOf } from '../workspaces/access';

/**
 * Who may do what in Communication Settings (ADR 0116). Every rule is checked on the server; the page only hides what
 * the server would refuse anyway.
 *
 *  - Super Workspace (level SUPER with integrations:manage): everything.
 *  - Manager Workspace: what its EmailDelegation grants, limited to accounts its workspace manages (or was allocated)
 *    and to the people of its own branch. Never another manager's accounts.
 *  - Everyone: the accounts they were given, with the permissions on their access row.
 */
export interface Viewer {
  tenantId: string;
  userId: string;
  level: WorkspaceLevel;
  /** The caller's workspace id, or null for the Super Workspace. */
  nodeId: string | null;
  isSuper: boolean;
  rights: Set<EmailDelegationRight>;
  /** The caller's workspace and every workspace below it (Super: every workspace). */
  branch: Set<string>;
  /** Active people of the branch (Super: everyone in the organisation). */
  branchUsers: Set<string>;
  /** Workspace id of every active member, for labels and checks. */
  nodeOf: Map<string, string | null>;
}

export const forbidden = (message: string) => new ForbiddenException({ code: 'FORBIDDEN', message });

export async function viewerOf(tx: TenantTx, auth: AuthContext): Promise<Viewer> {
  const [membership, nodes, members] = await Promise.all([
    tx.membership.findFirst({ where: { tenantId: auth.tenantId, userId: auth.userId }, select: { workspaceNodeId: true } }),
    tx.workspaceNode.findMany({ where: { tenantId: auth.tenantId, archivedAt: null }, select: { id: true, parentId: true, level: true } }),
    tx.membership.findMany({ where: { tenantId: auth.tenantId, status: 'ACTIVE' }, select: { userId: true, workspaceNodeId: true } }),
  ]);
  const own = membership?.workspaceNodeId ? nodes.find((n) => n.id === membership.workspaceNodeId) : null;
  const nodeId = own && !(own.level === 'SUPER' && !own.parentId) ? own.id : null;
  const level: WorkspaceLevel = nodeId ? levelOf(own!.level) : 'SUPER';
  if (await deactivatedAbove(tx, auth.tenantId, nodeId)) throw forbidden('Your workspace is switched off.');
  const isSuper = level === 'SUPER' && auth.permissions.includes('integrations:manage');
  const nodeOf = new Map(members.map((m) => [m.userId, m.workspaceNodeId && nodes.some((n) => n.id === m.workspaceNodeId && !(n.level === 'SUPER' && !n.parentId)) ? m.workspaceNodeId : null]));
  let branch: Set<string>;
  if (isSuper) branch = new Set(nodes.map((n) => n.id));
  else if (nodeId) branch = branchIds(nodes, nodeId);
  else branch = new Set();
  const branchUsers = new Set(
    isSuper ? members.map((m) => m.userId) : nodeId ? [...nodeOf.entries()].filter(([, n]) => n && branch.has(n)).map(([u]) => u) : [auth.userId],
  );
  let rights = new Set<EmailDelegationRight>();
  if (isSuper) rights = new Set(EMAIL_DELEGATION_RIGHTS);
  else if (level === 'MANAGER' && nodeId) {
    const d = await tx.emailDelegation.findFirst({ where: { tenantId: auth.tenantId, workspaceNodeId: nodeId } });
    rights = new Set((d?.rights ?? []).filter((r): r is EmailDelegationRight => (EMAIL_DELEGATION_RIGHTS as readonly string[]).includes(r)));
  }
  return { tenantId: auth.tenantId, userId: auth.userId, level, nodeId, isSuper, rights, branch, branchUsers, nodeOf };
}

export type AccountWith = EmailAccount & { allocations: EmailAllocation[]; access: EmailAccess[] };

/** The account is managed by the caller's own branch (a manager's workspace or one below it). */
const managedHere = (v: Viewer, a: EmailAccount) => !!a.workspaceNodeId && v.branch.has(a.workspaceNodeId);
const allocatedHere = (v: Viewer, a: AccountWith) => !!v.nodeId && a.allocations.some((x) => x.workspaceNodeId === v.nodeId);

export function myAccess(v: Viewer, a: AccountWith): EmailAccess | null {
  return a.access.find((x) => x.userId === v.userId && x.status === 'ACTIVE') ?? null;
}

/** May the caller see the account in Communication Settings at all. */
export function canSee(v: Viewer, a: AccountWith): boolean {
  if (v.isSuper) return true;
  if (myAccess(v, a)) return true;
  if (v.level === 'MANAGER' && v.rights.size && (managedHere(v, a) || allocatedHere(v, a))) return true;
  return false;
}

/** Permissions the caller holds on the account for using it (Mail). Super holds everything on shared accounts. */
export function usePermissions(v: Viewer, a: AccountWith): EmailPermission[] {
  if (a.status !== 'ACTIVE') return [];
  const mine = myAccess(v, a);
  if (mine) return normalisePermissions(mine.permissions);
  return [];
}

/** May the caller change this account (name, connections, status) and its SMTP or IMAP settings. */
export function canManage(v: Viewer, a: AccountWith, what: 'account' | 'SMTP' | 'IMAP' = 'account'): boolean {
  if (v.isSuper) return true;
  if (v.level === 'MANAGER' && managedHere(v, a) && !a.personalUserId) {
    if (what === 'SMTP') return v.rights.has('manage_smtp');
    if (what === 'IMAP') return v.rights.has('manage_imap');
    return v.rights.has('connect_own') || v.rights.has('manage_smtp') || v.rights.has('manage_imap');
  }
  // An account's own owner may change their personal mailbox; anyone given manage_smtp / manage_imap on it may
  // change that part.
  const mine = myAccess(v, a);
  if (what === 'SMTP' && mine?.permissions.includes('manage_smtp')) return true;
  if (what === 'IMAP' && mine?.permissions.includes('manage_imap')) return true;
  if (a.personalUserId === v.userId) return true;
  return false;
}

/** May the caller give people access to the account or allocate it to workspaces. */
export function canAssign(v: Viewer, a: AccountWith): boolean {
  if (a.personalUserId) return false; // a person's own mailbox stays theirs (ADR 0111)
  if (v.isSuper) return true;
  return v.level === 'MANAGER' && v.rights.has('assign_executives') && (managedHere(v, a) || allocatedHere(v, a));
}

/**
 * Checks one access change: the person must be in the caller's branch, a manager can only give what it may give
 * (its own permissions on an account it was allocated; settings rights only if it holds them), and a private
 * account has one person.
 */
export function assertAccessChange(v: Viewer, a: AccountWith, target: { userId: string; permissions: EmailPermission[] }, existing: EmailAccess | null): void {
  if (!canAssign(v, a)) throw forbidden('You cannot give people access to this email account.');
  if (!v.branchUsers.has(target.userId)) throw forbidden('That person is not in your workspaces.');
  if (!v.isSuper) {
    if (existing && existing.status === 'ACTIVE' && !v.rights.has('change_permissions')) throw forbidden('Changing permissions was not delegated to your workspace.');
    if (target.userId !== v.userId && v.nodeOf.get(target.userId) === v.nodeId && v.level === 'MANAGER') {
      // Managers give access to their executives; other people of their own workspace are the Super Workspace's call.
      throw forbidden('Managers give access to their own executives. Ask the Super Workspace to change people of your workspace.');
    }
    const ceiling = new Set<EmailPermission>(managedHere(v, a) ? EMAIL_PERMISSIONS : normalisePermissions(myAccess(v, a)?.permissions ?? []));
    if (!v.rights.has('manage_smtp')) ceiling.delete('manage_smtp');
    if (!v.rights.has('manage_imap')) ceiling.delete('manage_imap');
    const over = target.permissions.filter((p) => !ceiling.has(p));
    if (over.length) throw forbidden(`You cannot give permissions you do not hold: ${over.join(', ')}.`);
  }
  if (a.sharing === 'PRIVATE' && target.permissions.length) {
    const others = a.access.filter((x) => x.status === 'ACTIVE' && x.userId !== target.userId);
    if (others.length) throw new ForbiddenException({ code: 'ACCOUNT_PRIVATE', message: 'This account is private to one person. Make it shared first.' });
  }
}

/** May the caller see a connection (an SMTP or IMAP record) and may they change it. */
export function connectionRights(v: Viewer, c: EmailConnection, accounts: AccountWith[]): { see: boolean; manage: boolean } {
  const using = accounts.filter((a) => a.smtpId === c.id || a.imapId === c.id);
  if (v.isSuper) return { see: true, manage: true };
  const kind = c.kind as 'SMTP' | 'IMAP';
  const manage = using.some((a) => canManage(v, a, kind)) || (v.level === 'MANAGER' && !!c.workspaceNodeId && v.branch.has(c.workspaceNodeId) && v.rights.has(kind === 'SMTP' ? 'manage_smtp' : 'manage_imap'));
  const see = manage || using.some((a) => canSee(v, a)) || (v.level === 'MANAGER' && !!c.workspaceNodeId && v.branch.has(c.workspaceNodeId) && v.rights.size > 0);
  return { see, manage };
}
