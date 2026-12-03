import type { CommErrorKind } from '@dealflow/types';
import { UnsafeTargetError } from '../common/net-guard';
import { networkCode } from '../common/network-error';

/**
 * Sorts an SMTP or IMAP failure into a kind the Health tab can count and explain (ADR 0116). The message itself
 * comes from the existing explainers (mail-connection.ts), which never echo a password.
 */
export function errorKindOf(err: unknown, message: string): CommErrorKind {
  if (err instanceof UnsafeTargetError || /must be encrypted|not allowed|private server/i.test(message)) return 'config';
  const e = err as { code?: string; responseCode?: number; authenticationFailed?: boolean; reauth?: boolean } | null;
  if (e?.reauth || /sign-?in (expired|was withdrawn|is missing)|sign in (with microsoft )?again/i.test(message)) return 'oauth_expired';
  const code = e?.responseCode ?? Number(/\b([45]\d\d)\b/.exec(message)?.[1] ?? 0);
  if (code === 552 || /quota|mailbox (is )?full|over ?quota|storage/i.test(message)) return 'quota';
  if ([421, 450, 451, 452, 454].includes(code) || /rate ?limit|too many|throttl|try again later|4\.7\.\d/i.test(message)) return 'rate_limit';
  if (e?.code === 'EAUTH' || e?.authenticationFailed || code === 535 || /refused the (user name or password|sign-in)|authentication failed|AUTHENTICATIONFAILED|Authenticated SMTP/i.test(message)) return 'auth';
  if (/certificate|encrypted connection|STARTTLS|wrong version/i.test(message)) return 'tls';
  if (networkCode(err) || /did not answer|timeout|ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|could not be reached|no server/i.test(message)) return 'network';
  return 'server';
}

/** What to do about each kind of failure, for the Health tab and test results. */
export function fixFor(kind: CommErrorKind | null, ctx: { kind: 'SMTP' | 'IMAP'; provider: string }): string | null {
  switch (kind) {
    case null:
      return null;
    case 'auth':
      if (ctx.provider === 'gmail') return 'Create an app password at myaccount.google.com/apppasswords (2-Step Verification must be on) and enter it instead of the normal password.';
      if (ctx.provider === 'microsoft365' || ctx.provider === 'outlook')
        return `Ask your Microsoft 365 admin to allow ${ctx.kind === 'SMTP' ? 'Authenticated SMTP' : 'IMAP'} for this mailbox (admin center > Users > Mail > Manage email apps), then press Reconnect.`;
      return 'Check the user name and password. Many providers need an app password for SMTP and IMAP.';
    case 'oauth_expired':
      return 'The Microsoft sign-in expired or was withdrawn. Press Reconnect and sign in with Microsoft again.';
    case 'network':
      return ctx.kind === 'SMTP'
        ? 'Check the server name and port. Many cloud servers block outgoing email ports (25, 465, 587): ask your hosting provider to open them, or try port 2525.'
        : 'Check the server name and port (IMAP is usually 993 with SSL/TLS).';
    case 'tls':
      return ctx.kind === 'SMTP' ? 'Match the encryption to the port: 465 uses SSL/TLS, 587 and 2525 use STARTTLS.' : 'Match the encryption to the port: 993 uses SSL/TLS, 143 uses STARTTLS.';
    case 'rate_limit':
      return 'The provider is limiting how much this account sends or signs in. Wait a while, spread sending over the day, or use another sending account.';
    case 'quota':
      return 'The mailbox is full or over its sending quota. Free space or raise the quota with the provider.';
    case 'config':
      return 'Choose SSL/TLS or STARTTLS. Unencrypted connections are only allowed to a private server the operator approved.';
    case 'server':
      return 'The mail server refused. Try again; if it keeps failing, ask the provider what the message means.';
  }
}
