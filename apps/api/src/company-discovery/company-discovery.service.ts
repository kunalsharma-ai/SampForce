import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { type DiscoveredCompany, type DiscoveryProfile, type Prisma, transactionLock, type TenantTx } from '@dealflow/database';
import {
  companyInputSchema,
  companyNameKey,
  type CompanySize,
  DISCOVERY_CITIES,
  DISCOVERY_DAILY_COMPANIES,
  DISCOVERY_AUDIENCES,
  DISCOVERY_INDUSTRIES,
  DISCOVERY_OPTION_KINDS,
  DISCOVERY_PAGE,
  DISCOVERY_REFILL_BELOW,
  DISCOVERY_REGIONS,
  DISCOVERY_SERVICES,
  DISCOVERY_SOURCE_BY_KEY,
  DISCOVERY_SOURCE_DEFS,
  DISCOVERY_SOURCES,
  DISCOVERY_STATES,
  type DiscoveredCompanyCard,
  type DiscoveredStatus,
  type DiscoveryConvertResult,
  type DiscoveryFeed,
  type DiscoveryFeedQuery,
  type DiscoveryHistoryPage,
  type DiscoveryOptionInput,
  type DiscoveryOptionKind,
  type DiscoveryOptionRow,
  type DiscoveryOptions,
  type DiscoveryOptionUpdate,
  type DiscoveryProfileInput,
  type DiscoveryProfileRow,
  type DiscoverySearchResult,
  type DiscoverySettingsInput,
  type DiscoverySettingsView,
  type DiscoverySource,
  type DiscoverySourceTest,
  type DiscoverySourceTestInput,
  type DiscoveryUsage,
} from '@dealflow/types';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../common/auth-context';
import { SECRET_BOX, type SecretBox } from '../common/crypto';
import { API_ENV, type ApiEnv } from '../common/env';
import { PrismaService } from '../common/prisma.service';
import { CompaniesService } from '../crm/companies.service';
import { inSuperWorkspace } from '../crm/super-workspace';
import { allowedCountries, type Found, judge, scoreOf, sizeBand } from './match';
import { discoveryNet, type DiscoveryNet, SourceError } from './net';
import { buildPlan, PLAN_VERSION_KEY, type PlanItem, runItem, type SourceConfig, sourceReady, stepCost } from './sources';

/*
 * Company Discovery (ADR 0119): saved profiles, the backlog of found companies, searching the free sources, converting
 * into companies and the organisation's daily limits. Profiles, options and backlogs are private to the person who made
 * them; a company found for anyone in the organisation is never suggested again to anyone, so two people never chase
 * the same new company.
 */

type Ctx = { tenantId: string; userId: string };
type Cursor = Record<string, { next: number; done: boolean }>;
type Accepted = Found & { matched: string[]; score: number; nameKey: string; uniqueKey: string };

const SEARCH_BUDGET_MS = 25_000;
const REFILL_BUDGET_MS = 20_000;
const REFILL_EVERY_MS = 6 * 3600_000;
/** A new or changed profile is searched by the screen right away; the background refill waits this long so the two do not overlap. */
const FIRST_REFILL_DELAY_MS = 3 * 60_000;
const REFILL_AFTER_LIMIT_MS = 24 * 3600_000;

const today = () => new Date().toISOString().slice(0, 10);
const startOfToday = () => new Date(`${today()}T00:00:00.000Z`);
const notFound = () => new NotFoundException({ code: 'NOT_FOUND', message: 'Discovery profile not found.' });

@Injectable()
export class CompanyDiscoveryService {
  private readonly logger = new Logger(CompanyDiscoveryService.name);
  /** Profiles being searched right now in this server, so one profile never runs two searches at once. */
  /** Searches running in this process, by profile: a second request waits for the running one instead of starting another. */
  private readonly searching = new Map<string, Promise<Omit<DiscoverySearchResult, 'feed'>>>();
  private refill: Promise<void> | null = null;
  /** Tests replace the network. */
  net: DiscoveryNet;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly companies: CompaniesService,
    @Inject(SECRET_BOX) private readonly box: SecretBox,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {
    this.net = discoveryNet({ fixtureUrl: env.DISCOVERY_FIXTURE_URL, allowPrivate: env.ALLOW_PRIVATE_NETWORK_TARGETS });
  }

  private ctx(auth: AuthContext): Ctx {
    return { tenantId: auth.tenantId, userId: auth.userId };
  }

  // ─── Profiles ───

  async profiles(auth: AuthContext): Promise<DiscoveryProfileRow[]> {
    return this.prisma.run(this.ctx(auth), async (tx) => {
      const rows = await tx.discoveryProfile.findMany({ where: { tenantId: auth.tenantId, userId: auth.userId, deletedAt: null }, orderBy: { createdAt: 'asc' } });
      return Promise.all(rows.map((r) => this.profileRow(tx, r)));
    });
  }

  async createProfile(auth: AuthContext, input: DiscoveryProfileInput): Promise<DiscoveryProfileRow> {
    return this.prisma.run(this.ctx(auth), async (tx) => {
      const count = await tx.discoveryProfile.count({ where: { tenantId: auth.tenantId, userId: auth.userId, deletedAt: null } });
      if (count >= 25) throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'You can keep up to 25 discovery profiles. Delete one you no longer use.' });
      const row = await tx.discoveryProfile.create({ data: { ...profileData(input), tenantId: auth.tenantId, userId: auth.userId, nextRefillAt: new Date(Date.now() + FIRST_REFILL_DELAY_MS) } });
      await this.rememberCustom(tx, auth, input);
      return this.profileRow(tx, row);
    });
  }

  async updateProfile(auth: AuthContext, id: string, input: DiscoveryProfileInput): Promise<DiscoveryProfileRow> {
    return this.prisma.run(this.ctx(auth), async (tx) => {
      const before = await this.own(tx, auth, id);
      const data = profileData(input);
      // Changing what is searched starts the searches again from the beginning; the backlog stays.
      const searchChanged = (['industries', 'services', 'countries', 'regions', 'states', 'cities', 'audiences', 'includeKeywords', 'excludeKeywords', 'sources'] as const).some((k) => JSON.stringify(before[k]) !== JSON.stringify(data[k])) || before.requireWebsite !== data.requireWebsite;
      const row = await tx.discoveryProfile.update({
        where: { id },
        data: { ...data, ...(searchChanged ? { cursor: {}, exhausted: false, nextRefillAt: new Date(Date.now() + FIRST_REFILL_DELAY_MS) } : {}) },
      });
      await this.rememberCustom(tx, auth, input);
      return this.profileRow(tx, row);
    });
  }

  async deleteProfile(auth: AuthContext, id: string): Promise<void> {
    await this.prisma.run(this.ctx(auth), async (tx) => {
      await this.own(tx, auth, id);
      // Its found companies stay (marked as found), so they are never suggested again.
      await tx.discoveryProfile.update({ where: { id }, data: { deletedAt: new Date(), autoRefill: false, nextRefillAt: null } });
    });
  }

  private async own(tx: TenantTx, auth: AuthContext, id: string): Promise<DiscoveryProfile> {
    const row = await tx.discoveryProfile.findFirst({ where: { id, tenantId: auth.tenantId, userId: auth.userId, deletedAt: null } });
    if (!row) throw notFound();
    return row;
  }

  private async profileRow(tx: TenantTx, r: DiscoveryProfile): Promise<DiscoveryProfileRow> {
    const [backlog, converted, dismissed] = await Promise.all(
      (['NEW', 'CONVERTED', 'DISMISSED'] as const).map((status) => tx.discoveredCompany.count({ where: { tenantId: r.tenantId, profileId: r.id, status } })),
    );
    return {
      id: r.id,
      name: r.name,
      industries: r.industries,
      services: r.services,
      countries: r.countries,
      regions: r.regions,
      states: r.states,
      cities: r.cities,
      sizes: r.sizes as CompanySize[],
      foundedFrom: r.foundedFrom,
      foundedTo: r.foundedTo,
      audiences: r.audiences,
      includeKeywords: r.includeKeywords,
      excludeKeywords: r.excludeKeywords,
      requireWebsite: r.requireWebsite,
      sources: r.sources.filter((s): s is DiscoverySource => (DISCOVERY_SOURCES as readonly string[]).includes(s)),
      autoRefill: r.autoRefill,
      backlog: backlog!,
      converted: converted!,
      dismissed: dismissed!,
      lastSearchAt: r.lastSearchAt?.toISOString() ?? null,
      // Profiles searched with an older plan have new searches waiting.
      exhausted: r.exhausted && !!((r.cursor ?? {}) as Cursor)[PLAN_VERSION_KEY],
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  }

  // ─── Filter options ───

  async options(auth: AuthContext): Promise<DiscoveryOptions> {
    return this.prisma.run(this.ctx(auth), async (tx) => {
      const rows = await tx.discoveryOption.findMany({ where: { tenantId: auth.tenantId, userId: auth.userId }, orderBy: { createdAt: 'asc' } });
      const out: DiscoveryOptionRow[] = [];
      for (const kind of DISCOVERY_OPTION_KINDS) {
        for (const label of builtIns(kind)) {
          const own = rows.find((r) => r.kind === kind && r.builtIn === label);
          out.push({ id: own?.id ?? null, kind, label: own?.label ?? label, builtIn: label, hidden: own?.hidden ?? false });
        }
        for (const r of rows.filter((x) => x.kind === kind && !x.builtIn)) out.push({ id: r.id, kind, label: r.label, builtIn: null, hidden: r.hidden });
      }
      return { options: out };
    });
  }

  async addOption(auth: AuthContext, input: DiscoveryOptionInput): Promise<DiscoveryOptions> {
    await this.prisma.run(this.ctx(auth), async (tx) => {
      const builtIn = input.builtIn?.trim() || null;
      if (builtIn && !builtIns(input.kind).includes(builtIn)) throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'That ready-made option does not exist.' });
      const existing = await tx.discoveryOption.findMany({ where: { tenantId: auth.tenantId, userId: auth.userId, kind: input.kind } });
      if (builtIn) {
        const own = existing.find((r) => r.builtIn === builtIn);
        if (own) await tx.discoveryOption.update({ where: { id: own.id }, data: { label: input.label, hidden: input.hidden ?? own.hidden } });
        else await tx.discoveryOption.create({ data: { tenantId: auth.tenantId, userId: auth.userId, kind: input.kind, label: input.label, builtIn, hidden: input.hidden ?? false } });
        return;
      }
      const clash = existing.some((r) => r.label.toLowerCase() === input.label.toLowerCase()) || builtIns(input.kind).some((b) => b.toLowerCase() === input.label.toLowerCase());
      if (clash) throw new ConflictException({ code: 'DUPLICATE', message: 'This option is already in the list.' });
      await tx.discoveryOption.create({ data: { tenantId: auth.tenantId, userId: auth.userId, kind: input.kind, label: input.label, builtIn: null, hidden: input.hidden ?? false } });
    });
    return this.options(auth);
  }

  async updateOption(auth: AuthContext, id: string, input: DiscoveryOptionUpdate): Promise<DiscoveryOptions> {
    await this.prisma.run(this.ctx(auth), async (tx) => {
      const row = await tx.discoveryOption.findFirst({ where: { id, tenantId: auth.tenantId, userId: auth.userId } });
      if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Option not found.' });
      if (input.label && input.label.toLowerCase() !== row.label.toLowerCase()) {
        const others = await tx.discoveryOption.findMany({ where: { tenantId: auth.tenantId, userId: auth.userId, kind: row.kind, id: { not: id } } });
        if (others.some((r) => r.label.toLowerCase() === input.label!.toLowerCase())) throw new ConflictException({ code: 'DUPLICATE', message: 'This option is already in the list.' });
      }
      await tx.discoveryOption.update({ where: { id }, data: { ...(input.label ? { label: input.label } : {}), ...(input.hidden !== undefined ? { hidden: input.hidden } : {}) } });
    });
    return this.options(auth);
  }

  /** Deletes an option the person added; for a ready-made one, brings back its own name and shows it again. */
  async deleteOption(auth: AuthContext, id: string): Promise<DiscoveryOptions> {
    await this.prisma.run(this.ctx(auth), async (tx) => {
      const row = await tx.discoveryOption.findFirst({ where: { id, tenantId: auth.tenantId, userId: auth.userId } });
      if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Option not found.' });
      await tx.discoveryOption.delete({ where: { id } });
    });
    return this.options(auth);
  }

  /** Values typed into a profile that no list holds yet become the person's own options, for next time. */
  private async rememberCustom(tx: TenantTx, auth: AuthContext, input: DiscoveryProfileInput): Promise<void> {
    const wanted: [DiscoveryOptionKind, string[]][] = [
      ['industry', input.industries],
      ['service', input.services],
      ['audience', input.audiences],
      ['region', input.regions],
      ['state', input.states],
      ['city', input.cities],
      ['keyword', [...input.includeKeywords, ...input.excludeKeywords]],
    ];
    const rows = await tx.discoveryOption.findMany({ where: { tenantId: auth.tenantId, userId: auth.userId } });
    for (const [kind, values] of wanted) {
      const known = new Set([...builtIns(kind), ...rows.filter((r) => r.kind === kind).map((r) => r.label)].map((v) => v.toLowerCase()));
      for (const v of values) {
        if (known.has(v.toLowerCase())) continue;
        known.add(v.toLowerCase());
        await tx.discoveryOption.create({ data: { tenantId: auth.tenantId, userId: auth.userId, kind, label: v.slice(0, 80), builtIn: null } });
      }
    }
  }

  // ─── Settings and usage ───

  private async settingsRow(tx: TenantTx, tenantId: string) {
    return tx.discoverySettings.findUnique({ where: { tenantId } });
  }

  private effective(row: Awaited<ReturnType<CompanyDiscoveryService['settingsRow']>>): { cfg: SourceConfig; limits: Record<DiscoverySource, number>; companiesPerDay: number } {
    const saved = (row?.limits ?? {}) as Partial<Record<DiscoverySource, number>>;
    const limits = Object.fromEntries(DISCOVERY_SOURCE_DEFS.map((s) => [s.key, Math.min(s.maxPerDay, Math.max(0, saved[s.key] ?? s.defaultPerDay))])) as Record<DiscoverySource, number>;
    let googleKey: string | null = null;
    if (row?.googleKeyEncrypted) {
      try {
        googleKey = this.box.open(row.googleKeyEncrypted);
      } catch {
        googleKey = null;
      }
    }
    const own = row?.searxngUrl ?? null;
    return {
      cfg: { searxngUrl: own ?? this.env.SEARXNG_URL ?? null, searxngTrusted: own ? this.ownSearxng(own) : !!this.env.SEARXNG_URL, googleKey, googleCx: row?.googleCx ?? null },
      limits,
      companiesPerDay: Math.min(DISCOVERY_DAILY_COMPANIES.max, Math.max(DISCOVERY_DAILY_COMPANIES.min, row?.companiesPerDay ?? DISCOVERY_DAILY_COMPANIES.default)),
    };
  }

  /**
   * Whether a typed SearXNG address is the server's own SearXNG, which lives on the private network next to SampForce:
   * the host of SEARXNG_URL, or the "searxng" service of the deploy package. Any other private address stays refused,
   * so no organisation can make the server call into its network.
   */
  ownSearxng(url: string): boolean {
    let host: string;
    try {
      host = new URL(url).hostname.toLowerCase();
    } catch {
      return false;
    }
    const hosts = new Set(['searxng']);
    if (this.env.SEARXNG_URL) {
      try {
        hosts.add(new URL(this.env.SEARXNG_URL).hostname.toLowerCase());
      } catch {
        /* not a URL: only the default name */
      }
    }
    return hosts.has(host);
  }

  private async usageIn(tx: TenantTx, ctx: Ctx, eff: ReturnType<CompanyDiscoveryService['effective']>, enabled: DiscoverySource[] = [...DISCOVERY_SOURCES]): Promise<DiscoveryUsage> {
    const day = today();
    const rows = await tx.discoveryUsage.findMany({ where: { tenantId: ctx.tenantId, day } });
    const found = await tx.discoveredCompany.count({ where: { tenantId: ctx.tenantId, userId: ctx.userId, createdAt: { gte: startOfToday() } } });
    return {
      day,
      found,
      foundLimit: eff.companiesPerDay,
      sources: DISCOVERY_SOURCE_DEFS.map((s) => ({
        source: s.key,
        used: rows.find((r) => r.source === s.key)?.queries ?? 0,
        limit: eff.limits[s.key],
        max: s.maxPerDay,
        ready: sourceReady(s.key, eff.cfg),
        enabled: enabled.includes(s.key),
      })),
    };
  }

  private async mayManage(tx: TenantTx, auth: AuthContext): Promise<boolean> {
    return auth.permissions.includes('integrations:manage') && (await inSuperWorkspace(tx, auth));
  }

  async settings(auth: AuthContext): Promise<DiscoverySettingsView> {
    return this.prisma.run(this.ctx(auth), async (tx) => {
      const row = await this.settingsRow(tx, auth.tenantId);
      const eff = this.effective(row);
      return {
        searxngUrl: row?.searxngUrl ?? null,
        googleKeySet: !!row?.googleKeyEncrypted,
        googleKeyHint: row?.googleKeyHint ?? null,
        googleCx: row?.googleCx ?? null,
        limits: eff.limits,
        companiesPerDay: eff.companiesPerDay,
        canManage: await this.mayManage(tx, auth),
        usage: await this.usageIn(tx, this.ctx(auth), eff),
      };
    });
  }

  async updateSettings(auth: AuthContext, input: DiscoverySettingsInput, meta: RequestMeta): Promise<DiscoverySettingsView> {
    await this.prisma.run(this.ctx(auth), async (tx) => {
      if (!(await this.mayManage(tx, auth))) throw new ForbiddenException({ code: 'SUPER_WORKSPACE_ONLY', message: 'Discovery settings are changed by your organisation’s Super Workspace admin.' });
      const before = await this.settingsRow(tx, auth.tenantId);
      const limits = { ...((before?.limits ?? {}) as Record<string, number>) };
      for (const [k, v] of Object.entries(input.limits ?? {})) {
        if (v === undefined) continue;
        const def = DISCOVERY_SOURCE_BY_KEY[k as DiscoverySource];
        if (v > def.maxPerDay) throw new BadRequestException({ code: 'VALIDATION_FAILED', message: `${def.label} allows at most ${def.maxPerDay} look-ups a day.`, details: [{ path: `limits.${k}`, message: `At most ${def.maxPerDay}` }] });
        limits[k] = v;
      }
      const data: Prisma.DiscoverySettingsUncheckedUpdateInput = { limits, updatedById: auth.userId };
      if (input.searxngUrl !== undefined) data.searxngUrl = input.searxngUrl?.replace(/\/+$/, '') || null;
      if (input.googleCx !== undefined) data.googleCx = input.googleCx || null;
      if (input.googleApiKey !== undefined) {
        data.googleKeyEncrypted = input.googleApiKey ? this.box.seal(input.googleApiKey) : null;
        data.googleKeyHint = input.googleApiKey ? `…${input.googleApiKey.slice(-4)}` : null;
      }
      if (input.companiesPerDay !== undefined) data.companiesPerDay = input.companiesPerDay;
      if (before) await tx.discoverySettings.update({ where: { tenantId: auth.tenantId }, data });
      else await tx.discoverySettings.create({ data: { ...(data as Prisma.DiscoverySettingsUncheckedCreateInput), tenantId: auth.tenantId } });
      await this.audit.record(tx, {
        tenantId: auth.tenantId, actorUserId: auth.userId, action: 'company_discovery.settings_changed', entityType: 'discovery_settings', entityId: auth.tenantId,
        metadata: { limits, companiesPerDay: input.companiesPerDay ?? null, searxng: input.searxngUrl !== undefined, googleKey: input.googleApiKey === undefined ? 'kept' : input.googleApiKey ? 'set' : 'removed' }, meta,
      });
    });
    return this.settings(auth);
  }

  /** One small search through a source, to show whether it is set up right. Counts against its daily limit. */
  async testSource(auth: AuthContext, input: DiscoverySourceTestInput): Promise<DiscoverySourceTest> {
    const { source } = input;
    const eff = await this.prisma.run(this.ctx(auth), async (tx) => {
      if (!(await this.mayManage(tx, auth))) throw new ForbiddenException({ code: 'SUPER_WORKSPACE_ONLY', message: 'Discovery settings are changed by your organisation’s Super Workspace admin.' });
      return this.effective(await this.settingsRow(tx, auth.tenantId));
    });
    // What is typed in the box is tested, saved or not; an empty box tests what is saved (or the server's own SearXNG).
    const typedUrl = input.searxngUrl?.trim().replace(/\/+$/, '');
    if (source === 'searxng' && typedUrl) eff.cfg = { ...eff.cfg, searxngUrl: typedUrl, searxngTrusted: this.ownSearxng(typedUrl) };
    if (source === 'google') {
      if (input.googleApiKey?.trim()) eff.cfg = { ...eff.cfg, googleKey: input.googleApiKey.trim() };
      if (input.googleCx?.trim()) eff.cfg = { ...eff.cfg, googleCx: input.googleCx.trim() };
    }
    if (!sourceReady(source, eff.cfg)) return { source, ok: false, message: source === 'google' ? 'Add the Google key and search engine ID first.' : 'Add the SearXNG address first.', results: 0 };
    const item: PlanItem = { key: 'test', source, term: 'market research', context: null, place: source === 'osm' ? { kind: 'city', label: 'London', country: 'GB' } : source === 'gleif' ? { kind: 'country', label: 'United Kingdom', country: 'GB' } : { kind: 'any', label: '', country: null } };
    try {
      const ans = await runItem(this.net, eff.cfg, item, 0, []);
      await this.prisma.run(this.ctx(auth), (tx) => this.countUsage(tx, auth.tenantId, { [source]: stepCost(source) }, {}));
      return { source, ok: true, message: ans.found.length ? `Working: the test search found ${ans.found.length} results.` : 'Connected, but the test search found nothing.', results: ans.found.length };
    } catch (err) {
      return { source, ok: false, message: err instanceof SourceError ? err.message : 'The test search failed.', results: 0 };
    }
  }

  private async countUsage(tx: TenantTx, tenantId: string, queries: Partial<Record<DiscoverySource, number>>, found: Partial<Record<DiscoverySource, number>>): Promise<void> {
    const day = today();
    for (const source of DISCOVERY_SOURCES) {
      const q = queries[source] ?? 0;
      const f = found[source] ?? 0;
      if (!q && !f) continue;
      await tx.discoveryUsage.upsert({
        where: { tenantId_day_source: { tenantId, day, source } },
        create: { tenantId, day, source, queries: q, found: f },
        update: { queries: { increment: q }, found: { increment: f } },
      });
    }
  }

  // ─── The list ───

  async feed(auth: AuthContext, profileId: string): Promise<DiscoveryFeed> {
    return this.feedFor(this.ctx(auth), profileId);
  }

  private async feedFor(ctx: Ctx, profileId: string, removed = false): Promise<DiscoveryFeed> {
    return this.prisma.run(ctx, async (tx) => {
      // A profile that was just removed because it is done still answers this one last time.
      const profile = await tx.discoveryProfile.findFirst({ where: { id: profileId, tenantId: ctx.tenantId, userId: ctx.userId, ...(removed ? {} : { deletedAt: null }) } });
      if (!profile) throw notFound();
      // Companies someone added to the CRM since they were found leave the list on their own.
      let cards: DiscoveredCompany[] = [];
      for (let round = 0; round < 4; round++) {
        cards = await tx.discoveredCompany.findMany({ where: { tenantId: ctx.tenantId, profileId, status: 'NEW' }, orderBy: [{ score: 'desc' }, { createdAt: 'asc' }], take: DISCOVERY_PAGE });
        const inCrm = await crmMatches(tx, ctx.tenantId, cards);
        if (!inCrm.size) break;
        for (const [id, company] of inCrm) await tx.discoveredCompany.update({ where: { id }, data: { status: 'IN_CRM', companyId: company.id, decidedAt: new Date() } });
      }
      const eff = this.effective(await this.settingsRow(tx, ctx.tenantId));
      return { profile: await this.profileRow(tx, profile), cards: cards.map((c) => card(c, null)), usage: await this.usageIn(tx, ctx, eff, profile.sources as DiscoverySource[]), ...(removed ? { profileRemoved: true } : {}) };
    });
  }

  /** Converted, Not relevant or Already in CRM companies of a profile, newest decision first. */
  async history(auth: AuthContext, profileId: string, q: DiscoveryFeedQuery): Promise<DiscoveryHistoryPage> {
    return this.prisma.run(this.ctx(auth), async (tx) => {
      await this.own(tx, auth, profileId);
      const where: Prisma.DiscoveredCompanyWhereInput = { tenantId: auth.tenantId, profileId, status: q.status, ...(q.q ? { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { domain: { contains: q.q.toLowerCase() } }] } : {}) };
      const [rows, total] = await Promise.all([
        tx.discoveredCompany.findMany({ where, orderBy: q.status === 'NEW' ? [{ score: 'desc' }, { createdAt: 'asc' }] : [{ decidedAt: 'desc' }], skip: q.offset, take: q.limit }),
        tx.discoveredCompany.count({ where }),
      ]);
      const ids = rows.map((r) => r.companyId).filter((x): x is string => !!x);
      const companies = new Map((await tx.company.findMany({ where: { id: { in: ids }, tenantId: auth.tenantId }, select: { id: true, name: true } })).map((c) => [c.id, c]));
      return { rows: rows.map((r) => card(r, r.companyId ? (companies.get(r.companyId) ?? null) : null)), total };
    });
  }

  // ─── Decisions ───

  async dismiss(auth: AuthContext, profileId: string, ids: string[]): Promise<DiscoveryFeed> {
    await this.prisma.run(this.ctx(auth), async (tx) => {
      await this.own(tx, auth, profileId);
      await tx.discoveredCompany.updateMany({ where: { id: { in: ids }, tenantId: auth.tenantId, profileId, status: 'NEW' }, data: { status: 'DISMISSED', decidedAt: new Date(), decidedById: auth.userId } });
    });
    return this.feedFor(this.ctx(auth), profileId, await this.removeIfDone(this.ctx(auth), profileId));
  }

  /**
   * A profile is done once its list is empty and at least one of its companies was converted: it is removed on its
   * own, like Delete profile (its found companies stay marked, so they are never suggested again). Returns whether it
   * was removed.
   */
  private async removeIfDone(ctx: Ctx, profileId: string): Promise<boolean> {
    return this.prisma.run(ctx, async (tx) => {
      const where = { tenantId: ctx.tenantId, profileId };
      const [waiting, converted] = await Promise.all([tx.discoveredCompany.count({ where: { ...where, status: 'NEW' } }), tx.discoveredCompany.count({ where: { ...where, status: 'CONVERTED' } })]);
      if (waiting > 0 || converted === 0) return false;
      const done = await tx.discoveryProfile.updateMany({ where: { id: profileId, tenantId: ctx.tenantId, userId: ctx.userId, deletedAt: null }, data: { deletedAt: new Date(), autoRefill: false, nextRefillAt: null } });
      return done.count > 0;
    });
  }

  /** Puts Not relevant companies back in the list. */
  async restore(auth: AuthContext, profileId: string, ids: string[]): Promise<DiscoveryFeed> {
    await this.prisma.run(this.ctx(auth), async (tx) => {
      await this.own(tx, auth, profileId);
      await tx.discoveredCompany.updateMany({ where: { id: { in: ids }, tenantId: auth.tenantId, profileId, status: 'DISMISSED' }, data: { status: 'NEW', decidedAt: null, decidedById: null } });
    });
    return this.feed(auth, profileId);
  }

  /**
   * Creates each chosen company in Companies with its name, website, country, city and the industry it matched, owned
   * by the caller. Creating it queues the usual auto-fill (ADR 0076), which fills the rest from its website; nothing
   * here changes how auto-fill works. Each company is converted on its own, so one failure never stops the others.
   */
  async convert(auth: AuthContext, profileId: string, ids: string[], meta: RequestMeta): Promise<DiscoveryConvertResult> {
    if (!auth.permissions.includes('companies:write')) throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Your role cannot create companies.' });
    const ctx = this.ctx(auth);
    const { profile, rows } = await this.prisma.run(ctx, async (tx) => {
      const profile = await this.own(tx, auth, profileId);
      const rows = await tx.discoveredCompany.findMany({ where: { id: { in: ids }, tenantId: auth.tenantId, profileId, status: 'NEW' } });
      return { profile, rows };
    });
    const result: Omit<DiscoveryConvertResult, 'feed'> = { converted: [], alreadyInCrm: [], failed: [] };
    for (const row of rows) {
      try {
        await this.prisma.run(ctx, async (tx) => {
          await transactionLock(tx, `discovery:convert:${auth.tenantId}`);
          const fresh = await tx.discoveredCompany.findFirst({ where: { id: row.id, status: 'NEW' } });
          if (!fresh) return;
          const match = (await crmMatches(tx, auth.tenantId, [fresh])).get(fresh.id);
          if (match) {
            await tx.discoveredCompany.update({ where: { id: fresh.id }, data: { status: 'IN_CRM', companyId: match.id, decidedAt: new Date(), decidedById: auth.userId } });
            result.alreadyInCrm.push({ id: fresh.id, company: match });
            return;
          }
          const input = companyInput(fresh, profile);
          let companyId: string;
          try {
            companyId = await this.companies.createIn(tx, auth, input, meta);
          } catch (err) {
            // The organisation's duplicate rule (ADR 0118) refuses a company someone saved a moment ago.
            if (err instanceof ConflictException) {
              await tx.discoveredCompany.update({ where: { id: fresh.id }, data: { status: 'IN_CRM', decidedAt: new Date(), decidedById: auth.userId } });
              result.alreadyInCrm.push({ id: fresh.id, company: null });
              return;
            }
            throw err;
          }
          await tx.discoveredCompany.update({ where: { id: fresh.id }, data: { status: 'CONVERTED', companyId, decidedAt: new Date(), decidedById: auth.userId } });
          await this.audit.record(tx, {
            tenantId: auth.tenantId, actorUserId: auth.userId, action: 'company_discovery.converted', entityType: 'company', entityId: companyId,
            metadata: { discoveredId: fresh.id, profileId, source: fresh.source, sourceUrl: fresh.sourceUrl, matched: fresh.matched }, meta,
          });
          result.converted.push({ id: fresh.id, companyId, companyName: input.name });
        });
      } catch (err) {
        const e = err as { response?: { message?: string }; message?: string };
        this.logger.warn(`Convert ${row.id} failed: ${e.message ?? String(err)}`);
        result.failed.push({ id: row.id, message: e.response?.message ?? 'This company could not be created.' });
      }
    }
    const removed = result.converted.length > 0 || result.alreadyInCrm.length > 0 ? await this.removeIfDone(ctx, profileId) : false;
    return { ...result, feed: await this.feedFor(ctx, profileId, removed) };
  }

  // ─── Searching ───

  async search(auth: AuthContext, profileId: string): Promise<DiscoverySearchResult> {
    const outcome = await this.searchFor(this.ctx(auth), profileId, DISCOVERY_PAGE, SEARCH_BUDGET_MS);
    return { ...outcome, feed: await this.feed(auth, profileId) };
  }

  /**
   * Runs the profile's searches from where they stopped until `want` new companies are saved, the time is up, the
   * daily limits are reached or every search is done.
   */
  async searchFor(ctx: Ctx, profileId: string, want: number, budgetMs: number): Promise<Omit<DiscoverySearchResult, 'feed'>> {
    const running = this.searching.get(profileId);
    if (running) return running;
    const run = this.runSearch(ctx, profileId, want, budgetMs).finally(() => this.searching.delete(profileId));
    this.searching.set(profileId, run);
    return run;
  }

  private async runSearch(ctx: Ctx, profileId: string, want: number, budgetMs: number): Promise<Omit<DiscoverySearchResult, 'feed'>> {
    const started = Date.now();
    const { profile, eff, usage } = await this.prisma.run(ctx, async (tx) => {
      const profile = await tx.discoveryProfile.findFirst({ where: { id: profileId, tenantId: ctx.tenantId, userId: ctx.userId, deletedAt: null } });
      if (!profile) throw notFound();
      const eff = this.effective(await this.settingsRow(tx, ctx.tenantId));
      return { profile, eff, usage: await this.usageIn(tx, ctx, eff) };
    });
    const queries: Partial<Record<DiscoverySource, number>> = {};
    const foundBy: Partial<Record<DiscoverySource, number>> = {};
    const errors: { source: DiscoverySource; message: string }[] = [];
    let added = 0;
    let skippedKnown = 0;
    let skippedNoMatch = 0;
    const enabled = (profile.sources as DiscoverySource[]).filter((s) => sourceReady(s, eff.cfg));
    const left = Object.fromEntries(usage.sources.map((s) => [s.source, Math.max(0, s.limit - s.used)])) as Record<DiscoverySource, number>;
    const remaining = Math.max(0, usage.foundLimit - usage.found);
    const finish = async (stop: DiscoverySearchResult['stop'], cursor: Cursor | null, exhausted = false) => {
      await this.prisma.run(ctx, async (tx) => {
        await this.countUsage(tx, ctx.tenantId, queries, foundBy);
        const nextRefill = new Date(Date.now() + (stop === 'daily_companies' || stop === 'daily_sources' ? REFILL_AFTER_LIMIT_MS : REFILL_EVERY_MS));
        await tx.discoveryProfile.update({ where: { id: profileId }, data: { lastSearchAt: new Date(), ...(cursor ? { cursor: cursor as Prisma.InputJsonValue } : {}), exhausted, nextRefillAt: exhausted ? null : nextRefill } });
      });
      return { added, queries, skippedKnown, skippedNoMatch, stop, errors };
    };
    if (!enabled.length) return finish('no_sources', null, profile.exhausted);
    if (remaining <= 0) return finish('daily_companies', null, profile.exhausted);
    want = Math.min(want, remaining);
    const plan = buildPlan(profile, enabled);
    const saved = (profile.cursor ?? {}) as Cursor;
    // Searches of an older plan are started again: the new plan asks other questions.
    const cursor: Cursor = saved[PLAN_VERSION_KEY] ? { ...saved } : { [PLAN_VERSION_KEY]: { next: 0, done: true } };
    const countries = allowedCountries(profile);
    const failed = new Set<DiscoverySource>();
    let limited = false;
    let timedOut = false;
    let deferred = false;
    // Each pass asks every unfinished search for one more page, so one search mixes terms, places and sources.
    for (let pass = 0; pass < 20 && added < want && !timedOut; pass++) {
      let stepped = false;
      for (const item of plan) {
        if (added >= want) break;
        if (Date.now() - started > budgetMs) {
          timedOut = true;
          break;
        }
        const at = cursor[item.key] ?? { next: 0, done: false };
        if (at.done || failed.has(item.source)) continue;
        // The map can take up to 30 seconds to answer; it waits for the next search rather than overrun this one.
        if (item.source === 'osm' && budgetMs - (Date.now() - started) < 20_000) {
          deferred = true;
          continue;
        }
        const cost = stepCost(item.source);
        if (left[item.source] < cost) {
          limited = true;
          continue;
        }
        stepped = true;
        left[item.source] -= cost;
        queries[item.source] = (queries[item.source] ?? 0) + cost;
        let answer;
        try {
          answer = await runItem(this.net, eff.cfg, item, at.next, profile.excludeKeywords);
        } catch (err) {
          failed.add(item.source);
          errors.push({ source: item.source, message: err instanceof SourceError ? err.message : 'The search failed.' });
          if (!(err instanceof SourceError)) this.logger.warn(`Discovery ${item.source} failed: ${(err as Error).message}`);
          continue;
        }
        cursor[item.key] = answer.next === null ? { next: 0, done: true } : { next: answer.next, done: false };
        const accepted: Accepted[] = [];
        for (const f of answer.found) {
          const verdict = judge(f, profile, countries);
          const nameKey = companyNameKey(f.name);
          if (!verdict.ok || !nameKey) {
            skippedNoMatch++;
            continue;
          }
          accepted.push({ ...f, matched: verdict.matched, score: scoreOf(f, verdict.matched), nameKey, uniqueKey: f.domain ? `d:${f.domain}` : `n:${nameKey}` });
        }
        if (!accepted.length) continue;
        const saved = await this.save(ctx, profile, accepted, want - added);
        added += saved.added;
        skippedKnown += saved.known;
        foundBy[item.source] = (foundBy[item.source] ?? 0) + saved.added;
      }
      if (!stepped) break;
    }
    const allDone = plan.every((i) => cursor[i.key]?.done);
    const stop: DiscoverySearchResult['stop'] = added >= want ? (want < DISCOVERY_PAGE && remaining <= want ? 'daily_companies' : 'enough') : timedOut || deferred ? 'time' : allDone ? 'exhausted' : limited ? 'daily_sources' : errors.length ? 'errors' : 'exhausted';
    return finish(stop, cursor, allDone);
  }

  /** Saves found companies the organisation has never seen, best first, up to `cap`. */
  private async save(ctx: Ctx, profile: DiscoveryProfile, accepted: Accepted[], cap: number): Promise<{ added: number; known: number }> {
    return this.prisma.run(ctx, async (tx) => {
      await transactionLock(tx, `discovery:save:${ctx.tenantId}`);
      const uniqueKeys = [...new Set(accepted.map((a) => a.uniqueKey))];
      const nameKeys = [...new Set(accepted.map((a) => a.nameKey))];
      const domains = [...new Set(accepted.map((a) => a.domain).filter((d): d is string => !!d))];
      const seen = await tx.discoveredCompany.findMany({ where: { tenantId: ctx.tenantId, OR: [{ uniqueKey: { in: uniqueKeys } }, { nameKey: { in: nameKeys } }] }, select: { uniqueKey: true, nameKey: true } });
      const inCrm = await tx.company.findMany({
        where: { tenantId: ctx.tenantId, deletedAt: null, OR: [{ nameKey: { in: nameKeys } }, ...(domains.length ? [{ matchKeys: { hasSome: domains.map((d) => `d:${d}`) } }] : [])] },
        select: { nameKey: true, matchKeys: true },
      });
      const takenKeys = new Set([...seen.map((s) => s.uniqueKey), ...inCrm.flatMap((c) => c.matchKeys.filter((k) => k.startsWith('d:')))]);
      const takenNames = new Set([...seen.map((s) => s.nameKey), ...inCrm.map((c) => c.nameKey).filter((k): k is string => !!k)]);
      let added = 0;
      let known = 0;
      for (const a of [...accepted].sort((x, y) => y.score - x.score)) {
        if (takenKeys.has(a.uniqueKey) || takenNames.has(a.nameKey) || (a.domain && takenKeys.has(`d:${a.domain}`))) {
          known++;
          continue;
        }
        if (added >= cap) continue;
        takenKeys.add(a.uniqueKey);
        takenNames.add(a.nameKey);
        await tx.discoveredCompany.create({
          data: {
            tenantId: ctx.tenantId,
            profileId: profile.id,
            userId: profile.userId,
            name: a.name.slice(0, 200),
            nameKey: a.nameKey,
            uniqueKey: a.uniqueKey,
            website: a.website,
            domain: a.domain,
            country: a.country,
            state: a.state?.slice(0, 120) ?? null,
            city: a.city?.slice(0, 120) ?? null,
            industry: a.industry?.slice(0, 120) ?? null,
            description: a.description?.slice(0, 500) ?? null,
            foundedYear: a.foundedYear,
            employees: a.employees,
            size: a.employees != null ? sizeBand(a.employees) : null,
            matched: a.matched,
            score: a.score,
            source: a.source,
            sourceUrl: a.sourceUrl,
            sourceRef: a.sourceRef,
          },
        });
        added++;
      }
      return { added, known };
    });
  }

  // ─── Background refill ───

  /**
   * Starts a background refill of profiles whose backlog runs low (at most one at a time per server), so new companies
   * are waiting the next morning without anyone pressing Search. Returns how many refills it started.
   */
  runDue(): number {
    if (!this.env.DISCOVERY_AUTO_REFILL || this.refill) return 0;
    this.refill = this.refillDue()
      .catch((err: Error) => this.logger.warn(`Discovery refill failed: ${err.message}`))
      .finally(() => {
        this.refill = null;
      });
    return 1;
  }

  async settle(): Promise<void> {
    await this.refill;
  }

  private async refillDue(): Promise<void> {
    const due = await this.prisma.run({ workerScan: true }, (tx) =>
      tx.discoveryProfile.findMany({ where: { deletedAt: null, autoRefill: true, exhausted: false, nextRefillAt: { not: null, lte: new Date() } }, orderBy: { nextRefillAt: 'asc' }, take: 3, select: { id: true, tenantId: true, userId: true } }),
    );
    for (const p of due) {
      const ctx = { tenantId: p.tenantId, userId: p.userId };
      const backlog = await this.prisma.run(ctx, (tx) => tx.discoveredCompany.count({ where: { tenantId: p.tenantId, profileId: p.id, status: 'NEW' } }));
      if (backlog >= DISCOVERY_REFILL_BELOW) {
        await this.prisma.run(ctx, (tx) => tx.discoveryProfile.update({ where: { id: p.id }, data: { nextRefillAt: new Date(Date.now() + REFILL_EVERY_MS) } }));
        continue;
      }
      await this.searchFor(ctx, p.id, DISCOVERY_REFILL_BELOW * 2 - backlog, REFILL_BUDGET_MS);
    }
  }
}

// ─── Helpers ───

function builtIns(kind: DiscoveryOptionKind): string[] {
  switch (kind) {
    case 'industry':
      return DISCOVERY_INDUSTRIES.map((i) => i.label);
    case 'service':
      return [...DISCOVERY_SERVICES];
    case 'audience':
      return DISCOVERY_AUDIENCES.map((a) => a.label);
    case 'region':
      return [...DISCOVERY_REGIONS];
    case 'state':
      return [...new Set(Object.values(DISCOVERY_STATES).flat())];
    case 'city':
      return [...new Set(Object.values(DISCOVERY_CITIES).flat())];
    case 'keyword':
      return [];
  }
}

function profileData(input: DiscoveryProfileInput) {
  const uniq = (xs: string[]) => [...new Map(xs.map((x) => [x.toLowerCase(), x.trim()])).values()];
  return {
    name: input.name,
    industries: uniq(input.industries),
    services: uniq(input.services),
    countries: [...new Set(input.countries)],
    regions: uniq(input.regions),
    states: uniq(input.states),
    cities: uniq(input.cities),
    sizes: [...new Set(input.sizes)],
    foundedFrom: input.foundedFrom ?? null,
    foundedTo: input.foundedTo ?? null,
    audiences: uniq(input.audiences),
    includeKeywords: uniq(input.includeKeywords),
    excludeKeywords: uniq(input.excludeKeywords),
    requireWebsite: input.requireWebsite,
    sources: [...new Set(input.sources)],
    autoRefill: input.autoRefill,
  };
}

/** Found companies that are in the CRM now (by name or website), with the CRM company. */
async function crmMatches(tx: TenantTx, tenantId: string, rows: Pick<DiscoveredCompany, 'id' | 'nameKey' | 'domain'>[]): Promise<Map<string, { id: string; name: string }>> {
  const out = new Map<string, { id: string; name: string }>();
  if (!rows.length) return out;
  const domains = rows.map((r) => r.domain).filter((d): d is string => !!d);
  const companies = await tx.company.findMany({
    where: { tenantId, deletedAt: null, OR: [{ nameKey: { in: rows.map((r) => r.nameKey) } }, ...(domains.length ? [{ matchKeys: { hasSome: domains.map((d) => `d:${d}`) } }] : [])] },
    select: { id: true, name: true, nameKey: true, matchKeys: true },
  });
  for (const r of rows) {
    const c = companies.find((x) => x.nameKey === r.nameKey || (r.domain && x.matchKeys.includes(`d:${r.domain}`)));
    if (c) out.set(r.id, { id: c.id, name: c.name });
  }
  return out;
}

function card(r: DiscoveredCompany, company: { id: string; name: string } | null): DiscoveredCompanyCard {
  return {
    id: r.id,
    name: r.name,
    website: r.website,
    domain: r.domain,
    country: r.country,
    state: r.state,
    city: r.city,
    industry: r.industry,
    description: r.description,
    foundedYear: r.foundedYear,
    employees: r.employees,
    size: (r.size as CompanySize | null) ?? null,
    matched: r.matched,
    source: r.source as DiscoverySource,
    sourceUrl: r.sourceUrl,
    status: r.status as DiscoveredStatus,
    company,
    foundAt: r.createdAt.toISOString(),
    decidedAt: r.decidedAt?.toISOString() ?? null,
  };
}

/** The new company's details: what was found, with the industry named in the person's own words when it matched one. */
function companyInput(r: DiscoveredCompany, profile: DiscoveryProfile) {
  const industry = profile.industries.find((i) => r.matched.includes(i)) ?? r.industry ?? profile.industries[0] ?? null;
  const source = DISCOVERY_SOURCE_BY_KEY[r.source as DiscoverySource]?.label ?? r.source;
  const base = {
    name: r.name.slice(0, 200),
    country: r.country ?? undefined,
    industry: industry?.slice(0, 120) ?? undefined,
    city: r.city?.slice(0, 120) ?? undefined,
    state: r.state?.slice(0, 120) ?? undefined,
    foundedYear: r.foundedYear ?? undefined,
    notes: `Found by Company Discovery (${source}) for “${profile.name}”. Matched: ${r.matched.join(', ') || 'your filters'}.${r.sourceUrl ? ` Source: ${r.sourceUrl}` : ''}`.slice(0, 5000),
  };
  // Each detail is optional: one the company form cannot take is left out rather than failing the convert.
  const tries = [{ ...base, website: r.website ?? undefined }, base, { name: base.name, notes: base.notes, website: r.website ?? undefined }, { name: base.name, notes: base.notes }];
  for (const t of tries) {
    const parsed = companyInputSchema.safeParse(t);
    if (parsed.success) return parsed.data;
  }
  throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'This company’s name cannot be saved.' });
}
