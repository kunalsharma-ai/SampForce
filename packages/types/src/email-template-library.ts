import { z } from 'zod';
import type { EmailTemplateRow } from './sequences';

/**
 * Email template library (ADR 0113): ready-made emails grouped by activity, such as Bids, Project management and
 * Follow-ups. An activity is a workspace-wide group with a colour and an icon; templates belong to one activity (or
 * to none, shown as "Other"). Picking a template while writing an email fills the recipient's name and the other
 * merge fields from the CRM. No AI is involved anywhere.
 */

export const EMAIL_ACTIVITY_COLORS = ['amber', 'blue', 'violet', 'emerald', 'rose', 'cyan', 'orange', 'slate'] as const;
export type EmailActivityColor = (typeof EMAIL_ACTIVITY_COLORS)[number];

export const EMAIL_ACTIVITY_ICONS = ['calculator', 'clipboard', 'repeat', 'handshake', 'receipt', 'rocket', 'calendar', 'megaphone', 'star', 'users', 'file', 'mail'] as const;
export type EmailActivityIcon = (typeof EMAIL_ACTIVITY_ICONS)[number];

export const emailActivityInputSchema = z.object({
  name: z.string().trim().min(1, 'Enter a name').max(40),
  description: z.string().trim().max(160).default(''),
  color: z.enum(EMAIL_ACTIVITY_COLORS).default('blue'),
  icon: z.enum(EMAIL_ACTIVITY_ICONS).default('mail'),
});
export type EmailActivityInput = z.infer<typeof emailActivityInputSchema>;

export interface EmailActivityRow {
  id: string;
  name: string;
  description: string;
  color: EmailActivityColor;
  icon: EmailActivityIcon;
  position: number;
  /** Templates in this activity that the caller can see. */
  templates: number;
}

export interface EmailTemplateLibrary {
  activities: EmailActivityRow[];
  templates: EmailTemplateRow[];
  /** What the caller may do on the library page. */
  can: { write: boolean; manageActivities: boolean; share: boolean };
}

/** Fill a template for one recipient: a CRM record, or just the address (and display name) typed in Mail. */
export const templateUseSchema = z.object({
  to: z.string().trim().max(320).optional(),
  toName: z.string().trim().max(200).optional(),
  contactId: z.string().uuid().optional(),
  leadId: z.string().uuid().optional(),
  /** Refilling the same template for a changed recipient: not counted as another use. */
  refresh: z.boolean().optional(),
});
export type TemplateUseInput = z.infer<typeof templateUseSchema>;

export const reorderActivitiesSchema = z.object({ ids: z.array(z.string().uuid()).min(1).max(200) });

/** The activities every workspace starts with. Renaming or deleting them is allowed; they are not brought back. */
export const STARTER_ACTIVITIES: readonly { key: string; name: string; description: string; color: EmailActivityColor; icon: EmailActivityIcon }[] = [
  { key: 'bids', name: 'Bids', description: 'Costing, feasibility and turnaround requests from clients.', color: 'amber', icon: 'calculator' },
  { key: 'project_management', name: 'Project management', description: 'Project set-up, redirects, testing and launch.', color: 'blue', icon: 'clipboard' },
  { key: 'follow_ups', name: 'Follow-ups', description: 'Nudges and reminders when a conversation goes quiet.', color: 'violet', icon: 'repeat' },
];

/**
 * Ready-made templates, with the wording Kunal gave (2026-12-02). `{{first_name|there}}` fills the recipient's first
 * name; `uid=xxxx` stays as typed, because the client's survey platform swaps xxxx for its respondent id.
 */
export const STARTER_TEMPLATES: readonly { key: string; activity: string; name: string; subject: string; body: string }[] = [
  {
    key: 'bids.loop_in_bids_team',
    activity: 'bids',
    name: 'Loop in Bids Team',
    subject: 'Looping in our Bids Team',
    body: [
      'Hi {{first_name|there}},',
      '',
      'Thank you for sharing the new specifications.',
      '',
      'I’m looping in our Bids Team, who will assist you with the costing and estimated turnaround time.',
      '',
      'They will review the details and get back to you shortly.',
    ].join('\n'),
  },
  {
    key: 'project_management.loop_in_pm_team',
    activity: 'project_management',
    name: 'Loop in Project Management Team',
    subject: 'Redirects for your new project',
    body: [
      'Hi {{first_name|there}},',
      '',
      'Thanks for the new project. Please refer below our redirects for this project. Kindly implement them at your end and share us the survey link when ready for test and launch.',
      '',
      '* COMPLETE - https://platform.sampledge.com/response/status?status=complete&uid=xxxx',
      '* TERMINATE - https://platform.sampledge.com/response/status?status=terminate&uid=xxxx',
      '* OVERQUOTA - https://platform.sampledge.com/response/status?status=overquota&uid=xxxx',
      '* SECURITY - https://platform.sampledge.com/response/status?status=security&uid=xxxx',
      '',
      'Along with link please provide us the Questionnaire / Screener for better targeting and confirm the following details as well.',
      '',
      '1. Is this mobile enabled?',
      '2. Any speeder in place?',
      '3. Want to full launch or Soft Launch?',
      '4. How many Open end in the survey?',
    ].join('\n'),
  },
];

/**
 * Puts a filled template into an email being written. The previous template insert (if the text still starts with it)
 * is replaced, so picking another template swaps it; otherwise the template goes above what is there, such as the
 * quoted message of a reply.
 */
export function placeTemplateText(current: string, inserted: string, previous: string | null): string {
  const body = previous && current.startsWith(previous) ? current.slice(previous.length) : current;
  if (!body.trim()) return inserted;
  return `${inserted}\n${body.startsWith('\n') ? '' : '\n'}${body}`;
}
