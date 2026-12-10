import { z } from 'zod';
import { FEATURE_KEYS, FEATURES, type FeatureKey, featureKeySchema } from './features';
import { type ActionGrants, WORKSPACE_BLACKLIST_MAX_DAYS, type WorkspaceAction, type WorkspaceLevel } from './workspaces';

/*
 * Console Workspace Management (workspace management, sections 18-22): every client's Super, Manager and Executive
 * Workspaces in one directory, with their status, and the Console's actions on them. A Super Workspace is its client:
 * suspending it suspends the client, deleting it closes the company (30 days to restore, then erased).
 */

export const CONSOLE_WORKSPACE_STATUSES = ['ACTIVE', 'PENDING', 'SUSPENDED', 'BLACKLISTED', 'DELETED'] as const;
export type ConsoleWorkspaceStatus = (typeof CONSOLE_WORKSPACE_STATUSES)[number];

export const CONSOLE_WORKSPACE_STATUS_LABEL: Record<ConsoleWorkspaceStatus, string> = {
  ACTIVE: 'Active',
  PENDING: 'Pending',
  SUSPENDED: 'Suspended',
  BLACKLISTED: 'Temporarily blacklisted',
  DELETED: 'Deleted',
};

export const CONSOLE_WORKSPACE_STATUS_TEXT: Record<ConsoleWorkspaceStatus, string> = {
  ACTIVE: 'Its people can sign in and work.',
  PENDING: 'Nobody has accepted the invitation yet.',
  SUSPENDED: 'Its people, and everyone below it, cannot work until it is reactivated.',
  BLACKLISTED: 'Blocked until a set day, then it lifts by itself.',
  DELETED: 'Removed. Its records went to the workspace above; it can be restored.',
};

export const consoleWorkspaceQuerySchema = z
  .object({
    q: z.string().trim().max(120).optional(),
    level: z.enum(['SUPER', 'MANAGER', 'EXECUTIVE']).optional(),
    status: z.enum(CONSOLE_WORKSPACE_STATUSES).optional(),
    tenantId: z.string().uuid().optional(),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
  })
  .strict();
export type ConsoleWorkspaceQuery = z.infer<typeof consoleWorkspaceQuerySchema>;

export interface ConsoleDirectoryWorkspace {
  /** The workspace id; `root:<clientId>` for a Super Workspace that was never stored. */
  id: string;
  tenantId: string;
  client: string;
  level: WorkspaceLevel;
  name: string;
  designation: string;
  /** The person at its head (the first who joined), or the invited email while nobody has. */
  owner: { name: string; email: string } | null;
  invited: string | null;
  status: ConsoleWorkspaceStatus;
  /** Why it is blocked or removed, when someone said. */
  statusReason: string | null;
  /** A blacklist's end, or for a deleted Super Workspace the day its data is erased. */
  statusUntil: string | null;
  /** The current block was set by the Console: the client cannot lift it. */
  lockedByConsole: boolean;
  /** Whether a deleted workspace can still be restored. */
  restorable: boolean;
  createdAt: string;
  users: number;
  parent: { id: string; name: string; level: WorkspaceLevel } | null;
  permissions: { features: number; deleteAllowed: boolean; createsExecutives: boolean };
}

export interface ConsoleWorkspaceList {
  rows: ConsoleDirectoryWorkspace[];
  total: number;
  page: number;
  pageSize: number;
  /** Over every workspace the filters other than status match, so the status chips show what each would list. */
  counts: Record<ConsoleWorkspaceStatus, number>;
}

export interface ConsoleWorkspaceHistoryEntry {
  at: string;
  action: string;
  /** "Ada Ops (SampForce)" for the Console, the person's name for the client. */
  actor: string;
  outcome: 'SUCCEEDED' | 'FAILED' | 'REFUSED';
  detail: string | null;
}

export interface ConsoleWorkspaceDetail extends ConsoleDirectoryWorkspace {
  description: string | null;
  department: string | null;
  people: { name: string; email: string; role: string }[];
  children: { id: string; name: string; level: WorkspaceLevel; status: ConsoleWorkspaceStatus }[];
  /** Feature keys it may use now. */
  features: string[];
  /** The client's own features (its plan with the Console's changes): what the Console can allow here (ADR 0140). */
  organisationFeatures: string[];
  /** The Console's say on its sections, over the Super Workspace's (ADR 0140); empty for a Super Workspace. */
  consoleAccess: ConsoleSectionAccess;
  /** Sections hidden from its menu or locked to viewing, by the Console here or above. */
  consoleHidden: string[];
  consoleLocked: string[];
  history: ConsoleWorkspaceHistoryEntry[];
}

const reason = z.string().trim().min(3).max(500);
/** The operator's own password: every block and every delete asks for it again. */
const password = z.string().min(1).max(200);

export const consoleWorkspaceEditSchema = z
  .object({ name: z.string().trim().min(2).max(80).optional(), designation: z.string().trim().min(2).max(80).optional(), description: z.string().trim().max(500).nullable().optional(), reason })
  .strict();
export type ConsoleWorkspaceEditInput = z.infer<typeof consoleWorkspaceEditSchema>;

export const consoleWorkspaceSuspendSchema = z.object({ reason, password }).strict();
export type ConsoleWorkspaceSuspendInput = z.infer<typeof consoleWorkspaceSuspendSchema>;

export const consoleWorkspaceBlacklistSchema = z
  .object({
    until: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose the day the blacklist ends')
      .refine((d) => new Date(`${d}T00:00:00Z`).getTime() <= Date.now() + (WORKSPACE_BLACKLIST_MAX_DAYS + 1) * 86_400_000, 'A blacklist lasts at most a year'),
    reason,
    password,
  })
  .strict();
export type ConsoleWorkspaceBlacklistInput = z.infer<typeof consoleWorkspaceBlacklistSchema>;

export const consoleWorkspaceDeleteSchema = z.object({ confirmName: z.string().trim().min(1).max(120), reason, password }).strict();
export type ConsoleWorkspaceDeleteInput = z.infer<typeof consoleWorkspaceDeleteSchema>;

export const consoleWorkspaceRestoreSchema = z.object({ reason }).strict();
export type ConsoleWorkspaceRestoreInput = z.infer<typeof consoleWorkspaceRestoreSchema>;

// ───────────── The Console's say on one workspace's sections (ADR 0140) ─────────────

/**
 * Per section of a Manager or Executive Workspace, over what the Super Workspace gave: allow (give it even if the
 * workspace above did not, as long as the client's plan has it), hide (out of the menu), lock (view, reports and
 * export only) or remove (taken away, from the workspaces below it too). No entry: as the Super Workspace set it.
 */
export const CONSOLE_SECTION_STATES = ['allow', 'hide', 'lock', 'remove'] as const;
export type ConsoleSectionState = (typeof CONSOLE_SECTION_STATES)[number];
export type ConsoleSectionAccess = Partial<Record<FeatureKey, ConsoleSectionState>>;

export const consoleSectionAccessSchema = z.record(featureKeySchema, z.enum(CONSOLE_SECTION_STATES)) as unknown as z.ZodType<ConsoleSectionAccess>;
export const putConsoleSectionAccessSchema = z.object({ access: consoleSectionAccessSchema, reason }).strict();
export type PutConsoleSectionAccess = z.infer<typeof putConsoleSectionAccessSchema>;

/** Reads a stored value leniently: unknown sections and states are dropped. */
export function parseConsoleSectionAccess(stored: unknown): ConsoleSectionAccess {
  const out: ConsoleSectionAccess = {};
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return out;
  for (const [k, v] of Object.entries(stored as Record<string, unknown>))
    if ((FEATURE_KEYS as readonly string[]).includes(k) && (CONSOLE_SECTION_STATES as readonly string[]).includes(v as string)) out[k as FeatureKey] = v as ConsoleSectionState;
  return out;
}

const LOCKED_ACTIONS: readonly WorkspaceAction[] = ['view', 'reports', 'export'];

/**
 * Applies the Console's say to a workspace's effective access (ADR 0140). Allow adds a section the client has (with its
 * parent section); remove takes a section and its subsections away; lock keeps view, reports and export only.
 */
export function applyConsoleSectionAccess(
  access: { features: FeatureKey[]; actions: ActionGrants },
  console: ConsoleSectionAccess,
  organisationFeatures: readonly FeatureKey[],
  moduleActions: (actions: ActionGrants, feature: FeatureKey) => WorkspaceAction[],
): { features: FeatureKey[]; actions: ActionGrants; hidden: FeatureKey[]; locked: FeatureKey[] } {
  const features = new Set(access.features);
  const actions: ActionGrants = { ...access.actions };
  const hidden: FeatureKey[] = [];
  const locked: FeatureKey[] = [];
  const org = new Set(organisationFeatures);
  for (const [key, state] of Object.entries(console) as [FeatureKey, ConsoleSectionState][]) {
    if (state === 'allow' && org.has(key)) {
      features.add(key);
      const parent = FEATURES.find((f) => f.key === key)?.parent;
      if (parent && org.has(parent)) features.add(parent);
    }
  }
  for (const [key, state] of Object.entries(console) as [FeatureKey, ConsoleSectionState][]) {
    if (state === 'remove') {
      features.delete(key);
      for (const f of FEATURES) if (f.parent === key) features.delete(f.key);
    } else if (state === 'hide') hidden.push(key);
    else if (state === 'lock') {
      locked.push(key);
      actions[key] = moduleActions(actions, key).filter((a) => LOCKED_ACTIONS.includes(a));
    }
  }
  return { features: FEATURES.map((f) => f.key).filter((k) => features.has(k)), actions, hidden, locked };
}
