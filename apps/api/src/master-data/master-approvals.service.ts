import { BadRequestException, ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import type { TenantTx } from '@dealflow/database';
import {
  findDuplicatePairs,
  GUARDED_KINDS,
  type GuardedKind,
  type ImportMasterCheck,
  type ImportMasterChoice,
  type MasterDecideResult,
  type MasterDecision,
  masterDecisionSchema,
  type MasterDuplicatePair,
  masterKey,
  MasterMatcher,
  type MasterPendingList,
  type MasterPendingQuery,
  type MasterPendingRow,
  type MasterPendingSource,
  type MasterPendingStatus,
  type MasterResolution,
} from '@dealflow/types';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../common/auth-context';
import { PrismaService } from '../common/prisma.service';
import { notFound } from '../crm/crm-helpers';
import { personRefs } from '../crm/visibility';
import { NotificationsService } from '../notifications/notifications.service';
import { MasterDataService } from './master-data.service';

type Pending = Awaited<ReturnType<TenantTx['masterPending']['findFirstOrThrow']>>;

/** The list a guarded value's parents come from: designations sit in departments, departments in industries. */
const PARENT_KIND: Record<GuardedKind, GuardedKind | null> = { INDUSTRY: null, DEPARTMENT: 'INDUSTRY', DESIGNATION: 'DEPARTMENT' };
const OPEN: MasterPendingStatus[] = ['PENDING', 'LATER'];
/** Records are checked for unlisted values at most this often when the queue is read. */
const SCAN_EVERY_MS = 5 * 60_000;

export interface ListedValue {
  id: string;
  name: string;
  aliases: string[];
  parentIds: string[];
  active: boolean;
}

/** One import's view of the lists: what each incoming value becomes, and the records waiting for approvals. */
export interface ImportGate {
  /** The value to save on the record: the listed one, the chosen one, or null while it waits for approval. */
  value(kind: GuardedKind, raw: unknown, context?: (string | null | undefined)[]): string | null;
  /** After the record is made (so its id exists): a held value remembers the record. */
  hold(kind: GuardedKind, raw: unknown, record: { contactId?: string; companyId?: string }): void;
  /** The unlisted values found, with matches and the choice that applies. */
  checks(): ImportMasterCheck[];
  /** Saves approved values, the queue entries and their held records, and tells the administrators. */
  commit(tx: TenantTx, meta: RequestMeta, fileName?: string | null): Promise<{ held: number; added: number }>;
}

/**
 * Master Data approvals (ADR 0151). The Industry, Department and Designation lists only take values an administrator
 * approved. Values from imports, from extracted or typed records and from people without the right are matched by
 * rules (no AI) and wait in a queue: approve and add, map to a listed value, reject, or review later. Every decision
 * is audited, and applies to the records that carried the value.
 */
@Injectable()
export class MasterApprovalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly master: MasterDataService,
    private readonly notifications: NotificationsService,
  ) {}

  /** The lists exist (seeded once per workspace) before a caller's transaction reads them. */
  ready(tenantId: string): Promise<void> {
    return this.master.seedFor(tenantId);
  }

  private readonly cache = new Map<string, { sig: string; lists: Record<GuardedKind, { matcher: MasterMatcher; rows: ListedValue[] }> }>();

  /** The three lists as matchers, rebuilt only when a value changed. */
  async lists(tx: TenantTx, tenantId: string): Promise<Record<GuardedKind, { matcher: MasterMatcher; rows: ListedValue[] }>> {
    const [n, last] = await Promise.all([
      tx.masterValue.count({ where: { tenantId, kind: { in: [...GUARDED_KINDS] } } }),
      tx.masterValue.findFirst({ where: { tenantId, kind: { in: [...GUARDED_KINDS] } }, orderBy: { updatedAt: 'desc' }, select: { updatedAt: true } }),
    ]);
    const sig = `${n}:${last?.updatedAt.getTime() ?? 0}`;
    const hit = this.cache.get(tenantId);
    if (hit && hit.sig === sig) return hit.lists;
    const rows = await tx.masterValue.findMany({ where: { tenantId, kind: { in: [...GUARDED_KINDS] } }, select: { id: true, kind: true, name: true, aliases: true, parentIds: true, active: true }, orderBy: [{ position: 'asc' }, { name: 'asc' }] });
    const lists = Object.fromEntries(
      GUARDED_KINDS.map((k) => {
        const of = rows.filter((r) => r.kind === k).map((r) => ({ id: r.id, name: r.name, aliases: r.aliases ?? [], parentIds: r.parentIds, active: r.active }));
        return [k, { matcher: new MasterMatcher(of), rows: of }];
      }),
    ) as Record<GuardedKind, { matcher: MasterMatcher; rows: ListedValue[] }>;
    this.cache.set(tenantId, { sig, lists });
    return lists;
  }

  /** Checks values against a list (the matching tool on the Approvals page and the import wizard). */
  async resolve(auth: AuthContext, kind: GuardedKind, values: string[]): Promise<MasterResolution[]> {
    await this.master.seedFor(auth.tenantId);
    return this.prisma.run(auth, async (tx) => {
      const { matcher } = (await this.lists(tx, auth.tenantId))[kind];
      return values.map((v) => matcher.resolve(v));
    });
  }

  // ───────────── Imports ─────────────

  async gate(tx: TenantTx, auth: AuthContext, choices: ImportMasterChoice[] = []): Promise<ImportGate> {
    const lists = await this.lists(tx, auth.tenantId);
    const canManage = this.master.canManage(auth);
    const chosen = new Map(choices.map((c) => [`${c.kind}|${masterKey(c.value)}`, c]));
    const seen = new Map<string, { kind: GuardedKind; value: string; rows: number; resolution: MasterResolution; choice: ImportMasterChoice['action']; target: string | null; context: Set<string> }>();
    const held = new Map<string, { contactIds: Set<string>; companyIds: Set<string> }>();
    const tidy = (raw: unknown) => (typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : '');
    const gate: ImportGate = {
      value(kind, raw, context = []) {
        const v = tidy(raw);
        if (!v) return null;
        const { matcher } = lists[kind];
        const listed = matcher.listed(v);
        if (listed) return listed.name;
        const k = `${kind}|${masterKey(v)}`;
        let s = seen.get(k);
        if (!s) {
          const c = chosen.get(k);
          let choice: ImportMasterChoice['action'] = 'hold';
          let target: string | null = null;
          if (c?.action === 'map' && c.target) {
            const t = matcher.listed(c.target);
            if (t) [choice, target] = ['map', t.name];
          } else if (c?.action === 'add' && canManage && v.length <= 160) choice = 'add';
          seen.set(k, (s = { kind, value: v, rows: 0, resolution: matcher.resolve(v), choice, target, context: new Set() }));
        }
        s.rows++;
        for (const x of context) if (x) s.context.add(x);
        return s.choice === 'map' ? s.target : s.choice === 'add' ? s.value : null;
      },
      hold(kind, raw, record) {
        const v = tidy(raw);
        if (!v || lists[kind].matcher.listed(v)) return;
        const k = `${kind}|${masterKey(v)}`;
        if (seen.get(k)?.choice !== 'hold') return;
        const h = held.get(k) ?? { contactIds: new Set<string>(), companyIds: new Set<string>() };
        if (record.contactId) h.contactIds.add(record.contactId);
        if (record.companyId) h.companyIds.add(record.companyId);
        held.set(k, h);
      },
      checks() {
        return [...seen.values()].map((s) => ({ kind: s.kind, value: s.value, rows: s.rows, resolution: s.resolution, choice: s.choice, target: s.target }));
      },
      commit: async (tx2, meta, fileName) => {
        let added = 0;
        // Values approved in the wizard (administrators only) join the list now, linked to the parents they came with.
        for (const s of seen.values()) {
          if (s.choice !== 'add') continue;
          await this.addValue(tx2, auth, s.kind, s.value, this.parentIdsFor(lists, s.kind, [...s.context]), 'import', meta, { fileName: fileName ?? null });
          added++;
        }
        let entries = 0;
        for (const [k, s] of seen) {
          if (s.choice !== 'hold') continue;
          const h = held.get(k);
          await this.queue(tx2, auth.tenantId, { kind: s.kind, name: s.value, source: 'import', occurrences: s.rows, contactIds: [...(h?.contactIds ?? [])], companyIds: [...(h?.companyIds ?? [])], context: [...s.context], fileName: fileName ?? null, requestedById: auth.userId });
          entries++;
        }
        if (entries) await this.tellManagers(tx2, auth, entries, fileName ?? null);
        return { held: entries, added };
      },
    };
    return gate;
  }

  /** The ids of listed parents named in `names` (departments of a designation, industries of a department). */
  private parentIdsFor(lists: Record<GuardedKind, { matcher: MasterMatcher }>, kind: GuardedKind, names: string[]): string[] {
    const parentKind = PARENT_KIND[kind];
    if (!parentKind) return [];
    return [...new Set(names.map((n) => lists[parentKind].matcher.listed(n)?.id).filter((x): x is string => !!x))].slice(0, 20);
  }

  /** Adds or updates a queue entry; a value already decided is not asked again (unless it was only kept for later). */
  private async queue(
    tx: TenantTx,
    tenantId: string,
    e: { kind: GuardedKind; name: string; source: MasterPendingSource; occurrences: number; contactIds?: string[]; companyIds?: string[]; context?: string[]; fileName?: string | null; requestedById?: string | null },
  ): Promise<Pending | null> {
    const key = masterKey(e.name);
    if (!key) return null;
    const existing = await tx.masterPending.findFirst({ where: { tenantId, kind: e.kind, key } });
    if (existing) {
      if (!OPEN.includes(existing.status as MasterPendingStatus) && e.source !== 'import') return existing;
      // An import of a value decided before: the decision applies again at once (approved/mapped), or it waits again.
      return tx.masterPending.update({
        where: { id: existing.id },
        data: {
          occurrences: e.source === 'records' ? e.occurrences : existing.occurrences + e.occurrences,
          heldContactIds: [...new Set([...existing.heldContactIds, ...(e.contactIds ?? [])])],
          heldCompanyIds: [...new Set([...existing.heldCompanyIds, ...(e.companyIds ?? [])])],
          context: [...new Set([...existing.context, ...(e.context ?? [])])].slice(0, 30),
          ...(e.source === 'import' && !OPEN.includes(existing.status as MasterPendingStatus) ? { status: 'PENDING', source: 'import', decidedAt: null, decidedById: null } : {}),
          ...(e.fileName ? { fileName: e.fileName } : {}),
        },
      });
    }
    return tx.masterPending.create({
      data: {
        tenantId, kind: e.kind, name: e.name.slice(0, 400), key, source: e.source, occurrences: e.occurrences, status: 'PENDING',
        heldContactIds: e.contactIds ?? [], heldCompanyIds: e.companyIds ?? [], context: (e.context ?? []).slice(0, 30), fileName: e.fileName ?? null, requestedById: e.requestedById ?? null,
      },
    });
  }

  /** "Kunal, we have identified new master data entries during your import." for every administrator. */
  private async tellManagers(tx: TenantTx, auth: AuthContext, count: number, fileName: string | null): Promise<void> {
    const managers = await this.notifications.usersWithPermission(tx, auth.tenantId, 'crm:configure');
    const people = await personRefs(tx, auth.tenantId, managers);
    for (const id of managers) {
      const first = (people.get(id)?.name ?? '').split(' ')[0];
      await this.notifications.send(tx, auth.tenantId, [id], {
        type: 'master_data.pending',
        title: id === auth.userId
          ? `${first || 'Hello'}, we have identified new master data entries during your import.`
          : `${first || 'Hello'}, we have identified new master data entries during an import.`,
        body: fileName
          ? `New values waiting for your approval: ${count}, from ${fileName}. Approve, map to an existing value, reject or keep for later.`
          : `New values waiting for your approval: ${count}. Approve, map to an existing value, reject or keep for later.`,
        link: '/app/master-data/manage?section=approvals',
        actionRequired: true,
        senderId: auth.userId === id ? null : auth.userId,
      });
    }
  }

  // ───────────── Requests from people without the right to add ─────────────

  /** A designation, department or industry someone asked to add: queued for an administrator. */
  async request(auth: AuthContext, kind: GuardedKind, name: string, context: string[] = []): Promise<MasterPendingRow> {
    await this.master.seedFor(auth.tenantId);
    return this.prisma.run(auth, async (tx) => {
      const lists = await this.lists(tx, auth.tenantId);
      const off = await tx.masterValue.findFirst({ where: { tenantId: auth.tenantId, kind, scope: '', key: masterKey(name), active: false } });
      if (off) throw new ConflictException({ code: 'NAME_TAKEN', message: 'That value is in the list but turned off. Ask an administrator to turn it on.', details: [{ path: ['name'], message: 'That value is in the list but turned off.' }] });
      const listed = lists[kind].matcher.listed(name);
      if (listed) throw new ConflictException({ code: 'NAME_TAKEN', message: `That is already in the list as ${listed.name}.`, details: [{ path: ['name'], message: `That is already in the list as ${listed.name}.` }] });
      const row = await this.queue(tx, auth.tenantId, { kind, name: name.trim(), source: 'request', occurrences: 0, context, requestedById: auth.userId });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'master_value.requested', entityType: 'master_pending', entityId: row!.id, metadata: { kind, name } });
      const managers = (await this.notifications.usersWithPermission(tx, auth.tenantId, 'crm:configure')).filter((u) => u !== auth.userId);
      await this.notifications.send(tx, auth.tenantId, managers, {
        type: 'master_data.pending',
        title: (kind === 'INDUSTRY' ? `New industry waiting for approval: ${name.trim()}` : kind === 'DEPARTMENT' ? `New department waiting for approval: ${name.trim()}` : `New designation waiting for approval: ${name.trim()}`).slice(0, 200),
        body: 'Approve it to add it to Master Data, or map it to a value already there.',
        link: '/app/master-data/manage?section=approvals',
        actionRequired: true,
        senderId: auth.userId,
      });
      return (await this.toRows(tx, auth.tenantId, [row!], lists))[0]!;
    });
  }

  // ───────────── Values already on records ─────────────

  /**
   * Finds values on companies and contacts that the lists do not have (typed before the lists, or extracted from
   * outside) and puts them in the queue. Records keep their value until someone decides.
   */
  async scan(tx: TenantTx, tenantId: string): Promise<number> {
    const lists = await this.lists(tx, tenantId);
    let added = 0;
    for (const kind of GUARDED_KINDS) {
      const { counts, names } = await this.master.recordValues(tx, kind);
      const decided = new Set((await tx.masterPending.findMany({ where: { tenantId, kind }, select: { key: true } })).map((p) => p.key));
      for (const [k, n] of counts) {
        const name = names.get(k) ?? k;
        if (lists[kind].matcher.listed(name)) continue;
        if (decided.has(masterKey(name))) {
          await tx.masterPending.updateMany({ where: { tenantId, kind, key: masterKey(name), status: { in: OPEN }, source: 'records' }, data: { occurrences: n } });
          continue;
        }
        if (added >= 1000) break;
        await this.queue(tx, tenantId, { kind, name, source: 'records', occurrences: n });
        added++;
      }
    }
    const state = await tx.masterDataState.findFirst({ where: { tenantId } });
    if (state) await tx.masterDataState.update({ where: { id: state.id }, data: { scannedAt: new Date() } });
    return added;
  }

  // ───────────── The queue ─────────────

  async pending(auth: AuthContext, q: MasterPendingQuery, rescan = false): Promise<MasterPendingList> {
    await this.master.seedFor(auth.tenantId);
    return this.prisma.run(
      auth,
      async (tx) => {
        const state = await tx.masterDataState.findFirst({ where: { tenantId: auth.tenantId } });
        if (rescan || !state?.scannedAt || Date.now() - state.scannedAt.getTime() > SCAN_EVERY_MS) await this.scan(tx, auth.tenantId);
        const all = await tx.masterPending.findMany({ where: { tenantId: auth.tenantId }, select: { status: true, kind: true } });
        const counts = { PENDING: 0, LATER: 0, APPROVED: 0, MAPPED: 0, REJECTED: 0, byKind: { INDUSTRY: 0, DEPARTMENT: 0, DESIGNATION: 0 } } as MasterPendingList['counts'];
        for (const r of all) {
          counts[r.status as MasterPendingStatus]++;
          if (r.status === 'PENDING') counts.byKind[r.kind as GuardedKind]++;
        }
        const where: Record<string, unknown> = { tenantId: auth.tenantId };
        if (q.status === 'open') where.status = 'PENDING';
        else if (q.status !== 'all') where.status = q.status;
        if (q.kind) where.kind = q.kind;
        if (q.q) where.key = { contains: masterKey(q.q) };
        const rows = await tx.masterPending.findMany({ where, orderBy: [{ occurrences: 'desc' }, { createdAt: 'desc' }], take: 300 });
        const lists = await this.lists(tx, auth.tenantId);
        return { rows: await this.toRows(tx, auth.tenantId, rows, lists), counts, canManage: this.master.canManage(auth) };
      },
      { timeoutMs: 60_000 },
    );
  }

  /** How many values wait for a decision (the badge on Master Data). */
  async count(auth: AuthContext): Promise<{ pending: number }> {
    await this.master.seedFor(auth.tenantId);
    return this.prisma.run(
      auth,
      async (tx) => {
        // Records are checked here too (at most every few minutes), so the badge shows values typed or extracted lately.
        const state = await tx.masterDataState.findFirst({ where: { tenantId: auth.tenantId } });
        if (!state?.scannedAt || Date.now() - state.scannedAt.getTime() > SCAN_EVERY_MS) await this.scan(tx, auth.tenantId);
        return { pending: await tx.masterPending.count({ where: { tenantId: auth.tenantId, status: 'PENDING' } }) };
      },
      { timeoutMs: 60_000 },
    );
  }

  private async toRows(tx: TenantTx, tenantId: string, rows: Pending[], lists: Record<GuardedKind, { matcher: MasterMatcher }>): Promise<MasterPendingRow[]> {
    const people = await personRefs(tx, tenantId, rows.flatMap((r) => [r.requestedById, r.decidedById]));
    return rows.map((r) => {
      const kind = r.kind as GuardedKind;
      const open = OPEN.includes(r.status as MasterPendingStatus);
      const res = open ? lists[kind].matcher.resolve(r.name) : null;
      return {
        id: r.id,
        kind,
        name: r.name,
        status: r.status as MasterPendingStatus,
        source: r.source as MasterPendingSource,
        occurrences: r.occurrences,
        heldRecords: r.heldContactIds.length + r.heldCompanyIds.length,
        onRecords: r.source === 'records' ? r.occurrences : 0,
        suggestions: res?.suggestions ?? [],
        parts: res?.parts ?? [],
        long: res?.long ?? false,
        context: r.context,
        fileName: r.fileName,
        requestedBy: r.requestedById ? (people.get(r.requestedById)?.name ?? null) : null,
        decidedBy: r.decidedById ? (people.get(r.decidedById)?.name ?? null) : null,
        decidedAt: r.decidedAt?.toISOString() ?? null,
        result: r.resultValueId ? { id: r.resultValueId, name: r.resultName ?? '' } : null,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      };
    });
  }

  /** Approve, map, reject or keep for later, one value or many at once (bulk mapping). */
  async decide(auth: AuthContext, decisions: MasterDecision[], meta: RequestMeta): Promise<MasterDecideResult> {
    if (!this.master.canManage(auth)) throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Only administrators can approve Master Data values.' });
    const parsed = decisions.map((d) => masterDecisionSchema.parse(d));
    return this.prisma.run(
      auth,
      async (tx) => {
        const out: MasterDecideResult = { decided: 0, recordsUpdated: 0, errors: [] };
        for (const d of parsed) {
          const entry = await tx.masterPending.findFirst({ where: { id: d.id, tenantId: auth.tenantId } });
          if (!entry) {
            out.errors.push({ id: d.id, message: 'Not found.' });
            continue;
          }
          try {
            out.recordsUpdated += await this.decideOne(tx, auth, entry, d, meta);
            out.decided++;
          } catch (e) {
            out.errors.push({ id: d.id, message: (e as { message?: string }).message ?? 'Could not decide.' });
          }
        }
        return out;
      },
      { timeoutMs: 120_000 },
    );
  }

  private async decideOne(tx: TenantTx, auth: AuthContext, entry: Pending, d: ReturnType<typeof masterDecisionSchema.parse>, meta: RequestMeta): Promise<number> {
    const kind = entry.kind as GuardedKind;
    const lists = await this.lists(tx, auth.tenantId);
    const done = (status: MasterPendingStatus, result: { id: string; name: string } | null) =>
      tx.masterPending.update({ where: { id: entry.id }, data: { status, decidedById: auth.userId, decidedAt: new Date(), resultValueId: result?.id ?? null, resultName: result?.name ?? null, heldContactIds: [], heldCompanyIds: [] } });
    const record = (action: string, metadata: Record<string, unknown>) =>
      this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: `master_pending.${action}`, entityType: 'master_pending', entityId: entry.id, metadata: { kind, name: entry.name, source: entry.source, ...metadata }, meta });

    if (d.action === 'later') {
      await tx.masterPending.update({ where: { id: entry.id }, data: { status: 'LATER', decidedById: auth.userId, decidedAt: new Date() } });
      await record('later', {});
      return 0;
    }
    if (d.action === 'reject') {
      let n = 0;
      if (d.clearRecords) n = await this.renameOnRecords(tx, auth.tenantId, kind, entry.name, null);
      await done('REJECTED', null);
      await record('rejected', { clearedRecords: n, heldRecords: entry.heldContactIds.length + entry.heldCompanyIds.length });
      return n;
    }
    let target: { id: string; name: string };
    if (d.action === 'map') {
      const t = await tx.masterValue.findFirst({ where: { id: d.targetId!, tenantId: auth.tenantId, kind } });
      if (!t) throw notFound('Value');
      target = t;
      // The imported spelling becomes another name of the value, so the next import maps it by itself.
      if (masterKey(entry.name) !== t.key && !t.aliases.some((a) => masterKey(a) === masterKey(entry.name)) && entry.name.length <= 160 && !lists[kind].matcher.listed(entry.name)) {
        await tx.masterValue.update({ where: { id: t.id }, data: { aliases: [...t.aliases, entry.name], updatedById: auth.userId } });
      }
    } else {
      const name = (d.name ?? entry.name).trim();
      if (name.length > 160) throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'The name is too long for the list. Give it a shorter name, or map it to an existing value.' });
      const listed = lists[kind].matcher.listed(name);
      const parentIds = d.parentIds ?? this.parentIdsFor(lists, kind, entry.context);
      target = listed ?? (await this.addValue(tx, auth, kind, name, parentIds, entry.source === 'import' ? 'import' : entry.source === 'records' ? 'record' : 'user', meta, { pendingId: entry.id, aliases: masterKey(name) !== entry.key && entry.name.length <= 160 ? [entry.name] : [] }));
    }
    // Held import records get the value; records that carry the incoming spelling get the listed one.
    let n = await this.fillHeld(tx, auth.tenantId, kind, entry, target.name);
    if (masterKey(entry.name) !== masterKey(target.name) || entry.name !== target.name) n += await this.renameOnRecords(tx, auth.tenantId, kind, entry.name, target.name);
    await done(d.action === 'map' ? 'MAPPED' : 'APPROVED', { id: target.id, name: target.name });
    await record(d.action === 'map' ? 'mapped' : 'approved', { to: target.name, toId: target.id, recordsUpdated: n });
    return n;
  }

  /** Adds an approved value to its list (an administrator's decision), with its parents and other names. */
  private async addValue(tx: TenantTx, auth: AuthContext, kind: GuardedKind, name: string, parentIds: string[], source: 'import' | 'user' | 'record', meta: RequestMeta, extra: { aliases?: string[]; fileName?: string | null; pendingId?: string } = {}): Promise<{ id: string; name: string }> {
    const key = masterKey(name);
    const hit = await tx.masterValue.findFirst({ where: { tenantId: auth.tenantId, kind, scope: '', key } });
    if (hit) return hit;
    const last = await tx.masterValue.findFirst({ where: { tenantId: auth.tenantId, kind }, orderBy: { position: 'desc' }, select: { position: true } });
    const row = await tx.masterValue.create({
      data: { tenantId: auth.tenantId, kind, name, key, scope: '', position: (last?.position ?? -1) + 1, source, parentIds: kind === 'INDUSTRY' ? [] : parentIds, aliases: extra.aliases ?? [], createdById: auth.userId, updatedById: auth.userId },
    });
    await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'master_value.approved', entityType: 'master_value', entityId: row.id, metadata: { kind, name, parentIds, fileName: extra.fileName ?? null, pendingId: extra.pendingId ?? null }, meta });
    return row;
  }

  /** Gives held import records the decided value, where the field is still empty. */
  private async fillHeld(tx: TenantTx, tenantId: string, kind: GuardedKind, entry: Pending, value: string): Promise<number> {
    if (kind === 'INDUSTRY') {
      if (!entry.heldCompanyIds.length) return 0;
      const companies = await tx.company.findMany({ where: { tenantId, id: { in: entry.heldCompanyIds } }, select: { id: true, industry: true, industries: true } });
      let n = 0;
      for (const c of companies) {
        if (c.industries.some((i) => masterKey(i) === masterKey(value)) && c.industry) continue;
        await tx.company.update({ where: { id: c.id }, data: { industry: c.industry ?? value, industries: [...new Set([...(c.industries.length ? c.industries : c.industry ? [c.industry] : []), value])] } });
        n++;
      }
      return n;
    }
    if (!entry.heldContactIds.length) return 0;
    const field = kind === 'DEPARTMENT' ? 'department' : 'jobTitle';
    const r = await tx.contact.updateMany({ where: { tenantId, id: { in: entry.heldContactIds }, OR: [{ [field]: null }, { [field]: { isSet: false } }, { [field]: '' }] }, data: { [field]: value } });
    return r.count;
  }

  /** Puts `to` (or nothing) on the companies or contacts carrying `from`; returns how many changed. */
  async renameOnRecords(tx: TenantTx, tenantId: string, kind: GuardedKind, from: string, to: string | null): Promise<number> {
    const like = { equals: from, mode: 'insensitive' as const };
    if (kind === 'INDUSTRY') {
      let n = (await tx.company.updateMany({ where: { tenantId, industry: like }, data: { industry: to } })).count;
      const hits = await tx.company.findMany({ where: { tenantId, industries: { has: from } }, select: { id: true, industries: true }, take: 5000 });
      for (const h of hits) {
        const list = h.industries.flatMap((v) => (v === from ? (to ? [to] : []) : [v]));
        await tx.company.update({ where: { id: h.id }, data: { industries: [...new Set(list)] } });
      }
      n = Math.max(n, hits.length);
      return n;
    }
    if (kind === 'DEPARTMENT') return (await tx.contact.updateMany({ where: { tenantId, department: like }, data: { department: to } })).count;
    const a = await tx.contact.updateMany({ where: { tenantId, jobTitle: like }, data: { jobTitle: to } });
    const b = await tx.contact.updateMany({ where: { tenantId, designation: like }, data: { designation: to } });
    return Math.max(a.count, b.count);
  }

  // ───────────── Duplicates and merging ─────────────

  /** Listed values that look like the same thing, with how many records use each. */
  async duplicates(auth: AuthContext, kind: GuardedKind): Promise<MasterDuplicatePair[]> {
    await this.master.seedFor(auth.tenantId);
    return this.prisma.run(
      auth,
      async (tx) => {
        const { rows } = (await this.lists(tx, auth.tenantId))[kind];
        const pairs = findDuplicatePairs(rows.filter((r) => r.active), 150);
        const usage = await this.master.usage(tx, kind);
        const u = (name: string) => usage.get(masterKey(name)) ?? 0;
        return pairs.map((p) => ({ a: { id: p.a.id, name: p.a.name, usage: u(p.a.name) }, b: { id: p.b.id, name: p.b.name, usage: u(p.b.name) }, score: p.score, how: p.how }));
      },
      { timeoutMs: 60_000 },
    );
  }

  /**
   * Merges one value into another without losing records: companies and contacts move to the kept value, the merged
   * value's children (departments, designations) and other names move with them, and its name becomes another name.
   */
  merge(auth: AuthContext, id: string, targetId: string, meta: RequestMeta): Promise<{ recordsUpdated: number; target: { id: string; name: string } }> {
    return this.prisma.run(
      auth,
      async (tx) => {
        if (id === targetId) throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'Choose another value to merge into.' });
        const from = await tx.masterValue.findFirst({ where: { id, tenantId: auth.tenantId } });
        const into = await tx.masterValue.findFirst({ where: { id: targetId, tenantId: auth.tenantId } });
        if (!from || !into) throw notFound('Value');
        if (from.kind !== into.kind || !(GUARDED_KINDS as readonly string[]).includes(from.kind)) throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'Only values of the same list can be merged.' });
        const kind = from.kind as GuardedKind;
        const n = await this.renameOnRecords(tx, auth.tenantId, kind, from.name, into.name);
        const aliases = [...into.aliases];
        for (const a of [from.name, ...from.aliases]) {
          if (masterKey(a) !== into.key && !aliases.some((x) => masterKey(x) === masterKey(a))) aliases.push(a);
          if (a !== from.name) await this.renameOnRecords(tx, auth.tenantId, kind, a, into.name);
        }
        const parentIds = [...new Set([...into.parentIds, ...from.parentIds])].slice(0, 40);
        const children = await tx.masterValue.findMany({ where: { tenantId: auth.tenantId, parentIds: { has: from.id } }, select: { id: true, parentIds: true } });
        for (const c of children) await tx.masterValue.update({ where: { id: c.id }, data: { parentIds: [...new Set(c.parentIds.map((p) => (p === from.id ? into.id : p)))] } });
        await tx.masterValue.update({ where: { id: into.id }, data: { aliases, parentIds, updatedById: auth.userId } });
        await tx.masterValue.delete({ where: { id: from.id } });
        await tx.masterPending.updateMany({ where: { tenantId: auth.tenantId, resultValueId: from.id }, data: { resultValueId: into.id, resultName: into.name } });
        await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'master_value.merged', entityType: 'master_value', entityId: into.id, metadata: { kind, from: from.name, fromId: from.id, into: into.name, recordsUpdated: n, children: children.length }, meta });
        return { recordsUpdated: n, target: { id: into.id, name: into.name } };
      },
      { timeoutMs: 60_000 },
    );
  }
}
