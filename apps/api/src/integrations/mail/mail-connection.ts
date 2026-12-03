import { isIP } from 'node:net';
import { ImapFlow } from 'imapflow';
import { createTransport, type Transporter } from 'nodemailer';
import type { MailServer, MailSettings } from '@dealflow/types';
import type { ApiEnv } from '../../common/env';
import { isPrivateAddress, UnsafeTargetError } from '../../common/net-guard';
import { explainNetworkError, networkCode } from '../../common/network-error';
import { allowedAddresses } from '../../common/trusted-targets';

/** What is sealed for a mailbox: a password, or Microsoft tokens. Never sent back to the browser. */
export interface MailSecrets {
  password?: string | null;
  /** SMTP with its own login (rare). */
  smtpPassword?: string | null;
  microsoft?: { accessToken: string; refreshToken: string | null; expiresAt: number };
}

export interface MailLogin {
  user: string;
  pass?: string;
  accessToken?: string;
}

/**
 * Checks the server name the person typed (public, or a private server the operator approved) and returns the
 * address to dial, keeping the name for the TLS certificate check. Unencrypted connections are only allowed to a
 * private server, as for the workspace's own SMTP server (ADR 0068).
 */
export async function resolveServer(env: ApiEnv, server: MailServer): Promise<{ address: string; servername: string | undefined }> {
  const [target] = await allowedAddresses(env, server.host);
  const bare = server.host.replace(/^\[|\]$/g, '');
  if (server.security === 'none' && !env.ALLOW_PRIVATE_NETWORK_TARGETS && !isPrivateAddress(target!.address)) {
    throw new UnsafeTargetError('Email to a server on the internet must be encrypted: choose SSL/TLS or STARTTLS. No encryption is only allowed for a private server the operator approved.');
  }
  return { address: target!.address, servername: isIP(bare) ? undefined : bare };
}

/** Opens and signs in to an IMAP server. The caller must `logout()` (or `close()`) it. */
export async function openImap(env: ApiEnv, server: MailServer, login: MailLogin): Promise<ImapFlow> {
  const target = await resolveServer(env, server);
  const client = new ImapFlow({
    host: target.address,
    port: server.port,
    secure: server.security === 'tls',
    servername: target.servername,
    // STARTTLS is required when chosen; "none" never upgrades (private servers only, checked above).
    ...({ doSTARTTLS: server.security === 'starttls' ? true : server.security === 'none' ? false : undefined } as object),
    auth: login.accessToken ? { user: login.user, accessToken: login.accessToken } : { user: login.user, pass: login.pass ?? '' },
    logger: false,
    disableAutoIdle: true,
    clientInfo: { name: 'SampForce' },
    connectionTimeout: 20_000,
    greetingTimeout: 15_000,
    socketTimeout: 120_000,
  });
  // A dropped connection must not crash the process; the awaiting call gets the error.
  client.on('error', () => undefined);
  await client.connect();
  return client;
}

export async function closeImap(client: ImapFlow | null | undefined): Promise<void> {
  if (!client) return;
  try {
    await client.logout();
  } catch {
    client.close();
  }
}

/** An SMTP transport to the person's server. The caller must `close()` it. */
export async function smtpTransport(env: ApiEnv, server: MailServer, login: MailLogin | null): Promise<Transporter> {
  const target = await resolveServer(env, server);
  return createTransport({
    host: target.address,
    port: server.port,
    secure: server.security === 'tls',
    requireTLS: server.security === 'starttls',
    ignoreTLS: server.security === 'none',
    tls: { servername: target.servername },
    name: 'sampforce',
    auth: !login ? undefined : login.accessToken ? { type: 'OAuth2', user: login.user, accessToken: login.accessToken } : { user: login.user, pass: login.pass ?? '' },
    connectionTimeout: 20_000,
    greetingTimeout: 15_000,
    socketTimeout: 60_000,
  });
}

/** True for an error from SampForce's own database (Prisma), as opposed to one from the mail server. */
export function isDatabaseError(err: unknown): boolean {
  const name = (err as { name?: string; constructor?: { name?: string } } | null)?.constructor?.name ?? (err as { name?: string } | null)?.name ?? '';
  return /^PrismaClient/.test(name);
}

/**
 * Why a sync failed while saving mail, as opposed to talking to the mail server: Prisma's message starts with the call
 * that failed ("Invalid `prisma.mailMessage.create()` invocation:"), which means nothing to a person; its last line
 * holds the reason.
 */
export function explainSaveError(err: unknown): string {
  const lines = String((err as { message?: string })?.message ?? err).split('\n').map((l) => l.trim()).filter(Boolean);
  const reason = lines.filter((l) => !/^Invalid `.*` invocation/i.test(l)).at(-1) ?? 'unknown error';
  return `SampForce read your mailbox but could not save the new mail, so it will try again at the next check. Reason: ${reason.slice(0, 200)}`;
}

/** Why the IMAP server refused, in words a person can act on, without echoing the password. */
export function explainImapError(err: unknown, settings: Pick<MailSettings, 'imap' | 'auth' | 'preset'>): string {
  if (err instanceof UnsafeTargetError) return err.message;
  // A database error is not the mail server's doing: never label it "The IMAP server refused the connection".
  if (isDatabaseError(err)) return explainSaveError(err);
  const e = err as { authenticationFailed?: boolean; responseText?: string; serverResponseCode?: string; message?: string; code?: string };
  const msg = e?.responseText || e?.message || String(err);
  const { host, port } = settings.imap;
  if (e?.authenticationFailed || e?.serverResponseCode === 'AUTHENTICATIONFAILED' || /AUTHENTICATIONFAILED|authentication failed|invalid credentials|LOGIN failed/i.test(msg)) {
    if (settings.auth === 'microsoft') {
      return 'Microsoft refused the sign-in for IMAP. Your Microsoft 365 admin must allow IMAP for your mailbox (Microsoft 365 admin center > Users > your name > Mail > Manage email apps > IMAP). Then sign in again.';
    }
    if (settings.preset === 'gmail') return 'Gmail refused the user name or password. Use an app password (myaccount.google.com/apppasswords), not your normal password, and check that IMAP is on in Gmail settings.';
    return `The mail server refused the user name or password${e?.responseText ? `: ${e.responseText.slice(0, 160)}` : ''}. Check them; many providers need an app password for IMAP.`;
  }
  if (/wrong version number|ssl3_get_record|packet length too long/i.test(msg)) {
    return `The mail server at ${host} port ${port} did not start an encrypted connection. Port 993 uses SSL/TLS; port 143 uses STARTTLS.`;
  }
  if (/STARTTLS/i.test(msg)) return `The mail server at ${host} port ${port} does not offer STARTTLS. Try SSL/TLS on port 993.`;
  if (/certificate|self[- ]signed|CERT_|unable to verify/i.test(msg)) return `The mail server's security certificate does not match ${host}: ${msg.slice(0, 160)}`;
  if (networkCode(err)) return explainNetworkError(err, 'The IMAP server', host, port);
  if (/timeout/i.test(msg) || e?.code === 'ETIMEOUT') return `The IMAP server did not answer at ${host} port ${port}. Check the server name and port.`;
  return `The IMAP server refused the connection: ${msg.slice(0, 200)}`;
}

/** Why the SMTP server refused, with the usual fix. */
export function explainSendError(err: unknown, settings: Pick<MailSettings, 'smtp' | 'auth' | 'preset'>): string {
  if (err instanceof UnsafeTargetError) return err.message;
  const e = err as { code?: string; responseCode?: number; response?: string; message?: string };
  const msg = e?.response || e?.message || String(err);
  const { host, port } = settings.smtp;
  if (e?.code === 'EAUTH' || e?.responseCode === 535) {
    if (settings.auth === 'microsoft') {
      return 'Microsoft refused to send: Authenticated SMTP is switched off for your mailbox. Your Microsoft 365 admin can switch it on (Microsoft 365 admin center > Users > your name > Mail > Manage email apps > Authenticated SMTP).';
    }
    if (settings.preset === 'gmail') return 'Gmail refused the user name or password for sending. Use an app password (myaccount.google.com/apppasswords).';
    return `The outgoing mail server refused the user name or password (EAUTH): ${msg.slice(0, 160)}`;
  }
  if (e?.code === 'EENVELOPE') return `The outgoing mail server refused a recipient: ${msg.slice(0, 200)}`;
  if (e?.responseCode === 552 || /size|too large/i.test(msg)) return `The outgoing mail server refused the message because it is too large: ${msg.slice(0, 160)}`;
  if (/wrong version number|ssl3_get_record|packet length too long/i.test(msg)) {
    return `The outgoing mail server at ${host} port ${port} did not start an encrypted connection. Port 465 uses SSL/TLS; ports 587 and 2525 use STARTTLS.`;
  }
  if (networkCode(err) === 'ETIMEDOUT' || /Greeting never received|Connection timeout/i.test(msg)) {
    return `The outgoing mail server did not answer at ${host} port ${port}. Many cloud servers block outgoing email ports (25, 465, 587): ask your hosting provider to open them.`;
  }
  if (networkCode(err)) return explainNetworkError(err, 'The outgoing mail server', host, port);
  return `The outgoing mail server refused the message: ${msg.slice(0, 200)}`;
}
