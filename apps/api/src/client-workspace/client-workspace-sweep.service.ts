import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { ClientNotifier } from './client-notifier.service';
import { SampConnectCalendar } from './sampconnect-calendar.service';

/** Smallest first: a meeting gets only the reminder of the window it is in now (one made 20 minutes ahead gets "in 30 minutes", not four at once). */
const REMINDERS = [
  { key: '10m', ms: 10 * 60_000, label: 'in 10 minutes', client: false },
  { key: '30m', ms: 30 * 60_000, label: 'in 30 minutes', client: false },
  { key: '1h', ms: 3_600_000, label: 'in an hour', client: true },
  { key: '24h', ms: 24 * 3_600_000, label: 'tomorrow', client: true },
] as const;
/** Meetings that are going ahead. */
const ACTIVE = ['SCHEDULED', 'CONFIRMED', 'RESCHEDULED'];

/**
 * Worker tick for the Client Workspace (ADR 0134) and Meetings (ADR 0146): meeting reminders 24 hours, 1 hour, 30
 * minutes and 10 minutes before a meeting that is going ahead (the organiser and team in the bell; the client login by
 * email at 24 hours and 1 hour), and the SampConnect calendar sync.
 */
@Injectable()
export class ClientWorkspaceSweep {
  private readonly log = new Logger(ClientWorkspaceSweep.name);
  private lastRun = 0;
  private readonly calendarRefresh = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifier: ClientNotifier,
    private readonly calendar: SampConnectCalendar,
  ) {}

  async sweep(): Promise<number> {
    // The worker ticks every few seconds; once every 30 seconds is enough here.
    if (Date.now() - this.lastRun < 30_000) return 0;
    this.lastRun = Date.now();
    let n = 0;
    try {
      n += await this.reminders();
    } catch (err) {
      this.log.warn({ err: (err as Error).message }, 'client meeting reminders failed');
    }
    try {
      n += await this.calendar.sweep(this.calendarRefresh);
    } catch (err) {
      this.log.warn({ err: (err as Error).message }, 'sampconnect calendar sweep failed');
    }
    return n;
  }

  async reminders(now = new Date()): Promise<number> {
    let n = 0;
    for (const [i, r] of REMINDERS.entries()) {
      const after = i ? REMINDERS[i - 1]!.ms : 0;
      const due = await this.prisma.run({ workerScan: true }, (tx) =>
        tx.clientMeeting.findMany({
          where: { status: { in: ACTIVE }, startAt: { gt: new Date(now.getTime() + after), lte: new Date(now.getTime() + r.ms) }, NOT: { reminded: { has: r.key } } },
          take: 100,
        }),
      );
      // This window and every longer one count as reminded, so a later pass never sends an earlier reminder late.
      const keys = REMINDERS.slice(i).map((x) => x.key);
      for (const m of due) {
        const sent = await this.prisma.run({ tenantId: m.tenantId }, async (tx) => {
          // Claimed first, so two workers never both remind.
          const claimed = await tx.clientMeeting.updateMany({
            where: { id: m.id, tenantId: m.tenantId, NOT: { reminded: { has: r.key } } },
            data: { reminded: { set: [...new Set([...m.reminded, ...keys])] } },
          });
          if (!claimed.count) return null;
          const account = m.accountId ? await tx.clientAccount.findFirst({ where: { tenantId: m.tenantId, id: m.accountId, deletedAt: null } }) : null;
          const company = !account && m.companyId ? await tx.company.findFirst({ where: { tenantId: m.tenantId, id: m.companyId }, select: { name: true } }) : null;
          const who = account?.companyName ?? company?.name ?? null;
          const team = [...new Set([m.ownerId, ...m.assignedUserIds].filter((x): x is string => !!x))];
          if (team.length) {
            const link = m.origin === 'CLIENT_WORKSPACE' && account ? `/app/client-workspace?tab=meetings&meeting=${m.id}` : `/app/meetings/${m.id}`;
            await this.notifier.notify(
              tx,
              m.tenantId,
              { id: account?.id ?? m.id, assignedUserIds: [] },
              'meeting',
              { title: `Meeting${who ? ` with ${who}` : ''} ${r.label}: ${m.subject}`, body: m.meetingLink ? `Join: ${m.meetingLink}` : null, link, eventId: `client-meeting-reminder:${m.id}:${r.key}`, priority: r.ms <= 30 * 60_000 ? 'HIGH' : 'NORMAL' },
              [],
              team,
            );
          }
          return { account };
        });
        if (!sent) continue;
        n++;
        if (r.client && sent.account?.email) {
          const when = m.startAt.toLocaleString('en-GB', { timeZone: m.clientTimeZone, dateStyle: 'medium', timeStyle: 'short' });
          void this.notifier.email(m.tenantId, [sent.account.email], { title: `Reminder: ${m.subject}, ${when}`, body: m.meetingLink ? `Join: ${m.meetingLink}` : null, link: '/client-workspace' });
        }
      }
    }
    return n;
  }
}
