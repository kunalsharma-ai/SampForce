import { z } from 'zod';

/*
 * Sound effects (ADR 0143): one library of short sounds, one kind of event per sound, so a person can tell by ear what
 * happened: a client's chat message pops, a calendar booking knocks, a finished task ticks up, a campaign launches.
 *
 * Two ways a sound plays, both through the same map:
 *  1. A notification arrives (bell, on-screen card): `soundEventOf(notification.type)`.
 *  2. The person finishes something themselves (completes a task, submits a work status, books a meeting):
 *     `ownActionSoundOf(method, path, body)`, checked by the browser after the API accepts the request.
 *
 * HOW A NEW MODULE PLUGS IN (see docs/adr/0143-sound-effects.md):
 *  - Its notification types: add a pattern to the right event in SOUND_EVENT_RULES below (or rely on the keyword
 *    fallbacks: ".failed" is a warning, ".completed" a completion, ".message" a message...).
 *  - Its "done" actions: add a row to OWN_ACTION_SOUNDS with the API route (and, when the same route does several
 *    things, a `when` test on the request body).
 *  - A brand new kind of event: add it to SOUND_EVENTS with a label and a default sound; preferences, the settings
 *    screen and the tests pick it up from the list.
 */

/** The sounds SampForce owns (synthesised by apps/mobile/scripts/make-sounds.mjs; no third-party audio). */
export const SOUND_EFFECTS = [
  'chime',
  'pop',
  'bell',
  'ding',
  'marimba',
  'sparkle',
  'soft',
  'alert',
  'swoosh',
  'drop',
  'knock',
  'tick',
  'launch',
  'stamp',
] as const;
export type SoundEffectKey = (typeof SOUND_EFFECTS)[number];
export const SOUND_EFFECT_LABELS: Record<SoundEffectKey, string> = {
  chime: 'Chime',
  pop: 'Pop',
  bell: 'Bell',
  ding: 'Ding',
  marimba: 'Marimba',
  sparkle: 'Sparkle',
  soft: 'Soft tap',
  alert: 'Alert',
  swoosh: 'Swoosh',
  drop: 'Drop',
  knock: 'Calendar knock',
  tick: 'Done tick',
  launch: 'Launch',
  stamp: 'Stamp',
};
/** The file a sound is served from. */
export function soundEffectUrl(sound: SoundEffectKey): string {
  return `/sounds/effects/${sound}.wav`;
}

/** The kinds of event, each with its own sound. Order = how they are listed in settings. */
export const SOUND_EVENTS = [
  'message',
  'booking',
  'task',
  'completion',
  'success',
  'approval',
  'rejection',
  'reminder',
  'warning',
  'campaign',
  'work_status',
  'attendance',
  'announcement',
  'general',
] as const;
export type SoundEvent = (typeof SOUND_EVENTS)[number];

export const SOUND_EVENT_INFO: Record<SoundEvent, { label: string; examples: string; sound: SoundEffectKey }> = {
  message: { label: 'Messages', examples: 'A client or teammate chats with you, an SMS, WhatsApp or portal message, a campaign reply', sound: 'pop' },
  booking: { label: 'Calendar and meetings', examples: 'A meeting is booked, moved or cancelled, someone blocks or frees your calendar', sound: 'knock' },
  task: { label: 'New work for you', examples: 'A task, follow-up, company or RFQ is assigned to you', sound: 'marimba' },
  completion: { label: 'Completed', examples: 'A task or follow-up is completed, a course is finished, you complete something yourself', sound: 'tick' },
  success: { label: 'Wins', examples: 'A deal is won, a payment arrives, a badge, award or target is reached', sound: 'chime' },
  approval: { label: 'Approvals', examples: 'Someone asks for your approval, or your request is approved', sound: 'sparkle' },
  rejection: { label: 'Rejections and losses', examples: 'A request is rejected, a deal is lost', sound: 'drop' },
  reminder: { label: 'Reminders', examples: 'A follow-up or task is due soon, an RFQ deadline, a work status reminder', sound: 'ding' },
  warning: { label: 'Warnings', examples: 'Something is overdue, failed or escalated, an unusual sign-in', sound: 'alert' },
  campaign: { label: 'Campaigns', examples: 'An email campaign launches, a batch goes out, a campaign finishes', sound: 'launch' },
  work_status: { label: 'Work status', examples: 'A daily work status is submitted, reviewed or answered', sound: 'stamp' },
  attendance: { label: 'Check-in and breaks', examples: 'A teammate checks in, takes a break or checks out', sound: 'soft' },
  announcement: { label: 'Announcements', examples: 'An announcement is posted', sound: 'bell' },
  general: { label: 'Everything else', examples: 'Any other notification', sound: 'swoosh' },
};

/**
 * Which event a notification type sounds like. Rules are checked in order and the first match wins, so the specific
 * ones come first. A pattern is an exact type (`task.completed`) or uses `*` for any text (`campaign.*`,
 * `*.failed`, `client_workspace.busy_*`).
 */
export const SOUND_EVENT_RULES: readonly { event: SoundEvent; types: readonly string[] }[] = [
  // Specific exceptions first.
  { event: 'warning', types: ['approval.expired', 'approval.escalated', 'campaign.email_failed', 'workpulse.missed', 'workpulse.missed_summary', 'workpulse.pending_after_deadline', 'task.not_completed', 'task.blocked', 'learning.failed'] },
  { event: 'reminder', types: ['workpulse.reminder', 'workpulse.reminder_final', 'learning.due_today', 'learning.deadline_approaching'] },
  { event: 'message', types: ['campaign.replied', 'client_workspace.message', 'client_workspace.comment', 'client_workspace.comment_replied', 'workpulse.comment', 'workpulse.report_replied', 'support.reply', 'portal.message', 'portal.request_reply', 'pip.comment', 'task.commented', 'inbox.*', 'email.received', 'sms.received', 'whatsapp.received', '*.mention*', 'chat.*'] },
  { event: 'booking', types: ['client_workspace.meeting', 'client_workspace.busy_*', 'meeting.*', 'calendar.*', 'client_meeting.*'] },
  { event: 'rejection', types: ['*reject*', '*declin*', '*denied*', 'deal.lost', 'recognition.award_revoked'] },
  { event: 'approval', types: ['approval.*', 'quote.approval_requested', 'lead_transfer.requested', 'client_workspace.access_request'] },
  { event: 'campaign', types: ['campaign.*', 'sequence.*'] },
  { event: 'work_status', types: ['workpulse.*'] },
  { event: 'success', types: ['deal.won', 'quote.paid', 'billing.payment_received', 'recognition.awarded', 'recognition.milestone', 'gamification.badge_awarded', 'learning.passed', 'learning.certificate_issued', 'target.achieved', 'target.reached', 'sampbidx.transfer_completed'] },
  { event: 'completion', types: ['task.completed', 'task.half_completed', 'followup.completed', 'learning.completed', 'pip.target_completed', 'call.completed', '*.completed', '*.done', '*.finished'] },
  { event: 'attendance', types: ['team.status', 'team.status.*', 'attendance.*'] },
  { event: 'announcement', types: ['announcement.*'] },
  // Keyword fallbacks: types no rule above names still sound sensible.
  { event: 'warning', types: ['*overdue*', '*fail*', '*escalat*', '*expired*', '*breach*', '*churn*', '*health_dropped*', '*unusual*', '*unpaid*', '*disabled*', '*error*', 'signin.*'] },
  { event: 'reminder', types: ['*remind*', '*due*', '*deadline*', 'followup.daily'] },
  { event: 'message', types: ['*message*', '*reply*'] },
  { event: 'task', types: ['*.assigned', '*assigned*', 'task.*', 'followup.*', 'rfq.*'] },
];

const compiled = SOUND_EVENT_RULES.map((r) => ({
  event: r.event,
  tests: r.types.map((p) => new RegExp(`^${p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`)),
}));

/** The event a notification type sounds like; anything no rule matches is 'general'. */
export function soundEventOf(type: string): SoundEvent {
  const t = type.toLowerCase();
  for (const r of compiled) if (r.tests.some((re) => re.test(t))) return r.event;
  return 'general';
}

/**
 * When several notifications arrive together only one sound plays: the one that matters most. Warnings first, then
 * what someone is waiting on you for, then good news, then the rest.
 */
export const SOUND_EVENT_PRIORITY: readonly SoundEvent[] = [
  'warning',
  'rejection',
  'message',
  'booking',
  'approval',
  'task',
  'success',
  'completion',
  'campaign',
  'work_status',
  'reminder',
  'announcement',
  'attendance',
  'general',
];
export function loudestSoundEvent(events: readonly SoundEvent[]): SoundEvent | null {
  let best: SoundEvent | null = null;
  for (const e of events) if (best === null || SOUND_EVENT_PRIORITY.indexOf(e) < SOUND_EVENT_PRIORITY.indexOf(best)) best = e;
  return best;
}

/**
 * The person's own finished actions that play a sound once the API accepts them. `path` is the API path without
 * `/api/v1`, `*` stands for one path segment (an id). `when` looks at the JSON body when one route does several things.
 */
export const OWN_ACTION_SOUNDS: readonly { event: SoundEvent; method: 'POST' | 'PATCH' | 'PUT'; path: string; when?: (body: Record<string, unknown>) => boolean; what: string }[] = [
  // Completions.
  { event: 'completion', method: 'PATCH', path: '/tasks/*', when: (b) => b.status === 'DONE', what: 'You complete a task' },
  { event: 'completion', method: 'PATCH', path: '/assigned-tasks/*', when: (b) => b.status === 'DONE', what: 'You complete an assigned task' },
  { event: 'completion', method: 'POST', path: '/follow-ups/*/complete', what: 'You complete a follow-up' },
  { event: 'completion', method: 'POST', path: '/learning/attempts/*/submit', what: 'You submit a course test' },
  // Wins.
  { event: 'success', method: 'POST', path: '/companies/*/won', what: 'You mark a company as won' },
  // Approvals you decide.
  { event: 'approval', method: 'POST', path: '/team-approvals/*/decision', when: (b) => b.decision === 'approve', what: 'You approve a request' },
  { event: 'rejection', method: 'POST', path: '/team-approvals/*/decision', when: (b) => b.decision === 'reject', what: 'You reject a request' },
  // Calendar and meetings (Client Workspace, Meetings).
  { event: 'booking', method: 'POST', path: '/client-workspace-admin/calendar/blocks', what: 'You block time on your calendar' },
  // Work status (WorkPulse).
  { event: 'work_status', method: 'POST', path: '/workpulse/reports/*/submit', what: 'You submit your daily work status' },
  { event: 'work_status', method: 'POST', path: '/workpulse/reports/*/review', what: 'You review a work status' },
  // Campaigns.
  { event: 'campaign', method: 'POST', path: '/email-campaigns/*/launch', what: 'You launch an email campaign' },
  // Check-in and check-out.
  { event: 'attendance', method: 'POST', path: '/availability/check-in', what: 'You check in' },
  { event: 'attendance', method: 'POST', path: '/availability/check-out', what: 'You check out' },
  // Announcements.
  { event: 'announcement', method: 'POST', path: '/announcements', what: 'You post an announcement' },
];

const ownCompiled = OWN_ACTION_SOUNDS.map((r) => ({ ...r, re: new RegExp(`^${r.path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]+')}$`) }));

/** The sound for the person's own request, once the API accepted it, or null for everything else. */
export function ownActionSoundOf(method: string, path: string, body?: unknown): SoundEvent | null {
  const m = method.toUpperCase();
  const p = path.split(/[?#]/)[0]!.replace(/\/+$/, '');
  const b = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  for (const r of ownCompiled) if (r.method === m && r.re.test(p) && (!r.when || r.when(b))) return r.event;
  return null;
}

// ───────────── The person's choices ─────────────

export const SOUND_VOLUME_MIN = 0;
export const SOUND_VOLUME_MAX = 100;

/** One event's sound: which one ('none' = silent) and how loud, relative to the main volume (100 = the same). */
export const soundChoiceSchema = z
  .object({
    sound: z.union([z.enum(SOUND_EFFECTS), z.literal('none')]),
    volume: z.number().int().min(SOUND_VOLUME_MIN).max(SOUND_VOLUME_MAX),
  })
  .strict();
export type SoundChoice = z.infer<typeof soundChoiceSchema>;

export const soundChoicesSchema = z.record(z.enum(SOUND_EVENTS), soundChoiceSchema).refine((r) => Object.keys(r).length <= SOUND_EVENTS.length);
export type SoundChoices = Record<SoundEvent, SoundChoice>;

export const DEFAULT_SOUND_CHOICES: SoundChoices = Object.fromEntries(SOUND_EVENTS.map((e) => [e, { sound: SOUND_EVENT_INFO[e].sound, volume: 100 }])) as SoundChoices;

/** Stored choices with every event filled in: unknown events and sounds are dropped, missing ones get the default. */
export function completeSoundChoices(stored: unknown): SoundChoices {
  const out = { ...DEFAULT_SOUND_CHOICES };
  if (!stored || typeof stored !== 'object') return out;
  for (const e of SOUND_EVENTS) {
    const parsed = soundChoiceSchema.safeParse((stored as Record<string, unknown>)[e]);
    if (parsed.success) out[e] = parsed.data;
  }
  return out;
}

/** How loud (0 to 1) an event plays: the main volume times the event's own, or 0 when it is silent. */
export function soundLevel(mainVolume: number, choice: SoundChoice): number {
  if (choice.sound === 'none') return 0;
  return (Math.max(0, Math.min(100, mainVolume)) / 100) * (Math.max(0, Math.min(100, choice.volume)) / 100);
}
