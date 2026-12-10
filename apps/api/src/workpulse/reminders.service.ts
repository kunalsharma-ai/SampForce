import { Injectable, Logger } from '@nestjs/common';
import { transactionLock, type TenantTx } from '@dealflow/database';
import type { AuthContext } from '../common/auth-context';
import { PrismaService } from '../common/prisma.service';
import { MailerService } from '../mail/mailer.service';
import { NotificationsService } from '../notifications/notifications.service';
import { localDay } from '../task-plans/calendar';
import { scanTenants } from '../worker/queue';
import { loadPulseDirectory, planFor, reports, reviewersOf, timeZoneOf } from './people';
import { notesOf } from './rows';
import { isSubmitted } from './schedule';
import { dayLabel, LINK, type Mail } from './workpulse.service';

/*
 * WorkPulse reminders (ADR 0126). For every organisation that uses WorkPulse, each minute: people who are expected to
 * report today and have not submitted get the first, second and final reminder at their times (in their own time
 * zone); after the deadline their managers hear who has not submitted, and the Super Workspace gets one summary.
 * Leave, holidays, weekly offs and other exceptions are never reminded. Each notice is claimed once, so two workers
 * never send it twice, and a worker that was down sends only the latest reminder that is due, not all of them.
 */

/** Missed-deadline notices go out until this long after the deadline (a worker down all evening sends none late at night). */
const MISSED_WINDOW_MS = 4 * 3_600_000;

@Injectable()
export class WorkPulseRemindersService {
  private readonly log = new Logger(WorkPulseRemindersService.name);
  private last = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly mailer: MailerService,
  ) {}

  /** Once a minute from the worker; `now` and `force` for tests. */
  async sweep(now = new Date(), force = false): Promise<number> {
    if (!force && Date.now() - this.last < 60_000) return 0;
    this.last = Date.now();
    const tenants = await scanTenants(this.prisma.workPulsePolicy, {});
    let sent = 0;
    for (const tenantId of tenants) {
      try {
        const mails: Mail[] = [];
        sent += await this.prisma.run({ tenantId }, (tx) => this.forTenant(tx, tenantId, now, mails));
        void this.deliver(tenantId, mails);
      } catch (err) {
        this.log.warn({ tenantId, err: err instanceof Error ? err.message : err }, 'WorkPulse reminders failed for a workspace');
      }
    }
    return sent;
  }

  private async deliver(tenantId: string, mails: Mail[]): Promise<void> {
    if (!mails.length || !(await this.mailer.configuredFor(tenantId))) return;
    for (const m of mails) for (const to of m.to) await this.mailer.send({ to, subject: m.subject, text: m.text }, tenantId).catch(() => undefined);
  }

  /** Claims a notice; true when this call is the one that sends it. */
  private async claim(tx: TenantTx, tenantId: string, userId: string, day: string, kind: string): Promise<boolean> {
    await transactionLock(tx, `workpulse-notice:${tenantId}:${userId}:${day}`);
    const seen = await tx.workPulseNotice.findUnique({ where: { tenantId_userId_day_kind: { tenantId, userId, day, kind } } });
    if (seen) return false;
    await tx.workPulseNotice.create({ data: { tenantId, userId, day, kind } });
    return true;
  }

  private async forTenant(tx: TenantTx, tenantId: string, now: Date, mails: Mail[]): Promise<number> {
    const system: AuthContext = { tenantId, userId: '__workpulse__', sessionId: 'worker', membershipId: 'worker', roleKey: 'system', permissions: [], workspaceNodeId: null, authMethod: 'password' };
    const dir = await loadPulseDirectory(tx, system);
    const policy = dir.pulse;
    if (!policy.reminders && !policy.notifyManagersAfterDeadline && policy.superNotices === 'OFF') return 0;
    const people = [...dir.people.values()].filter((p) => reports(dir, p));
    if (!people.length) return 0;
    // Today differs by time zone: read each person's report for their own today.
    const todayOf = new Map(people.map((p) => [p.id, localDay(now, timeZoneOf(dir, p.id))]));
    const days = [...new Set(todayOf.values())];
    const rows = await tx.workReport.findMany({ where: { tenantId, userId: { in: people.map((p) => p.id) }, day: { in: days } }, select: { userId: true, day: true, status: true, notes: true, id: true } });
    const reportOf = new Map(rows.map((r) => [`${r.userId}|${r.day}`, r]));
    let sent = 0;
    const missedBySuper: { name: string; day: string }[] = [];
    for (const p of people) {
      const day = todayOf.get(p.id)!;
      const plan = planFor(dir, p, day);
      if (!plan.working || !plan.deadlineAt) continue;
      const r = reportOf.get(`${p.id}|${day}`);
      if (r && isSubmitted(r.status)) continue;
      const label = dayLabel(day);
      if (policy.reminders && now < plan.deadlineAt) {
        // The latest reminder that is due; earlier ones are claimed with it so they are never sent afterwards.
        let due = -1;
        plan.reminders.forEach((at, i) => {
          if (now >= at) due = i;
        });
        if (due >= 0 && (await this.claim(tx, tenantId, p.id, day, `reminder:${due + 1}`))) {
          for (let i = 0; i < due; i++) {
            const kind = `reminder:${i + 1}`;
            if (!(await tx.workPulseNotice.findUnique({ where: { tenantId_userId_day_kind: { tenantId, userId: p.id, day, kind } } }))) await tx.workPulseNotice.create({ data: { tenantId, userId: p.id, day, kind } });
          }
          const final = due === plan.reminders.length - 1;
          const started = !!r && Object.keys(notesOf(r.notes)).length > 0;
          await this.notifications.send(tx, tenantId, [p.id], {
            type: final ? 'workpulse.reminder_final' : 'workpulse.reminder',
            title: final ? 'Final reminder: Daily Work Status Pending' : 'Daily Work Status Pending',
            body: started
              ? `Your daily work status for ${label} has not been submitted yet. Please complete and submit your report before the office closing time. Your draft is saved.`
              : `Your daily work status for ${label} has not been submitted yet. Please complete and submit your report before the office closing time.`,
            link: `${LINK}?tab=my`,
            priority: final ? 'HIGH' : 'NORMAL',
            actionRequired: true,
          });
          sent += 1;
        }
      }
      if (now >= plan.deadlineAt && now.getTime() - plan.deadlineAt.getTime() < MISSED_WINDOW_MS && (await this.claim(tx, tenantId, p.id, day, 'missed'))) {
        await this.notifications.send(tx, tenantId, [p.id], {
          type: 'workpulse.missed',
          title: `You did not submit your daily work status for ${label}`,
          body: 'The deadline has passed. You can still write and submit it; it will show as submitted late.',
          link: `${LINK}?tab=my&day=${day}`,
          priority: 'HIGH',
          actionRequired: true,
        });
        if (policy.notifyManagersAfterDeadline) {
          const managers = reviewersOf(dir, p).filter((id) => !dir.superAdmins.includes(id) || policy.superNotices === 'OFF');
          await this.notifications.send(tx, tenantId, managers, {
            type: 'workpulse.pending_after_deadline',
            title: `${p.name} has not submitted the daily work status for ${label}`,
            body: 'The deadline has passed.',
            link: `${LINK}/people/${p.id}?day=${day}`,
            senderId: p.id,
          });
          if (policy.email) mails.push({ to: await emailsOf(tx, managers), subject: `SampForce WorkPulse: ${p.name} has not submitted the daily work status for ${label}`, text: `The deadline has passed.\n\nOpen it in SampForce: ${LINK}/people/${p.id}?day=${day}` });
        }
        if (policy.superNotices !== 'OFF') missedBySuper.push({ name: p.name, day });
        sent += 1;
      }
    }
    if (missedBySuper.length) {
      const day = missedBySuper[0]!.day;
      for (const admin of dir.superAdmins) {
        if (!(await this.claim(tx, tenantId, admin, day, `missed-summary:${missedBySuper.length}`))) continue;
        const names = missedBySuper.slice(0, 5).map((m) => m.name).join(', ');
        await this.notifications.send(tx, tenantId, [admin], {
          type: 'workpulse.missed_summary',
          title: missedBySuper.length === 1 ? `1 person has not submitted the daily work status for ${dayLabel(day)}` : `${missedBySuper.length} people have not submitted the daily work status for ${dayLabel(day)}`,
          body: missedBySuper.length > 5 ? `${names} and others.` : `${names}.`,
          link: `${LINK}?tab=pending`,
        });
      }
    }
    return sent;
  }
}

async function emailsOf(tx: TenantTx, ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  const users = await tx.user.findMany({ where: { id: { in: ids }, status: 'ACTIVE' }, select: { email: true } });
  return users.map((u) => u.email).filter(Boolean);
}
