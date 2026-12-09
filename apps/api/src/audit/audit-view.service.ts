import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma, TenantTx } from '@dealflow/database';
import {
  type AuditLogFilters,
  type AuditLogPage,
  type AuditLogQuery,
  type AuditLogRow,
  type AuditScope,
  AUDIT_VERB_ENDINGS,
  auditCategoryMatchers,
  auditCategoryOf,
  auditFieldLabel,
  auditRecordTypeLabel,
  auditVerbOf,
  describeAuditAction,
  FEATURE_BY_KEY,
  type FeatureKey,
  TARGET_METRIC_LABEL,
  TARGET_PERIOD_LABEL,
  type TargetMetric,
  type TargetPeriod,
} from '@dealflow/types';
import type { AuthContext } from '../common/auth-context';
import { PrismaService } from '../common/prisma.service';
import { toCsv } from '../crm/csv';
import { branchIds, resolveOrganisation, type StoredNode } from '../workspaces/access';

/**
 * Reading the organisation's audit log by workspace level (ADR 0071, part 7). The Super Workspace reads everything
 * its organisation recorded. A Manager Workspace reads only what its own team did, or what was done to its team's
 * workspaces, and only while the Super Workspace allows it. Executive Workspaces never read the log. The entries
 * themselves stay append-only: nothing here changes them.
 */

interface Reach {
  scope: AuditScope;
  /** Null = the whole organisation. */
  userIds: string[] | null;
  workspaceIds: string[] | null;
  nodes: StoredNode[];
}

const auditNotPermitted = () =>
  new ForbiddenException({ code: 'AUDIT_NOT_PERMITTED', message: 'Your Super Workspace has not let your workspace read the audit log.' });

const asStrings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const shown = (v: unknown): string => {
  if (v === null || v === undefined || v === '') return 'none';
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  if (typeof v === 'object') return Array.isArray(v) ? v.map(shown).join(', ') : JSON.stringify(v).slice(0, 120);
  const t = String(v);
  return t.length > 120 ? `${t.slice(0, 120)}…` : t;
};

/**
 * Milliseconds east of UTC that `tz` keeps at the instant `ms` (330 minutes for Asia/Kolkata), from Intl alone.
 */
export function zoneOffsetMs(ms: number, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(ms));
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second')) - (ms - (ms % 1000));
}

/** The UTC instant of a wall-clock time ("2026-12-09T15:30:05") in `tz`. */
export function zonedTimeToUtc(local: string, tz: string): Date {
  const [d, t = '00:00:00'] = local.split('T');
  const [y, mo, da] = d!.split('-').map(Number);
  const [h, mi, se = 0] = t.split(':').map(Number);
  const guess = Date.UTC(y!, mo! - 1, da!, h!, mi!, se);
  let at = guess - zoneOffsetMs(guess, tz);
  // Near a clock change the offset at the answer can differ from the guess's: settle on the answer's.
  at = guess - zoneOffsetMs(at, tz);
  return new Date(at);
}

/** The first instant of a filter's start, and the first instant after its end (a whole day, or to the second). */
export function timeFrame(from: string | undefined, to: string | undefined, tz = 'UTC'): { gte?: Date; lt?: Date } {
  const out: { gte?: Date; lt?: Date } = {};
  if (from) out.gte = zonedTimeToUtc(from, tz);
  if (to) {
    if (to.includes('T')) {
      const end = zonedTimeToUtc(to, tz);
      // To the minute: the whole minute counts; to the second: that whole second.
      out.lt = new Date(end.getTime() + (to.length > 16 ? 1_000 : 60_000));
    } else {
      const next = new Date(`${to}T00:00:00.000Z`);
      next.setUTCDate(next.getUTCDate() + 1);
      out.lt = zonedTimeToUtc(next.toISOString().slice(0, 10), tz);
    }
  }
  return out;
}

const featureName = (k: string) => FEATURE_BY_KEY[k as FeatureKey]?.label ?? k;

/** Short lines saying what changed, from the shapes the services write. */
export function changeLines(metadata: unknown, names?: Map<string, string>): string[] {
  if (!metadata || typeof metadata !== 'object') return [];
  const m = metadata as Record<string, unknown>;
  const out: string[] = [];
  if (Array.isArray(m.changes)) {
    for (const c of m.changes) {
      if (typeof c === 'string') out.push(c);
      else if (c && typeof c === 'object' && 'field' in c) {
        const x = c as { field: string; from?: unknown; to?: unknown };
        out.push(`${auditFieldLabel(x.field)}: ${shown(x.from)} → ${shown(x.to)}`);
      }
    }
  } else if (m.changes && typeof m.changes === 'object') {
    // { field: { from, to } }, as the CRM services' diff() writes it.
    for (const [field, c] of Object.entries(m.changes as Record<string, unknown>).slice(0, 25)) {
      if (c && typeof c === 'object' && ('from' in c || 'to' in c)) {
        const x = c as { from?: unknown; to?: unknown };
        out.push(`${auditFieldLabel(field)}: ${shown(x.from)} → ${shown(x.to)}`);
      }
    }
  }
  const sub = m.sub as { type?: unknown } | undefined;
  if (m.auto && sub && typeof sub.type === 'string' && typeof m.name === 'string') out.push(`${auditRecordTypeLabel(sub.type)}: ${m.name}`);
  // What a request set, for entries the log wrote on its own (ADR 0126).
  if (m.set && typeof m.set === 'object' && !Array.isArray(m.set))
    for (const [field, v] of Object.entries(m.set as Record<string, unknown>).slice(0, 25)) out.push(`${auditFieldLabel(field)}: ${typeof v === 'string' && names?.get(v) ? names.get(v) : shown(v)}`);
  const hiddenFields = asStrings(m.fields).filter((f) => !(m.set && typeof m.set === 'object' && f in (m.set as object)));
  if (hiddenFields.length && m.auto) out.push(`Also changed: ${hiddenFields.map(auditFieldLabel).join(', ')}`);
  if (typeof m.count === 'number' && m.auto) out.push(`${m.count} items`);
  const on = asStrings(m.featuresEnabled);
  const off = asStrings(m.featuresDisabled);
  if (on.length) out.push(`Switched on: ${on.map(featureName).join(', ')}`);
  if (off.length) out.push(`Switched off: ${off.map(featureName).join(', ')}`);
  for (const [key, label] of [
    ['canCreateExecutives', 'May create Executive Workspaces'],
    ['canViewOtherManagers', 'May see other managers’ reports'],
    ['canViewAuditLog', 'May read its team’s audit log'],
    ['canChatWithPeers', 'May chat with workspaces of its level'],
  ] as const)
    if (typeof m[key] === 'boolean') out.push(`${label}: ${m[key] ? 'yes' : 'no'}`);
  if (m.actionsTo !== undefined) out.push('Actions changed');
  if (typeof m.amountFrom === 'number' && typeof m.amountTo === 'number' && m.amountFrom !== m.amountTo) out.push(`Amount: ${m.amountFrom} → ${m.amountTo}`);
  if (typeof m.metric === 'string' && typeof m.amount === 'number')
    out.push(`${TARGET_METRIC_LABEL[m.metric as TargetMetric] ?? m.metric}, ${TARGET_PERIOD_LABEL[m.period as TargetPeriod] ?? m.period ?? ''}: ${m.amount}`.replace(', :', ':'));
  if (typeof m.reason === 'string' && m.reason) out.push(`Reason: ${m.reason}`);
  return out;
}

/** CRM records whose history anyone who may read them may read. */
const RECORD_READ: Record<string, { permission: string; exists: (tx: TenantTx, tenantId: string, id: string) => Promise<boolean> }> = {
  company: { permission: 'companies:read', exists: async (tx, tenantId, id) => !!(await tx.company.findFirst({ where: { id, tenantId }, select: { id: true } })) },
  contact: { permission: 'contacts:read', exists: async (tx, tenantId, id) => !!(await tx.contact.findFirst({ where: { id, tenantId }, select: { id: true } })) },
  lead: { permission: 'leads:read', exists: async (tx, tenantId, id) => !!(await tx.lead.findFirst({ where: { id, tenantId }, select: { id: true } })) },
  deal: { permission: 'deals:read', exists: async (tx, tenantId, id) => !!(await tx.opportunity.findFirst({ where: { id, tenantId }, select: { id: true } })) },
  task: { permission: 'activities:read', exists: async (tx, tenantId, id) => !!(await tx.task.findFirst({ where: { id, tenantId }, select: { id: true } })) },
};

@Injectable()
export class AuditViewService {
  constructor(private readonly prisma: PrismaService) {}

  async list(auth: AuthContext, q: AuditLogQuery): Promise<AuditLogPage> {
    return this.prisma.run(auth, async (tx) => {
      const reach = await this.reach(tx, auth);
      const where = await this.where(tx, auth, reach, q);
      const rows = await tx.auditLog.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: q.limit + 1,
        ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      });
      const page = rows.slice(0, q.limit);
      return { items: await this.rows(tx, auth, reach, page), nextCursor: rows.length > q.limit ? (page.at(-1)?.id ?? null) : null, scope: reach.scope };
    });
  }

  /**
   * One record's history (ADR 0126): every entry about it, newest first, for anyone who may read the record. CRM
   * records need their read permission and must belong to the organisation; anything else needs the audit log.
   */
  async recordHistory(auth: AuthContext, type: string, id: string, q: { limit: number; cursor?: string }): Promise<AuditLogPage> {
    return this.prisma.run(auth, async (tx) => {
      const crm = RECORD_READ[type];
      let reach: Reach;
      if (crm) {
        if (!auth.permissions.includes(crm.permission)) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Record not found.' });
        if (!(await crm.exists(tx, auth.tenantId, id))) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Record not found.' });
        const org = await resolveOrganisation(tx, auth.tenantId);
        reach = { scope: 'ORGANISATION', userIds: null, workspaceIds: null, nodes: [...org.byId.values()].map((a) => a.node) };
      } else {
        if (!auth.permissions.includes('audit:read')) throw auditNotPermitted();
        reach = await this.reach(tx, auth);
      }
      const rows = await tx.auditLog.findMany({
        where: { tenantId: auth.tenantId, entityType: type, entityId: id },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: q.limit + 1,
        ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      });
      const page = rows.slice(0, q.limit);
      return { items: await this.rows(tx, auth, reach, page), nextCursor: rows.length > q.limit ? (page.at(-1)?.id ?? null) : null, scope: reach.scope };
    });
  }

  /** The time log as a spreadsheet: every matching entry (up to 20,000), times to the second in the viewer's zone. */
  async exportCsv(auth: AuthContext, q: AuditLogQuery): Promise<{ csv: string; rows: number; capped: boolean }> {
    const CAP = 20_000;
    const tz = q.tz ?? 'UTC';
    return this.prisma.run(
      auth,
      async (tx) => {
        const reach = await this.reach(tx, auth);
        const where = await this.where(tx, auth, reach, q);
        const raw = await tx.auditLog.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: CAP + 1 });
        const page = raw.slice(0, CAP);
        const rows = await this.rows(tx, auth, reach, page);
        const day = new Intl.DateTimeFormat('en-GB', { timeZone: tz, day: '2-digit', month: 'short', year: 'numeric' });
        const time = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit' });
        const csv = toCsv(
          ['Date', 'Time', 'Time zone', 'Person', 'Workspace', 'What', 'Action code', 'Record type', 'Record', 'Changes', 'Result', 'IP address', 'Recorded at (UTC)'],
          rows.map((r) => {
            const at = new Date(r.createdAt);
            return [
              day.format(at), time.format(at), tz, r.actor?.name ?? r.actorName ?? r.actorType, r.actor?.workspace?.name ?? '',
              r.summary, r.action, r.record ? auditRecordTypeLabel(r.record.type) : '', r.record?.label ?? r.record?.id ?? '',
              r.changes.join('; '), r.outcome === 'REFUSED' ? 'Refused' : 'Done', r.ipAddress ?? '', r.createdAt,
            ];
          }),
        );
        return { csv, rows: rows.length, capped: raw.length > CAP };
      },
      { timeoutMs: 60_000 },
    );
  }

  async filters(auth: AuthContext): Promise<AuditLogFilters> {
    return this.prisma.run(auth, async (tx) => {
      const reach = await this.reach(tx, auth);
      const nodes = reach.nodes.filter((n) => !reach.workspaceIds || reach.workspaceIds.includes(n.id));
      const members = await tx.membership.findMany({
        where: { tenantId: auth.tenantId, ...(reach.userIds ? { userId: { in: reach.userIds } } : {}) },
        select: { user: { select: { id: true, name: true } } },
      });
      const people = [...new Map(members.map((m) => [m.user.id, { id: m.user.id, name: m.user.name }])).values()].sort((a, b) => a.name.localeCompare(b.name));
      const types = await tx.auditLog.findMany({ where: { tenantId: auth.tenantId, entityType: { not: null } }, distinct: ['entityType'], select: { entityType: true } });
      const recordTypes = types
        .map((t) => t.entityType!)
        .filter(Boolean)
        .map((type) => ({ type, label: auditRecordTypeLabel(type) }))
        .sort((a, b) => a.label.localeCompare(b.label));
      return { scope: reach.scope, workspaces: nodes.map((n) => ({ id: n.id, name: n.name, level: n.level })), people, recordTypes };
    });
  }

  /** What the caller may read: the organisation, or its own team. */
  private async reach(tx: TenantTx, auth: AuthContext): Promise<Reach> {
    const org = await resolveOrganisation(tx, auth.tenantId);
    const nodes = [...org.byId.values()].map((a) => a.node);
    const me = auth.workspaceNodeId ? org.byId.get(auth.workspaceNodeId) : org.root;
    if (!me || me.level === 'SUPER') return { scope: 'ORGANISATION', userIds: null, workspaceIds: null, nodes };
    if (me.level !== 'MANAGER' || !me.node.canViewAuditLog || me.node.archivedAt) throw auditNotPermitted();
    const ids = [...branchIds(nodes, me.node.id)];
    // Everyone who has worked in the team, including people who have since left it, so their entries stay readable.
    const members = await tx.membership.findMany({ where: { tenantId: auth.tenantId, workspaceNodeId: { in: ids } }, select: { userId: true } });
    return { scope: 'TEAM', userIds: [...new Set(members.map((m) => m.userId))], workspaceIds: ids, nodes };
  }

  private async where(tx: TenantTx, auth: AuthContext, reach: Reach, q: AuditLogQuery): Promise<Prisma.AuditLogWhereInput> {
    const and: Prisma.AuditLogWhereInput[] = [{ tenantId: auth.tenantId }];
    if (reach.userIds && reach.workspaceIds)
      and.push({ OR: [{ actorUserId: { in: reach.userIds } }, { entityType: 'workspace', entityId: { in: reach.workspaceIds } }] });
    if (q.category) {
      const { exact, prefixes } = auditCategoryMatchers(q.category);
      and.push({ OR: [...(exact.length ? [{ action: { in: exact } }] : []), ...prefixes.map((p) => ({ action: { startsWith: p } }))] });
    }
    // The Super Workspace and everything below it is the whole organisation: no narrowing needed.
    const chosen = q.workspaceId ? reach.nodes.find((n) => n.id === q.workspaceId) : undefined;
    if (q.workspaceId && chosen?.level !== 'SUPER') {
      if (!chosen || (reach.workspaceIds && !reach.workspaceIds.includes(q.workspaceId))) throw auditNotPermitted();
      const ids = [...branchIds(reach.nodes, q.workspaceId)];
      const members = await tx.membership.findMany({ where: { tenantId: auth.tenantId, workspaceNodeId: { in: ids } }, select: { userId: true } });
      and.push({ OR: [{ actorUserId: { in: [...new Set(members.map((m) => m.userId))] } }, { entityType: 'workspace', entityId: { in: ids } }] });
    }
    if (q.actorUserId) and.push({ actorUserId: q.actorUserId });
    // Entries written before outcomes were recorded have none: they all happened.
    if (q.outcome) and.push(q.outcome === 'REFUSED' ? { outcome: 'REFUSED' } : { outcome: { not: 'REFUSED' } });
    const frame = timeFrame(q.from, q.to, q.tz);
    if (frame.gte || frame.lt) and.push({ createdAt: frame });
    if (q.entityType) and.push({ entityType: q.entityType });
    if (q.entityId) and.push({ entityId: q.entityId });
    if (q.action) and.push({ action: { contains: q.action.toLowerCase() } });
    if (q.verb) {
      const ends = (v: keyof typeof AUDIT_VERB_ENDINGS) => AUDIT_VERB_ENDINGS[v].flatMap((e) => [{ action: { endsWith: `.${e}` } }, { action: { endsWith: `_${e}` } }]);
      if (q.verb === 'other') and.push({ NOT: { OR: [...ends('created'), ...ends('updated'), ...ends('deleted')] } });
      else and.push({ OR: ends(q.verb) });
    }
    return { AND: and };
  }

  private async rows(tx: TenantTx, auth: AuthContext, reach: Reach, page: Prisma.AuditLogGetPayload<object>[]): Promise<AuditLogRow[]> {
    const tenantId = auth.tenantId;
    const actorIds = [...new Set(page.map((r) => r.actorUserId).filter((v): v is string => !!v))];
    // Records an automatic entry's request named by id (companyId, ownerId…), so its lines can say their names.
    const setRefs = (keys: string[]) =>
      page.flatMap((r) => {
        const set = (r.metadata as { set?: Record<string, unknown> } | null)?.set;
        return set && typeof set === 'object' ? keys.map((k) => set[k]).filter((v): v is string => typeof v === 'string' && v.length > 0) : [];
      });
    const REF_KEYS: Record<string, string[]> = { company: ['companyId'], contact: ['contactId'], lead: ['leadId'], deal: ['opportunityId', 'dealId'], task: ['taskId'] };
    const ids = (type: string) => [...new Set([...page.filter((r) => r.entityType === type && r.entityId).map((r) => r.entityId!), ...setRefs(REF_KEYS[type] ?? [])])];
    const personRefs = setRefs(['ownerId', 'assigneeId', 'userId', 'toUserId', 'managerId', 'pocUserId']);
    const [users, memberships, tasks, companies, contacts, leads, deals, targets, tickets] = await Promise.all([
      actorIds.length || personRefs.length ? this.prisma.user.findMany({ where: { id: { in: [...new Set([...actorIds, ...personRefs])] } }, select: { id: true, name: true } }) : [],
      actorIds.length ? tx.membership.findMany({ where: { tenantId, userId: { in: actorIds } }, select: { userId: true, workspaceNodeId: true } }) : [],
      ids('task').length ? tx.task.findMany({ where: { tenantId, id: { in: ids('task') } }, select: { id: true, title: true } }) : [],
      ids('company').length ? tx.company.findMany({ where: { tenantId, id: { in: ids('company') } }, select: { id: true, name: true } }) : [],
      ids('contact').length ? tx.contact.findMany({ where: { tenantId, id: { in: ids('contact') } }, select: { id: true, firstName: true, lastName: true } }) : [],
      ids('lead').length ? tx.lead.findMany({ where: { tenantId, id: { in: ids('lead') } }, select: { id: true, fullName: true } }) : [],
      ids('deal').length ? tx.opportunity.findMany({ where: { tenantId, id: { in: ids('deal') } }, select: { id: true, name: true } }) : [],
      ids('workspace_target').length ? tx.workspaceTarget.findMany({ where: { tenantId, id: { in: ids('workspace_target') } }, select: { id: true, metric: true, period: true, workspaceNodeId: true } }) : [],
      ids('support_ticket').length ? tx.supportTicket.findMany({ where: { tenantId, id: { in: ids('support_ticket') } }, select: { id: true, number: true, subject: true } }) : [],
    ]);
    const nodeById = new Map(reach.nodes.map((n) => [n.id, n]));
    const name = new Map(users.map((u) => [u.id, u.name]));
    const seat = new Map(memberships.map((m) => [m.userId, m.workspaceNodeId]));
    const rootNode = reach.nodes.find((n) => n.level === 'SUPER' && !n.parentId);
    const label = new Map<string, string>([
      ...tasks.map((t) => [t.id, t.title] as const),
      ...companies.map((c) => [c.id, c.name] as const),
      ...contacts.map((c) => [c.id, [c.firstName, c.lastName].filter(Boolean).join(' ')] as const),
      ...leads.map((l) => [l.id, l.fullName] as const),
      ...deals.map((d) => [d.id, d.name] as const),
      ...targets.map((t) => [t.id, `${TARGET_METRIC_LABEL[t.metric as TargetMetric] ?? t.metric}, ${TARGET_PERIOD_LABEL[t.period as TargetPeriod] ?? t.period}: ${nodeById.get(t.workspaceNodeId)?.name ?? ''}`.replace(/: $/, '')] as const),
      ...tickets.map((t) => [t.id, `#${t.number} ${t.subject}`] as const),
    ]);

    const refNames = new Map<string, string>([...label, ...name]);
    return page.map((r) => {
      const m = (r.metadata ?? {}) as Record<string, unknown>;
      const nodeId = r.actorUserId ? seat.get(r.actorUserId) : undefined;
      const node = nodeId ? nodeById.get(nodeId) : r.actorUserId ? rootNode : undefined;
      const fromMeta = [m.name, m.title, m.subject, m.workspace, m.email].find((v): v is string => typeof v === 'string' && !!v) ?? null;
      const recordLabel = !r.entityType
        ? null
        : r.entityType === 'workspace'
          ? (r.entityId ? nodeById.get(r.entityId)?.name : null) ?? fromMeta ?? (r.entityId?.startsWith('root:') || r.entityId === rootNode?.id ? 'Super Workspace' : null)
          : r.entityType === 'subscription'
            ? 'Subscription'
            : (r.entityId ? label.get(r.entityId) : null) ?? fromMeta;
      const actorName = r.actorUserId ? (name.get(r.actorUserId) ?? null) : null;
      return {
        id: r.id,
        action: r.action,
        summary: describeAuditAction(r.action),
        verb: auditVerbOf(r.action),
        auto: m.auto === true,
        outcome: r.outcome === 'REFUSED' ? 'REFUSED' : 'DONE',
        category: auditCategoryOf(r.action),
        actorType: r.actorType,
        actorName,
        actor: r.actorUserId && actorName ? { id: r.actorUserId, name: actorName, workspace: node ? { id: node.id, name: node.name, level: node.level } : null } : null,
        entityType: r.entityType,
        entityId: r.entityId,
        record: r.entityType ? { type: r.entityType, id: r.entityId, label: recordLabel ?? null } : null,
        changes: changeLines(m, refNames),
        metadata: r.metadata,
        ipAddress: r.ipAddress,
        createdAt: r.createdAt.toISOString(),
      };
    });
  }
}
