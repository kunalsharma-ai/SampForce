import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@dealflow/database';
import {
  buildTestRequest,
  type ClientIntegrationAccess,
  clientIntegrationAccessSchema,
  type ConsoleClientIntegrationRow,
  type ConsoleIntegrationRow,
  type ConsoleIntegrationTypeInput,
  type ConsolePreparedConnectionInput,
  integrationAvailability,
  IntegrationTemplateError,
  type OrgIntegrationState,
  type PlatformIntegrationSettings,
  platformIntegrationSettingsSchema,
  secretFields,
  type z,
} from '@dealflow/types';
import { entitlementsFor, planDefinitions } from '../billing/entitlements';
import { PrismaService } from '../common/prisma.service';
import { accessOf, CONSOLE_KEY_PREFIX, consoleEntry, loadCatalogue } from '../org-integrations/catalogue';
import type { OperatorContext } from './operator-auth';
import { writePlatformAudit } from './platform-audit';
import { recordSubscriptionChange } from './subscription-events';

const bad = (message: string) => new BadRequestException({ code: 'VALIDATION_FAILED', message });
const STATE: Record<string, OrgIntegrationState> = { PREPARED: 'prepared', UNTESTED: 'untested', CONNECTED: 'connected', ERROR: 'error', DISCONNECTED: 'disconnected' };
const ACTIVE = ['UNTESTED', 'CONNECTED', 'ERROR'] as const;

const slug = (name: string) => name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'connection';

/**
 * The Console's side of API & Integrations (ADR 0104): the master catalogue, which plans and clients may use each
 * entry, add-ons and limits, connection types the Console adds, and connections it prepares for one client. It reads a
 * client's connections for their status only and has no way to add keys, test or switch a connection on: that belongs
 * to the client's Super Workspace (Kunal, 2026-11-28).
 */
@Injectable()
export class ConsoleIntegrationsService {
  constructor(private readonly prisma: PrismaService) {}

  private audit(op: OperatorContext, action: string, target: { type: string; id: string; label: string | null }, extra: { tenantId?: string; before?: unknown; after?: unknown; metadata?: Record<string, unknown>; ip: string | null }): Promise<void> {
    return writePlatformAudit(this.prisma, { operatorId: op.id, action, tenantId: extra.tenantId ?? null, target, before: extra.before, after: extra.after, metadata: extra.metadata ?? {}, ip: extra.ip });
  }

  async catalogue(): Promise<ConsoleIntegrationRow[]> {
    const cat = await this.prisma.run({ system: true }, (tx) => loadCatalogue(tx));
    const rows = await this.prisma.run({ operatorScan: true }, (tx) => tx.orgIntegration.findMany({ where: { status: { in: [...ACTIVE] } }, select: { key: true, tenantId: true } }));
    return cat.entries.map((e) => {
      const mine = rows.filter((r) => r.key === e.key);
      return { ...e, settings: cat.settings(e.key), clients: new Set(mine.map((r) => r.tenantId)).size, connections: mine.length };
    });
  }

  private async entryOrThrow(key: string) {
    const cat = await this.prisma.run({ system: true }, (tx) => loadCatalogue(tx));
    const e = cat.byKey.get(key);
    if (!e) throw new NotFoundException({ code: 'NOT_FOUND', message: 'There is no such integration.' });
    return { cat, entry: e };
  }

  async saveSettings(op: OperatorContext, key: string, input: z.infer<typeof platformIntegrationSettingsSchema>, ip: string | null): Promise<ConsoleIntegrationRow> {
    const { cat, entry } = await this.entryOrThrow(key);
    if (input.plans) {
      const known = Object.keys(await this.prisma.run({ system: true }, (tx) => planDefinitions(tx)));
      const unknown = input.plans.filter((p) => !known.includes(p));
      if (unknown.length) throw bad(`Unknown plan: ${unknown.join(', ')}.`);
    }
    const before = cat.settings(key);
    const data = {
      enabled: input.enabled,
      plans: input.plans ?? [],
      plansSet: input.plans !== null,
      addOn: input.addOn,
      addOnNote: input.addOnNote || null,
      maxConnections: input.maxConnections,
      monthlyCalls: input.monthlyCalls,
      shareDown: input.shareDown,
      updatedById: op.id,
    };
    await this.prisma.run({ system: true }, (tx) => tx.platformIntegration.upsert({ where: { key }, create: { key, ...data }, update: data }));
    await this.audit(op, 'integration.catalogue_changed', { type: 'integration', id: key, label: entry.name }, { before, after: input satisfies PlatformIntegrationSettings, ip });
    return (await this.catalogue()).find((r) => r.key === key)!;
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
    return (await this.catalogue()).find((r) => r.key === key)!;
  }

  async updateType(op: OperatorContext, key: string, input: ConsoleIntegrationTypeInput, ip: string | null): Promise<ConsoleIntegrationRow> {
    if (!key.startsWith(CONSOLE_KEY_PREFIX)) throw bad('Shipped integrations cannot be redefined; change their availability instead.');
    const { entry } = await this.entryOrThrow(key);
    this.checkType(input);
    await this.prisma.run({ system: true }, (tx) => tx.platformIntegration.update({ where: { key }, data: { definition: input as unknown as Prisma.InputJsonValue, updatedById: op.id } }));
    await this.audit(op, 'integration.type_changed', { type: 'integration', id: key, label: input.name }, { before: { name: entry.name }, after: input, ip });
    return (await this.catalogue()).find((r) => r.key === key)!;
  }

  async deleteType(op: OperatorContext, key: string, ip: string | null): Promise<void> {
    if (!key.startsWith(CONSOLE_KEY_PREFIX)) throw bad('Shipped integrations cannot be deleted; switch them off instead.');
    const { entry } = await this.entryOrThrow(key);
    const used = await this.prisma.run({ operatorScan: true }, (tx) => tx.orgIntegration.count({ where: { key, status: { not: 'DISCONNECTED' } } }));
    if (used) throw new ConflictException({ code: 'IN_USE', message: `${used} client connection${used === 1 ? ' uses' : 's use'} ${entry.name}. Switch it off instead; clients disconnect their own connections.` });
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
      const [cat, sub, ent, access, conns] = await Promise.all([
        loadCatalogue(tx),
        tx.subscription.findUnique({ where: { tenantId }, select: { planCode: true } }),
        entitlementsFor(tx, tenantId),
        tx.tenantIntegrationAccess.findMany({ where: { tenantId } }),
        // Status, label and prepared values only: never credentials or a client's own settings.
        tx.orgIntegration.findMany({ where: { tenantId }, select: { id: true, key: true, label: true, status: true, config: true, createdAt: true }, orderBy: { createdAt: 'asc' } }),
      ]);
      const features = new Set(ent.features);
      return cat.entries.map((e) => {
        const a = accessOf(access.find((x) => x.key === e.key));
        return {
          key: e.key,
          name: e.name,
          category: e.category,
          status: e.status,
          availability: integrationAvailability(e, cat.settings(e.key), a, sub?.planCode ?? null, e.builtIn?.feature ? features.has(e.builtIn.feature) : true),
          access: a,
          connections: conns.filter((c) => c.key === e.key).map((c) => ({ id: c.id, label: c.label, state: STATE[c.status]!, prepared: c.status === 'PREPARED', values: c.status === 'PREPARED' ? (c.config as Record<string, string>) : null, createdAt: c.createdAt.toISOString() })),
        };
      });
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
   * Lays out a connection for a client: its name and non-secret values (an address, an account name). It stays
   * "Prepared by SampForce" until the client's Super Workspace adds the keys, tests and switches it on.
   */
  async prepare(op: OperatorContext, tenantId: string, input: ConsolePreparedConnectionInput, ip: string | null, id?: string): Promise<ConsoleClientIntegrationRow> {
    const t = await this.client(tenantId);
    const { entry } = await this.entryOrThrow(input.key);
    if (entry.status === 'built_in') throw bad(`${entry.name} is built into SampForce; the client sets it up on its own screen.`);
    if (entry.status === 'coming_soon') throw bad(`${entry.name} is coming soon and cannot be prepared yet.`);
    const secrets = new Set(secretFields(entry));
    const fields = new Map((entry.fields ?? []).map((f) => [f.key, f]));
    const values: Record<string, string> = {};
    for (const [k, raw] of Object.entries(input.values)) {
      const v = raw.trim();
      if (!fields.has(k)) throw bad(`${entry.name} has no field "${k}".`);
      if (secrets.has(k)) {
        if (v) throw bad('SampForce never enters a client’s keys or passwords. Leave them for the client’s Super Workspace.');
        continue;
      }
      if (v) values[k] = v;
    }
    await this.prisma.run({ tenantId }, async (tx) => {
      if (id) {
        const row = await tx.orgIntegration.findFirst({ where: { tenantId, id }, select: { id: true, status: true, key: true } });
        if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: 'There is no such connection.' });
        if (row.status !== 'PREPARED' || row.key !== input.key) throw new ConflictException({ code: 'NOT_PREPARED', message: 'The client has switched this connection on; only the client can change it now.' });
        await tx.orgIntegration.update({ where: { id }, data: { label: input.label, config: values, preparedBy: op.name, preparedAt: new Date() } });
        await tx.orgIntegrationEvent.create({ data: { tenantId, integrationId: id, kind: 'prepared', ok: true, summary: 'SampForce changed the prepared settings.', actorLabel: `SampForce: ${op.name}`, detail: { note: input.note ?? null } } });
        return;
      }
      const row = await tx.orgIntegration.create({ data: { tenantId, key: input.key, label: input.label, status: 'PREPARED', config: values, preparedBy: op.name, preparedAt: new Date() } });
      await tx.orgIntegrationEvent.create({ data: { tenantId, integrationId: row.id, kind: 'prepared', ok: true, summary: `SampForce prepared this connection${input.note ? `: ${input.note}` : '.'} Add the keys and test to switch it on.`, actorLabel: `SampForce: ${op.name}` } });
    });
    await this.audit(op, id ? 'integration.prepared_changed' : 'integration.prepared', { type: 'client', id: tenantId, label: t.name }, { tenantId, after: { key: input.key, label: input.label, values }, ip });
    return (await this.clientIntegrations(tenantId)).find((r) => r.key === input.key)!;
  }

  /** Withdraws a prepared connection the client has not switched on. */
  async withdraw(op: OperatorContext, tenantId: string, id: string, ip: string | null): Promise<void> {
    const t = await this.client(tenantId);
    const row = await this.prisma.run({ tenantId }, async (tx) => {
      const row = await tx.orgIntegration.findFirst({ where: { tenantId, id }, select: { id: true, status: true, key: true, label: true } });
      if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: 'There is no such connection.' });
      if (row.status !== 'PREPARED') throw new ConflictException({ code: 'NOT_PREPARED', message: 'The client has switched this connection on; only the client can disconnect it.' });
      await tx.orgIntegrationEvent.deleteMany({ where: { tenantId, integrationId: id } });
      await tx.orgIntegration.delete({ where: { id } });
      return row;
    });
    await this.audit(op, 'integration.prepared_withdrawn', { type: 'client', id: tenantId, label: t.name }, { tenantId, metadata: { key: row.key, label: row.label }, ip });
  }
}
