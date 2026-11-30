import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { type OrgIntegration, Prisma, type TenantTx } from '@dealflow/database';
import {
  type IntegrationAvailability,
  integrationAvailability,
  type IntegrationCatalogueRow,
  type IntegrationEntry,
  type IntegrationTestResult,
  type IntegrationValues,
  type OrgIntegrationCheckInput,
  type OrgIntegrationCreateInput,
  type OrgIntegrationDetail,
  type OrgIntegrationRow,
  type OrgIntegrationState,
  type OrgIntegrationUpdateInput,
} from '@dealflow/types';
import { AuditService } from '../audit/audit.service';
import { entitlementsFor } from '../billing/entitlements';
import type { AuthContext, RequestMeta } from '../common/auth-context';
import { SECRET_BOX, type SecretBox } from '../common/crypto';
import { PrismaService } from '../common/prisma.service';
import { inSuperWorkspace } from '../crm/super-workspace';
import { accessOf, type LiveCatalogue, loadCatalogue } from './catalogue';
import { IntegrationRunner } from './runner';

const bad = (message: string, code = 'VALIDATION_FAILED') => new BadRequestException({ code, message });
const hint = (v: string) => (v.length >= 8 ? `••••${v.slice(-4)}` : '••••');
const month = (d = new Date()) => d.toISOString().slice(0, 7);
const STATE: Record<OrgIntegration['status'], OrgIntegrationState> = { PREPARED: 'prepared', UNTESTED: 'untested', CONNECTED: 'connected', ERROR: 'error', DISCONNECTED: 'disconnected' };

export interface OrgContext {
  catalogue: LiveCatalogue;
  planCode: string | null;
  features: Set<string>;
  access: Map<string, ReturnType<typeof accessOf>>;
}

/** Splits submitted values into checked non-secret settings and secrets, using the entry's fields only. */
export function splitValues(entry: IntegrationEntry, values: Record<string, string>, saved: { config: Record<string, string>; secrets: Record<string, string> } | null, requireAll: boolean): { config: Record<string, string>; secrets: Record<string, string> } {
  const fields = entry.fields ?? [];
  const known = new Set(fields.map((f) => f.key));
  for (const k of Object.keys(values)) if (!known.has(k)) throw bad(`${entry.name} has no field "${k}".`);
  const config: Record<string, string> = {};
  const secrets: Record<string, string> = {};
  for (const f of fields) {
    const given = values[f.key];
    const typed = typeof given === 'string' ? given.trim() : '';
    const before = f.kind === 'secret' ? saved?.secrets[f.key] : saved?.config[f.key];
    // A secret left empty keeps the saved one; other fields keep theirs only when not sent.
    const v = f.kind === 'secret' ? typed || before || '' : given === undefined ? before ?? f.defaultValue ?? '' : typed || f.defaultValue || '';
    if (!v) {
      if (f.required && requireAll) throw bad(`Enter ${f.label}.`);
      continue;
    }
    if (f.kind === 'select' && f.options && !f.options.includes(v)) throw bad(`Choose one of the options for ${f.label}.`);
    if (f.kind === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) throw bad(`${f.label} is not an email address.`);
    if (f.kind === 'url' && !/^https?:\/\/[^\s]+$/i.test(v)) throw bad(`${f.label} must be a full address starting with https://.`);
    if (f.kind === 'secret') secrets[f.key] = v;
    else config[f.key] = v;
  }
  return { config, secrets };
}

/**
 * An organisation's own API & Integrations (ADR 0104). The Super Workspace connects entries the Console made
 * available, tests them against the provider, and sees every test, change and call in the activity log. Keys are sealed
 * and never sent back. The Console can prepare a connection (label and non-secret values) but cannot add keys or
 * switch one on: that happens here.
 */
@Injectable()
export class OrgIntegrationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly runner: IntegrationRunner,
    @Inject(SECRET_BOX) private readonly box: SecretBox,
  ) {}

  /** Connections are set up in the Super Workspace only; Manager and Executive workspaces use what it shares (I2). */
  private async superOnly(tx: TenantTx, auth: AuthContext): Promise<void> {
    if (!(await inSuperWorkspace(tx, auth))) throw new ForbiddenException({ code: 'SUPER_WORKSPACE_ONLY', message: 'Integrations are set up in your organisation’s Super Workspace.' });
  }

  async context(tx: TenantTx, tenantId: string): Promise<OrgContext> {
    const [catalogue, sub, ent, access] = await Promise.all([
      loadCatalogue(tx),
      tx.subscription.findUnique({ where: { tenantId }, select: { planCode: true } }),
      entitlementsFor(tx, tenantId),
      tx.tenantIntegrationAccess.findMany({ where: { tenantId } }),
    ]);
    return { catalogue, planCode: sub?.planCode ?? null, features: new Set(ent.features), access: new Map(access.map((a) => [a.key, accessOf(a)])) };
  }

  availability(ctx: OrgContext, entry: IntegrationEntry): IntegrationAvailability {
    const feature = entry.builtIn?.feature;
    return integrationAvailability(entry, ctx.catalogue.settings(entry.key), ctx.access.get(entry.key) ?? null, ctx.planCode, feature ? ctx.features.has(feature) : true);
  }

  private entry(ctx: OrgContext, key: string): IntegrationEntry {
    const e = ctx.catalogue.byKey.get(key);
    if (!e) throw new NotFoundException({ code: 'NOT_FOUND', message: 'There is no such integration.' });
    return e;
  }

  /** Throws unless the organisation may connect this entry now. */
  private usable(ctx: OrgContext, entry: IntegrationEntry): IntegrationAvailability {
    if (entry.status === 'built_in') throw bad(`${entry.name} is built into SampForce and has its own setup screen.`, 'BUILT_IN');
    const a = this.availability(ctx, entry);
    if (a.state !== 'available') {
      const why: Record<string, string> = {
        coming_soon: `${entry.name} is coming soon and cannot be connected yet.`,
        off: `${entry.name} is switched off by SampForce for now.`,
        blocked: `${entry.name} is not available for your organisation. Ask SampForce if you need it.`,
        add_on: `${entry.name} is a paid add-on. Ask SampForce to add it to your subscription.`,
        not_in_plan: `${entry.name} is not included in your plan. Ask SampForce or upgrade on the Billing page.`,
      };
      throw new ForbiddenException({ code: 'INTEGRATION_NOT_AVAILABLE', message: why[a.state] ?? `${entry.name} is not available.` });
    }
    return a;
  }

  private open(row: OrgIntegration): { config: Record<string, string>; secrets: Record<string, string> } {
    return {
      config: (row.config ?? {}) as Record<string, string>,
      secrets: row.credentialsEncrypted ? (JSON.parse(this.box.open(row.credentialsEncrypted)) as Record<string, string>) : {},
    };
  }

  private async bump(tx: TenantTx, row: { id: string; tenantId: string }, ok: boolean): Promise<void> {
    const m = month();
    await tx.orgIntegrationUsage.upsert({
      where: { integrationId_month: { integrationId: row.id, month: m } },
      create: { tenantId: row.tenantId, integrationId: row.id, month: m, calls: 1, failures: ok ? 0 : 1 },
      update: { calls: { increment: 1 }, ...(ok ? {} : { failures: { increment: 1 } }) },
    });
  }

  private async event(tx: TenantTx, row: { id: string; tenantId: string }, e: { kind: string; ok: boolean; summary: string; actorUserId: string | null; actorLabel?: string | null; detail?: object }): Promise<void> {
    await tx.orgIntegrationEvent.create({
      data: { tenantId: row.tenantId, integrationId: row.id, kind: e.kind, ok: e.ok, summary: e.summary.slice(0, 500), actorUserId: e.actorUserId, actorLabel: e.actorLabel ?? null, ...(e.detail ? { detail: e.detail as Prisma.InputJsonValue } : {}) },
    });
  }

  private async rows(tx: TenantTx, ctx: OrgContext, list: OrgIntegration[]): Promise<OrgIntegrationRow[]> {
    const people = await tx.user.findMany({ where: { id: { in: [...new Set(list.map((r) => r.createdById).filter((x): x is string => !!x))] } }, select: { id: true, name: true } });
    const usage = await tx.orgIntegrationUsage.findMany({ where: { integrationId: { in: list.map((r) => r.id) }, month: month() } });
    return list.map((r) => {
      const e = ctx.catalogue.byKey.get(r.key);
      return {
        id: r.id,
        key: r.key,
        name: e?.name ?? r.key,
        category: e?.category ?? 'custom',
        label: r.label,
        state: STATE[r.status],
        config: (r.config ?? {}) as Record<string, string>,
        secretHints: (r.secretHints ?? {}) as Record<string, string>,
        account: r.account,
        lastTestedAt: r.lastTestedAt?.toISOString() ?? null,
        lastError: r.lastError,
        lastUsedAt: r.lastUsedAt?.toISOString() ?? null,
        preparedBy: r.preparedBy,
        createdBy: people.find((p) => p.id === r.createdById)?.name ?? null,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
        callsThisMonth: usage.find((u) => u.integrationId === r.id)?.calls ?? 0,
        monthlyCalls: e ? this.availability(ctx, e).monthlyCalls : null,
      };
    });
  }

  // ───── Reads ─────

  async catalogue(auth: AuthContext): Promise<IntegrationCatalogueRow[]> {
    return this.prisma.run(auth, async (tx) => {
      await this.superOnly(tx, auth);
      const ctx = await this.context(tx, auth.tenantId);
      const counts = await tx.orgIntegration.groupBy({ by: ['key'], where: { tenantId: auth.tenantId, status: { not: 'DISCONNECTED' } }, _count: { _all: true } });
      return ctx.catalogue.entries.map((e) => ({
        ...e,
        availability: this.availability(ctx, e),
        connections: counts.find((c) => c.key === e.key)?._count._all ?? 0,
        addOnNote: ctx.catalogue.settings(e.key).addOnNote,
      }));
    });
  }

  async list(auth: AuthContext): Promise<OrgIntegrationRow[]> {
    return this.prisma.run(auth, async (tx) => {
      await this.superOnly(tx, auth);
      const ctx = await this.context(tx, auth.tenantId);
      const list = await tx.orgIntegration.findMany({ where: { tenantId: auth.tenantId }, orderBy: [{ createdAt: 'desc' }] });
      const order: Record<OrgIntegration['status'], number> = { ERROR: 0, PREPARED: 1, UNTESTED: 2, CONNECTED: 3, DISCONNECTED: 4 };
      return this.rows(tx, ctx, list.sort((a, b) => order[a.status] - order[b.status]));
    });
  }

  async detail(auth: AuthContext, id: string): Promise<OrgIntegrationDetail> {
    return this.prisma.run(auth, async (tx) => {
      await this.superOnly(tx, auth);
      const ctx = await this.context(tx, auth.tenantId);
      const row = await this.find(tx, auth.tenantId, id);
      const [base] = await this.rows(tx, ctx, [row]);
      const events = await tx.orgIntegrationEvent.findMany({ where: { tenantId: auth.tenantId, integrationId: id }, orderBy: { createdAt: 'desc' }, take: 100 });
      const actors = await tx.user.findMany({ where: { id: { in: [...new Set(events.map((e) => e.actorUserId).filter((x): x is string => !!x))] } }, select: { id: true, name: true } });
      const usage = await tx.orgIntegrationUsage.findMany({ where: { tenantId: auth.tenantId, integrationId: id }, orderBy: { month: 'desc' }, take: 12 });
      return {
        ...base!,
        events: events.map((e) => ({ id: e.id, kind: e.kind, ok: e.ok, summary: e.summary, actor: e.actorLabel ?? actors.find((a) => a.id === e.actorUserId)?.name ?? null, createdAt: e.createdAt.toISOString() })),
        usage: usage.map((u) => ({ month: u.month, calls: u.calls, failures: u.failures })),
      };
    });
  }

  private async find(tx: TenantTx, tenantId: string, id: string): Promise<OrgIntegration> {
    const row = await tx.orgIntegration.findFirst({ where: { tenantId, id } });
    if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: 'There is no such connection.' });
    return row;
  }

  // ───── Writes ─────

  /** Tests values before they are saved. With an id, secrets left empty come from that saved connection. */
  async check(auth: AuthContext, input: OrgIntegrationCheckInput): Promise<IntegrationTestResult> {
    const { entry, values } = await this.prisma.run(auth, async (tx) => {
      await this.superOnly(tx, auth);
      const ctx = await this.context(tx, auth.tenantId);
      const entry = this.entry(ctx, input.key);
      this.usable(ctx, entry);
      const saved = input.id ? this.open(await this.find(tx, auth.tenantId, input.id)) : null;
      const { config, secrets } = splitValues(entry, input.values, saved, true);
      return { entry, values: { ...config, ...secrets } };
    });
    return this.runner.test(entry, values);
  }

  async create(auth: AuthContext, input: OrgIntegrationCreateInput, meta: RequestMeta): Promise<OrgIntegrationDetail> {
    const prep = await this.prisma.run(auth, async (tx) => {
      await this.superOnly(tx, auth);
      const ctx = await this.context(tx, auth.tenantId);
      const entry = this.entry(ctx, input.key);
      const a = this.usable(ctx, entry);
      if (a.maxConnections !== null) {
        const n = await tx.orgIntegration.count({ where: { tenantId: auth.tenantId, key: entry.key, status: { not: 'DISCONNECTED' } } });
        if (n >= a.maxConnections) throw new ForbiddenException({ code: 'INTEGRATION_LIMIT', message: `Your organisation can have ${a.maxConnections} ${entry.name} connection${a.maxConnections === 1 ? '' : 's'}. Disconnect one first, or ask SampForce for more.` });
      }
      return { entry, ...splitValues(entry, input.values, null, true) };
    });
    const result = await this.testOrSkip(prep.entry, { ...prep.config, ...prep.secrets });
    if (result && !result.ok) throw bad(result.message, 'TEST_FAILED');
    const id = await this.prisma.run(auth, async (tx) => {
      const row = await tx.orgIntegration.create({
        data: {
          tenantId: auth.tenantId,
          key: prep.entry.key,
          label: input.label,
          status: result ? 'CONNECTED' : 'UNTESTED',
          config: prep.config,
          credentialsEncrypted: Object.keys(prep.secrets).length ? this.box.seal(JSON.stringify(prep.secrets)) : null,
          secretHints: Object.fromEntries(Object.entries(prep.secrets).map(([k, v]) => [k, hint(v)])),
          account: result?.account ?? null,
          lastTestedAt: result ? new Date() : null,
          createdById: auth.userId,
          updatedById: auth.userId,
        },
      });
      await this.event(tx, row, { kind: 'connected', ok: true, summary: result ? `Connected. ${result.message}` : 'Saved without a test.', actorUserId: auth.userId, detail: result ? { request: result.request } : {} });
      if (result) await this.bump(tx, row, true);
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'integration.connected', entityType: 'org_integration', entityId: row.id, metadata: { key: prep.entry.key, label: input.label }, meta });
      return row.id;
    });
    return this.detail(auth, id);
  }

  private async testOrSkip(entry: IntegrationEntry, values: IntegrationValues): Promise<IntegrationTestResult | null> {
    return this.runner.testable(entry, values) ? this.runner.test(entry, values) : null;
  }

  /** Changes a connection, or switches on one the Console prepared. The new values must pass the test before they replace the old ones. */
  async update(auth: AuthContext, id: string, input: OrgIntegrationUpdateInput, meta: RequestMeta): Promise<OrgIntegrationDetail> {
    const prep = await this.prisma.run(auth, async (tx) => {
      await this.superOnly(tx, auth);
      const ctx = await this.context(tx, auth.tenantId);
      const row = await this.find(tx, auth.tenantId, id);
      const entry = this.entry(ctx, row.key);
      this.usable(ctx, entry);
      const saved = this.open(row);
      return { row, entry, ...splitValues(entry, input.values ?? {}, saved, true) };
    });
    const result = await this.testOrSkip(prep.entry, { ...prep.config, ...prep.secrets });
    if (result && !result.ok) throw bad(result.message, 'TEST_FAILED');
    await this.prisma.run(auth, async (tx) => {
      const activating = prep.row.status === 'PREPARED' || prep.row.status === 'DISCONNECTED';
      const row = await tx.orgIntegration.update({
        where: { id },
        data: {
          ...(input.label ? { label: input.label } : {}),
          status: result ? 'CONNECTED' : 'UNTESTED',
          config: prep.config,
          credentialsEncrypted: Object.keys(prep.secrets).length ? this.box.seal(JSON.stringify(prep.secrets)) : null,
          secretHints: Object.fromEntries(Object.entries(prep.secrets).map(([k, v]) => [k, hint(v)])),
          account: result?.account ?? prep.row.account,
          lastTestedAt: result ? new Date() : prep.row.lastTestedAt,
          lastError: null,
          updatedById: auth.userId,
          ...(activating && !prep.row.createdById ? { createdById: auth.userId } : {}),
        },
      });
      const kind = prep.row.status === 'PREPARED' ? 'activated' : prep.row.status === 'DISCONNECTED' ? 'reconnected' : 'updated';
      const word = { activated: 'Switched on', reconnected: 'Reconnected', updated: 'Changed' }[kind];
      await this.event(tx, row, { kind, ok: true, summary: result ? `${word}. ${result.message}` : `${word} without a test.`, actorUserId: auth.userId });
      if (result) await this.bump(tx, row, true);
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: `integration.${kind}`, entityType: 'org_integration', entityId: id, metadata: { key: row.key, label: row.label }, meta });
    });
    return this.detail(auth, id);
  }

  /** Tests the saved connection; the outcome sets its status, so a broken key never shows as connected. */
  async test(auth: AuthContext, id: string): Promise<IntegrationTestResult> {
    const prep = await this.prisma.run(auth, async (tx) => {
      await this.superOnly(tx, auth);
      const ctx = await this.context(tx, auth.tenantId);
      const row = await this.find(tx, auth.tenantId, id);
      if (row.status === 'PREPARED' || row.status === 'DISCONNECTED') throw new ConflictException({ code: 'NOT_CONNECTED', message: 'Add the keys and save first.' });
      const entry = this.entry(ctx, row.key);
      this.usable(ctx, entry);
      const { config, secrets } = this.open(row);
      return { row, entry, values: { ...config, ...secrets } };
    });
    const result = this.runner.testable(prep.entry, prep.values) ? await this.runner.test(prep.entry, prep.values) : { ok: false, status: null, message: 'This connection has no test. Add a test path to check it.', account: null, request: null };
    await this.prisma.run(auth, async (tx) => {
      if (result.request) {
        await tx.orgIntegration.update({ where: { id }, data: { status: result.ok ? 'CONNECTED' : 'ERROR', lastTestedAt: new Date(), lastError: result.ok ? null : result.message, ...(result.ok && result.account ? { account: result.account } : {}) } });
        await this.bump(tx, prep.row, result.ok);
      }
      await this.event(tx, prep.row, { kind: result.ok ? 'tested' : 'test_failed', ok: result.ok, summary: result.message, actorUserId: auth.userId, detail: { request: result.request, status: result.status } });
    });
    return result;
  }

  /** Removes the keys and stops the connection. History and usage are kept; Reconnect adds keys again. */
  async disconnect(auth: AuthContext, id: string, meta: RequestMeta): Promise<OrgIntegrationDetail> {
    await this.prisma.run(auth, async (tx) => {
      await this.superOnly(tx, auth);
      const row = await this.find(tx, auth.tenantId, id);
      if (row.status === 'DISCONNECTED') return;
      await tx.orgIntegration.update({ where: { id }, data: { status: 'DISCONNECTED', credentialsEncrypted: null, secretHints: {}, lastError: null, updatedById: auth.userId } });
      await this.event(tx, row, { kind: 'disconnected', ok: true, summary: 'Disconnected; the keys were removed.', actorUserId: auth.userId });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'integration.disconnected', entityType: 'org_integration', entityId: id, metadata: { key: row.key, label: row.label }, meta });
    });
    return this.detail(auth, id);
  }
}
