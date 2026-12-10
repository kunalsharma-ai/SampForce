import { DEFAULT_WORK_POLICY, type WorkDayState, type WorkExceptionKind, type WorkPolicy, workPolicySchema, type WorkReportStatus, type WorkSchedule, workScheduleSchema } from '@dealflow/types';
import { addDays, dayStart, localDay, weekday } from '../task-plans/calendar';

/*
 * WorkPulse's calendar rules (ADR 0126), kept free of the database so they can be tested on their own: which days a
 * person is expected to report, the instant of their deadline and reminders in their own time zone, and the state a
 * person's day is in.
 */

export function policyOf(stored: unknown): WorkPolicy {
  const raw = (stored && typeof stored === 'object' ? stored : {}) as Partial<WorkPolicy>;
  const parsed = workPolicySchema.safeParse({ ...DEFAULT_WORK_POLICY, ...raw, schedule: { ...DEFAULT_WORK_POLICY.schedule, ...(raw.schedule ?? {}) } });
  return parsed.success ? parsed.data : DEFAULT_WORK_POLICY;
}

export function scheduleOf(stored: unknown): WorkSchedule | null {
  const parsed = workScheduleSchema.safeParse(stored);
  return parsed.success ? parsed.data : null;
}

/** The instant a wall-clock time ("18:45") happens on `day` in `tz`, daylight saving included. */
export function atLocal(day: string, hhmm: string, tz: string): Date {
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  const midnight = dayStart(day, tz);
  let guess = new Date(midnight.getTime() + (h * 60 + m) * 60_000);
  // A clock change between midnight and the time moves the wall clock by the change: correct by what the clock shows.
  for (let i = 0; i < 2; i++) {
    const shown = wallMinutes(guess, tz);
    const want = h * 60 + m;
    const sameDay = localDay(guess, tz) === day;
    const diff = sameDay ? want - shown : 0;
    if (diff === 0) break;
    guess = new Date(guess.getTime() + diff * 60_000);
  }
  return guess;
}

function wallMinutes(at: Date, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return get('hour') * 60 + get('minute');
}

export interface ExceptionSpan {
  kind: WorkExceptionKind;
  fromDay: string;
  toDay: string;
  note: string | null;
}

export interface DayPlan {
  /** Expected to report this day. */
  working: boolean;
  /** Why not, when not. */
  off: null | 'HOLIDAY' | 'WEEKEND' | WorkExceptionKind;
  holiday: string | null;
  exception: ExceptionSpan | null;
  deadlineAt: Date | null;
  reminders: Date[];
}

/** What a person's day looks like under their schedule, the organisation's holidays and their exceptions. */
export function planDay(day: string, tz: string, schedule: WorkSchedule, policy: WorkPolicy, exceptions: ExceptionSpan[]): DayPlan {
  const exception = exceptions.find((e) => e.fromDay <= day && e.toDay >= day) ?? null;
  const holiday = policy.holidays.find((h) => h.date === day)?.name ?? null;
  const base = { holiday, exception, deadlineAt: null, reminders: [] };
  if (exception) return { ...base, working: false, off: exception.kind };
  if (holiday) return { ...base, working: false, off: 'HOLIDAY' };
  if (!schedule.workingDays.includes(weekday(day))) return { ...base, working: false, off: 'WEEKEND' };
  return {
    ...base,
    working: true,
    off: null,
    deadlineAt: atLocal(day, schedule.deadline, tz),
    reminders: schedule.reminders.map((r) => atLocal(day, r, tz)),
  };
}

const SUBMITTED = new Set<string>(['SUBMITTED', 'UNDER_REVIEW', 'CLARIFICATION_REQUIRED', 'AMENDMENT_SUBMITTED', 'REVIEWED']);
export const isSubmitted = (status: string | null | undefined) => !!status && SUBMITTED.has(status);

/**
 * The state shown on a person's card for a day. A sent report always shows as sent; otherwise a day off shows as such;
 * after the deadline (or on a past day) an unsent report is "Not submitted"; before it, a started draft is "In
 * progress" and nothing yet is "Pending".
 */
export function dayState(plan: DayPlan, report: { status: string; started: boolean } | null, now: Date, today: string, day: string): WorkDayState {
  if (report && isSubmitted(report.status)) return (report.status as WorkReportStatus) === 'REVIEWED' ? 'REVIEWED' : 'SUBMITTED';
  if (!plan.working) return plan.off === 'LEAVE' ? 'ON_LEAVE' : plan.off === 'NOT_SCHEDULED' || plan.off === 'OTHER' ? 'NOT_SCHEDULED' : 'DAY_OFF';
  if (day > today) return 'PENDING';
  const past = day < today || (plan.deadlineAt !== null && now >= plan.deadlineAt);
  if (past) return 'NOT_SUBMITTED';
  return report?.started ? 'IN_PROGRESS' : 'PENDING';
}

/** Every day from `from` to `to`, both included. */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to && out.length < 400; d = addDays(d, 1)) out.push(d);
  return out;
}

/** Monday of the week `day` is in. */
export function weekStart(day: string): string {
  return addDays(day, 1 - weekday(day));
}

export function monthStart(day: string): string {
  return `${day.slice(0, 7)}-01`;
}

export function monthEnd(day: string): string {
  const [y, m] = day.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

/** The first and last day of a named range, seen from `today`. */
export function rangeDays(range: string, today: string, from?: string, to?: string): { from: string; to: string } {
  switch (range) {
    case 'TODAY':
      return { from: today, to: today };
    case 'YESTERDAY':
      return { from: addDays(today, -1), to: addDays(today, -1) };
    case 'THIS_WEEK':
      return { from: weekStart(today), to: addDays(weekStart(today), 6) };
    case 'LAST_WEEK':
      return { from: addDays(weekStart(today), -7), to: addDays(weekStart(today), -1) };
    case 'LAST_MONTH': {
      const last = addDays(monthStart(today), -1);
      return { from: monthStart(last), to: last };
    }
    case 'CUSTOM':
      return { from: from ?? today, to: to ?? today };
    default:
      return { from: monthStart(today), to: monthEnd(today) };
  }
}

/** Minutes between two "HH:MM" times of the same day, or 0. */
export function minutesBetween(start: string | null, end: string | null): number {
  if (!start || !end || end <= start) return 0;
  const m = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  return m(end) - m(start);
}
