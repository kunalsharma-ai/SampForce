import { BadRequestException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { EmailAccess, EmailConnection, TenantTx } from '@dealflow/database';
import {
  type CommCapabilities,
  type CommConnectionStatus,
  type CommEventRow,
  type CommHealth,
  type CommOverview,
  type CommProvider,
  type CommTestResult,
  type CommWorkspaceOption,
  type CommWorkspaceRef,
  type EmailAccessInput,
  type EmailAccessRow,
  type EmailAccountInput,
  type EmailAccountPatch,
  type EmailAccountRow,
  type EmailConnectionRow,
  type EmailDelegationRight,
  EMAIL_DELEGATION_RIGHTS,
  type EmailPermission,
  EMAIL_SEND_PERMISSIONS,
  type EmailTestInput,
  type MailSecurity,
  type MailServer,
  type MyEmailAccount,
  normalisePermissions,
  presetOf,
  type SmtpConnectionInput,
  emailWizardSchema,
  type z,
} from '@dealflow/types';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../common/auth-context';
import { API_ENV, type ApiEnv } from '../common/env';
import { PrismaService } from '../common/prisma.service';
import { OwnServersStore } from '../own-servers/own-servers.store';
import { errorKindOf, fixFor } from './comm-errors';
import { type AccountWith, assertAccessChange, canAssign, canManage, canSee, connectionRights, forbidden, myAccess, type Viewer, viewerOf } from './comm-policy';
import { CommStore } from './comm-store';
import { explainSendError, type SmtpLogin, smtpTransport } from './smtp-connection';

const bad = (message: string, code = 'VALIDATION_FAILED') => new BadRequestException({ code, message });
const notFound = (what: string) => new NotFoundException({ code: 'NOT_FOUND', message: `${what} not found.` });
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

interface Loaded {
  viewer: Viewer;
  connections: EmailConnection[];
  accounts: AccountWith[];
  nodes: Map<string, CommWorkspaceRef & { parentId: string | null }>;
  people: Map<string, { name: string; email: string }>;
}

type Wizard = z.output<typeof emailWizardSchema>;

/**
 * Communication Settings (ADR 0116): the registry of SMTP connections, the email accounts built from them, workspace
 * allocation, per-person permissions, manager delegation, health and the activity log. Credentials are written here
 * and never read back to the browser. IMAP connections were removed (ADR 0124).
 */
@Injectable()
export class CommSettingsService {
  private readonly log = new Logger(CommSettingsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly store: CommStore,
    private readonly audit: AuditService,
    private readonly own: OwnServersStore,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  // ───────────── Loading ─────────────

  private async load(auth: AuthContext): Promise<Loaded> {
    await this.store.reconcile(auth.tenantId);
    return this.prisma.run(auth, async (tx) => {
      const viewer = await viewerOf(tx, auth);
      const [connections, accounts, allocations, access, nodes, members] = await Promise.all([
        // Only SMTP: IMAP rows left from before ADR 0124 are deleted on start and never shown.
        tx.emailConnection.findMany({ where: { tenantId: auth.tenantId, kind: 'SMTP' }, orderBy: { createdAt: 'asc' } }),
        tx.emailAccount.findMany({ where: { tenantId: auth.tenantId }, orderBy: { createdAt: 'asc' } }),
        tx.emailAllocation.findMany({ where: { tenantId: auth.tenantId } }),
        tx.emailAccess.findMany({ where: { tenantId: auth.tenantId } }),
        tx.workspaceNode.findMany({ where: { tenantId: auth.tenantId, archivedAt: null }, select: { id: true, name: true, level: true, parentId: true } }),
        tx.membership.findMany({ where: { tenantId: auth.tenantId, status: 'ACTIVE' }, select: { userId: true } }),
      ]);
      const userIds = new Set([...members.map((m) => m.userId), ...access.map((a) => a.userId)]);
      const users = await tx.user.findMany({ where: { id: { in: [...userIds] } }, select: { id: true, name: true, email: true } });
      const nodeMap = new Map<string, CommWorkspaceRef & { parentId: string | null }>();
      for (const n of nodes) {
        if (n.level === 'SUPER' && !n.parentId) continue;
        nodeMap.set(n.id, { id: n.id, name: n.name, level: n.level as CommWorkspaceRef['level'], parentId: n.parentId });
      }
      return {
        viewer,
        connections,
        accounts: accounts.map((a) => ({ ...a, allocations: allocations.filter((x) => x.accountId === a.id), access: access.filter((x) => x.accountId === a.id) })),
        nodes: nodeMap,
        people: new Map(users.map((u) => [u.id, { name: u.name, email: u.email }])),
      };
    });
  }

  private ws(l: Loaded, id: string | null | undefined): CommWorkspaceRef {
    const n = id ? l.nodes.get(id) : null;
    return n ? { id: n.id, name: n.name, level: n.level } : { id: 'super', name: 'Super Workspace', level: 'SUPER' };
  }

  private health(c: EmailConnection): CommHealth {
    const base = { lastTestAt: iso(c.lastTestAt), lastOkAt: iso(c.lastOkAt) };
    if (c.status === 'INACTIVE' || c.status === 'SUSPENDED') {
      return { state: 'off', ...base, lastError: null, errorKind: null, fix: c.status === 'SUSPENDED' ? 'Suspended by the Super Workspace. Activate it to use it again.' : 'Switched off. Activate it to use it again.' };
    }
    const error = c.lastError && (!c.lastOkAt || !c.lastErrorAt || c.lastErrorAt >= c.lastOkAt) ? c.lastError : null;
    if (error || c.status === 'ERROR') {
      const errorKind = (c.errorKind as CommHealth['errorKind']) ?? errorKindOf(null, error ?? '');
      return { state: 'error', ...base, lastError: error ?? 'The last attempt failed.', errorKind, fix: fixFor(errorKind, { provider: c.provider }) };
    }
    if (!c.lastOkAt) return { state: 'warning', ...base, lastError: null, errorKind: null, fix: 'Not tested yet. Press Test connection.' };
    return { state: 'ok', ...base, lastError: null, errorKind: null, fix: null };
  }

  private connectionRow(l: Loaded, c: EmailConnection): EmailConnectionRow {
    const using = l.accounts.filter((a) => a.smtpId === c.id);
    const people = new Map<string, EmailConnectionRow['people'][number]>();
    for (const a of using) {
      for (const x of a.access) {
        if (x.status !== 'ACTIVE') continue;
        const p = l.people.get(x.userId);
        people.set(x.userId, { userId: x.userId, name: p?.name ?? 'Former member', level: this.ws(l, l.viewer.nodeOf.get(x.userId)).level });
      }
    }
    return {
      id: c.id,
      kind: 'SMTP',
      name: c.name,
      address: c.address,
      displayName: c.displayName,
      provider: c.provider as CommProvider,
      host: c.host,
      port: c.port,
      security: (c.security as MailSecurity) ?? null,
      authMethod: c.authMethod as EmailConnectionRow['authMethod'],
      username: c.username,
      hasSecret: c.authMethod !== 'none' && !!c.credentialsEncrypted,
      status: c.status as CommConnectionStatus,
      isDefault: c.isDefault,
      systemSender: c.systemSender,
      workspace: this.ws(l, c.workspaceNodeId),
      accounts: using.map((a) => ({ id: a.id, name: a.name })),
      people: [...people.values()],
      health: this.health(c),
      lastSentAt: iso(c.lastSentAt),
      canManage: connectionRights(l.viewer, c, l.accounts).manage,
      createdAt: c.createdAt.toISOString(),
      updatedAt: c.updatedAt.toISOString(),
    };
  }

  private accessRow(l: Loaded, a: AccountWith, x: EmailAccess): EmailAccessRow {
    const p = l.people.get(x.userId);
    const perms = normalisePermissions(x.permissions);
    const v = l.viewer;
    const canChange =
      v.isSuper ||
      (canAssign(v, a) && v.branchUsers.has(x.userId) && v.rights.has('change_permissions') && (x.userId === v.userId || v.nodeOf.get(x.userId) !== v.nodeId));
    return {
      id: x.id,
      userId: x.userId,
      name: p?.name ?? 'Former member',
      email: p?.email ?? '',
      workspace: this.ws(l, v.nodeOf.get(x.userId)),
      permissions: perms,
      preset: presetOf(perms),
      status: x.status as EmailAccessRow['status'],
      isDefault: x.isDefault,
      grantedBy: x.grantedById ? (l.people.get(x.grantedById)?.name ?? null) : null,
      updatedAt: x.updatedAt.toISOString(),
      canChange,
    };
  }

  private accountRow(l: Loaded, a: AccountWith): EmailAccountRow {
    const conn = (id: string | null) => {
      const c = id ? l.connections.find((x) => x.id === id) : null;
      if (!c) return null;
      return { id: c.id, name: c.name, status: c.status as CommConnectionStatus, health: this.health(c).state };
    };
    const v = l.viewer;
    // Managers see access rows of their own branch only; everyone else sees only their own row.
    const visible = a.access.filter((x) => v.isSuper || v.branchUsers.has(x.userId) || x.userId === v.userId);
    const shownAccess = v.isSuper || (v.level === 'MANAGER' && v.rights.size) ? visible : visible.filter((x) => x.userId === v.userId);
    return {
      id: a.id,
      name: a.name,
      address: a.address,
      displayName: a.displayName,
      provider: a.provider as CommProvider,
      status: a.status as EmailAccountRow['status'],
      sharing: a.sharing as EmailAccountRow['sharing'],
      isDefault: !!a.smtpId && !!l.connections.find((c) => c.id === a.smtpId)?.isDefault,
      smtp: conn(a.smtpId),
      workspace: this.ws(l, a.workspaceNodeId),
      allocations: a.allocations.map((x) => this.ws(l, x.workspaceNodeId)).filter((w) => w.id !== 'super' || v.isSuper),
      access: shownAccess.map((x) => this.accessRow(l, a, x)),
      canManage: canManage(v, a),
      canAssign: canAssign(v, a),
      createdAt: a.createdAt.toISOString(),
      updatedAt: a.updatedAt.toISOString(),
    };
  }

  capabilities(v: Viewer): CommCapabilities {
    const manager = v.level === 'MANAGER';
    return {
      level: v.level,
      isSuper: v.isSuper,
      rights: [...v.rights],
      canAddAccounts: v.isSuper || (manager && v.rights.has('connect_own')),
      canSeeHealth: v.isSuper || (manager && v.rights.size > 0),
      canSeeActivity: v.isSuper || (manager && v.rights.has('view_activity')),
      canAssign: v.isSuper || (manager && v.rights.has('assign_executives')),
    };
  }

  // ───────────── Reading ─────────────

  async connections(auth: AuthContext): Promise<EmailConnectionRow[]> {
    const l = await this.load(auth);
    return l.connections.filter((c) => connectionRights(l.viewer, c, l.accounts).see).map((c) => this.connectionRow(l, c));
  }

  async accounts(auth: AuthContext): Promise<EmailAccountRow[]> {
    const l = await this.load(auth);
    return l.accounts.filter((a) => canSee(l.viewer, a)).map((a) => this.accountRow(l, a));
  }

  async account(auth: AuthContext, id: string): Promise<EmailAccountRow> {
    const l = await this.load(auth);
    const a = l.accounts.find((x) => x.id === id);
    if (!a || !canSee(l.viewer, a)) throw notFound('Email account');
    return this.accountRow(l, a);
  }

  async overview(auth: AuthContext): Promise<CommOverview> {
    const l = await this.load(auth);
    const v = l.viewer;
    const accounts = l.accounts.filter((a) => canSee(v, a));
    const conns = l.connections.filter((c) => connectionRights(v, c, l.accounts).see);
    const health = new Map(conns.map((c) => [c.id, this.health(c)]));
    const failedConn = conns.filter((c) => health.get(c.id)?.state === 'error');
    const people = new Set(accounts.flatMap((a) => a.access.filter((x) => x.status === 'ACTIVE' && (v.isSuper || v.branchUsers.has(x.userId))).map((x) => x.userId)));
    const levelOfUser = (u: string) => this.ws(l, v.nodeOf.get(u)).level;
    const has = (a: AccountWith, level: 'MANAGER' | 'EXECUTIVE') =>
      a.access.some((x) => x.status === 'ACTIVE' && levelOfUser(x.userId) === level) || a.allocations.some((x) => l.nodes.get(x.workspaceNodeId)?.level === level);
    const byWs = new Map<string, CommOverview['byWorkspace'][number]>();
    for (const a of accounts) {
      const refs = new Map<string, CommWorkspaceRef>();
      refs.set(this.ws(l, a.workspaceNodeId).id, this.ws(l, a.workspaceNodeId));
      for (const x of a.allocations) refs.set(x.workspaceNodeId, this.ws(l, x.workspaceNodeId));
      for (const x of a.access) if (x.status === 'ACTIVE') refs.set(this.ws(l, v.nodeOf.get(x.userId)).id, this.ws(l, v.nodeOf.get(x.userId)));
      const failed = !!a.smtpId && health.get(a.smtpId)?.state === 'error';
      for (const w of refs.values()) {
        if (!v.isSuper && w.id !== 'super' && !v.branch.has(w.id)) continue;
        const row = byWs.get(w.id) ?? { workspace: w, accounts: 0, people: 0, failed: 0 };
        row.accounts += 1;
        if (failed) row.failed += 1;
        byWs.set(w.id, row);
      }
    }
    for (const u of people) {
      const w = this.ws(l, v.nodeOf.get(u));
      const row = byWs.get(w.id);
      if (row) row.people += 1;
    }
    const since = new Date(Date.now() - 13 * 86_400_000);
    since.setUTCHours(0, 0, 0, 0);
    const connIds = conns.map((c) => c.id);
    const events = connIds.length
      ? await this.prisma.run(auth, (tx) => tx.emailCommEvent.findMany({ where: { tenantId: auth.tenantId, connectionId: { in: connIds }, at: { gte: since } }, select: { kind: true, at: true }, take: 20_000 }))
      : [];
    const days: CommOverview['daily'] = [];
    for (let i = 0; i < 14; i++) {
      const d = new Date(since.getTime() + i * 86_400_000).toISOString().slice(0, 10);
      days.push({ day: d, sent: 0, failed: 0 });
    }
    const dayOf = (d: Date) => days.find((x) => x.day === d.toISOString().slice(0, 10));
    for (const e of events) {
      const d = dayOf(e.at);
      if (!d) continue;
      if (e.kind === 'send_failed') d.failed += 1;
      else if (e.kind === 'send') d.sent += 1;
    }
    const attention: CommOverview['attention'] = [];
    for (const c of failedConn) {
      const h = health.get(c.id)!;
      attention.push({ kind: 'SMTP', id: c.id, name: c.name, address: c.address, problem: h.lastError ?? 'Failed', fix: h.fix });
    }
    for (const a of accounts) {
      if (a.status === 'ACTIVE' && !a.smtpId) attention.push({ kind: 'ACCOUNT', id: a.id, name: a.name, address: a.address, problem: 'No SMTP connection is linked.', fix: 'Edit the account and choose its SMTP connection.' });
      if (a.status === 'ACTIVE' && !a.access.some((x) => x.status === 'ACTIVE')) {
        attention.push({ kind: 'ACCOUNT', id: a.id, name: a.name, address: a.address, problem: 'Nobody has access yet.', fix: 'Open Permissions and give people access.' });
      }
    }
    return {
      capabilities: this.capabilities(v),
      totals: {
        accounts: accounts.length,
        smtp: conns.length,
        active: accounts.filter((a) => a.status === 'ACTIVE').length,
        inactive: conns.filter((c) => c.status === 'INACTIVE' || c.status === 'SUSPENDED').length,
        failed: failedConn.length,
        managerAccounts: accounts.filter((a) => has(a, 'MANAGER')).length,
        executiveAccounts: accounts.filter((a) => has(a, 'EXECUTIVE')).length,
        allocations: accounts.reduce((n, a) => n + a.allocations.length, 0),
        attention: attention.length,
        people: people.size,
      },
      byWorkspace: [...byWs.values()].sort((a, b) => (a.workspace.level === 'SUPER' ? -1 : b.workspace.level === 'SUPER' ? 1 : a.workspace.name.localeCompare(b.workspace.name))),
      daily: days,
      attention: attention.slice(0, 50),
    };
  }

  /** Workspaces and people the caller may allocate to and give access to, with each manager's delegated rights. */
  async workspaces(auth: AuthContext): Promise<CommWorkspaceOption[]> {
    const l = await this.load(auth);
    const v = l.viewer;
    const delegations = await this.prisma.run(auth, (tx) => tx.emailDelegation.findMany({ where: { tenantId: auth.tenantId } }));
    const memberships = await this.prisma.run(auth, (tx) => tx.membership.findMany({ where: { tenantId: auth.tenantId, status: 'ACTIVE' }, select: { userId: true } }));
    const peopleOf = (nodeId: string | null) =>
      memberships
        .map((m) => m.userId)
        .filter((u) => (v.nodeOf.get(u) ?? null) === nodeId && v.branchUsers.has(u))
        .map((u) => ({ userId: u, name: l.people.get(u)?.name ?? '', email: l.people.get(u)?.email ?? '' }))
        .sort((a, b) => a.name.localeCompare(b.name));
    const out: CommWorkspaceOption[] = [];
    if (v.isSuper) out.push({ id: 'super', name: 'Super Workspace', level: 'SUPER', parentId: null, people: peopleOf(null), rights: null });
    for (const n of l.nodes.values()) {
      if (!v.isSuper && !v.branch.has(n.id)) continue;
      const rights = n.level === 'MANAGER' ? ((delegations.find((d) => d.workspaceNodeId === n.id)?.rights ?? []) as EmailDelegationRight[]) : null;
      out.push({ id: n.id, name: n.name, level: n.level, parentId: n.parentId && l.nodes.has(n.parentId) ? n.parentId : null, people: peopleOf(n.id), rights: v.isSuper || n.id === v.nodeId ? rights : null });
    }
    return out;
  }

  async events(auth: AuthContext, q: { accountId?: string; connectionId?: string; failed?: boolean; limit: number; before?: string }): Promise<{ items: CommEventRow[]; nextBefore: string | null }> {
    const l = await this.load(auth);
    const v = l.viewer;
    if (!v.isSuper && !(v.level === 'MANAGER' && v.rights.has('view_activity'))) {
      // Others see the activity of accounts they hold.
      if (!l.accounts.some((a) => myAccess(v, a))) throw forbidden('Viewing email activity was not given to your workspace.');
    }
    const accounts = l.accounts.filter((a) => (v.isSuper ? true : v.level === 'MANAGER' && v.rights.has('view_activity') ? canSee(v, a) : !!myAccess(v, a)));
    const accountIds = new Set(accounts.map((a) => a.id));
    const connIds = new Set(accounts.map((a) => a.smtpId).filter((x): x is string => !!x));
    if (v.isSuper) for (const c of l.connections) connIds.add(c.id);
    if (q.accountId && !accountIds.has(q.accountId)) throw notFound('Email account');
    if (q.connectionId && !connIds.has(q.connectionId)) throw notFound('Connection');
    const before = q.before ? new Date(q.before) : null;
    const rows = await this.prisma.run(auth, (tx) =>
      tx.emailCommEvent.findMany({
        where: {
          tenantId: auth.tenantId,
          ...(q.accountId ? { accountId: q.accountId } : {}),
          ...(q.connectionId ? { connectionId: q.connectionId } : {}),
          ...(!v.isSuper && !q.accountId && !q.connectionId ? { OR: [{ accountId: { in: [...accountIds] } }, { connectionId: { in: [...connIds] } }] } : {}),
          ...(q.failed ? { ok: false } : {}),
          ...(before && !Number.isNaN(before.getTime()) ? { at: { lt: before } } : {}),
        },
        orderBy: { at: 'desc' },
        take: q.limit + 1,
      }),
    );
    const page = rows.slice(0, q.limit);
    const conn = new Map(l.connections.map((c) => [c.id, c]));
    const acct = new Map(l.accounts.map((a) => [a.id, a]));
    return {
      items: page.map((e) => {
        const a = e.accountId ? acct.get(e.accountId) : null;
        const c = e.connectionId ? conn.get(e.connectionId) : null;
        return {
          id: e.id,
          at: e.at.toISOString(),
          kind: e.kind,
          ok: e.ok,
          summary: e.summary,
          account: a ? { id: a.id, name: a.name, address: a.address } : null,
          connection: c ? { id: c.id, kind: 'SMTP' as const, name: c.name } : null,
          actor: e.actorUserId ? (l.people.get(e.actorUserId)?.name ?? null) : null,
        };
      }),
      nextBefore: rows.length > q.limit ? page.at(-1)!.at.toISOString() : null,
    };
  }

  /** Accounts the caller may use, with what they may do (ADR 0116). */
  async mine(auth: AuthContext): Promise<MyEmailAccount[]> {
    const l = await this.load(auth);
    return myAccounts(l.viewer, l.accounts, l.connections, (c) => this.health(c).state);
  }

  // ───────────── Testing ─────────────

  private login(user: string, password: string | null | undefined): SmtpLogin {
    return { user, pass: password ?? '' };
  }

  async testSmtp(server: MailServer, login: SmtpLogin | null, provider: string): Promise<CommTestResult> {
    let transport: { verify(): Promise<unknown>; close(): void } | null = null;
    try {
      // No sign-in: a relay on a private network (the own-server transport sends without AUTH).
      transport = login
        ? await smtpTransport(this.env, server, login)
        : (await this.own.transportFor({ ...server, username: null, fromAddress: 'test@example.com', fromName: null }, null)).transport;
      await transport.verify();
      return { ok: true, message: `${server.host} accepted ${login ? 'the sign-in' : 'the connection'} for sending.`, errorKind: null, fix: null };
    } catch (err) {
      const message = explainSendError(err, server, provider as CommProvider);
      const errorKind = errorKindOf(err, message);
      return { ok: false, message, errorKind, fix: fixFor(errorKind, { provider }) };
    } finally {
      transport?.close();
    }
  }

  /** Wizard step 4: tests settings before anything is saved. */
  async testUnsaved(auth: AuthContext, input: EmailTestInput): Promise<CommTestResult> {
    const v = await this.prisma.run(auth, (tx) => viewerOf(tx, auth));
    let password = input.password ?? null;
    if (input.connectionId && !password) {
      const l = await this.load(auth);
      const c = l.connections.find((x) => x.id === input.connectionId);
      if (!c || !connectionRights(l.viewer, c, l.accounts).manage) throw notFound('Connection');
      password = this.savedPassword(c);
    } else if (!v.isSuper && !(v.level === 'MANAGER' && v.rights.size) && !(await this.anyManageRight(auth, v))) {
      throw forbidden('You cannot add or change email connections.');
    }
    const server: MailServer = { host: input.host.replace(/^\[|\]$/g, ''), port: input.port, security: input.security };
    const user = input.username || input.address;
    return this.testSmtp(server, password || input.username ? this.login(user, password) : null, input.provider);
  }

  private async anyManageRight(auth: AuthContext, v: Viewer): Promise<boolean> {
    const rows = await this.prisma.run(auth, (tx) => tx.emailAccess.findMany({ where: { tenantId: auth.tenantId, userId: v.userId, status: 'ACTIVE' }, select: { permissions: true } }));
    return rows.some((r) => r.permissions.includes('manage_smtp'));
  }

  private savedPassword(c: EmailConnection): string | null {
    return this.store.open<{ password?: string | null }>(c.credentialsEncrypted)?.password ?? null;
  }

  /** Tests a saved connection and records the result. */
  async test(auth: AuthContext, id: string): Promise<CommTestResult> {
    const l = await this.load(auth);
    const c = l.connections.find((x) => x.id === id);
    if (!c || !connectionRights(l.viewer, c, l.accounts).manage) throw notFound('Connection');
    const result = await this.runTest(c);
    await this.store.record(auth.tenantId, c.id, { ok: result.ok, message: result.message, what: 'test', actorUserId: auth.userId, summary: result.ok ? `SMTP test passed: ${result.message}` : undefined });
    return result;
  }

  private async runTest(c: EmailConnection): Promise<CommTestResult> {
    const server: MailServer = { host: c.host ?? '', port: c.port ?? 0, security: (c.security as MailSecurity) ?? 'tls' };
    if (c.authMethod === 'password' && !c.credentialsEncrypted) {
      return { ok: false, message: 'No password is saved for this connection.', errorKind: 'auth', fix: 'Edit the connection and enter the SMTP password (or app password).' };
    }
    return this.testSmtp(server, c.authMethod === 'none' ? null : this.login(c.username || c.address, this.savedPassword(c)), c.provider);
  }

  // ───────────── Creating and changing connections ─────────────

  private assertCanCreate(v: Viewer, workspaceNodeId: string | null | undefined): string | null {
    if (v.isSuper) {
      if (workspaceNodeId && workspaceNodeId !== 'super' && !v.branch.has(workspaceNodeId)) throw bad('Choose a workspace of your organisation.');
      return workspaceNodeId && workspaceNodeId !== 'super' ? workspaceNodeId : null;
    }
    if (v.level === 'MANAGER' && v.rights.has('connect_own') && v.rights.has('manage_smtp')) {
      if (workspaceNodeId && workspaceNodeId !== 'super' && !v.branch.has(workspaceNodeId)) throw forbidden('You can only add connections for your own workspace.');
      return v.nodeId;
    }
    throw forbidden('Adding SMTP connections was not given to your workspace.');
  }

  async createSmtp(auth: AuthContext, input: SmtpConnectionInput, meta: RequestMeta): Promise<EmailConnectionRow> {
    const v = await this.prisma.run(auth, (tx) => viewerOf(tx, auth));
    const nodeId = this.assertCanCreate(v, input.workspaceNodeId);
    const server: MailServer = { host: input.host.replace(/^\[|\]$/g, ''), port: input.port, security: input.security };
    const user = input.username || input.address;
    if (input.authMethod === 'password' && !input.password) throw bad('Enter the password (or app password) for sending.');
    const result = await this.testSmtp(server, input.authMethod === 'none' ? null : this.login(user, input.password), input.provider);
    if (!result.ok) throw new BadRequestException({ code: 'COMM_TEST_FAILED', message: result.message, details: [{ path: 'smtp', message: result.fix ?? '' }] });
    const id = await this.prisma.run(auth, async (tx) => {
      const hasDefault = !!(await tx.emailConnection.findFirst({ where: { tenantId: auth.tenantId, kind: 'SMTP', isDefault: true }, select: { id: true } }));
      const row = await tx.emailConnection.create({
        data: {
          tenantId: auth.tenantId, kind: 'SMTP', name: input.name, address: input.address, displayName: input.displayName || null, provider: input.provider,
          host: server.host, port: server.port, security: server.security, authMethod: input.authMethod, username: input.authMethod === 'none' ? null : user,
          credentialsEncrypted: input.authMethod === 'none' ? '' : this.store.seal({ password: input.password }), status: 'ACTIVE', isDefault: !hasDefault && v.isSuper,
          workspaceNodeId: nodeId, lastTestAt: new Date(), lastOkAt: new Date(), createdById: auth.userId, updatedById: auth.userId,
        },
      });
      await this.logChange(tx, auth, meta, { connectionId: row.id, kind: 'created', summary: `Added SMTP connection ${row.name} (${row.address}, ${server.host}:${server.port})`, action: 'comm.smtp_created' });
      return row.id;
    });
    return this.connectionById(auth, id);
  }

  private async connectionById(auth: AuthContext, id: string): Promise<EmailConnectionRow> {
    const rows = await this.connections(auth);
    const row = rows.find((r) => r.id === id);
    if (!row) throw notFound('Connection');
    return row;
  }

  async updateConnection(auth: AuthContext, id: string, input: Partial<SmtpConnectionInput>, meta: RequestMeta): Promise<EmailConnectionRow> {
    const l = await this.load(auth);
    const c = l.connections.find((x) => x.id === id);
    if (!c || !connectionRights(l.viewer, c, l.accounts).see) throw notFound('Connection');
    if (!connectionRights(l.viewer, c, l.accounts).manage) throw forbidden('You cannot change this SMTP connection.');
    const v = l.viewer;
    if (input.workspaceNodeId !== undefined && !v.isSuper) throw forbidden('Only the Super Workspace moves connections between workspaces.');
    const server: MailServer = { host: (input.host ?? c.host ?? '').replace(/^\[|\]$/g, ''), port: input.port ?? c.port ?? 0, security: (input.security ?? c.security ?? 'tls') as MailSecurity };
    const authMethod = input.authMethod ?? (c.authMethod === 'none' ? 'none' : 'password');
    const serverChanged =
      server.host !== c.host || server.port !== c.port || server.security !== c.security || authMethod !== c.authMethod || (input.username !== undefined && input.username !== c.username) || !!input.password;
    if (serverChanged) {
      const user = input.username || c.username || c.address;
      const password = input.password ?? this.savedPassword(c);
      if (authMethod === 'password' && !password) throw bad('Enter the password (or app password) for sending.');
      const result = await this.testSmtp(server, authMethod === 'none' ? null : this.login(user, password), input.provider ?? c.provider);
      if (!result.ok) throw new BadRequestException({ code: 'COMM_TEST_FAILED', message: result.message, details: [{ path: 'smtp', message: result.fix ?? '' }] });
    }
    await this.prisma.run(auth, async (tx) => {
      await tx.emailConnection.update({
        where: { id: c.id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.address !== undefined ? { address: input.address } : {}),
          ...(input.displayName !== undefined ? { displayName: input.displayName || null } : {}),
          ...(input.provider !== undefined ? { provider: input.provider } : {}),
          ...(input.workspaceNodeId !== undefined ? { workspaceNodeId: input.workspaceNodeId && input.workspaceNodeId !== 'super' ? input.workspaceNodeId : null } : {}),
          ...(serverChanged
            ? {
                host: server.host, port: server.port, security: server.security, authMethod, ...(input.username !== undefined ? { username: input.username || c.address } : {}),
                lastTestAt: new Date(), lastOkAt: new Date(), lastError: null, errorKind: null, ...(c.status === 'ERROR' ? { status: 'ACTIVE' } : {}),
                ...(authMethod === 'none' ? { credentialsEncrypted: '', username: null } : input.password ? { credentialsEncrypted: this.store.seal({ password: input.password }) } : {}),
              }
            : {}),
          updatedById: auth.userId,
        },
      });
      const what = [input.name !== undefined && 'name', serverChanged && 'server and sign-in', input.workspaceNodeId !== undefined && 'workspace', input.displayName !== undefined && 'display name'].filter(Boolean);
      await this.logChange(tx, auth, meta, { connectionId: c.id, kind: 'config_changed', summary: `Changed SMTP connection ${c.name}: ${what.join(', ') || 'settings'}`, action: 'comm.connection_changed' });
    });
    return this.connectionById(auth, c.id);
  }

  async setConnectionStatus(auth: AuthContext, id: string, status: 'ACTIVE' | 'INACTIVE' | 'SUSPENDED', meta: RequestMeta): Promise<EmailConnectionRow> {
    const l = await this.load(auth);
    const c = l.connections.find((x) => x.id === id);
    if (!c || !connectionRights(l.viewer, c, l.accounts).see) throw notFound('Connection');
    if (!connectionRights(l.viewer, c, l.accounts).manage) throw forbidden('You cannot change this SMTP connection.');
    if (status === 'ACTIVE' && c.authMethod === 'password' && !c.credentialsEncrypted) throw bad('Enter the SMTP password (or app password) first: edit the connection.');
    if (status === 'SUSPENDED' && !l.viewer.isSuper) throw forbidden('Only the Super Workspace suspends connections.');
    if (c.status === 'SUSPENDED' && !l.viewer.isSuper) throw forbidden('The Super Workspace suspended this connection.');
    await this.prisma.run(auth, async (tx) => {
      await tx.emailConnection.update({ where: { id: c.id }, data: { status, updatedById: auth.userId, ...(status === 'ACTIVE' ? { lastError: null, errorKind: null } : {}) } });
      const verb = status === 'ACTIVE' ? 'Activated' : status === 'SUSPENDED' ? 'Suspended' : 'Deactivated';
      await this.logChange(tx, auth, meta, { connectionId: c.id, kind: `status_${status.toLowerCase()}`, summary: `${verb} SMTP connection ${c.name}`, action: 'comm.connection_status' });
    });
    return this.connectionById(auth, c.id);
  }

  async makeDefault(auth: AuthContext, id: string, meta: RequestMeta): Promise<EmailConnectionRow> {
    const l = await this.load(auth);
    if (!l.viewer.isSuper) throw forbidden('Only the Super Workspace sets the organisation’s default sending account.');
    const c = l.connections.find((x) => x.id === id);
    if (!c) throw notFound('SMTP connection');
    if (c.status !== 'ACTIVE') throw bad('Activate the connection before making it the default.');
    await this.prisma.run(auth, async (tx) => {
      await tx.emailConnection.updateMany({ where: { tenantId: auth.tenantId, kind: 'SMTP', isDefault: true }, data: { isDefault: false } });
      await tx.emailConnection.update({ where: { id: c.id }, data: { isDefault: true, updatedById: auth.userId } });
      await this.logChange(tx, auth, meta, { connectionId: c.id, kind: 'default_changed', summary: `${c.name} (${c.address}) is now the default sending account`, action: 'comm.default_changed' });
    });
    return this.connectionById(auth, c.id);
  }

  async deleteConnection(auth: AuthContext, id: string, meta: RequestMeta): Promise<{ ok: true }> {
    const l = await this.load(auth);
    const c = l.connections.find((x) => x.id === id);
    if (!c || !connectionRights(l.viewer, c, l.accounts).see) throw notFound('Connection');
    const v = l.viewer;
    if (!v.isSuper && !(v.level === 'MANAGER' && c.workspaceNodeId && v.branch.has(c.workspaceNodeId) && v.rights.has('manage_smtp'))) {
      throw forbidden('You cannot delete this SMTP connection.');
    }
    const using = l.accounts.filter((a) => a.smtpId === c.id);
    await this.prisma.run(auth, async (tx) => {
      // An account without its SMTP connection cannot send: it is switched off until it gets another one.
      for (const a of using) await tx.emailAccount.update({ where: { id: a.id }, data: { smtpId: null, status: a.status === 'ACTIVE' ? 'INACTIVE' : a.status } });
      await tx.emailConnection.delete({ where: { id: c.id } });
      await this.logChange(tx, auth, meta, { connectionId: null, kind: 'deleted', summary: `Deleted SMTP connection ${c.name} (${c.address})`, action: 'comm.connection_deleted', entityId: c.id });
    });
    return { ok: true };
  }

  // ───────────── Accounts ─────────────

  async createAccount(auth: AuthContext, input: EmailAccountInput, meta: RequestMeta): Promise<EmailAccountRow> {
    const l = await this.load(auth);
    const v = l.viewer;
    if (!v.isSuper && !(v.level === 'MANAGER' && v.rights.has('connect_own'))) throw forbidden('Adding email accounts was not given to your workspace.');
    const nodeId = v.isSuper ? (input.workspaceNodeId && input.workspaceNodeId !== 'super' ? input.workspaceNodeId : null) : v.nodeId;
    if (nodeId && !l.nodes.has(nodeId)) throw bad('Choose a workspace of your organisation.');
    const smtp = input.smtpId ? l.connections.find((x) => x.id === input.smtpId) : null;
    if (!smtp || !connectionRights(v, smtp, l.accounts).manage) throw bad('Choose one of your SMTP connections.');
    const id = await this.prisma.run(auth, async (tx) => {
      const row = await tx.emailAccount.create({
        data: {
          tenantId: auth.tenantId, name: input.name, address: input.address, displayName: input.displayName || null, provider: smtp.provider,
          smtpId: smtp.id, sharing: input.sharing, workspaceNodeId: nodeId, createdById: auth.userId, updatedById: auth.userId,
        },
      });
      await this.logChange(tx, auth, meta, { accountId: row.id, kind: 'account_created', summary: `Added email account ${row.name} (${row.address})`, action: 'comm.account_created' });
      return row.id;
    });
    return this.account(auth, id);
  }

  async updateAccount(auth: AuthContext, id: string, input: EmailAccountPatch, meta: RequestMeta): Promise<EmailAccountRow> {
    const l = await this.load(auth);
    const a = l.accounts.find((x) => x.id === id);
    if (!a || !canSee(l.viewer, a)) throw notFound('Email account');
    const v = l.viewer;
    if (!canManage(v, a)) throw forbidden('You cannot change this email account.');
    if (input.status === 'SUSPENDED' && !v.isSuper) throw forbidden('Only the Super Workspace suspends email accounts.');
    if (a.status === 'SUSPENDED' && input.status && !v.isSuper) throw forbidden('The Super Workspace suspended this account.');
    if (input.workspaceNodeId !== undefined && !v.isSuper) throw forbidden('Only the Super Workspace moves accounts between workspaces.');
    if (input.sharing === 'PRIVATE' && a.access.filter((x) => x.status === 'ACTIVE').length > 1) throw bad('More than one person has access. Remove the others before making it private.');
    let smtpId: string | undefined;
    if (input.smtpId !== undefined) {
      const c = input.smtpId ? l.connections.find((x) => x.id === input.smtpId) : null;
      if (!c || !connectionRights(v, c, l.accounts).manage) throw bad('Choose one of your SMTP connections.');
      smtpId = c.id;
    }
    if (input.status === 'ACTIVE' && !(smtpId ?? a.smtpId)) throw bad('An account needs an SMTP connection before it can be activated.');
    await this.prisma.run(auth, async (tx) => {
      await tx.emailAccount.update({
        where: { id: a.id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.address !== undefined ? { address: input.address } : {}),
          ...(input.displayName !== undefined ? { displayName: input.displayName || null } : {}),
          ...(input.sharing !== undefined ? { sharing: input.sharing } : {}),
          ...(input.status !== undefined ? { status: input.status } : {}),
          ...(input.workspaceNodeId !== undefined ? { workspaceNodeId: input.workspaceNodeId && input.workspaceNodeId !== 'super' ? input.workspaceNodeId : null } : {}),
          ...(smtpId !== undefined ? { smtpId } : {}),
          updatedById: auth.userId,
        },
      });
      const summary = input.status ? `${input.status === 'ACTIVE' ? 'Activated' : input.status === 'SUSPENDED' ? 'Suspended' : 'Deactivated'} email account ${a.name}` : `Changed email account ${a.name}`;
      await this.logChange(tx, auth, meta, { accountId: a.id, kind: input.status ? `account_${input.status.toLowerCase()}` : 'account_changed', summary, action: 'comm.account_changed' });
    });
    return this.account(auth, a.id);
  }

  async deleteAccount(auth: AuthContext, id: string, meta: RequestMeta): Promise<{ ok: true }> {
    const l = await this.load(auth);
    const a = l.accounts.find((x) => x.id === id);
    if (!a || !canSee(l.viewer, a)) throw notFound('Email account');
    if (!canManage(l.viewer, a) || !(l.viewer.isSuper || l.viewer.rights.has('connect_own'))) throw forbidden('You cannot delete this email account.');
    await this.prisma.run(auth, async (tx) => {
      await tx.emailAccess.deleteMany({ where: { accountId: a.id } });
      await tx.emailAllocation.deleteMany({ where: { accountId: a.id } });
      await tx.emailAccount.delete({ where: { id: a.id } });
      await this.logChange(tx, auth, meta, { accountId: null, kind: 'account_deleted', summary: `Deleted email account ${a.name} (${a.address}); its SMTP connection was kept`, action: 'comm.account_deleted', entityId: a.id });
    });
    return { ok: true };
  }

  async setAllocations(auth: AuthContext, id: string, nodeIds: string[], meta: RequestMeta): Promise<EmailAccountRow> {
    const l = await this.load(auth);
    const a = l.accounts.find((x) => x.id === id);
    if (!a || !canSee(l.viewer, a)) throw notFound('Email account');
    const v = l.viewer;
    if (!canAssign(v, a)) throw forbidden('You cannot allocate this email account.');
    const wanted = [...new Set(nodeIds.filter((n) => n !== 'super'))];
    for (const n of wanted) {
      const node = l.nodes.get(n);
      if (!node) throw bad('Choose workspaces of your organisation.');
      if (!v.isSuper && (!v.branch.has(n) || node.level !== 'EXECUTIVE')) throw forbidden('Managers allocate accounts to their own Executive Workspaces only.');
    }
    // A manager only changes allocations inside its own branch; others stay as the Super Workspace set them.
    const current = a.allocations.map((x) => x.workspaceNodeId);
    const editable = (n: string) => v.isSuper || (v.branch.has(n) && n !== v.nodeId);
    const remove = current.filter((n) => editable(n) && !wanted.includes(n));
    const add = wanted.filter((n) => !current.includes(n));
    await this.prisma.run(auth, async (tx) => {
      if (remove.length) await tx.emailAllocation.deleteMany({ where: { accountId: a.id, workspaceNodeId: { in: remove } } });
      for (const n of add) await tx.emailAllocation.create({ data: { tenantId: auth.tenantId, accountId: a.id, workspaceNodeId: n, createdById: auth.userId } });
      if (add.length || remove.length) {
        const names = (ids: string[]) => ids.map((n) => l.nodes.get(n)?.name ?? n).join(', ');
        await this.logChange(tx, auth, meta, {
          accountId: a.id, kind: 'allocation_changed', action: 'comm.allocation_changed',
          summary: `${a.name}: ${[add.length && `allocated to ${names(add)}`, remove.length && `removed from ${names(remove)}`].filter(Boolean).join('; ')}`,
        });
      }
    });
    return this.account(auth, a.id);
  }

  /** Gives, changes or (with no permissions) revokes one person's access. */
  async setAccess(auth: AuthContext, id: string, input: EmailAccessInput, meta: RequestMeta): Promise<EmailAccountRow> {
    const l = await this.load(auth);
    const a = l.accounts.find((x) => x.id === id);
    if (!a || !canSee(l.viewer, a)) throw notFound('Email account');
    const perms = normalisePermissions(input.permissions);
    const existing = a.access.find((x) => x.userId === input.userId) ?? null;
    if (!perms.length) return this.revoke(auth, id, input.userId, meta);
    assertAccessChange(l.viewer, a, { userId: input.userId, permissions: perms }, existing);
    this.assertMatchesConnections(a, perms);
    await this.prisma.run(auth, async (tx) => {
      if (existing) await tx.emailAccess.update({ where: { id: existing.id }, data: { permissions: perms, status: 'ACTIVE', grantedById: auth.userId } });
      else {
        const hasDefault = !!(await tx.emailAccess.findFirst({ where: { tenantId: auth.tenantId, userId: input.userId, status: 'ACTIVE', isDefault: true }, select: { id: true } }));
        await tx.emailAccess.create({ data: { tenantId: auth.tenantId, accountId: a.id, userId: input.userId, permissions: perms, isDefault: !hasDefault && perms.includes('send'), grantedById: auth.userId } });
      }
      const who = l.people.get(input.userId)?.name ?? 'someone';
      const label = presetOf(perms);
      await this.logChange(tx, auth, meta, {
        accountId: a.id, kind: existing?.status === 'ACTIVE' ? 'permissions_changed' : 'access_granted', action: 'comm.access_changed',
        summary: `${who} on ${a.name}: ${label ? label.replace(/_/g, ' ') : perms.join(', ')}${existing?.status === 'ACTIVE' ? ` (was ${normalisePermissions(existing.permissions).join(', ')})` : ''}`,
        metadata: { userId: input.userId, permissions: perms, before: existing?.permissions ?? [] },
      });
    });
    return this.account(auth, a.id);
  }

  /** Send permissions need an SMTP connection: say so instead of storing a promise. */
  private assertMatchesConnections(a: AccountWith, perms: EmailPermission[]): void {
    if (!a.smtpId && perms.some((p) => EMAIL_SEND_PERMISSIONS.includes(p))) throw bad('This account has no SMTP connection, so it cannot send. Link an SMTP connection first.');
  }

  async revoke(auth: AuthContext, id: string, userId: string, meta: RequestMeta): Promise<EmailAccountRow> {
    const l = await this.load(auth);
    const a = l.accounts.find((x) => x.id === id);
    if (!a || !canSee(l.viewer, a)) throw notFound('Email account');
    const existing = a.access.find((x) => x.userId === userId && x.status === 'ACTIVE');
    if (!existing) throw notFound('Access');
    const v = l.viewer;
    if (!canAssign(v, a) || !v.branchUsers.has(userId) || (!v.isSuper && (!v.rights.has('change_permissions') || (userId !== v.userId && v.nodeOf.get(userId) === v.nodeId)))) {
      throw forbidden('You cannot remove this person’s access.');
    }
    await this.prisma.run(auth, async (tx) => {
      await tx.emailAccess.update({ where: { id: existing.id }, data: { status: 'REVOKED', isDefault: false, grantedById: auth.userId } });
      await this.logChange(tx, auth, meta, { accountId: a.id, kind: 'access_revoked', action: 'comm.access_revoked', summary: `Removed ${l.people.get(userId)?.name ?? 'someone'}'s access to ${a.name}`, metadata: { userId } });
    });
    return this.account(auth, a.id);
  }

  /** The caller's own default sending account (among accounts they may send from). */
  async setMyDefault(auth: AuthContext, accountId: string): Promise<MyEmailAccount[]> {
    const l = await this.load(auth);
    const a = l.accounts.find((x) => x.id === accountId);
    const mine = a ? myAccess(l.viewer, a) : null;
    if (!a || !mine || !mine.permissions.includes('send')) throw notFound('Email account');
    await this.prisma.run(auth, async (tx) => {
      await tx.emailAccess.updateMany({ where: { tenantId: auth.tenantId, userId: auth.userId, isDefault: true }, data: { isDefault: false } });
      await tx.emailAccess.update({ where: { id: mine.id }, data: { isDefault: true } });
    });
    return this.mine(auth);
  }

  // ───────────── Delegation ─────────────

  async delegations(auth: AuthContext): Promise<{ workspace: CommWorkspaceRef; rights: EmailDelegationRight[] }[]> {
    const l = await this.load(auth);
    const v = l.viewer;
    const rows = await this.prisma.run(auth, (tx) => tx.emailDelegation.findMany({ where: { tenantId: auth.tenantId } }));
    return [...l.nodes.values()]
      .filter((n) => n.level === 'MANAGER' && (v.isSuper || n.id === v.nodeId))
      .map((n) => ({ workspace: { id: n.id, name: n.name, level: n.level }, rights: ((rows.find((r) => r.workspaceNodeId === n.id)?.rights ?? []) as EmailDelegationRight[]).filter((r) => (EMAIL_DELEGATION_RIGHTS as readonly string[]).includes(r)) }))
      .sort((a, b) => a.workspace.name.localeCompare(b.workspace.name));
  }

  async setDelegation(auth: AuthContext, nodeId: string, rights: EmailDelegationRight[], meta: RequestMeta): Promise<{ workspace: CommWorkspaceRef; rights: EmailDelegationRight[] }> {
    const l = await this.load(auth);
    if (!l.viewer.isSuper) throw forbidden('Only the Super Workspace delegates email management.');
    const node = l.nodes.get(nodeId);
    if (!node || node.level !== 'MANAGER') throw bad('Choose a Manager Workspace.');
    const clean = EMAIL_DELEGATION_RIGHTS.filter((r) => rights.includes(r));
    await this.prisma.run(auth, async (tx) => {
      const before = await tx.emailDelegation.findFirst({ where: { tenantId: auth.tenantId, workspaceNodeId: nodeId } });
      if (before) await tx.emailDelegation.update({ where: { id: before.id }, data: { rights: clean, updatedById: auth.userId } });
      else await tx.emailDelegation.create({ data: { tenantId: auth.tenantId, workspaceNodeId: nodeId, rights: clean, updatedById: auth.userId } });
      await this.logChange(tx, auth, meta, {
        kind: 'delegation_changed', action: 'comm.delegation_changed', entityId: nodeId,
        summary: `${node.name} may now: ${clean.length ? clean.join(', ').replace(/_/g, ' ') : 'nothing (email management not delegated)'}`,
        metadata: { workspaceNodeId: nodeId, rights: clean, before: before?.rights ?? [] },
      });
    });
    return { workspace: { id: node.id, name: node.name, level: node.level }, rights: clean };
  }

  // ───────────── Wizard ─────────────

  /**
   * Wizard steps 1-7 in one save: tests SMTP with what was typed, and only when the test passed creates the connection,
   * the account, its allocations and people's access, then activates it.
   */
  async wizard(auth: AuthContext, input: Wizard, meta: RequestMeta): Promise<{ account: EmailAccountRow; tests: { smtp: CommTestResult } }> {
    const v = await this.prisma.run(auth, (tx) => viewerOf(tx, auth));
    this.assertCanCreate(v, input.workspaceNodeId);
    const nodeId = v.isSuper ? (input.workspaceNodeId && input.workspaceNodeId !== 'super' ? input.workspaceNodeId : null) : v.nodeId;
    if (!input.password) throw bad('Enter the password (or app password).');
    const user = input.username || input.address;
    const smtp = { host: input.smtp.host.replace(/^\[|\]$/g, ''), port: input.smtp.port, security: input.smtp.security };
    const smtpTest = await this.testSmtp(smtp, this.login(user, input.password), input.provider);
    if (!smtpTest.ok) {
      throw new BadRequestException({ code: 'COMM_TEST_FAILED', message: smtpTest.message, details: [{ path: 'smtp', message: smtpTest.message }] });
    }
    // Check access before saving anything, so a refused person does not leave half an account behind.
    const draft = { id: 'draft', tenantId: auth.tenantId, sharing: input.sharing, workspaceNodeId: nodeId, personalUserId: null, smtpId: 'x', status: 'ACTIVE', allocations: [], access: [] } as unknown as AccountWith;
    if (input.access.length > 1 && input.sharing === 'PRIVATE') throw bad('A private account has one person. Choose Shared to give several people access.');
    for (const x of input.access) {
      const perms = normalisePermissions(x.permissions);
      if (!perms.length) continue;
      assertAccessChange(v, { ...draft, workspaceNodeId: v.isSuper ? nodeId : v.nodeId }, { userId: x.userId, permissions: perms }, null);
    }
    for (const n of input.allocations) if (n !== 'super' && !v.branch.has(n)) throw bad('Choose workspaces of your organisation.');
    const accountId = await this.prisma.run(auth, async (tx) => {
      const hasDefault = !!(await tx.emailConnection.findFirst({ where: { tenantId: auth.tenantId, kind: 'SMTP', isDefault: true }, select: { id: true } }));
      if (input.makeDefault && v.isSuper) await tx.emailConnection.updateMany({ where: { tenantId: auth.tenantId, kind: 'SMTP', isDefault: true }, data: { isDefault: false } });
      const smtpRow = await tx.emailConnection.create({
        data: {
          tenantId: auth.tenantId, kind: 'SMTP', name: `${input.name} (SMTP)`, address: input.address, displayName: input.displayName || null, provider: input.provider,
          ...smtp, username: user, authMethod: 'password', credentialsEncrypted: this.store.seal({ password: input.password }),
          status: 'ACTIVE', isDefault: v.isSuper && (input.makeDefault || !hasDefault), workspaceNodeId: nodeId, lastTestAt: new Date(), lastOkAt: new Date(),
          createdById: auth.userId, updatedById: auth.userId,
        },
      });
      const account = await tx.emailAccount.create({
        data: {
          tenantId: auth.tenantId, name: input.name, address: input.address, displayName: input.displayName || null, provider: input.provider,
          smtpId: smtpRow.id, sharing: input.sharing, workspaceNodeId: nodeId, createdById: auth.userId, updatedById: auth.userId,
        },
      });
      for (const n of new Set(input.allocations.filter((x) => x !== 'super'))) await tx.emailAllocation.create({ data: { tenantId: auth.tenantId, accountId: account.id, workspaceNodeId: n, createdById: auth.userId } });
      for (const x of input.access) {
        const perms = normalisePermissions(x.permissions);
        if (!perms.length) continue;
        const hasDefaultAccess = !!(await tx.emailAccess.findFirst({ where: { tenantId: auth.tenantId, userId: x.userId, status: 'ACTIVE', isDefault: true }, select: { id: true } }));
        await tx.emailAccess.create({ data: { tenantId: auth.tenantId, accountId: account.id, userId: x.userId, permissions: perms, isDefault: !hasDefaultAccess && perms.includes('send'), grantedById: auth.userId } });
      }
      await tx.emailCommEvent.create({ data: { tenantId: auth.tenantId, connectionId: smtpRow.id, accountId: account.id, kind: 'test', summary: `SMTP test passed while adding ${input.address}`, actorUserId: auth.userId } });
      await this.logChange(tx, auth, meta, {
        accountId: account.id, kind: 'account_created', action: 'comm.account_created',
        summary: `Added and activated ${input.name} (${input.address}): SMTP, ${input.access.length} ${input.access.length === 1 ? 'person' : 'people'}`,
      });
      return account.id;
    });
    return { account: await this.account(auth, accountId), tests: { smtp: smtpTest } };
  }

  // ───────────── Log ─────────────

  private async logChange(
    tx: TenantTx,
    auth: AuthContext,
    meta: RequestMeta,
    e: { accountId?: string | null; connectionId?: string | null; kind: string; summary: string; action: string; entityId?: string; metadata?: Record<string, unknown> },
  ): Promise<void> {
    await tx.emailCommEvent.create({ data: { tenantId: auth.tenantId, accountId: e.accountId ?? null, connectionId: e.connectionId ?? null, kind: e.kind, summary: e.summary.slice(0, 500), actorUserId: auth.userId } });
    await this.audit.record(tx, {
      tenantId: auth.tenantId, actorUserId: auth.userId, action: e.action, entityType: e.accountId ? 'email_account' : 'email_connection',
      entityId: e.entityId ?? e.accountId ?? e.connectionId ?? auth.tenantId, metadata: { summary: e.summary.slice(0, 300), ...e.metadata }, meta,
    });
  }
}

/** The accounts a person may use and what they may do with each (ADR 0116). */
export function myAccounts(v: Viewer, accounts: AccountWith[], connections: EmailConnection[], health: (c: EmailConnection) => CommHealth['state']): MyEmailAccount[] {
  const out: MyEmailAccount[] = [];
  for (const a of accounts) {
    const mine = myAccess(v, a);
    if (!mine) continue;
    const perms = a.status === 'ACTIVE' ? normalisePermissions(mine.permissions) : [];
    const smtp = a.smtpId ? connections.find((c) => c.id === a.smtpId) : null;
    const usable = !!smtp && (smtp.status === 'ACTIVE' || smtp.status === 'ERROR');
    out.push({
      id: a.id,
      name: a.name,
      address: a.address,
      displayName: a.displayName,
      canSend: usable && ['send', 'reply', 'reply_all', 'forward'].some((p) => perms.includes(p as EmailPermission)),
      permissions: perms,
      isDefault: mine.isDefault,
      status: a.status as MyEmailAccount['status'],
      health: smtp ? health(smtp) : 'off',
    });
  }
  return out.sort((x, y) => Number(y.isDefault) - Number(x.isDefault) || x.name.localeCompare(y.name));
}
