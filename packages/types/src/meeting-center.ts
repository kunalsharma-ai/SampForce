import { z } from 'zod';
import { type ClientMeetingStatus, type ClientMeetingType, CLIENT_MEETING_STATUSES } from './client-workspace';

/**
 * Meetings (ADR 0146): one meeting record for the Meetings calendar, the Client Workspace calendar and SampConnect.
 * The record itself is the Client Workspace meeting (ClientMeeting) widened with company, participants, agenda and
 * internal notes; these types describe how the Meetings section reads and writes it.
 */

export const MEETING_KINDS = [
  'discovery',
  'business',
  'requirements',
  'demo',
  'follow_up',
  'commercial',
  'negotiation',
  'project',
  'review',
  'other',
] as const;
export type MeetingKind = (typeof MEETING_KINDS)[number];
export const MEETING_KIND_LABELS: Record<MeetingKind, string> = {
  discovery: 'Initial discovery call',
  business: 'Business discussion',
  requirements: 'Requirement gathering',
  demo: 'Product demonstration',
  follow_up: 'Follow-up meeting',
  commercial: 'Commercial discussion',
  negotiation: 'Negotiation',
  project: 'Project discussion',
  review: 'Review meeting',
  other: 'Other',
};

/** The client booking type a Meetings meeting is filed under, so the Client Workspace pages keep working. */
export const CLIENT_TYPE_OF_KIND: Record<MeetingKind, ClientMeetingType> = {
  discovery: 'introductory',
  business: 'business',
  requirements: 'project',
  demo: 'capability',
  follow_up: 'follow_up',
  commercial: 'business',
  negotiation: 'business',
  project: 'project',
  review: 'project',
  other: 'business',
};
/** The other way: what a meeting a client booked is called in Meetings. */
export const KIND_OF_CLIENT_TYPE: Record<ClientMeetingType, MeetingKind> = {
  introductory: 'discovery',
  business: 'business',
  capability: 'demo',
  project: 'project',
  follow_up: 'follow_up',
};

export const MEETING_PARTICIPANT_ROLES = ['client', 'decision_maker', 'stakeholder', 'internal'] as const;
export type MeetingParticipantRole = (typeof MEETING_PARTICIPANT_ROLES)[number];
export const MEETING_PARTICIPANT_ROLE_LABELS: Record<MeetingParticipantRole, string> = {
  client: 'Client',
  decision_maker: 'Decision maker',
  stakeholder: 'Stakeholder',
  internal: 'Internal team member',
};

export const MEETING_ORIGINS = ['MEETINGS', 'CLIENT_WORKSPACE', 'SAMPCONNECT'] as const;
export type MeetingOrigin = (typeof MEETING_ORIGINS)[number];
export const MEETING_ORIGIN_LABELS: Record<MeetingOrigin, string> = {
  MEETINGS: 'Meetings',
  CLIENT_WORKSPACE: 'Client Workspace',
  SAMPCONNECT: 'SampConnect',
};

/** How a SampConnect meeting room starts: video (default) or audio only. */
export const MEETING_MEDIA = ['video', 'audio'] as const;
export type MeetingMedia = (typeof MEETING_MEDIA)[number];

export const MEETING_PLATFORMS = ['SAMPCONNECT', 'EXTERNAL'] as const;
export type MeetingHost = (typeof MEETING_PLATFORMS)[number];
/** Suggestions for an external meeting's platform; any name may be typed. */
export const EXTERNAL_PLATFORM_SUGGESTIONS = ['Zoom', 'Microsoft Teams', 'Google Meet', 'Webex', 'Phone call', 'In person'] as const;

/** How the Meetings section shows each status ("Requested" is a client's request waiting for the team). */
export const MEETING_STATUS_LABELS: Record<ClientMeetingStatus, string> = {
  REQUESTED: 'Pending confirmation',
  SCHEDULED: 'Scheduled',
  CONFIRMED: 'Confirmed',
  RESCHEDULED: 'Rescheduled',
  REJECTED: 'Declined',
  CANCELLED: 'Cancelled',
  COMPLETED: 'Completed',
};

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));

export const meetingParticipantSchema = z
  .object({
    name: z.string().trim().min(1, 'Give the participant a name').max(200),
    email: z
      .string()
      .trim()
      .max(320)
      .optional()
      .nullable()
      .transform((v) => (v ? v.toLowerCase() : null))
      .refine((v) => v === null || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'Enter a valid email address'),
    designation: text(200),
    company: text(200),
    phone: text(60),
    role: z.enum(MEETING_PARTICIPANT_ROLES).default('client'),
    /** The CRM employee this person is, when picked from the company. */
    contactId: z.string().uuid().optional().nullable().transform((v) => v ?? null),
  })
  .strict();
export type MeetingParticipantInput = z.input<typeof meetingParticipantSchema>;
export type MeetingParticipant = z.output<typeof meetingParticipantSchema>;

const zone = z.string().trim().min(1).max(64);
const optionalUrl = z
  .string()
  .trim()
  .max(2000)
  .optional()
  .nullable()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || /^https?:\/\/\S+$/i.test(v), 'Enter a full link starting with https://');

const meetingFields = {
  title: z.string().trim().min(1, 'Give the meeting a title').max(200),
  meetingType: z.enum(MEETING_KINDS),
  companyId: z.string().uuid().optional().nullable().transform((v) => v ?? null),
  /** A Client Workspace login of that company: the meeting then shows in the client's portal. */
  accountId: z.string().uuid().optional().nullable().transform((v) => v ?? null),
  startAt: z.string().datetime({ offset: true }),
  endAt: z.string().datetime({ offset: true }),
  timeZone: zone,
  agenda: text(5000),
  description: text(5000),
  internalNotes: text(10000),
  platform: z.enum(MEETING_PLATFORMS),
  platformName: text(80),
  /** For a SampConnect room: video (default) or audio only. */
  media: z.enum(MEETING_MEDIA).default('video'),
  meetingLink: optionalUrl,
  ownerId: z.string().uuid().optional().nullable().transform((v) => v ?? null),
  /** Internal team members (workspace people). */
  teamUserIds: z.array(z.string().uuid()).max(30).default([]),
  participants: z.array(meetingParticipantSchema).max(50).default([]),
  /** Save participants with an email and no CRM record as employees of the company. */
  saveNewPeople: z.boolean().default(true),
};

/** SampConnect holds meetings of up to 12 hours (its handover guide, 2026-12-10), so every meeting fits there. */
export const MAX_MEETING_HOURS = 12;

const timesInOrder = (v: { startAt?: string; endAt?: string }) => !v.startAt || !v.endAt || new Date(v.endAt).getTime() > new Date(v.startAt).getTime();
const notTooLong = (v: { startAt?: string; endAt?: string }) => !v.startAt || !v.endAt || new Date(v.endAt).getTime() - new Date(v.startAt).getTime() <= MAX_MEETING_HOURS * 3_600_000;

export const meetingCreateSchema = z
  .object({
    ...meetingFields,
    /** Book this meeting as a follow-up of an earlier one (ADR 0146). */
    followUpOf: z.string().uuid().optional().nullable().transform((v) => v ?? null),
  })
  .strict()
  .refine(timesInOrder, { message: 'The meeting must end after it starts', path: ['endAt'] })
  .refine(notTooLong, { message: 'A meeting can last at most 12 hours', path: ['endAt'] });
export type MeetingCreateInput = z.input<typeof meetingCreateSchema>;

/** Edits of the details. Moving the time goes through reschedule, so the old time stays in the history. */
export const meetingUpdateSchema = z
  .object({
    title: meetingFields.title.optional(),
    meetingType: meetingFields.meetingType.optional(),
    companyId: meetingFields.companyId,
    accountId: meetingFields.accountId,
    timeZone: zone.optional(),
    agenda: meetingFields.agenda,
    description: meetingFields.description,
    internalNotes: meetingFields.internalNotes,
    platform: meetingFields.platform.optional(),
    platformName: meetingFields.platformName,
    media: z.enum(MEETING_MEDIA).optional(),
    meetingLink: meetingFields.meetingLink,
    ownerId: meetingFields.ownerId,
    teamUserIds: z.array(z.string().uuid()).max(30).optional(),
    participants: z.array(meetingParticipantSchema).max(50).optional(),
    saveNewPeople: z.boolean().optional(),
  })
  .strict()
  .partial();
export type MeetingUpdateInput = z.input<typeof meetingUpdateSchema>;

export const meetingRescheduleSchema = z
  .object({
    startAt: z.string().datetime({ offset: true }),
    endAt: z.string().datetime({ offset: true }),
    reason: text(1000),
  })
  .strict()
  .refine(timesInOrder, { message: 'The meeting must end after it starts', path: ['endAt'] })
  .refine(notTooLong, { message: 'A meeting can last at most 12 hours', path: ['endAt'] });
export type MeetingRescheduleInput = z.input<typeof meetingRescheduleSchema>;

export const meetingStatusSchema = z
  .object({
    status: z.enum(['CONFIRMED', 'COMPLETED', 'CANCELLED']),
    reason: text(1000),
  })
  .strict();
export type MeetingStatusInput = z.input<typeof meetingStatusSchema>;

export const meetingConflictQuerySchema = z
  .object({
    startAt: z.string().datetime({ offset: true }),
    endAt: z.string().datetime({ offset: true }),
    excludeId: z.string().uuid().optional(),
    ownerId: z.string().uuid().optional(),
    teamUserIds: z.array(z.string().uuid()).max(30).default([]),
  })
  .strict();
export type MeetingConflictQuery = z.input<typeof meetingConflictQuerySchema>;

export const MEETING_LIST_SCOPES = ['upcoming', 'today', 'history', 'pending', 'followups', 'all'] as const;
export type MeetingListScope = (typeof MEETING_LIST_SCOPES)[number];
export const meetingListQuerySchema = z
  .object({
    scope: z.enum(MEETING_LIST_SCOPES).default('all'),
    from: z.string().datetime({ offset: true }).optional(),
    to: z.string().datetime({ offset: true }).optional(),
    status: z.enum(CLIENT_MEETING_STATUSES).optional(),
    companyId: z.string().uuid().optional(),
    ownerId: z.string().uuid().optional(),
    q: z.string().trim().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(500).default(200),
  })
  .strict();
export type MeetingListQuery = z.input<typeof meetingListQuerySchema>;

export const meetingCalendarQuerySchema = z
  .object({
    from: z.string().datetime({ offset: true }),
    to: z.string().datetime({ offset: true }),
    q: z.string().trim().max(200).optional(),
    status: z.enum(CLIENT_MEETING_STATUSES).optional(),
    companyId: z.string().uuid().optional(),
    ownerId: z.string().uuid().optional(),
  })
  .strict()
  .refine((v) => new Date(v.to).getTime() - new Date(v.from).getTime() <= 400 * 86_400_000, { message: 'Ask for at most one year at a time', path: ['to'] });
export type MeetingCalendarQuery = z.input<typeof meetingCalendarQuerySchema>;

export interface PersonRefLite {
  id: string;
  name: string;
}

export interface MeetingSyncInfo {
  /** PENDING, SYNCED or FAILED; null when SampConnect is not connected or the meeting was never sent. */
  state: 'PENDING' | 'SYNCED' | 'FAILED' | null;
  error: string | null;
  syncedAt: string | null;
  externalEventId: string | null;
}

/** A meeting as the Meetings section shows it. */
export interface MeetingCenterRow {
  id: string;
  referenceNo: string | null;
  title: string;
  meetingType: MeetingKind;
  status: ClientMeetingStatus;
  origin: MeetingOrigin;
  startAt: string;
  endAt: string;
  timeZone: string;
  company: { id: string; name: string; domain: string | null; industry: string | null; country: string | null } | null;
  client: { id: string; companyName: string } | null;
  owner: PersonRefLite | null;
  team: PersonRefLite[];
  participants: MeetingParticipant[];
  agenda: string | null;
  description: string | null;
  /** Null when the caller may not see it. */
  internalNotes: string | null;
  platform: MeetingHost;
  platformName: string | null;
  media: MeetingMedia;
  meetingLink: string | null;
  sync: MeetingSyncInfo;
  /** Whether the caller may edit, move or cancel it. */
  canEdit: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MeetingHistoryRow {
  id: string;
  kind: string;
  source: string;
  actor: PersonRefLite | null;
  summary: string;
  detail: Record<string, unknown> | null;
  createdAt: string;
}

/** A meeting linked as follow-up (or the meeting followed up). */
export interface MeetingLinkRow {
  id: string;
  referenceNo: string | null;
  title: string;
  status: ClientMeetingStatus;
  startAt: string;
}

export interface MeetingDetail extends MeetingCenterRow {
  history: MeetingHistoryRow[];
  /** The earlier meeting this one follows up, when the caller can see it. */
  followUpOf: MeetingLinkRow | null;
  /** Follow-up meetings booked from this one that the caller can see. */
  followUps: MeetingLinkRow[];
}

/** A read-only event from a connected Google or Outlook mailbox calendar (the older Meetings list). */
export interface MeetingCalendarExternal {
  id: string;
  title: string;
  startAt: string;
  endAt: string;
  joinUrl: string | null;
  provider: string;
}

/** Busy time on the company calendar (marked in Client Workspace or read from SampConnect). */
export interface MeetingCalendarBusy {
  id: string;
  source: 'MANUAL' | 'SAMPCONNECT';
  title: string | null;
  startAt: string;
  endAt: string;
  allDay: boolean;
}

export interface MeetingCalendarView {
  meetings: MeetingCenterRow[];
  external: MeetingCalendarExternal[];
  busy: MeetingCalendarBusy[];
  sampconnect: { connected: boolean; error: string | null; syncedAt: string | null; failedMeetings: number };
}

export interface MeetingOverview {
  timeZone: string;
  counts: {
    today: number;
    tomorrow: number;
    thisWeek: number;
    thisMonth: number;
    upcoming: number;
    completed: number;
    cancelled: number;
    pending: number;
    followUps: number;
  };
  next: MeetingCenterRow[];
  today: MeetingCenterRow[];
  /** Whether the SampConnect calendar is connected (meetings planned "through SampConnect" get their link there). */
  sampconnect: { connected: boolean; error: string | null };
}

export interface MeetingConflict {
  kind: 'meeting' | 'busy' | 'calendar';
  id: string;
  title: string;
  startAt: string;
  endAt: string;
  /** Who it clashes for (the organiser or a team member), when known. */
  people: string[];
}

/** One row of the SampConnect calendar sync log (ADR 0146, contract v2). */
export interface MeetingSyncLogRow {
  id: string;
  meetingId: string | null;
  referenceNo: string | null;
  subject: string | null;
  /** OUT = SampForce to SampConnect, IN = a webhook from SampConnect. */
  direction: 'IN' | 'OUT';
  action: string;
  status: 'OK' | 'FAILED' | 'SKIPPED';
  message: string | null;
  createdAt: string;
}

export const meetingSyncLogQuerySchema = z
  .object({
    meetingId: z.string().uuid().optional(),
    status: z.enum(['OK', 'FAILED', 'SKIPPED']).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .strict();

export interface MeetingSyncResult {
  connected: boolean;
  sent: number;
  failed: number;
  error: string | null;
}
