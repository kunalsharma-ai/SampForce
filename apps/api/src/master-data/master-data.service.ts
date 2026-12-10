import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import type { Prisma, TenantTx } from '@dealflow/database';
import {
  GEO_COUNTRIES,
  geoCountry,
  isGeoKind,
  type MasterImportInput,
  type MasterImportCode,
  type MasterImportOutcome,
  type MasterImportResult,
  type MasterImportResultRow,
  masterImportSchema,
  type MasterKind,
  masterKey,
  type MasterListQuery,
  type MasterListResponse,
  masterScope,
  type MasterUnlisted,
  type MasterValueInput,
  masterValueInputSchema,
  type MasterValueRow,
  type MasterValueUpdate,
  masterValueUpdateSchema,
  normaliseEmailPattern,
  type GuardedKind,
  isGuardedKind,
  canonicalWords,
  MasterMatcher,
  tidyMasterName,
  SEED_BUSINESS_CATEGORIES,
  SEED_COMPANY_SIZES,
  SEED_COMPANY_TYPES,
  SEED_EMAIL_PATTERNS,
  SEED_JOB_TITLES,
} from '@dealflow/types';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../common/auth-context';
import { PrismaService } from '../common/prisma.service';
import { notFound } from '../crm/crm-helpers';
import { personRefs } from '../crm/visibility';
import { mergedSeed } from './profile-lists';

/** Raise when the ready-made lists grow: workspaces get the new values (never the removed or renamed ones back). */
export const MASTER_SEED_VERSION = 2;

type Row = Awaited<ReturnType<TenantTx['masterValue']['findFirstOrThrow']>>;

/** Where each list is used: the collection and the stored fields (scalars and arrays) holding the value's name. */
const USAGE: Partial<Record<MasterKind, { collection: 'companies' | 'contacts'; scalars: string[]; arrays: string[] }>> = {
  INDUSTRY: { collection: 'companies', scalars: ['industry'], arrays: ['industries'] },
  BUSINESS_CATEGORY: { collection: 'companies', scalars: ['business_category'], arrays: ['business_categories'] },
  COMPANY_TYPE: { collection: 'companies', scalars: ['company_type'], arrays: [] },
  COMPANY_SIZE: { collection: 'companies', scalars: ['company_size'], arrays: [] },
  EMAIL_PATTERN: { collection: 'companies', scalars: ['email_pattern'], arrays: [] },
  DEPARTMENT: { collection: 'contacts', scalars: ['department'], arrays: [] },
  // A contact's designation is its job_title field (the one field forms show as Designation, ADR 0151); the
  // standard `designation` field some records also carry counts too.
  DESIGNATION: { collection: 'contacts', scalars: ['job_title', 'designation'], arrays: [] },
};

/** The Prisma field names behind USAGE, for renaming records. */
const RENAME: Partial<Record<MasterKind, { model: 'company' | 'contact'; scalars: string[]; arrays: string[] }>> = {
  INDUSTRY: { model: 'company', scalars: ['industry'], arrays: ['industries'] },
  BUSINESS_CATEGORY: { model: 'company', scalars: ['businessCategory'], arrays: ['businessCategories'] },
  COMPANY_TYPE: { model: 'company', scalars: ['companyType'], arrays: [] },
  COMPANY_SIZE: { model: 'company', scalars: ['companySize'], arrays: [] },
  DEPARTMENT: { model: 'contact', scalars: ['department'], arrays: [] },
  DESIGNATION: { model: 'contact', scalars: ['jobTitle', 'designation'], arrays: [] },
};

const notDeleted = { $or: [{ deleted_at: null }, { deleted_at: { $exists: false } }] };
const can = (auth: AuthContext, p: string) => auth.permissions.includes(p);

/**
 * Master Data lists (ADR 0128). Everyone who uses the CRM reads them (the pickers); people who create companies or
 * contacts may add values while they work, so a new department or status is there for everyone at once; changing,
 * deactivating, deleting, importing and adding countries need crm:configure. Every change is audited.
 */
@Injectable()
export class MasterDataService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  canManage(auth: AuthContext): boolean {
    return can(auth, 'crm:configure');
  }

  canAdd(auth: AuthContext, kind: MasterKind): boolean {
    if (this.canManage(auth)) return true;
    if (kind === 'COUNTRY') return false;
    return can(auth, 'companies:write') || can(auth, 'contacts:write');
  }

  /**
   * Whether a new value of this list goes in at once. Industries, departments and designations need an administrator
   * (ADR 0151): anyone else's new value is sent for approval instead.
   */
  addsDirectly(auth: AuthContext, kind: MasterKind): boolean {
    return this.canManage(auth) || !isGuardedKind(kind);
  }

  private readonly seeded = new Set<string>();
  private readonly seeding = new Map<string, Promise<void>>();

  /**
   * Seeds a workspace's lists once, in their own transaction, before the caller's. The first visit fires several list
   * requests at once (department and designation pickers, MarketSphere); without this each one copied the ~8,000
   * ready-made values in parallel transactions that conflicted and held the API up for seconds.
   */
  async seedFor(tenantId: string): Promise<void> {
    if (this.seeded.has(tenantId)) return;
    let pending = this.seeding.get(tenantId);
    if (!pending) {
      pending = this.prisma
        .run({ tenantId }, (tx) => this.ensureSeed(tx, tenantId), { timeoutMs: 120_000 })
        .then(() => void this.seeded.add(tenantId))
        .finally(() => this.seeding.delete(tenantId));
      this.seeding.set(tenantId, pending);
    }
    await pending;
  }

  /** Copies in the ready-made values this workspace has not had yet. Values someone deleted come back only with a new seed version. */
  async ensureSeed(tx: TenantTx, tenantId: string): Promise<void> {
    const state = await tx.masterDataState.findFirst({ where: { tenantId } });
    if (state && state.seedVersion >= MASTER_SEED_VERSION) return;
    const existing = await tx.masterValue.findMany({ where: { tenantId }, select: { id: true, kind: true, key: true, scope: true } });
    const have = new Map(existing.map((r) => [`${r.kind}|${r.scope}|${r.key}`, r.id]));
    const rows: Prisma.MasterValueCreateManyInput[] = [];
    const add = (kind: MasterKind, name: string, extra: Record<string, unknown> = {}, position = 0): string => {
      const k = `${kind}||${masterKey(name)}`;
      const found = have.get(k);
      if (found) return found;
      const id = crypto.randomUUID();
      have.set(k, id);
      rows.push({ id, tenantId, kind, name, key: masterKey(name), scope: '', position, builtIn: true, source: 'seed', active: true, parentIds: [], ...extra });
      return id;
    };
    const seed = mergedSeed();
    const industryIds = new Map<string, string>();
    seed.industries.forEach((n, i) => industryIds.set(n, add('INDUSTRY', n, {}, i)));
    SEED_BUSINESS_CATEGORIES.forEach((n, i) => add('BUSINESS_CATEGORY', n, {}, i));
    SEED_COMPANY_TYPES.forEach((n, i) => add('COMPANY_TYPE', n, {}, i));
    SEED_COMPANY_SIZES.forEach((s, i) => add('COMPANY_SIZE', s.name, { minValue: s.min, maxValue: s.max }, i));
    SEED_EMAIL_PATTERNS.forEach((p, i) => add('EMAIL_PATTERN', p.name, { pattern: p.pattern }, i));
    // Departments belong to industries; a department of personal status (Veteran...) is kept but turned off.
    const deptIds = new Map<string, string>();
    const deptActive = new Map<string, boolean>();
    seed.departments.forEach((d, i) => {
      const id = add('DEPARTMENT', d.name, { active: d.active, parentIds: d.industries.map((n) => industryIds.get(n)!).filter(Boolean) }, i);
      deptIds.set(d.name, id);
      deptActive.set(id, d.active);
    });
    // A designation in several departments is one value with several parents; it is on when any of them is.
    const desigParents = new Map<string, { name: string; parents: string[] }>();
    for (const d of seed.departments)
      for (const n of d.designations) {
        const k = masterKey(n);
        const e = desigParents.get(k) ?? { name: n, parents: [] };
        e.parents.push(deptIds.get(d.name)!);
        desigParents.set(k, e);
      }
    // The same designation written short ("CEO", "Sr. Manager") is another name of the long one, not a second value.
    const byForm = new Map<string, { name: string; parents: string[]; aliases: string[] }>();
    const shortForms: { name: string; parents: string[]; bag: string }[] = [];
    for (const e of desigParents.values()) {
      const c = canonicalWords(e.name);
      const bag = [...c.words].sort().join(' ');
      if (c.expanded) shortForms.push({ ...e, bag });
      else if (!byForm.has(bag)) byForm.set(bag, { ...e, aliases: [] });
      else byForm.set(`${bag}|${masterKey(e.name)}`, { ...e, aliases: [] });
    }
    for (const f of shortForms) {
      const long = byForm.get(f.bag);
      if (long && !have.has(`DESIGNATION||${masterKey(f.name)}`)) {
        long.parents = [...new Set([...long.parents, ...f.parents])];
        long.aliases.push(f.name);
      } else byForm.set(`${f.bag}|${masterKey(f.name)}`, { ...f, aliases: [] });
    }
    const desigIds = new Map<string, string>();
    [...byForm.values()].forEach(({ name, parents, aliases }, i) => {
      const id = add('DESIGNATION', name, { parentIds: parents, aliases, active: parents.some((p) => deptActive.get(p) !== false) }, i);
      desigIds.set(masterKey(name), id);
      for (const a of aliases) desigIds.set(masterKey(a), id);
    });
    for (let i = 0; i < rows.length; i += 2000) await tx.masterValue.createMany({ data: rows.slice(i, i + 2000) });
    await this.mergeJobTitles(tx, tenantId, desigIds);
    await this.tidySeedNames(tx, tenantId);
    if (state) await tx.masterDataState.update({ where: { id: state.id }, data: { seedVersion: MASTER_SEED_VERSION } });
    else await tx.masterDataState.create({ data: { tenantId, seedVersion: MASTER_SEED_VERSION } });
  }

  /**
   * Job titles become other names of their designations (ADR 0151): one Designation list, no Job title list. The
   * ready-made short forms (BDM, VP Sales...) and every job title a workspace had are kept as aliases of the
   * designation they meant; a job title that meant none becomes a designation itself. Records are not changed.
   */
  private async mergeJobTitles(tx: TenantTx, tenantId: string, seeded: Map<string, string>): Promise<void> {
    const designations = await tx.masterValue.findMany({ where: { tenantId, kind: 'DESIGNATION' }, select: { id: true, key: true, aliases: true } });
    const byKey = new Map(designations.map((d) => [d.key, d]));
    const byId = new Map(designations.map((d) => [d.id, d]));
    const extra = new Map<string, Set<string>>();
    const alias = (designationId: string | undefined, name: string) => {
      const d = designationId ? byId.get(designationId) : undefined;
      if (!d || masterKey(name) === d.key || d.aliases.some((a) => masterKey(a) === masterKey(name))) return;
      const set = extra.get(d.id) ?? new Set<string>();
      set.add(name.trim());
      extra.set(d.id, set);
    };
    for (const j of SEED_JOB_TITLES) alias(seeded.get(masterKey(j.designation)) ?? byKey.get(masterKey(j.designation))?.id, j.name);
    const jobTitles = await tx.masterValue.findMany({ where: { tenantId, kind: 'JOB_TITLE' } });
    let promoted = 0;
    for (const j of jobTitles) {
      if (j.parentIds[0] && byId.has(j.parentIds[0])) alias(j.parentIds[0], j.name);
      else if (!byKey.has(j.key)) {
        const row = await tx.masterValue.create({ data: { tenantId, kind: 'DESIGNATION', name: j.name, key: j.key, scope: '', position: 100_000 + promoted++, source: j.source, active: j.active, builtIn: j.builtIn, parentIds: [], aliases: [], createdById: j.createdById, updatedById: j.updatedById } });
        byKey.set(row.key, { id: row.id, key: row.key, aliases: [] });
      }
    }
    for (const [id, names] of extra) await tx.masterValue.update({ where: { id }, data: { aliases: [...byId.get(id)!.aliases, ...names] } });
    if (jobTitles.length) {
      await tx.masterValue.deleteMany({ where: { tenantId, kind: 'JOB_TITLE' } });
      await this.audit.record(tx, { tenantId, actorUserId: null, action: 'master_value.job_titles_merged', entityType: 'master_value', metadata: { kind: 'DESIGNATION', jobTitles: jobTitles.length, becameDesignations: promoted } });
    }
  }

  /**
   * Ready-made values whose names came with broken characters ("ClerkÂ", "Buyer â€“ Fashion") get the tidy spelling,
   * on the records too. A tidy name another value already has is left for Possible duplicates (merge by hand).
   */
  private async tidySeedNames(tx: TenantTx, tenantId: string): Promise<void> {
    const rows = await tx.masterValue.findMany({ where: { tenantId, source: 'seed', kind: { in: ['INDUSTRY', 'DEPARTMENT', 'DESIGNATION'] } }, select: { id: true, kind: true, name: true, key: true, scope: true } });
    const taken = new Set(rows.map((r) => `${r.kind}|${r.key}`));
    let n = 0;
    for (const r of rows) {
      const tidy = tidyMasterName(r.name);
      if (tidy === r.name) continue;
      const key = masterKey(tidy);
      if (key !== r.key && taken.has(`${r.kind}|${key}`)) continue;
      const before = await tx.masterValue.update({ where: { id: r.id }, data: { name: tidy, key } });
      taken.add(`${r.kind}|${key}`);
      await this.renameOnRecords(tx, r.kind as MasterKind, { ...before, name: r.name }, tidy);
      n++;
    }
    if (n) await this.audit.record(tx, { tenantId, actorUserId: null, action: 'master_value.names_tidied', entityType: 'master_value', metadata: { kind: 'DESIGNATION', count: n } });
  }

  async list(auth: AuthContext, q: MasterListQuery): Promise<MasterListResponse> {
    await this.seedFor(auth.tenantId);
    return this.prisma.run(auth, async (tx) => {
      const where: Record<string, unknown> = { tenantId: auth.tenantId, kind: q.kind };
      if (q.active !== 'all') where.active = q.active === 'true';
      if (q.countryCode) where.countryCode = q.countryCode.toUpperCase();
      if (q.regionCode) where.scope = masterScope(q.kind, q.countryCode, q.regionCode);
      if (q.parentId) where.parentIds = { has: q.parentId };
      if (q.q) {
        // Short forms find the long name ("ceo" → Chief Executive Officer), and other names find their value.
        const long = canonicalWords(q.q);
        const keys = [...new Set([masterKey(q.q), ...(long.expanded ? [long.words.join(' ')] : [])])].filter(Boolean);
        where.OR = [...keys.map((k) => ({ key: { contains: k } })), { aliases: { has: q.q.trim() } }];
      }
      const rows = await tx.masterValue.findMany({ where, orderBy: [{ position: 'asc' }, { name: 'asc' }] });
      const counted = q.withUsage === 'true' || q.withUnlisted === 'true' ? await this.recordValues(tx, q.kind) : null;
      const usage = counted?.counts ?? null;
      const people = await personRefs(tx, auth.tenantId, rows.flatMap((r) => [r.createdById, r.updatedById]));
      const out: MasterListResponse = {
        kind: q.kind,
        // A value's other names count as the value ("CEO" on a record is a use of Chief Executive Officer).
        rows: rows.map((r) => this.toRow(r, usage ? [this.usageKey(r), ...(r.aliases ?? []).map(masterKey)].reduce((n, k) => n + (usage.get(k) ?? 0), 0) : 0, people)),
        canManage: this.canManage(auth),
        canAdd: this.canAdd(auth, q.kind),
      };
      if (q.withUnlisted === 'true' && usage) {
        const listed = new Set(rows.map((r) => this.usageKey(r)));
        const all = await tx.masterValue.findMany({ where: { tenantId: auth.tenantId, kind: q.kind }, select: { key: true, pattern: true, code: true, kind: true, scope: true, countryCode: true, name: true, aliases: true } });
        for (const r of all) {
          listed.add(this.usageKey(r as Row));
          for (const a of r.aliases ?? []) listed.add(masterKey(a));
        }
        const names = counted!.names;
        out.unlisted = [...usage.entries()]
          .filter(([k]) => !listed.has(k))
          .map(([k, n]): MasterUnlisted => ({ name: names.get(k) ?? k, usage: n }))
          .sort((a, b) => b.usage - a.usage)
          .slice(0, 200);
      }
      return out;
    });
  }

  /** How records name the value: the pattern for email patterns, the code for countries, the folded name otherwise. */
  private usageKey(r: Pick<Row, 'kind' | 'key' | 'pattern' | 'code' | 'countryCode'>): string {
    if (r.kind === 'EMAIL_PATTERN') return r.pattern ?? r.key;
    if (r.kind === 'COUNTRY') return (r.code ?? '').toUpperCase();
    if (r.kind === 'STATE' || r.kind === 'CITY') return `${(r.countryCode ?? '').toUpperCase()}|${r.key}`;
    return r.key;
  }

  /** Records using each value, counted in the database (one pass over the collection, not one query per value). */
  async usage(tx: TenantTx, kind: MasterKind): Promise<Map<string, number>> {
    return (await this.recordValues(tx, kind)).counts;
  }

  /** Usage counts with the name each value is written with on records. */
  async recordValues(tx: TenantTx, kind: MasterKind): Promise<{ counts: Map<string, number>; names: Map<string, string> }> {
    const counts = new Map<string, number>();
    const names = new Map<string, string>();
    const bump = (k: string, n: number, name: string) => {
      counts.set(k, (counts.get(k) ?? 0) + n);
      if (!names.has(k)) names.set(k, name);
    };
    const spec = USAGE[kind];
    if (spec) {
      const values = [
        ...spec.scalars.map((f) => ({ $cond: [{ $eq: [{ $type: `$${f}` }, 'string'] }, [`$${f}`], []] })),
        ...spec.arrays.map((f) => ({ $cond: [{ $isArray: `$${f}` }, `$${f}`, []] })),
      ];
      const pipeline = [{ $match: notDeleted }, { $project: { v: { $setUnion: values } } }, { $unwind: '$v' }, { $group: { _id: '$v', n: { $sum: 1 } } }];
      const rows = (await this.aggregate(tx, spec.collection, pipeline)) as { _id: string; n: number }[];
      for (const r of rows) {
        if (typeof r._id !== 'string' || !r._id.trim()) continue;
        bump(kind === 'EMAIL_PATTERN' ? r._id : masterKey(r._id), r.n, r._id);
      }
    } else if (kind === 'COUNTRY') {
      for (const collection of ['companies', 'contacts'] as const) {
        const rows = (await this.aggregate(tx, collection, [{ $match: { ...notDeleted, country: { $type: 'string' } } }, { $group: { _id: { $toUpper: '$country' }, n: { $sum: 1 } } }])) as { _id: string; n: number }[];
        for (const r of rows) if (r._id) bump(r._id, r.n, r._id);
      }
    } else {
      const field = kind === 'STATE' ? 'state' : 'city';
      const rows = (await this.aggregate(tx, 'companies', [{ $match: { ...notDeleted, [field]: { $type: 'string' } } }, { $group: { _id: { c: { $toUpper: { $ifNull: ['$country', ''] } }, v: `$${field}` }, n: { $sum: 1 } } }])) as {
        _id: { c: string; v: string };
        n: number;
      }[];
      for (const r of rows) if (r._id.v?.trim()) bump(`${r._id.c}|${masterKey(r._id.v)}`, r.n, r._id.v);
    }
    return { counts, names };
  }

  /** The countries most used on the workspace's companies and contacts, most first: the pickers' "Frequently used". */
  frequentCountries(auth: AuthContext, limit = 6): Promise<string[]> {
    return this.prisma.run(auth, async (tx) => {
      const totals = new Map<string, number>();
      for (const collection of ['companies', 'contacts'] as const) {
        const rows = (await this.aggregate(tx, collection, [
          { $match: { ...notDeleted, country: { $type: 'string', $ne: '' } } },
          { $group: { _id: { $toUpper: '$country' }, n: { $sum: 1 } } },
          { $sort: { n: -1 } },
          { $limit: 20 },
        ])) as { _id: string; n: number }[];
        for (const r of rows) totals.set(r._id, (totals.get(r._id) ?? 0) + r.n);
      }
      return [...totals].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit).map(([c]) => c);
    });
  }

  private aggregate(tx: TenantTx, collection: 'companies' | 'contacts', pipeline: object[]): Promise<unknown> {
    const delegate = (collection === 'companies' ? tx.company : tx.contact) as unknown as { aggregateRaw(a: { pipeline: object[]; options?: object }): Promise<unknown> };
    return delegate.aggregateRaw({ pipeline, options: { maxTimeMS: 8000 } });
  }

  private toRow(r: Row, usage: number, people: Map<string, { name: string }>): MasterValueRow {
    return {
      id: r.id,
      kind: r.kind as MasterKind,
      name: r.name,
      code: r.code,
      countryCode: r.countryCode,
      regionCode: r.regionCode,
      parentIds: r.parentIds,
      aliases: r.aliases ?? [],
      pattern: r.pattern,
      minValue: r.minValue,
      maxValue: r.maxValue,
      description: r.description,
      color: r.color,
      position: r.position,
      active: r.active,
      builtIn: r.builtIn,
      source: r.source as MasterValueRow['source'],
      usage,
      createdBy: r.createdById ? (people.get(r.createdById)?.name ?? null) : null,
      updatedBy: r.updatedById ? (people.get(r.updatedById)?.name ?? null) : null,
      updatedAt: r.updatedAt.toISOString(),
    };
  }

  /** The fields a value of this kind keeps, checked and normalised. */
  private async fieldsFor(
    tx: TenantTx,
    auth: AuthContext,
    kind: MasterKind,
    input: { id?: string; name: string; code?: string | null; countryCode?: string | null; regionCode?: string | null; parentIds?: string[]; aliases?: string[]; pattern?: string | null; minValue?: number | null; maxValue?: number | null },
  ) {
    const out: Record<string, unknown> = {};
    if (kind === 'EMAIL_PATTERN') out.pattern = normaliseEmailPattern(input.pattern ?? input.name);
    if (kind === 'COMPANY_SIZE') {
      out.minValue = input.minValue ?? null;
      out.maxValue = input.maxValue ?? null;
    }
    if (kind === 'COUNTRY') {
      const code = (input.code ?? '').trim().toUpperCase();
      if (!/^[A-Z]{2}$|^X[A-Z0-9-]{1,8}$/.test(code)) throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'Use a two-letter code, or X and up to 8 letters or digits for a place without one.', details: [{ path: ['code'], message: 'Use a two-letter code, or X and up to 8 letters or digits for a place without one.' }] });
      if (geoCountry(code)) throw new ConflictException({ code: 'NAME_TAKEN', message: 'That country is already in the list.' });
      out.code = code;
    }
    if (kind === 'STATE' || kind === 'CITY') {
      const country = (input.countryCode ?? '').toUpperCase();
      if (!geoCountry(country) && !(await tx.masterValue.findFirst({ where: { tenantId: auth.tenantId, kind: 'COUNTRY', code: country } }))) {
        throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'Choose a country', details: [{ path: ['countryCode'], message: 'Choose a country' }] });
      }
      out.countryCode = country;
      out.code = input.code?.trim() || null;
      if (kind === 'CITY') out.regionCode = input.regionCode?.trim() || null;
    }
    if (kind === 'DESIGNATION' || (kind === 'DEPARTMENT' && input.parentIds !== undefined)) {
      const ids = [...new Set(input.parentIds ?? [])];
      const parentKind = kind === 'DESIGNATION' ? 'DEPARTMENT' : 'INDUSTRY';
      if (ids.length) {
        const parents = await tx.masterValue.findMany({ where: { tenantId: auth.tenantId, id: { in: ids }, kind: parentKind }, select: { id: true } });
        if (parents.length !== ids.length) throw new BadRequestException({ code: 'VALIDATION_FAILED', message: kind === 'DESIGNATION' ? 'Choose departments from the list.' : 'Choose industries from the list.' });
      }
      out.parentIds = ids;
    }
    if (input.aliases !== undefined) out.aliases = await this.checkAliases(tx, auth.tenantId, kind, input.name, input.aliases, input.id ?? null);
    return out;
  }

  /**
   * Other names of a value: tidied, without its own name or repeats, and refused when another value of the list is
   * already called that (or has it as another name), so a name always means one value.
   */
  private async checkAliases(tx: TenantTx, tenantId: string, kind: MasterKind, name: string, aliases: string[], selfId: string | null): Promise<string[]> {
    const own = masterKey(name);
    const seen = new Set([own]);
    const out: string[] = [];
    for (const a of aliases) {
      const k = masterKey(a);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      out.push(a.trim().replace(/\s+/g, ' '));
    }
    if (!out.length) return out;
    const keys = out.map(masterKey);
    const others = await tx.masterValue.findMany({ where: { tenantId, kind, scope: '', ...(selfId ? { id: { not: selfId } } : {}), OR: [{ key: { in: keys } }, { aliases: { hasSome: out } }] }, select: { name: true, key: true, aliases: true } });
    for (const o of others) {
      const clash = out.find((a) => masterKey(a) === o.key || o.aliases.some((x) => masterKey(x) === masterKey(a)));
      if (clash) throw new ConflictException({ code: 'NAME_TAKEN', message: `“${clash}” already means ${o.name}.`, details: [{ path: ['aliases'], message: `“${clash}” already means ${o.name}.` }] });
    }
    return out;
  }

  async create(auth: AuthContext, raw: MasterValueInput, meta: RequestMeta): Promise<MasterValueRow> {
    const input = masterValueInputSchema.parse(raw);
    if (!this.canAdd(auth, input.kind)) throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Only administrators can add countries.' });
    await this.seedFor(auth.tenantId);
    return this.prisma.run(auth, async (tx) => {
      // Departments named for a new designation (added inline from the employee form) are found, or made.
      const parentIds = [...input.parentIds];
      if (input.kind === 'DESIGNATION' && input.parentNames?.length) {
        for (const n of input.parentNames) parentIds.push((await this.findOrMake(tx, auth, 'DEPARTMENT', n, meta)).id);
      }
      const fields = await this.fieldsFor(tx, auth, input.kind, { ...input, parentIds });
      const scope = masterScope(input.kind, fields.countryCode as string | undefined, fields.regionCode as string | undefined);
      const key = masterKey(input.name);
      const dup = await tx.masterValue.findFirst({ where: { tenantId: auth.tenantId, kind: input.kind, scope, key } });
      if (dup) throw new ConflictException({ code: 'NAME_TAKEN', message: dup.active ? 'That value is already in the list.' : 'That value is in the list but turned off. Turn it on instead.', details: [{ path: ['name'], message: 'That value is already in the list.' }] });
      // The same value under another name ("CEO", "Sales Head" for Head of Sales) is not a new value either.
      if (isGuardedKind(input.kind)) {
        const same = await this.sameAs(tx, auth.tenantId, input.kind, input.name);
        if (same) throw new ConflictException({ code: 'NAME_TAKEN', message: `That is already in the list as ${same}.`, details: [{ path: ['name'], message: `That is already in the list as ${same}.` }] });
      }
      if (input.kind === 'EMAIL_PATTERN') {
        const same = await tx.masterValue.findFirst({ where: { tenantId: auth.tenantId, kind: 'EMAIL_PATTERN', pattern: fields.pattern as string } });
        if (same) throw new ConflictException({ code: 'NAME_TAKEN', message: 'That pattern is already in the list.' });
      }
      const last = await tx.masterValue.findFirst({ where: { tenantId: auth.tenantId, kind: input.kind }, orderBy: { position: 'desc' }, select: { position: true } });
      const row = await tx.masterValue.create({
        data: {
          tenantId: auth.tenantId, kind: input.kind, name: input.name, key, scope, description: input.description ?? null, color: input.color ?? null,
          active: input.active, position: (last?.position ?? -1) + 1, source: 'user', createdById: auth.userId, updatedById: auth.userId, parentIds: [], ...fields,
        },
      });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'master_value.created', entityType: 'master_value', entityId: row.id, metadata: { kind: row.kind, name: row.name }, meta });
      return this.toRow(row, 0, await personRefs(tx, auth.tenantId, [auth.userId]));
    });
  }

  /** The listed value a name already means (another name of it, a short form, the same words), or null. */
  async sameAs(tx: TenantTx, tenantId: string, kind: GuardedKind, name: string): Promise<string | null> {
    const rows = await tx.masterValue.findMany({ where: { tenantId, kind }, select: { id: true, name: true, aliases: true } });
    return new MasterMatcher(rows).listed(name)?.name ?? null;
  }

  /** A value by name (case and accents ignored), made when missing: inline additions and imports. */
  private async findOrMake(tx: TenantTx, auth: AuthContext, kind: MasterKind, name: string, meta: RequestMeta, source: 'user' | 'import' = 'user'): Promise<Row> {
    const key = masterKey(name);
    const hit = await tx.masterValue.findFirst({ where: { tenantId: auth.tenantId, kind, scope: '', key } });
    if (hit) return hit;
    const last = await tx.masterValue.findFirst({ where: { tenantId: auth.tenantId, kind }, orderBy: { position: 'desc' }, select: { position: true } });
    const row = await tx.masterValue.create({ data: { tenantId: auth.tenantId, kind, name: name.trim(), key, scope: '', position: (last?.position ?? -1) + 1, source, createdById: auth.userId, updatedById: auth.userId, parentIds: [] } });
    await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'master_value.created', entityType: 'master_value', entityId: row.id, metadata: { kind, name: row.name }, meta });
    return row;
  }

  update(auth: AuthContext, id: string, raw: MasterValueUpdate, meta: RequestMeta): Promise<MasterValueRow & { recordsUpdated: number }> {
    const input = masterValueUpdateSchema.parse(raw);
    return this.prisma.run(auth, async (tx) => {
      const before = await tx.masterValue.findFirst({ where: { id, tenantId: auth.tenantId } });
      if (!before) throw notFound('Value');
      const kind = before.kind as MasterKind;
      const renaming = input.name !== undefined && input.name !== before.name;
      const fields = await this.fieldsFor(tx, auth, kind, {
        id,
        name: input.name ?? before.name,
        aliases: input.aliases,
        code: input.code !== undefined ? input.code : before.code,
        countryCode: before.countryCode,
        regionCode: input.regionCode !== undefined ? input.regionCode : before.regionCode,
        parentIds: input.parentIds ?? before.parentIds,
        pattern: input.pattern !== undefined ? input.pattern : before.pattern,
        minValue: input.minValue !== undefined ? input.minValue : before.minValue,
        maxValue: input.maxValue !== undefined ? input.maxValue : before.maxValue,
      }).catch((e): Record<string, unknown> => {
        // A country's code is checked against the shipped list only when it is new.
        if (kind === 'COUNTRY' && e instanceof ConflictException && (input.code ?? before.code) === before.code) return { code: before.code };
        throw e;
      });
      if (kind === 'COUNTRY' && fields.code !== before.code) throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'A country’s code cannot change. Add a new country instead.' });
      if (kind === 'EMAIL_PATTERN' && !fields.pattern) throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'Use placeholders like {first}.{last}, with letters, digits, dots, dashes or underscores between them.' });
      const scope = masterScope(kind, before.countryCode, (fields.regionCode as string | null | undefined) ?? before.regionCode);
      const key = masterKey(input.name ?? before.name);
      if ((key !== before.key || scope !== before.scope) && (await tx.masterValue.findFirst({ where: { tenantId: auth.tenantId, kind, scope, key, id: { not: id } } }))) {
        throw new ConflictException({ code: 'NAME_TAKEN', message: 'That value is already in the list.', details: [{ path: ['name'], message: 'That value is already in the list.' }] });
      }
      const row = await tx.masterValue.update({
        where: { id },
        data: {
          ...fields,
          ...(input.name !== undefined ? { name: input.name, key } : {}),
          scope,
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.color !== undefined ? { color: input.color } : {}),
          ...(input.active !== undefined ? { active: input.active } : {}),
          updatedById: auth.userId,
        },
      });
      let recordsUpdated = 0;
      if (renaming && input.updateRecords) recordsUpdated = await this.renameOnRecords(tx, kind, before, input.name!);
      await this.audit.record(tx, {
        tenantId: auth.tenantId, actorUserId: auth.userId, action: input.active === false && before.active ? 'master_value.deactivated' : input.active === true && !before.active ? 'master_value.activated' : 'master_value.updated',
        entityType: 'master_value', entityId: id,
        metadata: { kind, from: { name: before.name, active: before.active, parentIds: before.parentIds, aliases: before.aliases, pattern: before.pattern }, to: { name: row.name, active: row.active, parentIds: row.parentIds, aliases: row.aliases, pattern: row.pattern }, recordsUpdated }, meta,
      });
      const usage = await this.usage(tx, kind);
      return { ...this.toRow(row, usage.get(this.usageKey(row)) ?? 0, await personRefs(tx, auth.tenantId, [row.createdById, row.updatedById])), recordsUpdated };
    });
  }

  /** Puts the new name on the companies or contacts that used the old one; returns how many changed. */
  private async renameOnRecords(tx: TenantTx, kind: MasterKind, before: Row, next: string): Promise<number> {
    const spec = RENAME[kind];
    const geo = kind === 'STATE' || kind === 'CITY';
    if (!spec && !geo) return 0;
    let n = 0;
    if (geo) {
      const field = kind === 'STATE' ? 'state' : 'city';
      const r = await tx.company.updateMany({ where: { country: before.countryCode, [field]: { equals: before.name, mode: 'insensitive' } }, data: { [field]: next } });
      const c = await tx.contact.updateMany({ where: { country: before.countryCode, [field]: { equals: before.name, mode: 'insensitive' } }, data: { [field]: next } });
      return r.count + c.count;
    }
    const model = (spec!.model === 'company' ? tx.company : tx.contact) as unknown as {
      updateMany(a: object): Promise<{ count: number }>;
      findMany(a: object): Promise<Record<string, unknown>[]>;
      update(a: object): Promise<unknown>;
    };
    for (const f of spec!.scalars) n += (await model.updateMany({ where: { [f]: { equals: before.name, mode: 'insensitive' } }, data: { [f]: next } })).count;
    for (const f of spec!.arrays) {
      // Array values are replaced in place; records come in pages so a big workspace stays inside the transaction.
      const hits = await model.findMany({ where: { [f]: { has: before.name } }, select: { id: true, [f]: true }, take: 5000 });
      for (const h of hits) {
        const list = (h[f] as string[]).map((v) => (v === before.name ? next : v));
        await model.update({ where: { id: h.id }, data: { [f]: [...new Set(list)] } });
      }
      n = Math.max(n, hits.length);
    }
    return n;
  }

  /** Deletes a value no record uses; a value in use can only be turned off, so no record loses it. */
  remove(auth: AuthContext, id: string, meta: RequestMeta): Promise<void> {
    return this.prisma.run(auth, async (tx) => {
      const row = await tx.masterValue.findFirst({ where: { id, tenantId: auth.tenantId } });
      if (!row) throw notFound('Value');
      const used = (await this.usage(tx, row.kind as MasterKind)).get(this.usageKey(row)) ?? 0;
      if (used) throw new ConflictException({ code: 'VALUE_IN_USE', message: `${used} records use this value. Turn it off instead, or change them first.` });
      // An industry only groups departments: deleting it unlinks them. Departments and designations hold their children.
      if (row.kind === 'INDUSTRY') {
        const linked = await tx.masterValue.findMany({ where: { tenantId: auth.tenantId, kind: 'DEPARTMENT', parentIds: { has: id } }, select: { id: true, parentIds: true } });
        for (const d of linked) await tx.masterValue.update({ where: { id: d.id }, data: { parentIds: d.parentIds.filter((p) => p !== id) } });
      }
      const children = row.kind === 'INDUSTRY' ? 0 : await tx.masterValue.count({ where: { tenantId: auth.tenantId, parentIds: { has: id } } });
      if (children) throw new ConflictException({ code: 'VALUE_IN_USE', message: `${children} other values belong to this one. Move or delete them first, or turn it off.` });
      await tx.masterValue.delete({ where: { id } });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'master_value.deleted', entityType: 'master_value', entityId: id, metadata: { kind: row.kind, name: row.name }, meta });
    });
  }

  reorder(auth: AuthContext, kind: MasterKind, ids: string[], meta: RequestMeta): Promise<void> {
    return this.prisma.run(auth, async (tx) => {
      const rows = await tx.masterValue.findMany({ where: { tenantId: auth.tenantId, kind }, select: { id: true } });
      const all = new Set(rows.map((r) => r.id));
      if (ids.length !== all.size || ids.some((i) => !all.has(i)) || new Set(ids).size !== ids.length) {
        throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'List every value of this kind exactly once.' });
      }
      for (const [position, id] of ids.entries()) await tx.masterValue.update({ where: { id }, data: { position } });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'master_value.reordered', entityType: 'master_value', metadata: { kind, count: ids.length }, meta });
    });
  }

  /** Who added or changed values of a list, newest first (the audit log, read through the list). */
  history(auth: AuthContext, kind: MasterKind | null, id: string | null) {
    return this.prisma.run(auth, async (tx) => {
      const rows = await tx.auditLog.findMany({
        where: { tenantId: auth.tenantId, entityType: 'master_value', ...(id ? { entityId: id } : {}) },
        orderBy: { createdAt: 'desc' },
        take: kind || id ? 500 : 100,
      });
      const filtered = kind ? rows.filter((r) => (r.metadata as { kind?: string }).kind === kind).slice(0, 100) : rows;
      const people = await personRefs(tx, auth.tenantId, filtered.map((r) => r.actorUserId));
      return filtered.map((r) => ({
        id: r.id,
        at: r.createdAt.toISOString(),
        action: r.action,
        entityId: r.entityId,
        actor: r.actorUserId ? (people.get(r.actorUserId)?.name ?? null) : null,
        metadata: r.metadata as Record<string, unknown>,
      }));
    });
  }

  /** Checks an import file (preview), or writes it (commit). Existing values change only with `overwrite`. */
  async import(auth: AuthContext, raw: MasterImportInput, meta: RequestMeta): Promise<MasterImportResult> {
    const input = masterImportSchema.parse(raw);
    const kind = input.kind;
    await this.seedFor(auth.tenantId);
    return this.prisma.run(
      auth,
      async (tx) => {
        const existing = await tx.masterValue.findMany({ where: { tenantId: auth.tenantId, kind } });
        const byScopeKey = new Map(existing.map((r) => [`${r.scope}|${r.key}`, r]));
        const parentKind: MasterKind | null = kind === 'DESIGNATION' ? 'DEPARTMENT' : kind === 'DEPARTMENT' ? 'INDUSTRY' : null;
        const parentRows = parentKind ? await tx.masterValue.findMany({ where: { tenantId: auth.tenantId, kind: parentKind } }) : [];
        const parentByKey = new Map(parentRows.map((r) => [r.key, r]));
        const customCountries = isGeoKind(kind) ? await tx.masterValue.findMany({ where: { tenantId: auth.tenantId, kind: 'COUNTRY' } }) : [];
        const resolveCountry = (v: string | undefined): string | null => {
          const s = (v ?? '').trim();
          if (!s) return null;
          if (geoCountry(s)) return s.toUpperCase();
          const k = masterKey(s);
          const shipped = GEO_COUNTRIES.find((c) => masterKey(c.name) === k);
          if (shipped) return shipped.code;
          const own = customCountries.find((c) => c.key === k || (c.code ?? '').toUpperCase() === s.toUpperCase());
          return own?.code ?? null;
        };
        const counts: Record<MasterImportOutcome, number> = { new: 0, update: 0, same: 0, duplicate: 0, error: 0 };
        const out: MasterImportResultRow[] = [];
        const seen = new Map<string, number>();
        const newParents = new Map<string, string>();
        const writes: { line: number; create?: Record<string, unknown>; update?: { id: string; data: Record<string, unknown> }; parents: string[] }[] = [];
        input.rows.forEach((r, i) => {
          const line = i + 1;
          const nameText = r.name.trim().replace(/\s+/g, ' ');
          const push = (outcome: MasterImportOutcome, message: string | null, parents: string[] = [], code: MasterImportCode | null = null, params: Record<string, string | number> = {}) => {
            counts[outcome]++;
            out.push({ line, name: nameText, outcome, message, parents, code, params });
          };
          if (!nameText) return push('error', 'The name is empty.', [], 'EMPTY');
          if (nameText.length > 160) return push('error', 'Use 160 characters or fewer', [], 'TOO_LONG');
          const data: Record<string, unknown> = {};
          const parents: string[] = [];
          let country: string | null = null;
          if (isGeoKind(kind) && kind !== 'COUNTRY') {
            country = resolveCountry(r.country);
            if (!country) return push('error', 'Unknown country.', [], 'UNKNOWN_COUNTRY', { country: r.country ?? '' });
            data.countryCode = country;
            if (kind === 'CITY') data.regionCode = r.state?.trim() || null;
            data.code = r.code?.trim() || null;
          }
          if (kind === 'COUNTRY') {
            const code = (r.code ?? '').trim().toUpperCase();
            if (!/^[A-Z]{2}$|^X[A-Z0-9-]{1,8}$/.test(code)) return push('error', 'Use a two-letter code, or X and up to 8 letters or digits for a place without one.', [], 'BAD_CODE');
            if (geoCountry(code)) return push('same', 'Already in the shipped country list.', [], 'SHIPPED_COUNTRY');
            data.code = code;
          }
          if (kind === 'EMAIL_PATTERN') {
            const p = normaliseEmailPattern(r.pattern || nameText);
            if (!p) return push('error', 'Use placeholders like {first}.{last}, with letters, digits, dots, dashes or underscores between them.', [], 'BAD_PATTERN');
            data.pattern = p;
          }
          if (kind === 'COMPANY_SIZE') {
            const num = (s?: string) => (s && /^\d[\d,]*$/.test(s.trim()) ? Number(s.replace(/,/g, '')) : null);
            data.minValue = num(r.minValue);
            data.maxValue = num(r.maxValue);
          }
          if (parentKind) {
            const names = (r.parent ?? '').split(/[;|]/).map((s) => s.trim()).filter(Boolean);
            const ids: string[] = [];
            for (const n of names) {
              const k = masterKey(n);
              const hit = parentByKey.get(k);
              if (hit) {
                ids.push(hit.id);
                parents.push(hit.name);
              } else if (parentKind === 'DEPARTMENT' && input.createParents) {
                if (!newParents.has(k)) newParents.set(k, n);
                ids.push(`new:${k}`);
                parents.push(n);
              } else {
                return push('error', parentKind === 'DEPARTMENT' ? `Unknown department: ${n}` : `Unknown industry: ${n}`, [], parentKind === 'DEPARTMENT' ? 'UNKNOWN_DEPARTMENT' : 'UNKNOWN_INDUSTRY', { name: n });
              }
            }
            data.parentIds = ids;
          }
          if (r.aliases?.trim()) data.aliases = r.aliases.split(/[;|]/).map((x) => x.trim()).filter((x) => x && masterKey(x) !== masterKey(nameText));
          if (r.description?.trim()) data.description = r.description.trim();
          if (r.active?.trim()) data.active = !/^(no|false|0|inactive|off|n)$/i.test(r.active.trim());
          const key = masterKey(nameText);
          const scope = masterScope(kind, country, data.regionCode as string | null | undefined);
          const sk = `${scope}|${key}`;
          if (seen.has(sk)) return push('duplicate', `Same as row ${seen.get(sk)}.`, parents, 'DUPLICATE', { line: seen.get(sk)! });
          seen.set(sk, line);
          const hit = byScopeKey.get(sk);
          if (!hit) {
            writes.push({ line, create: { kind, name: nameText, key, scope, ...data }, parents });
            return push('new', null, parents);
          }
          // An existing value: what the file says differently.
          const changes: string[] = [];
          const upd: Record<string, unknown> = {};
          if (data.parentIds) {
            const merged = [...new Set([...hit.parentIds, ...(data.parentIds as string[])])];
            if (merged.length !== hit.parentIds.length) {
              changes.push(parentKind === 'INDUSTRY' ? 'adds industries' : 'adds departments');
              upd.parentIds = merged;
            }
          }
          if (data.aliases) {
            const have = new Set((hit.aliases ?? []).map(masterKey));
            const added = (data.aliases as string[]).filter((a) => !have.has(masterKey(a)));
            if (added.length) {
              changes.push('adds other names');
              upd.aliases = [...(hit.aliases ?? []), ...added];
            }
          }
          for (const f of ['code', 'pattern', 'description', 'minValue', 'maxValue', 'active', 'regionCode'] as const) {
            if (data[f] !== undefined && data[f] !== null && data[f] !== (hit as Record<string, unknown>)[f]) {
              changes.push(f);
              upd[f] = data[f];
            }
          }
          if (!changes.length) return push('same', null, parents);
          if (!input.overwrite) return push('same', `Already in the list. Differs in: ${changes.join(', ')}. Tick “Update existing values” to change it.`, parents, 'DIFFERS', { fields: changes.join(', ') });
          writes.push({ line, update: { id: hit.id, data: upd }, parents });
          return push('update', `Changes: ${changes.join(', ')}.`, parents, 'CHANGES', { fields: changes.join(', ') });
        });
        if (input.commit) {
          const made = new Map<string, string>();
          for (const [k, n] of newParents) made.set(`new:${k}`, (await this.findOrMake(tx, auth, 'DEPARTMENT', n, meta, 'import')).id);
          const fix = (ids: unknown) => (Array.isArray(ids) ? ids.map((x: string) => made.get(x) ?? x) : ids);
          const last = await tx.masterValue.findFirst({ where: { tenantId: auth.tenantId, kind }, orderBy: { position: 'desc' }, select: { position: true } });
          let position = (last?.position ?? -1) + 1;
          const creates = writes.filter((w) => w.create).map((w) => ({ tenantId: auth.tenantId, parentIds: [], ...w.create!, ...(w.create!.parentIds ? { parentIds: fix(w.create!.parentIds) } : {}), position: position++, source: 'import', createdById: auth.userId, updatedById: auth.userId }));
          for (let i = 0; i < creates.length; i += 1000) await tx.masterValue.createMany({ data: creates.slice(i, i + 1000) as never });
          for (const w of writes.filter((x) => x.update)) await tx.masterValue.update({ where: { id: w.update!.id }, data: { ...w.update!.data, ...(w.update!.data.parentIds ? { parentIds: fix(w.update!.data.parentIds) as string[] } : {}), updatedById: auth.userId } });
          await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'master_value.imported', entityType: 'master_value', metadata: { kind, fileName: input.fileName ?? null, ...counts, newParents: [...newParents.values()] }, meta });
        }
        return { committed: input.commit, counts, newParents: [...newParents.values()], rows: out };
      },
      { timeoutMs: 60_000 },
    );
  }
}
