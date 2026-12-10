import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma, TenantTx } from '@dealflow/database';
import {
  CLIENT_TYPE_OF_KIND,
  isOpenMeeting,
  isZoneName,
  MEETING_KIND_LABELS,
  type MeetingCalendarView,
  type MeetingCenterRow,
  type MeetingConflict,
  type MeetingDetail,
  type MeetingLinkRow,
  type MeetingOverview,
  type MeetingParticipant,
  type MeetingSyncLogRow,
  type MeetingSyncResult,
  type meetingSyncLogQuerySchema,
  OPEN_MEETING_STATUSES,
  type meetingCalendarQuerySchema,
  type meetingConflictQuerySchema,
  type meetingCreateSchema,
  type meetingListQuerySchema,
  type meetingRescheduleSchema,
  type meetingStatusSchema,
  type meetingUpdateSchema,
  wallClock,
  zonedInstant,
  z,
} from '@dealflow/types';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../common/auth-context';
import { PrismaService } from '../common/prisma.service';
import { ClientNotifier } from '../client-workspace/client-notifier.service';
import { meetingIcs } from '../client-workspace/client-meetings';
import { settingsOf } from '../client-workspace/client-shared';
import { SampConnectCalendar } from '../client-workspace/sampconnect-calendar.service';
import { companyScope, visibility, type Visibility } from '../crm/visibility';
import { NotificationsService } from '../notifications/notifications.service';
import { canEditMeeting, centerRows, historyRows, type MeetingRecordRow, meetingEvent, meetingScope, nextReference, whenIn } from './meeting-shared';

const notFound = () => new NotFoundException({ code: 'NOT_FOUND', message: 'Meeting not found.' });
const bad = (path: string, message: string) => new BadRequestException({ code: 'VALIDATION_FAILED', message: 'The request contains invalid fields.', details: [{ path, message }] });
const DAY = 86_400_000;

/**
 * Meetings (ADR 0146): the team's meeting calendar. Reads and writes the one meeting record shared with the Client
 * Workspace and SampConnect (ClientMeeting), so a meeting made here shows in the client's portal when it names their
 * login, and goes to SampConnect through the same sender as client bookings.
 */
@Injectable()
export class MeetingCenterService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly calendar: SampConnectCalendar,
    private readonly notifier: ClientNotifier,
    private readonly notifications: NotificationsService,
  ) {}

  /** The organisation's meeting time zone: the Client Workspace booking time zone (one company calendar). */
  private async zoneOf(tx: TenantTx, tenantId: string): Promise<string> {
    return (await settingsOf(tx, tenantId)).availability.timeZone;
  }

  private filters(q: { q?: string; status?: string; companyId?: string; ownerId?: string }): Prisma.ClientMeetingWhereInput[] {
    const and: Prisma.ClientMeetingWhereInput[] = [];
    if (q.status) and.push({ status: q.status });
    if (q.companyId) and.push({ companyId: q.companyId });
    if (q.ownerId) and.push({ OR: [{ ownerId: q.ownerId }, { assignedUserIds: { has: q.ownerId } }] });
    if (q.q) {
      const needle = q.q.trim();
      and.push({ OR: [{ subject: { contains: needle, mode: 'insensitive' } }, { referenceNo: { contains: needle, mode: 'insensitive' } }, { agenda: { contains: needle, mode: 'insensitive' } }] });
    }
    return and;
  }

  /** Company ids whose name matches the search, so "Binary" finds Binary's meetings. */
  private async companyMatch(tx: TenantTx, tenantId: string, q?: string): Promise<string[]> {
    if (!q?.trim()) return [];
    const rows = await tx.company.findMany({ where: { tenantId, deletedAt: null, name: { contains: q.trim(), mode: 'insensitive' } }, select: { id: true }, take: 200 });
    return rows.map((r) => r.id);
  }

  private async where(tx: TenantTx, auth: AuthContext, v: Visibility, q: { q?: string; status?: string; companyId?: string; ownerId?: string }): Promise<Prisma.ClientMeetingWhereInput> {
    const and = this.filters({ ...q, q: undefined });
    if (q.q) {
      const ids = await this.companyMatch(tx, auth.tenantId, q.q);
      const needle = q.q.trim();
      and.push({
        OR: [
          { subject: { contains: needle, mode: 'insensitive' } },
          { referenceNo: { contains: needle, mode: 'insensitive' } },
          { agenda: { contains: needle, mode: 'insensitive' } },
          ...(ids.length ? [{ companyId: { in: ids } }] : []),
        ],
      });
    }
    return { tenantId: auth.tenantId, AND: [meetingScope(v), ...and] };
  }

  // ─── Reading ───

  async calendarView(auth: AuthContext, q: z.output<typeof meetingCalendarQuerySchema>): Promise<MeetingCalendarView> {
    await this.calendar.refresh(auth.tenantId);
    const sampconnect = await this.calendar.status(auth.tenantId);
    const from = new Date(q.from);
    const to = new Date(q.to);
    return this.prisma.run(auth, async (tx) => {
      const v = await visibility(tx, auth);
      const where = await this.where(tx, auth, v, q);
      const [rows, external, busy] = await Promise.all([
        tx.clientMeeting.findMany({ where: { ...where, startAt: { lt: to }, endAt: { gt: from } }, orderBy: { startAt: 'asc' }, take: 3000 }),
        // Events read from the person's own Google or Outlook calendar (older Meetings list), shown read-only.
        q.q || q.status || q.companyId
          ? []
          : tx.meeting.findMany({
              where: { tenantId: auth.tenantId, canceled: false, startsAt: { lt: to }, endsAt: { gt: from }, connection: { userId: auth.userId } },
              include: { connection: { select: { provider: true } } },
              orderBy: { startsAt: 'asc' },
              take: 1000,
            }),
        q.q || q.status || q.companyId ? [] : tx.clientCalendarBlock.findMany({ where: { tenantId: auth.tenantId, startAt: { lt: to }, endAt: { gt: from } }, orderBy: { startAt: 'asc' }, take: 2000 }),
      ]);
      return {
        meetings: await centerRows(tx, auth, v, rows),
        external: external.map((m) => ({ id: m.id, title: m.title, startAt: m.startsAt.toISOString(), endAt: m.endsAt.toISOString(), joinUrl: m.joinUrl, provider: m.connection.provider })),
        busy: busy.map((b) => ({ id: b.id, source: b.source as 'MANUAL' | 'SAMPCONNECT', title: b.title, startAt: b.startAt.toISOString(), endAt: b.endAt.toISOString(), allDay: b.allDay })),
        sampconnect: { connected: sampconnect.connected, error: sampconnect.error, syncedAt: sampconnect.syncedAt, failedMeetings: sampconnect.failedMeetings },
      };
    });
  }

  list(auth: AuthContext, q: z.output<typeof meetingListQuerySchema>): Promise<MeetingCenterRow[]> {
    return this.prisma.run(auth, async (tx) => {
      const v = await visibility(tx, auth);
      const zone = await this.zoneOf(tx, auth.tenantId);
      const base = await this.where(tx, auth, v, q);
      const now = new Date();
      const and: Prisma.ClientMeetingWhereInput[] = [];
      let orderBy: Prisma.ClientMeetingOrderByWithRelationInput = { startAt: 'asc' };
      switch (q.scope) {
        case 'upcoming':
          and.push({ status: { in: [...OPEN_MEETING_STATUSES] }, endAt: { gte: now } });
          break;
        case 'today': {
          const [start, end] = dayBounds(zone, now, 0);
          and.push({ startAt: { lt: end }, endAt: { gt: start } });
          break;
        }
        case 'history':
          and.push({ OR: [{ endAt: { lt: now } }, { status: { in: ['COMPLETED', 'CANCELLED', 'REJECTED'] } }] });
          orderBy = { startAt: 'desc' };
          break;
        case 'pending':
          and.push({ status: 'REQUESTED' });
          break;
        case 'followups':
          and.push({ meetingType: 'follow_up' });
          orderBy = { startAt: 'desc' };
          break;
        default:
          orderBy = { startAt: 'desc' };
      }
      if (q.from) and.push({ endAt: { gte: new Date(q.from) } });
      if (q.to) and.push({ startAt: { lte: new Date(q.to) } });
      const rows = await tx.clientMeeting.findMany({ where: { ...base, AND: [...(base.AND as Prisma.ClientMeetingWhereInput[]), ...and] }, orderBy, take: q.limit });
      return centerRows(tx, auth, v, rows);
    });
  }

  async overview(auth: AuthContext): Promise<MeetingOverview> {
    const sc = await this.calendar.status(auth.tenantId);
    return this.prisma.run(auth, async (tx) => {
      const v = await visibility(tx, auth);
      const zone = await this.zoneOf(tx, auth.tenantId);
      const scope: Prisma.ClientMeetingWhereInput = { tenantId: auth.tenantId, AND: [meetingScope(v)] };
      const now = new Date();
      const [todayStart, todayEnd] = dayBounds(zone, now, 0);
      const [, tomorrowEnd] = dayBounds(zone, now, 1);
      const w = wallClock(zone, now);
      // Monday-based week and the calendar month, in the organisation's time zone.
      const weekOffset = (w.weekday + 6) % 7;
      const [weekStart] = dayBounds(zone, now, -weekOffset);
      const [, weekEnd] = dayBounds(zone, now, 6 - weekOffset);
      const monthStart = zonedInstant(zone, w.year, w.month, 1, 0);
      const monthEnd = zonedInstant(zone, w.month === 12 ? w.year + 1 : w.year, w.month === 12 ? 1 : w.month + 1, 1, 0);
      const open = { status: { in: [...OPEN_MEETING_STATUSES] } };
      const live = { status: { notIn: ['CANCELLED', 'REJECTED'] } };
      const count = (where: Prisma.ClientMeetingWhereInput) => tx.clientMeeting.count({ where: { ...scope, ...where } });
      const [today, tomorrow, thisWeek, thisMonth, upcoming, completed, cancelled, pending, followUps, next, todayRows] = await Promise.all([
        count({ ...live, startAt: { gte: todayStart, lt: todayEnd } }),
        count({ ...live, startAt: { gte: todayEnd, lt: tomorrowEnd } }),
        count({ ...live, startAt: { gte: weekStart, lt: weekEnd } }),
        count({ ...live, startAt: { gte: monthStart, lt: monthEnd } }),
        count({ ...open, endAt: { gte: now } }),
        count({ status: 'COMPLETED' }),
        count({ status: 'CANCELLED' }),
        count({ status: 'REQUESTED', endAt: { gte: now } }),
        count({ ...open, meetingType: 'follow_up', endAt: { gte: now } }),
        tx.clientMeeting.findMany({ where: { ...scope, ...open, endAt: { gte: now } }, orderBy: { startAt: 'asc' }, take: 8 }),
        tx.clientMeeting.findMany({ where: { ...scope, startAt: { gte: todayStart, lt: todayEnd } }, orderBy: { startAt: 'asc' }, take: 50 }),
      ]);
      return {
        timeZone: zone,
        counts: { today, tomorrow, thisWeek, thisMonth, upcoming, completed, cancelled, pending, followUps },
        next: await centerRows(tx, auth, v, next),
        today: await centerRows(tx, auth, v, todayRows),
        sampconnect: { connected: sc.connected, error: sc.error },
      };
    });
  }

  /** The SampConnect sync log (ADR 0146). People who do not see everything only see rows of meetings they see. */
  syncLog(auth: AuthContext, q: z.output<typeof meetingSyncLogQuerySchema>): Promise<MeetingSyncLogRow[]> {
    return this.prisma.run(auth, async (tx) => {
      const v = await visibility(tx, auth);
      let ids: string[] | null = null;
      if (q.meetingId) {
        const m = await tx.clientMeeting.findFirst({ where: { tenantId: auth.tenantId, id: q.meetingId, AND: [meetingScope(v)] }, select: { id: true } });
        if (!m) throw notFound();
        ids = [m.id];
      } else if (!v.all) {
        ids = (await tx.clientMeeting.findMany({ where: { tenantId: auth.tenantId, AND: [meetingScope(v)] }, select: { id: true }, orderBy: { updatedAt: 'desc' }, take: 2000 })).map((m) => m.id);
      }
      const rows = await tx.calendarSyncLog.findMany({
        where: { tenantId: auth.tenantId, ...(ids ? { meetingId: { in: ids } } : {}), ...(q.status ? { status: q.status } : {}) },
        orderBy: { createdAt: 'desc' },
        take: q.limit,
      });
      const meetingIds = [...new Set(rows.map((r) => r.meetingId).filter((x): x is string => !!x))];
      const meetings = meetingIds.length
        ? await tx.clientMeeting.findMany({ where: { tenantId: auth.tenantId, id: { in: meetingIds } }, select: { id: true, referenceNo: true, subject: true } })
        : [];
      const byId = new Map(meetings.map((m) => [m.id, m]));
      return rows.map((r) => ({
        id: r.id,
        meetingId: r.meetingId,
        referenceNo: r.meetingId ? (byId.get(r.meetingId)?.referenceNo ?? null) : null,
        subject: r.meetingId ? (byId.get(r.meetingId)?.subject ?? null) : null,
        direction: r.direction as 'IN' | 'OUT',
        action: r.action,
        status: r.status as 'OK' | 'FAILED' | 'SKIPPED',
        message: r.message,
        createdAt: r.createdAt.toISOString(),
      }));
    });
  }

  /** "Sync now": reads busy times again and sends every meeting still waiting or failed (also after the 8 automatic tries). */
  async syncNow(auth: AuthContext): Promise<MeetingSyncResult> {
    const status = await this.calendar.status(auth.tenantId);
    if (!status.connected) return { connected: false, sent: 0, failed: 0, error: null };
    await this.calendar.refresh(auth.tenantId, { force: true });
    const blocks = await this.calendar.syncBlocksNow(auth.tenantId);
    const waiting = await this.prisma.run(auth, async (tx) => {
      const v = await visibility(tx, auth);
      return tx.clientMeeting.findMany({ where: { tenantId: auth.tenantId, syncState: { in: ['PENDING', 'FAILED'] }, AND: [meetingScope(v)] }, select: { id: true }, take: 100 });
    });
    let sent = blocks.sent;
    let failed = blocks.failed;
    for (const m of waiting) {
      if (await this.calendar.send(auth.tenantId, m.id)) sent++;
      else failed++;
    }
    const after = await this.calendar.status(auth.tenantId);
    return { connected: true, sent, failed, error: after.error };
  }

  get(auth: AuthContext, id: string): Promise<MeetingDetail> {
    return this.prisma.run(auth, async (tx) => {
      const v = await visibility(tx, auth);
      const m = await this.visible(tx, auth, v, id);
      const [row] = await centerRows(tx, auth, v, [m]);
      const link = (x: { id: string; referenceNo: string | null; subject: string; status: string; startAt: Date }): MeetingLinkRow => ({
        id: x.id, referenceNo: x.referenceNo, title: x.subject, status: x.status as MeetingLinkRow['status'], startAt: x.startAt.toISOString(),
      });
      const select = { id: true, referenceNo: true, subject: true, status: true, startAt: true } as const;
      const parent = m.parentMeetingId ? await tx.clientMeeting.findFirst({ where: { tenantId: auth.tenantId, id: m.parentMeetingId, AND: [meetingScope(v)] }, select }) : null;
      const children = await tx.clientMeeting.findMany({ where: { tenantId: auth.tenantId, parentMeetingId: m.id, AND: [meetingScope(v)] }, select, orderBy: { startAt: 'asc' }, take: 20 });
      return { ...row!, history: await historyRows(tx, auth.tenantId, m.id), followUpOf: parent ? link(parent) : null, followUps: children.map(link) };
    });
  }

  private async visible(tx: TenantTx, auth: AuthContext, v: Visibility, id: string): Promise<MeetingRecordRow> {
    const m = await tx.clientMeeting.findFirst({ where: { tenantId: auth.tenantId, id, AND: [meetingScope(v)] } });
    if (!m) throw notFound();
    return m;
  }

  private async editable(tx: TenantTx, auth: AuthContext, v: Visibility, id: string): Promise<MeetingRecordRow> {
    const m = await this.visible(tx, auth, v, id);
    if (!canEditMeeting(auth, v, m)) throw new ForbiddenException({ code: 'ACTION_NOT_GRANTED', message: 'Only the organiser, the team of the meeting or a manager can change it.' });
    return m;
  }

  /**
   * What the time clashes with for the organiser and the team: other open meetings they are in, busy times on the
   * company calendar, and events in the person's own connected calendar. A warning only: the meeting can still be saved.
   */
  conflicts(auth: AuthContext, q: z.output<typeof meetingConflictQuerySchema>): Promise<MeetingConflict[]> {
    return this.prisma.run(auth, async (tx) => {
      const start = new Date(q.startAt);
      const end = new Date(q.endAt);
      const people = [...new Set([q.ownerId ?? auth.userId, ...q.teamUserIds])];
      const named = await tx.user.findMany({ where: { id: { in: people } }, select: { id: true, name: true } });
      const nameOf = new Map(named.map((u) => [u.id, u.name]));
      const [meetings, blocks, own] = await Promise.all([
        tx.clientMeeting.findMany({
          where: {
            tenantId: auth.tenantId,
            status: { in: [...OPEN_MEETING_STATUSES] },
            startAt: { lt: end },
            endAt: { gt: start },
            ...(q.excludeId ? { id: { not: q.excludeId } } : {}),
            OR: [{ ownerId: { in: people } }, { assignedUserIds: { hasSome: people } }],
          },
          take: 20,
        }),
        tx.clientCalendarBlock.findMany({ where: { tenantId: auth.tenantId, startAt: { lt: end }, endAt: { gt: start }, OR: [{ userId: null }, { userId: { in: people } }] }, take: 20 }),
        tx.meeting.findMany({ where: { tenantId: auth.tenantId, canceled: false, startsAt: { lt: end }, endsAt: { gt: start }, connection: { userId: auth.userId } }, take: 20 }),
      ]);
      return [
        ...meetings.map((m) => ({
          kind: 'meeting' as const,
          id: m.id,
          title: m.subject,
          startAt: m.startAt.toISOString(),
          endAt: m.endAt.toISOString(),
          people: people.filter((p) => m.ownerId === p || m.assignedUserIds.includes(p)).map((p) => nameOf.get(p) ?? ''),
        })),
        ...blocks.map((b) => ({ kind: 'busy' as const, id: b.id, title: b.title ?? (b.source === 'SAMPCONNECT' ? 'Busy in SampConnect' : 'Busy'), startAt: b.startAt.toISOString(), endAt: b.endAt.toISOString(), people: b.userId ? [nameOf.get(b.userId) ?? ''] : [] })),
        ...own.map((e) => ({ kind: 'calendar' as const, id: e.id, title: e.title, startAt: e.startsAt.toISOString(), endAt: e.endsAt.toISOString(), people: [nameOf.get(auth.userId) ?? ''] })),
      ];
    });
  }

  // ─── Writing ───

  async create(auth: AuthContext, input: z.output<typeof meetingCreateSchema>, meta: RequestMeta): Promise<MeetingDetail> {
    if (!isZoneName(input.timeZone)) throw bad('timeZone', 'Pick a time zone from the list');
    const id = await this.prisma.run(auth, async (tx) => {
      const v = await visibility(tx, auth);
      const refs = await this.checkRefs(tx, auth, v, input);
      const parent = input.followUpOf ? await tx.clientMeeting.findFirst({ where: { tenantId: auth.tenantId, id: input.followUpOf, AND: [meetingScope(v)] } }) : null;
      if (input.followUpOf && !parent) throw bad('followUpOf', 'The meeting to follow up was not found');
      const participants = await this.people(tx, auth, refs.companyId, input.participants, input.saveNewPeople);
      const ownerId = input.ownerId ?? auth.userId;
      const team = [...new Set(input.teamUserIds.filter((u) => u !== ownerId))];
      const row = await tx.clientMeeting.create({
        data: {
          tenantId: auth.tenantId,
          accountId: refs.accountId,
          companyId: refs.companyId,
          origin: 'MEETINGS',
          referenceNo: await nextReference(tx, auth.tenantId),
          type: CLIENT_TYPE_OF_KIND[input.meetingType],
          meetingType: input.meetingType,
          subject: input.title,
          description: input.description,
          agenda: input.agenda,
          internalNotes: input.internalNotes,
          startAt: new Date(input.startAt),
          endAt: new Date(input.endAt),
          clientTimeZone: input.timeZone,
          status: 'SCHEDULED',
          ownerId,
          createdById: auth.userId,
          assignedUserIds: [ownerId, ...team],
          participants: participants.list as unknown as Prisma.InputJsonValue,
          contactIds: participants.contactIds,
          parentMeetingId: parent?.id ?? null,
          platform: input.platform,
          platformName: input.platform === 'EXTERNAL' ? input.platformName : null,
          media: input.media === 'audio' ? 'audio' : null,
          meetingLink: input.meetingLink,
          reminded: [],
          decidedById: auth.userId,
          decidedAt: new Date(),
        },
      });
      await meetingEvent(tx, auth.tenantId, row.id, {
        kind: 'created',
        source: 'meetings',
        actorUserId: auth.userId,
        summary: `Scheduled for ${whenIn(row.startAt, row.clientTimeZone)} (${row.clientTimeZone})`,
        detail: { startAt: row.startAt.toISOString(), endAt: row.endAt.toISOString(), platform: input.platform, ...(parent ? { followUpOf: parent.id } : {}) },
      });
      if (parent) {
        await meetingEvent(tx, auth.tenantId, parent.id, {
          kind: 'follow_up_booked',
          source: 'meetings',
          actorUserId: auth.userId,
          summary: `Follow-up ${row.referenceNo ?? ''} booked for ${whenIn(row.startAt, row.clientTimeZone)} (${row.clientTimeZone})`.replace('  ', ' '),
          detail: { meetingId: row.id },
        });
      }
      await this.calendar.markPending(tx, auth.tenantId, row.id);
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'meeting.created', entityType: 'client_meeting', entityId: row.id, metadata: { companyId: row.companyId, startAt: row.startAt.toISOString() }, meta });
      await this.tellTeam(tx, auth, row, [...row.assignedUserIds], `You are in a meeting: ${row.subject}, ${whenIn(row.startAt, row.clientTimeZone)}`, 'meeting.scheduled');
      return row.id;
    });
    this.calendar.sendSoon(auth.tenantId, id);
    return this.get(auth, id);
  }

  async update(auth: AuthContext, id: string, input: z.output<typeof meetingUpdateSchema>, meta: RequestMeta): Promise<MeetingDetail> {
    if (input.timeZone && !isZoneName(input.timeZone)) throw bad('timeZone', 'Pick a time zone from the list');
    let send = false;
    await this.prisma.run(auth, async (tx) => {
      const v = await visibility(tx, auth);
      const m = await this.editable(tx, auth, v, id);
      const data: Prisma.ClientMeetingUpdateInput = {};
      const changed: string[] = [];
      const companyId = input.companyId !== undefined ? input.companyId : m.companyId;
      if (input.companyId !== undefined || input.accountId !== undefined) {
        const refs = await this.checkRefs(tx, auth, v, { companyId, accountId: input.accountId !== undefined ? input.accountId : m.accountId });
        if (refs.companyId !== m.companyId) {
        data.companyId = refs.companyId;
        changed.push('company');
      }
        if (refs.accountId !== m.accountId) {
        data.accountId = refs.accountId;
        changed.push('client workspace');
      }
      }
      if (input.title !== undefined && input.title !== m.subject) {
        data.subject = input.title;
        changed.push('title');
      }
      if (input.meetingType !== undefined && input.meetingType !== m.meetingType) {
        data.meetingType = input.meetingType;
        data.type = CLIENT_TYPE_OF_KIND[input.meetingType];
        changed.push('type');
      }
      if (input.timeZone !== undefined && input.timeZone !== m.clientTimeZone) {
        data.clientTimeZone = input.timeZone;
        changed.push('time zone');
      }
      if (input.agenda !== undefined && input.agenda !== m.agenda) {
        data.agenda = input.agenda;
        changed.push('agenda');
      }
      if (input.description !== undefined && input.description !== m.description) {
        data.description = input.description;
        changed.push('description');
      }
      if (input.internalNotes !== undefined && input.internalNotes !== m.internalNotes) {
        data.internalNotes = input.internalNotes;
        changed.push('internal notes');
      }
      if (input.platform !== undefined && input.platform !== m.platform) {
        data.platform = input.platform;
        changed.push('platform');
      }
      if (input.platformName !== undefined && input.platformName !== m.platformName) {
        data.platformName = input.platformName;
        changed.push('platform');
      }
      if (input.media !== undefined && (input.media === 'audio' ? 'audio' : null) !== m.media) {
        data.media = input.media === 'audio' ? 'audio' : null;
        changed.push(input.media === 'audio' ? 'audio only' : 'video');
      }
      if (input.meetingLink !== undefined && input.meetingLink !== m.meetingLink) {
        data.meetingLink = input.meetingLink;
        changed.push('meeting link');
      }
      const ownerId = input.ownerId !== undefined ? (input.ownerId ?? m.ownerId ?? auth.userId) : m.ownerId;
      let added: string[] = [];
      if (input.ownerId !== undefined || input.teamUserIds !== undefined) {
        const team = input.teamUserIds ?? m.assignedUserIds;
        const ids = [...new Set([ownerId, ...team].filter((u): u is string => !!u))];
        await this.activeMembers(tx, auth.tenantId, ids);
        if (ownerId !== m.ownerId) {
        data.ownerId = ownerId;
        changed.push('organiser');
      }
        if (ids.join() !== m.assignedUserIds.join()) {
          data.assignedUserIds = ids;
          added = ids.filter((u) => !m.assignedUserIds.includes(u));
          changed.push('team');
        }
      }
      if (input.participants !== undefined) {
        const p = await this.people(tx, auth, companyId, input.participants, input.saveNewPeople ?? true);
        data.participants = p.list as unknown as Prisma.InputJsonValue;
        data.contactIds = p.contactIds;
        changed.push('participants');
      }
      if (!changed.length) return;
      const next = await tx.clientMeeting.update({ where: { id: m.id }, data });
      const unique = [...new Set(changed)];
      await meetingEvent(tx, auth.tenantId, m.id, { kind: 'updated', source: 'meetings', actorUserId: auth.userId, summary: `Changed ${unique.join(', ')}`, detail: { fields: unique } });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'meeting.updated', entityType: 'client_meeting', entityId: m.id, metadata: { fields: unique }, meta });
      // What SampConnect holds: title, description, people, link. Internal notes and agenda-only edits stay here.
      if (unique.some((f) => ['title', 'type', 'description', 'meeting link', 'participants', 'team', 'organiser', 'company', 'client workspace', 'time zone'].includes(f)) && isOpenMeeting(next.status)) {
        await this.calendar.markPending(tx, auth.tenantId, m.id);
        send = true;
      }
      if (added.length) await this.tellTeam(tx, auth, next, added, `You were added to a meeting: ${next.subject}, ${whenIn(next.startAt, next.clientTimeZone)}`, 'meeting.scheduled');
    });
    if (send) this.calendar.sendSoon(auth.tenantId, id);
    return this.get(auth, id);
  }

  async reschedule(auth: AuthContext, id: string, input: z.output<typeof meetingRescheduleSchema>, meta: RequestMeta): Promise<MeetingDetail> {
    const out = await this.prisma.run(auth, async (tx) => {
      const v = await visibility(tx, auth);
      const m = await this.editable(tx, auth, v, id);
      if (!isOpenMeeting(m.status)) throw new ConflictException({ code: 'NOT_OPEN', message: 'Only a meeting that is still to happen can be moved.' });
      const startAt = new Date(input.startAt);
      const endAt = new Date(input.endAt);
      if (startAt.getTime() === m.startAt.getTime() && endAt.getTime() === m.endAt.getTime()) return null;
      const next = await tx.clientMeeting.update({
        where: { id: m.id },
        data: { startAt, endAt, status: m.status === 'REQUESTED' ? 'REQUESTED' : 'RESCHEDULED', reminded: [] },
      });
      await meetingEvent(tx, auth.tenantId, m.id, {
        kind: 'rescheduled',
        source: 'meetings',
        actorUserId: auth.userId,
        summary: `Moved from ${whenIn(m.startAt, m.clientTimeZone)} to ${whenIn(startAt, m.clientTimeZone)}${input.reason ? `: ${input.reason}` : ''}`,
        detail: { from: { startAt: m.startAt.toISOString(), endAt: m.endAt.toISOString() }, to: { startAt: input.startAt, endAt: input.endAt }, reason: input.reason },
      });
      await this.calendar.markPending(tx, auth.tenantId, m.id);
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'meeting.rescheduled', entityType: 'client_meeting', entityId: m.id, metadata: { from: m.startAt.toISOString(), to: input.startAt }, meta });
      await this.tellTeam(tx, auth, next, next.assignedUserIds, `Meeting moved: ${next.subject}, now ${whenIn(startAt, next.clientTimeZone)}`, 'meeting.rescheduled');
      return { next, client: await this.clientOf(tx, next) };
    });
    if (out) {
      this.calendar.sendSoon(auth.tenantId, id);
      if (out.client?.email) {
        void this.notifier.email(auth.tenantId, [out.client.email], {
          title: `Meeting moved: ${out.next.subject}, ${whenIn(out.next.startAt, out.next.clientTimeZone)}`,
          body: [input.reason ?? '', out.next.meetingLink ? `Join: ${out.next.meetingLink}` : ''].filter(Boolean).join('\n\n') || null,
          link: '/client-workspace',
          ics: meetingIcs(out.next, out.client.org, 2),
        });
      }
    }
    return this.get(auth, id);
  }

  async setStatus(auth: AuthContext, id: string, input: z.output<typeof meetingStatusSchema>, meta: RequestMeta): Promise<MeetingDetail> {
    const out = await this.prisma.run(auth, async (tx) => {
      const v = await visibility(tx, auth);
      const m = await this.editable(tx, auth, v, id);
      if (!isOpenMeeting(m.status)) throw new ConflictException({ code: 'NOT_OPEN', message: 'This meeting is already closed.' });
      if (input.status === 'CONFIRMED' && m.status === 'CONFIRMED') return null;
      const next = await tx.clientMeeting.update({
        where: { id: m.id },
        data: { status: input.status, decidedById: auth.userId, decidedAt: new Date(), ...(input.status === 'CANCELLED' ? { cancelledBy: 'team' } : {}) },
      });
      const label = input.status === 'CONFIRMED' ? 'Confirmed' : input.status === 'COMPLETED' ? 'Marked as held' : 'Cancelled';
      await meetingEvent(tx, auth.tenantId, m.id, { kind: 'status', source: 'meetings', actorUserId: auth.userId, summary: `${label}${input.reason ? `: ${input.reason}` : ''}`, detail: { from: m.status, to: input.status } });
      if (input.status !== 'COMPLETED') await this.calendar.markPending(tx, auth.tenantId, m.id);
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: `meeting.${input.status.toLowerCase()}`, entityType: 'client_meeting', entityId: m.id, metadata: { from: m.status }, meta });
      if (input.status === 'CANCELLED') await this.tellTeam(tx, auth, next, next.assignedUserIds, `Meeting cancelled: ${next.subject}`, 'meeting.cancelled');
      return { next, client: input.status === 'COMPLETED' ? null : await this.clientOf(tx, next) };
    });
    if (out && input.status !== 'COMPLETED') {
      this.calendar.sendSoon(auth.tenantId, id);
      if (out.client?.email) {
        void this.notifier.email(auth.tenantId, [out.client.email], {
          title: `${input.status === 'CANCELLED' ? 'Meeting cancelled' : 'Meeting confirmed'}: ${out.next.subject}`,
          body: [input.reason ?? '', input.status === 'CONFIRMED' && out.next.meetingLink ? `Join: ${out.next.meetingLink}` : ''].filter(Boolean).join('\n\n') || null,
          link: '/client-workspace',
          ics: meetingIcs(out.next, out.client.org, input.status === 'CONFIRMED' ? 1 : 2),
        });
      }
    }
    return this.get(auth, id);
  }

  // ─── Helpers ───

  private async activeMembers(tx: TenantTx, tenantId: string, ids: string[]): Promise<void> {
    if (!ids.length) return;
    const found = await tx.membership.count({ where: { tenantId, status: 'ACTIVE', userId: { in: ids } } });
    if (found !== ids.length) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Team member not found.' });
  }

  /** The company must be one the caller sees; the client login must belong to that company (when it is linked to one). */
  private async checkRefs(tx: TenantTx, auth: AuthContext, v: Visibility, input: { companyId: string | null; accountId: string | null; ownerId?: string | null; teamUserIds?: string[] }): Promise<{ companyId: string | null; accountId: string | null }> {
    let companyId = input.companyId;
    if (companyId) {
      const c = await tx.company.findFirst({ where: { id: companyId, tenantId: auth.tenantId, deletedAt: null, ...companyScope(v) }, select: { id: true } });
      if (!c) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Company not found.' });
    }
    if (input.accountId) {
      const a = await tx.clientAccount.findFirst({ where: { id: input.accountId, tenantId: auth.tenantId }, select: { id: true, companyId: true } });
      if (!a) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Client login not found.' });
      if (companyId && a.companyId && a.companyId !== companyId) throw bad('accountId', 'This client login belongs to another company');
      companyId = companyId ?? a.companyId ?? null;
    }
    const people = [input.ownerId, ...(input.teamUserIds ?? [])].filter((u): u is string => !!u);
    await this.activeMembers(tx, auth.tenantId, [...new Set(people)]);
    return { companyId, accountId: input.accountId };
  }

  /**
   * Participants: CRM employees must be of this organisation; a new person with an email is linked to an existing
   * employee with that email, or saved as an employee of the company when asked (and allowed).
   */
  private async people(tx: TenantTx, auth: AuthContext, companyId: string | null, input: MeetingParticipant[], save: boolean): Promise<{ list: MeetingParticipant[]; contactIds: string[] }> {
    const list: MeetingParticipant[] = [];
    const seen = new Set<string>();
    const mayWrite = auth.permissions.includes('contacts:write');
    for (const p of input) {
      const key = p.email ?? `name:${p.name.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      let contactId = p.contactId;
      if (contactId) {
        const c = await tx.contact.findFirst({ where: { id: contactId, tenantId: auth.tenantId, deletedAt: null }, select: { id: true } });
        if (!c) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Employee not found.' });
      } else if (p.email && p.role !== 'internal') {
        const existing = await tx.contact.findFirst({ where: { tenantId: auth.tenantId, deletedAt: null, email: { equals: p.email, mode: 'insensitive' }, ...(companyId ? { companyId } : {}) }, select: { id: true } });
        if (existing) contactId = existing.id;
        else if (save && companyId && mayWrite) {
          const [first, ...rest] = p.name.trim().split(/\s+/);
          const c = await tx.contact.create({
            data: { tenantId: auth.tenantId, companyId, firstName: first!, lastName: rest.join(' ') || null, email: p.email, phone: p.phone, jobTitle: p.designation, ownerId: auth.userId },
            select: { id: true },
          });
          contactId = c.id;
        }
      }
      list.push({ ...p, contactId: contactId ?? null });
    }
    return { list, contactIds: [...new Set(list.map((p) => p.contactId).filter((v): v is string => !!v))] };
  }

  private async clientOf(tx: TenantTx, m: MeetingRecordRow): Promise<{ email: string | null; org: string } | null> {
    if (!m.accountId) return null;
    const [a, org] = await Promise.all([
      tx.clientAccount.findFirst({ where: { tenantId: m.tenantId, id: m.accountId, status: 'ACTIVE' }, select: { email: true } }),
      tx.tenant.findUnique({ where: { id: m.tenantId }, select: { name: true } }),
    ]);
    return a ? { email: a.email, org: org?.name ?? 'SampForce' } : null;
  }

  private async tellTeam(tx: TenantTx, auth: AuthContext, m: MeetingRecordRow, userIds: string[], title: string, type: string): Promise<void> {
    const to = userIds.filter((u) => u !== auth.userId);
    if (!to.length) return;
    await this.notifications.send(tx, auth.tenantId, to, {
      type,
      title,
      body: MEETING_KIND_LABELS[(m.meetingType as keyof typeof MEETING_KIND_LABELS) ?? 'other'] ?? null,
      link: `/app/meetings/${m.id}`,
      senderId: auth.userId,
      companyId: m.companyId,
      priority: 'NORMAL',
    });
  }
}

/** Start and end of the day `offset` days from `now`, in a time zone. */
export function dayBounds(zone: string, now: Date, offset: number): [Date, Date] {
  const w = wallClock(zone, new Date(now.getTime() + offset * DAY));
  const start = zonedInstant(zone, w.year, w.month, w.day, 0);
  const noonNext = new Date(zonedInstant(zone, w.year, w.month, w.day, 12 * 60).getTime() + DAY);
  const n = wallClock(zone, noonNext);
  return [start, zonedInstant(zone, n.year, n.month, n.day, 0)];
}
