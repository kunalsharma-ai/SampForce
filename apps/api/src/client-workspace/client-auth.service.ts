import { BadRequestException, ForbiddenException, Inject, Injectable, Logger, NotFoundException, UnauthorizedException } from '@nestjs/common';
import type { TenantTx } from '@dealflow/database';
import { AuditService } from '../audit/audit.service';
import { PasswordService } from '../auth/password.service';
import type { RequestMeta } from '../common/auth-context';
import { SECRET_BOX, type SecretBox } from '../common/crypto';
import { API_ENV, type ApiEnv } from '../common/env';
import { PrismaService } from '../common/prisma.service';
import { MailerService } from '../mail/mailer.service';
import { ClientNotifier } from './client-notifier.service';
import { type AccountRecord, IDLE_HOURS, LOCK_MINUTES, MAX_FAILED, newToken, RESET_MINUTES, SESSION_DAYS, sha256, stateOf, tenantOfToken } from './client-shared';

export interface ClientContext {
  tenantId: string;
  sessionId: string;
  account: AccountRecord;
  meta?: RequestMeta;
}

const INVALID = { code: 'INVALID_CREDENTIALS', message: 'That username and password do not match.' };

/**
 * Sign-in for clients (ADR 0134). Clients are not members: their own table, their own session cookie scoped to the
 * Client Workspace API, and no route of the CRM accepts them. Passwords are argon2 hashes; tokens are stored as
 * SHA-256 hashes and start with the organisation's id so they are looked up inside that organisation only.
 */
@Injectable()
export class ClientAuthService {
  private readonly log = new Logger(ClientAuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly audit: AuditService,
    private readonly mailer: MailerService,
    private readonly notifier: ClientNotifier,
    @Inject(SECRET_BOX) private readonly box: SecretBox,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  private loginUrl(): string {
    return `${this.env.PUBLIC_WEB_URL.replace(/\/+$/, '')}/client-workspace`;
  }

  /** The organisation a username belongs to, found before anything else is known. */
  private tenantOfUsername(usernameKey: string): Promise<string | null> {
    return this.prisma.run({ lookup: { ClientAccount: { usernameKey } } }, async (tx) => (await tx.clientAccount.findFirst({ where: { usernameKey, deletedAt: null }, select: { tenantId: true } }))?.tenantId ?? null);
  }

  record(tx: TenantTx, ctx: { tenantId: string; account: { id: string }; sessionId?: string | null; meta?: RequestMeta }, type: string, subject: { type?: string; id?: string | null; title?: string | null } = {}, detail: Record<string, unknown> = {}): Promise<unknown> {
    return tx.clientActivity.create({
      data: {
        tenantId: ctx.tenantId,
        accountId: ctx.account.id,
        sessionId: ctx.sessionId ?? null,
        type,
        subjectType: subject.type ?? null,
        subjectId: subject.id ?? null,
        subjectTitle: subject.title?.slice(0, 300) ?? null,
        detail: detail as object,
        ip: ctx.meta?.ipAddress ?? null,
        userAgent: ctx.meta?.userAgent?.slice(0, 300) ?? null,
      },
    });
  }

  async login(username: string, password: string, meta: RequestMeta): Promise<{ token: string }> {
    const key = username.trim().toLowerCase();
    const tenantId = await this.tenantOfUsername(key);
    if (!tenantId) {
      await this.passwords.verify(null, password);
      throw new UnauthorizedException(INVALID);
    }
    const out = await this.prisma.run({ tenantId }, async (tx) => {
      const a = await tx.clientAccount.findFirst({ where: { tenantId, usernameKey: key, deletedAt: null } });
      if (!a) return { kind: 'failed' as const, account: null };
      if (a.lockedUntil && a.lockedUntil > new Date()) return { kind: 'locked' as const };
      const ok = await this.passwords.verify(a.passwordHash, password);
      if (!ok) return { kind: 'failed' as const, account: a };
      // Only someone with the right password learns that the access is off or has ended.
      const state = stateOf(a);
      if (state === 'disabled') return { kind: 'disabled' as const };
      if (state === 'expired') return { kind: 'expired' as const };
      const token = newToken(tenantId);
      const session = await tx.clientSession.create({ data: { tenantId, accountId: a.id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + SESSION_DAYS * 86_400_000), ip: meta.ipAddress, userAgent: meta.userAgent?.slice(0, 300) ?? null } });
      await tx.clientAccount.update({ where: { id: a.id }, data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date(), lastSeenAt: new Date(), lastSection: 'overview', loginCount: { increment: 1 } } });
      await this.record(tx, { tenantId, account: a, sessionId: session.id, meta }, 'login');
      await this.notifier.notify(tx, tenantId, a, 'login', { title: `${a.companyName} signed in to the Client Workspace`, link: `/app/client-workspace?client=${a.id}`, eventId: `client-login:${session.id}` });
      return { kind: 'ok' as const, token };
    });
    if (out.kind === 'ok') return { token: out.token };
    if (out.kind === 'locked') throw new UnauthorizedException({ code: 'ACCOUNT_LOCKED', message: 'Too many attempts. Try again in 15 minutes or ask for a new password.' });
    if (out.kind === 'disabled') throw new ForbiddenException({ code: 'ACCESS_DISABLED', message: 'Your access to this Client Workspace is switched off. Contact the team that invited you.' });
    if (out.kind === 'expired') throw new ForbiddenException({ code: 'ACCESS_EXPIRED', message: 'Your access to this Client Workspace has ended. Contact the team that invited you.' });
    if (out.account) await this.countFailure(tenantId, out.account.id, meta);
    throw new UnauthorizedException(INVALID);
  }

  /** Counted in its own transaction, so the refusal cannot roll it back. */
  private async countFailure(tenantId: string, accountId: string, meta: RequestMeta): Promise<void> {
    await this.prisma.run({ tenantId }, async (tx) => {
      const a = await tx.clientAccount.update({ where: { id: accountId }, data: { failedLogins: { increment: 1 } } });
      await this.record(tx, { tenantId, account: a, meta }, 'login_failed', {}, { attempt: a.failedLogins });
      if (a.failedLogins >= MAX_FAILED) await tx.clientAccount.update({ where: { id: a.id }, data: { lockedUntil: new Date(Date.now() + LOCK_MINUTES * 60_000), failedLogins: 0 } });
    });
  }

  /** Resolves the session cookie: the session must be live and the account still active. */
  async session(token: string | undefined, meta?: RequestMeta): Promise<ClientContext> {
    const tenantId = tenantOfToken(token);
    const gone = () => new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Your session ended. Sign in again.' });
    if (!token || !tenantId) throw gone();
    const ctx = await this.prisma.run({ tenantId }, async (tx) => {
      const s = await tx.clientSession.findFirst({ where: { tenantId, tokenHash: sha256(token), endedAt: null, expiresAt: { gt: new Date() } } });
      if (!s || Date.now() - s.lastSeenAt.getTime() > IDLE_HOURS * 3_600_000) return null;
      const a = await tx.clientAccount.findFirst({ where: { tenantId, id: s.accountId, deletedAt: null } });
      if (!a || stateOf(a) === 'disabled' || stateOf(a) === 'expired') return null;
      if (Date.now() - s.lastSeenAt.getTime() > 60_000) await tx.clientSession.update({ where: { id: s.id }, data: { lastSeenAt: new Date() } });
      return { tenantId, sessionId: s.id, account: a, meta };
    });
    if (!ctx) throw gone();
    return ctx;
  }

  async logout(token: string | undefined, meta: RequestMeta): Promise<void> {
    const tenantId = tenantOfToken(token);
    if (!token || !tenantId) return;
    await this.prisma.run({ tenantId }, async (tx) => {
      const s = await tx.clientSession.findFirst({ where: { tenantId, tokenHash: sha256(token), endedAt: null } });
      if (!s) return;
      await tx.clientSession.update({ where: { id: s.id }, data: { endedAt: new Date() } });
      await tx.clientAccount.update({ where: { id: s.accountId }, data: { lastSeenAt: null, lastSection: null } });
      await this.record(tx, { tenantId, account: { id: s.accountId }, sessionId: s.id, meta }, 'logout');
    });
  }

  /**
   * Always answers the same way. With an email on the account and SampForce's mail set up, the client gets a reset
   * link; either way the team is told, so they can send a new password by hand.
   */
  async forgot(username: string, meta: RequestMeta): Promise<void> {
    const key = username.trim().toLowerCase();
    const tenantId = await this.tenantOfUsername(key);
    if (!tenantId) return;
    const out = await this.prisma.run({ tenantId }, async (tx) => {
      const a = await tx.clientAccount.findFirst({ where: { tenantId, usernameKey: key, deletedAt: null } });
      if (!a || stateOf(a) === 'disabled' || stateOf(a) === 'expired') return null;
      await this.record(tx, { tenantId, account: a, meta }, 'password_reset_requested');
      await this.notifier.notify(tx, tenantId, a, 'password_reset', { title: `${a.companyName} asked for a new Client Workspace password`, body: a.email ? 'A reset link was emailed to them if SampForce email is set up. You can also set a new password from their client card.' : 'They have no email on file: set a new password from their client card and send it to them.', link: `/app/client-workspace?client=${a.id}`, actionRequired: !a.email, priority: 'HIGH' });
      if (!a.email) return null;
      const token = newToken(tenantId);
      await tx.clientAccount.update({ where: { id: a.id }, data: { resetTokenHash: sha256(token), resetExpiresAt: new Date(Date.now() + RESET_MINUTES * 60_000) } });
      const org = await tx.orgProfile.findUnique({ where: { tenantId }, select: { brandName: true } });
      return { to: a.email, name: a.contactName ?? a.companyName, token, org: org?.brandName ?? 'SampForce' };
    });
    if (!out || !(await this.mailer.configuredFor(tenantId))) return;
    await this.mailer
      .send({ to: out.to, subject: `Reset your ${out.org} Client Workspace password`, text: `Hello ${out.name},\n\nUse this link within ${RESET_MINUTES} minutes to choose a new password:\n${this.loginUrl()}/reset?token=${encodeURIComponent(out.token)}\n\nIf you did not ask for this, you can ignore this email.` }, tenantId)
      .catch((err: Error) => this.log.warn({ err: err.message }, 'client reset email not sent'));
  }

  async reset(token: string, password: string, meta: RequestMeta): Promise<void> {
    const tenantId = tenantOfToken(token);
    const bad = new BadRequestException({ code: 'INVALID_TOKEN', message: 'This reset link is not valid or has expired. Ask for a new one.' });
    if (!tenantId) throw bad;
    await this.prisma.run({ tenantId }, async (tx) => {
      const a = await tx.clientAccount.findFirst({ where: { tenantId, resetTokenHash: sha256(token), resetExpiresAt: { gt: new Date() }, deletedAt: null } });
      if (!a || stateOf(a) === 'disabled' || stateOf(a) === 'expired') throw bad;
      await tx.clientAccount.update({ where: { id: a.id }, data: { passwordHash: await this.passwords.hash(password), passwordSetAt: new Date(), resetTokenHash: null, resetExpiresAt: null, failedLogins: 0, lockedUntil: null } });
      await tx.clientSession.updateMany({ where: { tenantId, accountId: a.id, endedAt: null }, data: { endedAt: new Date() } });
      await this.record(tx, { tenantId, account: a, meta }, 'password_changed', {}, { via: 'reset link' });
    });
  }

  /** The one-time password link: shows the username and password once, then the link is spent. */
  async openPasswordLink(token: string, meta: RequestMeta): Promise<{ username: string; password: string; organization: string; loginUrl: string }> {
    const tenantId = tenantOfToken(token);
    const bad = new NotFoundException({ code: 'LINK_EXPIRED', message: 'This password link was already opened or has expired. Ask the team that invited you for a new one.' });
    if (!tenantId) throw bad;
    return this.prisma.run({ tenantId }, async (tx) => {
      const link = await tx.clientPasswordLink.findFirst({ where: { tenantId, tokenHash: sha256(token) } });
      if (!link || link.openedAt || !link.passwordSealed || link.expiresAt <= new Date()) throw bad;
      const a = await tx.clientAccount.findFirst({ where: { tenantId, id: link.accountId, deletedAt: null } });
      if (!a) throw bad;
      // Claimed with a conditional update, so two clicks at once cannot both see it.
      const { count } = await tx.clientPasswordLink.updateMany({ where: { id: link.id, openedAt: null }, data: { openedAt: new Date(), passwordSealed: null } });
      if (!count) throw bad;
      await this.record(tx, { tenantId, account: a, meta }, 'password_link_opened');
      const org = await tx.orgProfile.findUnique({ where: { tenantId }, select: { brandName: true } });
      return { username: a.username, password: this.box.open(link.passwordSealed), organization: org?.brandName ?? 'SampForce', loginUrl: this.loginUrl() };
    });
  }

  async changePassword(ctx: ClientContext, current: string, password: string): Promise<void> {
    if (!(await this.passwords.verify(ctx.account.passwordHash, current))) throw new BadRequestException({ code: 'INVALID_CREDENTIALS', message: 'Your current password is not right.' });
    await this.prisma.run({ tenantId: ctx.tenantId }, async (tx) => {
      await tx.clientAccount.update({ where: { id: ctx.account.id }, data: { passwordHash: await this.passwords.hash(password), passwordSetAt: new Date() } });
      // Other sessions end; this one stays.
      await tx.clientSession.updateMany({ where: { tenantId: ctx.tenantId, accountId: ctx.account.id, endedAt: null, id: { not: ctx.sessionId } }, data: { endedAt: new Date() } });
      await this.record(tx, ctx, 'password_changed');
      await this.audit.record(tx, { tenantId: ctx.tenantId, actorUserId: null, actorType: 'SYSTEM', action: 'client_workspace.client_changed_password', entityType: 'client_account', entityId: ctx.account.id, metadata: { client: ctx.account.companyName } });
    });
  }
}
