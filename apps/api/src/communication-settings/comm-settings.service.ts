import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { EmailAccess, EmailConnection, IntegrationConnection, TenantTx } from '@dealflow/database';
import {
  type CommCapabilities,
  type CommConnectionStatus,
  type CommEventRow,
  type CommHealth,
  type CommOverview,
  type CommProvider,
  COMM_PROVIDER_INFO,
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
  EMAIL_READ_PERMISSIONS,
  EMAIL_SEND_PERMISSIONS,
  type EmailTestInput,
  type ImapConnectionInput,
  type MailSecurity,
  type MailServer,
  type MailSettings,
  type MyEmailAccount,
  normalisePermissions,
  presetOf,
  type SmtpConnectionInput,
  emailWizardSchema,
  type z,
} from '@dealflow/types';
import { AuditService } from '../audit/audit.service';
import { hasFeature } from '../billing/entitlements';
import type { AuthContext, RequestMeta } from '../common/auth-context';
import { API_ENV, type ApiEnv } from '../common/env';
import { PrismaService } from '../common/prisma.service';
import { MailAccountService } from '../integrations/mail/mail-account.service';
import { closeImap, explainImapError, explainSendError, type MailLogin, openImap, smtpTransport } from '../integrations/mail/mail-connection';
import { MailSyncService } from '../integrations/mail/mail-sync.service';
import { OwnServersStore } from '../own-servers/own-servers.store';
import { errorMessage } from '../worker/queue';
import { errorKindOf, fixFor } from './comm-errors';
import { type AccountWith, assertAccessChange, canAssign, canManage, canSee, connectionRights, forbidden, myAccess, type Viewer, viewerOf } from './comm-policy';
import { centralOwner, CommStore, isCentralOwner, presetOfProvider } from './comm-store';

const bad = (message: string, code = 'VALIDATION_FAILED') => new BadRequestException({ code, message });
const notFound = (what: string) => new NotFoundException({ code: 'NOT_FOUND', message: `${what} not found.` });
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

interface Loaded {
  viewer: Viewer;
  connections: EmailConnection[];
  accounts: AccountWith[];
  mailboxes: Map<string, IntegrationConnection>;
  nodes: Map<string, CommWorkspaceRef & { parentId: string | null }>;
  people: Map<string, { name: string; email: string }>;
}

type Wizard = z.output<typeof emailWizardSchema>;

/**
 * Communication Settings (ADR 0116): the registry of SMTP and IMAP connections, the email accounts built from them,
 * workspace allocation, per-person permissions, manager delegation, health and the activity log. Credentials are
 * written here and never read back to the browser.
 */
@Injectable()
export class CommSettingsService {
  private readonly log = new Logger(CommSettingsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly store: CommStore,
    private readonly audit: AuditService,
    private readonly mailboxes: MailAccountService,
    private readonly syncs: MailSyncService,
    private readonly own: OwnServersStore,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  // ───────────── Loading ─────────────

  private async load(auth: AuthContext): Promise<Loaded> {
    await this.store.reconcile(auth.tenantId);
    return this.prisma.run(auth, async (tx) => {
      const viewer = await viewerOf(tx, auth);
      const [connections, accounts, allocations, access, nodes, members] = await Promise.all([
        tx.emailConnection.findMany({ where: { tenantId: auth.tenantId }, orderBy: { createdAt: 'asc' } }),
        tx.emailAccount.findMany({ where: { tenantId: auth.tenantId }, orderBy: { createdAt: 'asc' } }),
        tx.emailAllocation.findMany({ where: { tenantId: auth.tenantId } }),
        tx.emailAccess.findMany({ where: { tenantId: auth.tenantId } }),
        tx.workspaceNode.findMany({ where: { tenantId: auth.tenantId, archivedAt: null }, select: { id: true, name: true, level: true, parentId: true } }),
        tx.membership.findMany({ where: { tenantId: auth.tenantId, status: 'ACTIVE' }, select: { userId: true } }),
      ]);
      const mailboxIds = connections.map((c) => c.mailboxId).filter((v): v is string => !!v);
      const mailboxRows = mailboxIds.length ? await tx.integrationConnection.findMany({ where: { tenantId: auth.tenantId, id: { in: mailboxIds } } }) : [];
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
        mailboxes: new Map(mailboxRows.map((m) => [m.id, m])),
        nodes: nodeMap,
        people: new Map(users.map((u) => [u.id, { name: u.name, email: u.email }])),
      };
    });
  }

  private ws(l: Loaded, id: string | null | undefined): CommWorkspaceRef {
    const n = id ? l.nodes.get(id) : null;
    return n ? { id: n.id, name: n.name, level: n.level } : { id: 'super', name: 'Super Workspace', level: 'SUPER' };
  }

  private health(c: EmailConnection, mailbox: IntegrationConnection | null): CommHealth {
    const base = { lastTestAt: iso(c.lastTestAt), lastOkAt: iso(c.lastOkAt) };
    if (c.status === 'INACTIVE' || c.status === 'SUSPENDED') {
      return { state: 'off', ...base, lastError: null, errorKind: null, fix: c.status === 'SUSPENDED' ? 'Suspended by the Super Workspace. Activate it to use it again.' : 'Switched off. Activate it to use it again.' };
    }
    const kind = c.kind as 'SMTP' | 'IMAP';
    const mailboxError = kind === 'IMAP' && mailbox?.status === 'ERROR' ? mailbox.lastError : null;
    const error = mailboxError ?? (c.lastError && (!c.lastOkAt || !c.lastErrorAt || c.lastErrorAt >= c.lastOkAt) ? c.lastError : null);
    if (error || c.status === 'ERROR') {
      const errorKind = (c.errorKind as CommHealth['errorKind']) ?? errorKindOf(null, error ?? '');
      return { state: 'error', ...base, lastError: error ?? 'The last attempt failed.', errorKind, fix: fixFor(errorKind, { kind, provider: c.provider }) };
    }
    if (!c.lastOkAt && !(kind === 'IMAP' && mailbox?.lastSyncAt)) return { state: 'warning', ...base, lastError: null, errorKind: null, fix: 'Not tested yet. Press Test connection.' };
    return { state: 'ok', ...base, lastError: null, errorKind: null, fix: null };
  }

  private connectionRow(l: Loaded, c: EmailConnection, lastReceived: Map<string, Date>): EmailConnectionRow {
    const using = l.accounts.filter((a) => a.smtpId === c.id || a.imapId === c.id);
    const mailbox = c.mailboxId ? (l.mailboxes.get(c.mailboxId) ?? null) : null;
    const people = new Map<string, EmailConnectionRow['people'][number]>();
    for (const a of using) {
      for (const x of a.access) {
        if (x.status !== 'ACTIVE') continue;
        const p = l.people.get(x.userId);
        people.set(x.userId, { userId: x.userId, name: p?.name ?? 'Former member', level: this.ws(l, l.viewer.nodeOf.get(x.userId)).level });
      }
    }
    const personal = using.find((a) => a.personalUserId)?.personalUserId ?? null;
    const isImap = c.kind === 'IMAP';
    return {
      id: c.id,
      kind: c.kind as 'SMTP' | 'IMAP',
      name: c.name,
      address: c.address,
      displayName: c.displayName,
      provider: c.provider as CommProvider,
      host: c.host,
      port: c.port,
      security: (c.security as MailSecurity) ?? null,
      authMethod: c.authMethod as EmailConnectionRow['authMethod'],
      username: c.username,
      hasSecret: c.authMethod === 'none' ? false : c.authMethod === 'password' && c.kind === 'SMTP' ? !!c.credentialsEncrypted : !!mailbox?.credentialsEncrypted,
      status: c.status as CommConnectionStatus,
      isDefault: c.isDefault,
      systemSender: c.systemSender,
      workspace: this.ws(l, c.workspaceNodeId),
      accounts: using.map((a) => ({ id: a.id, name: a.name })),
      people: [...people.values()],
      health: this.health(c, mailbox),
      lastSentAt: iso(c.lastSentAt),
      lastSyncAt: isImap ? iso(mailbox?.lastSyncAt) : null,
      lastReceivedAt: isImap && mailbox ? iso(lastReceived.get(mailbox.id)) : null,
      nextSyncAt: isImap && mailbox?.status === 'CONNECTED' ? iso(mailbox.nextSyncAt) : null,
      syncMinutes: isImap ? (c.syncMinutes ?? 5) : null,
      syncSent: isImap ? (c.syncSent ?? true) : null,
      personalOf: personal ? (l.people.get(personal)?.name ?? 'Former member') : null,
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
      canChange: !a.personalUserId && canChange,
    };
  }

  private accountRow(l: Loaded, a: AccountWith): EmailAccountRow {
    const conn = (id: string | null) => {
      const c = id ? l.connections.find((x) => x.id === id) : null;
      if (!c) return null;
      return { id: c.id, name: c.name, status: c.status as CommConnectionStatus, health: this.health(c, c.mailboxId ? (l.mailboxes.get(c.mailboxId) ?? null) : null).state };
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
      imap: conn(a.imapId),
      workspace: this.ws(l, a.workspaceNodeId),
      allocations: a.allocations.map((x) => this.ws(l, x.workspaceNodeId)).filter((w) => w.id !== 'super' || v.isSuper),
      access: shownAccess.map((x) => this.accessRow(l, a, x)),
      personalOf: a.personalUserId ? (l.people.get(a.personalUserId)?.name ?? 'Former member') : null,
      canManage: canManage(v, a),
      canAssign: canAssign(v, a),
      createdAt: a.createdAt.toISOString(),
      updatedAt: a.updatedAt.toISOString(),
    };
  }

  private async lastReceived(auth: AuthContext, mailboxIds: string[]): Promise<Map<string, Date>> {
    if (!mailboxIds.length) return new Map();
    const rows = await this.prisma.run(auth, (tx) =>
      tx.mailFolder.findMany({ where: { tenantId: auth.tenantId, connectionId: { in: mailboxIds }, role: 'INBOX' }, select: { connectionId: true, id: true } }),
    );
    const out = new Map<string, Date>();
    await Promise.all(
      rows.map(async (f) => {
        const m = await this.prisma.run(auth, (tx) => tx.mailMessage.findFirst({ where: { folderId: f.id }, orderBy: { date: 'desc' }, select: { date: true } }));
        if (m) out.set(f.connectionId, m.date);
      }),
    );
    return out;
  }

  capabilities(v: Viewer, microsoftAvailable: boolean): CommCapabilities {
    const manager = v.level === 'MANAGER';
    return {
      level: v.level,
      isSuper: v.isSuper,
      rights: [...v.rights],
      canAddAccounts: v.isSuper || (manager && v.rights.has('connect_own')),
      canSeeHealth: v.isSuper || (manager && v.rights.size > 0),
      canSeeActivity: v.isSuper || (manager && v.rights.has('view_activity')),
      canAssign: v.isSuper || (manager && v.rights.has('assign_executives')),
      microsoftAvailable,
    };
  }

  // ───────────── Reading ─────────────

  async connections(auth: AuthContext, kind?: 'SMTP' | 'IMAP'): Promise<EmailConnectionRow[]> {
    const l = await this.load(auth);
    const shown = l.connections.filter((c) => (!kind || c.kind === kind) && connectionRights(l.viewer, c, l.accounts).see);
    const received = await this.lastReceived(auth, shown.map((c) => c.mailboxId).filter((v): v is string => !!v && v.length > 0));
    return shown.map((c) => this.connectionRow(l, c, received));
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
    const microsoftAvailable = await this.prisma.run(auth, async (tx) => !!(await this.mailboxes.microsoftApp(tx, auth.tenantId)));
    const accounts = l.accounts.filter((a) => canSee(v, a));
    const conns = l.connections.filter((c) => connectionRights(v, c, l.accounts).see);
    const health = new Map(conns.map((c) => [c.id, this.health(c, c.mailboxId ? (l.mailboxes.get(c.mailboxId) ?? null) : null)]));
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
      const failed = [a.smtpId, a.imapId].some((id) => id && health.get(id)?.state === 'error');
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
    const mailboxIds = conns.map((c) => c.mailboxId).filter((x): x is string => !!x);
    const syncLogs = mailboxIds.length
      ? await this.prisma.run(auth, (tx) => tx.integrationSyncLog.findMany({ where: { tenantId: auth.tenantId, connectionId: { in: mailboxIds }, startedAt: { gte: since } }, select: { startedAt: true, ok: true } }))
      : [];
    const sentCounts = await this.prisma.run(auth, async (tx) => {
      // Sent mail logged by Mail and the CRM (EmailMessage OUTBOUND) from the visible mailboxes.
      if (!mailboxIds.length) return [];
      return tx.emailMessage.findMany({ where: { tenantId: auth.tenantId, connectionId: { in: mailboxIds }, direction: 'OUTBOUND', sentAt: { gte: since } }, select: { sentAt: true }, take: 20_000 });
    });
    const days: CommOverview['daily'] = [];
    for (let i = 0; i < 14; i++) {
      const d = new Date(since.getTime() + i * 86_400_000).toISOString().slice(0, 10);
      days.push({ day: d, sent: 0, failed: 0, synced: 0 });
    }
    const dayOf = (d: Date) => days.find((x) => x.day === d.toISOString().slice(0, 10));
    for (const e of events) {
      const d = dayOf(e.at);
      if (!d) continue;
      if (e.kind === 'send_failed') d.failed += 1;
      else if (e.kind === 'send') d.sent += 1;
    }
    for (const m of sentCounts) {
      const d = dayOf(m.sentAt);
      if (d) d.sent += 1;
    }
    for (const s of syncLogs) {
      const d = dayOf(s.startedAt);
      if (d && s.ok) d.synced += 1;
    }
    const attention: CommOverview['attention'] = [];
    for (const c of failedConn) {
      const h = health.get(c.id)!;
      attention.push({ kind: c.kind as 'SMTP' | 'IMAP', id: c.id, name: c.name, address: c.address, problem: h.lastError ?? 'Failed', fix: h.fix });
    }
    for (const a of accounts) {
      if (a.status === 'ACTIVE' && !a.smtpId && !a.imapId) attention.push({ kind: 'ACCOUNT', id: a.id, name: a.name, address: a.address, problem: 'No SMTP or IMAP connection is linked.', fix: 'Edit the account and choose its connections.' });
      if (a.status === 'ACTIVE' && !a.personalUserId && !a.access.some((x) => x.status === 'ACTIVE')) {
        attention.push({ kind: 'ACCOUNT', id: a.id, name: a.name, address: a.address, problem: 'Nobody has access yet.', fix: 'Open Permissions and give people access.' });
      }
    }
    return {
      capabilities: this.capabilities(v, microsoftAvailable),
      totals: {
        accounts: accounts.length,
        smtp: conns.filter((c) => c.kind === 'SMTP').length,
        imap: conns.filter((c) => c.kind === 'IMAP').length,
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
    const connIds = new Set(accounts.flatMap((a) => [a.smtpId, a.imapId]).filter((x): x is string => !!x));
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
          connection: c ? { id: c.id, kind: c.kind as 'SMTP' | 'IMAP', name: c.name } : null,
          actor: e.actorUserId ? (l.people.get(e.actorUserId)?.name ?? null) : null,
        };
      }),
      nextBefore: rows.length > q.limit ? page.at(-1)!.at.toISOString() : null,
    };
  }

  /** Accounts the caller may use in Mail, with what they may do (ADR 0116). */
  async mine(auth: AuthContext): Promise<MyEmailAccount[]> {
    const l = await this.load(auth);
    return myAccounts(l.viewer, l.accounts, l.connections, (c) => this.health(c, c.mailboxId ? (l.mailboxes.get(c.mailboxId) ?? null) : null).state);
  }

  // ───────────── Testing ─────────────

  private login(user: string, password: string | null | undefined): MailLogin {
    return { user, pass: password ?? '' };
  }

  async testSmtp(server: MailServer, login: MailLogin | null, provider: string): Promise<CommTestResult> {
    let transport: { verify(): Promise<unknown>; close(): void } | null = null;
    try {
      // No sign-in: a relay on a private network (the own-server transport sends without AUTH).
      transport = login
        ? await smtpTransport(this.env, server, login)
        : (await this.own.transportFor({ ...server, username: null, fromAddress: 'test@example.com', fromName: null }, null)).transport;
      await transport.verify();
      return { ok: true, message: `${server.host} accepted ${login ? 'the sign-in' : 'the connection'} for sending.`, errorKind: null, fix: null };
    } catch (err) {
      const message = explainSendError(err, { smtp: server, auth: 'password', preset: presetOfProvider(provider as CommProvider) });
      const errorKind = errorKindOf(err, message);
      return { ok: false, message, errorKind, fix: fixFor(errorKind, { kind: 'SMTP', provider }) };
    } finally {
      transport?.close();
    }
  }

  async testImap(server: MailServer, login: MailLogin, provider: string): Promise<CommTestResult> {
    let client: Awaited<ReturnType<typeof openImap>> | null = null;
    try {
      client = await openImap(this.env, server, login);
      const box = await client.mailboxOpen('INBOX', { readOnly: true });
      return { ok: true, message: `Signed in to ${server.host}. The inbox has ${box.exists} message${box.exists === 1 ? '' : 's'}.`, errorKind: null, fix: null };
    } catch (err) {
      const message = explainImapError(err, { imap: server, auth: 'password', preset: presetOfProvider(provider as CommProvider) });
      const errorKind = errorKindOf(err, message);
      return { ok: false, message, errorKind, fix: fixFor(errorKind, { kind: 'IMAP', provider }) };
    } finally {
      await closeImap(client);
    }
  }

  /** Wizard step 5: tests settings before anything is saved. */
  async testUnsaved(auth: AuthContext, input: EmailTestInput): Promise<CommTestResult> {
    const v = await this.prisma.run(auth, (tx) => viewerOf(tx, auth));
    let password = input.password ?? null;
    if (input.connectionId && !password) {
      const l = await this.load(auth);
      const c = l.connections.find((x) => x.id === input.connectionId);
      if (!c || !connectionRights(l.viewer, c, l.accounts).manage) throw notFound('Connection');
      password = await this.savedPassword(c);
    } else if (!v.isSuper && !(v.level === 'MANAGER' && v.rights.size) && !(await this.anyManageRight(auth, v))) {
      throw forbidden('You cannot add or change email connections.');
    }
    const server: MailServer = { host: input.host.replace(/^\[|\]$/g, ''), port: input.port, security: input.security };
    const user = input.username || input.address;
    return input.kind === 'SMTP' ? this.testSmtp(server, password || input.username ? this.login(user, password) : null, input.provider) : this.testImap(server, this.login(user, password), input.provider);
  }

  private async anyManageRight(auth: AuthContext, v: Viewer): Promise<boolean> {
    const rows = await this.prisma.run(auth, (tx) => tx.emailAccess.findMany({ where: { tenantId: auth.tenantId, userId: v.userId, status: 'ACTIVE' }, select: { permissions: true } }));
    return rows.some((r) => r.permissions.includes('manage_smtp') || r.permissions.includes('manage_imap'));
  }

  private async savedPassword(c: EmailConnection): Promise<string | null> {
    if (c.kind === 'SMTP' && c.authMethod !== 'mailbox') return this.store.open<{ password?: string | null }>(c.credentialsEncrypted)?.password ?? null;
    const mailbox = c.mailboxId ? await this.prisma.run({ tenantId: c.tenantId }, (tx) => tx.integrationConnection.findFirst({ where: { id: c.mailboxId! } })) : null;
    if (!mailbox) return null;
    const s = this.mailboxes.secrets(mailbox);
    return c.kind === 'SMTP' ? (s.smtpPassword ?? s.password ?? null) : (s.password ?? null);
  }

  /** Tests a saved connection and records the result. */
  async test(auth: AuthContext, id: string): Promise<CommTestResult> {
    const l = await this.load(auth);
    const c = l.connections.find((x) => x.id === id);
    if (!c || !connectionRights(l.viewer, c, l.accounts).manage) throw notFound('Connection');
    const result = await this.runTest(c);
    await this.store.record(auth.tenantId, c.id, { ok: result.ok, message: result.message, what: 'test', actorUserId: auth.userId, summary: result.ok ? `${c.kind} test passed: ${result.message}` : undefined });
    if (c.kind === 'IMAP' && result.ok && c.mailboxId) {
      // A working sign-in restarts a mailbox that stopped after errors.
      await this.prisma.run(auth, (tx) =>
        tx.integrationConnection.updateMany({ where: { id: c.mailboxId!, status: 'ERROR' }, data: { status: 'CONNECTED', lastError: null, consecutiveFailures: 0, nextSyncAt: new Date() } }),
      );
    }
    return result;
  }

  private async runTest(c: EmailConnection): Promise<CommTestResult> {
    const server: MailServer = { host: c.host ?? '', port: c.port ?? 0, security: (c.security as MailSecurity) ?? 'tls' };
    if (c.authMethod === 'mailbox' || c.authMethod === 'microsoft' || c.kind === 'IMAP') {
      const mailbox = c.mailboxId ? await this.prisma.run({ tenantId: c.tenantId }, (tx) => tx.integrationConnection.findFirst({ where: { id: c.mailboxId! } })) : null;
      if (!mailbox || mailbox.status === 'DISCONNECTED') return { ok: false, message: 'The mailbox this connection uses is signed out. Reconnect it.', errorKind: 'auth', fix: 'Press Reconnect and sign in again.' };
      let logins: Awaited<ReturnType<MailAccountService['logins']>>;
      try {
        logins = await this.mailboxes.logins(mailbox);
      } catch (err) {
        const message = (err as { reauth?: boolean }).reauth ? 'The Microsoft sign-in expired or was withdrawn. Sign in with Microsoft again.' : errorMessage(err);
        const errorKind = errorKindOf(err, message);
        return { ok: false, message, errorKind, fix: fixFor(errorKind, { kind: c.kind as 'SMTP' | 'IMAP', provider: c.provider }) };
      }
      return c.kind === 'SMTP' ? this.testSmtp(server, logins.smtp, c.provider) : this.testImap(server, logins.imap, c.provider);
    }
    const password = await this.savedPassword(c);
    return this.testSmtp(server, c.authMethod === 'none' ? null : this.login(c.username || c.address, password), c.provider);
  }

  // ───────────── Creating and changing connections ─────────────

  private assertCanCreate(v: Viewer, kind: 'SMTP' | 'IMAP', workspaceNodeId: string | null | undefined): string | null {
    if (v.isSuper) {
      if (workspaceNodeId && workspaceNodeId !== 'super' && !v.branch.has(workspaceNodeId)) throw bad('Choose a workspace of your organisation.');
      return workspaceNodeId && workspaceNodeId !== 'super' ? workspaceNodeId : null;
    }
    if (v.level === 'MANAGER' && v.rights.has('connect_own') && v.rights.has(kind === 'SMTP' ? 'manage_smtp' : 'manage_imap')) {
      if (workspaceNodeId && workspaceNodeId !== 'super' && !v.branch.has(workspaceNodeId)) throw forbidden('You can only add connections for your own workspace.');
      return v.nodeId;
    }
    throw forbidden(`Adding ${kind} connections was not given to your workspace.`);
  }

  async createSmtp(auth: AuthContext, input: SmtpConnectionInput, meta: RequestMeta): Promise<EmailConnectionRow> {
    const v = await this.prisma.run(auth, (tx) => viewerOf(tx, auth));
    const nodeId = this.assertCanCreate(v, 'SMTP', input.workspaceNodeId);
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

  async createImap(auth: AuthContext, input: ImapConnectionInput, meta: RequestMeta): Promise<EmailConnectionRow> {
    const v = await this.prisma.run(auth, (tx) => viewerOf(tx, auth));
    const nodeId = this.assertCanCreate(v, 'IMAP', input.workspaceNodeId);
    await this.assertMailboxFeature(auth);
    if (!input.password) throw bad('Enter the password (or app password) of the mailbox.');
    const server: MailServer = { host: input.host.replace(/^\[|\]$/g, ''), port: input.port, security: input.security };
    const user = input.username || input.address;
    const result = await this.testImap(server, this.login(user, input.password), input.provider);
    if (!result.ok) throw new BadRequestException({ code: 'COMM_TEST_FAILED', message: result.message, details: [{ path: 'imap', message: result.fix ?? '' }] });
    const id = await this.prisma.run(auth, async (tx) => {
      const row = await this.insertImap(tx, auth, { ...input, host: server.host, username: user, password: input.password!, workspaceNodeId: nodeId, smtp: null });
      await this.logChange(tx, auth, meta, { connectionId: row.id, kind: 'created', summary: `Added IMAP connection ${row.name} (${row.address}, ${server.host}:${server.port})`, action: 'comm.imap_created' });
      return row.id;
    });
    return this.connectionById(auth, id);
  }

  private async assertMailboxFeature(auth: AuthContext): Promise<void> {
    if (!(await this.prisma.run(auth, (tx) => hasFeature(tx, auth.tenantId, 'email_sync')))) {
      throw forbidden('Reading mailboxes (Mailbox and calendar sync) is not in your plan.');
    }
  }

  /** A central IMAP connection and the mailbox row the sync engine reads (its owner is the connection itself). */
  private async insertImap(
    tx: TenantTx,
    auth: AuthContext,
    input: { name: string; address: string; provider: CommProvider; host: string; port: number; security: MailSecurity; username: string; password: string; syncMinutes?: number; syncSent?: boolean; workspaceNodeId: string | null; displayName?: string | null; smtp: MailServer | null },
  ): Promise<EmailConnection> {
    const id = randomUUID();
    const info = COMM_PROVIDER_INFO[input.provider];
    const now = new Date().toISOString();
    const settings: MailSettings & { syncMinutes: number; syncSent: boolean } = {
      auth: 'password',
      preset: presetOfProvider(input.provider),
      imap: { host: input.host, port: input.port, security: input.security },
      smtp: input.smtp ?? { host: info.smtp.host, port: info.smtp.port, security: info.smtp.security },
      username: input.username,
      smtpUsername: null,
      displayName: input.displayName ?? null,
      serverSavesSent: info.serverSavesSent,
      imapOkAt: now,
      smtpOkAt: input.smtp ? now : null,
      smtpError: null,
      syncMinutes: input.syncMinutes ?? 5,
      syncSent: input.syncSent ?? true,
    };
    const mailbox = await tx.integrationConnection.create({
      data: {
        tenantId: auth.tenantId, userId: centralOwner(id), provider: 'IMAP', accountEmail: input.address, scopes: ['imap', 'smtp'],
        credentialsEncrypted: this.store.seal({ password: input.password }), settings: settings as never, status: 'CONNECTED', nextSyncAt: new Date(),
      },
    });
    return tx.emailConnection.create({
      data: {
        id, tenantId: auth.tenantId, kind: 'IMAP', name: input.name, address: input.address, displayName: input.displayName ?? null, provider: input.provider,
        host: input.host, port: input.port, security: input.security, authMethod: 'password', username: input.username, mailboxId: mailbox.id, status: 'ACTIVE',
        syncMinutes: settings.syncMinutes, syncSent: settings.syncSent, workspaceNodeId: input.workspaceNodeId, lastTestAt: new Date(), lastOkAt: new Date(),
        createdById: auth.userId, updatedById: auth.userId,
      },
    });
  }

  private async connectionById(auth: AuthContext, id: string): Promise<EmailConnectionRow> {
    const rows = await this.connections(auth);
    const row = rows.find((r) => r.id === id);
    if (!row) throw notFound('Connection');
    return row;
  }

  async updateConnection(auth: AuthContext, id: string, input: Partial<SmtpConnectionInput & ImapConnectionInput>, meta: RequestMeta): Promise<EmailConnectionRow> {
    const l = await this.load(auth);
    const c = l.connections.find((x) => x.id === id);
    if (!c || !connectionRights(l.viewer, c, l.accounts).see) throw notFound('Connection');
    if (!connectionRights(l.viewer, c, l.accounts).manage) throw forbidden(`You cannot change this ${c.kind} connection.`);
    const v = l.viewer;
    if (input.workspaceNodeId !== undefined && !v.isSuper) throw forbidden('Only the Super Workspace moves connections between workspaces.');
    const server: MailServer = { host: (input.host ?? c.host ?? '').replace(/^\[|\]$/g, ''), port: input.port ?? c.port ?? 0, security: (input.security ?? c.security ?? 'tls') as MailSecurity };
    const serverChanged = server.host !== c.host || server.port !== c.port || server.security !== c.security || (input.username !== undefined && input.username !== c.username) || !!input.password;
    const mailbox = c.mailboxId ? (l.mailboxes.get(c.mailboxId) ?? null) : null;
    if (c.authMethod === 'microsoft' && (input.password || input.username)) throw bad('This mailbox signs in with Microsoft: press Reconnect to sign in again.');
    if (serverChanged) {
      const user = input.username || c.username || c.address;
      const password = input.password ?? (await this.savedPassword(c));
      let result: CommTestResult;
      if (c.kind === 'SMTP') {
        const login = c.authMethod === 'none' && !input.password ? null : c.authMethod === 'mailbox' && !input.password && mailbox ? (await this.mailboxes.logins(mailbox)).smtp : this.login(user, password);
        result = await this.testSmtp(server, login, c.provider);
      } else {
        const login = mailbox && !input.password ? (await this.mailboxes.logins(mailbox)).imap : this.login(user, password);
        result = await this.testImap(server, login, c.provider);
      }
      if (!result.ok) throw new BadRequestException({ code: 'COMM_TEST_FAILED', message: result.message, details: [{ path: c.kind.toLowerCase(), message: result.fix ?? '' }] });
    }
    if (input.syncMinutes !== undefined && c.kind !== 'IMAP') throw bad('Only IMAP connections have a sync frequency.');
    await this.prisma.run(auth, async (tx) => {
      await tx.emailConnection.update({
        where: { id: c.id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.address !== undefined && !mailbox ? { address: input.address } : {}),
          ...(input.displayName !== undefined ? { displayName: input.displayName || null } : {}),
          ...(input.provider !== undefined ? { provider: input.provider } : {}),
          ...(input.workspaceNodeId !== undefined ? { workspaceNodeId: input.workspaceNodeId && input.workspaceNodeId !== 'super' ? input.workspaceNodeId : null } : {}),
          ...(input.syncMinutes !== undefined ? { syncMinutes: input.syncMinutes } : {}),
          ...(input.syncSent !== undefined ? { syncSent: input.syncSent } : {}),
          ...(serverChanged
            ? {
                host: server.host, port: server.port, security: server.security, ...(input.username !== undefined ? { username: input.username || c.address } : {}),
                lastTestAt: new Date(), lastOkAt: new Date(), lastError: null, errorKind: null, ...(c.status === 'ERROR' ? { status: 'ACTIVE' } : {}),
                ...(c.kind === 'SMTP' && c.authMethod !== 'mailbox' && input.password ? { credentialsEncrypted: this.store.seal({ password: input.password }), authMethod: 'password' } : {}),
              }
            : {}),
          updatedById: auth.userId,
        },
      });
      // The mailbox row keeps the server and sign-in the sync engine and sender use.
      if (mailbox && (serverChanged || input.syncMinutes !== undefined || input.syncSent !== undefined || input.displayName !== undefined)) {
        const s = mailbox.settings as unknown as MailSettings & { syncMinutes?: number; syncSent?: boolean };
        if (c.kind === 'IMAP') s.imap = server;
        else s.smtp = server;
        if (input.username !== undefined && c.kind === 'IMAP') s.username = input.username || mailbox.accountEmail;
        if (input.username !== undefined && c.kind === 'SMTP') s.smtpUsername = input.username && input.username !== s.username ? input.username : null;
        if (input.syncMinutes !== undefined) s.syncMinutes = input.syncMinutes;
        if (input.syncSent !== undefined) s.syncSent = input.syncSent;
        if (input.displayName !== undefined) s.displayName = input.displayName || null;
        const secrets = this.mailboxes.secrets(mailbox);
        if (input.password) {
          if (c.kind === 'IMAP') secrets.password = input.password;
          else secrets.smtpPassword = input.password;
        }
        await tx.integrationConnection.update({
          where: { id: mailbox.id },
          data: {
            settings: s as never,
            ...(input.password ? { credentialsEncrypted: this.store.seal(secrets) } : {}),
            ...(c.kind === 'IMAP' && serverChanged ? { status: 'CONNECTED' as const, lastError: null, consecutiveFailures: 0, nextSyncAt: new Date() } : {}),
            ...(input.syncMinutes !== undefined && mailbox.status === 'CONNECTED' ? { nextSyncAt: new Date(Date.now() + input.syncMinutes * 60_000) } : {}),
          },
        });
      }
      const what = [
        input.name !== undefined && 'name',
        serverChanged && 'server and sign-in',
        input.syncMinutes !== undefined && `sync every ${input.syncMinutes} min`,
        input.workspaceNodeId !== undefined && 'workspace',
        input.displayName !== undefined && 'display name',
      ].filter(Boolean);
      await this.logChange(tx, auth, meta, { connectionId: c.id, kind: 'config_changed', summary: `Changed ${c.kind} connection ${c.name}: ${what.join(', ') || 'settings'}`, action: 'comm.connection_changed' });
    });
    return this.connectionById(auth, c.id);
  }

  async setConnectionStatus(auth: AuthContext, id: string, status: 'ACTIVE' | 'INACTIVE' | 'SUSPENDED', meta: RequestMeta): Promise<EmailConnectionRow> {
    const l = await this.load(auth);
    const c = l.connections.find((x) => x.id === id);
    if (!c || !connectionRights(l.viewer, c, l.accounts).see) throw notFound('Connection');
    if (!connectionRights(l.viewer, c, l.accounts).manage) throw forbidden(`You cannot change this ${c.kind} connection.`);
    if (status === 'SUSPENDED' && !l.viewer.isSuper) throw forbidden('Only the Super Workspace suspends connections.');
    if (c.status === 'SUSPENDED' && !l.viewer.isSuper) throw forbidden('The Super Workspace suspended this connection.');
    await this.prisma.run(auth, async (tx) => {
      await tx.emailConnection.update({ where: { id: c.id }, data: { status, updatedById: auth.userId, ...(status === 'ACTIVE' ? { lastError: null, errorKind: null } : {}) } });
      if (c.kind === 'IMAP' && c.mailboxId) {
        // Off: the mailbox stops syncing (nothing is deleted). On again: it syncs at once.
        const mb = l.mailboxes.get(c.mailboxId);
        if (mb && status === 'ACTIVE' && mb.credentialsEncrypted) {
          await tx.integrationConnection.update({ where: { id: mb.id }, data: { status: 'CONNECTED', consecutiveFailures: 0, lastError: null, nextSyncAt: new Date() } });
        } else if (mb && status !== 'ACTIVE') {
          await tx.integrationConnection.update({ where: { id: mb.id }, data: { status: 'DISCONNECTED' } });
        }
      }
      const verb = status === 'ACTIVE' ? 'Activated' : status === 'SUSPENDED' ? 'Suspended' : 'Deactivated';
      await this.logChange(tx, auth, meta, { connectionId: c.id, kind: `status_${status.toLowerCase()}`, summary: `${verb} ${c.kind} connection ${c.name}`, action: 'comm.connection_status' });
    });
    return this.connectionById(auth, c.id);
  }

  async makeDefault(auth: AuthContext, id: string, meta: RequestMeta): Promise<EmailConnectionRow> {
    const l = await this.load(auth);
    if (!l.viewer.isSuper) throw forbidden('Only the Super Workspace sets the organisation’s default sending account.');
    const c = l.connections.find((x) => x.id === id && x.kind === 'SMTP');
    if (!c) throw notFound('SMTP connection');
    if (c.status !== 'ACTIVE') throw bad('Activate the connection before making it the default.');
    if (l.accounts.some((a) => a.smtpId === c.id && a.personalUserId)) throw bad('A person’s own mailbox cannot be the organisation’s default sending account.');
    await this.prisma.run(auth, async (tx) => {
      await tx.emailConnection.updateMany({ where: { tenantId: auth.tenantId, kind: 'SMTP', isDefault: true }, data: { isDefault: false } });
      await tx.emailConnection.update({ where: { id: c.id }, data: { isDefault: true, updatedById: auth.userId } });
      await this.logChange(tx, auth, meta, { connectionId: c.id, kind: 'default_changed', summary: `${c.name} (${c.address}) is now the default sending account`, action: 'comm.default_changed' });
    });
    return this.connectionById(auth, c.id);
  }

  async syncNow(auth: AuthContext, id: string): Promise<{ newMessages: number; folders: number }> {
    const l = await this.load(auth);
    const c = l.connections.find((x) => x.id === id && x.kind === 'IMAP');
    if (!c || !connectionRights(l.viewer, c, l.accounts).see) throw notFound('IMAP connection');
    const allowed = connectionRights(l.viewer, c, l.accounts).manage || l.accounts.some((a) => a.imapId === c.id && myAccess(l.viewer, a)?.permissions.includes('view_inbox'));
    if (!allowed) throw forbidden('You cannot sync this mailbox.');
    if (c.status !== 'ACTIVE' && c.status !== 'ERROR') throw new ConflictException({ code: 'CONNECTION_OFF', message: 'Activate the connection first.' });
    if (!c.mailboxId) throw notFound('Mailbox');
    try {
      const r = await this.syncs.sync(c.mailboxId, auth.tenantId, { trigger: 'manual' });
      await this.store.record(auth.tenantId, c.id, { ok: true, what: 'sync', actorUserId: auth.userId, summary: `Synced ${c.address}: ${r.newMessages} new email${r.newMessages === 1 ? '' : 's'}` });
      return { newMessages: r.newMessages, folders: r.folders };
    } catch (err) {
      const message = err instanceof ConflictException ? ((err.getResponse() as { message?: string }).message ?? errorMessage(err)) : errorMessage(err);
      const { errorKind } = await this.store.record(auth.tenantId, c.id, { ok: false, message, err, what: 'sync', actorUserId: auth.userId });
      throw new ConflictException({ code: 'SYNC_FAILED', message, details: [{ path: 'fix', message: fixFor(errorKind, { kind: 'IMAP', provider: c.provider }) ?? '' }] });
    }
  }

  async deleteConnection(auth: AuthContext, id: string, meta: RequestMeta): Promise<{ ok: true }> {
    const l = await this.load(auth);
    const c = l.connections.find((x) => x.id === id);
    if (!c || !connectionRights(l.viewer, c, l.accounts).see) throw notFound('Connection');
    const v = l.viewer;
    if (!v.isSuper && !(v.level === 'MANAGER' && c.workspaceNodeId && v.branch.has(c.workspaceNodeId) && v.rights.has(c.kind === 'SMTP' ? 'manage_smtp' : 'manage_imap'))) {
      throw forbidden(`You cannot delete this ${c.kind} connection.`);
    }
    const using = l.accounts.filter((a) => a.smtpId === c.id || a.imapId === c.id);
    if (using.some((a) => a.personalUserId)) throw bad('This is a person’s own mailbox. They disconnect it in Mail settings; you can suspend it instead.');
    await this.prisma.run(auth, async (tx) => {
      if (c.kind === 'IMAP' && c.mailboxId) {
        // A central mailbox: its synced copies and sealed sign-in go; emails logged on contacts stay.
        const mb = l.mailboxes.get(c.mailboxId);
        if (mb && isCentralOwner(mb.userId)) {
          await tx.mailMessage.deleteMany({ where: { connectionId: mb.id } });
          await tx.mailFolder.deleteMany({ where: { connectionId: mb.id } });
          await tx.integrationConnection.update({ where: { id: mb.id }, data: { status: 'DISCONNECTED', credentialsEncrypted: '', lastError: null } });
        }
        // An SMTP connection that borrowed this mailbox's sign-in cannot work without it.
        await tx.emailConnection.updateMany({ where: { tenantId: auth.tenantId, kind: 'SMTP', authMethod: 'mailbox', mailboxId: c.mailboxId }, data: { status: 'INACTIVE', lastError: 'Its IMAP mailbox was deleted.' } });
      }
      for (const a of using) {
        await tx.emailAccount.update({ where: { id: a.id }, data: c.kind === 'SMTP' ? { smtpId: null } : { imapId: null } });
      }
      await tx.emailConnection.delete({ where: { id: c.id } });
      await this.logChange(tx, auth, meta, { connectionId: null, kind: 'deleted', summary: `Deleted ${c.kind} connection ${c.name} (${c.address})`, action: 'comm.connection_deleted', entityId: c.id });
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
    const pick = (id: string | null | undefined, kind: 'SMTP' | 'IMAP') => {
      if (!id) return null;
      const c = l.connections.find((x) => x.id === id && x.kind === kind);
      if (!c || !connectionRights(v, c, l.accounts).manage) throw bad(`Choose one of your ${kind} connections.`);
      if (l.accounts.some((a) => (a.smtpId === id || a.imapId === id) && a.personalUserId)) throw bad('That connection is a person’s own mailbox.');
      return c;
    };
    const smtp = pick(input.smtpId, 'SMTP');
    const imap = pick(input.imapId, 'IMAP');
    if (!smtp && !imap) throw bad('Choose an SMTP connection, an IMAP connection or both.');
    const id = await this.prisma.run(auth, async (tx) => {
      const row = await tx.emailAccount.create({
        data: {
          tenantId: auth.tenantId, name: input.name, address: input.address, displayName: input.displayName || null, provider: (smtp ?? imap)!.provider,
          smtpId: smtp?.id ?? null, imapId: imap?.id ?? null, sharing: input.sharing, workspaceNodeId: nodeId, createdById: auth.userId, updatedById: auth.userId,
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
    if (a.personalUserId && !v.isSuper && (input.sharing || input.smtpId !== undefined || input.imapId !== undefined)) throw bad('A person’s own mailbox keeps its connections.');
    if (a.personalUserId && input.sharing === 'SHARED') throw bad('A person’s own mailbox stays private. Connect a shared mailbox in Communication Settings instead.');
    if (input.status === 'SUSPENDED' && !v.isSuper) throw forbidden('Only the Super Workspace suspends email accounts.');
    if (a.status === 'SUSPENDED' && input.status && !v.isSuper) throw forbidden('The Super Workspace suspended this account.');
    if (input.workspaceNodeId !== undefined && !v.isSuper) throw forbidden('Only the Super Workspace moves accounts between workspaces.');
    if (input.sharing === 'PRIVATE' && a.access.filter((x) => x.status === 'ACTIVE').length > 1) throw bad('More than one person has access. Remove the others before making it private.');
    const pick = (cid: string | null | undefined, kind: 'SMTP' | 'IMAP') => {
      if (cid === undefined) return undefined;
      if (cid === null) return null;
      const c = l.connections.find((x) => x.id === cid && x.kind === kind);
      if (!c || !connectionRights(v, c, l.accounts).manage) throw bad(`Choose one of your ${kind} connections.`);
      return c.id;
    };
    const smtpId = pick(input.smtpId, 'SMTP');
    const imapId = pick(input.imapId, 'IMAP');
    if ((smtpId === null || (smtpId === undefined && !a.smtpId)) && (imapId === null || (imapId === undefined && !a.imapId))) throw bad('An account needs an SMTP connection, an IMAP connection or both.');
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
          ...(imapId !== undefined ? { imapId } : {}),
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
    if (a.personalUserId) throw bad('This is a person’s own mailbox. They disconnect it in Mail settings; you can suspend it instead.');
    await this.prisma.run(auth, async (tx) => {
      await tx.emailAccess.deleteMany({ where: { accountId: a.id } });
      await tx.emailAllocation.deleteMany({ where: { accountId: a.id } });
      await tx.emailAccount.delete({ where: { id: a.id } });
      await this.logChange(tx, auth, meta, { accountId: null, kind: 'account_deleted', summary: `Deleted email account ${a.name} (${a.address}); its SMTP and IMAP connections were kept`, action: 'comm.account_deleted', entityId: a.id });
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

  /** Send permissions need an SMTP connection and read permissions an IMAP one: say so instead of storing a promise. */
  private assertMatchesConnections(a: AccountWith, perms: EmailPermission[]): void {
    if (!a.smtpId && perms.some((p) => EMAIL_SEND_PERMISSIONS.includes(p))) throw bad('This account has no SMTP connection, so it cannot send. Give reading permissions only, or link an SMTP connection.');
    if (!a.imapId && perms.some((p) => EMAIL_READ_PERMISSIONS.includes(p))) throw bad('This account has no IMAP connection, so there is no inbox to read. Give sending permissions only, or link an IMAP connection.');
  }

  async revoke(auth: AuthContext, id: string, userId: string, meta: RequestMeta): Promise<EmailAccountRow> {
    const l = await this.load(auth);
    const a = l.accounts.find((x) => x.id === id);
    if (!a || !canSee(l.viewer, a)) throw notFound('Email account');
    const existing = a.access.find((x) => x.userId === userId && x.status === 'ACTIVE');
    if (!existing) throw notFound('Access');
    if (a.personalUserId) throw bad('This is a person’s own mailbox. Suspend the account instead.');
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
   * Wizard steps 1-8 in one save: tests SMTP and IMAP with what was typed, and only when every test passed creates
   * the connections, the account, its allocations and people's access, then activates it.
   */
  async wizard(auth: AuthContext, input: Wizard, meta: RequestMeta): Promise<{ account: EmailAccountRow; tests: { smtp: CommTestResult | null; imap: CommTestResult | null } }> {
    const v = await this.prisma.run(auth, (tx) => viewerOf(tx, auth));
    if (!input.smtp && !input.imap) throw bad('Set up sending (SMTP), receiving (IMAP) or both.');
    if (input.smtp) this.assertCanCreate(v, 'SMTP', input.workspaceNodeId);
    if (input.imap) {
      this.assertCanCreate(v, 'IMAP', input.workspaceNodeId);
      await this.assertMailboxFeature(auth);
    }
    const nodeId = v.isSuper ? (input.workspaceNodeId && input.workspaceNodeId !== 'super' ? input.workspaceNodeId : null) : v.nodeId;
    if (COMM_PROVIDER_INFO[input.provider].signIn === 'microsoft') throw bad('Microsoft accounts connect with "Sign in with Microsoft".');
    if (!input.password) throw bad('Enter the password (or app password).');
    const user = input.username || input.address;
    const login = this.login(user, input.password);
    const smtp = input.smtp ? { host: input.smtp.host.replace(/^\[|\]$/g, ''), port: input.smtp.port, security: input.smtp.security } : null;
    const imap = input.imap ? { host: input.imap.host.replace(/^\[|\]$/g, ''), port: input.imap.port, security: input.imap.security } : null;
    const [smtpTest, imapTest] = await Promise.all([smtp ? this.testSmtp(smtp, login, input.provider) : null, imap ? this.testImap(imap, login, input.provider) : null]);
    if ((smtpTest && !smtpTest.ok) || (imapTest && !imapTest.ok)) {
      const failed = (smtpTest && !smtpTest.ok ? smtpTest : imapTest)!;
      throw new BadRequestException({
        code: 'COMM_TEST_FAILED',
        message: failed.message,
        details: [
          ...(smtpTest ? [{ path: 'smtp', message: smtpTest.ok ? 'Signed in. It works.' : smtpTest.message }] : []),
          ...(imapTest ? [{ path: 'imap', message: imapTest.ok ? 'Signed in. It works.' : imapTest.message }] : []),
        ],
      });
    }
    // Check access before saving anything, so a refused person does not leave half an account behind.
    const draft = { id: 'draft', tenantId: auth.tenantId, sharing: input.sharing, workspaceNodeId: nodeId, personalUserId: null, smtpId: smtp ? 'x' : null, imapId: imap ? 'x' : null, status: 'ACTIVE', allocations: [], access: [] } as unknown as AccountWith;
    if (input.access.length > 1 && input.sharing === 'PRIVATE') throw bad('A private account has one person. Choose Shared to give several people access.');
    for (const x of input.access) {
      const perms = normalisePermissions(x.permissions);
      if (!perms.length) continue;
      assertAccessChange(v, { ...draft, workspaceNodeId: v.isSuper ? nodeId : v.nodeId }, { userId: x.userId, permissions: perms }, null);
      this.assertMatchesConnections(draft, perms);
    }
    for (const n of input.allocations) if (n !== 'super' && !v.branch.has(n)) throw bad('Choose workspaces of your organisation.');
    const accountId = await this.prisma.run(auth, async (tx) => {
      let imapRow: EmailConnection | null = null;
      let smtpRow: EmailConnection | null = null;
      if (imap) {
        imapRow = await this.insertImap(tx, auth, {
          name: `${input.name} (IMAP)`, address: input.address, provider: input.provider, ...imap, username: user, password: input.password!,
          syncMinutes: input.imap!.syncMinutes, workspaceNodeId: nodeId, displayName: input.displayName ?? null, smtp,
        });
      }
      if (smtp) {
        const hasDefault = !!(await tx.emailConnection.findFirst({ where: { tenantId: auth.tenantId, kind: 'SMTP', isDefault: true }, select: { id: true } }));
        if (input.makeDefault && v.isSuper) await tx.emailConnection.updateMany({ where: { tenantId: auth.tenantId, kind: 'SMTP', isDefault: true }, data: { isDefault: false } });
        smtpRow = await tx.emailConnection.create({
          data: {
            tenantId: auth.tenantId, kind: 'SMTP', name: `${input.name} (SMTP)`, address: input.address, displayName: input.displayName || null, provider: input.provider,
            ...smtp, username: user,
            // With IMAP too, one saved sign-in (on the mailbox) serves both servers.
            authMethod: imapRow ? 'mailbox' : 'password', mailboxId: imapRow?.mailboxId ?? null,
            credentialsEncrypted: imapRow ? '' : this.store.seal({ password: input.password }),
            status: 'ACTIVE', isDefault: v.isSuper && (input.makeDefault || !hasDefault), workspaceNodeId: nodeId, lastTestAt: new Date(), lastOkAt: new Date(),
            createdById: auth.userId, updatedById: auth.userId,
          },
        });
      }
      const account = await tx.emailAccount.create({
        data: {
          tenantId: auth.tenantId, name: input.name, address: input.address, displayName: input.displayName || null, provider: input.provider,
          smtpId: smtpRow?.id ?? null, imapId: imapRow?.id ?? null, sharing: input.sharing, workspaceNodeId: nodeId, createdById: auth.userId, updatedById: auth.userId,
        },
      });
      for (const n of new Set(input.allocations.filter((x) => x !== 'super'))) await tx.emailAllocation.create({ data: { tenantId: auth.tenantId, accountId: account.id, workspaceNodeId: n, createdById: auth.userId } });
      for (const x of input.access) {
        const perms = normalisePermissions(x.permissions);
        if (!perms.length) continue;
        const hasDefault = !!(await tx.emailAccess.findFirst({ where: { tenantId: auth.tenantId, userId: x.userId, status: 'ACTIVE', isDefault: true }, select: { id: true } }));
        await tx.emailAccess.create({ data: { tenantId: auth.tenantId, accountId: account.id, userId: x.userId, permissions: perms, isDefault: !hasDefault && perms.includes('send'), grantedById: auth.userId } });
      }
      for (const c of [smtpRow, imapRow]) if (c) await tx.emailCommEvent.create({ data: { tenantId: auth.tenantId, connectionId: c.id, accountId: account.id, kind: 'test', summary: `${c.kind} test passed while adding ${input.address}`, actorUserId: auth.userId } });
      await this.logChange(tx, auth, meta, {
        accountId: account.id, kind: 'account_created', action: 'comm.account_created',
        summary: `Added and activated ${input.name} (${input.address}): ${[smtp && 'SMTP', imap && 'IMAP'].filter(Boolean).join(' + ')}, ${input.access.length} ${input.access.length === 1 ? 'person' : 'people'}`,
      });
      return account.id;
    });
    return { account: await this.account(auth, accountId), tests: { smtp: smtpTest, imap: imapTest } };
  }

  /** Wizard step 2 for Microsoft 365 / Outlook.com: sign in with Microsoft; the account is created on the way back. */
  async microsoftStart(auth: AuthContext, input: { provider: 'microsoft365' | 'outlook'; address: string; name: string; displayName?: string; workspaceNodeId?: string | null; sharing: 'SHARED' | 'PRIVATE' }): Promise<{ url: string }> {
    const v = await this.prisma.run(auth, (tx) => viewerOf(tx, auth));
    this.assertCanCreate(v, 'IMAP', input.workspaceNodeId);
    await this.assertMailboxFeature(auth);
    const ws = v.isSuper ? (input.workspaceNodeId && input.workspaceNodeId !== 'super' ? input.workspaceNodeId : null) : v.nodeId;
    return this.mailboxes.microsoftStart(auth, { preset: input.provider, email: input.address, displayName: input.displayName }, { name: input.name, ws, sharing: input.sharing, provider: input.provider });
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

/** The accounts a person may use in Mail and what they may do with each (shared with Mail, ADR 0116). */
export function myAccounts(v: Viewer, accounts: AccountWith[], connections: EmailConnection[], health: (c: EmailConnection) => CommHealth['state']): MyEmailAccount[] {
  const out: MyEmailAccount[] = [];
  for (const a of accounts) {
    const mine = myAccess(v, a);
    if (!mine) continue;
    const perms = a.status === 'ACTIVE' ? normalisePermissions(mine.permissions) : [];
    const smtp = a.smtpId ? connections.find((c) => c.id === a.smtpId) : null;
    const imap = a.imapId ? connections.find((c) => c.id === a.imapId) : null;
    const usable = (c: EmailConnection | null | undefined) => !!c && (c.status === 'ACTIVE' || c.status === 'ERROR');
    const states = [smtp, imap].filter((c): c is EmailConnection => !!c).map(health);
    out.push({
      id: a.id,
      name: a.name,
      address: a.address,
      displayName: a.displayName,
      canRead: usable(imap) && (perms.includes('view_inbox') || perms.includes('read')),
      canSend: usable(smtp) && ['send', 'reply', 'reply_all', 'forward'].some((p) => perms.includes(p as EmailPermission)),
      permissions: perms,
      isDefault: mine.isDefault,
      personal: a.personalUserId === v.userId,
      status: a.status as MyEmailAccount['status'],
      health: states.includes('error') ? 'error' : states.includes('off') ? 'off' : states.includes('warning') ? 'warning' : 'ok',
    });
  }
  return out.sort((x, y) => Number(y.personal) - Number(x.personal) || Number(y.isDefault) - Number(x.isDefault) || x.name.localeCompare(y.name));
}

