import { randomBytes } from 'node:crypto';
import { CommStore } from '../communication-settings/comm-store';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { type OrgIntegration, Prisma, type TenantTx } from '@dealflow/database';
import {
  grantOptInFeature,
} from '../billing/opt-in-features';
import {
  type BuiltInConnectionRow,
  type ConnectionsOverview,
  type IntegrationAvailability,
  LIVE_ORG_INTEGRATION_STATUSES,
  ORG_INTEGRATION_STATUS_TO_STATE,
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
import { API_ENV, type ApiEnv } from '../common/env';
import { PrismaService } from '../common/prisma.service';
import { inSuperWorkspace } from '../crm/super-workspace';
import { accessOf, connectedKeys, type LiveCatalogue, loadCatalogue } from './catalogue';
import { IntegrationRunner } from './runner';
import { apiKeyRow, appRow, catalogueRow, communicationRow, dialerRow, mailboxRow, overviewOf, webhookRow } from './connections-overview';

const bad = (message: string, code = 'VALIDATION_FAILED') => new BadRequestException({ code, message });
const hint = (v: string) => (v.length >= 8 ? `••••${v.slice(-4)}` : '••••');
const month = (d = new Date()) => d.toISOString().slice(0, 7);
const STATE: Record<OrgIntegration['status'], OrgIntegrationState> = ORG_INTEGRATION_STATUS_TO_STATE;
export const LIVE = [...LIVE_ORG_INTEGRATION_STATUSES];

/** Tests a saved sign-in (OAuth) connection; set by CompanyOAuthService. */
export type OAuthTester = (auth: AuthContext, row: OrgIntegration, entry: IntegrationEntry) => Promise<IntegrationTestResult>;

export interface OrgContext {
  catalogue: LiveCatalogue;
  planCode: string | null;
  features: Set<string>;
  access: Map<string, ReturnType<typeof accessOf>>;
  /** Catalogue keys the organisation already has a live connection for: these keep working (ADR 0142). */
  connected: Set<string>;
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
    // A signing secret SampForce makes itself (field `generated`) when none is typed or saved (ADR 0148).
    const made = f.kind === 'secret' && f.generated && !typed && !before ? `whsec_${randomBytes(24).toString('base64url')}` : '';
    const v = f.kind === 'secret' ? typed || before || made : given === undefined ? before ?? f.defaultValue ?? '' : typed || f.defaultValue || '';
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
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly comm: CommStore,
  ) {}

  private oauthTester: OAuthTester | null = null;

  onOAuthTest(tester: OAuthTester): void {
    this.oauthTester = tester;
  }

  /** The public address a provider posts to for one connection (website enquiries' webhook). */
  webhookUrl(entry: IntegrationEntry | undefined, id: string): string | null {
    if (!entry?.webhook) return null;
    return `${this.env.PUBLIC_WEB_URL.replace(/\/+$/, '')}${entry.webhook.replace('{id}', id)}`;
  }

  /** Connections are set up in the Super Workspace only; Manager and Executive workspaces use what it shares (I2). */
  async superOnly(tx: TenantTx, auth: AuthContext): Promise<void> {
    if (!(await inSuperWorkspace(tx, auth))) throw new ForbiddenException({ code: 'SUPER_WORKSPACE_ONLY', message: 'Integrations are set up in your organisation’s Super Workspace.' });
  }

  async context(tx: TenantTx, tenantId: string): Promise<OrgContext> {
    const [catalogue, sub, ent, access, live] = await Promise.all([
      loadCatalogue(tx),
      tx.subscription.findUnique({ where: { tenantId }, select: { planCode: true } }),
      entitlementsFor(tx, tenantId),
      tx.tenantIntegrationAccess.findMany({ where: { tenantId } }),
      connectedKeys(tx, tenantId),
    ]);
    return { catalogue, planCode: sub?.planCode ?? null, features: new Set(ent.features), access: new Map(access.map((a) => [a.key, accessOf(a)])), connected: live };
  }

  availability(ctx: OrgContext, entry: IntegrationEntry): IntegrationAvailability {
    const feature = entry.builtIn?.feature;
    return integrationAvailability(entry, ctx.catalogue.settings(entry.key), ctx.access.get(entry.key) ?? null, ctx.planCode, feature ? ctx.features.has(feature) : true, ctx.connected.has(entry.key));
  }

  entry(ctx: OrgContext, key: string): IntegrationEntry {
    const e = ctx.catalogue.byKey.get(key);
    if (!e) throw new NotFoundException({ code: 'NOT_FOUND', message: 'There is no such integration.' });
    return e;
  }

  /** Throws unless the organisation may connect this entry now. */
  usable(ctx: OrgContext, entry: IntegrationEntry, opts: { builtIn?: boolean } = {}): IntegrationAvailability {
    if (entry.status === 'built_in' && !opts.builtIn) throw bad(`${entry.name} is built into SampForce and has its own setup screen.`, 'BUILT_IN');
    const a = this.availability(ctx, entry);
    if (a.state !== 'available') {
      const why: Record<string, string> = {
        coming_soon: `${entry.name} is coming soon and cannot be connected yet.`,
        off: `${entry.name} is switched off by SampForce for now.`,
        blocked: `${entry.name} is not available for your organisation. Contact your administrator.`,
        add_on: `${entry.name} is not included in your current plan. Contact your administrator.`,
        not_in_plan: `${entry.name} is not included in your current plan. Contact your administrator.`,
        not_offered: `${entry.name} has not been given to your organisation. Ask SampForce to add it for you.`,
      };
      throw new ForbiddenException({ code: 'INTEGRATION_NOT_AVAILABLE', message: why[a.state] ?? `${entry.name} is not available.` });
    }
    return a;
  }

  open(row: OrgIntegration): { config: Record<string, string>; secrets: Record<string, string> } {
    return {
      config: (row.config ?? {}) as Record<string, string>,
      secrets: row.credentialsEncrypted ? (JSON.parse(this.box.open(row.credentialsEncrypted)) as Record<string, string>) : {},
    };
  }

  async bump(tx: TenantTx, row: { id: string; tenantId: string }, ok: boolean): Promise<void> {
    const m = month();
    await tx.orgIntegrationUsage.upsert({
      where: { integrationId_month: { integrationId: row.id, month: m } },
      create: { tenantId: row.tenantId, integrationId: row.id, month: m, calls: 1, failures: ok ? 0 : 1 },
      update: { calls: { increment: 1 }, ...(ok ? {} : { failures: { increment: 1 } }) },
    });
  }

  async event(tx: TenantTx, row: { id: string; tenantId: string }, e: { kind: string; ok: boolean; summary: string; actorUserId: string | null; actorLabel?: string | null; detail?: object }): Promise<void> {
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
        webhookUrl: r.status === 'DISCONNECTED' ? null : this.webhookUrl(e, r.id),
        oauth: e?.auth?.type === 'oauth2',
      };
    });
  }

  // ───── Reads ─────

  async catalogue(auth: AuthContext): Promise<IntegrationCatalogueRow[]> {
    return this.prisma.run(auth, async (tx) => {
      await this.superOnly(tx, auth);
      const ctx = await this.context(tx, auth.tenantId);
      const counts = await tx.orgIntegration.groupBy({ by: ['key'], where: { tenantId: auth.tenantId, status: { in: LIVE } }, _count: { _all: true } });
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
      const order: Record<OrgIntegration['status'], number> = { ERROR: 0, REAUTH: 0, CONNECTING: 1, PREPARED: 1, UNTESTED: 2, CONNECTED: 3, DISCONNECTED: 4 };
      return this.rows(tx, ctx, list.sort((a, b) => order[a.status] - order[b.status]));
    });
  }

  /** Built-in features the organisation connected on their own screens: its company dialers. */
  async builtIn(auth: AuthContext): Promise<BuiltInConnectionRow[]> {
    return this.prisma.run(auth, async (tx) => {
      await this.superOnly(tx, auth);
      const dialers = await tx.dialer.findMany({ where: { tenantId: auth.tenantId, company: true, deletedAt: null }, orderBy: { createdAt: 'asc' } });
      const state = (d: (typeof dialers)[number]): OrgIntegrationState => (!d.active ? 'disconnected' : d.status === 'CONNECTED' ? 'connected' : d.status === 'FAILED' ? 'error' : 'untested');
      return dialers.map((d) => ({ key: 'cloud_dialer', name: 'Dialer', category: 'telephony' as const, label: d.name, state: state(d), account: d.provider, lastTestedAt: d.statusAt?.toISOString() ?? null, href: '/app/calls?tab=settings' }));
    });
  }

  /**
   * Every connection the organisation has, wherever it was set up (ADR 0110): catalogue connections, the built-in apps
   * and own servers (email server, AI keys, WhatsApp, SMS, payments, DocuSign, SampBidx), company dialers, everyone's
   * mailboxes, API keys and outgoing webhooks. Only reads; each connection keeps its own setup screen.
   */
  async overview(auth: AuthContext): Promise<ConnectionsOverview> {
    // SMTP lives in Communication Settings (ADR 0116): move the older own server there before listing.
    await this.comm.reconcile(auth.tenantId, { force: true });
    return this.prisma.run(auth, async (tx) => {
      await this.superOnly(tx, auth);
      const tenantId = auth.tenantId;
      const [catalogue, orgRows, apps, dialers, mailboxes, keys, hooks] = await Promise.all([
        loadCatalogue(tx),
        tx.orgIntegration.findMany({ where: { tenantId } }),
        tx.appConnection.findMany({ where: { tenantId } }),
        tx.dialer.findMany({ where: { tenantId, company: true, deletedAt: null } }),
        tx.integrationConnection.findMany({ where: { tenantId, provider: { in: ['GOOGLE', 'MICROSOFT'] } } }),
        tx.apiKey.findMany({ where: { tenantId, revokedAt: null } }),
        tx.webhook.findMany({ where: { tenantId, deletedAt: null } }),
      ]);
      const emailConnections = await tx.emailConnection.findMany({ where: { tenantId, kind: 'SMTP' }, select: { kind: true, status: true, lastOkAt: true, lastError: true, lastErrorAt: true, address: true, createdAt: true } });
      const ids = new Set<string>();
      for (const r of orgRows) if (r.createdById) ids.add(r.createdById);
      for (const r of apps) ids.add(r.connectedById);
      for (const r of dialers) ids.add(r.userId);
      for (const r of mailboxes) ids.add(r.userId);
      for (const r of keys) ids.add(r.createdById);
      for (const r of hooks) ids.add(r.createdById);
      const people = new Map((await tx.user.findMany({ where: { id: { in: [...ids] } }, select: { id: true, name: true } })).map((p) => [p.id, p.name]));
      return overviewOf([
        ...orgRows.map((r) => {
          const e = catalogue.byKey.get(r.key);
          return catalogueRow(r, e, people, r.status === 'DISCONNECTED' ? null : this.webhookUrl(e, r.id));
        }),
        ...apps.filter((r) => r.provider !== 'SMTP').map((r) => appRow(r, people)),
        ...dialers.map((r) => dialerRow(r, people)),
        ...mailboxes.map((r) => mailboxRow(r, people, auth.userId)),
        communicationRow(emailConnections),
        ...keys.map((r) => apiKeyRow(r, people)),
        ...hooks.map((r) => webhookRow(r, people)),
      ]);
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
      const generated = ctx.catalogue.byKey.get(row.key)?.fields?.find((f) => f.generated);
      const secret = generated && row.status !== 'DISCONNECTED' && row.credentialsEncrypted ? this.open(row).secrets[generated.key] : undefined;
      return {
        ...base!,
        sharedSecret: generated && secret ? { label: generated.label, value: secret } : null,
        events: events.map((e) => ({ id: e.id, kind: e.kind, ok: e.ok, summary: e.summary, actor: e.actorLabel ?? actors.find((a) => a.id === e.actorUserId)?.name ?? null, createdAt: e.createdAt.toISOString() })),
        usage: usage.map((u) => ({ month: u.month, calls: u.calls, failures: u.failures })),
      };
    });
  }

  async find(tx: TenantTx, tenantId: string, id: string): Promise<OrgIntegration> {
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
      if (entry.auth?.type === 'oauth2') throw bad(`${entry.name} is connected by signing in. Press Connect ${entry.name}.`, 'SIGN_IN_REQUIRED');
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
      if (entry.auth?.type === 'oauth2') throw bad(`${entry.name} is connected by signing in. Press Connect ${entry.name}.`, 'SIGN_IN_REQUIRED');
      const a = this.usable(ctx, entry);
      await this.checkLimit(tx, auth.tenantId, entry, a);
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
      await this.afterConnect(tx, auth.tenantId, row.key);
      if (result) await this.bump(tx, row, true);
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'integration.connected', entityType: 'org_integration', entityId: row.id, metadata: { key: prep.entry.key, label: input.label }, meta });
      return row.id;
    });
    return this.detail(auth, id);
  }

  /** Refuses a new connection over the plan's (or the company's) limit. */
  async checkLimit(tx: TenantTx, tenantId: string, entry: IntegrationEntry, a: IntegrationAvailability): Promise<void> {
    if (a.maxConnections === null) return;
    const n = await tx.orgIntegration.count({ where: { tenantId, key: entry.key, status: { in: [...LIVE, 'CONNECTING'] } } });
    if (n >= a.maxConnections) throw new ForbiddenException({ code: 'INTEGRATION_LIMIT', message: `Your organisation has reached its limit of ${a.maxConnections} for ${entry.name}. Disconnect one first, or contact your administrator for more.` });
  }

  /** What connecting some entries switches on in SampForce: the Website Enquiry section for its organisation. */
  async afterConnect(tx: TenantTx, tenantId: string, key: string): Promise<void> {
    if (key === 'website_enquiries') await grantOptInFeature(tx, tenantId, 'website_enquiries');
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
      if (entry.auth?.type === 'oauth2' && input.values && Object.keys(input.values).length) throw bad(`To change ${entry.name}, press Reconnect and sign in again.`, 'SIGN_IN_REQUIRED');
      const saved = this.open(row);
      if (entry.auth?.type === 'oauth2') return { row, entry, oauthLabelOnly: true, ...saved };
      return { row, entry, oauthLabelOnly: false, ...splitValues(entry, input.values ?? {}, saved, true) };
    });
    if (prep.oauthLabelOnly) {
      await this.prisma.run(auth, async (tx) => {
        if (input.label && input.label !== prep.row.label) {
          await tx.orgIntegration.update({ where: { id }, data: { label: input.label, updatedById: auth.userId } });
          await this.event(tx, prep.row, { kind: 'updated', ok: true, summary: `Renamed to ${input.label}.`, actorUserId: auth.userId });
        }
      });
      return this.detail(auth, id);
    }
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
      await this.afterConnect(tx, auth.tenantId, row.key);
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
      if (row.status === 'PREPARED' || row.status === 'DISCONNECTED' || row.status === 'CONNECTING') throw new ConflictException({ code: 'NOT_CONNECTED', message: 'Connect it first.' });
      const entry = this.entry(ctx, row.key);
      this.usable(ctx, entry);
      const { config, secrets } = this.open(row);
      return { row, entry, values: { ...config, ...secrets } };
    });
    if (prep.entry.auth?.type === 'oauth2') {
      if (!this.oauthTester) throw new ConflictException({ code: 'NOT_READY', message: 'Sign-in connections cannot be tested right now.' });
      return this.oauthTester(auth, prep.row, prep.entry);
    }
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
