import { z } from 'zod';
import type { StaffCard } from './recognition';
import type { WorkspaceLevel } from './workspaces';

/*
 * WorkPulse – Daily Work Status (ADR 0126). Every executive and manager keeps a daily work journal: notes in fixed
 * sections plus individual activities (calls, meetings, off-site visits...). At the end of the day they submit it to the
 * people they report to; it then becomes read-only, with amendments kept as new versions next to the original. The
 * people above review it (comment, ask for clarification or a correction, mark it reviewed) but can never change it.
 * Reminders go out before the office closes, by the working hours the Super Workspace (and, where allowed, a manager
 * for its team) sets. Nothing here is decided by AI, and WorkPulse never claims a call was made by a dialer: every
 * activity is what the person recorded.
 */

// ───────────── Activity categories ─────────────

export const WORK_CATEGORY_GROUPS = ['SALES', 'MEETINGS', 'INTERNAL', 'OTHER'] as const;
export type WorkCategoryGroup = (typeof WORK_CATEGORY_GROUPS)[number];
export const WORK_CATEGORY_GROUP_LABEL: Record<WorkCategoryGroup, string> = {
  SALES: 'Sales & Business Development',
  MEETINGS: 'Meetings & Field Activities',
  INTERNAL: 'Internal Activities',
  OTHER: 'Other Activities',
};

/**
 * What kind of work a category is. The kind picks the extra fields of the activity form (a call's number and
 * duration, an off-site meeting's address) and what it counts as in the summaries.
 */
export const WORK_ACTIVITY_KINDS = ['CALL', 'FOLLOW_UP', 'EMAIL', 'MEETING', 'OFFSITE', 'GENERAL'] as const;
export type WorkActivityKind = (typeof WORK_ACTIVITY_KINDS)[number];
export const WORK_ACTIVITY_KIND_LABEL: Record<WorkActivityKind, string> = {
  CALL: 'Client call',
  FOLLOW_UP: 'Follow-up',
  EMAIL: 'Email',
  MEETING: 'Meeting',
  OFFSITE: 'Off-site meeting',
  GENERAL: 'General work',
};

export interface PulseCategory {
  key: string;
  label: string;
  group: WorkCategoryGroup;
  kind: WorkActivityKind;
  /** A colour for the calendar and timeline, #rrggbb. */
  colour: string;
  builtIn: boolean;
  /** Hidden categories stay on old activities but are not offered for new ones. */
  hidden: boolean;
}

type BuiltIn = Omit<PulseCategory, 'builtIn' | 'hidden'>;
const c = (key: string, label: string, group: WorkCategoryGroup, kind: WorkActivityKind, colour: string): BuiltIn => ({ key, label, group, kind, colour });

/** The categories every organisation starts with (Kunal's WorkPulse spec, section 4.4). "Lead" is never shown (ADR 0096). */
export const BUILT_IN_WORK_CATEGORIES: readonly BuiltIn[] = [
  c('client_calls', 'Client Calls', 'SALES', 'CALL', '#dc2626'),
  c('new_client_outreach', 'New Client Outreach', 'SALES', 'GENERAL', '#ea580c'),
  c('follow_up_calls', 'Follow-up Calls', 'SALES', 'FOLLOW_UP', '#f59e0b'),
  c('email_communication', 'Email Communication', 'SALES', 'EMAIL', '#0284c7'),
  c('business_development_meetings', 'Business Development Meetings', 'SALES', 'MEETING', '#7c3aed'),
  c('proposal_discussions', 'Proposal Discussions', 'SALES', 'MEETING', '#9333ea'),
  c('prospect_generation', 'Prospect Generation', 'SALES', 'GENERAL', '#e11d48'),
  c('client_acquisition', 'Client Acquisition', 'SALES', 'GENERAL', '#be123c'),
  c('online_meetings', 'Online Meetings', 'MEETINGS', 'MEETING', '#2563eb'),
  c('offline_meetings', 'Offline Meetings', 'MEETINGS', 'MEETING', '#4f46e5'),
  c('offsite_meetings', 'Off-Site Meetings', 'MEETINGS', 'OFFSITE', '#16a34a'),
  c('client_office_visits', 'Client Office Visits', 'MEETINGS', 'OFFSITE', '#15803d'),
  c('business_conferences', 'Business Conferences', 'MEETINGS', 'OFFSITE', '#0d9488'),
  c('industry_events', 'Industry Events', 'MEETINGS', 'OFFSITE', '#0f766e'),
  c('vendor_meetings', 'Vendor Meetings', 'MEETINGS', 'MEETING', '#6366f1'),
  c('internal_team_meetings', 'Internal Team Meetings', 'INTERNAL', 'MEETING', '#64748b'),
  c('manager_discussions', 'Manager Discussions', 'INTERNAL', 'MEETING', '#475569'),
  c('training_sessions', 'Training Sessions', 'INTERNAL', 'GENERAL', '#0891b2'),
  c('research_activities', 'Research Activities', 'INTERNAL', 'GENERAL', '#0369a1'),
  c('documentation', 'Documentation', 'INTERNAL', 'GENERAL', '#78716c'),
  c('reporting', 'Reporting', 'INTERNAL', 'GENERAL', '#57534e'),
  c('administrative_work', 'Administrative Work', 'INTERNAL', 'GENERAL', '#a8a29e'),
  c('travel', 'Travel', 'OTHER', 'GENERAL', '#84cc16'),
  c('unplanned_activities', 'Unplanned Activities', 'OTHER', 'GENERAL', '#d946ef'),
  c('urgent_tasks', 'Urgent Tasks', 'OTHER', 'GENERAL', '#b91c1c'),
  c('other', 'Other', 'OTHER', 'GENERAL', '#71717a'),
];
export const BUILT_IN_WORK_CATEGORY_KEYS = new Set(BUILT_IN_WORK_CATEGORIES.map((b) => b.key));

const colourSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Pick a colour');
export const workCategoryCreateSchema = z
  .object({
    label: z.string().trim().min(2, 'Give the category a name').max(60),
    group: z.enum(WORK_CATEGORY_GROUPS),
    kind: z.enum(WORK_ACTIVITY_KINDS).default('GENERAL'),
    colour: colourSchema.default('#71717a'),
  })
  .strict();
export type WorkCategoryCreateInput = z.input<typeof workCategoryCreateSchema>;
export const workCategoryUpdateSchema = z
  .object({ label: z.string().trim().min(2).max(60).optional(), group: z.enum(WORK_CATEGORY_GROUPS).optional(), colour: colourSchema.optional(), hidden: z.boolean().optional() })
  .strict();
export type WorkCategoryUpdateInput = z.infer<typeof workCategoryUpdateSchema>;

// ───────────── Daily notes ─────────────

/** The notepad's sections (spec 4.2), in the order they show. `otherNotes` is the open-ended field. */
export const WORK_NOTE_SECTIONS = [
  'todaysActivities',
  'workCompleted',
  'callsMade',
  'clientDiscussions',
  'meetingsAttended',
  'followUpsCompleted',
  'emailsSent',
  'newOpportunities',
  'challenges',
  'pendingActivities',
  'tomorrowsPlan',
  'remarks',
  'otherNotes',
] as const;
export type WorkNoteSection = (typeof WORK_NOTE_SECTIONS)[number];
export const WORK_NOTE_SECTION_LABEL: Record<WorkNoteSection, string> = {
  todaysActivities: 'Today’s Activities',
  workCompleted: 'Work Completed',
  callsMade: 'Calls Made',
  clientDiscussions: 'Client Discussions',
  meetingsAttended: 'Meetings Attended',
  followUpsCompleted: 'Follow-ups Completed',
  emailsSent: 'Emails Sent',
  newOpportunities: 'New Business Opportunities',
  challenges: 'Challenges Faced',
  pendingActivities: 'Pending Activities',
  tomorrowsPlan: 'Tomorrow’s Planned Activities',
  remarks: 'Additional Remarks',
  otherNotes: 'Other notes',
};
export type WorkNotes = Partial<Record<WorkNoteSection, string>>;
const NOTE_MAX = 10_000;
export const workNotesSchema = z
  .object(Object.fromEntries(WORK_NOTE_SECTIONS.map((s) => [s, z.string().max(NOTE_MAX, 'This section is too long').optional()])) as Record<WorkNoteSection, z.ZodOptional<z.ZodString>>)
  .strict();

// ───────────── Activities ─────────────

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 14:30');
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-12-09');
const text = (max: number) => z.string().trim().max(max).nullish().transform((v) => (v ? v : null));

export const workActivitySchema = z
  .object({
    title: z.string().trim().min(2, 'Give the activity a title').max(160),
    categoryKey: z.string().min(1).max(60),
    description: text(5000),
    startTime: hhmm.nullish().transform((v) => v ?? null),
    endTime: hhmm.nullish().transform((v) => v ?? null),
    /** Usually the report's day; an off-site meeting can be recorded for the day it happened. */
    activityDate: isoDay.nullish().transform((v) => v ?? null),
    companyId: z.string().uuid().nullish().transform((v) => v ?? null),
    contactId: z.string().uuid().nullish().transform((v) => v ?? null),
    /** Typed when the company or person is not in the CRM. */
    companyName: text(200),
    contactName: text(160),
    contactNumber: text(40),
    location: text(200),
    address: text(500),
    purpose: text(1000),
    outcome: text(2000),
    /** Calls: minutes on the call, as the person recorded it. */
    durationMinutes: z.number().int().min(0).max(1440).nullish().transform((v) => v ?? null),
    followUpRequired: z.boolean().default(false),
    followUpDate: isoDay.nullish().transform((v) => v ?? null),
    remarks: text(2000),
    /** An Assigned Target this work was towards (optional). It never counts as achievement by itself. */
    targetId: z.string().uuid().nullish().transform((v) => v ?? null),
    /** How much of the target's measure the person says this activity produced ("3 qualified companies"). */
    targetQuantity: z.number().min(0).max(1e9).nullish().transform((v) => v ?? null),
  })
  .strict()
  .superRefine((a, ctx) => {
    if (a.startTime && a.endTime && a.endTime < a.startTime) ctx.addIssue({ code: 'custom', path: ['endTime'], message: 'The end time is before the start time.' });
    if (a.targetQuantity !== null && !a.targetId) ctx.addIssue({ code: 'custom', path: ['targetId'], message: 'Choose the target first.' });
  });
export type WorkActivityInput = z.input<typeof workActivitySchema>;

export interface WorkAttachmentRow {
  id: string;
  name: string;
  contentType: string;
  sizeBytes: number;
  uploadedAt: string;
}

export interface WorkActivityRow {
  id: string;
  title: string;
  category: PulseCategory;
  description: string | null;
  startTime: string | null;
  endTime: string | null;
  activityDate: string;
  company: { id: string | null; name: string } | null;
  contact: { id: string | null; name: string } | null;
  contactNumber: string | null;
  location: string | null;
  address: string | null;
  purpose: string | null;
  outcome: string | null;
  durationMinutes: number | null;
  followUpRequired: boolean;
  followUpDate: string | null;
  remarks: string | null;
  target: { id: string; label: string } | null;
  targetQuantity: number | null;
  attachments: WorkAttachmentRow[];
  createdAt: string;
  updatedAt: string;
}

/** Files on an activity: documents, images and spreadsheets, up to 10 MB each and 5 per activity. */
export const WORK_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
export const WORK_ATTACHMENTS_PER_ACTIVITY = 5;

// ───────────── Reports ─────────────

/**
 * DRAFT while the person writes it; SUBMITTED once sent; UNDER_REVIEW when a reviewer has started on it (commented);
 * CLARIFICATION_REQUIRED when a reviewer asked a question or for a correction; AMENDMENT_SUBMITTED after the person sent
 * an amended version; REVIEWED when a reviewer marked it done.
 */
export const WORK_REPORT_STATUSES = ['DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'CLARIFICATION_REQUIRED', 'AMENDMENT_SUBMITTED', 'REVIEWED'] as const;
export type WorkReportStatus = (typeof WORK_REPORT_STATUSES)[number];
export const WORK_REPORT_STATUS_LABEL: Record<WorkReportStatus, string> = {
  DRAFT: 'Draft',
  SUBMITTED: 'Submitted',
  UNDER_REVIEW: 'Under review',
  CLARIFICATION_REQUIRED: 'Clarification required',
  AMENDMENT_SUBMITTED: 'Amendment submitted',
  REVIEWED: 'Reviewed',
};
export const SUBMITTED_STATUSES: readonly WorkReportStatus[] = ['SUBMITTED', 'UNDER_REVIEW', 'CLARIFICATION_REQUIRED', 'AMENDMENT_SUBMITTED', 'REVIEWED'];

/** A person's state for one day, on cards and lists. */
export const WORK_DAY_STATES = ['SUBMITTED', 'REVIEWED', 'IN_PROGRESS', 'PENDING', 'NOT_SUBMITTED', 'ON_LEAVE', 'DAY_OFF', 'NOT_SCHEDULED'] as const;
export type WorkDayState = (typeof WORK_DAY_STATES)[number];
export const WORK_DAY_STATE_LABEL: Record<WorkDayState, string> = {
  SUBMITTED: 'Submitted',
  REVIEWED: 'Reviewed',
  IN_PROGRESS: 'In progress',
  PENDING: 'Pending',
  NOT_SUBMITTED: 'Not submitted',
  ON_LEAVE: 'On leave',
  DAY_OFF: 'Day off',
  NOT_SCHEDULED: 'Not scheduled',
};

export interface PulseCounts {
  activities: number;
  calls: number;
  meetings: number;
  offsite: number;
  followUps: number;
  emails: number;
  /** Activities marked as needing a follow-up that has not been recorded yet. */
  pending: number;
  /** Minutes covered by activities with a start and end time. Unrecorded time is never read as inactivity. */
  minutesRecorded: number;
}

export const WORK_COMMENT_KINDS = ['COMMENT', 'CLARIFICATION_REQUEST', 'CORRECTION_REQUEST', 'REPLY', 'AMENDMENT', 'REVIEWED'] as const;
export type WorkCommentKind = (typeof WORK_COMMENT_KINDS)[number];

export interface WorkCommentRow {
  id: string;
  kind: WorkCommentKind;
  body: string;
  author: { id: string; name: string };
  /** The version of the report the comment was made on. */
  version: number;
  createdAt: string;
}

export interface WorkRevisionRow {
  version: number;
  kind: 'SUBMITTED' | 'AMENDED';
  reason: string | null;
  at: string;
  by: { id: string; name: string };
  notes: WorkNotes;
  activities: WorkActivityRow[];
}

export interface WorkReportHeader {
  title: string;
  person: StaffCard;
  day: string;
  /** 1 = Monday ... 7 = Sunday. */
  weekday: number;
  timeZone: string;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface WorkReportDetail {
  id: string | null;
  header: WorkReportHeader;
  status: WorkReportStatus;
  /** The state on cards (counts leave and the deadline). */
  state: WorkDayState;
  notes: WorkNotes;
  activities: WorkActivityRow[];
  counts: PulseCounts;
  version: number;
  submittedAt: string | null;
  firstSubmittedAt: string | null;
  reviewedAt: string | null;
  reviewedBy: { id: string; name: string } | null;
  /** The people it went to when it was submitted. */
  sentTo: { id: string; name: string }[];
  comments: WorkCommentRow[];
  /** The submitted versions, the original first. */
  revisions: WorkRevisionRow[];
  /** Today's deadline for this person, as an instant, or null on a day off. */
  deadlineAt: string | null;
  /** What the caller may do. */
  can: { edit: boolean; submit: boolean; amend: boolean; review: boolean; reply: boolean };
}

export const workReportSaveSchema = z.object({ notes: workNotesSchema }).strict();
export type WorkReportSaveInput = z.infer<typeof workReportSaveSchema>;

export const workAmendSchema = z
  .object({ notes: workNotesSchema, reason: z.string().trim().min(3, 'Say what you changed and why').max(1000) })
  .strict();
export type WorkAmendInput = z.infer<typeof workAmendSchema>;
/** An amendment as sent: the notes, the reason, and every activity as it should now read (with its id to keep it). */
export const workAmendRequestSchema = workAmendSchema.extend({
  activities: z.array(z.object({ id: z.string().uuid().optional() }).passthrough()).max(200),
});
export type WorkAmendRequest = z.infer<typeof workAmendRequestSchema>;

export const WORK_REVIEW_ACTIONS = ['COMMENT', 'CLARIFICATION_REQUEST', 'CORRECTION_REQUEST', 'REVIEWED'] as const;
export type WorkReviewAction = (typeof WORK_REVIEW_ACTIONS)[number];
export const workReviewSchema = z
  .object({ action: z.enum(WORK_REVIEW_ACTIONS), body: z.string().trim().max(3000).default('') })
  .strict()
  .superRefine((r, ctx) => {
    if (r.action !== 'REVIEWED' && r.body.length < 2) ctx.addIssue({ code: 'custom', path: ['body'], message: 'Write your comment' });
  });
export type WorkReviewInput = z.input<typeof workReviewSchema>;
export const workReplySchema = z.object({ body: z.string().trim().min(2, 'Write your reply').max(3000) }).strict();

// ───────────── People and overview ─────────────

export interface WorkPersonDay {
  person: StaffCard;
  day: string;
  state: WorkDayState;
  reportId: string | null;
  status: WorkReportStatus | null;
  counts: PulseCounts;
  submittedAt: string | null;
  updatedAt: string | null;
  /** From Team status (check-in), when the person checked in today: WORKING, ON_BREAK, AWAY, CHECKED_OUT... */
  presence: string | null;
  exception: { kind: WorkExceptionKind; note: string | null } | null;
}

export interface WorkDepartmentRow {
  name: string;
  people: number;
  submitted: number;
  pending: number;
  notSubmitted: number;
  onLeave: number;
}

export interface WorkManagerCard {
  manager: StaffCard;
  own: WorkPersonDay | null;
  team: number;
  submitted: number;
  pending: number;
  reviewed: number;
  awaitingReview: number;
}

export interface WorkOverview {
  day: string;
  today: string;
  scope: 'ORGANISATION' | 'TEAM' | 'SELF';
  level: WorkspaceLevel;
  isSuper: boolean;
  summary: {
    people: number;
    managers: number;
    executives: number;
    submitted: number;
    pending: number;
    notSubmitted: number;
    inProgress: number;
    onLeave: number;
    reviewed: number;
    awaitingReview: number;
    clarification: number;
    /** People checked in and working right now (Team status); null when nobody uses check-in. */
    workingNow: number | null;
    activities: number;
    upcomingMeetings: number;
    offsiteToday: number;
  };
  /** The caller's own day (null for a Super Workspace administrator who does not report). */
  me: WorkPersonDay | null;
  people: WorkPersonDay[];
  departments: WorkDepartmentRow[];
  managers: WorkManagerCard[];
  upcoming: { person: { id: string; name: string }; activityId: string; title: string; startTime: string | null; location: string | null; kind: WorkActivityKind }[];
  deadline: { at: string | null; time: string | null; workingDay: boolean };
}

// ───────────── History ─────────────

export const WORK_RANGES = ['TODAY', 'YESTERDAY', 'THIS_WEEK', 'LAST_WEEK', 'THIS_MONTH', 'LAST_MONTH', 'CUSTOM'] as const;
export type WorkRange = (typeof WORK_RANGES)[number];
export const WORK_RANGE_LABEL: Record<WorkRange, string> = {
  TODAY: 'Today',
  YESTERDAY: 'Yesterday',
  THIS_WEEK: 'Current week',
  LAST_WEEK: 'Previous week',
  THIS_MONTH: 'Current month',
  LAST_MONTH: 'Previous month',
  CUSTOM: 'Custom range',
};
/** A history or export covers at most a year. */
export const WORK_RANGE_MAX_DAYS = 366;

export const workHistoryQuerySchema = z
  .object({
    userId: z.string().uuid().optional(),
    range: z.enum(WORK_RANGES).default('THIS_MONTH'),
    from: isoDay.optional(),
    to: isoDay.optional(),
    status: z.enum(WORK_REPORT_STATUSES).optional(),
    department: z.string().max(120).optional(),
    managerId: z.string().uuid().optional(),
  })
  .superRefine((q, ctx) => {
    if (q.range === 'CUSTOM' && (!q.from || !q.to)) ctx.addIssue({ code: 'custom', path: ['from'], message: 'Choose the first and last day.' });
    if (q.from && q.to && q.to < q.from) ctx.addIssue({ code: 'custom', path: ['to'], message: 'The last day is before the first day.' });
  });
export type WorkHistoryQuery = z.infer<typeof workHistoryQuerySchema>;

export interface WorkHistoryRow {
  id: string;
  person: { id: string; name: string };
  day: string;
  title: string;
  status: WorkReportStatus;
  counts: PulseCounts;
  submittedAt: string | null;
  version: number;
  reviewedBy: { id: string; name: string } | null;
  /** A short extract of the day's notes. */
  summary: string;
}

export interface WorkHistory {
  from: string;
  to: string;
  person: StaffCard | null;
  rows: WorkHistoryRow[];
  totals: PulseCounts & { reports: number; submitted: number; reviewed: number };
  /** People the caller may choose in the filter. */
  people: { id: string; name: string; level: WorkspaceLevel; department: string | null }[];
}

export interface WorkCalendarItem {
  id: string;
  reportId: string;
  person: { id: string; name: string };
  day: string;
  title: string;
  startTime: string | null;
  endTime: string | null;
  category: PulseCategory;
  location: string | null;
  company: string | null;
}

export interface WorkCalendar {
  from: string;
  to: string;
  items: WorkCalendarItem[];
  /** Days each person submitted on, for the month view's dots. */
  submittedDays: { userId: string; day: string; status: WorkReportStatus }[];
}

export interface WorkAnalytics {
  from: string;
  to: string;
  /** Per working day: people expected, submitted on time, late, missing. */
  daily: { day: string; expected: number; onTime: number; late: number; missing: number }[];
  byCategory: { category: PulseCategory; activities: number; minutes: number }[];
  byDepartment: { name: string; expected: number; submitted: number; rate: number }[];
  byManager: { manager: { id: string; name: string }; expected: number; submitted: number; reviewed: number; rate: number }[];
  people: { person: { id: string; name: string }; expected: number; submitted: number; onTime: number; activities: number; rate: number }[];
  totals: { expected: number; submitted: number; onTime: number; late: number; missing: number; reviewed: number; rate: number };
}

// ───────────── Schedule, reminders and exceptions ─────────────

/** ISO weekdays (1 = Monday). */
export const workDaysSchema = z.array(z.number().int().min(1).max(7)).max(7);

export const workScheduleSchema = z
  .object({
    officeStart: hhmm,
    officeEnd: hhmm,
    /** The latest time to submit, usually the office closing time. */
    deadline: hhmm,
    /** Up to three reminders before the deadline (first, second, final), as times of day. */
    reminders: z.array(hhmm).max(3),
    workingDays: workDaysSchema,
  })
  .strict()
  .superRefine((s, ctx) => {
    if (s.officeEnd <= s.officeStart) ctx.addIssue({ code: 'custom', path: ['officeEnd'], message: 'The office must close after it opens.' });
    if (s.deadline <= s.officeStart) ctx.addIssue({ code: 'custom', path: ['deadline'], message: 'The deadline must be after the office opens.' });
    s.reminders.forEach((r, i) => {
      if (r >= s.deadline) ctx.addIssue({ code: 'custom', path: ['reminders', i], message: 'A reminder must come before the deadline.' });
    });
  });
export type WorkSchedule = z.infer<typeof workScheduleSchema>;

export const workHolidaySchema = z.object({ date: isoDay, name: z.string().trim().min(2).max(80) }).strict();
export type WorkHoliday = z.infer<typeof workHolidaySchema>;

export const workPolicySchema = z
  .object({
    schedule: workScheduleSchema,
    holidays: z.array(workHolidaySchema).max(400),
    /** Whether managers may set their own team's hours and reminders. */
    managersSetTeamSchedule: z.boolean(),
    /** Whether managers may mark leave and other exceptions for their team. */
    managersSetExceptions: z.boolean(),
    /** Tell the managers when someone has not submitted by the deadline. */
    notifyManagersAfterDeadline: z.boolean(),
    /** What the Super Workspace administrators hear: every submission, only manager submissions and missed days, or nothing. */
    superNotices: z.enum(['ALL', 'MANAGERS_AND_MISSED', 'OFF']),
    /** Also send submissions, reviews and reminders by email when SampForce can send email. */
    email: z.boolean(),
    /** Reminders on or off for the organisation. */
    reminders: z.boolean(),
  })
  .strict();
export type WorkPolicy = z.infer<typeof workPolicySchema>;

export const DEFAULT_WORK_SCHEDULE: WorkSchedule = { officeStart: '10:00', officeEnd: '19:00', deadline: '19:00', reminders: ['17:30', '18:15', '18:45'], workingDays: [1, 2, 3, 4, 5] };
export const DEFAULT_WORK_POLICY: WorkPolicy = {
  schedule: DEFAULT_WORK_SCHEDULE,
  holidays: [],
  managersSetTeamSchedule: true,
  managersSetExceptions: true,
  notifyManagersAfterDeadline: true,
  superNotices: 'MANAGERS_AND_MISSED',
  email: true,
  reminders: true,
};

/** A manager's schedule for its own team (where the Super Workspace allows it); null fields follow the organisation. */
export const workTeamScheduleSchema = z.object({ schedule: workScheduleSchema.nullable() }).strict();

export const WORK_EXCEPTION_KINDS = ['LEAVE', 'WEEKLY_OFF', 'NOT_SCHEDULED', 'OTHER'] as const;
export type WorkExceptionKind = (typeof WORK_EXCEPTION_KINDS)[number];
export const WORK_EXCEPTION_KIND_LABEL: Record<WorkExceptionKind, string> = {
  LEAVE: 'Approved leave',
  WEEKLY_OFF: 'Weekly off',
  NOT_SCHEDULED: 'Not scheduled to work',
  OTHER: 'Approved exception',
};

export const workExceptionSchema = z
  .object({ userId: z.string().uuid(), kind: z.enum(WORK_EXCEPTION_KINDS), from: isoDay, to: isoDay, note: text(300) })
  .strict()
  .superRefine((e, ctx) => {
    if (e.to < e.from) ctx.addIssue({ code: 'custom', path: ['to'], message: 'The last day is before the first day.' });
  });
export type WorkExceptionInput = z.input<typeof workExceptionSchema>;

export interface WorkExceptionRow {
  id: string;
  person: { id: string; name: string };
  kind: WorkExceptionKind;
  from: string;
  to: string;
  note: string | null;
  setBy: { id: string; name: string } | null;
  createdAt: string;
}

export interface WorkSettingsView {
  policy: WorkPolicy;
  /** The caller's own team schedule (managers), and whether they may change it. */
  team: { schedule: WorkSchedule | null; editable: boolean } | null;
  /** Team schedules that differ from the organisation's (Super Workspace). */
  teams: { manager: { id: string; name: string }; workspace: string; schedule: WorkSchedule }[];
  /** The schedule that applies to the caller. */
  mine: WorkSchedule;
  timeZone: string;
  categories: PulseCategory[];
  exceptions: WorkExceptionRow[];
  /** People the caller may mark exceptions for. */
  people: { id: string; name: string }[];
  canEditPolicy: boolean;
  canSetExceptions: boolean;
  /** Whether SampForce can send email for this organisation. */
  emailAvailable: boolean;
}

/** The dashboard card: today's report and where the person stands against the deadline. */
export interface WorkReminderCard {
  day: string;
  title: string;
  workingDay: boolean;
  state: WorkDayState;
  status: WorkReportStatus | null;
  activities: number;
  deadline: string | null;
  deadlineAt: string | null;
  /** Minutes left until the deadline (negative once past), null on a day off. */
  minutesLeft: number | null;
  /** Reviewers' requests waiting for the person's answer. */
  clarifications: number;
  /** Team reports waiting for the caller's review (managers and the Super Workspace). */
  awaitingReview: number;
}

/** "Daily Work Status – 09 December 2026": the report's title, in English (the web shows it in the reader's language). */
export function workReportTitle(day: string): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const month = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][m - 1];
  return `Daily Work Status – ${String(d).padStart(2, '0')} ${month} ${y}`;
}
