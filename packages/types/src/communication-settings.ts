import { z } from 'zod';
import { MAIL_SECURITY, type MailSecurity } from './mail';

/**
 * Communication Settings (ADR 0116): one place for every SMTP connection of the organisation, the email accounts built
 * from them, which workspaces and people may use each account, and what each person may do with it. Passwords never
 * leave the server: rows only say whether one is saved. Reading mailboxes over IMAP was removed (ADR 0124).
 */

// ───────────── Providers ─────────────

export const COMM_PROVIDERS = ['gmail', 'microsoft365', 'outlook', 'zoho', 'yahoo', 'icloud', 'custom'] as const;
export type CommProvider = (typeof COMM_PROVIDERS)[number];

export interface CommProviderInfo {
  key: CommProvider;
  name: string;
  smtp: { host: string; port: number; security: MailSecurity };
  /** What to do on the provider's side first, in one or two sentences. */
  help: string;
  /** Capabilities that depend on the provider, shown so nobody expects more than it gives. */
  notes: string[];
}

export const COMM_PROVIDER_INFO: Record<CommProvider, CommProviderInfo> = {
  gmail: {
    key: 'gmail',
    name: 'Gmail / Google Workspace',
    smtp: { host: 'smtp.gmail.com', port: 465, security: 'tls' },
    help: 'Use an app password (myaccount.google.com/apppasswords, needs 2-Step Verification).',
    notes: ['Google limits sending to about 500 emails a day (2,000 for Google Workspace).'],
  },
  microsoft365: {
    key: 'microsoft365',
    name: 'Microsoft 365 / Outlook (work)',
    smtp: { host: 'smtp.office365.com', port: 587, security: 'starttls' },
    help: 'Your Microsoft 365 admin must allow Authenticated SMTP for the mailbox (admin center > Users > Mail > Manage email apps). If Microsoft refuses passwords, send through Microsoft 365 under Integrations instead.',
    notes: ['Microsoft is switching off passwords for SMTP.', 'Microsoft limits sending to 10,000 recipients a day per mailbox.'],
  },
  outlook: {
    key: 'outlook',
    name: 'Outlook.com / Hotmail (personal)',
    smtp: { host: 'smtp-mail.outlook.com', port: 587, security: 'starttls' },
    help: 'Use your Outlook.com address and password. If Microsoft refuses passwords, send through Microsoft 365 under Integrations instead.',
    notes: ['Microsoft is switching off passwords for SMTP.'],
  },
  zoho: {
    key: 'zoho',
    name: 'Zoho Mail',
    smtp: { host: 'smtp.zoho.com', port: 465, security: 'tls' },
    help: 'With two-factor sign-in, use an application-specific password. Accounts in India use smtp.zoho.in.',
    notes: [],
  },
  yahoo: {
    key: 'yahoo',
    name: 'Yahoo Mail',
    smtp: { host: 'smtp.mail.yahoo.com', port: 465, security: 'tls' },
    help: 'Use an app password: Yahoo account security > Generate app password.',
    notes: [],
  },
  icloud: {
    key: 'icloud',
    name: 'iCloud Mail',
    smtp: { host: 'smtp.mail.me.com', port: 587, security: 'starttls' },
    help: 'Use an app-specific password from account.apple.com (Sign-In and Security).',
    notes: [],
  },
  custom: {
    key: 'custom',
    name: 'Other / custom mail server',
    smtp: { host: '', port: 587, security: 'starttls' },
    help: 'Your email provider or IT team can tell you the SMTP server name (often mail.yourcompany.com).',
    notes: ['Read receipts are never promised: most servers do not report them.'],
  },
};

// ───────────── Permissions ─────────────

export const EMAIL_PERMISSIONS = ['send', 'reply', 'reply_all', 'forward', 'compose', 'edit_drafts', 'view_tracking', 'manage_smtp'] as const;
export type EmailPermission = (typeof EMAIL_PERMISSIONS)[number];

export const EMAIL_PERMISSION_INFO: Record<EmailPermission, { label: string; description: string }> = {
  send: { label: 'Send emails', description: 'Send new emails from this address' },
  reply: { label: 'Reply', description: 'Reply to the sender' },
  reply_all: { label: 'Reply all', description: 'Reply to everyone on the email' },
  forward: { label: 'Forward', description: 'Forward emails' },
  compose: { label: 'Compose', description: 'Write new emails and save drafts' },
  edit_drafts: { label: 'Edit drafts', description: 'Change and delete saved drafts' },
  view_tracking: { label: 'View tracking', description: 'See delivery and engagement status (Email Insights)' },
  manage_smtp: { label: 'Manage SMTP', description: 'Change and test this account’s sending settings' },
};

/**
 * Presets fill the list. Reading permissions (view_inbox, read, delete, download_attachments, manage_folders,
 * view_sent, manage_imap) went with IMAP (ADR 0124); stored rows that still hold them are read without them.
 */
export const EMAIL_PERMISSION_PRESETS = {
  send_only: ['send', 'compose'],
  send_reply: ['send', 'compose', 'reply', 'reply_all'],
  monitor: ['view_tracking'],
  full: EMAIL_PERMISSIONS.filter((p) => p !== 'manage_smtp'),
  owner: [...EMAIL_PERMISSIONS],
} as const satisfies Record<string, readonly EmailPermission[]>;
export type EmailPermissionPreset = keyof typeof EMAIL_PERMISSION_PRESETS;

export const EMAIL_PRESET_LABELS: Record<EmailPermissionPreset, string> = {
  send_only: 'Send only',
  send_reply: 'Send + reply',
  monitor: 'Tracking only',
  full: 'Full email access',
  owner: 'Full access + settings',
};

/** Permissions that need a server to send (SMTP). */
export const EMAIL_SEND_PERMISSIONS: readonly EmailPermission[] = ['send', 'reply', 'reply_all', 'forward', 'compose', 'edit_drafts', 'manage_smtp'];

/** Sorted, de-duplicated and limited to known keys. */
export function normalisePermissions(list: readonly string[]): EmailPermission[] {
  const set = new Set(list);
  return EMAIL_PERMISSIONS.filter((p) => set.has(p));
}

/** The preset that matches exactly, if any. */
export function presetOf(list: readonly string[]): EmailPermissionPreset | null {
  const key = normalisePermissions(list).join(',');
  for (const [name, perms] of Object.entries(EMAIL_PERMISSION_PRESETS)) if (normalisePermissions(perms).join(',') === key) return name as EmailPermissionPreset;
  return null;
}

// ───────────── Manager delegation ─────────────

export const EMAIL_DELEGATION_RIGHTS = ['connect_own', 'manage_smtp', 'assign_executives', 'change_permissions', 'view_activity'] as const;
export type EmailDelegationRight = (typeof EMAIL_DELEGATION_RIGHTS)[number];

export const EMAIL_DELEGATION_INFO: Record<EmailDelegationRight, { label: string; description: string }> = {
  connect_own: { label: 'Connect email accounts', description: 'Add email accounts for their own workspace' },
  manage_smtp: { label: 'Manage SMTP', description: 'Change and test SMTP of accounts their workspace manages' },
  assign_executives: { label: 'Assign to executives', description: 'Give their own executives access to approved accounts' },
  change_permissions: { label: 'Change executive permissions', description: 'Change what their executives may do with an account' },
  view_activity: { label: 'View email activity', description: 'See activity and health of their accounts' },
};

export const emailDelegationSchema = z.object({
  rights: z.array(z.enum(EMAIL_DELEGATION_RIGHTS)).max(EMAIL_DELEGATION_RIGHTS.length),
});
export type EmailDelegationInput = z.infer<typeof emailDelegationSchema>;

// ───────────── Inputs ─────────────

const host = z
  .string()
  .trim()
  .min(1, 'Enter the server name')
  .max(253)
  .regex(/^[A-Za-z0-9.-]+$|^\[[0-9A-Fa-f:.]+\]$/, 'Enter a server name such as smtp.example.com');
const address = z.string().trim().toLowerCase().email('Enter an email address').max(254);
const secret = z.string().max(1024).nullable().optional();

export const smtpConnectionSchema = z.object({
  name: z.string().trim().min(1, 'Give the connection a name').max(120),
  address,
  displayName: z.string().trim().max(120).optional(),
  provider: z.enum(COMM_PROVIDERS),
  host,
  port: z.coerce.number().int().min(1).max(65535),
  security: z.enum(MAIL_SECURITY),
  /** password = user name + (app) password; none = no sign-in (a relay on a private network). */
  authMethod: z.enum(['password', 'none']).default('password'),
  username: z.string().trim().max(254).optional(),
  /** Omit or null to keep the saved one. */
  password: secret,
  workspaceNodeId: z.string().max(80).nullable().optional(),
});
export type SmtpConnectionInput = z.infer<typeof smtpConnectionSchema>;

/** Change only some settings; credentials kept unless typed again. */
export const smtpConnectionPatchSchema = smtpConnectionSchema.partial();

export const emailAccountSchema = z.object({
  name: z.string().trim().min(1, 'Give the account a name').max(120),
  address,
  displayName: z.string().trim().max(120).optional(),
  smtpId: z.string().uuid().nullable().optional(),
  sharing: z.enum(['SHARED', 'PRIVATE']).default('SHARED'),
  workspaceNodeId: z.string().max(80).nullable().optional(),
});
export type EmailAccountInput = z.infer<typeof emailAccountSchema>;
export const emailAccountPatchSchema = emailAccountSchema.partial().extend({ status: z.enum(['ACTIVE', 'INACTIVE', 'SUSPENDED']).optional() });
export type EmailAccountPatch = z.infer<typeof emailAccountPatchSchema>;

export const emailAllocationSchema = z.object({ workspaceNodeIds: z.array(z.string().max(80)).max(500) });

export const emailAccessSchema = z.object({
  userId: z.string().uuid(),
  permissions: z.array(z.enum(EMAIL_PERMISSIONS)).max(EMAIL_PERMISSIONS.length),
});
export type EmailAccessInput = z.infer<typeof emailAccessSchema>;

/** Everything the wizard collected, saved in one go once every test passed. */
export const emailWizardSchema = z.object({
  provider: z.enum(COMM_PROVIDERS),
  name: z.string().trim().min(1).max(120),
  address,
  displayName: z.string().trim().max(120).optional(),
  username: z.string().trim().max(254).optional(),
  password: z.string().max(1024).optional(),
  smtp: z.object({ host, port: z.coerce.number().int().min(1).max(65535), security: z.enum(MAIL_SECURITY) }),
  sharing: z.enum(['SHARED', 'PRIVATE']).default('SHARED'),
  workspaceNodeId: z.string().max(80).nullable().optional(),
  allocations: z.array(z.string().max(80)).max(500).default([]),
  access: z.array(emailAccessSchema).max(1000).default([]),
  makeDefault: z.boolean().default(false),
});
export type EmailWizardInput = z.input<typeof emailWizardSchema>;

/** Test settings before saving (wizard step 4). */
export const emailTestSchema = z.object({
  provider: z.enum(COMM_PROVIDERS),
  host,
  port: z.coerce.number().int().min(1).max(65535),
  security: z.enum(MAIL_SECURITY),
  address,
  username: z.string().trim().max(254).optional(),
  password: z.string().max(1024).optional(),
  /** Test with the saved password of this connection. */
  connectionId: z.string().uuid().optional(),
});
export type EmailTestInput = z.infer<typeof emailTestSchema>;

// ───────────── Rows ─────────────

export type CommConnectionStatus = 'ACTIVE' | 'INACTIVE' | 'SUSPENDED' | 'ERROR';
export type EmailAccountStatus = 'ACTIVE' | 'INACTIVE' | 'SUSPENDED';

export const COMM_ERROR_KINDS = ['auth', 'oauth_expired', 'network', 'tls', 'rate_limit', 'quota', 'server', 'config'] as const;
export type CommErrorKind = (typeof COMM_ERROR_KINDS)[number];

export interface CommHealth {
  /** ok: last test or use worked; warning: never tested, or old error; error: last attempt failed; off: inactive. */
  state: 'ok' | 'warning' | 'error' | 'off';
  lastTestAt: string | null;
  lastOkAt: string | null;
  lastError: string | null;
  errorKind: CommErrorKind | null;
  /** What to do, in words. */
  fix: string | null;
}

export interface CommWorkspaceRef {
  id: string;
  name: string;
  level: 'SUPER' | 'MANAGER' | 'EXECUTIVE';
}

export interface EmailConnectionRow {
  id: string;
  kind: 'SMTP';
  name: string;
  address: string;
  displayName: string | null;
  provider: CommProvider;
  host: string | null;
  port: number | null;
  security: MailSecurity | null;
  authMethod: 'password' | 'none';
  username: string | null;
  /** A password is saved (never the value). */
  hasSecret: boolean;
  status: CommConnectionStatus;
  isDefault: boolean;
  systemSender: boolean;
  workspace: CommWorkspaceRef;
  /** Email accounts using it. */
  accounts: { id: string; name: string }[];
  /** People with access through those accounts. */
  people: { userId: string; name: string; level: CommWorkspaceRef['level'] }[];
  health: CommHealth;
  lastSentAt: string | null;
  /** May the caller change it. */
  canManage: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface EmailAccessRow {
  id: string;
  userId: string;
  name: string;
  email: string;
  workspace: CommWorkspaceRef;
  permissions: EmailPermission[];
  preset: EmailPermissionPreset | null;
  status: 'ACTIVE' | 'REVOKED';
  isDefault: boolean;
  grantedBy: string | null;
  updatedAt: string;
  /** May the caller change it. */
  canChange: boolean;
}

export interface EmailAccountRow {
  id: string;
  name: string;
  address: string;
  displayName: string | null;
  provider: CommProvider;
  status: EmailAccountStatus;
  sharing: 'SHARED' | 'PRIVATE';
  isDefault: boolean;
  smtp: { id: string; name: string; status: CommConnectionStatus; health: CommHealth['state'] } | null;
  workspace: CommWorkspaceRef;
  allocations: CommWorkspaceRef[];
  access: EmailAccessRow[];
  canManage: boolean;
  canAssign: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CommEventRow {
  id: string;
  at: string;
  kind: string;
  ok: boolean;
  summary: string;
  account: { id: string; name: string; address: string } | null;
  connection: { id: string; kind: 'SMTP'; name: string } | null;
  actor: string | null;
}

export interface CommCapabilities {
  level: 'SUPER' | 'MANAGER' | 'EXECUTIVE';
  isSuper: boolean;
  /** What the Super Workspace gave this manager (all of them for the Super Workspace). */
  rights: EmailDelegationRight[];
  canAddAccounts: boolean;
  canSeeHealth: boolean;
  canSeeActivity: boolean;
  canAssign: boolean;
}

export interface CommOverview {
  capabilities: CommCapabilities;
  totals: {
    accounts: number;
    smtp: number;
    active: number;
    inactive: number;
    failed: number;
    managerAccounts: number;
    executiveAccounts: number;
    allocations: number;
    attention: number;
    people: number;
  };
  byWorkspace: { workspace: CommWorkspaceRef; accounts: number; people: number; failed: number }[];
  /** Sends per day, last 14 days. */
  daily: { day: string; sent: number; failed: number }[];
  attention: { kind: 'SMTP' | 'ACCOUNT'; id: string; name: string; address: string; problem: string; fix: string | null }[];
}

export interface CommWorkspaceOption {
  id: string;
  name: string;
  level: 'SUPER' | 'MANAGER' | 'EXECUTIVE';
  parentId: string | null;
  people: { userId: string; name: string; email: string }[];
  /** Managers only: what the Super Workspace delegated. */
  rights: EmailDelegationRight[] | null;
}

export interface CommTestResult {
  ok: boolean;
  message: string;
  errorKind: CommErrorKind | null;
  fix: string | null;
}

/** The accounts this person may use and what they may do with each. */
export interface MyEmailAccount {
  id: string;
  name: string;
  address: string;
  displayName: string | null;
  canSend: boolean;
  permissions: EmailPermission[];
  isDefault: boolean;
  status: EmailAccountStatus;
  health: CommHealth['state'];
}
