import type { Prisma, TenantTx } from '@dealflow/database';
import { ForbiddenException, Injectable } from '@nestjs/common';
import {
  type InsightActivity,
  type InsightAlert,
  type InsightKpi,
  type InsightKpiValue,
  type InsightManagerRow,
  type InsightPeriod,
  type InsightQueueItem,
  type InsightTarget,
  type MobileInsightPerson,
  type MobileInsights,
  type MobileInsightsQuery,
  type MobileInsightTrendPoint,
  type MobileWorkspaceLevel,
  type TargetRow,
  targetPace,
} from '@dealflow/types';
import type { AuthContext } from '../../common/auth-context';
import { PrismaService } from '../../common/prisma.service';
import { CAP, Metrics, OUTREACH_KINDS, r2 } from '../../command-center/metrics';
import { isOpened, isUncertainOnly } from '../../email-insights/aggregate';
import { photoUrl } from '../../profile-photos/profile-photos.service';
import { loadRates } from '../../revenue/fx';
import { branchIds } from '../../workspaces/access';
import { callerOf, type Org } from '../../workspace-work/hierarchy';
import { TargetsService } from '../../workspace-work/targets.service';
import { resolveOrganisation } from '../../workspaces/access';
import { MobileConfigService } from '../mobile-config.service';

const DAY = 86_400_000;
const unset = (f: string) => [{ [f]: null }, { [f]: { isSet: false } }];

interface Range {
  start: Date;
  end: Date;
}

/**
 * The period and the one before it, in whole days of the person's own time zone (`tz` minutes east of UTC).
 * "This month" is compared with the same number of days at the start of the previous month, so a month half gone is
 * never measured against a whole one.
 */
export function insightRanges(period: InsightPeriod, tz: number, now: Date, from?: string, to?: string): { current: Range; previous: Range } {
  const off = tz * 60_000;
  const local = new Date(now.getTime() + off);
  const y = local.getUTCFullYear();
  const m = local.getUTCMonth();
  const day0 = Date.UTC(y, m, local.getUTCDate()) - off;
  const span = (start: number, end: number): { current: Range; previous: Range } => ({ current: { start: new Date(start), end: new Date(end) }, previous: { start: new Date(start - (end - start)), end: new Date(start) } });
  switch (period) {
    case 'today':
      return span(day0, day0 + DAY);
    case 'yesterday':
      return span(day0 - DAY, day0);
    case '7d':
      return span(day0 - 6 * DAY, day0 + DAY);
    case '30d':
      return span(day0 - 29 * DAY, day0 + DAY);
    case 'this_month': {
      const m0 = Date.UTC(y, m, 1) - off;
      const m1 = Date.UTC(y, m + 1, 1) - off;
      const pm0 = Date.UTC(y, m - 1, 1) - off;
      const elapsed = day0 + DAY - m0;
      return { current: { start: new Date(m0), end: new Date(m1) }, previous: { start: new Date(pm0), end: new Date(Math.min(m0, pm0 + elapsed)) } };
    }
    case 'last_month': {
      const m0 = Date.UTC(y, m, 1) - off;
      const pm0 = Date.UTC(y, m - 1, 1) - off;
      const ppm0 = Date.UTC(y, m - 2, 1) - off;
      return { current: { start: new Date(pm0), end: new Date(m0) }, previous: { start: new Date(ppm0), end: new Date(pm0) } };
    }
    case 'custom': {
      const a = Date.parse(`${from}T00:00:00Z`) - off;
      const b = Date.parse(`${to}T00:00:00Z`) - off + DAY;
      return span(a, b);
    }
  }
}

type Scope = { users: string[] | null; nodeIds: string[] | null };
type Rates = Awaited<ReturnType<typeof loadRates>>;

/**
 * Role dashboards on the phone (ADR 0123). The scope comes from the hierarchy, never from the request: the whole
 * organisation for a Super Workspace administrator, the team below a manager, the person for everyone else. Only the
 * sections the Super Workspace switched on for the level are worked out and sent.
 */
@Injectable()
export class MobileInsightsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configs: MobileConfigService,
    private readonly targets: TargetsService,
  ) {}

  async insights(auth: AuthContext, q: MobileInsightsQuery, now = new Date()): Promise<MobileInsights> {
    const config = await this.prisma.run(auth, (tx) => this.configs.resolvedFor(tx, auth));
    const settings = config.insights;
    if (!settings) throw new ForbiddenException({ code: 'MOBILE_MODULE_OFF', message: 'This part of SampForce is not available in your mobile app.' });
    const on = new Set(settings.sections);
    const period = q.period ?? settings.defaultPeriod;
    const { current, previous } = insightRanges(period, q.tz, now, q.from, q.to);
    const targetRows = on.has('targets') || on.has('today') || on.has('alerts') ? await this.targets.list(auth).then((v) => v.targets).catch(() => [] as TargetRow[]) : [];

    return this.prisma.run(auth, async (tx) => {
      const org = await resolveOrganisation(tx, auth.tenantId);
      const me = callerOf(auth, org);
      const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: auth.tenantId }, select: { name: true, defaultCurrency: true } });
      const rates = await loadRates(tx, auth.tenantId);
      const nodes = [...org.byId.values()].map((a) => a.node);

      // The scope, from the hierarchy only.
      let scope: MobileInsights['scope'] = 'SELF';
      let s: Scope = { users: [auth.userId], nodeIds: auth.workspaceNodeId ? [auth.workspaceNodeId] : [] };
      let title = (await tx.user.findUnique({ where: { id: auth.userId }, select: { name: true } }))?.name ?? '';
      if (me.level === 'SUPER' && auth.permissions.includes('members:manage')) {
        scope = 'ORGANISATION';
        s = { users: null, nodeIds: null };
        title = tenant.name;
      } else if (me.level === 'MANAGER') {
        scope = 'TEAM';
        const ids = [...branchIds(nodes, me.node.id)];
        s = { users: await this.members(tx, auth.tenantId, ids), nodeIds: ids };
        title = me.node.name;
      }

      const k = new Kpis(tx, auth.tenantId, tenant.defaultCurrency, rates, now);
      const wanted = settings.kpis;
      const kpis: InsightKpiValue[] = on.has('kpis')
        ? await Promise.all(
            wanted.map(async (key) => {
              const value = await k.value(key, s, current);
              const prev = key === 'follow_ups_pending' ? null : await k.value(key, s, previous);
              return { key, value, previous: prev };
            }),
          )
        : [];
      const uncertainOpens = on.has('kpis') && wanted.includes('emails_opened') ? (await k.emails(s.users, current)).uncertain : null;

      const people = on.has('ranking') || on.has('inactive') || on.has('managers') || on.has('alerts') ? await this.people(tx, auth.tenantId, org, s, k, current) : [];
      const ranked = [...people].sort((a, b) => b.score - a.score || b.revenue - a.revenue || a.name.localeCompare(b.name));
      const quiet = people.filter((p) => p.leads + p.contacted + p.calls + p.emails + p.followUpsDone + p.meetings + p.dealsWon === 0 && !(p.lastActiveAt && new Date(p.lastActiveAt) >= current.start));

      const running = targetRows.filter((t) => t.state === 'RUNNING' && (scope === 'ORGANISATION' || (s.nodeIds ?? []).includes(t.workspace.id)));
      const targets: InsightTarget[] = running.map((t) => {
        const start = Date.parse(`${t.startsOn}T00:00:00Z`);
        const end = Date.parse(`${t.endsOn}T00:00:00Z`) + DAY;
        return { id: t.id, workspace: t.workspace.name, metric: t.metric, period: t.period, amount: t.amount, achieved: t.achieved, percent: t.percent, pace: targetPace(t.percent, (now.getTime() - start) / (end - start)), endsOn: t.endsOn };
      });

      const [teamSize, managers, alerts, queue, trend, activity, achievements, today] = await Promise.all([
        on.has('team_size') && scope !== 'SELF' ? this.teamSize(tx, auth.tenantId, org, s) : null,
        on.has('managers') && scope === 'ORGANISATION' ? this.managers(tx, auth.tenantId, org, people, running) : null,
        on.has('alerts') && scope !== 'SELF' ? this.alerts(k, s, quiet, targets) : null,
        on.has('queue') ? this.queue(tx, auth.tenantId, auth.userId, now) : null,
        on.has('trends') ? this.trend(k, s, current, q.tz) : null,
        on.has('activity') ? this.activity(tx, auth.tenantId, s, current) : null,
        on.has('achievements') ? this.achievements(tx, auth.tenantId, auth.userId) : null,
        on.has('today') ? this.today(k, s, insightRanges('today', q.tz, now).current, running) : null,
      ]);

      return {
        level: config.level as MobileWorkspaceLevel,
        scope,
        title,
        period: { key: period, start: current.start.toISOString(), end: current.end.toISOString(), previousStart: previous.start.toISOString(), previousEnd: previous.end.toISOString() },
        currency: tenant.defaultCurrency,
        settings,
        kpis,
        uncertainOpens,
        today,
        teamSize,
        managers,
        ranking: on.has('ranking') && scope !== 'SELF' ? ranked.slice(0, 20) : null,
        inactive: on.has('inactive') && scope !== 'SELF' ? quiet.slice(0, 30) : null,
        alerts,
        targets: on.has('targets') ? targets : null,
        queue,
        trend,
        activity,
        achievements,
        generatedAt: now.toISOString(),
      };
    });
  }

  private async members(tx: TenantTx, tenantId: string, nodeIds: string[]): Promise<string[]> {
    const rows = await tx.membership.findMany({ where: { tenantId, status: 'ACTIVE', workspaceNodeId: { in: nodeIds } }, select: { userId: true } });
    return [...new Set(rows.map((r) => r.userId))];
  }

  private async teamSize(tx: TenantTx, tenantId: string, org: Org, s: Scope): Promise<MobileInsights['teamSize']> {
    const rows = await tx.membership.findMany({ where: { tenantId, status: 'ACTIVE', ...(s.users ? { userId: { in: s.users } } : {}) }, select: { userId: true, workspaceNodeId: true } });
    const level = (id: string | null) => (id ? org.byId.get(id)?.level : undefined);
    const users = new Set(rows.map((r) => r.userId));
    return {
      employees: users.size,
      managers: new Set(rows.filter((r) => level(r.workspaceNodeId) === 'MANAGER').map((r) => r.userId)).size,
      executives: new Set(rows.filter((r) => level(r.workspaceNodeId) === 'EXECUTIVE').map((r) => r.userId)).size,
    };
  }

  /** Everyone in scope with their own figures for the period (each record counted once, for its owner). */
  private async people(tx: TenantTx, tenantId: string, org: Org, s: Scope, k: Kpis, r: Range): Promise<MobileInsightPerson[]> {
    const memberships = await tx.membership.findMany({ where: { tenantId, status: 'ACTIVE', ...(s.users ? { userId: { in: s.users } } : {}) }, select: { userId: true, workspaceNodeId: true, user: { select: { name: true, photo: { select: { updatedAt: true } } } } } });
    const ids = [...new Set(memberships.map((m) => m.userId))];
    if (!ids.length) return [];
    const per = await k.perPerson(ids, r);
    return memberships
      .filter((m, i, all) => all.findIndex((x) => x.userId === m.userId) === i)
      .map((m) => {
        const node = m.workspaceNodeId ? org.byId.get(m.workspaceNodeId) : undefined;
        const f = per.get(m.userId)!;
        // Results weigh more than busy work: a won deal is worth more than an email.
        const score = f.dealsWon * 25 + f.leads * 4 + f.contacted * 3 + f.replies * 3 + f.followUpsDone * 2 + f.meetings * 3 + f.calls + f.emails * 0.5 + Math.min(50, f.revenue / 1000);
        return { userId: m.userId, name: m.user.name, photoUrl: photoUrl(m.userId, m.user.photo?.updatedAt), workspace: node?.node.name ?? null, level: (node?.level as MobileWorkspaceLevel | undefined) ?? null, ...f, score: Math.round(score * 10) / 10 };
      });
  }

  private async managers(tx: TenantTx, tenantId: string, org: Org, people: MobileInsightPerson[], running: TargetRow[]): Promise<InsightManagerRow[]> {
    const nodes = [...org.byId.values()].map((a) => a.node);
    const out: InsightManagerRow[] = [];
    for (const a of [...org.byId.values()].filter((x) => x.level === 'MANAGER' && !x.node.archivedAt)) {
      const ids = [...branchIds(nodes, a.node.id)];
      const users = new Set(await this.members(tx, tenantId, ids));
      const head = await tx.membership.findFirst({ where: { tenantId, status: 'ACTIVE', workspaceNodeId: a.node.id }, select: { user: { select: { name: true } } } });
      const rows = people.filter((p) => users.has(p.userId));
      const sum = (f: keyof MobileInsightPerson) => rows.reduce((n, p) => n + (p[f] as number), 0);
      const mine = running.filter((t) => t.workspace.id === a.node.id);
      const amount = mine.reduce((n, t) => n + t.amount, 0);
      out.push({ workspaceId: a.node.id, name: a.node.name, manager: head?.user.name ?? null, people: users.size, leads: sum('leads'), contacted: sum('contacted'), emails: sum('emails'), followUpsDone: sum('followUpsDone'), dealsWon: sum('dealsWon'), revenue: r2(sum('revenue')), targetPercent: amount > 0 ? Math.round((mine.reduce((n, t) => n + t.achieved, 0) / amount) * 1000) / 10 : null });
    }
    return out.sort((x, y) => (y.targetPercent ?? -1) - (x.targetPercent ?? -1) || y.revenue - x.revenue || y.leads - x.leads);
  }

  private async alerts(k: Kpis, s: Scope, quiet: MobileInsightPerson[], targets: InsightTarget[]): Promise<InsightAlert[]> {
    const work = await k.overdue(s);
    const out: InsightAlert[] = [];
    if (work.followUps) out.push({ kind: 'overdue_follow_ups', text: 'Overdue follow-ups', count: work.followUps, who: null });
    if (work.tasks) out.push({ kind: 'overdue_tasks', text: 'Overdue tasks', count: work.tasks, who: null });
    for (const t of targets.filter((x) => x.pace === 'behind')) out.push({ kind: 'target_behind', text: 'Target behind', count: Math.round(t.percent), who: t.workspace });
    if (quiet.length) out.push({ kind: 'no_activity', text: 'No activity in this period', count: quiet.length, who: quiet.length === 1 ? quiet[0]!.name : null });
    return out;
  }

  private async queue(tx: TenantTx, tenantId: string, userId: string, now: Date): Promise<InsightQueueItem[]> {
    const soon = new Date(now.getTime() + DAY);
    const rows = await tx.task.findMany({
      where: { tenantId, deletedAt: null, status: 'OPEN', assigneeId: userId, dueAt: { lt: soon } },
      orderBy: { dueAt: 'asc' },
      take: 15,
      select: { id: true, title: true, dueAt: true, followUpType: true, companyId: true },
    });
    const companyIds = [...new Set(rows.map((r) => r.companyId).filter((x): x is string => !!x))];
    const companies = companyIds.length ? await tx.company.findMany({ where: { tenantId, id: { in: companyIds } }, select: { id: true, name: true } }) : [];
    const name = new Map(companies.map((c) => [c.id, c.name]));
    return rows.map((r) => {
      const followUp = !!r.followUpType;
      return { id: r.id, kind: followUp ? 'follow_up' : 'task', title: r.title, dueAt: r.dueAt?.toISOString() ?? null, overdue: !!r.dueAt && r.dueAt < now, company: r.companyId ? (name.get(r.companyId) ?? null) : null, route: followUp ? `/follow_ups/${r.id}` : `/tasks/${r.id}` };
    });
  }

  private async trend(k: Kpis, s: Scope, r: Range, tz: number): Promise<MobileInsightTrendPoint[]> {
    // Up to 31 points: days for short periods, longer buckets beyond a month.
    const days = Math.max(1, Math.round((r.end.getTime() - r.start.getTime()) / DAY));
    const step = Math.ceil(days / 31) * DAY;
    const [leads, emails, done] = await Promise.all([k.leadTimes(s.users, r), k.emailTimes(s.users, r), k.followUpTimes(s.users, r)]);
    const out: MobileInsightTrendPoint[] = [];
    for (let t = r.start.getTime(); t < r.end.getTime(); t += step) {
      const end = t + step;
      const n = (list: number[]) => list.filter((x) => x >= t && x < end).length;
      out.push({ day: new Date(t + tz * 60_000).toISOString().slice(0, 10), leads: n(leads), emails: n(emails), followUps: n(done) });
    }
    return out;
  }

  private async activity(tx: TenantTx, tenantId: string, s: Scope, r: Range): Promise<InsightActivity[]> {
    const who = (f: string) => (s.users ? { [f]: { in: s.users } } : {});
    const [acts, companies, done] = await Promise.all([
      tx.activity.findMany({ where: { tenantId, deletedAt: null, occurredAt: { gte: r.start, lt: r.end }, ...who('ownerId') }, orderBy: { occurredAt: 'desc' }, take: 25, select: { id: true, occurredAt: true, ownerId: true, type: true, interaction: true, subject: true } }),
      tx.company.findMany({ where: { tenantId, deletedAt: null, createdAt: { gte: r.start, lt: r.end }, ...who('createdById') }, orderBy: { createdAt: 'desc' }, take: 25, select: { id: true, createdAt: true, createdById: true, name: true } }),
      tx.task.findMany({ where: { tenantId, deletedAt: null, status: 'DONE', followUpType: { not: null }, completedAt: { gte: r.start, lt: r.end }, ...who('assigneeId') }, orderBy: { completedAt: 'desc' }, take: 25, select: { id: true, completedAt: true, assigneeId: true, title: true } }),
    ]);
    const ids = [...new Set([...acts.map((a) => a.ownerId), ...companies.map((c) => c.createdById), ...done.map((d) => d.assigneeId)].filter((x): x is string => !!x))];
    const users = ids.length ? await tx.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
    const name = new Map(users.map((u) => [u.id, u.name]));
    const kindOf = (type: string, interaction: string | null): InsightActivity['kind'] => {
      const i = interaction ?? '';
      if (i.startsWith('CALL') || type === 'CALL') return 'call';
      if (i.startsWith('EMAIL') || type === 'EMAIL') return 'email';
      if (i === 'MEETING' || type === 'MEETING') return 'meeting';
      if (i.startsWith('RFQ')) return 'rfq';
      if (i === 'NEGOTIATION') return 'deal';
      return 'note';
    };
    const rows: InsightActivity[] = [
      ...acts.map((a) => ({ id: `a:${a.id}`, at: a.occurredAt.toISOString(), who: (a.ownerId && name.get(a.ownerId)) || '—', kind: kindOf(a.type, a.interaction), text: a.subject })),
      ...companies.map((c) => ({ id: `c:${c.id}`, at: c.createdAt.toISOString(), who: (c.createdById && name.get(c.createdById)) || '—', kind: 'company' as const, text: c.name })),
      ...done.map((d) => ({ id: `f:${d.id}`, at: d.completedAt!.toISOString(), who: (d.assigneeId && name.get(d.assigneeId)) || '—', kind: 'follow_up' as const, text: d.title })),
    ];
    return rows.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 25);
  }

  private async achievements(tx: TenantTx, tenantId: string, userId: string): Promise<MobileInsights['achievements']> {
    const rows = await tx.achievement.findMany({ where: { tenantId, userId }, orderBy: { achievedAt: 'desc' }, take: 8, select: { id: true, kind: true, achievedAt: true } });
    return rows.map((a) => ({ id: a.id, kind: a.kind, title: ACHIEVEMENT_TITLE[a.kind] ?? 'Achievement', at: a.achievedAt.toISOString() }));
  }

  private async today(k: Kpis, s: Scope, r: Range, running: TargetRow[]): Promise<MobileInsights['today']> {
    const daily = (metric: string) => {
      const list = running.filter((t) => t.period === 'DAILY' && t.metric === metric);
      return list.length ? list.reduce((n, t) => n + t.amount, 0) : null;
    };
    const [leads, calls, emails, done] = await Promise.all([k.value('leads_generated', s, r), k.value('calls', s, r), k.value('emails_sent', s, r), k.value('follow_ups_done', s, r)]);
    return { leads, calls, emails, followUpsDone: done, leadTarget: daily('LEADS'), callTarget: daily('CALLS') };
  }
}

const ACHIEVEMENT_TITLE: Record<string, string> = {
  DEAL_CONVERTED: 'Deal won',
  PROSPECT_CONVERTED: 'Prospect converted',
  RFQ_SUBMITTED: 'RFQ submitted',
  TASK_IMPORTANT: 'Important task done',
  ALL_TASKS_DONE: 'All tasks done',
  LEAD_MILESTONE: 'Lead milestone',
  LEAD_TARGET: 'Lead target reached',
  SALES_TARGET: 'Sales target reached',
  DEALS_WON_MILESTONE: 'Deals won milestone',
  MAJOR_DEAL: 'Major deal',
  CONSISTENCY: 'Consistency streak',
};

/** Each figure counted from stored records, once per record. */
class Kpis {
  constructor(
    private readonly tx: TenantTx,
    private readonly tenantId: string,
    private readonly currency: string,
    private readonly rates: Rates,
    private readonly now: Date,
  ) {}

  private metrics(users: string[] | null, r: Range): Metrics {
    return new Metrics(this.tx, { tenantId: this.tenantId, users, start: r.start, end: r.end, now: this.now, todayStart: r.start, tomorrowStart: r.end }, this.currency, this.rates);
  }

  private who(users: string[] | null, field: string) {
    return users ? { [field]: { in: users } } : {};
  }

  private kind(kinds: string[], legacy: Prisma.ActivityWhereInput[]): Prisma.ActivityWhereInput {
    return { OR: [{ interaction: { in: kinds } }, ...legacy.map((l) => ({ AND: [{ OR: unset('interaction') }, l] }))] };
  }

  private acts(users: string[] | null, r: Range, extra: Prisma.ActivityWhereInput): Prisma.ActivityWhereInput {
    return { tenantId: this.tenantId, deletedAt: null, occurredAt: { gte: r.start, lt: r.end }, ...this.who(users, 'ownerId'), ...extra };
  }

  async emails(users: string[] | null, r: Range) {
    if (users && !users.length) return { sent: 0, delivered: 0, opened: 0, uncertain: 0, replied: 0 };
    const rows = await this.tx.trackedEmail.findMany({
      where: { tenantId: this.tenantId, queuedAt: { gte: r.start, lt: r.end }, ...this.who(users, 'senderId') },
      select: { delivery: true, openCount: true, clickCount: true, repliedAt: true, uncertainOpenCount: true, uncertainClickCount: true },
      take: CAP,
    });
    const sent = rows.filter((x) => x.delivery !== 'PENDING' && x.delivery !== 'FAILED');
    return {
      sent: sent.length,
      delivered: rows.filter((x) => x.delivery === 'DELIVERED').length,
      opened: rows.filter((x) => isOpened(x as never)).length,
      uncertain: rows.filter((x) => isUncertainOnly(x as never)).length,
      replied: rows.filter((x) => !!x.repliedAt).length,
    };
  }

  /** Companies reached in the period: logged outreach on the company, or a tracked email sent to it. Each once. */
  private async contacted(users: string[] | null, r: Range): Promise<Set<string>> {
    if (users && !users.length) return new Set();
    const [acts, mails] = await Promise.all([
      this.tx.activity.findMany({ where: this.acts(users, r, { companyId: { not: null }, ...this.kind(OUTREACH_KINDS, [{ type: { in: ['EMAIL', 'CALL', 'MEETING'] } }]) }), select: { companyId: true }, take: CAP }),
      this.tx.trackedEmail.findMany({ where: { tenantId: this.tenantId, queuedAt: { gte: r.start, lt: r.end }, companyId: { not: null }, delivery: { notIn: ['PENDING', 'FAILED'] }, ...this.who(users, 'senderId') }, select: { companyId: true }, take: CAP }),
    ]);
    return new Set([...acts, ...mails].map((x) => x.companyId).filter((x): x is string => !!x));
  }

  async value(key: InsightKpi, s: Scope, r: Range): Promise<number> {
    const u = s.users;
    if (u && !u.length) return 0;
    const m = this.metrics(u, r);
    switch (key) {
      case 'leads_generated':
        return (await m.leadsGenerated()).length;
      case 'leads_assigned': {
        const rows = await this.tx.leadOwnerChange.findMany({ where: { tenantId: this.tenantId, createdAt: { gte: r.start, lt: r.end }, toUserId: u ? { in: u } : { not: null } }, select: { companyId: true }, take: CAP });
        return new Set(rows.map((x) => x.companyId)).size;
      }
      case 'leads_contacted':
        return (await this.contacted(u, r)).size;
      case 'calls':
        return this.tx.activity.count({ where: this.acts(u, r, this.kind(['CALL_OUTGOING', 'CALL_INCOMING'], [{ type: 'CALL' }])) });
      case 'emails_sent':
        return (await this.emails(u, r)).sent;
      case 'emails_delivered':
        return (await this.emails(u, r)).delivered;
      case 'emails_opened':
        return (await this.emails(u, r)).opened;
      case 'emails_replied':
        return (await this.emails(u, r)).replied;
      case 'follow_ups_done':
        return this.tx.task.count({ where: { tenantId: this.tenantId, deletedAt: null, status: 'DONE', followUpType: { not: null }, completedAt: { gte: r.start, lt: r.end }, ...this.who(u, 'assigneeId') } });
      case 'follow_ups_pending':
        return (await m.followUpsPending()).length;
      case 'meetings':
        return this.tx.activity.count({ where: this.acts(u, r, this.kind(['MEETING'], [{ type: 'MEETING' }])) });
      case 'rfqs_received':
        return (await m.rfqsReceived()).length;
      case 'rfqs_submitted':
        return (await m.rfqsSubmitted()).length;
      case 'deals_won':
        return this.tx.opportunity.count({ where: { tenantId: this.tenantId, deletedAt: null, status: 'WON', closedAt: { gte: r.start, lt: r.end }, ...this.who(u, 'ownerId') } });
      case 'deals_lost':
        return this.tx.opportunity.count({ where: { tenantId: this.tenantId, deletedAt: null, status: 'LOST', closedAt: { gte: r.start, lt: r.end }, ...this.who(u, 'ownerId') } });
      case 'revenue':
        return r2((await m.revenue()).amount);
    }
  }

  async overdue(s: Scope): Promise<{ followUps: number; tasks: number }> {
    if (s.users && !s.users.length) return { followUps: 0, tasks: 0 };
    const base = { tenantId: this.tenantId, deletedAt: null, status: 'OPEN' as const, dueAt: { lt: this.now }, ...this.who(s.users, 'assigneeId') };
    const [followUps, tasks] = await Promise.all([this.tx.task.count({ where: { ...base, followUpType: { not: null } } }), this.tx.task.count({ where: { ...base, followUpType: null } })]);
    return { followUps, tasks };
  }

  /** Each person's own figures, from one query per kind of record. */
  async perPerson(ids: string[], r: Range): Promise<Map<string, Omit<MobileInsightPerson, 'userId' | 'name' | 'photoUrl' | 'workspace' | 'level' | 'score'>>> {
    const [companies, acts, mails, done, won, revenue, last] = await Promise.all([
      this.tx.company.findMany({ where: { tenantId: this.tenantId, deletedAt: null, createdAt: { gte: r.start, lt: r.end }, createdById: { in: ids } }, select: { createdById: true }, take: CAP }),
      this.tx.activity.findMany({ where: this.acts(ids, r, {}), select: { ownerId: true, type: true, interaction: true, companyId: true }, take: CAP }),
      this.tx.trackedEmail.findMany({ where: { tenantId: this.tenantId, queuedAt: { gte: r.start, lt: r.end }, senderId: { in: ids }, delivery: { notIn: ['PENDING', 'FAILED'] } }, select: { senderId: true, companyId: true, repliedAt: true }, take: CAP }),
      this.tx.task.findMany({ where: { tenantId: this.tenantId, deletedAt: null, status: 'DONE', followUpType: { not: null }, completedAt: { gte: r.start, lt: r.end }, assigneeId: { in: ids } }, select: { assigneeId: true }, take: CAP }),
      this.tx.opportunity.findMany({ where: { tenantId: this.tenantId, deletedAt: null, status: 'WON', closedAt: { gte: r.start, lt: r.end }, ownerId: { in: ids } }, select: { ownerId: true }, take: CAP }),
      this.metrics(ids, r).revenue(),
      this.tx.activity.findMany({ where: { tenantId: this.tenantId, deletedAt: null, ownerId: { in: ids } }, orderBy: { occurredAt: 'desc' }, take: 2000, select: { ownerId: true, occurredAt: true } }),
    ]);
    const out = new Map(ids.map((id) => [id, { leads: 0, contacted: 0, calls: 0, emails: 0, replies: 0, followUpsDone: 0, meetings: 0, dealsWon: 0, revenue: 0, lastActiveAt: null as string | null }]));
    const reached = new Map(ids.map((id) => [id, new Set<string>()]));
    for (const c of companies) if (c.createdById) out.get(c.createdById)!.leads++;
    for (const a of acts) {
      if (!a.ownerId || !out.has(a.ownerId)) continue;
      const p = out.get(a.ownerId)!;
      const i = a.interaction ?? '';
      const call = i.startsWith('CALL') || (!a.interaction && a.type === 'CALL');
      const meeting = i === 'MEETING' || (!a.interaction && a.type === 'MEETING');
      if (call) p.calls++;
      if (meeting) p.meetings++;
      if (a.companyId && (OUTREACH_KINDS.includes(i) || (!a.interaction && ['EMAIL', 'CALL', 'MEETING'].includes(a.type)))) reached.get(a.ownerId)!.add(a.companyId);
    }
    for (const e of mails) {
      const p = out.get(e.senderId);
      if (!p) continue;
      p.emails++;
      if (e.repliedAt) p.replies++;
      if (e.companyId) reached.get(e.senderId)!.add(e.companyId);
    }
    for (const d of done) if (d.assigneeId && out.has(d.assigneeId)) out.get(d.assigneeId)!.followUpsDone++;
    for (const w of won) if (w.ownerId && out.has(w.ownerId)) out.get(w.ownerId)!.dealsWon++;
    for (const [id, amount] of revenue.byUser) if (out.has(id)) out.get(id)!.revenue = r2(amount);
    for (const l of last) if (l.ownerId && out.has(l.ownerId) && !out.get(l.ownerId)!.lastActiveAt) out.get(l.ownerId)!.lastActiveAt = l.occurredAt.toISOString();
    for (const [id, set] of reached) out.get(id)!.contacted = set.size;
    return out;
  }

  async leadTimes(users: string[] | null, r: Range): Promise<number[]> {
    if (users && !users.length) return [];
    const rows = await this.tx.company.findMany({ where: { tenantId: this.tenantId, deletedAt: null, createdAt: { gte: r.start, lt: r.end }, ...this.who(users, 'createdById') }, select: { createdAt: true }, take: CAP });
    return rows.map((x) => x.createdAt.getTime());
  }

  async emailTimes(users: string[] | null, r: Range): Promise<number[]> {
    if (users && !users.length) return [];
    const rows = await this.tx.trackedEmail.findMany({ where: { tenantId: this.tenantId, queuedAt: { gte: r.start, lt: r.end }, delivery: { notIn: ['PENDING', 'FAILED'] }, ...this.who(users, 'senderId') }, select: { queuedAt: true }, take: CAP });
    return rows.map((x) => x.queuedAt.getTime());
  }

  async followUpTimes(users: string[] | null, r: Range): Promise<number[]> {
    if (users && !users.length) return [];
    const rows = await this.tx.task.findMany({ where: { tenantId: this.tenantId, deletedAt: null, status: 'DONE', followUpType: { not: null }, completedAt: { gte: r.start, lt: r.end }, ...this.who(users, 'assigneeId') }, select: { completedAt: true }, take: CAP });
    return rows.map((x) => x.completedAt!.getTime());
  }
}
