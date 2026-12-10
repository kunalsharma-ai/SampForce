import type { TenantTx } from '@dealflow/database';
import { type ClientAvailability, type ClientCalendarSyncState, type ClientMeetingRow, type ClientMeetingStatus, type ClientMeetingType, type ClientSlotDay, wallClock, zonedInstant } from '@dealflow/types';
import { names } from '../my-organization/my-organization.service';

type MeetingRecord = Awaited<ReturnType<TenantTx['clientMeeting']['findMany']>>[number];

export async function meetingRows(tx: TenantTx, tenantId: string, rows: MeetingRecord[]): Promise<ClientMeetingRow[]> {
  if (!rows.length) return [];
  const clients = await tx.clientAccount.findMany({ where: { tenantId, id: { in: [...new Set(rows.map((r) => r.accountId).filter((v): v is string => !!v))] } }, select: { id: true, companyName: true } });
  const people = await names(tx, rows.flatMap((r) => r.assignedUserIds));
  return rows.map((r) => ({
    id: r.id,
    client: clients.find((c) => c.id === r.accountId) ?? { id: r.accountId ?? '', companyName: '' },
    type: r.type as ClientMeetingType,
    subject: r.subject,
    description: r.description,
    agenda: r.agenda ?? null,
    preferredContact: r.preferredContact,
    startAt: r.startAt.toISOString(),
    endAt: r.endAt.toISOString(),
    clientTimeZone: r.clientTimeZone,
    status: r.status as ClientMeetingStatus,
    assigned: r.assignedUserIds.flatMap((id) => (people.has(id) ? [people.get(id)!] : [])),
    meetingLink: r.meetingLink,
    teamNote: r.teamNote,
    cancelledBy: (r.cancelledBy as 'client' | 'team' | null) ?? null,
    calendarSync: r.syncState ? { state: r.syncState as ClientCalendarSyncState, error: r.syncError, syncedAt: r.syncedAt?.toISOString() ?? null } : null,
    createdAt: r.createdAt.toISOString(),
  }));
}

const pad = (n: number) => String(n).padStart(2, '0');
const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/**
 * Free meeting slots: on the working days and hours of the organisation's time zone, not on blocked dates, after the
 * notice period and within the days ahead, and not overlapping (with the buffer) a meeting already asked for or
 * confirmed.
 */
export function freeSlots(a: ClientAvailability, busy: { startAt: Date; endAt: Date }[], now = new Date()): ClientSlotDay[] {
  const out: ClientSlotDay[] = [];
  const earliest = now.getTime() + a.noticeHours * 3_600_000;
  const start = toMin(a.start);
  const end = toMin(a.end);
  const today = wallClock(a.timeZone, now);
  const blocked = new Set(a.blockedDates);
  for (let i = 0; i <= a.daysAhead; i++) {
    // Noon of the day, so stepping by days never trips over a daylight-saving change.
    const noon = zonedInstant(a.timeZone, today.year, today.month, today.day, 12 * 60);
    const w = wallClock(a.timeZone, new Date(noon.getTime() + i * 86_400_000));
    const day = `${w.year}-${pad(w.month)}-${pad(w.day)}`;
    if (!a.days.includes(w.weekday) || blocked.has(day)) continue;
    const slots: string[] = [];
    for (let m = start; m + a.slotMinutes <= end; m += a.slotMinutes) {
      const s = zonedInstant(a.timeZone, w.year, w.month, w.day, m);
      const e = new Date(s.getTime() + a.slotMinutes * 60_000);
      if (s.getTime() < earliest) continue;
      const buf = a.bufferMinutes * 60_000;
      if (busy.some((b) => s.getTime() < b.endAt.getTime() + buf && e.getTime() + buf > b.startAt.getTime())) continue;
      slots.push(s.toISOString());
    }
    if (slots.length) out.push({ day, slots });
  }
  return out;
}

const icsDate = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const icsText = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/** A calendar invitation (RFC 5545) for a meeting, so it lands in any calendar app. */
export function meetingIcs(m: { id: string; subject: string; description?: string | null; startAt: Date; endAt: Date; meetingLink?: string | null; status: string }, organiser: string, sequence = 0): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//SampForce//Client Workspace//EN',
    `METHOD:${m.status === 'CANCELLED' ? 'CANCEL' : 'REQUEST'}`,
    'BEGIN:VEVENT',
    `UID:${m.id}@sampforce`,
    `SEQUENCE:${sequence}`,
    `DTSTAMP:${icsDate(new Date())}`,
    `DTSTART:${icsDate(m.startAt)}`,
    `DTEND:${icsDate(m.endAt)}`,
    `SUMMARY:${icsText(`${m.subject} (${organiser})`)}`,
    `DESCRIPTION:${icsText([m.description ?? '', m.meetingLink ? `Join: ${m.meetingLink}` : ''].filter(Boolean).join('\n'))}`,
    ...(m.meetingLink ? [`LOCATION:${icsText(m.meetingLink)}`, `URL:${m.meetingLink}`] : []),
    `STATUS:${m.status === 'CANCELLED' ? 'CANCELLED' : 'CONFIRMED'}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return lines.join('\r\n') + '\r\n';
}
