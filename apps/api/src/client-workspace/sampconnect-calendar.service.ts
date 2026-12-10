import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { OrgIntegration, Prisma, TenantTx } from '@dealflow/database';
import {
  CLIENT_MEETING_TYPE_LABELS,
  type ClientCalendarConnection,
  type ClientMeetingType,
  SAMPCONNECT_CALENDAR_KEY,
  CLIENT_TYPE_OF_KIND,
  isOpenMeeting,
  isZoneName,
  MAX_MEETING_HOURS,
  MEETING_KIND_LABELS,
  type MeetingKind,
  zonedInstant,
} from '@dealflow/types';
import { createHash } from 'node:crypto';
import { meetingEvent, nextReference, whenIn } from '../meeting-center/meeting-shared';
import { z } from 'zod';
import { SECRET_BOX, type SecretBox } from '../common/crypto';
import { API_ENV, type ApiEnv } from '../common/env';
import { PrismaService } from '../common/prisma.service';
import { workspaceFetch } from '../common/trusted-targets';
import { verifySignature } from '../website-enquiries/website-api';
import { ClientNotifier } from './client-notifier.service';
import { settingsOf } from './client-shared';
import { meetingIcs } from './client-meetings';

/**
 * The SampConnect calendar (ADR 0134; contract in docs/integrations/sampconnect-calendar-api.md). Kunal, 2026-12-09:
 * client meetings go to SampForce's own SampConnect, never to Google Calendar. It is a connection of its own that the
 * Super Workspace makes under API & Integrations; the existing SampConnect entry is not touched.
 *
 * - Busy times: read from SampConnect when a client opens the booking page or books (at most once a minute), every few
 *   minutes by the worker, and at once when SampConnect posts calendar.busy.changed. They are kept as SAMPCONNECT
 *   calendar blocks, so slots stay correct with the last busy times read when SampConnect cannot be reached.
 * - Meetings: every client meeting is sent to SampConnect (asked for = tentative, confirmed = confirmed, declined or
 *   cancelled = removed). A send that fails is retried by the worker with a growing wait.
 * - Changes made in SampConnect (moved, cancelled) come back by webhook and update the meeting; the client is told.
 */
export interface SampConnectTarget {
  connectionId: string;
  tenantId: string;
  baseUrl: string;
  apiKey: string;
  calendar: string | null;
  webhookSecret: string | null;
  /** Who emails attendees of meetings booked in SampForce (handover guide 6.1): SampForce unless set to SampConnect. */
  invitations: 'sampforce' | 'sampconnect';
}

const LIVE = ['CONNECTED', 'UNTESTED', 'ERROR'] as const;
const TIMEOUT_MS = 8_000;
/** How long busy times read from SampConnect count as fresh for the booking page. */
const FRESH_MS = 60_000;
/** The worker re-reads busy times this often for every connected organisation. */
export const CALENDAR_REFRESH_MS = 5 * 60_000;
const MAX_ATTEMPTS = 8;
/** SampConnect's limits (handover guide, 2026-12-10). */
const MAX_BLOCK_DAYS = 62;
const MAX_BUSY_DAYS = 398;

const busySchema = z.object({
  busy: z
    .array(
      z.object({
        id: z.string().max(200).optional(),
        start: z.string().datetime({ offset: true }),
        end: z.string().datetime({ offset: true }),
        title: z.string().max(300).optional().nullable(),
        allDay: z.boolean().optional(),
        /** Set on events SampForce itself sent: those are SampForce's own meetings, already counted. */
        sampforceId: z.string().max(100).optional().nullable(),
        /** Set on blocks SampForce itself sent (PUT /v1/calendar/blocks): already counted as SampForce's own. */
        sampforceBlockId: z.string().max(100).optional().nullable(),
        /** With a calendar list of people's emails: whose busy time it is. */
        person: z.string().max(320).optional().nullable(),
      }),
    )
    .max(5_000),
});
const eventAnswerSchema = z
  .object({
    id: z.string().max(200).optional(),
    joinUrl: z.string().url().max(2000).optional().nullable(),
  })
  .passthrough();
const deliverySchema = z.object({
  id: z.string().max(200).optional(),
  event: z.string().max(80),
  data: z.record(z.unknown()).optional(),
});
/**
 * Contract v2 (ADR 0146): a change names the meeting by SampForce's id, by SampConnect's own event id, or both.
 * `revision` is SampConnect's counter for the event; `sampforceRevision` echoes the SampForce revision a change came
 * from, so SampForce can tell its own change coming back from a real one.
 */
const eventStatus = z
  .enum(['tentative', 'confirmed', 'cancelled', 'declined'])
  .transform((v) => (v === 'declined' ? 'cancelled' : v));
const eventChangeSchema = z
  .object({
    sampforceId: z.string().trim().min(1).max(100).optional().nullable(),
    eventId: z.string().trim().min(1).max(200).optional().nullable(),
    start: z.string().datetime({ offset: true }).optional(),
    end: z.string().datetime({ offset: true }).optional(),
    status: eventStatus.optional(),
    joinUrl: z.string().url().max(2000).optional().nullable(),
    title: z.string().trim().max(300).optional().nullable(),
    media: z.enum(['video', 'audio']).optional().nullable(),
    revision: z.number().int().min(0).optional(),
    sampforceRevision: z.number().int().min(0).optional().nullable(),
    changedBy: z.enum(['sampforce', 'sampconnect']).optional(),
  })
  .refine((c) => !!c.sampforceId || !!c.eventId, { message: 'No meeting id' });
const attendeeSchema = z.object({
  name: z.string().trim().max(200).optional().nullable(),
  email: z.string().trim().max(320).optional().nullable(),
  role: z.string().max(40).optional().nullable(),
});
/** calendar.event.created: a meeting made in SampConnect itself. */
const eventCreatedSchema = z.object({
  eventId: z.string().trim().min(1).max(200),
  sampforceId: z.string().trim().min(1).max(100).optional().nullable(),
  title: z.string().trim().min(1).max(300),
  description: z.string().max(5000).optional().nullable(),
  start: z.string().datetime({ offset: true }),
  end: z.string().datetime({ offset: true }),
  timeZone: z.string().max(64).optional().nullable(),
  status: eventStatus.optional(),
  joinUrl: z.string().url().max(2000).optional().nullable(),
  media: z.enum(['video', 'audio']).optional().nullable(),
  attendees: z.array(attendeeSchema).max(100).optional(),
  company: z.object({ name: z.string().max(300).optional().nullable(), domain: z.string().max(253).optional().nullable() }).optional().nullable(),
  revision: z.number().int().min(0).optional(),
});
type SyncLogRow = {
  meetingId?: string | null;
  direction: 'IN' | 'OUT';
  action: string;
  status: 'OK' | 'FAILED' | 'SKIPPED';
  message?: string | null;
  externalEventId?: string | null;
  deliveryId?: string | null;
};
/** Sync log rows are kept this long. */
const LOG_DAYS = 90;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const domainOf = (email: string) => email.split('@')[1]!.toLowerCase();
const bareDomain = (d: string) => d.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0]!;

/** A call to SampConnect that did not work; `status` is SampConnect's HTTP status, when it answered. */
export class CalendarCallError extends Error {
  constructor(
    message: string,
    readonly status: number | null = null,
  ) {
    super(message);
  }
  /** A 400 will not work by trying the same body again (handover guide: "fix the request; don't retry as is"). */
  get final(): boolean {
    return this.status === 400;
  }
}

/** SampConnect's error body: {"error": {"code": "...", "message": "..."}}. */
function errorOf(json: unknown): { code: string | null; message: string | null } {
  const e = (json as { error?: { code?: unknown; message?: unknown } } | null)?.error;
  return {
    code: typeof e?.code === 'string' ? e.code.slice(0, 60) : null,
    message: typeof e?.message === 'string' ? e.message.slice(0, 300) : null,
  };
}
/** SampForce meeting kinds as SampConnect's meeting types (Demo, Discovery, Sales meeting, Follow-up...). */
const SAMPCONNECT_TYPES: Partial<Record<MeetingKind, string>> = {
  discovery: 'Discovery',
  demo: 'Demo',
  follow_up: 'Follow-up',
  business: 'Sales meeting',
  commercial: 'Sales meeting',
  negotiation: 'Sales meeting',
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const hashOf = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 32);


@Injectable()
export class SampConnectCalendar {
  private readonly log = new Logger(SampConnectCalendar.name);
  /** Reads under way per organisation, so a busy booking page shares one call. */
  private readonly reading = new Map<string, Promise<void>>();
  /** Meeting sends under way: a newer change waits for the one being sent, so SampConnect always ends on the latest. */
  private readonly sending = new Map<string, Promise<boolean>>();
  /** Block syncs under way per organisation: one at a time, so a block is never sent twice. */
  private readonly blockRuns = new Map<string, Promise<{ sent: number; failed: number }>>();
  private lastPrune = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifier: ClientNotifier,
    @Inject(SECRET_BOX) private readonly box: SecretBox,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  private toTarget(
    row: Pick<OrgIntegration, 'id' | 'tenantId' | 'config' | 'credentialsEncrypted'>,
  ): SampConnectTarget | null {
    const config = (row.config ?? {}) as Record<string, string>;
    let secrets: Record<string, string> = {};
    try {
      secrets = row.credentialsEncrypted
        ? (JSON.parse(this.box.open(row.credentialsEncrypted)) as Record<string, string>)
        : {};
    } catch {
      return null;
    }
    if (!config.base_url || !secrets.api_key) return null;
    return {
      connectionId: row.id,
      tenantId: row.tenantId,
      baseUrl: config.base_url.replace(/\/+$/, ''),
      apiKey: secrets.api_key,
      calendar: config.calendar?.trim() || null,
      webhookSecret: secrets.webhook_secret || null,
      invitations: config.invitations === 'SampConnect' ? 'sampconnect' : 'sampforce',
    };
  }

  async forTenant(tenantId: string): Promise<SampConnectTarget | null> {
    const row = await this.prisma.run({ tenantId }, (tx) =>
      tx.orgIntegration.findFirst({
        where: { tenantId, key: SAMPCONNECT_CALENDAR_KEY, status: { in: [...LIVE] } },
        orderBy: { updatedAt: 'desc' },
      }),
    );
    return row ? this.toTarget(row) : null;
  }

  async byId(connectionId: string): Promise<SampConnectTarget | null> {
    const row = await this.prisma.run({ workerScan: true }, (tx) =>
      tx.orgIntegration.findFirst({
        where: { id: connectionId, key: SAMPCONNECT_CALENDAR_KEY, status: { in: [...LIVE] } },
      }),
    );
    return row ? this.toTarget(row) : null;
  }

  async all(): Promise<SampConnectTarget[]> {
    const rows = await this.prisma.run({ workerScan: true }, (tx) =>
      tx.orgIntegration.findMany({
        where: { key: SAMPCONNECT_CALENDAR_KEY, status: { in: [...LIVE] } },
        orderBy: { updatedAt: 'desc' },
      }),
    );
    const seen = new Set<string>();
    const out: SampConnectTarget[] = [];
    for (const r of rows) {
      if (seen.has(r.tenantId)) continue;
      seen.add(r.tenantId);
      const t = this.toTarget(r);
      if (t) out.push(t);
    }
    return out;
  }

  /** The connection as the team's calendar page shows it. */
  async status(tenantId: string): Promise<ClientCalendarConnection> {
    const target = await this.forTenant(tenantId);
    return this.prisma.run({ tenantId }, async (tx) => {
      const s = await tx.clientWorkspaceSettings.findUnique({
        where: { tenantId },
        select: { calendarSyncedAt: true, calendarSyncError: true },
      });
      const failedMeetings = target
        ? await tx.clientMeeting.count({ where: { tenantId, syncState: 'FAILED' } })
        : 0;
      return {
        connected: !!target,
        connectionId: target?.connectionId ?? null,
        syncedAt: s?.calendarSyncedAt?.toISOString() ?? null,
        error: target ? (s?.calendarSyncError ?? null) : null,
        failedMeetings,
      };
    });
  }

  /**
   * One call to SampConnect. 409 (the same event being changed by another call) is tried again after a second, 429
   * after its Retry-After (at most 10 seconds here; longer waits are left to the worker). SampConnect's error message
   * goes into the error, so the sync log says what to fix.
   */
  async call(
    t: SampConnectTarget,
    method: 'GET' | 'PUT' | 'DELETE',
    path: string,
    body?: unknown,
  ): Promise<{ status: number; json: unknown }> {
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await workspaceFetch(this.env, `${t.baseUrl}${path}`, {
          method,
          headers: {
            authorization: `Bearer ${t.apiKey}`,
            accept: 'application/json',
            ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
          },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch (err) {
        const e = err as { name?: string; message?: string };
        throw new CalendarCallError(
          e?.name === 'TimeoutError' || e?.name === 'AbortError'
            ? `SampConnect did not answer within ${TIMEOUT_MS / 1000} seconds.`
            : `SampConnect could not be reached (${(e?.message ?? 'network error').slice(0, 160)}).`,
        );
      }
      const text = (await res.text().catch(() => '')).slice(0, 2_000_000);
      let json: unknown = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = null;
      }
      if ((res.status === 409 || res.status === 429) && attempt < 2) {
        const after = Number(res.headers.get('retry-after'));
        const wait = res.status === 409 ? 1_000 : Number.isFinite(after) && after > 0 ? after * 1_000 : 2_000;
        if (wait <= 10_000) {
          await sleep(wait);
          continue;
        }
      }
      const e = errorOf(json);
      const said = e.message ? `: ${e.message}` : '.';
      if (res.status === 401 || res.status === 403)
        throw new CalendarCallError(
          `SampConnect refused the key (HTTP ${res.status}${e.code ? ` ${e.code}` : ''}). Create a new key in SampConnect and enter it in the SampConnect calendar connection.`,
          res.status,
        );
      if (res.status === 429)
        throw new CalendarCallError(`SampConnect is busy (HTTP 429, too many calls). SampForce tries again shortly.`, 429);
      if (res.status >= 400 && !(method === 'DELETE' && res.status === 404))
        throw new CalendarCallError(`SampConnect answered HTTP ${res.status}${e.code ? ` ${e.code}` : ''}${said}`, res.status);
      return { status: res.status, json };
    }
  }

  private q(t: SampConnectTarget, extra: Record<string, string> = {}): string {
    const p = new URLSearchParams({
      ...extra,
      ...(t.calendar ? { calendar: t.calendar } : {}),
    }).toString();
    return p ? `?${p}` : '';
  }

  /**
   * Reads SampConnect busy times for the booking window and stores them. With `force` false a read from the last
   * minute is reused. Never throws: a failed read is kept on the settings and slots use the busy times read before.
   */
  async refresh(tenantId: string, opts: { force?: boolean } = {}): Promise<void> {
    const target = await this.forTenant(tenantId);
    if (!target) return;
    if (!opts.force) {
      const s = await this.prisma.run({ tenantId }, (tx) =>
        tx.clientWorkspaceSettings.findUnique({
          where: { tenantId },
          select: { calendarSyncedAt: true, calendarSyncError: true, updatedAt: true },
        }),
      );
      const last = Math.max(
        s?.calendarSyncedAt?.getTime() ?? 0,
        s?.calendarSyncError ? (s.updatedAt?.getTime() ?? 0) : 0,
      );
      if (Date.now() - last < FRESH_MS) return;
    }
    const running = this.reading.get(tenantId);
    if (running) return running;
    const p = this.read(target).finally(() => this.reading.delete(tenantId));
    this.reading.set(tenantId, p);
    return p;
  }

  private async read(t: SampConnectTarget): Promise<void> {
    const tenantId = t.tenantId;
    const { availability } = await this.prisma.run({ tenantId }, (tx) => settingsOf(tx, tenantId));
    const from = new Date(Date.now() - 86_400_000);
    const to = new Date(Date.now() + Math.min(availability.daysAhead + 2, MAX_BUSY_DAYS) * 86_400_000);
    try {
      const { json } = await this.call(
        t,
        'GET',
        `/v1/calendar/busy${this.q(t, { from: from.toISOString(), to: to.toISOString() })}`,
      );
      const parsed = busySchema.safeParse(json);
      if (!parsed.success)
        throw new CalendarCallError('SampConnect answered, but not with a list of busy times.');
      // Meetings made in SampConnect and taken in as SampForce meetings (v2) are already counted as meetings.
      const imported = new Set(
        (
          await this.prisma.run({ tenantId }, (tx) =>
            tx.clientMeeting.findMany({
              where: { tenantId, externalEventId: { not: null }, endAt: { gte: from } },
              select: { externalEventId: true },
            }),
          )
        ).map((m) => m.externalEventId!),
      );
      // SampForce's own meetings (sampforceId) and blocks (sampforceBlockId) are already counted in SampForce.
      const persons = [...new Set(parsed.data.busy.map((b) => b.person?.trim().toLowerCase()).filter((x): x is string => !!x && EMAIL_RE.test(x)))];
      const people = persons.length
        ? await this.prisma.run({ tenantId }, (tx) =>
            tx.membership.findMany({ where: { tenantId, status: 'ACTIVE', user: { email: { in: persons } } }, select: { userId: true, user: { select: { email: true } } } }),
          )
        : [];
      const userOf = new Map(people.map((p) => [p.user.email.toLowerCase(), p.userId]));
      const rows = parsed.data.busy
        .filter((b) => !b.sampforceId && !b.sampforceBlockId && !(b.id && imported.has(b.id)))
        .map((b) => ({ start: new Date(b.start), end: new Date(b.end), b }))
        .filter((x) => x.end > x.start);
      await this.prisma.run({ tenantId }, async (tx) => {
        await tx.clientCalendarBlock.deleteMany({ where: { tenantId, source: 'SAMPCONNECT' } });
        if (rows.length) {
          await tx.clientCalendarBlock.createMany({
            data: rows.map(({ start, end, b }) => ({
              tenantId,
              source: 'SAMPCONNECT',
              title: b.title?.trim() || null,
              startAt: start,
              endAt: end,
              allDay: b.allDay ?? false,
              userId: (b.person && userOf.get(b.person.trim().toLowerCase())) || null,
              externalId: b.id ?? null,
            })),
          });
        }
        await tx.clientWorkspaceSettings.upsert({
          where: { tenantId },
          create: { tenantId, calendarSyncedAt: new Date(), calendarSyncError: null },
          update: { calendarSyncedAt: new Date(), calendarSyncError: null },
        });
        await tx.orgIntegration.update({
          where: { id: t.connectionId },
          data: { lastUsedAt: new Date() },
        });
      });
    } catch (err) {
      const message =
        err instanceof CalendarCallError ? err.message : 'Reading the SampConnect calendar failed.';
      if (!(err instanceof CalendarCallError))
        this.log.warn(
          { err: (err as Error).message, tenantId },
          'sampconnect calendar read failed',
        );
      await this.prisma
        .run({ tenantId }, (tx) =>
          tx.clientWorkspaceSettings.upsert({
            where: { tenantId },
            create: { tenantId, calendarSyncError: message },
            update: { calendarSyncError: message },
          }),
        )
        .catch(() => undefined);
    }
  }

  /** Marks a meeting's change to be sent (in the caller's transaction) when a calendar is connected. */
  async markPending(tx: TenantTx, tenantId: string, meetingId: string): Promise<void> {
    const connected = await tx.orgIntegration.count({
      where: { tenantId, key: SAMPCONNECT_CALENDAR_KEY, status: { in: [...LIVE] } },
    });
    if (connected)
      await tx.clientMeeting.update({
        where: { id: meetingId },
        data: { syncState: 'PENDING', syncAttempts: 0, syncError: null, syncRevision: { increment: 1 } },
      });
  }

  /** One sync log row (ADR 0146). Never fails the caller. */
  async logSync(tenantId: string, row: SyncLogRow, tx?: TenantTx): Promise<void> {
    const data = { tenantId, ...row, message: row.message?.slice(0, 500) ?? null };
    try {
      if (tx) await tx.calendarSyncLog.create({ data });
      else await this.prisma.run({ tenantId }, (t) => t.calendarSyncLog.create({ data }));
    } catch (err) {
      this.log.warn({ err: (err as Error).message, tenantId }, 'calendar sync log failed');
    }
  }

  /** Sends a meeting's change after the request's transaction; failures stay FAILED for the worker to retry. */
  sendSoon(tenantId: string, meetingId: string): void {
    void this.send(tenantId, meetingId).catch((err) =>
      this.log.warn({ err: (err as Error).message, meetingId }, 'sampconnect meeting send failed'),
    );
  }

  /** Sends one meeting's current state to SampConnect. Returns true when SampConnect has it. */
  async send(tenantId: string, meetingId: string): Promise<boolean> {
    const before = this.sending.get(meetingId);
    const run = (before ?? Promise.resolve(false))
      .catch(() => false)
      .then(() => this.sendOnce(tenantId, meetingId));
    this.sending.set(meetingId, run);
    try {
      return await run;
    } finally {
      if (this.sending.get(meetingId) === run) this.sending.delete(meetingId);
    }
  }

  private async sendOnce(tenantId: string, meetingId: string): Promise<boolean> {
    const target = await this.forTenant(tenantId);
    if (!target) {
      await this.prisma.run({ tenantId }, (tx) =>
        tx.clientMeeting.updateMany({
          where: { tenantId, id: meetingId, syncState: { in: ['PENDING', 'FAILED'] } },
          data: { syncState: null, syncError: null },
        }),
      );
      return false;
    }
    const m = await this.prisma.run({ tenantId }, async (tx) => {
      const meeting = await tx.clientMeeting.findFirst({ where: { tenantId, id: meetingId } });
      if (!meeting) return null;
      const account = meeting.accountId
        ? await tx.clientAccount.findFirst({
            where: { tenantId, id: meeting.accountId },
            select: { companyName: true, contactName: true, email: true },
          })
        : null;
      const company = meeting.companyId
        ? await tx.company.findFirst({ where: { tenantId, id: meeting.companyId }, select: { name: true, domain: true } })
        : null;
      const people = meeting.assignedUserIds.length
        ? await tx.user.findMany({
            where: { id: { in: meeting.assignedUserIds } },
            select: { id: true, name: true, email: true },
          })
        : [];
      return { meeting, account, people, company, companyName: account?.companyName ?? company?.name ?? null };
    });
    if (!m) return false;
    const { meeting, account, people, company, companyName } = m;
    const live = isOpenMeeting(meeting.status);
    // SampConnect holds meetings of up to 12 hours; a longer one (made before the limit) is not sent, with a clear reason.
    if (live && meeting.endAt.getTime() - meeting.startAt.getTime() > MAX_MEETING_HOURS * 3_600_000) {
      const message = `SampConnect holds meetings of up to ${MAX_MEETING_HOURS} hours. Shorten this meeting to send it.`;
      await this.prisma.run({ tenantId }, (tx) =>
        tx.clientMeeting.update({ where: { id: meeting.id }, data: { syncState: 'FAILED', syncError: message, syncAttempts: MAX_ATTEMPTS } }),
      );
      await this.logSync(tenantId, { meetingId: meeting.id, direction: 'OUT', action: meeting.externalEventId ? 'update' : 'create', status: 'FAILED', message, externalEventId: meeting.externalEventId });
      return false;
    }
    // Handover guide 5.3: organizer = the meeting's owner, team = the other team members, client = everyone else.
    // Internal notes never leave SampForce.
    const owner = people.find((p) => p.id === meeting.ownerId) ?? null;
    const known = new Set(people.map((p) => p.email.toLowerCase()));
    const participants = Array.isArray(meeting.participants) ? (meeting.participants as { name?: string; email?: string | null; role?: string }[]) : [];
    const attendees: { name: string; email: string; role: 'organizer' | 'team' | 'client' }[] = [];
    const add = (name: string, email: string, role: 'organizer' | 'team' | 'client') => {
      const e = email.trim().toLowerCase();
      if (!EMAIL_RE.test(e) || attendees.some((a) => a.email === e)) return;
      attendees.push({ name: name || e, email: e, role });
    };
    if (owner) add(owner.name, owner.email, 'organizer');
    for (const p of people) add(p.name, p.email, 'team');
    if (account?.email) add(account.contactName ?? account.companyName, account.email, 'client');
    for (const p of participants)
      if (p.email && !known.has(p.email.toLowerCase())) add(p.name ?? p.email, p.email, p.role === 'internal' ? 'team' : 'client');
    const fromMeetings = meeting.origin !== 'CLIENT_WORKSPACE';
    const kindLabel =
      (meeting.meetingType ? (SAMPCONNECT_TYPES[meeting.meetingType as MeetingKind] ?? MEETING_KIND_LABELS[meeting.meetingType as MeetingKind]) : null) ??
      CLIENT_MEETING_TYPE_LABELS[meeting.type as ClientMeetingType] ??
      meeting.type;
    let action: string | null = null;
    try {
      let externalId = meeting.externalEventId;
      let joinUrl: string | null = null;
      action = live ? (meeting.externalEventId ? 'update' : 'create') : 'delete';
      if (!live && !meeting.externalEventId && !meeting.syncState) action = null;
      if (live) {
        const { json } = await this.call(
          target,
          'PUT',
          `/v1/calendar/events/${encodeURIComponent(meeting.id)}${this.q(target)}`,
          {
            ...(target.calendar ? { calendar: target.calendar } : {}),
            title: meeting.subject,
            description: [
              meeting.description ?? '',
              meeting.agenda ? `Agenda:\n${meeting.agenda}` : '',
              meeting.preferredContact ? `Asked to meet: ${meeting.preferredContact}` : '',
            ]
              .filter(Boolean)
              .join('\n\n'),
            start: meeting.startAt.toISOString(),
            end: meeting.endAt.toISOString(),
            timeZone: meeting.clientTimeZone,
            status: meeting.status === 'REQUESTED' ? 'tentative' : 'confirmed',
            attendees,
            link: this.notifier.absolute(fromMeetings ? `/app/meetings/${meeting.id}` : `/app/client-workspace?tab=meetings&meeting=${meeting.id}`),
            ...(meeting.referenceNo ? { mtgRef: meeting.referenceNo } : {}),
            ...(companyName ? { company: { name: companyName, ...(company?.domain ? { domain: company.domain } : {}) } } : {}),
            type: kindLabel,
            // A SampConnect room needs no place; another platform or a link the team typed is shown as the place.
            location:
              meeting.platform === 'SAMPCONNECT' ? '' : [meeting.platformName, meeting.meetingLink].filter(Boolean).join(' · '),
            media: meeting.media === 'audio' ? 'audio' : 'video',
            revision: meeting.syncRevision,
            ...(meeting.externalEventId ? { eventId: meeting.externalEventId } : {}),
          },
        );
        const answer = eventAnswerSchema.safeParse(json);
        if (answer.success) {
          externalId = answer.data.id ?? externalId ?? meeting.id;
          joinUrl = answer.data.joinUrl ?? null;
        }
      } else if (meeting.externalEventId || meeting.syncState) {
        await this.call(
          target,
          'DELETE',
          `/v1/calendar/events/${encodeURIComponent(meeting.id)}${this.q(target, meeting.externalEventId ? { eventId: meeting.externalEventId } : {})}`,
        );
      }
      // The SampConnect room's join link: a meeting on SampConnect follows it; an external one keeps its own link.
      const link = joinUrl && (meeting.platform === 'SAMPCONNECT' || !meeting.meetingLink) ? joinUrl : meeting.meetingLink;
      const saved = await this.prisma.run({ tenantId }, (tx) =>
        tx.clientMeeting.update({
          where: { id: meeting.id },
          data: {
            syncState: 'SYNCED',
            syncError: null,
            syncedAt: new Date(),
            syncAttempts: 0,
            externalEventId: live ? externalId : null,
            ...(link !== meeting.meetingLink ? { meetingLink: link } : {}),
          },
        }),
      );
      if (action)
        await this.logSync(tenantId, {
          meetingId: meeting.id,
          direction: 'OUT',
          action,
          status: 'OK',
          message: action === 'delete' ? 'Removed from SampConnect' : `Sent to SampConnect (revision ${meeting.syncRevision})`,
          externalEventId: live ? externalId : meeting.externalEventId,
        });
      await this.invite(target, saved, attendees, companyName);
      return true;
    } catch (err) {
      const message =
        err instanceof CalendarCallError
          ? err.message
          : 'Sending the meeting to SampConnect failed.';
      const final = err instanceof CalendarCallError && err.final;
      await this.prisma.run({ tenantId }, (tx) =>
        tx.clientMeeting.update({
          where: { id: meeting.id },
          data: { syncState: 'FAILED', syncError: message, syncAttempts: final ? MAX_ATTEMPTS : { increment: 1 } },
        }),
      );
      await this.logSync(tenantId, {
        meetingId: meeting.id,
        direction: 'OUT',
        action: action ?? (live ? 'update' : 'delete'),
        status: 'FAILED',
        message: final ? `${message} Not tried again until it is changed or Sync now is pressed.` : `${message} (try ${meeting.syncAttempts + 1} of ${MAX_ATTEMPTS})`,
        externalEventId: meeting.externalEventId,
      });
      return false;
    }
  }

  /**
   * Invitations for a meeting booked in SampForce (handover guide 6.1, decided by Kunal): SampForce emails the calendar
   * invitation, with SampConnect's join link, to the client-side attendees, and an update when the time, title or
   * link changes, and a cancellation when it is cancelled. Not when the connection says SampConnect emails attendees,
   * and never for meetings made in SampConnect (SampConnect sends those). Client Workspace bookings keep their own
   * emails to the client login. Runs after SampConnect took the change, so the join link is in the invitation.
   */
  private async invite(
    t: SampConnectTarget,
    m: { id: string; tenantId: string; origin: string; subject: string; description: string | null; agenda: string | null; startAt: Date; endAt: Date; meetingLink: string | null; status: string; referenceNo: string | null; clientTimeZone: string; inviteHash: string | null; inviteSequence: number },
    attendees: { name: string; email: string; role: string }[],
    companyName: string | null,
  ): Promise<void> {
    if (t.invitations !== 'sampforce' || m.origin !== 'MEETINGS') return;
    const to = attendees.filter((a) => a.role === 'client').map((a) => a.email);
    const live = isOpenMeeting(m.status);
    if (!live && !m.inviteHash) return;
    if (live && !to.length) return;
    const hash = live ? hashOf([m.subject, m.startAt.toISOString(), m.endAt.toISOString(), m.meetingLink, [...to].sort()]) : 'cancelled';
    if (hash === m.inviteHash) return;
    const tenantId = m.tenantId;
    const org = (await this.prisma.run({ tenantId }, (tx) => tx.tenant.findFirst({ where: { id: tenantId }, select: { name: true } })))?.name ?? 'SampForce';
    const sequence = m.inviteHash ? m.inviteSequence + 1 : 0;
    const when = whenIn(m.startAt, m.clientTimeZone);
    const subject = !live
      ? `Cancelled: ${m.subject}, ${when}`
      : m.inviteHash
        ? `Updated invitation: ${m.subject}, ${when} (${m.clientTimeZone})`
        : `Invitation: ${m.subject}, ${when} (${m.clientTimeZone})`;
    const text = [
      live ? `${org} invites you to ${m.subject}${companyName ? ` (${companyName})` : ''}.` : `${org} cancelled ${m.subject}.`,
      `When: ${when} (${m.clientTimeZone})`,
      live && m.meetingLink ? `Join: ${m.meetingLink}` : '',
      live && m.agenda ? `Agenda:\n${m.agenda}` : '',
      m.referenceNo ? `Reference: ${m.referenceNo}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');
    const ics = meetingIcs({ id: m.id, subject: m.subject, description: m.agenda ?? m.description, startAt: m.startAt, endAt: m.endAt, meetingLink: m.meetingLink, status: live ? m.status : 'CANCELLED' }, org, sequence);
    const out = await this.notifier.invite(tenantId, to, { subject, text, ics, cancel: !live });
    if (out.sent.length)
      await this.prisma.run({ tenantId }, async (tx) => {
        await tx.clientMeeting.update({ where: { id: m.id }, data: { inviteHash: hash, inviteSequence: sequence } });
        await meetingEvent(tx, tenantId, m.id, {
          kind: 'invitation',
          source: 'system',
          summary: `${!live ? 'Cancellation' : m.inviteHash ? 'Updated invitation' : 'Invitation'} emailed to ${out.sent.join(', ')}`,
          detail: { sequence, joinLink: !!m.meetingLink },
        });
      });
    if (out.error)
      await this.logSync(tenantId, { meetingId: m.id, direction: 'OUT', action: 'invitation', status: 'FAILED', message: `Invitation not sent to ${to.length - out.sent.length} of ${to.length}: ${out.error}` });
  }

  // ───── Blocked time (handover guide 5.3 "Block time") ─────

  /** What SampConnect should hold: marked busy time and the booking settings' blocked dates, from now on. */
  private async wantedBlocks(tx: TenantTx, tenantId: string): Promise<Map<string, { endAt: Date; payload: { start: string; end: string; title: string; allDay: boolean; person: string } }>> {
    const now = new Date();
    const out = new Map<string, { endAt: Date; payload: { start: string; end: string; title: string; allDay: boolean; person: string } }>();
    const manual = await tx.clientCalendarBlock.findMany({ where: { tenantId, source: 'MANUAL', endAt: { gt: now } }, take: 2000, orderBy: { startAt: 'asc' } });
    const users = await tx.user.findMany({ where: { id: { in: [...new Set(manual.map((b) => b.userId).filter((x): x is string => !!x))] } }, select: { id: true, email: true } });
    const email = new Map(users.map((u) => [u.id, u.email]));
    for (const b of manual)
      out.set(`blk_${b.id}`, {
        endAt: b.endAt,
        payload: { start: b.startAt.toISOString(), end: b.endAt.toISOString(), title: b.title?.trim() || 'Busy', allDay: b.allDay, person: (b.userId && email.get(b.userId)) || '' },
      });
    const { availability: a } = await settingsOf(tx, tenantId);
    for (const day of a.blockedDates) {
      const [y, mo, d] = day.split('-').map(Number) as [number, number, number];
      const next = new Date(Date.UTC(y, mo - 1, d + 1));
      const start = zonedInstant(a.timeZone, y, mo, d, 0);
      const end = zonedInstant(a.timeZone, next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), 0);
      if (end <= now) continue;
      out.set(`day_${day}`, { endAt: end, payload: { start: start.toISOString(), end: end.toISOString(), title: 'Blocked day', allDay: true, person: '' } });
    }
    return out;
  }

  /**
   * Brings SampConnect's copy of SampForce's blocked time up to date: new and changed blocks are PUT, removed ones
   * DELETEd, unchanged ones left alone. Safe to call often; never throws.
   */
  async syncBlocks(tenantId: string): Promise<{ sent: number; failed: number }> {
    const before = this.blockRuns.get(tenantId);
    const run = (before ?? Promise.resolve({ sent: 0, failed: 0 }))
      .catch(() => ({ sent: 0, failed: 0 }))
      .then(() => this.syncBlocksOnce(tenantId));
    this.blockRuns.set(tenantId, run);
    try {
      return await run;
    } finally {
      if (this.blockRuns.get(tenantId) === run) this.blockRuns.delete(tenantId);
    }
  }

  private async syncBlocksOnce(tenantId: string): Promise<{ sent: number; failed: number }> {
    const target = await this.forTenant(tenantId);
    if (!target) return { sent: 0, failed: 0 };
    try {
      await this.prisma.run({ tenantId }, async (tx) => {
        const wanted = await this.wantedBlocks(tx, tenantId);
        const have = await tx.calendarBlockPush.findMany({ where: { tenantId } });
        const now = Date.now();
        for (const [blockId, w] of wanted) {
          const hash = hashOf(w.payload);
          const row = have.find((r) => r.blockId === blockId);
          if (row && row.action === 'PUT' && row.hash === hash) continue;
          await tx.calendarBlockPush.upsert({
            where: { tenantId_blockId: { tenantId, blockId } },
            create: { tenantId, blockId, action: 'PUT', payload: w.payload, hash, endAt: w.endAt },
            update: { action: 'PUT', payload: w.payload, hash, endAt: w.endAt, state: 'PENDING', attempts: 0, error: null },
          });
        }
        for (const row of have) {
          if (wanted.has(row.blockId)) continue;
          // Over already: nothing to remove in SampConnect that matters; forget it.
          if (row.endAt.getTime() < now - 86_400_000 || (row.action === 'DELETE' && row.state === 'SYNCED')) {
            await tx.calendarBlockPush.delete({ where: { id: row.id } });
          } else if (row.action === 'PUT') {
            await tx.calendarBlockPush.update({ where: { id: row.id }, data: { action: 'DELETE', hash: 'deleted', state: 'PENDING', attempts: 0, error: null } });
          }
        }
      });
    } catch (err) {
      this.log.warn({ err: (err as Error).message, tenantId }, 'sampconnect blocks not compared');
      return { sent: 0, failed: 0 };
    }
    return this.sendBlocks(target);
  }

  /** Sends waiting block changes (PENDING, and FAILED after a growing wait unless `all`). */
  private async sendBlocks(t: SampConnectTarget, all = false): Promise<{ sent: number; failed: number }> {
    const tenantId = t.tenantId;
    const due = await this.prisma.run({ tenantId }, (tx) =>
      tx.calendarBlockPush.findMany({ where: { tenantId, state: { in: ['PENDING', 'FAILED'] }, ...(all ? {} : { attempts: { lt: MAX_ATTEMPTS } }) }, orderBy: { updatedAt: 'asc' }, take: 100 }),
    );
    let sent = 0;
    let failed = 0;
    for (const r of due) {
      if (!all && r.state === 'FAILED' && Date.now() - r.updatedAt.getTime() < 30_000 * 2 ** Math.max(0, r.attempts)) continue;
      const p = r.payload as { start: string; end: string; title: string; allDay: boolean; person: string };
      const day = r.blockId.startsWith('day_') ? r.blockId.slice(4) : null;
      const what = day ? `Blocked day ${day}` : `Blocked time ${p.title ? `"${p.title}" ` : ''}${p.start ? whenIn(new Date(p.start), 'UTC') : ''} UTC`;
      try {
        if (r.action === 'PUT') {
          if (new Date(p.end).getTime() - new Date(p.start).getTime() > MAX_BLOCK_DAYS * 86_400_000)
            throw new CalendarCallError(`SampConnect holds blocks of up to ${MAX_BLOCK_DAYS} days. Split this busy time into shorter ones.`, 400);
          const { json } = await this.call(t, 'PUT', `/v1/calendar/blocks/${encodeURIComponent(r.blockId)}`, p);
          const id = eventAnswerSchema.safeParse(json);
          await this.prisma.run({ tenantId }, (tx) =>
            tx.calendarBlockPush.update({ where: { id: r.id }, data: { state: 'SYNCED', error: null, attempts: 0, syncedAt: new Date(), externalId: (id.success && id.data.id) || r.externalId } }),
          );
          await this.logSync(tenantId, { direction: 'OUT', action: 'block', status: 'OK', message: `${what} sent to SampConnect${p.person ? ` for ${p.person}` : ' for the whole company'}`, externalEventId: r.blockId });
        } else {
          await this.call(t, 'DELETE', `/v1/calendar/blocks/${encodeURIComponent(r.blockId)}`);
          await this.prisma.run({ tenantId }, (tx) => tx.calendarBlockPush.delete({ where: { id: r.id } }));
          await this.logSync(tenantId, { direction: 'OUT', action: 'block.delete', status: 'OK', message: `${what} removed from SampConnect`, externalEventId: r.blockId });
        }
        sent++;
      } catch (err) {
        failed++;
        const message = err instanceof CalendarCallError ? err.message : 'Sending blocked time to SampConnect failed.';
        const final = err instanceof CalendarCallError && err.final;
        await this.prisma.run({ tenantId }, (tx) =>
          tx.calendarBlockPush.update({ where: { id: r.id }, data: { state: 'FAILED', error: message, attempts: final ? MAX_ATTEMPTS : { increment: 1 } } }),
        );
        await this.logSync(tenantId, { direction: 'OUT', action: r.action === 'PUT' ? 'block' : 'block.delete', status: 'FAILED', message: `${what}: ${message}`, externalEventId: r.blockId });
      }
    }
    return { sent, failed };
  }

  /** Sends blocked-time changes after the request's transaction. */
  blocksSoon(tenantId: string): void {
    void this.syncBlocks(tenantId).catch((err) => this.log.warn({ err: (err as Error).message, tenantId }, 'sampconnect blocks send failed'));
  }

  /** "Sync now": compares blocked time and sends every change still waiting, failed ones included. */
  async syncBlocksNow(tenantId: string): Promise<{ sent: number; failed: number }> {
    const a = await this.syncBlocks(tenantId);
    const target = await this.forTenant(tenantId);
    if (!target) return a;
    const b = await this.sendBlocks(target, true);
    return { sent: a.sent + b.sent, failed: b.failed };
  }

  /** Worker tick: busy times for every connected organisation, and meeting changes still to send. */
  async sweep(lastRefresh: Map<string, number>): Promise<number> {
    let n = 0;
    for (const t of await this.all()) {
      if (Date.now() - (lastRefresh.get(t.tenantId) ?? 0) < CALENDAR_REFRESH_MS) continue;
      lastRefresh.set(t.tenantId, Date.now());
      await this.refresh(t.tenantId, { force: true });
      n += (await this.syncBlocks(t.tenantId)).sent;
      n++;
    }
    const due = await this.prisma.run({ workerScan: true }, (tx) =>
      tx.clientMeeting.findMany({
        where: { syncState: { in: ['PENDING', 'FAILED'] }, syncAttempts: { lt: MAX_ATTEMPTS } },
        select: { id: true, tenantId: true, syncState: true, syncAttempts: true, updatedAt: true },
        take: 50,
        orderBy: { updatedAt: 'asc' },
      }),
    );
    if (Date.now() - this.lastPrune > 3_600_000) {
      this.lastPrune = Date.now();
      await this.prisma
        .run({ workerScan: true }, (tx) =>
          tx.calendarSyncLog.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - LOG_DAYS * 86_400_000) } } }),
        )
        .catch(() => undefined);
    }
    for (const m of due) {
      // 30 s, 1, 2, 4 ... minutes after the last try; a fresh PENDING change goes after 30 seconds (the request sends it at once).
      const wait = 30_000 * 2 ** Math.max(0, m.syncAttempts);
      if (Date.now() - m.updatedAt.getTime() < wait) continue;
      if (await this.send(m.tenantId, m.id)) n++;
    }
    return n;
  }

  /**
   * SampConnect's signed webhook (POST /hooks/sampconnect-calendar/:connectionId), signed like every Sampledge
   * webhook: `X-Sampforce-Signature: t=<unix>,v1=<hex HMAC-SHA256 of "t.body">`.
   */
  async handleWebhook(
    connectionId: string,
    raw: Buffer | undefined,
    headers: Record<string, string | string[] | undefined>,
  ): Promise<{ ok: true; received: boolean }> {
    const t = await this.byId(connectionId);
    if (!t)
      throw new ServiceUnavailableException({
        code: 'PENDING_CONFIGURATION',
        message: 'This SampConnect calendar is not connected in SampForce.',
      });
    if (!t.webhookSecret)
      throw new ServiceUnavailableException({
        code: 'PENDING_CONFIGURATION',
        message:
          'Add the webhook signing secret to the SampConnect calendar connection in SampForce.',
      });
    const header = headers['x-sampforce-signature'];
    const check = verifySignature(
      t.webhookSecret,
      Array.isArray(header) ? header[0] : header,
      raw ?? Buffer.alloc(0),
    );
    if (!raw || !check.ok)
      throw new UnauthorizedException({
        code: 'BAD_SIGNATURE',
        message: 'Signature check failed.',
      });
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw.toString('utf8'));
    } catch {
      throw new BadRequestException({
        code: 'VALIDATION_FAILED',
        message: 'The body is not JSON.',
      });
    }
    const d = deliverySchema.safeParse(parsed);
    if (!d.success)
      throw new BadRequestException({
        code: 'VALIDATION_FAILED',
        message: 'Not a calendar delivery.',
      });
    const { event, data, id: deliveryId } = d.data;
    if (event === 'ping') return { ok: true, received: false };
    const tenantId = t.tenantId;
    // A delivery SampConnect sends again (a retry after a timeout) is applied once.
    if (deliveryId) {
      const seen = await this.prisma.run({ tenantId }, (tx) =>
        tx.calendarSyncLog.findFirst({ where: { tenantId, deliveryId, direction: 'IN', status: { in: ['OK', 'SKIPPED'] } }, select: { id: true } }),
      );
      if (seen) return { ok: true, received: false };
    }
    if (event === 'calendar.busy.changed') {
      await this.refresh(tenantId, { force: true });
      await this.logSync(tenantId, { direction: 'IN', action: event, status: 'OK', message: 'Busy times read again', deliveryId });
      return { ok: true, received: true };
    }
    if (event === 'calendar.event.created') {
      const c = eventCreatedSchema.safeParse(data ?? {});
      if (!c.success)
        throw new BadRequestException({
          code: 'VALIDATION_FAILED',
          message: 'The new event is missing its id, title, start or end.',
        });
      // An event SampForce made itself, reported as new: the same as an update of that meeting.
      const ours = c.data.sampforceId
        ? await this.prisma.run({ tenantId }, (tx) => tx.clientMeeting.count({ where: { tenantId, id: c.data.sampforceId! } }))
        : 0;
      if (ours) {
        await this.applyChange(t, { ...c.data, changedBy: undefined }, event, deliveryId);
      } else {
        await this.takeIn(t, c.data, deliveryId);
      }
      await this.refresh(tenantId, { force: true });
      return { ok: true, received: true };
    }
    if (event === 'calendar.event.updated' || event === 'calendar.event.deleted') {
      const c = eventChangeSchema.safeParse(data ?? {});
      if (!c.success)
        throw new BadRequestException({
          code: 'VALIDATION_FAILED',
          message: 'The event change has no SampForce meeting id.',
        });
      await this.applyChange(
        t,
        event === 'calendar.event.deleted' ? { ...c.data, status: 'cancelled' } : c.data,
        event,
        deliveryId,
      );
      // Busy times may have moved with it.
      await this.refresh(tenantId, { force: true });
      return { ok: true, received: true };
    }
    // An event this release does not know: accepted, so SampConnect does not retry it forever.
    return { ok: true, received: false };
  }

  /**
   * calendar.event.created (contract v2): a meeting made in SampConnect becomes a SampForce meeting (origin SAMPCONNECT)
   * on the one meeting record. Taken in once per SampConnect event id; the company is matched by its domain (from the
   * event's company or the attendees' emails), attendees with a workspace login become the team.
   */
  private async takeIn(t: SampConnectTarget, c: z.infer<typeof eventCreatedSchema>, deliveryId?: string): Promise<void> {
    const tenantId = t.tenantId;
    const made = await this.prisma.run({ tenantId }, async (tx) => {
      const existing = await tx.clientMeeting.findFirst({ where: { tenantId, externalEventId: c.eventId } });
      if (existing) {
        await this.logSync(tenantId, { meetingId: existing.id, direction: 'IN', action: 'calendar.event.created', status: 'SKIPPED', message: 'Already taken in', externalEventId: c.eventId, deliveryId }, tx);
        return null;
      }
      const startAt = new Date(c.start);
      const endAt = new Date(c.end);
      if (!(endAt > startAt) || c.status === 'cancelled') {
        await this.logSync(tenantId, { direction: 'IN', action: 'calendar.event.created', status: 'SKIPPED', message: c.status === 'cancelled' ? 'Cancelled event' : 'The event ends before it starts', externalEventId: c.eventId, deliveryId }, tx);
        return null;
      }
      const attendees = (c.attendees ?? [])
        .map((a) => ({ name: a.name?.trim() || null, email: a.email?.trim().toLowerCase() || null, role: a.role ?? null }))
        .filter((a) => a.name || (a.email && EMAIL_RE.test(a.email)));
      const emails = attendees.map((a) => a.email).filter((e): e is string => !!e && EMAIL_RE.test(e));
      const members = emails.length
        ? await tx.membership.findMany({ where: { tenantId, status: 'ACTIVE', user: { email: { in: emails } } }, select: { userId: true, user: { select: { email: true } } } })
        : [];
      const teamEmails = new Set(members.map((m) => m.user.email.toLowerCase()));
      // The organizer (handover guide 5.5) owns the meeting when they have a SampForce login.
      const organizer = attendees.find((a) => a.role === 'organizer' && a.email && teamEmails.has(a.email));
      const organizerId = organizer ? members.find((m) => m.user.email.toLowerCase() === organizer.email)?.userId : undefined;
      const teamIds = [...new Set([...(organizerId ? [organizerId] : []), ...members.map((m) => m.userId)])];
      const domains = [
        ...(c.company?.domain ? [bareDomain(c.company.domain)] : []),
        ...emails.filter((e) => !teamEmails.has(e)).map(domainOf),
      ];
      let company = domains.length
        ? await tx.company.findFirst({ where: { tenantId, deletedAt: null, domain: { in: [...new Set(domains)] } }, select: { id: true, name: true } })
        : null;
      if (!company && c.company?.name?.trim())
        company = await tx.company.findFirst({ where: { tenantId, deletedAt: null, name: { equals: c.company.name.trim(), mode: 'insensitive' } }, select: { id: true, name: true } });
      const contacts = company && emails.length
        ? await tx.contact.findMany({ where: { tenantId, email: { in: emails } }, select: { id: true, email: true } })
        : [];
      const participants = attendees.map((a) => ({
        name: a.name ?? a.email!,
        email: a.email,
        designation: null,
        company: a.email && teamEmails.has(a.email) ? null : (company?.name ?? null),
        phone: null,
        role: (a.email && teamEmails.has(a.email)) || a.role === 'organizer' || a.role === 'team' ? 'internal' : 'client',
        contactId: contacts.find((x) => x.email && x.email.toLowerCase() === a.email)?.id ?? null,
      }));
      const row = await tx.clientMeeting.create({
        data: {
          tenantId,
          accountId: null,
          companyId: company?.id ?? null,
          origin: 'SAMPCONNECT',
          referenceNo: await nextReference(tx, tenantId),
          type: CLIENT_TYPE_OF_KIND.other,
          meetingType: 'other',
          subject: c.title,
          description: c.description?.trim() || null,
          startAt,
          endAt,
          clientTimeZone: c.timeZone && isZoneName(c.timeZone) ? c.timeZone : (await settingsOf(tx, tenantId)).availability.timeZone,
          status: c.status === 'tentative' ? 'REQUESTED' : 'SCHEDULED',
          ownerId: teamIds[0] ?? null,
          assignedUserIds: teamIds,
          participants: participants as unknown as Prisma.InputJsonValue,
          contactIds: participants.map((p) => p.contactId).filter((x): x is string => !!x),
          platform: 'SAMPCONNECT',
          media: c.media === 'audio' ? 'audio' : null,
          meetingLink: c.joinUrl ?? null,
          reminded: [],
          externalEventId: c.eventId,
          externalRevision: c.revision ?? null,
          syncState: 'SYNCED',
          syncedAt: new Date(),
        },
      });
      await meetingEvent(tx, tenantId, row.id, {
        kind: 'created',
        source: 'sampconnect',
        summary: `Made in SampConnect for ${whenIn(startAt, row.clientTimeZone)} (${row.clientTimeZone})`,
        detail: { eventId: c.eventId, companyMatched: !!company },
      });
      await this.logSync(tenantId, { meetingId: row.id, direction: 'IN', action: 'calendar.event.created', status: 'OK', message: company ? `Taken in as ${row.referenceNo}, company ${company.name}` : `Taken in as ${row.referenceNo}, no company matched`, externalEventId: c.eventId, deliveryId }, tx);
      await this.notifier.notify(
        tx,
        tenantId,
        { id: row.id, assignedUserIds: teamIds },
        'meeting',
        { title: `New meeting from SampConnect${company ? ` with ${company.name}` : ''}: ${row.subject}, ${whenIn(startAt, row.clientTimeZone)}`, link: `/app/meetings/${row.id}` },
      );
      return row;
    });
    if (made) this.log.log({ tenantId, meetingId: made.id }, 'sampconnect meeting taken in');
  }

  /** A meeting moved, confirmed or cancelled in SampConnect: SampForce follows, and the client and team are told. */
  private async applyChange(
    t: SampConnectTarget,
    c: z.infer<typeof eventChangeSchema>,
    event: string,
    deliveryId?: string,
  ): Promise<void> {
    const tenantId = t.tenantId;
    const skip = (tx: TenantTx, meetingId: string | null, message: string) =>
      this.logSync(tenantId, { meetingId, direction: 'IN', action: event, status: 'SKIPPED', message, externalEventId: c.eventId ?? null, deliveryId }, tx).then(() => null);
    const out = await this.prisma.run({ tenantId }, async (tx) => {
      const m =
        (c.sampforceId ? await tx.clientMeeting.findFirst({ where: { tenantId, id: c.sampforceId } }) : null) ??
        (c.eventId ? await tx.clientMeeting.findFirst({ where: { tenantId, externalEventId: c.eventId } }) : null);
      if (!m) return skip(tx, null, 'No SampForce meeting has this id');
      if (!isOpenMeeting(m.status)) return skip(tx, m.id, 'The meeting is already closed in SampForce');
      // Loop prevention: SampForce's own change coming back, or an older revision arriving late.
      if (c.changedBy === 'sampforce' || (c.sampforceRevision != null && c.sampforceRevision >= m.syncRevision && c.changedBy !== 'sampconnect'))
        return skip(tx, m.id, 'SampForce\'s own change coming back');
      if (c.revision != null && m.externalRevision != null && c.revision <= m.externalRevision)
        return skip(tx, m.id, `Older revision ${c.revision} (already at ${m.externalRevision})`);
      const startAt = c.start ? new Date(c.start) : m.startAt;
      const endAt = c.end
        ? new Date(c.end)
        : c.start
          ? new Date(startAt.getTime() + (m.endAt.getTime() - m.startAt.getTime()))
          : m.endAt;
      const status =
        c.status === 'cancelled' ? 'CANCELLED' : c.status === 'confirmed' ? 'CONFIRMED' : m.status;
      const moved =
        startAt.getTime() !== m.startAt.getTime() || endAt.getTime() !== m.endAt.getTime();
      const retitled = m.origin === 'SAMPCONNECT' && !!c.title && c.title !== m.subject;
      const media = c.media === undefined || c.media === null ? m.media : c.media === 'audio' ? 'audio' : null;
      if (!moved && status === m.status && !retitled && media === m.media && !(c.joinUrl && c.joinUrl !== m.meetingLink)) {
        if (c.revision != null) await tx.clientMeeting.update({ where: { id: m.id }, data: { externalRevision: c.revision } });
        return skip(tx, m.id, 'Nothing changed');
      }
      const next = await tx.clientMeeting.update({
        where: { id: m.id },
        data: {
          startAt,
          endAt,
          status,
          ...(retitled ? { subject: c.title! } : {}),
          media,
          ...(c.revision != null ? { externalRevision: c.revision } : {}),
          ...(c.eventId && !m.externalEventId ? { externalEventId: c.eventId } : {}),
          ...(status === 'CANCELLED' ? { cancelledBy: 'team' } : {}),
          ...(c.joinUrl ? { meetingLink: c.joinUrl } : {}),
          syncState: 'SYNCED',
          syncedAt: new Date(),
          syncError: null,
          ...(moved ? { reminded: [] } : {}),
        },
      });
      const account = m.accountId
        ? await tx.clientAccount.findFirst({ where: { tenantId, id: m.accountId } })
        : null;
      const verb =
        status === 'CANCELLED'
          ? 'cancelled'
          : moved
            ? 'moved'
            : status === 'CONFIRMED' && m.status !== 'CONFIRMED'
              ? 'confirmed'
              : 'updated';
      await meetingEvent(tx, tenantId, m.id, {
        kind: moved ? 'rescheduled' : 'status',
        source: 'sampconnect',
        summary: moved
          ? `Moved in SampConnect from ${whenIn(m.startAt, m.clientTimeZone)} to ${whenIn(startAt, m.clientTimeZone)}`
          : `${verb[0]!.toUpperCase()}${verb.slice(1)} in SampConnect`,
        detail: { from: { status: m.status, startAt: m.startAt.toISOString() }, to: { status, startAt: startAt.toISOString() } },
      });
      await this.logSync(tenantId, { meetingId: m.id, direction: 'IN', action: event, status: 'OK', message: `Meeting ${verb}`, externalEventId: c.eventId ?? m.externalEventId, deliveryId }, tx);
      const who = account?.companyName ?? (m.companyId ? (await tx.company.findFirst({ where: { tenantId, id: m.companyId }, select: { name: true } }))?.name : null);
      await this.notifier.notify(
        tx,
        tenantId,
        account ?? { id: m.id, assignedUserIds: m.assignedUserIds },
        'meeting',
        {
          title: `Meeting${who ? ` with ${who}` : ''} ${verb} in SampConnect: ${m.subject}`,
          link: m.origin === 'CLIENT_WORKSPACE' ? `/app/client-workspace?tab=meetings&meeting=${m.id}` : `/app/meetings/${m.id}`,
        },
        m.assignedUserIds,
        account ? undefined : m.assignedUserIds,
      );
      return { next, account, verb };
    });
    if (out?.account?.email) {
      const { timeZone } = (await this.prisma.run({ tenantId }, (tx) => settingsOf(tx, tenantId)))
        .availability;
      const when = out.next.startAt.toLocaleString('en-GB', {
        timeZone: out.next.clientTimeZone || timeZone,
        dateStyle: 'medium',
        timeStyle: 'short',
      });
      void this.notifier.email(tenantId, [out.account.email], {
        title:
          out.verb === 'cancelled'
            ? `Meeting cancelled: ${out.next.subject}`
            : `Meeting ${out.verb}: ${out.next.subject}, ${when}`,
        body: out.next.meetingLink ? `Join: ${out.next.meetingLink}` : null,
        link: '/client-workspace',
        ics: meetingIcs(out.next, out.account.companyName, 2),
      });
    }
  }
}
