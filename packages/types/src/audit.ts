import { z } from 'zod';
import { cursorPageQuerySchema } from './pagination';
import { isTimeZone } from './sequences';

/*
 * Audit log views (ADR 0071, part 7). Every entry says who did it, what they did, which record it touched and when.
 * The Super Workspace reads its whole organisation; a Manager Workspace reads its own team's entries, and only once
 * the Super Workspace allows it; the Console Admin reads the platform log in the console.
 */

export const AUDIT_CATEGORIES = ['workspaces', 'permissions', 'features', 'subscription', 'limits', 'targets', 'tasks', 'records', 'people', 'support', 'security'] as const;
export type AuditCategory = (typeof AUDIT_CATEGORIES)[number];

export const AUDIT_CATEGORY_LABEL = {
  workspaces: 'Workspaces',
  permissions: 'Permissions',
  features: 'Features',
  subscription: 'Subscription',
  limits: 'Workspace limits',
  targets: 'Sales targets',
  tasks: 'Tasks',
  records: 'CRM records',
  people: 'People',
  support: 'Support queries',
  security: 'Security and passwords',
} as const satisfies Record<AuditCategory, string>;

/**
 * Which actions belong to each category: an exact action, or a prefix ending in a dot or underscore. The first
 * category that matches wins, so the narrower ones come first.
 */
export const AUDIT_CATEGORY_ACTIONS: Record<AuditCategory, readonly string[]> = {
  features: ['workspace.features_changed', 'billing.features_overridden'],
  limits: ['workspace.limits_changed'],
  permissions: ['workspace.permissions_changed', 'role.', 'member.role_changed'],
  workspaces: ['workspace.created', 'workspace.updated', 'workspace.moved', 'workspace.archived', 'workspace.member_assigned'],
  subscription: ['billing.subscription_', 'billing.plan_', 'billing.trial_', 'billing.cancel_', 'billing.grace_', 'billing.period_', 'tenant.suspended', 'tenant.reactivated'],
  targets: ['target.', 'sales_target.', 'performance.', 'recognition.', 'pip.'],
  tasks: ['task.', 'task_plan.'],
  records: ['company.', 'contact.', 'lead.', 'deal.', 'activity.', 'quote.', 'contract.'],
  people: ['member.invited', 'member.joined', 'member.invitation_revoked', 'member.org_changed'],
  support: ['support_ticket.'],
  security: ['security.', 'auth.password_', 'auth.mfa_', 'auth.sessions_'],
};

const isPrefix = (p: string) => p.endsWith('.') || p.endsWith('_');

export function auditCategoryOf(action: string): AuditCategory | null {
  const order: AuditCategory[] = ['features', 'limits', 'permissions', 'workspaces', 'subscription', 'targets', 'tasks', 'records', 'people', 'support', 'security'];
  for (const c of order) if (AUDIT_CATEGORY_ACTIONS[c].some((p) => (isPrefix(p) ? action.startsWith(p) : action === p))) return c;
  return null;
}

/** Splits a category's actions into exact names and prefixes, for building a query. */
export function auditCategoryMatchers(c: AuditCategory): { exact: string[]; prefixes: string[] } {
  const all = AUDIT_CATEGORY_ACTIONS[c];
  return { exact: all.filter((p) => !isPrefix(p)), prefixes: all.filter(isPrefix) };
}

/** Whether an entry records a change that happened or an attempt that was turned down (no permission, wrong password). */
export const AUDIT_OUTCOMES = ['DONE', 'REFUSED'] as const;
export type AuditOutcome = (typeof AUDIT_OUTCOMES)[number];

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-12-01');
/** A day, or a day and a time to the minute or second, as a date or datetime-local input gives it. */
const dayOrTime = z.string().regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?$/, 'Use a date like 2026-12-01 or 2026-12-01T09:30:00');

/** What kind of thing was done, read from the action's last word (ADR 0126). */
export const AUDIT_VERBS = ['created', 'updated', 'deleted', 'other'] as const;
export type AuditVerb = (typeof AUDIT_VERBS)[number];
export const AUDIT_VERB_LABEL = { created: 'Added', updated: 'Changed', deleted: 'Deleted', other: 'Other actions' } as const satisfies Record<AuditVerb, string>;
/** Action endings that count as each verb. */
export const AUDIT_VERB_ENDINGS: Record<Exclude<AuditVerb, 'other'>, readonly string[]> = {
  created: ['created', 'added', 'set', 'raised', 'invited', 'imported', 'assigned', 'uploaded'],
  updated: ['updated', 'saved', 'changed', 'moved', 'renamed', 'edited', 'overridden'],
  deleted: ['deleted', 'removed', 'archived', 'revoked', 'cancelled', 'purged'],
};

export function auditVerbOf(action: string): AuditVerb {
  for (const v of ['deleted', 'created', 'updated'] as const) if (AUDIT_VERB_ENDINGS[v].some((e) => action.endsWith(`.${e}`) || action.endsWith(`_${e}`))) return v;
  return 'other';
}

export const auditLogQuerySchema = cursorPageQuerySchema.extend({
  category: z.enum(AUDIT_CATEGORIES).optional(),
  /** Entries by the people of this workspace and those below it. */
  workspaceId: z.string().min(1).optional(),
  actorUserId: z.string().uuid().optional(),
  /**
   * Start and end of the time frame, inclusive: a day (the whole day) or a day and time, in the `tz` time zone
   * (UTC when none is given).
   */
  from: dayOrTime.optional(),
  to: dayOrTime.optional(),
  /** The viewer's time zone, such as Asia/Kolkata, for `from` and `to` and for the export's times. */
  tz: z.string().max(64).refine(isTimeZone, 'Unknown time zone').optional(),
  /** Only changes that happened (DONE) or only attempts the system turned down (REFUSED). */
  outcome: z.enum(AUDIT_OUTCOMES).optional(),
  /** Added, changed, deleted or anything else. */
  verb: z.enum(AUDIT_VERBS).optional(),
  /** One kind of record (company, deal, task…), and optionally one record of it. */
  entityType: z.string().trim().min(1).max(60).optional(),
  entityId: z.string().trim().min(1).max(120).optional(),
  /** Part of the action's code, such as "deal." or "deleted". */
  action: z.string().trim().min(1).max(80).optional(),
});
export type AuditLogQuery = z.infer<typeof auditLogQuerySchema>;

export type AuditScope = 'ORGANISATION' | 'TEAM';

export interface AuditLogRow {
  id: string;
  action: string;
  /** The action in words, for actions the log recorded on its own (ADR 0126) and any the screen has no label for. */
  summary: string;
  verb: AuditVerb;
  /** Recorded on its own for a change whose module wrote no entry (ADR 0126). */
  auto: boolean;
  outcome: AuditOutcome;
  category: AuditCategory | null;
  actorType: string;
  actorName: string | null;
  actor: { id: string; name: string; workspace: { id: string; name: string; level: string } | null } | null;
  entityType: string | null;
  entityId: string | null;
  /** The affected record, named the way people know it (the workspace's, task's or company's name). */
  record: { type: string; id: string | null; label: string | null } | null;
  /** What changed, in short lines, when the entry says. */
  changes: string[];
  metadata: unknown;
  ipAddress: string | null;
  createdAt: string;
}

export interface AuditLogPage {
  items: AuditLogRow[];
  nextCursor: string | null;
  scope: AuditScope;
}

/** What the filters can offer the caller: only workspaces and people inside what they may read. */
export interface AuditLogFilters {
  scope: AuditScope;
  workspaces: { id: string; name: string; level: string }[];
  people: { id: string; name: string }[];
  /** Kinds of record the log holds entries for, most used first. */
  recordTypes: { type: string; label: string }[];
}

const RECORD_TYPE_WORDS: Record<string, string> = {
  workspace: 'Workspace', task: 'Task', company: 'Company', contact: 'Contact', lead: 'Inbound contact', deal: 'Deal',
  workspace_target: 'Sales target', subscription: 'Subscription', support_ticket: 'Support query', tenant: 'Organisation',
  role: 'Role', invitation: 'Invitation', membership: 'Member', user: 'Person', quote: 'Quote', contract: 'Contract',
  activity: 'Activity', task_plan: 'Recurring task', email_template: 'Email template', sequence: 'Sequence', call: 'Call',
  course: 'Course', certificate: 'Certificate', employee: 'Employee', product: 'Product', territory: 'Territory',
};

const words = (s: string) => s.replace(/[._-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim().toLowerCase();
const cap = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

/** "Company", "Support query", "Email template"… for a record type code. */
export function auditRecordTypeLabel(type: string): string {
  return RECORD_TYPE_WORDS[type] ?? cap(words(type));
}

/**
 * An action code in words: "Added a company" style for the plain verbs, "Deal: won" or "Company: employee added"
 * for the rest. Used for entries the log wrote on its own and for any action the screen has no label for.
 */
export function describeAuditAction(action: string): string {
  const dot = action.indexOf('.');
  if (dot < 0) return cap(words(action));
  const base = auditRecordTypeLabel(action.slice(0, dot));
  const what = action.slice(dot + 1);
  const lower = base.toLowerCase();
  if (what === 'created') return `Added ${lower}`;
  if (what === 'updated') return `Changed ${lower}`;
  if (what === 'saved') return `Saved ${lower}`;
  if (what === 'deleted') return `Deleted ${lower}`;
  return `${base}: ${words(what)}`;
}

/** "First name" for firstName, "Owner" for owner_id. */
export function auditFieldLabel(field: string): string {
  return cap(words(field.replace(/(Id|_id)$/, '')));
}

export const platformAuditQuerySchema = z.object({
  tenantId: z.string().uuid().optional(),
  operatorId: z.string().uuid().optional(),
  /** Part of the action name, such as "subscription" or "plan.". */
  action: z.string().trim().max(80).optional(),
  /** What the entry is about (ADR 0074, C3): client, operator, role, plan, provider, setting, ticket... */
  targetType: z.string().trim().max(40).optional(),
  targetId: z.string().trim().max(120).optional(),
  /** Free text matched against the action, the target's name and the operator's email. */
  q: z.string().trim().max(120).optional(),
  /** Calendar days, inclusive, in UTC. */
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  /** Entries older than this time, for the next page. */
  before: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});
export type PlatformAuditQuery = z.infer<typeof platformAuditQuerySchema>;
