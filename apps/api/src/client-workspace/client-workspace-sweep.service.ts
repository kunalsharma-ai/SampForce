import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { ClientNotifier } from './client-notifier.service';
import { SampConnectCalendar } from './sampconnect-calendar.service';

const REMINDERS = [
  { key: '24h', ms: 24 * 3_600_000, label: 'tomorrow' },
  { key: '1h', ms: 3_600_000, label: 'in an hour' },
] as const;

/**
 * Worker tick for the Client Workspace (ADR 0134): meeting reminders 24 hours and 1 hour before a confirmed meeting
 * (to the client by email and to the people meeting them in the bell), and the SampConnect calendar sync.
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
    for (const r of REMINDERS) {
      const due = await this.prisma.run({ workerScan: true }, (tx) =>
        tx.clientMeeting.findMany({ where: { status: 'CONFIRMED', startAt: { gt: now, lte: new Date(now.getTime() + r.ms) }, NOT: { reminded: { has: r.key } } }, take: 100 }),
      );
      for (const m of due) {
        const sent = await this.prisma.run({ tenantId: m.tenantId }, async (tx) => {
          // Claimed first, so two workers never both remind.
          const claimed = await tx.clientMeeting.updateMany({ where: { id: m.id, tenantId: m.tenantId, NOT: { reminded: { has: r.key } } }, data: { reminded: { push: r.key } } });
          if (!claimed.count) return null;
          const account = await tx.clientAccount.findFirst({ where: { tenantId: m.tenantId, id: m.accountId ?? '', deletedAt: null } });
          if (!m.accountId || !account) return null;
          if (m.assignedUserIds.length) {
            await this.notifier.notify(tx, m.tenantId, { id: account.id, assignedUserIds: [] }, 'meeting', { title: `Meeting with ${account.companyName} ${r.label}: ${m.subject}`, link: `/app/client-workspace?tab=meetings&meeting=${m.id}`, eventId: `client-meeting-reminder:${m.id}:${r.key}` }, m.assignedUserIds);
          }
          return account;
        });
        if (!sent) continue;
        n++;
        if (sent.email) {
          const when = m.startAt.toLocaleString('en-GB', { timeZone: m.clientTimeZone, dateStyle: 'medium', timeStyle: 'short' });
          void this.notifier.email(m.tenantId, [sent.email], { title: `Reminder: ${m.subject}, ${when}`, body: m.meetingLink ? `Join: ${m.meetingLink}` : null, link: '/client-workspace' });
        }
      }
    }
    return n;
  }
}
