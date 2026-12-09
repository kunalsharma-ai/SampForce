import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { OrgIntegration, TenantTx } from '@dealflow/database';
import {
  CLIENT_MEETING_TYPE_LABELS,
  type ClientCalendarConnection,
  type ClientMeetingType,
  SAMPCONNECT_CALENDAR_KEY,
  isOpenMeeting,
  MEETING_KIND_LABELS,
  type MeetingKind,
} from '@dealflow/types';
import { meetingEvent, whenIn } from '../meeting-center/meeting-shared';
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
}

const LIVE = ['CONNECTED', 'UNTESTED', 'ERROR'] as const;
const TIMEOUT_MS = 8_000;
/** How long busy times read from SampConnect count as fresh for the booking page. */
const FRESH_MS = 60_000;
/** The worker re-reads busy times this often for every connected organisation. */
export const CALENDAR_REFRESH_MS = 5 * 60_000;
const MAX_ATTEMPTS = 8;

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
const eventChangeSchema = z.object({
  sampforceId: z.string().uuid(),
  start: z.string().datetime({ offset: true }).optional(),
  end: z.string().datetime({ offset: true }).optional(),
  status: z.enum(['tentative', 'confirmed', 'cancelled']).optional(),
  joinUrl: z.string().url().max(2000).optional().nullable(),
});

export class CalendarCallError extends Error {}

@Injectable()
export class SampConnectCalendar {
  private readonly log = new Logger(SampConnectCalendar.name);
  /** Reads under way per organisation, so a busy booking page shares one call. */
  private readonly reading = new Map<string, Promise<void>>();
  /** Meeting sends under way: a newer change waits for the one being sent, so SampConnect always ends on the latest. */
  private readonly sending = new Map<string, Promise<boolean>>();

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

  private async call(
    t: SampConnectTarget,
    method: 'GET' | 'PUT' | 'DELETE',
    path: string,
    body?: unknown,
  ): Promise<{ status: number; json: unknown }> {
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
    if (res.status === 401 || res.status === 403)
      throw new CalendarCallError(
        `SampConnect refused the key (HTTP ${res.status}). Check the SampConnect calendar connection.`,
      );
    if (res.status >= 400 && !(method === 'DELETE' && res.status === 404))
      throw new CalendarCallError(`SampConnect answered HTTP ${res.status}.`);
    return { status: res.status, json };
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
    const to = new Date(Date.now() + (availability.daysAhead + 2) * 86_400_000);
    try {
      const { json } = await this.call(
        t,
        'GET',
        `/v1/calendar/busy${this.q(t, { from: from.toISOString(), to: to.toISOString() })}`,
      );
      const parsed = busySchema.safeParse(json);
      if (!parsed.success)
        throw new CalendarCallError('SampConnect answered, but not with a list of busy times.');
      const rows = parsed.data.busy
        .filter((b) => !b.sampforceId)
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
        data: { syncState: 'PENDING', syncAttempts: 0, syncError: null },
      });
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
        ? await tx.company.findFirst({ where: { tenantId, id: meeting.companyId }, select: { name: true } })
        : null;
      const people = meeting.assignedUserIds.length
        ? await tx.user.findMany({
            where: { id: { in: meeting.assignedUserIds } },
            select: { name: true, email: true },
          })
        : [];
      return { meeting, account, people, companyName: account?.companyName ?? company?.name ?? null };
    });
    if (!m) return false;
    const { meeting, account, people, companyName } = m;
    // Client-side participants of a meeting made in Meetings (ADR 0146); internal notes never leave SampForce.
    const others = (Array.isArray(meeting.participants) ? (meeting.participants as { name?: string; email?: string | null; role?: string }[]) : [])
      .filter((p) => p.email && p.email !== account?.email && !people.some((x) => x.email === p.email))
      .map((p) => ({ name: p.name ?? p.email!, email: p.email!, role: p.role === 'internal' ? 'team' : 'client' }));
    const fromMeetings = meeting.origin !== 'CLIENT_WORKSPACE';
    const live = isOpenMeeting(meeting.status);
    try {
      let externalId = meeting.externalEventId;
      let joinUrl: string | null = null;
      if (live) {
        const { json } = await this.call(
          target,
          'PUT',
          `/v1/calendar/events/${encodeURIComponent(meeting.id)}${this.q(target)}`,
          {
            calendar: target.calendar,
            title: companyName ? `${meeting.subject} (${companyName})` : meeting.subject,
            description: [
              (meeting.meetingType ? MEETING_KIND_LABELS[meeting.meetingType as MeetingKind] : null) ??
                CLIENT_MEETING_TYPE_LABELS[meeting.type as ClientMeetingType] ??
                meeting.type,
              meeting.description ?? '',
              meeting.preferredContact ? `Asked to meet: ${meeting.preferredContact}` : '',
            ]
              .filter(Boolean)
              .join('\n'),
            start: meeting.startAt.toISOString(),
            end: meeting.endAt.toISOString(),
            timeZone: meeting.clientTimeZone,
            status: meeting.status === 'REQUESTED' ? 'tentative' : 'confirmed',
            location: meeting.meetingLink,
            url: this.notifier.absolute(fromMeetings ? `/app/meetings/${meeting.id}` : `/app/client-workspace?tab=meetings&meeting=${meeting.id}`),
            attendees: [
              ...(account?.email
                ? [
                    {
                      name: account.contactName ?? account.companyName,
                      email: account.email,
                      role: 'client',
                    },
                  ]
                : []),
              ...others,
              ...people.map((p) => ({ name: p.name, email: p.email, role: 'team' })),
            ],
            ...(meeting.agenda ? { agenda: meeting.agenda } : {}),
            ...(meeting.referenceNo ? { reference: meeting.referenceNo } : {}),
            source: { app: 'sampforce', type: fromMeetings ? 'meeting' : 'client_meeting', id: meeting.id },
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
          `/v1/calendar/events/${encodeURIComponent(meeting.id)}${this.q(target)}`,
        );
      }
      await this.prisma.run({ tenantId }, (tx) =>
        tx.clientMeeting.update({
          where: { id: meeting.id },
          data: {
            syncState: 'SYNCED',
            syncError: null,
            syncedAt: new Date(),
            syncAttempts: 0,
            externalEventId: live ? externalId : null,
            ...(joinUrl && !meeting.meetingLink ? { meetingLink: joinUrl } : {}),
          },
        }),
      );
      return true;
    } catch (err) {
      const message =
        err instanceof CalendarCallError
          ? err.message
          : 'Sending the meeting to SampConnect failed.';
      await this.prisma.run({ tenantId }, (tx) =>
        tx.clientMeeting.update({
          where: { id: meeting.id },
          data: { syncState: 'FAILED', syncError: message, syncAttempts: { increment: 1 } },
        }),
      );
      return false;
    }
  }

  /** Worker tick: busy times for every connected organisation, and meeting changes still to send. */
  async sweep(lastRefresh: Map<string, number>): Promise<number> {
    let n = 0;
    for (const t of await this.all()) {
      if (Date.now() - (lastRefresh.get(t.tenantId) ?? 0) < CALENDAR_REFRESH_MS) continue;
      lastRefresh.set(t.tenantId, Date.now());
      await this.refresh(t.tenantId, { force: true });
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
    const { event, data } = d.data;
    if (event === 'ping') return { ok: true, received: false };
    if (event === 'calendar.busy.changed') {
      await this.refresh(t.tenantId, { force: true });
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
      );
      // Busy times may have moved with it.
      await this.refresh(t.tenantId, { force: true });
      return { ok: true, received: true };
    }
    // An event this release does not know: accepted, so SampConnect does not retry it forever.
    return { ok: true, received: false };
  }

  /** A meeting moved, confirmed or cancelled in SampConnect: SampForce follows, and the client and team are told. */
  private async applyChange(
    t: SampConnectTarget,
    c: z.infer<typeof eventChangeSchema>,
  ): Promise<void> {
    const tenantId = t.tenantId;
    const out = await this.prisma.run({ tenantId }, async (tx) => {
      const m = await tx.clientMeeting.findFirst({ where: { tenantId, id: c.sampforceId } });
      if (!m || !isOpenMeeting(m.status)) return null;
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
      if (!moved && status === m.status && !(c.joinUrl && c.joinUrl !== m.meetingLink)) return null;
      const next = await tx.clientMeeting.update({
        where: { id: m.id },
        data: {
          startAt,
          endAt,
          status,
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
