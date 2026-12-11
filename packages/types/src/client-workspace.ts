import { z } from 'zod';
import type { OrgClientAccess, OrgDocumentCategory, OrgMediaKind, OrgProfile } from './my-organization';
import type { OrgFolderIcon, OrgWebsite, OrgWebsiteLayout } from './org-library';
import type { OrgLink, OrgShowcaseDetails, OrgShowcaseKind } from './org-showcase';

/*
 * Client Workspace (ADR 0134): named client logins that open a read-only presentation of My Organization, with a
 * record of what each client does there, comments, reactions, chat and meeting requests.
 */

// ───────────── Sections of the client presentation ─────────────

/** ADR 0152 added `websites` (Company websites & digital presence) and `library` (the folders the organisation made). */
export const CLIENT_SECTIONS = ['overview', 'services', 'case_studies', 'websites', 'library', 'legal', 'credentials', 'presentations', 'platforms', 'team', 'media', 'additional', 'social', 'meetings'] as const;
export type ClientSection = (typeof CLIENT_SECTIONS)[number];
export const CLIENT_SECTION_LABELS: Record<ClientSection, string> = {
  overview: 'Company overview',
  services: 'Capabilities & services',
  case_studies: 'Case studies',
  websites: 'Our websites & brands',
  library: 'Document library',
  legal: 'Legal & corporate documents',
  credentials: 'Credentials & certifications',
  presentations: 'Presentations & company profile',
  platforms: 'Digital platforms',
  team: 'Our team',
  media: 'Videos & media',
  additional: 'Additional resources',
  social: 'Connect with us',
  meetings: 'Schedule a meeting',
};

/** Which presentation section a document belongs to, by category. Custom categories go to Additional resources. */
export const CLIENT_SECTION_OF_CATEGORY: Record<OrgDocumentCategory, ClientSection> = {
  legal: 'legal',
  registration: 'legal',
  tax: 'legal',
  policy: 'legal',
  credential: 'credentials',
  certification: 'credentials',
  membership: 'credentials',
  presentation: 'presentations',
  company_profile: 'presentations',
  brand: 'presentations',
  case_study: 'case_studies',
  research: 'services',
  service_profile: 'services',
  project_sample: 'services',
  media: 'media',
  financial: 'additional',
  other: 'additional',
};
/**
 * A document's section by the top folder it is in (ADR 0152): a built-in category's own section, and the Document
 * library for folders the organisation made (pass the top folder's key, not the document's own folder).
 */
export function clientSectionOfCategory(category: string): ClientSection {
  if (category.startsWith('custom:')) return 'library';
  return (CLIENT_SECTION_OF_CATEGORY as Record<string, ClientSection>)[category] ?? 'additional';
}
export const CLIENT_SECTION_OF_KIND: Record<OrgShowcaseKind, ClientSection> = {
  service: 'services',
  case_study: 'case_studies',
  platform: 'platforms',
  product_family: 'platforms',
  social: 'social',
  team: 'team',
  media: 'media',
  custom: 'additional',
};

// ───────────── Client accounts (team side) ─────────────

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();
const optionalUrl = z
  .string()
  .trim()
  .max(500)
  .transform((v) => (v === '' ? null : /^[a-z][a-z0-9+.-]*:\/\//i.test(v) ? v : `https://${v}`))
  .pipe(z.string().url('Enter a valid web address').refine((v) => /^https?:\/\//i.test(v), 'Use an http or https address').nullable())
  .nullable()
  .optional();
const optionalEmail = z.string().trim().toLowerCase().max(254).email('Enter a valid email').nullable().optional().or(z.literal('').transform(() => null));
const optionalPhone = z.string().trim().max(40).regex(/^\+?[0-9 ().-]{6,}$/, 'Enter a valid phone number').nullable().optional().or(z.literal('').transform(() => null));

/** 3 to 40 letters, digits, dots, dashes and underscores; the same for every organisation (one login page). */
export const CLIENT_USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]{2,39}$/;
export const clientUsernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(CLIENT_USERNAME_PATTERN, 'Use 3 to 40 letters, numbers, dots, dashes or underscores, starting with a letter or number');

/** A username suggestion from a brand name: "Binary Research" -> "binary_research_client". */
export function suggestClientUsername(name: string): string {
  const base = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 30);
  return `${base || 'client'}_client`.replace(/^_/, '');
}

export const CLIENT_PASSWORD_MIN = 10;
export const clientPasswordSchema = z.string().min(CLIENT_PASSWORD_MIN, 'Use at least 10 characters').max(200);

const accountFields = {
  companyName: z.string().trim().min(1, 'Enter the client company name').max(200),
  brandName: text(200),
  contactName: text(160),
  designation: text(160),
  email: optionalEmail,
  phone: optionalPhone,
  website: optionalUrl,
  industry: text(160),
  address: text(1000),
  internalNotes: text(5000),
  companyId: z.string().uuid().nullable().optional(),
  assignedUserIds: z.array(z.string().uuid()).max(50).optional(),
  hiddenSections: z.array(z.enum(CLIENT_SECTIONS)).max(CLIENT_SECTIONS.length).optional(),
  expiresAt: z
    .string()
    .trim()
    .transform((v) => (v === '' ? null : v))
    .pipe(z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').nullable())
    .nullable()
    .optional(),
};

export const clientAccountInputSchema = z
  .object({
    ...accountFields,
    /** Left out: one is made from the brand or company name. */
    username: clientUsernameSchema.optional(),
    /** Left out: a random one is generated and shown once. */
    password: clientPasswordSchema.optional(),
  })
  .strict();
export type ClientAccountInput = z.input<typeof clientAccountInputSchema>;

export const clientAccountUpdateSchema = z
  .object({
    ...accountFields,
    companyName: accountFields.companyName.optional(),
    username: clientUsernameSchema.optional(),
    status: z.enum(['ACTIVE', 'DISABLED']).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Change at least one thing');
export type ClientAccountUpdate = z.input<typeof clientAccountUpdateSchema>;

/** A new password: typed, or generated when left out. Signs the client out everywhere. */
export const clientPasswordResetSchema = z.object({ password: clientPasswordSchema.optional(), regenerateUsername: z.boolean().optional() }).strict();

export const CLIENT_ACCOUNT_STATES = ['active', 'disabled', 'expired', 'locked'] as const;
export type ClientAccountState = (typeof CLIENT_ACCOUNT_STATES)[number];
export const CLIENT_ACCOUNT_STATE_LABELS: Record<ClientAccountState, string> = { active: 'Active', disabled: 'Access disabled', expired: 'Expired', locked: 'Locked for 15 minutes' };

export interface ClientAccountRow {
  id: string;
  companyName: string;
  brandName: string | null;
  contactName: string | null;
  designation: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  industry: string | null;
  address: string | null;
  internalNotes: string | null;
  company: { id: string; name: string } | null;
  username: string;
  state: ClientAccountState;
  status: 'ACTIVE' | 'DISABLED';
  expiresAt: string | null;
  assigned: { id: string; name: string }[];
  hiddenSections: ClientSection[];
  hasPassword: boolean;
  passwordSetAt: string | null;
  lastLoginAt: string | null;
  lastSeenAt: string | null;
  /** A heartbeat in the last 90 seconds. */
  online: boolean;
  /** The section open at the last heartbeat, while online. */
  viewing: ClientSection | null;
  loginCount: number;
  stats: ClientEngagement;
  chat: { status: ClientChatStatus; priority: ClientChatPriority; assignee: { id: string; name: string } | null; unread: number; lastAt: string | null };
  createdBy: { id: string; name: string } | null;
  /** Whether the caller may change this login: managers, and the person who created it (ADR 0134). */
  canManage: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ClientEngagement {
  logins: number;
  sectionViews: number;
  documentViews: number;
  downloads: number;
  caseStudyViews: number;
  presentationViews: number;
  linkClicks: number;
  videoPlays: number;
  comments: number;
  reactions: number;
  meetings: number;
  messages: number;
}

/** What creating an account, resetting a password or making a password link returns: the secrets, shown once. */
export interface ClientCredentials {
  account: ClientAccountRow;
  username: string;
  /** Only when a password was generated or typed in this request. */
  password: string | null;
  loginUrl: string;
  /** A one-time link that shows the password once, when asked for. */
  passwordLink?: string | null;
  passwordLinkExpiresAt?: string | null;
}

export interface ClientWorkspaceAccess {
  /** Manages every client (Super Workspace, or a Manager Workspace with Manage on Administration). */
  manageAll: boolean;
  /** Edits My Organization (ADR 0100 rules). */
  canEditContent: boolean;
  canDelete: boolean;
}

export interface ClientWorkspaceOverview {
  access: ClientWorkspaceAccess;
  loginUrl: string;
  totals: { clients: number; active: number; online: number; logins7d: number; downloads7d: number; pendingComments: number; unreadMessages: number; upcomingMeetings: number; requestedMeetings: number };
  online: { id: string; companyName: string; viewing: ClientSection | null; lastSeenAt: string }[];
  recent: ClientActivityRow[];
  upcoming: ClientMeetingRow[];
  /** Activity per day for the last 14 days, oldest first. */
  daily: { day: string; logins: number; views: number; downloads: number }[];
  /** Documents downloaded most in the last 30 days. */
  topDocuments: { id: string; title: string; downloads: number; views: number }[];
  storageBytes: number;
  mailConfigured: boolean;
}

// ───────────── Activity ─────────────

export const CLIENT_ACTIVITY_TYPES = [
  'login', 'login_failed', 'logout', 'section_view', 'document_view', 'document_download', 'link_click', 'video_play', 'comment', 'comment_edited', 'comment_deleted',
  'reaction', 'message', 'meeting_requested', 'meeting_cancelled', 'access_requested', 'password_reset_requested', 'password_link_opened', 'password_changed',
] as const;
export type ClientActivityType = (typeof CLIENT_ACTIVITY_TYPES)[number];
export const CLIENT_ACTIVITY_LABELS: Record<ClientActivityType, string> = {
  login: 'Signed in',
  login_failed: 'Wrong password',
  logout: 'Signed out',
  section_view: 'Opened a section',
  document_view: 'Viewed a document',
  document_download: 'Downloaded a document',
  link_click: 'Opened a link',
  video_play: 'Played a video',
  comment: 'Commented',
  comment_edited: 'Edited a comment',
  comment_deleted: 'Deleted a comment',
  reaction: 'Reacted',
  message: 'Sent a message',
  meeting_requested: 'Asked for a meeting',
  meeting_cancelled: 'Cancelled a meeting',
  access_requested: 'Asked for access to a document',
  password_reset_requested: 'Asked for a new password',
  password_link_opened: 'Opened the password link',
  password_changed: 'Changed their password',
};

export const clientActivityQuerySchema = z.object({
  accountId: z.string().uuid().optional(),
  type: z.enum(CLIENT_ACTIVITY_TYPES).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  q: z.string().trim().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
  before: z.string().datetime().optional(),
});
export type ClientActivityQuery = z.infer<typeof clientActivityQuerySchema>;

export interface ClientActivityRow {
  id: string;
  type: ClientActivityType;
  label: string;
  client: { id: string; companyName: string };
  subjectType: string | null;
  subjectId: string | null;
  subjectTitle: string | null;
  detail: Record<string, unknown>;
  ip: string | null;
  device: string | null;
  createdAt: string;
}

/** What the client page reports as it is used. Views and downloads are recorded by the file routes themselves. */
export const clientEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('section_view'), section: z.enum(CLIENT_SECTIONS) }).strict(),
  z.object({ type: z.literal('link_click'), url: z.string().trim().max(1000), title: z.string().trim().max(200).optional(), subjectType: z.enum(['item', 'document', 'profile', 'social']).optional(), subjectId: z.string().uuid().optional() }).strict(),
  z.object({ type: z.literal('video_play'), title: z.string().trim().max(200), subjectType: z.enum(['item', 'document']), subjectId: z.string().uuid() }).strict(),
]);
export type ClientEvent = z.infer<typeof clientEventSchema>;
export const clientHeartbeatSchema = z.object({ section: z.enum(CLIENT_SECTIONS).optional() }).strict();

// ───────────── Comments and reactions ─────────────

export const CLIENT_SUBJECT_TYPES = ['document', 'item', 'section'] as const;
export type ClientSubjectType = (typeof CLIENT_SUBJECT_TYPES)[number];
export const CLIENT_REACTIONS = ['like', 'love', 'helpful', 'interested'] as const;
export type ClientReactionKind = (typeof CLIENT_REACTIONS)[number];
export const CLIENT_REACTION_LABELS: Record<ClientReactionKind, string> = { like: 'Like', love: 'Love', helpful: 'Helpful', interested: 'Interested' };
export const CLIENT_REACTION_EMOJI: Record<ClientReactionKind, string> = { like: '👍', love: '❤️', helpful: '💡', interested: '⭐' };

const subject = { subjectType: z.enum(CLIENT_SUBJECT_TYPES), subjectId: z.string().trim().min(1).max(60) };
export const clientCommentSchema = z.object({ ...subject, body: z.string().trim().min(1, 'Write your comment').max(4000) }).strict();
export const clientCommentEditSchema = z.object({ body: z.string().trim().min(1, 'Write your comment').max(4000) }).strict();
export const clientReactionSchema = z.object({ ...subject, kind: z.enum(CLIENT_REACTIONS) }).strict();
export const teamCommentReplySchema = z.object({ body: z.string().trim().min(1, 'Write your reply').max(4000), resolve: z.boolean().optional() }).strict();
export const teamCommentStatusSchema = z.object({ status: z.enum(['PENDING', 'RESOLVED']) }).strict();

export interface ClientCommentReply {
  id: string;
  by: 'client' | 'team';
  name: string;
  body: string;
  at: string;
}
export interface ClientCommentRow {
  id: string;
  client: { id: string; companyName: string };
  subjectType: ClientSubjectType;
  subjectId: string;
  subjectTitle: string;
  body: string;
  status: 'PENDING' | 'RESOLVED';
  replies: ClientCommentReply[];
  /** The client may still change or delete it (theirs, not yet answered). */
  mine?: boolean;
  editedAt: string | null;
  resolvedBy: { id: string; name: string } | null;
  resolvedAt: string | null;
  createdAt: string;
}
export const clientCommentQuerySchema = z.object({
  accountId: z.string().uuid().optional(),
  status: z.enum(['PENDING', 'RESOLVED']).optional(),
  q: z.string().trim().max(200).optional(),
});

export interface ClientReactionSummary {
  subjectType: ClientSubjectType;
  subjectId: string;
  subjectTitle: string;
  counts: Partial<Record<ClientReactionKind, number>>;
  /** Who reacted, for the team. */
  by: { client: { id: string; companyName: string }; kind: ClientReactionKind; at: string }[];
}

// ───────────── Chat ─────────────

export const CLIENT_CHAT_STATUSES = ['OPEN', 'PENDING', 'RESOLVED'] as const;
export type ClientChatStatus = (typeof CLIENT_CHAT_STATUSES)[number];
export const CLIENT_CHAT_STATUS_LABELS: Record<ClientChatStatus, string> = { OPEN: 'Open', PENDING: 'Waiting on us', RESOLVED: 'Resolved' };
export const CLIENT_CHAT_PRIORITIES = ['LOW', 'NORMAL', 'HIGH'] as const;
export type ClientChatPriority = (typeof CLIENT_CHAT_PRIORITIES)[number];
export const CLIENT_CHAT_PRIORITY_LABELS: Record<ClientChatPriority, string> = { LOW: 'Low', NORMAL: 'Normal', HIGH: 'High' };
export const CLIENT_MESSAGE_FILE_MAX_BYTES = 10 * 1024 * 1024;

export const clientMessageSchema = z
  .object({ body: z.string().trim().max(4000).default(''), documentId: z.string().uuid().nullable().optional() })
  .strict()
  .refine((v) => v.body.length > 0 || !!v.documentId, 'Write a message');
export const clientConversationUpdateSchema = z
  .object({ status: z.enum(CLIENT_CHAT_STATUSES).optional(), priority: z.enum(CLIENT_CHAT_PRIORITIES).optional(), assigneeId: z.string().uuid().nullable().optional() })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Change at least one thing');

export interface ClientMessageRow {
  id: string;
  fromClient: boolean;
  author: string;
  body: string;
  document: { id: string; title: string } | null;
  file: { name: string; type: string; size: number } | null;
  readAt: string | null;
  createdAt: string;
}

export interface ClientConversationRow {
  client: { id: string; companyName: string; brandName: string | null; contactName: string | null };
  status: ClientChatStatus;
  priority: ClientChatPriority;
  assignee: { id: string; name: string } | null;
  unread: number;
  last: { body: string; fromClient: boolean; at: string } | null;
}

// ───────────── Meetings ─────────────

export const CLIENT_MEETING_TYPES = ['introductory', 'business', 'capability', 'project', 'follow_up'] as const;
export type ClientMeetingType = (typeof CLIENT_MEETING_TYPES)[number];
export const CLIENT_MEETING_TYPE_LABELS: Record<ClientMeetingType, string> = {
  introductory: 'Introductory call',
  business: 'Business discussion',
  capability: 'Capability discussion',
  project: 'Project discussion',
  follow_up: 'Follow-up meeting',
};
/**
 * Every meeting status (ADR 0134, widened by ADR 0146 for the Meetings calendar). SCHEDULED: made by the team, not yet
 * confirmed by the client; RESCHEDULED: moved after it was scheduled or confirmed; REQUESTED: asked for by a client
 * and waiting for the team ("Pending confirmation" in Meetings).
 */
export const CLIENT_MEETING_STATUSES = ['REQUESTED', 'SCHEDULED', 'CONFIRMED', 'RESCHEDULED', 'REJECTED', 'CANCELLED', 'COMPLETED'] as const;
export type ClientMeetingStatus = (typeof CLIENT_MEETING_STATUSES)[number];
export const CLIENT_MEETING_STATUS_LABELS: Record<ClientMeetingStatus, string> = {
  REQUESTED: 'Requested',
  SCHEDULED: 'Scheduled',
  CONFIRMED: 'Confirmed',
  RESCHEDULED: 'Rescheduled',
  REJECTED: 'Declined',
  CANCELLED: 'Cancelled',
  COMPLETED: 'Completed',
};
/** Statuses of a meeting that is still going to happen: it takes its time on the calendar. */
export const OPEN_MEETING_STATUSES: readonly ClientMeetingStatus[] = ['REQUESTED', 'SCHEDULED', 'CONFIRMED', 'RESCHEDULED'];
export const isOpenMeeting = (status: string): boolean => (OPEN_MEETING_STATUSES as readonly string[]).includes(status);

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM');
export const clientAvailabilitySchema = z
  .object({
    timeZone: z.string().trim().min(1).max(64),
    /** 0 Sunday ... 6 Saturday. */
    days: z.array(z.number().int().min(0).max(6)).min(1, 'Pick at least one day').max(7),
    start: hhmm,
    end: hhmm,
    slotMinutes: z.number().int().min(15).max(240),
    bufferMinutes: z.number().int().min(0).max(120),
    noticeHours: z.number().int().min(0).max(24 * 14),
    daysAhead: z.number().int().min(1).max(120),
    blockedDates: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).max(366),
    types: z.array(z.enum(CLIENT_MEETING_TYPES)).min(1, 'Offer at least one meeting type'),
  })
  .strict()
  .refine((v) => v.start < v.end, { message: 'The day must end after it starts', path: ['end'] });
export type ClientAvailability = z.infer<typeof clientAvailabilitySchema>;
export const DEFAULT_CLIENT_AVAILABILITY: ClientAvailability = {
  timeZone: 'Asia/Kolkata',
  days: [1, 2, 3, 4, 5],
  start: '10:00',
  end: '18:00',
  slotMinutes: 30,
  bufferMinutes: 15,
  noticeHours: 12,
  daysAhead: 30,
  blockedDates: [],
  types: [...CLIENT_MEETING_TYPES],
};

export const clientMeetingRequestSchema = z
  .object({
    type: z.enum(CLIENT_MEETING_TYPES),
    /** The meeting's title (shown everywhere as the meeting's name). */
    subject: z.string().trim().min(1, 'Give the meeting a title').max(200),
    /** What the meeting is about, in a line or two. */
    description: text(3000),
    /** The points the client wants to discuss (ADR 0150): kept as the meeting's agenda, so Meetings and SampConnect show it. */
    agenda: text(5000),
    preferredContact: text(200),
    startAt: z.string().datetime(),
    timeZone: z.string().trim().min(1).max(64),
  })
  .strict();
export const teamMeetingUpdateSchema = z
  .object({
    action: z.enum(['confirm', 'reject', 'cancel', 'reschedule', 'complete', 'assign']),
    meetingLink: optionalUrl,
    note: text(2000),
    startAt: z.string().datetime().optional(),
    assignedUserIds: z.array(z.string().uuid()).max(20).optional(),
  })
  .strict()
  .refine((v) => v.action !== 'reschedule' || !!v.startAt, { message: 'Pick the new time', path: ['startAt'] });

export interface ClientMeetingRow {
  id: string;
  client: { id: string; companyName: string };
  type: ClientMeetingType;
  subject: string;
  description: string | null;
  /** Discussion points (the meeting's agenda). */
  agenda: string | null;
  preferredContact: string | null;
  startAt: string;
  endAt: string;
  clientTimeZone: string;
  status: ClientMeetingStatus;
  assigned: { id: string; name: string }[];
  meetingLink: string | null;
  teamNote: string | null;
  cancelledBy: 'client' | 'team' | null;
  /** SampConnect calendar sync for the team (never shown to clients); null when no calendar is connected. */
  calendarSync?: { state: ClientCalendarSyncState; error: string | null; syncedAt: string | null } | null;
  createdAt: string;
}

export interface ClientSlotDay {
  /** YYYY-MM-DD in the organisation's time zone. */
  day: string;
  /** Free start times, as ISO instants. */
  slots: string[];
}

// ───────────── Company booking calendar (ADR 0134) ─────────────

/** The SampConnect calendar integration's catalogue key (a new connection; the existing SampConnect entry is untouched). */
export const SAMPCONNECT_CALENDAR_KEY = 'sampconnect_calendar';
export const CLIENT_CALENDAR_SOURCES = ['MANUAL', 'SAMPCONNECT'] as const;
export type ClientCalendarSource = (typeof CLIENT_CALENDAR_SOURCES)[number];
export const CLIENT_CALENDAR_SYNC_STATES = ['PENDING', 'SYNCED', 'FAILED'] as const;
export type ClientCalendarSyncState = (typeof CLIENT_CALENDAR_SYNC_STATES)[number];
export const CLIENT_CALENDAR_SYNC_LABELS: Record<ClientCalendarSyncState, string> = { PENDING: 'Sending to SampConnect', SYNCED: 'In SampConnect', FAILED: 'Not in SampConnect yet' };

/** Mark a busy time (or whole days) on the company booking calendar. */
export const clientCalendarBlockSchema = z
  .object({
    title: text(200),
    startAt: z.string().datetime(),
    endAt: z.string().datetime(),
    allDay: z.boolean().optional(),
    userId: z.string().uuid().nullable().optional(),
  })
  .strict()
  .refine((v) => new Date(v.endAt) > new Date(v.startAt), { message: 'The busy time must end after it starts', path: ['endAt'] })
  .refine((v) => new Date(v.endAt).getTime() - new Date(v.startAt).getTime() <= 62 * 86_400_000, { message: 'Mark at most 62 days at once', path: ['endAt'] });
export const clientCalendarQuerySchema = z.object({ from: z.string().datetime(), to: z.string().datetime() }).strict()
  .refine((v) => new Date(v.to) > new Date(v.from) && new Date(v.to).getTime() - new Date(v.from).getTime() <= 62 * 86_400_000, { message: 'Ask for up to 62 days', path: ['to'] });

export interface ClientCalendarBlockRow {
  id: string;
  source: ClientCalendarSource;
  title: string | null;
  startAt: string;
  endAt: string;
  allDay: boolean;
  user: { id: string; name: string } | null;
  createdBy: { id: string; name: string } | null;
}

export interface ClientCalendarConnection {
  /** A live SampConnect calendar connection exists. */
  connected: boolean;
  connectionId: string | null;
  /** Last successful read of SampConnect busy times. */
  syncedAt: string | null;
  /** The last read's error, when it failed (slots then use the last busy times read). */
  error: string | null;
  /** Meetings that could not be sent yet (retried automatically). */
  failedMeetings: number;
}

export interface ClientCalendarView {
  availability: ClientAvailability;
  meetings: ClientMeetingRow[];
  blocks: ClientCalendarBlockRow[];
  /** Free slots in the range, exactly as clients see them. */
  free: ClientSlotDay[];
  sampconnect: ClientCalendarConnection;
}

// ───────────── Settings and notifications ─────────────

export const CLIENT_NOTIFY_EVENTS = ['login', 'download', 'comment', 'reaction', 'message', 'meeting', 'access_request', 'password_reset'] as const;
export type ClientNotifyEvent = (typeof CLIENT_NOTIFY_EVENTS)[number];
export const CLIENT_NOTIFY_LABELS: Record<ClientNotifyEvent, string> = {
  login: 'A client signs in',
  download: 'A client downloads a document',
  comment: 'A client comments',
  reaction: 'A client reacts',
  message: 'A client sends a chat message',
  meeting: 'A client asks for, or cancels, a meeting',
  access_request: 'A client asks for access to a document',
  password_reset: 'A client asks for a new password',
};
export type ClientNotifyPrefs = Record<ClientNotifyEvent, { inApp: boolean; email: boolean }>;
export const DEFAULT_CLIENT_NOTIFY: ClientNotifyPrefs = {
  login: { inApp: true, email: false },
  download: { inApp: true, email: false },
  comment: { inApp: true, email: true },
  reaction: { inApp: true, email: false },
  message: { inApp: true, email: true },
  meeting: { inApp: true, email: true },
  access_request: { inApp: true, email: true },
  password_reset: { inApp: true, email: true },
};
const pref = z.object({ inApp: z.boolean(), email: z.boolean() }).strict();
export const clientWorkspaceSettingsSchema = z
  .object({
    availability: clientAvailabilitySchema.optional(),
    notify: z.object(Object.fromEntries(CLIENT_NOTIFY_EVENTS.map((e) => [e, pref.optional()])) as Record<ClientNotifyEvent, z.ZodOptional<typeof pref>>).strict().optional(),
    welcome: text(2000),
  })
  .strict();
export interface ClientWorkspaceSettings {
  availability: ClientAvailability;
  notify: ClientNotifyPrefs;
  welcome: string | null;
}

// ───────────── The client's side ─────────────

export const clientLoginSchema = z.object({ username: z.string().trim().toLowerCase().min(1, 'Enter your username').max(60), password: z.string().min(1, 'Enter your password').max(200) }).strict();
export const clientForgotSchema = z.object({ username: z.string().trim().toLowerCase().min(1, 'Enter your username').max(60) }).strict();
export const clientResetSchema = z.object({ token: z.string().min(20).max(300), password: clientPasswordSchema }).strict();
export const clientChangePasswordSchema = z.object({ current: z.string().min(1, 'Enter your current password').max(200), password: clientPasswordSchema }).strict();

export interface ClientMe {
  client: { companyName: string; brandName: string | null; contactName: string | null; username: string };
  organization: { brandName: string; logoUrl: string | null };
}

export interface ClientDocument {
  id: string;
  title: string;
  category: string;
  categoryLabel: string;
  /** ADR 0152: the folder's place, top folder first. */
  folderPath: string[];
  countryCode: string | null;
  section: ClientSection;
  description: string | null;
  issueDate: string | null;
  expiryDate: string | null;
  tags: string[];
  /** Restricted and not granted to this client: only the title shows, with "Ask for access". */
  locked: boolean;
  requested: boolean;
  access: OrgClientAccess;
  fileName: string | null;
  contentType: string | null;
  sizeBytes: number;
  media: OrgMediaKind | 'link';
  previewable: boolean;
  externalUrl: string | null;
  version: number;
  updatedAt: string;
}

export interface ClientItem {
  id: string;
  kind: OrgShowcaseKind;
  section: ClientSection;
  parentId: string | null;
  title: string;
  subtitle: string | null;
  summary: string | null;
  body: string | null;
  details: OrgShowcaseDetails;
  url: string | null;
  videoUrl: string | null;
  links: OrgLink[];
  /** Supporting documents this client may open (others are left out). */
  documentIds: string[];
  imageUrl: string | null;
}

/** A folder of the Document library as a client sees it (ADR 0152): only folders with something the client can see. */
export interface ClientFolder {
  key: string;
  label: string;
  description: string | null;
  icon: OrgFolderIcon | null;
  parentKey: string | null;
  byCountry: boolean;
  /** Countries always listed in a country-wise folder. */
  countries: string[];
  section: ClientSection;
}

/** A website profile as clients see it: no client list, no internal fields. */
export type ClientWebsite = Omit<OrgWebsite, 'clientAccess' | 'clientIds' | 'updatedBy' | 'createdAt'>;

export interface ClientPresentation {
  me: ClientMe;
  /** ADR 0152 */
  folders: ClientFolder[];
  websites: ClientWebsite[];
  sectionText: { websitesTitle: string | null; websitesIntro: string | null; websitesLayout: OrgWebsiteLayout; libraryTitle: string | null; libraryIntro: string | null };
  organization: Partial<OrgProfile> & { brandName: string; logoUrl: string | null };
  sections: ClientSection[];
  items: ClientItem[];
  documents: ClientDocument[];
  reactions: Record<string, Partial<Record<ClientReactionKind, number>>>;
  myReactions: Record<string, ClientReactionKind[]>;
  comments: Record<string, number>;
  welcome: string | null;
  meetingTypes: ClientMeetingType[];
  teamContacts: string[];
  unreadMessages: number;
}

/** `${subjectType}:${subjectId}`, the key reactions and comments are counted by. */
export const clientSubjectKey = (type: ClientSubjectType, id: string) => `${type}:${id}`;

export const CLIENT_SESSION_HEADER_NOTE = 'Your sign-ins, the sections you open, the documents you view or download, links you open, comments, reactions, messages and meeting requests are recorded and visible to the team that invited you.';
