import { randomBytes } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { Prisma, TenantTx } from '@dealflow/database';
import type { InvitationCreated, InvitationRow } from '@dealflow/types';
import { AuditService } from '../audit/audit.service';
import { TokenService } from '../auth/token.service';
import { entitlementsFor, planLimit } from '../billing/entitlements';
import type { AuthContext, RequestMeta } from '../common/auth-context';
import { API_ENV, type ApiEnv } from '../common/env';
import { PrismaService } from '../common/prisma.service';
import { assertCanGrant } from './roles.service';

export const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
type InvitationWithRole = Prisma.InvitationGetPayload<{ include: { role: true } }>;

@Injectable()
export class InvitationsService {
  private readonly logger = new Logger(InvitationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  list(auth: AuthContext): Promise<InvitationRow[]> {
    return this.prisma.run(auth, async (tx) => {
      const rows = await tx.invitation.findMany({
        where: { tenantId: auth.tenantId },
        include: { role: true },
        orderBy: { createdAt: 'desc' },
        take: 200,
      });
      return rows.map(toRow);
    });
  }

  /**
   * Creates an invitation and returns its link once. Only the SHA-256 hash of the token is stored.
   * No email provider is configured yet, so nothing is sent: the inviter copies the link.
   */
  create(auth: AuthContext, input: { email: string; roleKey: string; workspaceNodeId?: string | null; name?: string; phone?: string }, meta: RequestMeta): Promise<InvitationCreated> {
    // Lower workspaces invite through their own workspaces' Invite option, which checks the hierarchy (ADR 0112).
    if (auth.workspaceNodeId) throw new ForbiddenException({ code: 'WORKSPACE_ADMIN_FORBIDDEN', message: 'Invite people from Settings > Workspaces, into a workspace below yours.' });
    return this.prisma.run(auth, (tx) => this.createIn(tx, auth, input, meta));
  }

  /** The same inside the caller's transaction (a new workspace and its invitation commit together, ADR 0071). */
  async createIn(tx: TenantTx, auth: AuthContext, input: { email: string; roleKey: string; workspaceNodeId?: string | null; name?: string; phone?: string }, meta: RequestMeta): Promise<InvitationCreated> {
    {
      // The Super Workspace is one person's (ADR 0112): every invitation goes into a Manager, HR or Executive Workspace.
      // (Handing a company's Super Workspace to someone new is the Console's job, which writes its own invitation.)
      const node = input.workspaceNodeId ? await tx.workspaceNode.findFirst({ where: { id: input.workspaceNodeId, tenantId: auth.tenantId }, select: { level: true } }) : null;
      if (!node || node.level === 'SUPER') {
        throw new ForbiddenException({ code: 'SUPER_WORKSPACE_ONE_PERSON', message: 'The Super Workspace belongs to one person. Invite people into a Manager, HR or Executive Workspace instead.' });
      }
      const role = await tx.role.findUnique({ where: { tenantId_key: { tenantId: auth.tenantId, key: input.roleKey } } });
      if (!role) throw new BadRequestException({ code: 'UNKNOWN_ROLE', message: 'That role does not exist.' });
      if (role.key === 'owner') {
        throw new ForbiddenException({ code: 'SUPER_WORKSPACE_ONE_PERSON', message: 'The Super Workspace belongs to one person. Invite people into a Manager, HR or Executive Workspace instead.' });
      }
      if (auth.roleKey !== 'owner') assertCanGrant(auth, role.permissions);
      const member = await tx.membership.findFirst({
        where: { tenantId: auth.tenantId, status: 'ACTIVE', user: { email: input.email } },
        select: { id: true },
      });
      if (member) throw new ConflictException({ code: 'ALREADY_MEMBER', message: 'That person is already a member of this workspace.' });
      await assertSeatAvailable(tx, auth.tenantId, input.email);

      // One email, one role (W5): a pending invitation into another workspace is not silently replaced.
      const pending = await tx.invitation.findFirst({ where: { tenantId: auth.tenantId, email: input.email, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } }, select: { workspaceNodeId: true } });
      if (pending && (pending.workspaceNodeId ?? null) !== (input.workspaceNodeId ?? null)) {
        throw new ConflictException({ code: 'EMAIL_INVITED', message: 'This email already has a pending invitation to another workspace. Withdraw that invitation first.' });
      }
      // A new invitation into the same workspace replaces the pending one (a fresh link).
      await tx.invitation.updateMany({
        where: { tenantId: auth.tenantId, email: input.email, acceptedAt: null, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      const token = randomBytes(32).toString('base64url');
      const row = await tx.invitation.create({
        data: {
          tenantId: auth.tenantId,
          email: input.email,
          roleId: role.id,
          tokenHash: TokenService.hashRefresh(token),
          invitedById: auth.userId,
          workspaceNodeId: input.workspaceNodeId ?? null,
          ...(input.name ? { name: input.name } : {}),
          ...(input.phone ? { phone: input.phone } : {}),
          expiresAt: new Date(Date.now() + INVITATION_TTL_MS),
        },
        include: { role: true },
      });
      await this.audit.record(tx, {
        tenantId: auth.tenantId, actorUserId: auth.userId, action: 'member.invited', entityType: 'invitation', entityId: row.id,
        metadata: { email: input.email, role: role.key, ...(input.workspaceNodeId ? { workspaceNodeId: input.workspaceNodeId } : {}) }, meta,
      });
      const origin = this.env.WEB_ORIGINS.split(',')[0]!.trim().replace(/\/$/, '');
      const inviteUrl = `${origin}/invite/${token}`;
      if (this.env.NODE_ENV !== 'production') this.logger.log({ email: input.email }, `Invitation link (dev only, not emailed): ${inviteUrl}`);
      return { ...toRow(row), inviteUrl, emailDelivery: 'not_configured' };
    }
  }

  revoke(auth: AuthContext, id: string, meta: RequestMeta): Promise<void> {
    return this.prisma.run(auth, async (tx) => {
      const { count } = await tx.invitation.updateMany({
        where: { id, tenantId: auth.tenantId, acceptedAt: null, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (count === 0) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Pending invitation not found.' });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'member.invitation_revoked', entityType: 'invitation', entityId: id, meta });
    });
  }
  /**
   * Deletes an invitation row for good, whatever its status (an accepted, revoked or expired one clutters the list; a
   * pending one's link stops working). Removing the person who accepted it is a separate step.
   */
  erase(auth: AuthContext, id: string, meta: RequestMeta): Promise<void> {
    return this.prisma.run(auth, async (tx) => {
      const row = await tx.invitation.findFirst({ where: { id, tenantId: auth.tenantId }, include: { role: true } });
      if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Invitation not found.' });
      if (row.role.key === 'owner' && auth.roleKey !== 'owner') {
        throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Only an owner can delete an invitation to the owner role.' });
      }
      await tx.invitation.deleteMany({ where: { id, tenantId: auth.tenantId } });
      await this.audit.record(tx, {
        tenantId: auth.tenantId, actorUserId: auth.userId, action: 'member.invitation_deleted', entityType: 'invitation', entityId: id,
        metadata: { email: row.email, role: row.role.key, status: toRow(row).status }, meta,
      });
    });
  }
}

/**
 * Enforces the seat limit (Free's user cap, or the seats paid for), counting active members plus
 * other pending invitations, so a workspace cannot exceed it by sending many invitations at once.
 */
export async function assertSeatAvailable(tx: TenantTx, tenantId: string, replacingEmail?: string): Promise<void> {
  const { seatLimit: limit, appliedPlan } = await entitlementsFor(tx, tenantId);
  if (limit === null) return;
  const [members, pending] = await Promise.all([
    tx.membership.count({ where: { tenantId, status: 'ACTIVE' } }),
    tx.invitation.count({
      where: { tenantId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() }, ...(replacingEmail ? { NOT: { email: replacingEmail } } : {}) },
    }),
  ]);
  if (members + pending >= limit) {
    throw planLimit(
      appliedPlan === 'free'
        ? `Your plan includes ${limit} users, counting pending invitations. Upgrade or revoke an invitation to invite someone else.`
        : `All ${limit} paid seats are in use, counting pending invitations. Add seats on the Billing page or revoke an invitation.`,
    );
  }
}

function toRow(r: InvitationWithRole): InvitationRow {
  const status = r.acceptedAt ? 'accepted' : r.revokedAt ? 'revoked' : r.expiresAt < new Date() ? 'expired' : 'pending';
  return {
    id: r.id,
    email: r.email,
    roleKey: r.role.key,
    roleName: r.role.name,
    expiresAt: r.expiresAt.toISOString(),
    createdAt: r.createdAt.toISOString(),
    status,
  };
}
