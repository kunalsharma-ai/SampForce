import type { Prisma, TenantTx } from '@dealflow/database';
import {
  type ClientMeetingStatus,
  KIND_OF_CLIENT_TYPE,
  type ClientMeetingType,
  type MeetingCenterRow,
  type MeetingHistoryRow,
  type MeetingKind,
  MEETING_KINDS,
  type MeetingOrigin,
  type MeetingParticipant,
  type MeetingHost,
} from '@dealflow/types';
import type { AuthContext } from '../common/auth-context';
import { names } from '../my-organization/my-organization.service';
import type { Visibility } from '../crm/visibility';

/**
 * Shared pieces of the Meetings section (ADR 0146). The meeting record is ClientMeeting (ADR 0134): the Client
 * Workspace, the client portal, SampConnect and Meetings all use the same rows.
 */

export type MeetingRecordRow = Awaited<ReturnType<TenantTx['clientMeeting']['findMany']>>[number];

/** Gives the next readable reference (MTG-00042) of the organisation, in the caller's transaction. */
export async function nextReference(tx: TenantTx, tenantId: string): Promise<string> {
  const s = await tx.clientWorkspaceSettings.upsert({ where: { tenantId }, create: { tenantId, meetingSeq: 1 }, update: { meetingSeq: { increment: 1 } } });
  return `MTG-${String(s.meetingSeq).padStart(5, '0')}`;
}

export type MeetingEventSource = 'meetings' | 'client_workspace' | 'client' | 'sampconnect' | 'system';

/** Adds a line to a meeting's history (append-only). */
export async function meetingEvent(
  tx: TenantTx,
  tenantId: string,
  meetingId: string,
  e: { kind: string; source: MeetingEventSource; actorUserId?: string | null; summary: string; detail?: Record<string, unknown> | null },
): Promise<void> {
  await tx.clientMeetingEvent.create({
    data: { tenantId, meetingId, kind: e.kind, source: e.source, actorUserId: e.actorUserId ?? null, summary: e.summary.slice(0, 500), detail: (e.detail ?? undefined) as Prisma.InputJsonValue | undefined },
  });
}

/**
 * Which meetings a person sees in Meetings: everyone's with record scope ALL in the Super Workspace; otherwise the
 * meetings they (or the people their role or workspace sees, ADR 0060/0071) own, made, or take part in.
 */
export function meetingScope(v: Visibility): Prisma.ClientMeetingWhereInput {
  if (v.all) return {};
  return { OR: [{ ownerId: { in: v.userIds } }, { createdById: { in: v.userIds } }, { assignedUserIds: { hasSome: v.userIds } }] };
}

export function canEditMeeting(auth: AuthContext, v: Visibility, m: Pick<MeetingRecordRow, 'ownerId' | 'createdById' | 'assignedUserIds'>): boolean {
  if (!auth.permissions.includes('activities:write')) return false;
  if (v.all) return true;
  const mine = new Set(v.userIds);
  return (!!m.ownerId && mine.has(m.ownerId)) || (!!m.createdById && mine.has(m.createdById)) || m.assignedUserIds.includes(auth.userId);
}

export function kindOf(m: Pick<MeetingRecordRow, 'meetingType' | 'type'>): MeetingKind {
  if (m.meetingType && (MEETING_KINDS as readonly string[]).includes(m.meetingType)) return m.meetingType as MeetingKind;
  return KIND_OF_CLIENT_TYPE[m.type as ClientMeetingType] ?? 'other';
}

export function participantsOf(m: Pick<MeetingRecordRow, 'participants'>): MeetingParticipant[] {
  return Array.isArray(m.participants) ? (m.participants as unknown as MeetingParticipant[]) : [];
}

/** Meetings rows for the team, with company, client login and people filled in. */
export async function centerRows(tx: TenantTx, auth: AuthContext, v: Visibility, rows: MeetingRecordRow[], opts: { notes?: boolean } = {}): Promise<MeetingCenterRow[]> {
  if (!rows.length) return [];
  const tenantId = auth.tenantId;
  const companyIds = [...new Set(rows.map((r) => r.companyId).filter((v): v is string => !!v))];
  const accountIds = [...new Set(rows.map((r) => r.accountId).filter((v): v is string => !!v))];
  const [companies, accounts, people] = await Promise.all([
    companyIds.length ? tx.company.findMany({ where: { tenantId, id: { in: companyIds } }, select: { id: true, name: true, domain: true, industry: true, country: true } }) : [],
    accountIds.length ? tx.clientAccount.findMany({ where: { tenantId, id: { in: accountIds } }, select: { id: true, companyName: true, companyId: true } }) : [],
    names(tx, rows.flatMap((r) => [r.ownerId, ...r.assignedUserIds])),
  ]);
  const company = new Map(companies.map((c) => [c.id, c]));
  const account = new Map(accounts.map((a) => [a.id, a]));
  return rows.map((r) => {
    const acc = r.accountId ? account.get(r.accountId) : undefined;
    const co = r.companyId ? company.get(r.companyId) : undefined;
    return {
      id: r.id,
      referenceNo: r.referenceNo,
      title: r.subject,
      meetingType: kindOf(r),
      status: r.status as ClientMeetingStatus,
      origin: (r.origin as MeetingOrigin) ?? 'CLIENT_WORKSPACE',
      startAt: r.startAt.toISOString(),
      endAt: r.endAt.toISOString(),
      timeZone: r.clientTimeZone,
      company: co ? { id: co.id, name: co.name, domain: co.domain, industry: co.industry, country: co.country } : null,
      client: acc ? { id: acc.id, companyName: acc.companyName } : null,
      owner: r.ownerId ? (people.get(r.ownerId) ?? null) : null,
      team: r.assignedUserIds.flatMap((id) => (people.has(id) ? [people.get(id)!] : [])),
      participants: participantsOf(r),
      agenda: r.agenda,
      description: r.description,
      internalNotes: opts.notes === false ? null : r.internalNotes,
      platform: (r.platform as MeetingHost) ?? (r.origin === 'CLIENT_WORKSPACE' ? 'EXTERNAL' : 'SAMPCONNECT'),
      platformName: r.platformName,
      media: r.media === 'audio' ? 'audio' : 'video',
      meetingLink: r.meetingLink,
      sync: { state: (r.syncState as 'PENDING' | 'SYNCED' | 'FAILED' | null) ?? null, error: r.syncError, syncedAt: r.syncedAt?.toISOString() ?? null, externalEventId: r.externalEventId },
      canEdit: canEditMeeting(auth, v, r),
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  });
}

export async function historyRows(tx: TenantTx, tenantId: string, meetingId: string): Promise<MeetingHistoryRow[]> {
  const rows = await tx.clientMeetingEvent.findMany({ where: { tenantId, meetingId }, orderBy: { createdAt: 'desc' }, take: 200 });
  const people = await names(tx, rows.map((r) => r.actorUserId));
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    source: r.source,
    actor: r.actorUserId ? (people.get(r.actorUserId) ?? null) : null,
    summary: r.summary,
    detail: (r.detail as Record<string, unknown> | null) ?? null,
    createdAt: r.createdAt.toISOString(),
  }));
}

/** "10 Dec 2026, 15:30" in a time zone, for history lines, notifications and emails. */
export function whenIn(d: Date, timeZone: string): string {
  try {
    return d.toLocaleString('en-GB', { timeZone, dateStyle: 'medium', timeStyle: 'short' });
  } catch {
    return d.toLocaleString('en-GB', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short' }) + ' UTC';
  }
}
