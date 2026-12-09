import type { TenantTx } from '@dealflow/database';
import type { StaffCard, WorkPolicy, WorkSchedule } from '@dealflow/types';
import type { AuthContext } from '../common/auth-context';
import { card, type Directory, loadDirectory, type Person } from '../recognition/people';
import { handsDownTo } from '../workspace-work/hierarchy';
import { type ExceptionSpan, planDay, policyOf, scheduleOf } from './schedule';

/*
 * Who reports to whom in WorkPulse (ADR 0126). It reuses the organisation directory of ADR 0102 (designation,
 * department, reporting manager, workspace), so no employee profile is copied. A person's report goes to the people
 * they report to: their reporting manager, or the people of the workspace above; a manager (or anyone directly under
 * the Super Workspace) reports to the Super Workspace's administrators. Those people review it; the Super Workspace
 * sees everyone. Nobody else can open someone's report.
 */

export interface PulseDirectory extends Directory {
  pulse: WorkPolicy;
  /** Whether the organisation has a WorkPulse policy row (reminders only run then). */
  hasPolicyRow: boolean;
  orgTimeZone: string;
  timeZones: Map<string, string>;
  /** Team schedules by the manager workspace they belong to. */
  teamSchedules: Map<string, WorkSchedule>;
  exceptions: Map<string, ExceptionSpan[]>;
  callerId: string;
}

export async function loadPulseDirectory(tx: TenantTx, auth: AuthContext, window?: { from: string; to: string }): Promise<PulseDirectory> {
  const dir = await loadDirectory(tx, auth);
  const ids = [...dir.people.keys()];
  const [policyRow, tenant, contact, teams, exceptions] = await Promise.all([
    tx.workPulsePolicy.findUnique({ where: { tenantId: auth.tenantId } }),
    tx.tenant.findUniqueOrThrow({ where: { id: auth.tenantId }, select: { defaultTimezone: true } }),
    ids.length ? tx.userContactTimes.findMany({ where: { userId: { in: ids } }, select: { userId: true, timeZone: true } }) : Promise.resolve([]),
    tx.workPulseTeamSchedule.findMany({ where: { tenantId: auth.tenantId } }),
    tx.workPulseException.findMany({
      where: { tenantId: auth.tenantId, removedAt: null, ...(window ? { toDay: { gte: window.from }, fromDay: { lte: window.to } } : {}) },
      orderBy: { fromDay: 'asc' },
      take: 5000,
    }),
  ]);
  const orgTimeZone = tenant.defaultTimezone || 'UTC';
  const timeZones = new Map<string, string>();
  for (const c of contact) if (c.timeZone && validZone(c.timeZone)) timeZones.set(c.userId, c.timeZone);
  const teamSchedules = new Map<string, WorkSchedule>();
  for (const t of teams) {
    const s = scheduleOf(t.schedule);
    if (s) teamSchedules.set(t.workspaceNodeId, s);
  }
  const byPerson = new Map<string, ExceptionSpan[]>();
  for (const e of exceptions) byPerson.set(e.userId, [...(byPerson.get(e.userId) ?? []), { kind: e.kind as ExceptionSpan['kind'], fromDay: e.fromDay, toDay: e.toDay, note: e.note }]);
  return { ...dir, pulse: policyOf(policyRow?.policy), hasPolicyRow: !!policyRow, orgTimeZone, timeZones, teamSchedules, exceptions: byPerson, callerId: auth.userId };
}

function validZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function timeZoneOf(dir: PulseDirectory, userId: string): string {
  return dir.timeZones.get(userId) ?? dir.orgTimeZone;
}

/** The manager workspace whose team schedule applies to this person (an executive's parent), if any. */
export function teamNodeOf(dir: PulseDirectory, p: Person): string | null {
  if (p.node.level !== 'EXECUTIVE') return null;
  const parent = p.node.node.parentId ? dir.org.byId.get(p.node.node.parentId) : undefined;
  return parent && parent !== dir.org.root && parent.level === 'MANAGER' ? parent.node.id : null;
}

export function scheduleFor(dir: PulseDirectory, p: Person | undefined): WorkSchedule {
  if (p && dir.pulse.managersSetTeamSchedule) {
    const team = teamNodeOf(dir, p);
    const own = team ? dir.teamSchedules.get(team) : undefined;
    if (own) return own;
  }
  return dir.pulse.schedule;
}

export function planFor(dir: PulseDirectory, p: Person, day: string) {
  return planDay(day, timeZoneOf(dir, p.id), scheduleFor(dir, p), dir.pulse, dir.exceptions.get(p.id) ?? []);
}

/** Administrators of the Super Workspace never report; everyone else does. */
export function reports(dir: PulseDirectory, p: Person): boolean {
  return !dir.superAdmins.includes(p.id);
}

/** The people a person's report goes to. */
export function reviewersOf(dir: PulseDirectory, p: Person): string[] {
  const managers = p.managers.map((m) => m.id).filter((id) => id !== p.id);
  if (managers.length) return managers;
  return dir.superAdmins.filter((id) => id !== p.id);
}

/** Whether the caller reviews this person's reports. */
export function canReview(dir: PulseDirectory, p: Person): boolean {
  const me = dir.callerId;
  if (p.id === me) return false;
  if (dir.isSuper) return true;
  if (p.managers.some((m) => m.id === me)) return true;
  if (reviewersOf(dir, p).includes(me)) return true;
  return dir.me.level === 'MANAGER' && handsDownTo(dir.me, p.node, dir.org);
}

export function canSee(dir: PulseDirectory, p: Person): boolean {
  return p.id === dir.callerId || canReview(dir, p);
}

/** The people whose days the caller follows (not the caller), managers first, then by name. */
export function team(dir: PulseDirectory): Person[] {
  return [...dir.people.values()]
    .filter((p) => p.id !== dir.callerId && reports(dir, p) && canReview(dir, p))
    .sort((a, b) => (a.level === b.level ? a.name.localeCompare(b.name) : a.level === 'MANAGER' ? -1 : 1));
}

/** Who may set leave and other exceptions for this person. */
export function canSetException(dir: PulseDirectory, p: Person): boolean {
  if (p.id === dir.callerId) return false;
  if (dir.isSuper) return true;
  return dir.pulse.managersSetExceptions && canReview(dir, p);
}

export function cardOf(p: Person): StaffCard {
  return card(p);
}
