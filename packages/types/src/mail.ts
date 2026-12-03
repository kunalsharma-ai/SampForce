import { z } from 'zod';

/**
 * A person's own mailbox in SampForce (ADR 0111): every email they receive and send, read over IMAP and sent over
 * SMTP, so SampForce can stand in for Outlook or Gmail. Private to the mailbox owner. Messages that involve a known
 * contact also reach the team inbox, the contact's timeline and the follow-up cadence, as with Gmail and Microsoft 365
 * sync.
 */

export const MAIL_SECURITY = ['tls', 'starttls', 'none'] as const;
export type MailSecurity = (typeof MAIL_SECURITY)[number];

export const MAIL_AUTH = ['password', 'microsoft'] as const;
export type MailAuth = (typeof MAIL_AUTH)[number];

export const MAIL_PRESET_KEYS = ['microsoft365', 'outlook', 'gmail', 'yahoo', 'zoho', 'icloud', 'other'] as const;
export type MailPresetKey = (typeof MAIL_PRESET_KEYS)[number];

export interface MailServer {
  host: string;
  port: number;
  security: MailSecurity;
}

export interface MailPreset {
  key: MailPresetKey;
  name: string;
  /** How people sign in. Microsoft switched off passwords for IMAP, so its presets use Microsoft sign-in. */
  auth: MailAuth;
  imap: MailServer;
  smtp: MailServer;
  /** The server files what SMTP sends in Sent by itself, so SampForce does not add a second copy. */
  serverSavesSent: boolean;
  /** One line under the form: what to do on the provider's side first. */
  help: string;
}

export const MAIL_PRESETS: Record<MailPresetKey, MailPreset> = {
  microsoft365: {
    key: 'microsoft365',
    name: 'Microsoft 365 / Outlook (work or school)',
    auth: 'microsoft',
    imap: { host: 'outlook.office365.com', port: 993, security: 'tls' },
    smtp: { host: 'smtp.office365.com', port: 587, security: 'starttls' },
    serverSavesSent: true,
    help: 'Sign in with your Microsoft account. Microsoft no longer accepts passwords for IMAP. Your Microsoft 365 admin must allow IMAP and Authenticated SMTP for your mailbox (Microsoft 365 admin center > Users > Mail > Manage email apps).',
  },
  outlook: {
    key: 'outlook',
    name: 'Outlook.com / Hotmail (personal)',
    auth: 'microsoft',
    imap: { host: 'outlook.office365.com', port: 993, security: 'tls' },
    smtp: { host: 'smtp-mail.outlook.com', port: 587, security: 'starttls' },
    serverSavesSent: true,
    help: 'Sign in with your Microsoft account. Microsoft no longer accepts passwords for IMAP.',
  },
  gmail: {
    key: 'gmail',
    name: 'Gmail / Google Workspace',
    auth: 'password',
    imap: { host: 'imap.gmail.com', port: 993, security: 'tls' },
    smtp: { host: 'smtp.gmail.com', port: 465, security: 'tls' },
    serverSavesSent: true,
    help: 'Use an app password, not your normal password: turn on 2-Step Verification, then create one at myaccount.google.com/apppasswords. IMAP must be on in Gmail settings (Forwarding and POP/IMAP).',
  },
  yahoo: {
    key: 'yahoo',
    name: 'Yahoo Mail',
    auth: 'password',
    imap: { host: 'imap.mail.yahoo.com', port: 993, security: 'tls' },
    smtp: { host: 'smtp.mail.yahoo.com', port: 465, security: 'tls' },
    serverSavesSent: false,
    help: 'Use an app password: Yahoo account security > Generate app password.',
  },
  zoho: {
    key: 'zoho',
    name: 'Zoho Mail',
    auth: 'password',
    imap: { host: 'imap.zoho.com', port: 993, security: 'tls' },
    smtp: { host: 'smtp.zoho.com', port: 465, security: 'tls' },
    serverSavesSent: false,
    help: 'Turn on IMAP access in Zoho Mail settings. With two-factor sign-in, use an application-specific password. Accounts in India use imap.zoho.in and smtp.zoho.in.',
  },
  icloud: {
    key: 'icloud',
    name: 'iCloud Mail',
    auth: 'password',
    imap: { host: 'imap.mail.me.com', port: 993, security: 'tls' },
    smtp: { host: 'smtp.mail.me.com', port: 587, security: 'starttls' },
    serverSavesSent: false,
    help: 'Use an app-specific password from account.apple.com (Sign-In and Security).',
  },
  other: {
    key: 'other',
    name: 'Other (company mail server, cPanel, GoDaddy, Hostinger…)',
    auth: 'password',
    imap: { host: '', port: 993, security: 'tls' },
    smtp: { host: '', port: 587, security: 'starttls' },
    serverSavesSent: false,
    help: 'Your email provider or IT team can tell you the IMAP and SMTP server names. They are often mail.yourcompany.com.',
  },
};

const host = z
  .string()
  .trim()
  .min(1, 'Enter the server name')
  .max(253)
  .regex(/^[A-Za-z0-9.-]+$|^\[[0-9A-Fa-f:.]+\]$/, 'Enter a server name such as imap.example.com');
const serverSchema = z.object({
  host,
  port: z.coerce.number().int().min(1).max(65535),
  security: z.enum(MAIL_SECURITY),
});

/** Connect or change a mailbox with a password. Microsoft sign-in goes through /mail/microsoft/start instead. */
export const mailConnectSchema = z.object({
  preset: z.enum(MAIL_PRESET_KEYS),
  email: z.string().trim().toLowerCase().email('Enter your email address').max(254),
  displayName: z.string().trim().max(120).optional(),
  /** Empty: the email address. */
  username: z.string().trim().max(254).optional(),
  /** Omit (or null) to keep the saved password when changing settings. */
  password: z.string().max(1024).nullable().optional(),
  imap: serverSchema,
  smtp: serverSchema,
  /** SMTP uses another user name and password than IMAP (rare). */
  smtpLogin: z
    .object({ username: z.string().trim().max(254), password: z.string().max(1024).nullable().optional() })
    .optional(),
});
export type MailConnectInput = z.infer<typeof mailConnectSchema>;

/** Start Microsoft sign-in for a Microsoft 365 or Outlook.com mailbox. */
export const mailMicrosoftStartSchema = z.object({
  preset: z.enum(['microsoft365', 'outlook']),
  /** Suggested to Microsoft's sign-in page; the address Microsoft returns wins. */
  email: z.string().trim().toLowerCase().email('Enter your email address').max(254),
  displayName: z.string().trim().max(120).optional(),
});
export type MailMicrosoftStartInput = z.infer<typeof mailMicrosoftStartSchema>;

/** The non-secret settings of a mailbox, stored on its connection and shown on the Integrations page. */
export interface MailSettings {
  auth: MailAuth;
  preset: MailPresetKey;
  imap: MailServer;
  smtp: MailServer;
  username: string;
  smtpUsername: string | null;
  displayName: string | null;
  serverSavesSent: boolean;
  /** Last time IMAP and SMTP each answered, and their last error. */
  imapOkAt: string | null;
  smtpOkAt: string | null;
  smtpError: string | null;
}

export type MailConnectionState = 'CONNECTED' | 'ERROR' | 'DISCONNECTED';

export interface MailAccount {
  id: string;
  email: string;
  displayName: string | null;
  state: MailConnectionState;
  settings: MailSettings;
  hasPassword: boolean;
  lastSyncAt: string | null;
  nextSyncAt: string | null;
  lastError: string | null;
  connectedAt: string;
}

export interface MailStatus {
  /** May this person use their own mailbox (permission and plan). */
  allowed: boolean;
  account: MailAccount | null;
  /** Microsoft sign-in is set up (SampForce's app or the company's own Microsoft 365 app). */
  microsoftAvailable: boolean;
}

export interface MailTestStep {
  step: 'imap' | 'smtp';
  ok: boolean;
  message: string;
}
export interface MailTestResult {
  ok: boolean;
  steps: MailTestStep[];
}

export const MAIL_FOLDER_ROLES = ['INBOX', 'SENT', 'DRAFTS', 'ARCHIVE', 'JUNK', 'TRASH', 'OTHER'] as const;
export type MailFolderRole = (typeof MAIL_FOLDER_ROLES)[number];

export interface MailFolderRow {
  id: string;
  path: string;
  name: string;
  role: MailFolderRole;
  total: number;
  unread: number;
  /** Every older message has been fetched. */
  complete: boolean;
  syncedAt: string | null;
}

export interface MailAddress {
  name: string | null;
  address: string;
}

export interface MailAttachmentRow {
  index: number;
  filename: string;
  contentType: string;
  size: number;
}

export interface MailMessageRow {
  id: string;
  folderId: string;
  from: MailAddress;
  to: MailAddress[];
  subject: string;
  snippet: string;
  date: string;
  seen: boolean;
  flagged: boolean;
  answered: boolean;
  hasAttachments: boolean;
  /** The contact or lead this email is with, when SampForce knows them. */
  person: { kind: 'contact' | 'lead'; id: string; name: string } | null;
}

export interface MailMessageDetail extends MailMessageRow {
  cc: MailAddress[];
  replyTo: string | null;
  messageId: string | null;
  bodyText: string | null;
  /** Cleaned HTML (no scripts, forms or event handlers); shown in a sandboxed frame. */
  bodyHtml: string | null;
  /** The HTML loads pictures from the internet (blocked until the reader allows them). */
  hasRemoteImages: boolean;
  attachments: MailAttachmentRow[];
  /** Other messages of the same conversation in this mailbox, oldest first. */
  thread: MailMessageRow[];
}

export const mailListQuerySchema = z.object({
  folderId: z.string().uuid(),
  q: z.string().trim().max(200).optional(),
  filter: z.enum(['all', 'unread', 'flagged', 'attachments']).default('all'),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type MailListQuery = z.infer<typeof mailListQuerySchema>;

export const mailUpdateSchema = z.object({
  seen: z.boolean().optional(),
  flagged: z.boolean().optional(),
  /** Move to another folder of the same mailbox. */
  folderId: z.string().uuid().optional(),
});
export type MailUpdateInput = z.infer<typeof mailUpdateSchema>;

const recipients = z
  .array(z.string().trim().toLowerCase().email('Check the email addresses').max(254))
  .max(100, 'At most 100 people');

/** Raw attachment size limit for one email; most mail servers refuse more than 20–25 MB once encoded. */
export const MAIL_ATTACHMENTS_MAX_BYTES = 15 * 1024 * 1024;

export const mailSendSchema = z
  .object({
    to: recipients.min(1, 'Add at least one recipient'),
    cc: recipients.default([]),
    bcc: recipients.default([]),
    subject: z.string().trim().max(500).default(''),
    body: z.string().max(200_000).default(''),
    /** Answering or forwarding this stored message: threading headers, quoted text and its attachments. */
    inReplyToId: z.string().uuid().optional(),
    forwardOfId: z.string().uuid().optional(),
    /**
     * Send from another email account the person may send from (Communication Settings, ADR 0116), e.g. read in one
     * shared inbox and answer from another address. Omitted: the mailbox being read.
     */
    sendingAccountId: z.string().uuid().optional(),
    /** Forward: which of the original's attachments to include (all when omitted). */
    forwardAttachments: z.array(z.number().int().min(0).max(500)).max(100).optional(),
    attachments: z
      .array(
        z.object({
          filename: z.string().trim().min(1).max(255),
          contentType: z.string().trim().max(200).default('application/octet-stream'),
          /** Base64. */
          content: z.string().max(21_000_000),
        }),
      )
      .max(20)
      .default([]),
    /** Email Insights (ADR 0115): false sends this email without tracking; omitted follows the workspace settings. */
    track: z.boolean().optional(),
    templateId: z.string().uuid().optional(),
    campaignId: z.string().uuid().optional(),
  })
  .refine((v) => v.subject.length > 0 || v.body.trim().length > 0, { message: 'Write a subject or a message', path: ['body'] });
export type MailSendInput = z.input<typeof mailSendSchema>;

export interface MailSendResult {
  messageId: string;
  /** Saved in the Sent folder (by SampForce or by the mail server). */
  savedToSent: boolean;
}

export interface MailSyncResult {
  folders: number;
  newMessages: number;
  crmEmails: number;
}
