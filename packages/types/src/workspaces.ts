import { z } from 'zod';
import { FEATURE_BY_KEY, FEATURE_GROUPS, FEATURE_KEYS, type FeatureGroup, type FeatureKey, featureKeySchema, normaliseFeatures, withParents } from './features';
import { FIELD_ACCESS_IDS } from './field-access';

/*
 * The four-level workspace hierarchy (ADR 0071).
 *
 * Console Admin (platform staff, the operator console) → Super Workspace (one per client organisation, the root) →
 * Manager Workspaces → Executive Workspaces. Every workspace of an organisation shares its CRM data; a workspace
 * narrows what its people may see and do with two kinds of grant:
 *
 *  - features: which catalogue features (modules, features, subfeatures) the workspace has;
 *  - actions: what its people may do within them, per module (catalogue group) and optionally per feature.
 *
 * A child's grant is always intersected with its parent's effective grant, recomputed on every request, so nothing
 * is copied down and a revocation anywhere applies to the whole branch below at once.
 */

export const WORKSPACE_LEVELS = ['SUPER', 'MANAGER', 'EXECUTIVE'] as const;
export type WorkspaceLevel = (typeof WORKSPACE_LEVELS)[number];
export const workspaceLevelSchema = z.enum(WORKSPACE_LEVELS);

/** The designation shown with a workspace until its creator names another. */
export const DEFAULT_WORKSPACE_DESIGNATION: Record<WorkspaceLevel, string> = {
  SUPER: 'Client Administrator',
  MANAGER: 'Sales Manager',
  EXECUTIVE: 'Sales Executive',
};

export const WORKSPACE_LEVEL_LABEL: Record<WorkspaceLevel, string> = {
  SUPER: 'Super Workspace',
  MANAGER: 'Manager Workspace',
  EXECUTIVE: 'Executive Workspace',
};

/**
 * Kinds of workspace below the Super Workspace (ADR 0112). An HR Workspace is a Manager Workspace for the people team:
 * the same rules, limits and permissions as any Manager Workspace, with its own name, designation and badge.
 */
export const WORKSPACE_KINDS = ['HR'] as const;
export type WorkspaceKind = (typeof WORKSPACE_KINDS)[number];
export const WORKSPACE_KIND_LABEL: Record<WorkspaceKind, string> = { HR: 'HR Workspace' };
export const WORKSPACE_KIND_DESIGNATION: Record<WorkspaceKind, string> = { HR: 'HR Manager' };

/** The label of a workspace: its kind's when it has one (HR Workspace), else its level's. */
export function workspaceLabel(level: WorkspaceLevel, kind?: WorkspaceKind | null): string {
  return kind ? WORKSPACE_KIND_LABEL[kind] : WORKSPACE_LEVEL_LABEL[level];
}

export const WORKSPACE_ACTIONS = ['view', 'create', 'edit', 'delete', 'export', 'assign', 'approve', 'manage', 'configure', 'reports', 'cross_workspace'] as const;
export type WorkspaceAction = (typeof WORKSPACE_ACTIONS)[number];
export const workspaceActionSchema = z.enum(WORKSPACE_ACTIONS);

export const WORKSPACE_ACTION_LABEL: Record<WorkspaceAction, string> = {
  view: 'View',
  create: 'Create',
  edit: 'Edit',
  delete: 'Delete',
  export: 'Export',
  assign: 'Assign',
  approve: 'Approve',
  manage: 'Manage',
  configure: 'Configure',
  reports: 'Access reports',
  cross_workspace: 'Access other workspaces',
};

/** A module is a catalogue group; action grants are kept per module, and may be narrowed per feature key. */
export type WorkspaceModule = FeatureGroup;
export const WORKSPACE_MODULES: readonly WorkspaceModule[] = FEATURE_GROUPS;

/** Actions per module (a FeatureGroup) or per feature key. A key that is missing means "nothing" below the root. */
export type ActionGrants = Partial<Record<string, WorkspaceAction[]>>;

const ACTION_KEYS = new Set<string>([...FEATURE_GROUPS, ...FEATURE_KEYS]);
export const actionGrantsSchema = z
  .record(z.string(), z.array(workspaceActionSchema).max(WORKSPACE_ACTIONS.length))
  .refine((g) => Object.keys(g).every((k) => ACTION_KEYS.has(k)), 'Unknown module or feature');

/** Every action on every module: what the root has when the Console sets no ceiling. */
export function allActions(): ActionGrants {
  return Object.fromEntries(FEATURE_GROUPS.map((g) => [g, [...WORKSPACE_ACTIONS]]));
}

/** Keeps known actions in catalogue order, without duplicates. */
export function normaliseActions(list: readonly string[]): WorkspaceAction[] {
  const set = new Set(list);
  return WORKSPACE_ACTIONS.filter((a) => set.has(a));
}

/** Reads a stored grant leniently: unknown keys and actions are dropped. */
export function parseActionGrants(stored: unknown): ActionGrants {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {};
  const out: ActionGrants = {};
  for (const [k, v] of Object.entries(stored as Record<string, unknown>)) {
    if (!ACTION_KEYS.has(k) || !Array.isArray(v)) continue;
    out[k] = normaliseActions(v.filter((a): a is string => typeof a === 'string'));
  }
  return out;
}

/**
 * A child's effective actions: for every module and feature key, what it was granted AND what its parent has.
 * A feature-level entry only narrows; it never adds actions its module does not have.
 */
export function intersectActions(parent: ActionGrants, own: ActionGrants): ActionGrants {
  const out: ActionGrants = {};
  for (const key of Object.keys(own)) {
    const mine = own[key] ?? [];
    const theirs = parent[key] ?? (FEATURE_GROUPS.includes(key as FeatureGroup) ? [] : moduleActions(parent, key));
    out[key] = mine.filter((a) => theirs.includes(a));
  }
  // A feature-level narrowing on the parent still applies to the child.
  for (const key of Object.keys(parent)) {
    if (key in out || FEATURE_GROUPS.includes(key as FeatureGroup)) continue;
    out[key] = [...(parent[key] ?? [])];
  }
  return out;
}

function moduleActions(grants: ActionGrants, featureKey: string): WorkspaceAction[] {
  const group = FEATURE_BY_KEY[featureKey as FeatureKey]?.group;
  return group ? (grants[group] ?? []) : [];
}

/** Whether `grants` allow `action` on `feature`: its module allows it and no feature-level entry takes it away. */
export function actionAllowed(grants: ActionGrants, feature: FeatureKey, action: WorkspaceAction): boolean {
  const group = FEATURE_BY_KEY[feature].group;
  if (!(grants[group] ?? []).includes(action)) return false;
  const narrowed = grants[feature];
  return !narrowed || narrowed.includes(action);
}

/**
 * Actions a new child gets unless its creator chooses: everything its parent has, minus what each level never needs.
 * Delete is never on by default (workspace redesign W2): the workspace above turns it on where it is wanted.
 */
export function defaultChildActions(level: Exclude<WorkspaceLevel, 'SUPER'>, parent: ActionGrants): ActionGrants {
  const keep: Record<Exclude<WorkspaceLevel, 'SUPER'>, readonly WorkspaceAction[]> = {
    MANAGER: ['view', 'create', 'edit', 'export', 'assign', 'approve', 'manage', 'reports'],
    EXECUTIVE: ['view', 'create', 'edit', 'reports'],
  };
  const out: ActionGrants = {};
  for (const [key, list] of Object.entries(parent)) {
    let allowed = (list ?? []).filter((a) => keep[level].includes(a));
    // Executives only look at administration (their own profile, targets and tasks); they never run it.
    if (level === 'EXECUTIVE' && key === 'Administration') allowed = allowed.filter((a) => a === 'view');
    out[key] = allowed;
  }
  return out;
}

/** A child's effective features: its own grant that its parent also has, without orphaned subfeatures. */
export function intersectFeatures(parent: readonly FeatureKey[], own: readonly string[]): FeatureKey[] {
  const p = new Set(parent);
  return withParents(normaliseFeatures(own).filter((k) => p.has(k)));
}

// ───────────── API shapes ─────────────

const name = z.string().trim().min(2).max(80);

/** Whose records a Manager Workspace sees (W5): its whole team, or only its own people's. */
export const WORKSPACE_ACCESS_LEVELS = ['TEAM', 'OWN'] as const;
export type WorkspaceAccessLevel = (typeof WORKSPACE_ACCESS_LEVELS)[number];
const designation = z.string().trim().min(2).max(80);

/** Fill a new workspace: invite someone by email, or move a member of the organisation into it. */
export const workspacePersonSchema = z.union([
  z
    .object({
      inviteEmail: z.string().trim().toLowerCase().email().max(254),
      roleKey: z.string().trim().min(2).max(64).optional(),
      /** The person's name and work phone (W5 wizard): the name pre-fills their accept page. */
      name: z.string().trim().min(2).max(120).optional(),
      phone: z.string().trim().regex(/^\+?[0-9 ()-]{6,24}$/, 'Enter a phone number with digits only, and an optional + at the start').optional(),
    })
    .strict(),
  z.object({ userId: z.string().uuid() }).strict(),
]);

export const createWorkspaceSchema = z
  .object({
    level: z.enum(['MANAGER', 'EXECUTIVE']),
    name,
    designation: designation.optional(),
    /** Executive Workspaces: the Manager Workspace it reports to; omitted = directly under the Super Workspace. */
    parentId: z.string().uuid().optional(),
    /** Omitted = everything the parent has. */
    features: z.array(featureKeySchema).max(FEATURE_KEYS.length).optional(),
    actions: actionGrantsSchema.optional(),
    person: workspacePersonSchema.optional(),
    /** Wizard details (W5). */
    department: z.string().trim().min(1).max(80).optional(),
    description: z.string().trim().max(500).optional(),
    /** Manager Workspaces: whose records it sees. TEAM (default) = its own and its executives'; OWN = its own only. */
    accessLevel: z.enum(WORKSPACE_ACCESS_LEVELS).optional(),
    /** DEACTIVATED creates it switched off, so it can be prepared before its person starts. */
    status: z.enum(['ACTIVE', 'DEACTIVATED']).optional(),
    /** Manager Workspaces (Super Workspace only): existing Executive Workspaces to move under it. */
    executiveIds: z.array(z.string().uuid()).max(100).optional(),
    /** HR makes a Manager Workspace an HR Workspace (ADR 0112). */
    kind: z.enum(WORKSPACE_KINDS).optional(),
    /** Everything the Permission Center sets, chosen while creating (ADR 0112): see workspacePermissionsSchema. */
    canCreateExecutives: z.boolean().optional(),
    canViewOtherManagers: z.boolean().optional(),
    canViewAuditLog: z.boolean().optional(),
    canChatWithPeers: z.boolean().optional(),
    hiddenFields: z.array(z.enum(FIELD_ACCESS_IDS)).max(FIELD_ACCESS_IDS.length).optional(),
    lockedFields: z.array(z.enum(FIELD_ACCESS_IDS)).max(FIELD_ACCESS_IDS.length).optional(),
  })
  .strict();
export type CreateWorkspaceInput = z.infer<typeof createWorkspaceSchema>;

export const updateWorkspaceSchema = z
  .object({
    name: name.optional(),
    designation: designation.optional(),
    department: z.string().trim().max(80).optional(),
    description: z.string().trim().max(500).optional(),
    accessLevel: z.enum(WORKSPACE_ACCESS_LEVELS).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Change at least one thing');
export type UpdateWorkspaceInput = z.infer<typeof updateWorkspaceSchema>;

/** What a parent hands down to one child. Only the parent level may change it; nobody changes their own. */
export const workspacePermissionsSchema = z
  .object({
    features: z.array(featureKeySchema).max(FEATURE_KEYS.length).optional(),
    actions: actionGrantsSchema.optional(),
    /** Manager Workspaces only, set by the Super Workspace. */
    canCreateExecutives: z.boolean().optional(),
    canViewOtherManagers: z.boolean().optional(),
    /** Manager only: whether it may read its own team's audit log. */
    canViewAuditLog: z.boolean().optional(),
    /** Manager and Executive Workspaces, set by their parent: chat with workspaces of the same level. */
    canChatWithPeers: z.boolean().optional(),
    /**
     * Field access (ADR 0096), set by the workspace above: record fields this workspace never sees, and fields it sees
     * but cannot change. Whatever the Console withholds from the level, or the parent has hidden, stays hidden anyway.
     */
    hiddenFields: z.array(z.enum(FIELD_ACCESS_IDS)).max(FIELD_ACCESS_IDS.length).optional(),
    lockedFields: z.array(z.enum(FIELD_ACCESS_IDS)).max(FIELD_ACCESS_IDS.length).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Change at least one permission');
export type WorkspacePermissionsInput = z.infer<typeof workspacePermissionsSchema>;

export const moveWorkspaceSchema = z.object({ parentId: z.string().uuid().nullable() }).strict();
export type MoveWorkspaceInput = z.infer<typeof moveWorkspaceSchema>;

export const assignWorkspaceMemberSchema = z.object({ userId: z.string().uuid() }).strict();
export type AssignWorkspaceMemberInput = z.infer<typeof assignWorkspaceMemberSchema>;

/**
 * A new invitation link for a Manager, HR or Executive Workspace (ADR 0112): for the person already invited (a lost
 * link; the old one stops working) or, with an email, for someone new. The Super Workspace is never invited into.
 */
export const workspaceInvitationSchema = z
  .object({
    email: z.string().trim().toLowerCase().email().max(254).optional(),
    name: z.string().trim().min(2).max(120).optional(),
    phone: z.string().trim().regex(/^\+?[0-9 ()-]{6,24}$/, 'Enter a phone number with digits only, and an optional + at the start').optional(),
  })
  .strict();
export type WorkspaceInvitationInput = z.infer<typeof workspaceInvitationSchema>;

/** A pending invitation into a workspace, as its card lists it. */
export interface WorkspaceInvitation {
  id: string;
  email: string;
  name: string | null;
  expiresAt: string;
}

/** Returned once when a link is made: only its hash is stored, so it cannot be shown again. */
export interface WorkspaceInvitationCreated extends WorkspaceInvitation {
  workspaceId: string;
  inviteUrl: string;
}

/**
 * Whether an email can be given a new workspace (W5, spec section 3): one email holds one role in an organisation.
 * Checked as the person types and again when the workspace is created.
 */
export const workspaceEmailCheckSchema = z.object({ email: z.string().trim().toLowerCase().email().max(254) }).strict();

export interface WorkspaceEmailCheck {
  available: boolean;
  /** EMAIL_IN_WORKSPACE (already works here) or EMAIL_INVITED (a pending invitation elsewhere). */
  code?: 'EMAIL_IN_WORKSPACE' | 'EMAIL_INVITED';
  message?: string;
}

/** Deactivating a Manager or Executive Workspace (W4): reversible, with a reason for the audit log. */
export const deactivateWorkspaceSchema = z.object({ reason: z.string().trim().min(3).max(500) }).strict();
export type DeactivateWorkspaceInput = z.infer<typeof deactivateWorkspaceSchema>;

/** The longest temporary blacklist, in days. */
export const WORKSPACE_BLACKLIST_MAX_DAYS = 365;

/**
 * Temporarily blacklisting a workspace: stopped like a deactivation, lifting by itself at the start of `until`
 * (YYYY-MM-DD, after today, at most a year away).
 */
export const blacklistWorkspaceSchema = z
  .object({
    until: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose the day the blacklist ends')
      .refine((d) => new Date(`${d}T00:00:00Z`).getTime() <= Date.now() + (WORKSPACE_BLACKLIST_MAX_DAYS + 1) * 86_400_000, 'A blacklist lasts at most a year'),
    reason: z.string().trim().min(3).max(500),
  })
  .strict();
export type BlacklistWorkspaceInput = z.infer<typeof blacklistWorkspaceSchema>;

/**
 * Deleting a Manager or Executive Workspace (W4): the person types its name, and names the workspace that receives
 * its records (and, for a manager, its Executive Workspaces). Nothing in the CRM is erased.
 */
export const deleteWorkspaceSchema = z
  .object({ confirmName: z.string().trim().min(1).max(120), handoverToId: z.string().uuid().nullable().optional() })
  .strict();
export type DeleteWorkspaceInput = z.infer<typeof deleteWorkspaceSchema>;

/** What deleting a workspace would touch, shown before anyone confirms (W4). */
export interface WorkspaceImpact {
  id: string;
  name: string;
  level: WorkspaceLevel;
  /** People who lose access to the organisation when it is deleted. */
  people: WorkspacePerson[];
  pendingInvites: number;
  /** Executive Workspaces below a manager: they move to the receiving workspace, with their people. */
  workspacesBelow: { id: string; name: string; people: number }[];
  /** Records owned by its people that move to the receiving workspace's person. */
  records: { companies: number; contacts: number; leads: number; deals: number; openTasks: number };
  /** Workspaces that may receive the records: the caller's own and the ones it manages, never this one or below. */
  handoverOptions: { id: string; name: string; level: WorkspaceLevel; receiver: string | null }[];
  /** Whether a receiving workspace must be chosen (there are records or workspaces to hand over). */
  handoverRequired: boolean;
}

/** What a delete did, for the confirmation message. */
export interface WorkspaceDeleted {
  name: string;
  handoverTo: string | null;
  recordsMoved: number;
  workspacesMoved: number;
  peopleRemoved: number;
}

export interface WorkspacePerson {
  userId: string;
  name: string;
  email: string;
}

export interface WorkspaceUsage {
  managers: { used: number; max: number | null };
  executives: { used: number; max: number | null };
}

export interface WorkspaceRow {
  id: string;
  /** The organisation (tenant) id. */
  organizationId: string;
  level: WorkspaceLevel;
  name: string;
  designation: string;
  parentId: string | null;
  people: WorkspacePerson[];
  /** Invitations sent into it and not accepted yet. */
  pendingInvites: string[];
  /** The same invitations with what a new link or a withdrawal needs (ADR 0112). */
  invitations: WorkspaceInvitation[];
  /** HR for an HR Workspace (a kind of Manager Workspace), else null. */
  kind: WorkspaceKind | null;
  /** What the workspace may use now (after inheritance). */
  features: FeatureKey[];
  actions: ActionGrants;
  /** Features its parent has that were not handed to it: shown as restricted, grantable by the parent. */
  restrictedFeatures: FeatureKey[];
  canCreateExecutives: boolean;
  canViewOtherManagers: boolean;
  canViewAuditLog: boolean;
  /** Managers: may chat with other managers. Executives: with the other executives of their team. */
  canChatWithPeers: boolean;
  /** Field access its parent set on it (ADR 0096): fields hidden from it, and fields it may see but not change. */
  hiddenFields: string[];
  lockedFields: string[];
  /** What applies to it in the end: its own, its parent's and the Console's for its level together. */
  effectiveHiddenFields: string[];
  effectiveLockedFields: string[];
  /** Whether the caller may change what this workspace is granted (they are its parent level). */
  editable: boolean;
  department: string | null;
  description: string | null;
  /** Managers: TEAM sees its executives' records too, OWN only its own people's. */
  accessLevel: WorkspaceAccessLevel;
  /** Set while the workspace is deactivated (W4): its people, and everyone below it, cannot work until reactivated. */
  deactivatedAt: string | null;
  deactivationReason: string | null;
  /** Set while temporarily blacklisted: when the block lifts by itself (ISO), and why it was set. */
  blacklistedUntil: string | null;
  blacklistReason: string | null;
  /** The Console set the current block: only SampForce support can lift it. */
  lockedByConsole: boolean;
  createdAt: string;
}

export interface WorkspaceTree {
  organization: { id: string; name: string };
  usage: WorkspaceUsage;
  /** The caller's own workspace and what they may do here. */
  mine: WorkspaceRow;
  canCreate: { managers: boolean; executives: boolean };
  /** Workspaces the caller can see: the whole organisation for the Super Workspace, the branch below a manager. */
  workspaces: WorkspaceRow[];
  /** The Console's limits for this organisation's levels (W3): what may never be granted below the Super Workspace. */
  rules: import('./workspace-rules').WorkspaceRules;
}

/** The caller's identity in the hierarchy, shown in the header and the profile (ADR 0071). */
export interface WorkspaceIdentity {
  id: string;
  level: WorkspaceLevel;
  levelLabel: string;
  name: string;
  /** The workspace's designation (system access), not the person's job title. */
  designation: string;
  organizationId: string;
  organizationName: string;
  /** The person's job title from the organisation's designations; never grants anything. */
  jobTitle: string | null;
  reportingManager: { id: string; name: string } | null;
  parent: { id: string; name: string; level: WorkspaceLevel } | null;
  actions: ActionGrants;
}

// ───────────── Closing the company (workspace redesign W7) ─────────────

/** Days the Console can reopen a closed company before its data is erased. */
export const COMPANY_REOPEN_DAYS = 30;

/** POST /tenants/current/close: the typed company name, an optional reason and the second confirmation. */
export const closeCompanySchema = z.object({
  confirmName: z.string().trim().min(1).max(200),
  reason: z.string().trim().max(500).optional(),
  understood: z.literal(true),
});
export type CloseCompanyInput = z.infer<typeof closeCompanySchema>;

/** GET /tenants/current/close-impact: everything closing the company stops. */
export interface CompanyCloseImpact {
  name: string;
  workspaces: { id: string; name: string; level: WorkspaceLevel; people: number }[];
  people: number;
  records: { companies: number; contacts: number; leads: number; deals: number; openTasks: number };
  /** The date the data is erased if the company is closed now and not reopened. */
  eraseAfter: string;
}

export interface CompanyClosed {
  name: string;
  eraseAfter: string;
}

/** POST /operator/clients/:id/reopen. */
export const reopenCompanySchema = z.object({ reason: z.string().trim().min(3).max(500) });
export type ReopenCompanyInput = z.infer<typeof reopenCompanySchema>;
