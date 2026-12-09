import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@dealflow/database';
import {
  buildTestRequest,
  type ClientIntegrationAccess,
  clientIntegrationAccessSchema,
  type ConsoleClientIntegrationRow,
  type ConsoleIntegrationClientRow,
  type ConsoleConnectionRow,
  type ConsoleIntegrationActivityRow,
  type ConsoleIntegrationRow,
  type ConsoleIntegrationTypeInput,
  consolePermission,
  integrationAvailability,
  type IntegrationLimitsInput,
  type IntegrationPermissionInput,
  IntegrationTemplateError,
  LIVE_ORG_INTEGRATION_STATUSES,
  offeredByDefault,
  ORG_INTEGRATION_STATUS_TO_STATE,
  plansIncluding,
  type z,
} from '@dealflow/types';
import { entitlementsFor, planDefinitions } from '../billing/entitlements';
import { PrismaService } from '../common/prisma.service';
import { accessOf, CONSOLE_KEY_PREFIX, connectedKeys, consoleEntry, loadCatalogue } from '../org-integrations/catalogue';
import type { OperatorContext } from './operator-auth';
import { writePlatformAudit } from './platform-audit';
import { recordSubscriptionChange } from './subscription-events';

const bad = (message: string) => new BadRequestException({ code: 'VALIDATION_FAILED', message });
const STATE = ORG_INTEGRATION_STATUS_TO_STATE;
const ACTIVE = [...LIVE_ORG_INTEGRATION_STATUSES];
const EVENT_ACTION: Record<string, string> = {
  connecting: 'Connection started',
  connected: 'Connected',
  activated: 'Connected',
  reconnected: 'Reconnected',
  updated: 'Settings changed',
  tested: 'Tested',
  test_failed: 'Test failed',
  connect_failed: 'Connection failed',
  disconnected: 'Disconnected',
  prepared: 'Prepared',
};
const CONSOLE_ACTION: Record<string, string> = {
  'integration.permission_changed': 'Permission changed',
  'integration.limits_changed': 'Limits changed',
  'integration.catalogue_changed': 'Permission changed',
  'integration.type_created': 'Integration added to the catalogue',
  'integration.type_changed': 'Integration changed',
  'integration.type_deleted': 'Integration removed from the catalogue',
  'integration.client_access_changed': 'Company choice changed',
};

const slug = (name: string) => name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'connection';

/**
 * The Console's side of API & Integrations (ADR 0104, simplified by ADR 0105): the catalogue, which plans include
 * each entry (the permission), limits kept apart from it, company overrides, connection types the Console adds, and a
 * read-only view of every client's connections and their audit log. The Console grants; it never connects, never
 * sees keys or tokens, and has no route that adds keys, tests or switches a client's connection on (Kunal, 2026-11-30).
 */
@Injectable()
export class ConsoleIntegrationsService {
  constructor(private readonly prisma: PrismaService) {}

  private audit(op: OperatorContext, action: string, target: { type: string; id: string; label: string | null }, extra: { tenantId?: string; before?: unknown; after?: unknown; metadata?: Record<string, unknown>; ip: string | null }): Promise<void> {
    return writePlatformAudit(this.prisma, { operatorId: op.id, action, tenantId: extra.tenantId ?? null, target, before: extra.before, after: extra.after, metadata: extra.metadata ?? {}, ip: extra.ip });
  }

  private async planCodes(): Promise<string[]> {
    return Object.keys(await this.prisma.run({ system: true }, (tx) => planDefinitions(tx)));
  }

  async catalogue(): Promise<ConsoleIntegrationRow[]> {
    const cat = await this.prisma.run({ system: true }, (tx) => loadCatalogue(tx));
    const plans = await this.planCodes();
    const [rows, access, stored] = await Promise.all([
      this.prisma.run({ operatorScan: true }, (tx) => tx.orgIntegration.findMany({ where: { status: { in: ACTIVE } }, select: { key: true, tenantId: true } })),
      this.prisma.run({ operatorScan: true }, (tx) => tx.tenantIntegrationAccess.findMany({ where: { mode: { in: ['allow', 'block'] } }, select: { key: true, mode: true } })),
      this.prisma.run({ system: true }, (tx) => tx.platformIntegration.findMany({ select: { key: true, updatedAt: true } })),
    ]);
    return cat.entries.map((e) => {
      const mine = rows.filter((r) => r.key === e.key);
      const settings = cat.settings(e.key);
      const over = access.filter((a) => a.key === e.key);
      return {
        ...e,
        settings,
        permission: consolePermission(e, settings, plans),
        plansIncluded: plansIncluding(e, settings, plans),
        clients: new Set(mine.map((r) => r.tenantId)).size,
        connections: mine.length,
        overrides: { allowed: over.filter((a) => a.mode === 'allow').length, blocked: over.filter((a) => a.mode === 'block').length },
        updatedAt: stored.find((r) => r.key === e.key)?.updatedAt.toISOString() ?? null,
        offeredByDefault: offeredByDefault(e.key),
      };
    });
  }

  private async entryOrThrow(key: string) {
    const cat = await this.prisma.run({ system: true }, (tx) => loadCatalogue(tx));
    const e = cat.byKey.get(key);
    if (!e) throw new NotFoundException({ code: 'NOT_FOUND', message: 'There is no such integration.' });
    return { cat, entry: e };
  }

  private async row(key: string): Promise<ConsoleIntegrationRow> {
    return (await this.catalogue()).find((r) => r.key === key)!;
  }

  /** Writes part of an entry's settings, keeping the rest. */
  private async store(op: OperatorContext, key: string, patch: Partial<Prisma.PlatformIntegrationCreateInput>): Promise<void> {
    await this.prisma.run({ system: true }, (tx) => tx.platformIntegration.upsert({ where: { key }, create: { key, plans: [], ...patch, updatedById: op.id }, update: { ...patch, updatedById: op.id } }));
  }

  /**
   * The permission, and nothing else (Kunal, 2026-11-30): is the integration on, and which plans include it. The
   * company's connection, its keys and the limits are not asked here.
   */
  async savePermission(op: OperatorContext, key: string, input: IntegrationPermissionInput, ip: string | null): Promise<ConsoleIntegrationRow> {
    const { cat, entry } = await this.entryOrThrow(key);
    if (entry.status === 'coming_soon' && input.enabled) throw bad(`${entry.name} is coming soon and cannot be offered yet.`);
    if (input.plans) {
      const known = await this.planCodes();
      const unknown = input.plans.filter((p) => !known.includes(p));
      if (unknown.length) throw bad(`Unknown plan: ${unknown.join(', ')}.`);
    }
    const before = cat.settings(key);
    await this.store(op, key, { enabled: input.enabled, plans: input.plans ?? [], plansSet: input.plans !== null, addOn: false });
    await this.audit(op, 'integration.permission_changed', { type: 'integration', id: key, label: entry.name }, { before: { enabled: before.enabled, plans: before.plans }, after: input, ip });
    return this.row(key);
  }

  /** One click in the plan matrix: include the integration in one plan, or take it out. */
  async togglePlan(op: OperatorContext, key: string, plan: string, included: boolean, ip: string | null): Promise<ConsoleIntegrationRow> {
    const { cat, entry } = await this.entryOrThrow(key);
    const plans = await this.planCodes();
    if (!plans.includes(plan)) throw bad(`Unknown plan: ${plan}.`);
    const now = plansIncluding({ ...entry, status: entry.status === 'coming_soon' ? 'connect' : entry.status }, { ...cat.settings(key), enabled: true }, plans);
    const next = included ? [...new Set([...now, plan])] : now.filter((p) => p !== plan);
    return this.savePermission(op, key, { enabled: cat.settings(key).enabled || included, plans: plans.filter((p) => next.includes(p)) }, ip);
  }

  /** Limits, set apart from the permission: for every plan and per plan. */
  async saveLimits(op: OperatorContext, key: string, input: IntegrationLimitsInput, ip: string | null): Promise<ConsoleIntegrationRow> {
    const { cat, entry } = await this.entryOrThrow(key);
    const known = await this.planCodes();
    const unknown = Object.keys(input.planLimits).filter((p) => !known.includes(p));
    if (unknown.length) throw bad(`Unknown plan: ${unknown.join(', ')}.`);
    const planLimits = Object.fromEntries(Object.entries(input.planLimits).filter(([, l]) => l.maxConnections !== null || l.monthlyCalls !== null));
    const before = cat.settings(key);
    await this.store(op, key, { maxConnections: input.maxConnections, monthlyCalls: input.monthlyCalls, planLimits });
    await this.audit(op, 'integration.limits_changed', { type: 'integration', id: key, label: entry.name }, { before: { maxConnections: before.maxConnections, monthlyCalls: before.monthlyCalls, planLimits: before.planLimits }, after: { ...input, planLimits }, ip });
    return this.row(key);
  }

  /** Checks a connection type the Console writes: its address and test must build from its own fields. */
  private checkType(input: ConsoleIntegrationTypeInput): void {
    const keys = input.fields.map((f) => f.key);
    if (new Set(keys).size !== keys.length) throw bad('Each field needs its own key.');
    const known = new Set(keys);
    const used = [input.baseUrl, input.test?.path ?? '', ...(input.auth.type === 'none' ? [] : Object.values(input.auth))].flatMap((s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!));
    const missing = used.filter((u) => !known.has(u));
    if (missing.length) throw bad(`These placeholders have no field: ${[...new Set(missing)].join(', ')}.`);
    const sample = Object.fromEntries(input.fields.map((f) => [f.key, f.kind === 'url' ? 'https://example.com' : f.options?.[0] ?? 'sample']));
    try {
      const req = buildTestRequest(consoleEntry('console_check', input), sample);
      if (!req && input.test) throw bad('The test could not be built.');
      // https in production: the request goes through workspaceFetch, which refuses plain http to public servers.
      if (req && !/^https?:$/.test(new URL(req.url).protocol)) throw bad('The address must start with https://.');
    } catch (err) {
      if (err instanceof IntegrationTemplateError) throw bad(err.message);
      if (err instanceof TypeError) throw bad('The API address is not a valid address.');
      throw err;
    }
  }

  async createType(op: OperatorContext, input: ConsoleIntegrationTypeInput, ip: string | null): Promise<ConsoleIntegrationRow> {
    this.checkType(input);
    const cat = await this.prisma.run({ system: true }, (tx) => loadCatalogue(tx));
    let key = `${CONSOLE_KEY_PREFIX}${slug(input.name)}`;
    for (let i = 2; cat.byKey.has(key); i++) key = `${CONSOLE_KEY_PREFIX}${slug(input.name)}_${i}`;
    await this.prisma.run({ system: true }, (tx) => tx.platformIntegration.create({ data: { key, definition: input as unknown as Prisma.InputJsonValue, updatedById: op.id, plans: [] } }));
    await this.audit(op, 'integration.type_created', { type: 'integration', id: key, label: input.name }, { after: input, ip });
    return this.row(key);
  }

  async updateType(op: OperatorContext, key: string, input: ConsoleIntegrationTypeInput, ip: string | null): Promise<ConsoleIntegrationRow> {
    if (!key.startsWith(CONSOLE_KEY_PREFIX)) throw bad('Shipped integrations cannot be redefined; change their availability instead.');
    const { entry } = await this.entryOrThrow(key);
    this.checkType(input);
    await this.prisma.run({ system: true }, (tx) => tx.platformIntegration.update({ where: { key }, data: { definition: input as unknown as Prisma.InputJsonValue, updatedById: op.id } }));
    await this.audit(op, 'integration.type_changed', { type: 'integration', id: key, label: input.name }, { before: { name: entry.name }, after: input, ip });
    return this.row(key);
  }

  async deleteType(op: OperatorContext, key: string, ip: string | null): Promise<void> {
    if (!key.startsWith(CONSOLE_KEY_PREFIX)) throw bad('Shipped integrations cannot be deleted; switch them off instead.');
    const { entry } = await this.entryOrThrow(key);
    const used = await this.prisma.run({ operatorScan: true }, (tx) => tx.orgIntegration.count({ where: { key, status: { in: ACTIVE } } }));
    if (used) throw new ConflictException({ code: 'IN_USE', message: `Client connections using ${entry.name}: ${used}. Switch it off instead; clients disconnect their own connections.` });
    await this.prisma.run({ system: true }, (tx) => tx.platformIntegration.delete({ where: { key } }));
    await this.audit(op, 'integration.type_deleted', { type: 'integration', id: key, label: entry.name }, { ip });
  }

  // ───── One client ─────

  private async client(tenantId: string): Promise<{ name: string }> {
    const t = await this.prisma.run({ system: true }, (tx) => tx.tenant.findFirst({ where: { id: tenantId, deletedAt: null }, select: { name: true } }));
    if (!t) throw new NotFoundException({ code: 'NOT_FOUND', message: 'There is no such client.' });
    return t;
  }

  async clientIntegrations(tenantId: string): Promise<ConsoleClientIntegrationRow[]> {
    await this.client(tenantId);
    return this.prisma.run({ tenantId }, async (tx) => {
      const [cat, sub, ent, access, conns, live] = await Promise.all([
        loadCatalogue(tx),
        tx.subscription.findUnique({ where: { tenantId }, select: { planCode: true } }),
        entitlementsFor(tx, tenantId),
        tx.tenantIntegrationAccess.findMany({ where: { tenantId } }),
        // Status and metadata only: never credentials or a client's own settings.
        tx.orgIntegration.findMany({ where: { tenantId }, select: { id: true, key: true, label: true, status: true, account: true, createdById: true, lastTestedAt: true, createdAt: true, updatedAt: true }, orderBy: { createdAt: 'asc' } }),
        connectedKeys(tx, tenantId),
      ]);
      const people = await tx.user.findMany({ where: { id: { in: [...new Set(conns.map((c) => c.createdById).filter((x): x is string => !!x))] } }, select: { id: true, name: true } });
      const features = new Set(ent.features);
      return cat.entries.map((e) => {
        const a = accessOf(access.find((x) => x.key === e.key));
        return {
          key: e.key,
          name: e.name,
          category: e.category,
          status: e.status,
          availability: integrationAvailability(e, cat.settings(e.key), a, sub?.planCode ?? null, e.builtIn?.feature ? features.has(e.builtIn.feature) : true, live.has(e.key)),
          access: a,
          offeredByDefault: offeredByDefault(e.key),
          connections: conns.filter((c) => c.key === e.key).map((c) => ({
            id: c.id,
            label: c.label,
            state: STATE[c.status],
            account: c.account,
            connectedBy: people.find((p) => p.id === c.createdById)?.name ?? null,
            lastTestedAt: c.lastTestedAt?.toISOString() ?? null,
            createdAt: c.createdAt.toISOString(),
            updatedAt: c.updatedAt.toISOString(),
          })),
        };
      });
    });
  }

  /**
   * Every client and whether it has this integration: given (Enabled), taken away (Disabled), by its plan, or not given.
   * Backs the Console's "Give to companies" list, so a new tool can be passed to chosen Super Workspaces (ADR 0137).
   */
  async integrationClients(key: string): Promise<ConsoleIntegrationClientRow[]> {
    const { cat, entry } = await this.entryOrThrow(key);
    const [tenants, subs, access, conns] = await Promise.all([
      this.prisma.run({ operatorScan: true }, (tx) => tx.tenant.findMany({ where: { deletedAt: null }, select: { id: true, name: true }, orderBy: { name: 'asc' } })),
      this.prisma.run({ operatorScan: true }, (tx) => tx.subscription.findMany({ select: { tenantId: true, planCode: true } })),
      this.prisma.run({ operatorScan: true }, (tx) => tx.tenantIntegrationAccess.findMany({ where: { key } })),
      this.prisma.run({ operatorScan: true }, (tx) => tx.orgIntegration.findMany({ where: { key, status: { in: ACTIVE } }, select: { tenantId: true } })),
    ]);
    return tenants.map((t) => {
      const a = accessOf(access.find((x) => x.tenantId === t.id));
      const planCode = subs.find((x) => x.tenantId === t.id)?.planCode ?? null;
      const connections = conns.filter((c) => c.tenantId === t.id).length;
      return { tenantId: t.id, client: t.name, planCode, mode: a?.mode ?? 'default', state: integrationAvailability(entry, cat.settings(key), a, planCode, true, connections > 0).state, connections };
    });
  }

  async saveClientAccess(op: OperatorContext, tenantId: string, key: string, input: z.infer<typeof clientIntegrationAccessSchema>, ip: string | null): Promise<ConsoleClientIntegrationRow> {
    const t = await this.client(tenantId);
    const { entry } = await this.entryOrThrow(key);
    let before: ClientIntegrationAccess | null = null;
    await this.prisma.run({ tenantId }, async (tx) => {
      const row = await tx.tenantIntegrationAccess.findUnique({ where: { tenantId_key: { tenantId, key } } });
      before = accessOf(row);
      const plain = input.mode === 'default' && !input.addOn && input.maxConnections === null && input.monthlyCalls === null && !input.note;
      if (plain) {
        if (row) await tx.tenantIntegrationAccess.delete({ where: { id: row.id } });
      } else {
        const data = { mode: input.mode, addOn: input.addOn, maxConnections: input.maxConnections, monthlyCalls: input.monthlyCalls, note: input.note || null, updatedBy: op.email };
        await tx.tenantIntegrationAccess.upsert({ where: { tenantId_key: { tenantId, key } }, create: { tenantId, key, ...data }, update: data });
      }
      // A paid add-on changes what the client buys, so it goes into the subscription history (control center K3).
      if ((before?.addOn ?? false) !== input.addOn) {
        const sub = await tx.subscription.findUnique({ where: { tenantId } });
        if (sub) await recordSubscriptionChange(tx, { tenantId, before: sub, kind: 'TERMS_CHANGED', changes: [`Add-on ${entry.name}: ${input.addOn ? 'added' : 'removed'}`], reason: input.note ?? null, operator: { id: op.id, email: op.email } });
      }
    });
    await this.audit(op, 'integration.client_access_changed', { type: 'client', id: tenantId, label: t.name }, { tenantId, before, after: input, metadata: { integration: key }, ip });
    return (await this.clientIntegrations(tenantId)).find((r) => r.key === key)!;
  }

  /**
   * Every client's connections, for the Console's overview: company, integration, plan, permission, state, who
   * connected it and when. Metadata only; the keys and tokens stay sealed in the client's records.
   */
  async connections(): Promise<ConsoleConnectionRow[]> {
    const cat = await this.prisma.run({ system: true }, (tx) => loadCatalogue(tx));
    const rows = await this.prisma.run({ operatorScan: true }, (tx) =>
      tx.orgIntegration.findMany({
        where: { status: { not: 'PREPARED' } },
        select: { id: true, tenantId: true, key: true, label: true, status: true, account: true, createdById: true, createdAt: true, lastTestedAt: true, updatedAt: true },
        orderBy: { updatedAt: 'desc' },
        take: 500,
      }),
    );
    const tenantIds = [...new Set(rows.map((r) => r.tenantId))];
    const [tenants, subs, access] = await Promise.all([
      this.prisma.run({ operatorScan: true }, (tx) => tx.tenant.findMany({ where: { id: { in: tenantIds } }, select: { id: true, name: true } })),
      this.prisma.run({ operatorScan: true }, (tx) => tx.subscription.findMany({ where: { tenantId: { in: tenantIds } }, select: { tenantId: true, planCode: true } })),
      this.prisma.run({ operatorScan: true }, (tx) => tx.tenantIntegrationAccess.findMany({ where: { tenantId: { in: tenantIds } } })),
    ]);
    // Names of the people who connected them, read in each client's own context.
    const names = new Map<string, string>();
    for (const t of tenantIds) {
      const ids = [...new Set(rows.filter((r) => r.tenantId === t && r.createdById).map((r) => r.createdById!))];
      if (!ids.length) continue;
      const people = await this.prisma.run({ tenantId: t }, (tx) => tx.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }));
      for (const p of people) names.set(p.id, p.name);
    }
    return rows.map((r) => {
      const e = cat.byKey.get(r.key);
      const planCode = subs.find((s) => s.tenantId === r.tenantId)?.planCode ?? null;
      const a = accessOf(access.find((x) => x.tenantId === r.tenantId && x.key === r.key));
      return {
        id: r.id,
        tenantId: r.tenantId,
        client: tenants.find((t) => t.id === r.tenantId)?.name ?? 'Unknown client',
        planCode,
        key: r.key,
        integration: e?.name ?? r.key,
        label: r.label,
        state: STATE[r.status],
        account: r.account,
        connectedBy: r.createdById ? (names.get(r.createdById) ?? null) : null,
        connectedAt: r.createdAt.toISOString(),
        lastTestedAt: r.lastTestedAt?.toISOString() ?? null,
        updatedAt: r.updatedAt.toISOString(),
        permission: e ? integrationAvailability(e, cat.settings(e.key), a, planCode, true, (ACTIVE as string[]).includes(r.status)).state : 'off',
      };
    });
  }

  /**
   * The integration audit log: the Console's permission, limit and override changes, and every client's connection
   * events (connected, tested, failed, disconnected), newest first. Optionally for one client.
   */
  async activity(tenantId: string | null, limit = 200): Promise<ConsoleIntegrationActivityRow[]> {
    const cat = await this.prisma.run({ system: true }, (tx) => loadCatalogue(tx));
    const [consoleRows, events] = await Promise.all([
      this.prisma.run({ system: true }, (tx) =>
        tx.platformAuditLog.findMany({
          where: { action: { startsWith: 'integration.' }, ...(tenantId ? { targetTenantId: tenantId } : {}) },
          orderBy: { createdAt: 'desc' },
          take: limit,
          include: { operator: { select: { name: true } } },
        }),
      ),
      this.prisma.run({ operatorScan: true }, (tx) => tx.orgIntegrationEvent.findMany({ where: tenantId ? { tenantId } : {}, orderBy: { createdAt: 'desc' }, take: limit })),
    ]);
    const conns = await this.prisma.run({ operatorScan: true }, (tx) => tx.orgIntegration.findMany({ where: { id: { in: [...new Set(events.map((e) => e.integrationId))] } }, select: { id: true, key: true } }));
    const tenantIds = [...new Set([...events.map((e) => e.tenantId), ...consoleRows.map((r) => r.targetTenantId).filter((x): x is string => !!x)])];
    const tenants = await this.prisma.run({ operatorScan: true }, (tx) => tx.tenant.findMany({ where: { id: { in: tenantIds } }, select: { id: true, name: true } }));
    const names = new Map<string, string>();
    for (const t of [...new Set(events.filter((e) => e.actorUserId && !e.actorLabel).map((e) => e.tenantId))]) {
      const ids = [...new Set(events.filter((e) => e.tenantId === t && e.actorUserId).map((e) => e.actorUserId!))];
      const people = await this.prisma.run({ tenantId: t }, (tx) => tx.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }));
      for (const p of people) names.set(p.id, p.name);
    }
    const client = (id: string | null) => (id ? (tenants.find((t) => t.id === id)?.name ?? null) : null);
    const out: ConsoleIntegrationActivityRow[] = [
      ...consoleRows.map((r) => {
        const meta = (r.metadata ?? {}) as { integration?: string };
        const key = r.targetType === 'integration' ? r.targetId : (meta.integration ?? null);
        const name = key ? (cat.byKey.get(key)?.name ?? key) : null;
        const after = (r.after ?? {}) as { enabled?: boolean; plans?: string[] | null; mode?: string };
        const detail =
          r.action === 'integration.permission_changed' || r.action === 'integration.catalogue_changed'
            ? after.enabled === false ? 'Disabled' : after.plans ? (after.plans.length ? `Plans: ${after.plans.join(', ')}` : 'No plans (companies with an override only)') : 'Every plan'
            : r.action === 'integration.client_access_changed'
              ? { allow: 'Given to this company', block: 'Taken away from this company', default: 'Back to the default' }[after.mode ?? 'default'] ?? ''
              : '';
        return {
          id: `c-${r.id}`,
          at: r.createdAt.toISOString(),
          source: 'console' as const,
          tenantId: r.targetTenantId,
          client: client(r.targetTenantId),
          key,
          integration: name,
          action: CONSOLE_ACTION[r.action] ?? r.action,
          summary: [name, detail].filter(Boolean).join(': '),
          actor: r.operator?.name ? `SampForce: ${r.operator.name}` : 'SampForce',
          ok: true,
        };
      }),
      ...events.map((e) => {
        const key = conns.find((c) => c.id === e.integrationId)?.key ?? null;
        return {
          id: `w-${e.id}`,
          at: e.createdAt.toISOString(),
          source: 'workspace' as const,
          tenantId: e.tenantId,
          client: client(e.tenantId),
          key,
          integration: key ? (cat.byKey.get(key)?.name ?? key) : null,
          action: EVENT_ACTION[e.kind] ?? e.kind,
          summary: e.summary,
          actor: e.actorLabel ?? (e.actorUserId ? (names.get(e.actorUserId) ?? 'Workspace admin') : null),
          ok: e.ok,
        };
      }),
    ];
    return out.sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
  }
}
