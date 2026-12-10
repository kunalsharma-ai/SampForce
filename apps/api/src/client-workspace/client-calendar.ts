import type { TenantTx } from '@dealflow/database';
import { type ClientCalendarBlockRow, type ClientCalendarSource, OPEN_MEETING_STATUSES } from '@dealflow/types';
import { names } from '../my-organization/my-organization.service';

/**
 * The company booking calendar (ADR 0134): one calendar per organisation. A time is busy when a client meeting is
 * asked for or confirmed, when the team marked it busy, or when the connected SampConnect calendar has something then.
 * Clients only ever see free slots, never what makes a time busy.
 */
export async function busyTimes(tx: TenantTx, tenantId: string, from = new Date(), to?: Date): Promise<{ startAt: Date; endAt: Date }[]> {
  const range = { endAt: { gte: from }, ...(to ? { startAt: { lte: to } } : {}) };
  const [meetings, blocks] = await Promise.all([
    tx.clientMeeting.findMany({ where: { tenantId, status: { in: [...OPEN_MEETING_STATUSES] }, ...range }, select: { startAt: true, endAt: true } }),
    tx.clientCalendarBlock.findMany({ where: { tenantId, ...range }, select: { startAt: true, endAt: true } }),
  ]);
  return [...meetings, ...blocks];
}

/**
 * Serialises bookings: every booking raises the settings' counter in its own transaction, so when two clients book at
 * the same moment MongoDB lets one transaction commit and the other fails with a write conflict (asked to pick again).
 */
export async function lockBooking(tx: TenantTx, tenantId: string): Promise<void> {
  await tx.clientWorkspaceSettings.upsert({ where: { tenantId }, create: { tenantId, bookingSeq: 1 }, update: { bookingSeq: { increment: 1 } } });
}

type BlockRecord = Awaited<ReturnType<TenantTx['clientCalendarBlock']['findMany']>>[number];

export async function blockRows(tx: TenantTx, rows: BlockRecord[]): Promise<ClientCalendarBlockRow[]> {
  const people = await names(tx, rows.flatMap((r) => [r.userId, r.createdById].filter((v): v is string => !!v)));
  const who = (id: string | null) => (id && people.has(id) ? people.get(id)! : null);
  return rows.map((r) => ({
    id: r.id,
    source: r.source as ClientCalendarSource,
    title: r.title,
    startAt: r.startAt.toISOString(),
    endAt: r.endAt.toISOString(),
    allDay: r.allDay,
    user: who(r.userId),
    createdBy: who(r.createdById),
  }));
}

/** Whether a write failed because another transaction changed the same record first (two bookings at once). */
export function isWriteConflict(err: unknown): boolean {
  const e = err as { code?: string; message?: string } | null;
  return e?.code === 'P2034' || /write ?conflict|WriteConflict/i.test(e?.message ?? '');
}
