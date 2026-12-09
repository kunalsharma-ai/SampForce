import { z } from 'zod';

/*
 * Universal Minutes of Meeting (ADR 0146, part 3). One MOM per meeting, in the 11 sections Kunal asked for:
 * 1 Meeting overview (from the meeting), 2 Participants (from the meeting), 3 Objective, 4 Discussion points,
 * 5 Client requirements & expectations, 6 Key decisions & agreements, 7 Action items, 8 Pending questions,
 * 9 Next steps, 10 Next meeting details, 11 Closing remarks.
 *
 * The organiser below turns rough call notes into those sections by rules only (no AI): each line goes to one section
 * by the words it starts with or contains, keeps its own wording, and nothing is added. Owners and deadlines are only
 * filled when a line names them; otherwise they stay empty and the item is marked for review.
 */

export const MOM_STATUSES = ['DRAFT', 'FINAL'] as const;
export type MomStatus = (typeof MOM_STATUSES)[number];

export const MOM_ACTION_STATUSES = ['pending', 'in_progress', 'done'] as const;
export type MomActionStatus = (typeof MOM_ACTION_STATUSES)[number];
export const MOM_ACTION_STATUS_LABELS: Record<MomActionStatus, string> = { pending: 'Pending', in_progress: 'In progress', done: 'Done' };

/** Whose action an item is: our team, the client, or both. */
export const MOM_SIDES = ['ours', 'client', 'both'] as const;
export type MomSide = (typeof MOM_SIDES)[number];
export const MOM_SIDE_LABELS: Record<MomSide, string> = { ours: 'Our team', client: 'Client', both: 'Both' };

export const MOM_NEXT_STATUSES = ['to_propose', 'proposed', 'scheduled'] as const;
export type MomNextStatus = (typeof MOM_NEXT_STATUSES)[number];
export const MOM_NEXT_STATUS_LABELS: Record<MomNextStatus, string> = { to_propose: 'To be proposed', proposed: 'Proposed', scheduled: 'Scheduled' };

/** Section keys for "marked for review" flags and the editor's navigation. */
export const MOM_SECTIONS = ['overview', 'participants', 'objective', 'discussion', 'requirements', 'decisions', 'actions', 'questions', 'nextSteps', 'nextMeeting', 'closing'] as const;
export type MomSection = (typeof MOM_SECTIONS)[number];
export const MOM_SECTION_LABELS: Record<MomSection, string> = {
  overview: 'Meeting overview',
  participants: 'Participants',
  objective: 'Meeting objective',
  discussion: 'Discussion points',
  requirements: 'Client requirements & expectations',
  decisions: 'Key decisions & agreements',
  actions: 'Action items & responsibilities',
  questions: 'Pending questions & clarifications',
  nextSteps: 'Next steps',
  nextMeeting: 'Next meeting details',
  closing: 'Closing remarks',
};

const line = (max = 2000) => z.string().trim().max(max);
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-12-15')
  .optional()
  .nullable()
  .transform((v) => v ?? null);

export const momDiscussionSchema = z.object({
  topic: line(300).default(''),
  detail: line(10000).default(''),
  clientFeedback: line(5000).default(''),
  requirements: line(5000).default(''),
  observations: line(5000).default(''),
});
export type MomDiscussionPoint = z.output<typeof momDiscussionSchema>;

export const momActionSchema = z.object({
  item: line(1000).min(1, 'Describe the action'),
  owner: line(200).default(''),
  side: z.enum(MOM_SIDES).default('ours'),
  deadline: day,
  status: z.enum(MOM_ACTION_STATUSES).default('pending'),
});
export type MomActionItem = z.output<typeof momActionSchema>;

export const momRequirementsSchema = z.object({
  clientRequirements: line(10000).default(''),
  businessChallenges: line(5000).default(''),
  expectedDeliverables: line(5000).default(''),
  requiredServices: line(5000).default(''),
  budget: line(2000).default(''),
  specifications: line(5000).default(''),
});
export type MomRequirements = z.output<typeof momRequirementsSchema>;

export const momNextMeetingSchema = z.object({
  date: day,
  time: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .optional()
    .nullable()
    .transform((v) => v ?? null),
  objective: line(2000).default(''),
  participants: line(2000).default(''),
  status: z.enum(MOM_NEXT_STATUSES).default('to_propose'),
});
export type MomNextMeeting = z.output<typeof momNextMeetingSchema>;

export const momReviewFlagSchema = z.object({ section: z.enum(MOM_SECTIONS), note: line(500) });
export type MomReviewFlag = z.output<typeof momReviewFlagSchema>;

/** Everything a person edits. The overview and participants come from the meeting itself. */
export const momContentSchema = z.object({
  objective: line(5000).default(''),
  discussion: z.array(momDiscussionSchema).max(100).default([]),
  requirements: momRequirementsSchema.default({}),
  decisions: z.array(line(2000).min(1)).max(100).default([]),
  actions: z.array(momActionSchema).max(100).default([]),
  questions: z.array(line(2000).min(1)).max(100).default([]),
  nextSteps: z.array(line(2000).min(1)).max(100).default([]),
  nextMeeting: momNextMeetingSchema.default({}),
  closing: line(5000).default(''),
  /** The call notes as typed (internal only). */
  notes: line(50000).default(''),
  /** Internal meeting notes: only the team sees them, never the client version. */
  internalNotes: line(20000).default(''),
  review: z.array(momReviewFlagSchema).max(100).default([]),
});
export type MomContent = z.output<typeof momContentSchema>;
export type MomContentInput = z.input<typeof momContentSchema>;

export const momSaveSchema = momContentSchema.extend({ version: z.number().int().min(0).optional() }).strict();
export const momOrganiseSchema = z
  .object({
    notes: line(50000).min(1, 'Write the call notes first'),
    /** Ask the workspace's AI provider too; its answer is kept only where it quotes the notes. */
    useAi: z.boolean().default(false),
  })
  .strict();
export const momVersionQuerySchema = z.object({ version: z.enum(['client', 'internal']).default('client') }).strict();

export interface MomRow {
  id: string | null;
  meetingId: string;
  status: MomStatus;
  version: number;
  content: MomContent;
  finalizedAt: string | null;
  finalizedBy: { id: string; name: string } | null;
  updatedAt: string | null;
  updatedBy: { id: string; name: string } | null;
  canEdit: boolean;
}

export interface MomOrganiseResult {
  content: MomContent;
  /** How each section was filled: by rules, or also by AI (quotes from the notes only). */
  method: 'rules' | 'rules+ai';
  /** Lines the organiser could not place: they stay in the discussion points, marked for review. */
  unplaced: number;
  aiError: string | null;
}

export const emptyMom = (): MomContent => momContentSchema.parse({});

// ─────────────────────────── Rule-based organiser ───────────────────────────

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const pad = (n: number) => String(n).padStart(2, '0');

/**
 * A date the line itself states (2026-12-15, 15/12/2026, 15 Dec, Dec 15, 15th December 2026). Weekday words like
 * "Friday" are not turned into dates: which Friday is a guess. Without a year, the year of `today` (or the next one if
 * that date has passed) is used.
 */
export function explicitDate(text: string, today: string): string | null {
  const iso = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(text);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dmy = /\b(\d{1,2})[/.](\d{1,2})[/.](\d{4})\b/.exec(text);
  if (dmy) return `${dmy[3]}-${pad(Number(dmy[2]))}-${pad(Number(dmy[1]))}`;
  const year = Number(today.slice(0, 4));
  const pick = (d: number, m: number, y?: string) => {
    if (d < 1 || d > 31) return null;
    if (y) return `${y}-${pad(m)}-${pad(d)}`;
    const thisYear = `${year}-${pad(m)}-${pad(d)}`;
    return thisYear >= today ? thisYear : `${year + 1}-${pad(m)}-${pad(d)}`;
  };
  const dm = /\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\.?(?:,?\s+(\d{4}))?\b/i.exec(text);
  if (dm) return pick(Number(dm[1]), MONTHS[dm[2]!.toLowerCase()]!, dm[3]);
  const md = /\b(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?\b/i.exec(text);
  if (md) return pick(Number(md[2]), MONTHS[md[1]!.toLowerCase()]!, md[3]);
  return null;
}

/** "at 3 pm", "15:30": a time the line states. */
export function explicitTime(text: string): string | null {
  const hm = /\b([01]?\d|2[0-3]):([0-5]\d)\b/.exec(text);
  if (hm) return `${pad(Number(hm[1]))}:${hm[2]}`;
  const ap = /\b(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*(am|pm)\b/i.exec(text);
  if (ap) {
    let h = Number(ap[1]) % 12;
    if (ap[3]!.toLowerCase() === 'pm') h += 12;
    return `${pad(h)}:${ap[2] ?? '00'}`;
  }
  return null;
}

type Bucket = 'topic' | 'decision' | 'action' | 'requirement' | 'challenge' | 'deliverable' | 'service' | 'budget' | 'spec' | 'feedback' | 'observation' | 'question' | 'next' | 'nextMeeting' | 'objective' | 'closing' | 'detail';

/** Explicit labels a person may type ("Decision: …", "AI - …"). The label wins over any keyword. */
const LABELS: [RegExp, Bucket][] = [
  [/^(?:objective|purpose|goal|agenda)\s*[:\-–]\s*/i, 'objective'],
  [/^(?:decision|decided|agreed|agreement|confirmed)\s*[:\-–]\s*/i, 'decision'],
  [/^(?:action(?:\s*item)?|ai|todo|to do|task)\s*[:\-–]\s*/i, 'action'],
  [/^(?:requirement|req|need|needs)\s*[:\-–]\s*/i, 'requirement'],
  [/^(?:challenge|problem|issue|pain(?:\s*point)?)\s*[:\-–]\s*/i, 'challenge'],
  [/^(?:deliverables?)\s*[:\-–]\s*/i, 'deliverable'],
  [/^(?:services?)\s*[:\-–]\s*/i, 'service'],
  [/^(?:budget|pricing|price|commercials?|cost)\s*[:\-–]\s*/i, 'budget'],
  [/^(?:spec|specs|specification|specifications)\s*[:\-–]\s*/i, 'spec'],
  [/^(?:feedback|client feedback|client said)\s*[:\-–]\s*/i, 'feedback'],
  [/^(?:observation|note|noted)\s*[:\-–]\s*/i, 'observation'],
  [/^(?:question|q|open question|clarification|to clarify|tbd)\s*[:\-–]\s*/i, 'question'],
  [/^(?:next meeting|follow[- ]?up meeting|next call)\s*[:\-–]\s*/i, 'nextMeeting'],
  [/^(?:next steps?|next)\s*[:\-–]\s*/i, 'next'],
  [/^(?:closing|summary|conclusion|closing remarks?)\s*[:\-–]\s*/i, 'closing'],
  [/^(?:topic|discussion|discussed)\s*[:\-–]\s*/i, 'topic'],
];

/** Keyword rules when a line has no label. Order matters: the first match wins. */
const KEYWORDS: [RegExp, Bucket][] = [
  [/\b(?:next (?:meeting|call)|follow[- ]up (?:meeting|call)|meet again|reconvene)\b/i, 'nextMeeting'],
  [/\?\s*$|\b(?:to be confirmed|tbc|tbd|to clarify|needs? clarification|not sure|unclear|open question)\b/i, 'question'],
  [/\b(?:we|they|client|both (?:sides|parties)) (?:agreed|decided|confirmed)\b|\b(?:agreed|decided|confirmed) (?:to|that|on)\b/i, 'decision'],
  [/\b(?:will|shall|to) (?:share|send|prepare|schedule|set up|arrange|provide|review|update|check|confirm|follow up|get back)\b/i, 'action'],
  [/\b(?:budget|price|pricing|cost|rate card|commercials?|quote|quotation|invoice)\b|[₹$€£]\s?\d/i, 'budget'],
  [/\b(?:challenge|problem|issue|struggl\w*|pain point|difficult\w*)\b/i, 'challenge'],
  [/\b(?:deliverables?|expects? to receive|output)\b/i, 'deliverable'],
  [/\b(?:require\w*|requirement|need(?:s|ed)?|looking for|want(?:s|ed)?|must have|expect\w*)\b/i, 'requirement'],
  [/\b(?:next step|going forward|moving forward)\b/i, 'next'],
];

const bulletless = (s: string) => s.replace(/^\s*(?:[-*•·●▪>]+|\d+[.)])\s*/, '').trim();

/** Who a line names as doing an action: "Rahul will …", "Owner: Rahul", "@Rahul". Never guessed. */
function ownerOf(text: string): { owner: string; side: MomSide | null } {
  const tagged = /(?:\bowner\s*[:\-–]\s*|@)([A-Z][\w.'-]*(?:\s+[A-Z][\w.'-]*)?)/.exec(text);
  const named = tagged?.[1] ?? /^([A-Z][\w.'-]*(?:\s+[A-Z][\w.'-]*)?)\s+(?:will|shall|to)\s/.exec(text)?.[1] ?? null;
  const who = named && !/^(?:We|Our team|Us|They|Client|The client|The|Both|Both sides|Both parties|Next|Action|Owner)$/i.test(named) ? named : null;
  if (/^(?:we|our team|us)\b/i.test(text)) return { owner: who ?? 'Our team', side: 'ours' };
  if (/^(?:they|client|the client)\b/i.test(text)) return { owner: who ?? 'Client', side: 'client' };
  if (/^(?:both|both sides|both parties)\b/i.test(text)) return { owner: who ?? 'Both', side: 'both' };
  return { owner: who ?? '', side: null };
}

/**
 * Organises call notes into the MOM sections by rules. `today` (YYYY-MM-DD) is only used to give a stated day without
 * a year its year. Returns the sections filled from the notes (wording kept) and review flags for what is missing.
 */
export function organiseNotes(notes: string, today: string, clientNames: string[] = []): { content: MomContent; unplaced: number } {
  const c = emptyMom();
  c.notes = notes.trim();
  const join = (a: string, b: string) => (a ? `${a}\n${b}` : b);
  let current: MomDiscussionPoint | null = null;
  const point = () => {
    if (!current) {
      current = momDiscussionSchema.parse({ topic: '' });
      c.discussion.push(current);
    }
    return current;
  };
  let unplaced = 0;
  const clientWords = clientNames.map((n) => n.trim().toLowerCase()).filter((n) => n.length > 1);

  for (const raw of notes.split(/\r?\n/)) {
    if (!raw.trim()) continue;
    const isBullet = /^\s*(?:[-*•·●▪>]+|\d+[.)])\s+/.test(raw);
    let text = bulletless(raw);
    if (!text) continue;
    let bucket: Bucket | null = null;
    for (const [re, b] of LABELS) {
      if (re.test(text)) {
        const rest = text.replace(re, '').trim();
        // "Commercials:" alone is a heading, not an empty budget line.
        if (!rest) {
          bucket = 'topic';
          text = text.replace(/\s*[:\-–]\s*$/, '').trim();
        } else {
          bucket = b;
          text = rest;
        }
        break;
      }
    }
    // A short line ending in ":" (or a "Topic:" label) starts a new discussion point.
    if (!bucket && !isBullet && /:\s*$/.test(text) && text.length <= 120) {
      bucket = 'topic';
      text = text.replace(/:\s*$/, '').trim();
    }
    if (!bucket) for (const [re, b] of KEYWORDS) if (re.test(text)) {
      bucket = b;
      break;
    }
    if (!text) continue;
    switch (bucket) {
      case 'topic':
        current = momDiscussionSchema.parse({ topic: text });
        c.discussion.push(current);
        break;
      case 'objective':
        c.objective = join(c.objective, text);
        break;
      case 'decision':
        c.decisions.push(text);
        break;
      case 'action': {
        const who = ownerOf(text);
        const lower = text.toLowerCase();
        const side = who.side ?? (who.owner && clientWords.some((w) => lower.includes(w)) ? 'client' : null);
        const deadline = /\b(?:by|before|on|until|due)\b/i.test(text) ? explicitDate(text, today) : null;
        c.actions.push(momActionSchema.parse({ item: text, owner: who.owner, side: side ?? 'ours', deadline, status: 'pending' }));
        if (!who.owner || !side) c.review.push({ section: 'actions', note: `Check who does: ${text.slice(0, 120)}` });
        if (!deadline) c.review.push({ section: 'actions', note: `No deadline stated: ${text.slice(0, 120)}` });
        break;
      }
      case 'requirement':
        c.requirements.clientRequirements = join(c.requirements.clientRequirements, text);
        break;
      case 'challenge':
        c.requirements.businessChallenges = join(c.requirements.businessChallenges, text);
        break;
      case 'deliverable':
        c.requirements.expectedDeliverables = join(c.requirements.expectedDeliverables, text);
        break;
      case 'service':
        c.requirements.requiredServices = join(c.requirements.requiredServices, text);
        break;
      case 'budget':
        c.requirements.budget = join(c.requirements.budget, text);
        break;
      case 'spec':
        c.requirements.specifications = join(c.requirements.specifications, text);
        break;
      case 'feedback':
        point().clientFeedback = join(point().clientFeedback, text);
        break;
      case 'observation':
        point().observations = join(point().observations, text);
        break;
      case 'question':
        c.questions.push(text);
        break;
      case 'next':
        c.nextSteps.push(text);
        break;
      case 'nextMeeting': {
        c.nextMeeting.objective = join(c.nextMeeting.objective, text);
        const d = explicitDate(text, today);
        const t = explicitTime(text);
        if (d && !c.nextMeeting.date) c.nextMeeting.date = d;
        if (t && !c.nextMeeting.time) c.nextMeeting.time = t;
        c.nextMeeting.status = d ? 'proposed' : c.nextMeeting.status;
        break;
      }
      case 'closing':
        c.closing = join(c.closing, text);
        break;
      default:
        point().detail = join(point().detail, text);
        if (!current || !(current as MomDiscussionPoint).topic) unplaced++;
    }
  }
  // Points without a heading are kept, marked so the writer names them.
  c.discussion.forEach((d, i) => {
    if (!d.topic && (d.detail || d.clientFeedback || d.observations)) c.review.push({ section: 'discussion', note: `Give discussion point ${i + 1} a heading` });
  });
  c.discussion = c.discussion.filter((d) => d.topic || d.detail || d.clientFeedback || d.observations || d.requirements);
  if (!c.objective) c.review.push({ section: 'objective', note: 'The notes do not state the objective' });
  if (!c.decisions.length) c.review.push({ section: 'decisions', note: 'No decision found in the notes' });
  if (c.nextMeeting.objective && !c.nextMeeting.date) c.review.push({ section: 'nextMeeting', note: 'No date stated for the next meeting' });
  return { content: c, unplaced };
}

/** Lower-case words of a text, for checking that an AI answer only quotes the notes. */
const words = (s: string) => s.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** True when `piece` appears in `notes` (ignoring case, punctuation and spacing). */
export function quotedFrom(notes: string, piece: string): boolean {
  const p = words(piece);
  return !!p && words(notes).includes(p);
}

// ───────────── Sending the MOM to the client (ADR 0146, part 4) ─────────────

/** DRAFT: saved, not sent. SENDING: handed to the SMTP server, no answer yet. SENT: the server accepted it. FAILED: it refused or could not be reached. */
export const MOM_EMAIL_STATUSES = ['DRAFT', 'SENDING', 'SENT', 'FAILED'] as const;
export type MomEmailStatus = (typeof MOM_EMAIL_STATUSES)[number];
export const MOM_EMAIL_STATUS_LABELS: Record<MomEmailStatus, string> = { DRAFT: 'Draft', SENDING: 'Sending', SENT: 'Sent', FAILED: 'Failed' };

const emailAddress = z
  .string()
  .trim()
  .toLowerCase()
  .max(320)
  .refine((v) => /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(v), 'Enter valid email addresses');
const addressList = (max: number) =>
  z
    .array(emailAddress)
    .max(max, 'At most 50 addresses in each field')
    .default([])
    .transform((list) => [...new Set(list)]);

export const momEmailSchema = z
  .object({
    accountId: z.string().uuid('Choose the email account to send from'),
    to: addressList(50).refine((l) => l.length > 0, 'Add at least one recipient'),
    cc: addressList(50),
    bcc: addressList(50),
    subject: z.string().trim().min(1, 'Enter a subject').max(300),
    message: z.string().max(10_000).default(''),
    attachPdf: z.boolean().default(true),
    /** false keeps it as a draft. */
    send: z.boolean().default(false),
  })
  .strict();
export type MomEmailInput = z.input<typeof momEmailSchema>;

export interface MomEmailRow {
  id: string;
  status: MomEmailStatus;
  account: { id: string; name: string; address: string } | null;
  from: string | null;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  message: string;
  attachPdf: boolean;
  /** Addresses the SMTP server accepted and refused (only after sending). */
  accepted: string[];
  rejected: string[];
  /** Why sending failed, in plain words. */
  error: string | null;
  /** The SMTP server's own answer, e.g. "250 2.0.0 OK queued". */
  serverResponse: string | null;
  /** Version of the MOM that was sent. */
  momVersion: number | null;
  sentAt: string | null;
  createdAt: string;
  updatedAt: string;
  createdBy: { id: string; name: string } | null;
  canSend: boolean;
}

export interface MomEmailAccountOption {
  id: string;
  name: string;
  address: string;
  displayName: string | null;
  isDefault: boolean;
  health: string;
}

export interface MomEmailDefaults {
  /** Accounts the caller holds the "send" permission on (Communication Settings). */
  accounts: MomEmailAccountOption[];
  to: string[];
  cc: string[];
  subject: string;
  message: string;
  momStatus: MomStatus;
  /** Why sending is not possible now (no account, MOM not final), or null. */
  blocked: string | null;
}

/** "Minutes of Meeting | Acme Ltd | 9 December 2026" */
export function momEmailSubject(company: string, startAt: string, timeZone: string): string {
  const date = new Date(startAt).toLocaleDateString('en-GB', { timeZone, day: 'numeric', month: 'long', year: 'numeric' });
  return `Minutes of Meeting | ${company} | ${date}`;
}

/** The suggested message above the minutes. The sender can change it. */
export function momEmailMessage(o: { names: string[]; title: string; date: string; sender: string; organisation: string; attachPdf: boolean }): string {
  const greeting = o.names.length === 1 ? `Dear ${o.names[0]},` : o.names.length > 1 && o.names.length <= 3 ? `Dear ${o.names.slice(0, -1).join(', ')} and ${o.names.at(-1)},` : 'Dear all,';
  return [
    greeting,
    '',
    `Thank you for your time in our meeting "${o.title}" on ${o.date}. Please find the minutes of meeting below${o.attachPdf ? ', also attached as a PDF' : ''}.`,
    '',
    'Kindly review the discussion points, decisions and action items, and let us know if anything needs to be corrected or added.',
    '',
    'Best regards,',
    o.sender,
    o.organisation,
  ].join('\n');
}
