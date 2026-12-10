import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma, TenantTx } from '@dealflow/database';
import {
  CLIENT_ACTIVITY_LABELS,
  type ClientAccountRow,
  type ClientActivityQuery,
  type ClientActivityRow,
  type ClientActivityType,
  type ClientCredentials,
  type ClientMeetingRow,
  type ClientSection,
  type ClientWorkspaceOverview,
  type clientAccountInputSchema,
  type clientAccountUpdateSchema,
  type clientPasswordResetSchema,
  suggestClientUsername,
  type z,
  OPEN_MEETING_STATUSES,
} from '@dealflow/types';
import { AuditService } from '../audit/audit.service';
import { PasswordService } from '../auth/password.service';
import type { AuthContext, RequestMeta } from '../common/auth-context';
import { SECRET_BOX, type SecretBox } from '../common/crypto';
import { API_ENV, type ApiEnv } from '../common/env';
import { PrismaService } from '../common/prisma.service';
import { toCsv } from '../crm/csv';
import { MailerService } from '../mail/mailer.service';
import { names } from '../my-organization/my-organization.service';
import {
  accountRows,
  accountScope,
  assertOwnsAccount,
  clientWsAccessOf,
  deviceOf,
  generatePassword,
  newToken,
  ONLINE_MS,
  PASSWORD_LINK_HOURS,
  sha256,
  visibleAccount,
} from './client-shared';
import { meetingRows } from './client-meetings';

const ENTITY = 'client_account';
const DAY = 86_400_000;

/**
 * The team's side of the Client Workspace (ADR 0134): client accounts and their credentials, the dashboard, and the
 * activity record. Managers (Super Workspace, Manager Workspaces with Manage on Administration) see every client;
 * everyone else sees the clients assigned to them.
 */
@Injectable()
export class ClientAccountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly passwords: PasswordService,
    private readonly mailer: MailerService,
    @Inject(SECRET_BOX) private readonly box: SecretBox,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  loginUrl(): string {
    return `${this.env.PUBLIC_WEB_URL.replace(/\/+$/, '')}/client-workspace`;
  }

  private log(tx: TenantTx, auth: AuthContext, action: string, accountId: string, metadata: Record<string, unknown>, meta?: RequestMeta) {
    return this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action, entityType: ENTITY, entityId: accountId, metadata, meta });
  }

  // ─── Usernames: one login page for every organisation, so they are unique across all of them ───

  private usernameTaken(usernameKey: string, exceptId?: string): Promise<boolean> {
    return this.prisma.run({ lookup: { ClientAccount: { usernameKey } } }, async (tx) => {
      const hit = await tx.clientAccount.findFirst({ where: { usernameKey }, select: { id: true } });
      return !!hit && hit.id !== exceptId;
    });
  }

  /** The suggestion itself when it is free, else with 2, 3... after it. */
  async freeUsername(wanted: string): Promise<string> {
    const base = wanted.slice(0, 36);
    if (!(await this.usernameTaken(base))) return base;
    for (let n = 2; n < 500; n++) {
      const candidate = `${base}${n}`;
      if (!(await this.usernameTaken(candidate))) return candidate;
    }
    return `${base.slice(0, 30)}${Date.now().toString(36)}`;
  }

  async usernameCheck(username: string): Promise<{ username: string; available: boolean; suggestion: string }> {
    const available = !(await this.usernameTaken(username));
    return { username, available, suggestion: available ? username : await this.freeUsername(username) };
  }

  // ─── Accounts ───

  list(auth: AuthContext): Promise<ClientAccountRow[]> {
    return this.prisma.run(auth, async (tx) => {
      const access = await clientWsAccessOf(tx, auth);
      const rows = await tx.clientAccount.findMany({ where: { tenantId: auth.tenantId, deletedAt: null, ...accountScope(access) }, orderBy: { createdAt: 'desc' }, take: 1000 });
      return accountRows(tx, auth.tenantId, rows, access);
    });
  }

  get(auth: AuthContext, id: string): Promise<ClientAccountRow> {
    return this.prisma.run(auth, async (tx) => {
      const access = await clientWsAccessOf(tx, auth);
      return (await accountRows(tx, auth.tenantId, [await visibleAccount(tx, auth, access, id)], access))[0]!;
    });
  }

  private async checkPeople(tx: TenantTx, tenantId: string, ids: string[] | undefined): Promise<string[] | undefined> {
    if (!ids) return undefined;
    const unique = [...new Set(ids)];
    if (!unique.length) return [];
    const found = await tx.membership.count({ where: { tenantId, status: 'ACTIVE', userId: { in: unique } } });
    if (found !== unique.length) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Team member not found.' });
    return unique;
  }

  private async checkCompany(tx: TenantTx, tenantId: string, companyId: string | null | undefined) {
    if (!companyId) return;
    const c = await tx.company.findFirst({ where: { tenantId, id: companyId, deletedAt: null }, select: { id: true } });
    if (!c) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Company not found.' });
  }

  async create(auth: AuthContext, input: z.output<typeof clientAccountInputSchema>, meta: RequestMeta): Promise<ClientCredentials> {
    const username = input.username ?? (await this.freeUsername(suggestClientUsername(input.brandName ?? input.companyName)));
    if (input.username && (await this.usernameTaken(username))) throw new ConflictException({ code: 'USERNAME_TAKEN', message: 'This username is already used. Pick another one.' });
    const password = input.password ?? generatePassword();
    const passwordHash = await this.passwords.hash(password);
    const out = await this.prisma.run(auth, async (tx) => {
      const access = await clientWsAccessOf(tx, auth);
      const assigned = (await this.checkPeople(tx, auth.tenantId, input.assignedUserIds)) ?? [];
      await this.checkCompany(tx, auth.tenantId, input.companyId);
      const row = await tx.clientAccount.create({
        data: {
          tenantId: auth.tenantId,
          companyName: input.companyName,
          brandName: input.brandName ?? null,
          contactName: input.contactName ?? null,
          designation: input.designation ?? null,
          email: input.email ?? null,
          phone: input.phone ?? null,
          website: input.website ?? null,
          industry: input.industry ?? null,
          address: input.address ?? null,
          internalNotes: input.internalNotes ?? null,
          companyId: input.companyId ?? null,
          username,
          usernameKey: username.toLowerCase(),
          passwordHash,
          passwordSetAt: new Date(),
          status: 'ACTIVE',
          expiresAt: input.expiresAt ? new Date(`${input.expiresAt}T23:59:59Z`) : null,
          assignedUserIds: assigned,
          hiddenSections: input.hiddenSections ?? [],
          createdById: auth.userId,
          updatedById: auth.userId,
        },
      });
      await this.log(tx, auth, 'client_workspace.account_created', row.id, { client: row.companyName, username }, meta);
      return (await accountRows(tx, auth.tenantId, [row], access))[0]!;
    });
    return { account: out, username, password, loginUrl: this.loginUrl() };
  }

  async update(auth: AuthContext, id: string, input: z.output<typeof clientAccountUpdateSchema>, meta: RequestMeta): Promise<ClientAccountRow> {
    if (input.username && (await this.usernameTaken(input.username, id))) throw new ConflictException({ code: 'USERNAME_TAKEN', message: 'This username is already used. Pick another one.' });
    return this.prisma.run(auth, async (tx) => {
      const access = await clientWsAccessOf(tx, auth);
      const a = await visibleAccount(tx, auth, access, id);
      assertOwnsAccount(access, a);
      const assigned = await this.checkPeople(tx, auth.tenantId, input.assignedUserIds);
      await this.checkCompany(tx, auth.tenantId, input.companyId);
      const data: Prisma.ClientAccountUncheckedUpdateInput = { updatedById: auth.userId };
      for (const k of ['companyName', 'brandName', 'contactName', 'designation', 'email', 'phone', 'website', 'industry', 'address', 'internalNotes', 'companyId', 'status'] as const) {
        if (input[k] !== undefined) (data as Record<string, unknown>)[k] = input[k];
      }
      if (assigned) data.assignedUserIds = assigned;
      if (input.hiddenSections) data.hiddenSections = input.hiddenSections;
      if (input.expiresAt !== undefined) data.expiresAt = input.expiresAt ? new Date(`${input.expiresAt}T23:59:59Z`) : null;
      if (input.username && input.username !== a.username) Object.assign(data, { username: input.username, usernameKey: input.username.toLowerCase() });
      if (input.status === 'ACTIVE') Object.assign(data, { failedLogins: 0, lockedUntil: null });
      const next = await tx.clientAccount.update({ where: { id: a.id }, data });
      // Switching access off, an expiry date in the past or a new username ends the client's sessions at once.
      const ends = input.status === 'DISABLED' || (next.expiresAt && next.expiresAt <= new Date()) || (input.username && input.username !== a.username);
      if (ends) await tx.clientSession.updateMany({ where: { tenantId: auth.tenantId, accountId: a.id, endedAt: null }, data: { endedAt: new Date() } });
      const action = input.status && input.status !== a.status ? (input.status === 'DISABLED' ? 'client_workspace.access_disabled' : 'client_workspace.access_enabled') : 'client_workspace.account_updated';
      await this.log(tx, auth, action, a.id, { client: next.companyName, fields: Object.keys(input) }, meta);
      return (await accountRows(tx, auth.tenantId, [next], access))[0]!;
    });
  }

  /** A new password (typed or generated), and optionally a new username; every session of the client ends. */
  async resetPassword(auth: AuthContext, id: string, input: z.output<typeof clientPasswordResetSchema>, meta: RequestMeta): Promise<ClientCredentials> {
    const password = input.password ?? generatePassword();
    const passwordHash = await this.passwords.hash(password);
    let username: string | null = null;
    if (input.regenerateUsername) {
      const current = await this.get(auth, id);
      username = await this.freeUsername(suggestClientUsername(current.brandName ?? current.companyName));
      if (username === current.username) username = null;
    }
    const account = await this.prisma.run(auth, async (tx) => {
      const access = await clientWsAccessOf(tx, auth);
      const a = await visibleAccount(tx, auth, access, id);
      assertOwnsAccount(access, a);
      const next = await tx.clientAccount.update({
        where: { id: a.id },
        data: { passwordHash, passwordSetAt: new Date(), failedLogins: 0, lockedUntil: null, resetTokenHash: null, resetExpiresAt: null, updatedById: auth.userId, ...(username ? { username, usernameKey: username } : {}) },
      });
      await tx.clientSession.updateMany({ where: { tenantId: auth.tenantId, accountId: a.id, endedAt: null }, data: { endedAt: new Date() } });
      await tx.clientPasswordLink.deleteMany({ where: { tenantId: auth.tenantId, accountId: a.id, openedAt: null } });
      await this.log(tx, auth, username ? 'client_workspace.credentials_regenerated' : 'client_workspace.password_reset', a.id, { client: next.companyName, ...(username ? { username } : {}) }, meta);
      return (await accountRows(tx, auth.tenantId, [next], access))[0]!;
    });
    return { account, username: account.username, password, loginUrl: this.loginUrl() };
  }

  /**
   * A new generated password delivered through a one-time link instead of in the clear: the password is sealed with
   * the secret box and shown once to whoever opens the link first, within 72 hours. The login details can be sent with
   * it by email, without the password.
   */
  async passwordLink(auth: AuthContext, id: string, email: boolean, meta: RequestMeta): Promise<ClientCredentials & { emailed: boolean }> {
    const password = generatePassword();
    const passwordHash = await this.passwords.hash(password);
    const token = newToken(auth.tenantId);
    const expiresAt = new Date(Date.now() + PASSWORD_LINK_HOURS * 3_600_000);
    const out = await this.prisma.run(auth, async (tx) => {
      const access = await clientWsAccessOf(tx, auth);
      const a = await visibleAccount(tx, auth, access, id);
      assertOwnsAccount(access, a);
      const next = await tx.clientAccount.update({ where: { id: a.id }, data: { passwordHash, passwordSetAt: new Date(), failedLogins: 0, lockedUntil: null, updatedById: auth.userId } });
      await tx.clientSession.updateMany({ where: { tenantId: auth.tenantId, accountId: a.id, endedAt: null }, data: { endedAt: new Date() } });
      await tx.clientPasswordLink.deleteMany({ where: { tenantId: auth.tenantId, accountId: a.id, openedAt: null } });
      await tx.clientPasswordLink.create({ data: { tenantId: auth.tenantId, accountId: a.id, tokenHash: sha256(token), passwordSealed: this.box.seal(password), expiresAt, createdById: auth.userId } });
      await this.log(tx, auth, 'client_workspace.password_link_created', a.id, { client: next.companyName, emailed: email && !!next.email }, meta);
      const org = await tx.orgProfile.findUnique({ where: { tenantId: auth.tenantId }, select: { brandName: true } });
      const tenant = await tx.tenant.findUnique({ where: { id: auth.tenantId }, select: { name: true } });
      return { account: (await accountRows(tx, auth.tenantId, [next], access))[0]!, to: next.email, contact: next.contactName, orgName: org?.brandName ?? tenant?.name ?? 'SampForce' };
    });
    const link = `${this.loginUrl()}/password?token=${encodeURIComponent(token)}`;
    let emailed = false;
    if (email && out.to && (await this.mailer.configuredFor(auth.tenantId))) {
      await this.mailer.send(
        {
          to: out.to,
          subject: `Your ${out.orgName} Client Workspace login`,
          text: `Hello${out.contact ? ` ${out.contact}` : ''},\n\n${out.orgName} has opened a Client Workspace for you.\n\nSign in at: ${this.loginUrl()}\nUsername: ${out.account.username}\n\nYour password is shown once at this link, valid for ${PASSWORD_LINK_HOURS} hours:\n${link}\n\nYour sign-ins and what you open in the workspace are recorded and visible to ${out.orgName}.`,
        },
        auth.tenantId,
      );
      emailed = true;
    }
    return { account: out.account, username: out.account.username, password: null, loginUrl: this.loginUrl(), passwordLink: link, passwordLinkExpiresAt: expiresAt.toISOString(), emailed };
  }

  endSessions(auth: AuthContext, id: string, meta: RequestMeta): Promise<{ ended: number }> {
    return this.prisma.run(auth, async (tx) => {
      const access = await clientWsAccessOf(tx, auth);
      const a = await visibleAccount(tx, auth, access, id);
      assertOwnsAccount(access, a);
      const { count } = await tx.clientSession.updateMany({ where: { tenantId: auth.tenantId, accountId: a.id, endedAt: null }, data: { endedAt: new Date() } });
      await tx.clientAccount.update({ where: { id: a.id }, data: { lastSeenAt: null, lastSection: null } });
      await this.log(tx, auth, 'client_workspace.sessions_ended', a.id, { client: a.companyName, ended: count }, meta);
      return { ended: count };
    });
  }

  /** Removes the login; the client's activity, comments and messages stay in the record under its name. */
  remove(auth: AuthContext, id: string, meta: RequestMeta): Promise<void> {
    return this.prisma.run(auth, async (tx) => {
      const access = await clientWsAccessOf(tx, auth);
      const a = await visibleAccount(tx, auth, access, id);
      assertOwnsAccount(access, a);
      // Managers need Delete on Administration; the person who created the login may always remove it.
      if (a.createdById !== auth.userId && !access.canDelete) throw new BadRequestException({ code: 'ACTION_NOT_GRANTED', message: 'Your workspace may not delete in My Organization. Ask the workspace above yours for Delete on Administration.' });
      await tx.clientSession.updateMany({ where: { tenantId: auth.tenantId, accountId: a.id, endedAt: null }, data: { endedAt: new Date() } });
      await tx.clientPasswordLink.deleteMany({ where: { tenantId: auth.tenantId, accountId: a.id } });
      await tx.clientAccount.update({ where: { id: a.id }, data: { deletedAt: new Date(), status: 'DISABLED', passwordHash: null, usernameKey: `deleted:${a.id}`, updatedById: auth.userId } });
      await this.log(tx, auth, 'client_workspace.account_deleted', a.id, { client: a.companyName, username: a.username }, meta);
    });
  }

  // ─── Dashboard ───

  overview(auth: AuthContext): Promise<ClientWorkspaceOverview> {
    return this.prisma.run(auth, async (tx) => {
      const access = await clientWsAccessOf(tx, auth);
      const accounts = await tx.clientAccount.findMany({ where: { tenantId: auth.tenantId, deletedAt: null, ...accountScope(access) }, select: { id: true, companyName: true, status: true, expiresAt: true, lastSeenAt: true, lastSection: true } });
      const ids = accounts.map((a) => a.id);
      const now = Date.now();
      const online = accounts
        .filter((a) => a.status === 'ACTIVE' && (!a.expiresAt || a.expiresAt.getTime() > now) && a.lastSeenAt && now - a.lastSeenAt.getTime() < ONLINE_MS)
        .map((a) => ({ id: a.id, companyName: a.companyName, viewing: (a.lastSection as ClientSection | null) ?? null, lastSeenAt: a.lastSeenAt!.toISOString() }));
      const since14 = new Date(now - 14 * DAY);
      const recentRows = ids.length ? await tx.clientActivity.findMany({ where: { tenantId: auth.tenantId, accountId: { in: ids }, createdAt: { gte: new Date(now - 30 * DAY) } }, orderBy: { createdAt: 'desc' }, take: 5000 }) : [];
      const days: ClientWorkspaceOverview['daily'] = [];
      for (let i = 13; i >= 0; i--) days.push({ day: new Date(now - i * DAY).toISOString().slice(0, 10), logins: 0, views: 0, downloads: 0 });
      const top = new Map<string, { id: string; title: string; downloads: number; views: number }>();
      let logins7d = 0;
      let downloads7d = 0;
      for (const r of recentRows) {
        const day = r.createdAt.toISOString().slice(0, 10);
        const d = days.find((x) => x.day === day);
        if (r.createdAt >= since14 && d) {
          if (r.type === 'login') d.logins++;
          if (r.type === 'document_view' || r.type === 'section_view') d.views++;
          if (r.type === 'document_download') d.downloads++;
        }
        if (now - r.createdAt.getTime() < 7 * DAY) {
          if (r.type === 'login') logins7d++;
          if (r.type === 'document_download') downloads7d++;
        }
        if ((r.type === 'document_download' || r.type === 'document_view') && r.subjectId) {
          const t = top.get(r.subjectId) ?? { id: r.subjectId, title: r.subjectTitle ?? '', downloads: 0, views: 0 };
          if (r.type === 'document_download') t.downloads++;
          else t.views++;
          top.set(r.subjectId, t);
        }
      }
      const people = await this.clientNames(tx, auth.tenantId, ids);
      const recent = await this.activityRows(tx, auth.tenantId, recentRows.slice(0, 25), people);
      const meetings = ids.length ? await tx.clientMeeting.findMany({ where: { tenantId: auth.tenantId, accountId: { in: ids }, status: { in: [...OPEN_MEETING_STATUSES] }, endAt: { gte: new Date() } }, orderBy: { startAt: 'asc' }, take: 50 }) : [];
      const upcoming: ClientMeetingRow[] = await meetingRows(tx, auth.tenantId, meetings);
      const storage = await tx.orgDocumentVersion.aggregate({ where: { tenantId: auth.tenantId }, _sum: { sizeBytes: true } });
      return {
        access: { manageAll: access.manageAll, canEditContent: access.canEditContent, canDelete: access.canDelete },
        loginUrl: this.loginUrl(),
        totals: {
          clients: accounts.length,
          active: accounts.filter((a) => a.status === 'ACTIVE' && (!a.expiresAt || a.expiresAt.getTime() > now)).length,
          online: online.length,
          logins7d,
          downloads7d,
          pendingComments: ids.length ? await tx.clientComment.count({ where: { tenantId: auth.tenantId, accountId: { in: ids }, status: 'PENDING', deletedAt: null } }) : 0,
          unreadMessages: ids.length ? await tx.clientMessage.count({ where: { tenantId: auth.tenantId, accountId: { in: ids }, fromClient: true, readAt: null } }) : 0,
          upcomingMeetings: meetings.filter((m) => m.status !== 'REQUESTED').length,
          requestedMeetings: meetings.filter((m) => m.status === 'REQUESTED').length,
        },
        online,
        recent,
        upcoming: upcoming.slice(0, 10),
        daily: days,
        topDocuments: [...top.values()].sort((a, b) => b.downloads - a.downloads || b.views - a.views).slice(0, 8),
        storageBytes: storage._sum.sizeBytes ?? 0,
        mailConfigured: await this.mailer.configuredFor(auth.tenantId),
      };
    });
  }

  // ─── Activity ───

  private async clientNames(tx: TenantTx, tenantId: string, ids: string[]) {
    const rows = ids.length ? await tx.clientAccount.findMany({ where: { tenantId, id: { in: [...new Set(ids)] } }, select: { id: true, companyName: true } }) : [];
    return new Map(rows.map((r) => [r.id, r]));
  }

  private async activityRows(tx: TenantTx, tenantId: string, rows: Awaited<ReturnType<TenantTx['clientActivity']['findMany']>>, clients?: Map<string, { id: string; companyName: string }>): Promise<ClientActivityRow[]> {
    const map = clients ?? (await this.clientNames(tx, tenantId, rows.map((r) => r.accountId)));
    return rows.map((r) => ({
      id: r.id,
      type: r.type as ClientActivityType,
      label: CLIENT_ACTIVITY_LABELS[r.type as ClientActivityType] ?? r.type,
      client: map.get(r.accountId) ?? { id: r.accountId, companyName: '' },
      subjectType: r.subjectType,
      subjectId: r.subjectId,
      subjectTitle: r.subjectTitle,
      detail: (r.detail ?? {}) as Record<string, unknown>,
      ip: r.ip,
      device: deviceOf(r.userAgent),
      createdAt: r.createdAt.toISOString(),
    }));
  }

  private async activityWhere(tx: TenantTx, auth: AuthContext, q: ClientActivityQuery): Promise<Prisma.ClientActivityWhereInput> {
    const access = await clientWsAccessOf(tx, auth);
    const where: Prisma.ClientActivityWhereInput = { tenantId: auth.tenantId };
    if (q.accountId) where.accountId = (await visibleAccount(tx, auth, access, q.accountId)).id;
    else if (!access.manageAll) {
      const mine = await tx.clientAccount.findMany({ where: { tenantId: auth.tenantId, ...accountScope(access) }, select: { id: true } });
      where.accountId = { in: mine.map((m) => m.id) };
    }
    if (q.type) where.type = q.type;
    const created: Prisma.DateTimeFilter = {};
    if (q.from) created.gte = new Date(`${q.from}T00:00:00Z`);
    if (q.to) created.lt = new Date(Date.parse(`${q.to}T00:00:00Z`) + DAY);
    if (q.before) created.lt = new Date(q.before);
    if (Object.keys(created).length) where.createdAt = created;
    if (q.q) where.subjectTitle = { contains: q.q, mode: 'insensitive' };
    return where;
  }

  activity(auth: AuthContext, q: ClientActivityQuery): Promise<ClientActivityRow[]> {
    return this.prisma.run(auth, async (tx) => {
      const rows = await tx.clientActivity.findMany({ where: await this.activityWhere(tx, auth, q), orderBy: { createdAt: 'desc' }, take: q.limit ?? 100 });
      return this.activityRows(tx, auth.tenantId, rows);
    });
  }

  exportActivity(auth: AuthContext, q: ClientActivityQuery, meta: RequestMeta): Promise<{ csv: string; rows: number }> {
    return this.prisma.run(auth, async (tx) => {
      const rows = await this.activityRows(tx, auth.tenantId, await tx.clientActivity.findMany({ where: await this.activityWhere(tx, auth, q), orderBy: { createdAt: 'desc' }, take: 50_000 }));
      const csv = toCsv(
        ['Time (UTC)', 'Client', 'Activity', 'About', 'Details', 'IP address', 'Device'],
        rows.map((r) => [r.createdAt.replace('T', ' ').slice(0, 19), r.client.companyName, r.label, r.subjectTitle ?? '', detailText(r.detail), r.ip ?? '', r.device ?? '']),
      );
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'client_workspace.activity_exported', entityType: ENTITY, entityId: auth.tenantId, metadata: { rows: rows.length, ...q }, meta });
      return { csv, rows: rows.length };
    });
  }

  /** The team members who can be assigned to clients. */
  team(auth: AuthContext): Promise<{ id: string; name: string; email: string }[]> {
    return this.prisma.run(auth, async (tx) => {
      const members = await tx.membership.findMany({ where: { tenantId: auth.tenantId, status: 'ACTIVE', user: { status: 'ACTIVE' } }, select: { userId: true } });
      const users = await tx.user.findMany({ where: { id: { in: members.map((m) => m.userId) } }, select: { id: true, name: true, email: true }, orderBy: { name: 'asc' } });
      return users;
    });
  }

  peopleNames(tx: TenantTx, ids: string[]) {
    return names(tx, ids);
  }
}

function detailText(d: Record<string, unknown>): string {
  return Object.entries(d)
    .filter(([, v]) => v !== null && v !== undefined && typeof v !== 'object')
    .map(([k, v]) => `${k}: ${String(v)}`)
    .join('; ');
}
