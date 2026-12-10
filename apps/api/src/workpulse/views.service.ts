import { BadRequestException, Injectable } from '@nestjs/common';
import type { TenantTx } from '@dealflow/database';
import {
  effectiveStatus,
  type PulseCategory,
  type PulseCounts,
  type StaffCard,
  WORK_RANGE_MAX_DAYS,
  type WorkAnalytics,
  type WorkCalendar,
  type WorkHistory,
  type WorkHistoryQuery,
  type WorkHistoryRow,
  type WorkManagerCard,
  type WorkOverview,
  type WorkPersonDay,
  type WorkReportDetail,
  type WorkReportStatus,
} from '@dealflow/types';
import type { AuthContext } from '../common/auth-context';
import { PrismaService } from '../common/prisma.service';
import type { Person } from '../recognition/people';
import { localDay } from '../task-plans/calendar';
import { HierarchyError } from '../workspaces/workspaces.service';
import { canReview, canSee, cardOf, planFor, type PulseDirectory, reports, team, timeZoneOf } from './people';
import { activityRows, addCounts, byTime, categoryOf, countActivities, emptyCounts, loadCategories, notesOf, type ReportRecord, summaryOf } from './rows';
import { dayState, daysBetween, isSubmitted, rangeDays } from './schedule';
import { WorkPulseService } from './workpulse.service';

/*
 * What WorkPulse shows across people (ADR 0126): the overview cards, the people's days, history, the calendar and the
 * analytics. Every figure is counted from the stored reports and activities of the people the caller may see.
 */

const outOfReach = () => new HierarchyError('PERSON_NOT_IN_REACH', 'You can only see the work status of people who report to you.');
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const WAITING: WorkReportStatus[] = ['SUBMITTED', 'AMENDMENT_SUBMITTED', 'UNDER_REVIEW'];

interface Window {
  from: string;
  to: string;
}

@Injectable()
export class WorkPulseViewsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pulse: WorkPulseService,
  ) {}

  /** The people whose days the caller sees in lists: themselves (when they report) and the people they follow. */
  private scope(dir: PulseDirectory): Person[] {
    const me = dir.person(dir.callerId);
    const others = team(dir);
    return me && reports(dir, me) ? [me, ...others] : others;
  }

  private async cats(tx: TenantTx, tenantId: string): Promise<Map<string, PulseCategory>> {
    return new Map((await loadCategories(tx, tenantId)).map((c) => [c.key, c]));
  }

  private async presence(tx: TenantTx, tenantId: string, ids: string[], now: Date): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const open = await tx.workSession.findMany({
      where: { tenantId, userId: { in: ids }, checkedOutAt: null, checkedInAt: { gte: new Date(now.getTime() - 20 * 3_600_000) } },
      select: { userId: true, checkedOutAt: true, breaks: true, chosenStatus: true, lastSeenAt: true },
    });
    const out = new Map<string, string>();
    for (const s of open) {
      const breaks = (Array.isArray(s.breaks) ? s.breaks : []).map((b) => ({ end: (b as { end?: string | null }).end ? new Date((b as { end: string }).end) : null }));
      out.set(s.userId, effectiveStatus({ checkedOutAt: s.checkedOutAt, breaks, chosen: s.chosenStatus, lastSeenAt: s.lastSeenAt }, now).status);
    }
    return out;
  }

  /** Each person's day: the state on their card, counts and times. Unsent drafts of others show only as "In progress". */
  private async days(tx: TenantTx, dir: PulseDirectory, people: Person[], day: string, now: Date): Promise<{ rows: WorkPersonDay[]; reports: ReportRecord[]; cats: Map<string, PulseCategory> }> {
    const tenantId = dir.org.root.node.tenantId;
    const ids = people.map((p) => p.id);
    const [reportsList, cats, presence] = await Promise.all([
      ids.length ? tx.workReport.findMany({ where: { tenantId, day, userId: { in: ids } } }) : Promise.resolve([]),
      this.cats(tx, tenantId),
      this.presence(tx, tenantId, ids, now),
    ]);
    const acts = reportsList.length ? await tx.workActivity.findMany({ where: { tenantId, reportId: { in: reportsList.map((r) => r.id) } }, select: { reportId: true, categoryKey: true, startTime: true, endTime: true, followUpRequired: true, followUpDate: true } }) : [];
    const actsOf = new Map<string, typeof acts>();
    for (const a of acts) actsOf.set(a.reportId, [...(actsOf.get(a.reportId) ?? []), a]);
    const byUser = new Map(reportsList.map((r) => [r.userId, r]));
    const rows = people.map((p): WorkPersonDay => {
      const r = byUser.get(p.id) ?? null;
      const list = r ? (actsOf.get(r.id) ?? []) : [];
      const started = !!r && (list.length > 0 || Object.keys(notesOf(r.notes)).length > 0);
      const plan = planFor(dir, p, day);
      const today = localDay(now, timeZoneOf(dir, p.id));
      const own = p.id === dir.callerId;
      const shown = r && (own || isSubmitted(r.status));
      return {
        person: cardOf(p),
        day,
        state: dayState(plan, r ? { status: r.status, started } : null, now, today, day),
        reportId: shown ? r.id : null,
        status: shown ? (r.status as WorkReportStatus) : null,
        counts: shown ? countActivities(list, cats) : emptyCounts(),
        submittedAt: r?.submittedAt?.toISOString() ?? null,
        updatedAt: shown ? r.updatedAt.toISOString() : null,
        presence: presence.get(p.id) ?? null,
        exception: plan.exception ? { kind: plan.exception.kind, note: plan.exception.note } : plan.off === 'HOLIDAY' ? null : null,
      };
    });
    return { rows, reports: reportsList, cats };
  }

  overview(auth: AuthContext, day?: string): Promise<WorkOverview> {
    return this.prisma.run(auth, async (tx) => {
      const now = new Date();
      const pre = await this.pulse.directory(tx, auth);
      const today = localDay(now, timeZoneOf(pre, auth.userId));
      const d = day && DAY_RE.test(day) ? day : today;
      const dir = d === today ? pre : await this.pulse.directory(tx, auth, { from: d, to: d });
      const people = this.scope(dir);
      const { rows, reports: reportsList, cats } = await this.days(tx, dir, people, d, now);
      const others = rows.filter((r) => r.person.id !== auth.userId);
      const me = rows.find((r) => r.person.id === auth.userId) ?? null;
      const shownReports = reportsList.filter((r) => r.userId === auth.userId || isSubmitted(r.status));
      const acts = shownReports.length
        ? await tx.workActivity.findMany({ where: { tenantId: auth.tenantId, reportId: { in: shownReports.map((r) => r.id) } }, select: { id: true, userId: true, title: true, categoryKey: true, startTime: true, location: true } })
        : [];
      const nowHm = new Intl.DateTimeFormat('en-GB', { timeZone: timeZoneOf(dir, auth.userId), hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now);
      const meetingKinds = new Set(['MEETING', 'OFFSITE']);
      const upcoming = byTime(acts.filter((a) => meetingKinds.has(categoryOf(cats, a.categoryKey).kind) && (d > today || (d === today && !!a.startTime && a.startTime >= nowHm))).map((a) => ({ ...a, createdAt: new Date(0) })))
        .slice(0, 20)
        .map((a) => ({ person: { id: a.userId, name: dir.names.get(a.userId) ?? '—' }, activityId: a.id, title: a.title, startTime: a.startTime, location: a.location, kind: categoryOf(cats, a.categoryKey).kind }));
      const count = (list: WorkPersonDay[], ...states: string[]) => list.filter((r) => states.includes(r.state)).length;
      const counted = dir.isSuper || dir.level === 'MANAGER' ? others : rows;
      const presenceKnown = counted.some((r) => r.presence !== null);
      const summary: WorkOverview['summary'] = {
        people: counted.length,
        managers: counted.filter((r) => r.person.level === 'MANAGER').length,
        executives: counted.filter((r) => r.person.level === 'EXECUTIVE').length,
        submitted: count(counted, 'SUBMITTED', 'REVIEWED'),
        pending: count(counted, 'PENDING', 'IN_PROGRESS'),
        notSubmitted: count(counted, 'NOT_SUBMITTED'),
        inProgress: count(counted, 'IN_PROGRESS'),
        onLeave: count(counted, 'ON_LEAVE'),
        reviewed: count(counted, 'REVIEWED'),
        awaitingReview: counted.filter((r) => r.status && WAITING.includes(r.status)).length,
        clarification: counted.filter((r) => r.status === 'CLARIFICATION_REQUIRED').length,
        workingNow: presenceKnown ? counted.filter((r) => r.presence === 'WORKING' || r.presence === 'AVAILABLE').length : null,
        activities: counted.reduce((n, r) => n + r.counts.activities, 0),
        upcomingMeetings: upcoming.filter((u) => counted.some((r) => r.person.id === u.person.id)).length,
        offsiteToday: counted.reduce((n, r) => n + r.counts.offsite, 0),
      };
      // Departments (Super Workspace) and managers' cards (Super Workspace: each manager and its team).
      const departments = new Map<string, WorkOverview['departments'][number]>();
      for (const r of counted) {
        const name = r.person.department ?? 'No department';
        const row = departments.get(name) ?? { name, people: 0, submitted: 0, pending: 0, notSubmitted: 0, onLeave: 0 };
        row.people += 1;
        if (r.state === 'SUBMITTED' || r.state === 'REVIEWED') row.submitted += 1;
        if (r.state === 'PENDING' || r.state === 'IN_PROGRESS') row.pending += 1;
        if (r.state === 'NOT_SUBMITTED') row.notSubmitted += 1;
        if (r.state === 'ON_LEAVE') row.onLeave += 1;
        departments.set(name, row);
      }
      const managers: WorkManagerCard[] = [];
      if (dir.isSuper) {
        for (const m of rows.filter((r) => r.person.level === 'MANAGER')) {
          const teamRows = rows.filter((r) => r.person.managers.some((x) => x.id === m.person.id));
          managers.push({
            manager: m.person,
            own: m,
            team: teamRows.length,
            submitted: teamRows.filter((r) => r.state === 'SUBMITTED' || r.state === 'REVIEWED').length,
            pending: teamRows.filter((r) => ['PENDING', 'IN_PROGRESS', 'NOT_SUBMITTED'].includes(r.state)).length,
            reviewed: teamRows.filter((r) => r.state === 'REVIEWED').length,
            awaitingReview: teamRows.filter((r) => r.status && WAITING.includes(r.status)).length,
          });
        }
      }
      const myPerson = dir.person(auth.userId);
      const myPlan = myPerson ? planFor(dir, myPerson, d) : null;
      return {
        day: d,
        today,
        scope: dir.isSuper ? 'ORGANISATION' : dir.level === 'MANAGER' || others.length ? 'TEAM' : 'SELF',
        level: dir.level,
        isSuper: dir.isSuper,
        summary,
        me: me && myPerson && reports(dir, myPerson) ? me : null,
        people: others,
        departments: [...departments.values()].sort((a, b) => b.people - a.people || a.name.localeCompare(b.name)),
        managers,
        upcoming,
        deadline: { at: myPlan?.deadlineAt?.toISOString() ?? null, time: myPlan?.working ? (myPlan.deadlineAt ? new Intl.DateTimeFormat('en-GB', { timeZone: timeZoneOf(dir, auth.userId), hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(myPlan.deadlineAt) : null) : null, workingDay: !!myPlan?.working },
      };
    });
  }

  /** Sent reports waiting for the caller's review, oldest first. */
  inbox(auth: AuthContext): Promise<WorkHistoryRow[]> {
    return this.prisma.run(auth, async (tx) => {
      const dir = await this.pulse.directory(tx, auth);
      const ids = [...dir.people.values()].filter((p) => canReview(dir, p)).map((p) => p.id);
      if (!ids.length) return [];
      const list = await tx.workReport.findMany({ where: { tenantId: auth.tenantId, userId: { in: ids }, status: { in: [...WAITING, 'CLARIFICATION_REQUIRED'] } }, orderBy: { submittedAt: 'asc' }, take: 200 });
      return this.historyRows(tx, dir, list);
    });
  }

  private async historyRows(tx: TenantTx, dir: PulseDirectory, list: ReportRecord[]): Promise<WorkHistoryRow[]> {
    const tenantId = dir.org.root.node.tenantId;
    if (!list.length) return [];
    const cats = await this.cats(tx, tenantId);
    const acts = await tx.workActivity.findMany({ where: { tenantId, reportId: { in: list.map((r) => r.id) } }, select: { reportId: true, title: true, categoryKey: true, startTime: true, endTime: true, followUpRequired: true, followUpDate: true } });
    const actsOf = new Map<string, typeof acts>();
    for (const a of acts) actsOf.set(a.reportId, [...(actsOf.get(a.reportId) ?? []), a]);
    return list.map((r) => {
      const a = actsOf.get(r.id) ?? [];
      return {
        id: r.id,
        person: { id: r.userId, name: dir.names.get(r.userId) ?? '—' },
        day: r.day,
        title: r.title,
        status: r.status as WorkReportStatus,
        counts: countActivities(a, cats),
        submittedAt: r.submittedAt?.toISOString() ?? null,
        version: r.version,
        reviewedBy: r.reviewedById ? { id: r.reviewedById, name: dir.names.get(r.reviewedById) ?? '—' } : null,
        summary: summaryOf(notesOf(r.notes), a),
      };
    });
  }

  /** The window of a history, calendar or export query, at most a year. */
  window(dir: PulseDirectory, q: Pick<WorkHistoryQuery, 'range' | 'from' | 'to'>, userId: string): Window {
    const today = localDay(new Date(), timeZoneOf(dir, userId));
    const w = rangeDays(q.range, today, q.from, q.to);
    const days = (Date.parse(`${w.to}T00:00:00Z`) - Date.parse(`${w.from}T00:00:00Z`)) / 86_400_000 + 1;
    if (days > WORK_RANGE_MAX_DAYS) throw new BadRequestException({ code: 'RANGE_TOO_LONG', message: 'Choose a range of up to a year.' });
    return w;
  }

  /** Whose reports a list covers: one person the caller may see, or everyone in the caller's scope. */
  private who(dir: PulseDirectory, q: Pick<WorkHistoryQuery, 'userId' | 'department' | 'managerId'>): { person: Person | null; people: Person[] } {
    if (q.userId) {
      const p = dir.person(q.userId);
      if (!p || !canSee(dir, p)) throw outOfReach();
      return { person: p, people: [p] };
    }
    let people = this.scope(dir);
    if (q.department) people = people.filter((p) => (p.department ?? 'No department') === q.department);
    if (q.managerId) people = people.filter((p) => p.managers.some((m) => m.id === q.managerId));
    return { person: null, people };
  }

  /** Submitted reports (and the caller's own drafts) in a window. */
  private async reportsIn(tx: TenantTx, dir: PulseDirectory, people: Person[], w: Window, status?: WorkReportStatus): Promise<ReportRecord[]> {
    if (!people.length) return [];
    const rows = await tx.workReport.findMany({
      where: { tenantId: dir.org.root.node.tenantId, userId: { in: people.map((p) => p.id) }, day: { gte: w.from, lte: w.to }, ...(status ? { status } : {}) },
      orderBy: [{ day: 'desc' }, { submittedAt: 'desc' }],
      take: 5000,
    });
    return rows.filter((r) => r.userId === dir.callerId || isSubmitted(r.status));
  }

  history(auth: AuthContext, q: WorkHistoryQuery): Promise<WorkHistory> {
    return this.prisma.run(auth, async (tx) => {
      const pre = await this.pulse.directory(tx, auth);
      const w = this.window(pre, q, auth.userId);
      const dir = await this.pulse.directory(tx, auth, w);
      const { person, people } = this.who(dir, q);
      const list = await this.reportsIn(tx, dir, people, w, q.status);
      const rows = await this.historyRows(tx, dir, list);
      const totals = rows.reduce((t, r) => addCounts(t, r.counts), emptyCounts());
      return {
        from: w.from,
        to: w.to,
        person: person ? cardOf(person) : null,
        rows,
        totals: { ...totals, reports: rows.length, submitted: rows.filter((r) => isSubmitted(r.status)).length, reviewed: rows.filter((r) => r.status === 'REVIEWED').length },
        people: this.scope(dir).map((p) => ({ id: p.id, name: p.name, level: p.level, department: p.department })),
      };
    });
  }

  calendar(auth: AuthContext, q: WorkHistoryQuery): Promise<WorkCalendar> {
    return this.prisma.run(auth, async (tx) => {
      const pre = await this.pulse.directory(tx, auth);
      const w = this.window(pre, q, auth.userId);
      const dir = await this.pulse.directory(tx, auth, w);
      const { people } = this.who(dir, q);
      const list = await this.reportsIn(tx, dir, people, w);
      const cats = await this.cats(tx, auth.tenantId);
      const acts = list.length ? await tx.workActivity.findMany({ where: { tenantId: auth.tenantId, reportId: { in: list.map((r) => r.id) } }, take: 10_000 }) : [];
      const companyIds = [...new Set(acts.map((a) => a.companyId).filter((x): x is string => !!x))];
      const companies = companyIds.length ? await tx.company.findMany({ where: { tenantId: auth.tenantId, id: { in: companyIds } }, select: { id: true, name: true } }) : [];
      const companyOf = new Map(companies.map((c) => [c.id, c.name]));
      return {
        from: w.from,
        to: w.to,
        items: byTime(acts).map((a) => ({
          id: a.id,
          reportId: a.reportId,
          person: { id: a.userId, name: dir.names.get(a.userId) ?? '—' },
          day: a.day,
          title: a.title,
          startTime: a.startTime,
          endTime: a.endTime,
          category: categoryOf(cats, a.categoryKey),
          location: a.location,
          company: (a.companyId && companyOf.get(a.companyId)) || a.companyName,
        })),
        submittedDays: list.filter((r) => isSubmitted(r.status)).map((r) => ({ userId: r.userId, day: r.day, status: r.status as WorkReportStatus })),
      };
    });
  }

  analytics(auth: AuthContext, q: WorkHistoryQuery): Promise<WorkAnalytics> {
    return this.prisma.run(auth, async (tx) => {
      const pre = await this.pulse.directory(tx, auth);
      const w = this.window(pre, q, auth.userId);
      const dir = await this.pulse.directory(tx, auth, w);
      const { people } = this.who(dir, q);
      const now = new Date();
      const list = await this.reportsIn(tx, dir, people, w);
      const cats = await this.cats(tx, auth.tenantId);
      const acts = list.length
        ? await tx.workActivity.findMany({ where: { tenantId: auth.tenantId, reportId: { in: list.filter((r) => isSubmitted(r.status)).map((r) => r.id) } }, select: { userId: true, categoryKey: true, startTime: true, endTime: true, followUpRequired: true, followUpDate: true } })
        : [];
      const byKey = new Map<string, ReportRecord>(list.map((r) => [`${r.userId}|${r.day}`, r]));
      const days = daysBetween(w.from, w.to);
      const daily: WorkAnalytics['daily'] = [];
      const perPerson = new Map<string, { expected: number; submitted: number; onTime: number }>();
      for (const day of days) {
        const row = { day, expected: 0, onTime: 0, late: 0, missing: 0 };
        for (const p of people) {
          const plan = planFor(dir, p, day);
          const today = localDay(now, timeZoneOf(dir, p.id));
          if (!plan.working || day > today) continue;
          const deadlinePassed = day < today || (plan.deadlineAt !== null && now >= plan.deadlineAt);
          const r = byKey.get(`${p.id}|${day}`);
          const sent = r && isSubmitted(r.status) && r.firstSubmittedAt;
          if (!sent && !deadlinePassed) continue;
          const pp = perPerson.get(p.id) ?? { expected: 0, submitted: 0, onTime: 0 };
          row.expected += 1;
          pp.expected += 1;
          if (sent) {
            pp.submitted += 1;
            const late = (r.deadlineAt ?? plan.deadlineAt) !== null && r.firstSubmittedAt! > (r.deadlineAt ?? plan.deadlineAt)!;
            if (late) row.late += 1;
            else {
              row.onTime += 1;
              pp.onTime += 1;
            }
          } else row.missing += 1;
          perPerson.set(p.id, pp);
        }
        daily.push(row);
      }
      const rate = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 0);
      const catTotals = new Map<string, { activities: number; minutes: number }>();
      const actsByPerson = new Map<string, number>();
      for (const a of acts) {
        const c = countActivities([a], cats);
        const t = catTotals.get(a.categoryKey) ?? { activities: 0, minutes: 0 };
        t.activities += 1;
        t.minutes += c.minutesRecorded;
        catTotals.set(a.categoryKey, t);
        actsByPerson.set(a.userId, (actsByPerson.get(a.userId) ?? 0) + 1);
      }
      const dept = new Map<string, { expected: number; submitted: number }>();
      const mgr = new Map<string, { expected: number; submitted: number; reviewed: number }>();
      for (const p of people) {
        const pp = perPerson.get(p.id) ?? { expected: 0, submitted: 0, onTime: 0 };
        const reviewed = list.filter((r) => r.userId === p.id && r.status === 'REVIEWED').length;
        const dn = p.department ?? 'No department';
        const d = dept.get(dn) ?? { expected: 0, submitted: 0 };
        d.expected += pp.expected;
        d.submitted += pp.submitted;
        dept.set(dn, d);
        for (const m of p.managers) {
          const x = mgr.get(m.id) ?? { expected: 0, submitted: 0, reviewed: 0 };
          x.expected += pp.expected;
          x.submitted += pp.submitted;
          x.reviewed += reviewed;
          mgr.set(m.id, x);
        }
      }
      const sum = daily.reduce((t, d) => ({ expected: t.expected + d.expected, onTime: t.onTime + d.onTime, late: t.late + d.late, missing: t.missing + d.missing }), { expected: 0, onTime: 0, late: 0, missing: 0 });
      return {
        from: w.from,
        to: w.to,
        daily,
        byCategory: [...catTotals.entries()].map(([key, t]) => ({ category: categoryOf(cats, key), ...t })).sort((a, b) => b.activities - a.activities),
        byDepartment: [...dept.entries()].map(([name, d]) => ({ name, ...d, rate: rate(d.submitted, d.expected) })).sort((a, b) => b.expected - a.expected),
        byManager: [...mgr.entries()].map(([id, m]) => ({ manager: { id, name: dir.names.get(id) ?? '—' }, ...m, rate: rate(m.submitted, m.expected) })).sort((a, b) => a.manager.name.localeCompare(b.manager.name)),
        people: people
          .map((p) => {
            const pp = perPerson.get(p.id) ?? { expected: 0, submitted: 0, onTime: 0 };
            return { person: { id: p.id, name: p.name }, ...pp, activities: actsByPerson.get(p.id) ?? 0, rate: rate(pp.submitted, pp.expected) };
          })
          .sort((a, b) => b.rate - a.rate || a.person.name.localeCompare(b.person.name)),
        totals: { ...sum, submitted: sum.onTime + sum.late, reviewed: list.filter((r) => r.status === 'REVIEWED').length, rate: rate(sum.onTime + sum.late, sum.expected) },
      };
    });
  }

  /** Everything a PDF or Excel export holds: the full reports of the people in a window, oldest first. */
  exportData(auth: AuthContext, q: WorkHistoryQuery): Promise<{ orgName: string; from: string; to: string; person: StaffCard | null; reports: WorkReportDetail[]; totals: PulseCounts; generatedBy: string; timeZone: string }> {
    return this.prisma.run(
      auth,
      async (tx) => {
        const pre = await this.pulse.directory(tx, auth);
        const w = this.window(pre, q, auth.userId);
        const dir = await this.pulse.directory(tx, auth, w);
        const { person, people } = this.who(dir, q);
        const list = (await this.reportsIn(tx, dir, people, w, q.status)).filter((r) => isSubmitted(r.status) || r.userId === auth.userId);
        if (list.length > 400) throw new BadRequestException({ code: 'TOO_MANY_REPORTS', message: 'That is more than 400 reports. Choose one person or a shorter range.' });
        const sorted = [...list].sort((a, b) => a.day.localeCompare(b.day) || (dir.names.get(a.userId) ?? '').localeCompare(dir.names.get(b.userId) ?? ''));
        const details: WorkReportDetail[] = [];
        for (const r of sorted) {
          const p = dir.person(r.userId);
          if (p) details.push(await this.pulse.detail(tx, dir, p, r.day, r));
        }
        const totals = details.reduce((t, d) => addCounts(t, d.counts), emptyCounts());
        return { orgName: dir.orgName, from: w.from, to: w.to, person: person ? cardOf(person) : null, reports: details, totals, generatedBy: dir.names.get(auth.userId) ?? '', timeZone: timeZoneOf(dir, auth.userId) };
      },
      { timeoutMs: 60_000 },
    );
  }

  /** Activity rows for the Excel export (used by the controller). */
  async activityRowsFor(tx: TenantTx, tenantId: string, ids: string[]) {
    const cats = await this.cats(tx, tenantId);
    const list = await tx.workActivity.findMany({ where: { tenantId, reportId: { in: ids } } });
    return activityRows(tx, tenantId, list, cats);
  }
}
