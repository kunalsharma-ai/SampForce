/**
 * An SMTP server as typed in Communication Settings (ADR 0116). SampForce no longer reads mailboxes over IMAP
 * (ADR 0124): only sending servers are configured here.
 */

export const MAIL_SECURITY = ['tls', 'starttls', 'none'] as const;
export type MailSecurity = (typeof MAIL_SECURITY)[number];

export interface MailServer {
  host: string;
  port: number;
  security: MailSecurity;
}
