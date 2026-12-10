import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@dealflow/database';
import { applyUsageOverride, changeUsageOverride, type ConsoleClientUsage, type UsageLimitChange, parseUsageOverride, type PutUsageLimitsOverride, type UsageLimitsOverride } from '@dealflow/types';
import { AuditService } from '../audit/audit.service';
import { planDefinitions } from '../billing/entitlements';
import { PrismaService } from '../common/prisma.service';
import { UsageService } from '../usage/usage.service';
import type { OperatorContext } from './operator-auth';
import { OperatorService } from './operator.service';

const isEmpty = (o: UsageLimitsOverride | null | undefined) => !o || Object.values(o).every((p) => !p || Object.keys(p).length === 0);

/**
 * Usage limits from the Console (ADR 0140): a client's own limits over its plan's, and one workspace's limits on top
 * of the organisation's. Every change goes to the platform audit log with before and after, and to the client's log.
 */
@Injectable()
export class ConsoleUsageService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ops: OperatorService,
    private readonly audit: AuditService,
    private readonly usage: UsageService,
  ) {}

  async client(id: string): Promise<ConsoleClientUsage> {
    return this.prisma.run({ tenantId: id }, async (tx) => {
      const sub = await tx.subscription.findFirst({ where: { tenantId: id, tenant: { deletedAt: null } }, select: { planCode: true, usageLimits: true } });
      if (!sub) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Client not found.' });
      const [defs, plan, nodes, counts] = await Promise.all([
        planDefinitions(tx),
        tx.plan.findUnique({ where: { code: sub.planCode }, select: { name: true } }),
        tx.workspaceNode.findMany({ where: { tenantId: id, archivedAt: null }, select: { id: true, name: true, level: true, parentId: true, usageLimits: true }, orderBy: { createdAt: 'asc' } }),
        this.usage.organisationUsage(tx, id),
      ]);
      const planUsage = defs[sub.planCode]?.usage ?? {};
      const override = isEmpty(parseUsageOverride(sub.usageLimits)) ? null : parseUsageOverride(sub.usageLimits);
      return {
        tenantId: id,
        planCode: sub.planCode,
        planName: plan?.name ?? sub.planCode,
        timeZone: counts.timeZone,
        planUsage,
        override,
        effective: applyUsageOverride(planUsage, override),
        used: counts.byScope.get('org') ?? {},
        workspaces: nodes.map((n) => {
          const o = parseUsageOverride(n.usageLimits);
          return { id: n.id, name: n.name, level: n.level as 'SUPER' | 'MANAGER' | 'EXECUTIVE', parentId: n.parentId, override: isEmpty(o) ? null : o, used: counts.byScope.get(n.id) ?? {} };
        }),
      };
    });
  }

  async setClient(op: OperatorContext, id: string, input: PutUsageLimitsOverride, ip: string | null): Promise<ConsoleClientUsage> {
    const before = await this.client(id);
    const next = isEmpty(input.override) ? null : input.override;
    await this.prisma.run({ tenantId: id }, async (tx) => {
      await tx.subscription.update({ where: { tenantId: id }, data: { usageLimits: next === null ? null : (next as Prisma.InputJsonValue) } });
      await this.audit.record(tx, {
        tenantId: id, actorUserId: null, actorType: 'PLATFORM_ADMIN', action: 'security.usage_limits_changed', entityType: 'tenant', entityId: id,
        metadata: { operator: op.email, reason: input.reason, override: next },
      });
    });
    await this.ops.log(op.id, 'tenant.usage_limits_changed', id, { reason: input.reason, from: before.override, to: next }, ip);
    return this.client(id);
  }

  /**
   * Changes some of a client's limits and keeps the rest (Billing's "Apply" on a limit request): a number, null for no
   * limit, or 'plan' to go back to the plan's. Audited like any Console change.
   */
  async setClientUsageLimits(op: OperatorContext, id: string, changes: UsageLimitChange[], reason: string, ip: string | null): Promise<ConsoleClientUsage> {
    const before = await this.client(id);
    return this.setClient(op, id, { override: changeUsageOverride(before.override, changes), reason }, ip);
  }

  async setWorkspace(op: OperatorContext, id: string, nodeId: string, input: PutUsageLimitsOverride, ip: string | null): Promise<ConsoleClientUsage> {
    const before = await this.client(id);
    const node = before.workspaces.find((w) => w.id === nodeId);
    if (!node) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Workspace not found.' });
    if (node.level === 'SUPER') throw new BadRequestException({ code: 'INVALID_SETTING', message: 'The Super Workspace has the client’s limits. Change those instead.' });
    const next = isEmpty(input.override) ? null : input.override;
    await this.prisma.run({ tenantId: id }, async (tx) => {
      await tx.workspaceNode.update({ where: { id: nodeId }, data: { usageLimits: next === null ? null : (next as Prisma.InputJsonValue) } });
      await this.audit.record(tx, {
        tenantId: id, actorUserId: null, actorType: 'PLATFORM_ADMIN', action: 'security.usage_limits_changed', entityType: 'workspace', entityId: nodeId,
        metadata: { operator: op.email, reason: input.reason, workspace: node.name, override: next },
      });
    });
    await this.ops.log(op.id, 'workspace.usage_limits_changed', id, { reason: input.reason, workspace: node.name, from: node.override, to: next }, ip);
    return this.client(id);
  }
}
