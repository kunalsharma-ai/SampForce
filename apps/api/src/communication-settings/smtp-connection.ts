import { isIP } from 'node:net';
import { createTransport, type Transporter } from 'nodemailer';
import type { CommProvider, MailServer } from '@dealflow/types';
import type { ApiEnv } from '../common/env';
import { isPrivateAddress, UnsafeTargetError } from '../common/net-guard';
import { explainNetworkError, networkCode } from '../common/network-error';
import { allowedAddresses } from '../common/trusted-targets';

/** A user name and (app) password for an SMTP server. */
export interface SmtpLogin {
  user: string;
  pass?: string;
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

/** An SMTP transport to an organisation's server. The caller must `close()` it. */
export async function smtpTransport(env: ApiEnv, server: MailServer, login: SmtpLogin | null): Promise<Transporter> {
  const target = await resolveServer(env, server);
  return createTransport({
    host: target.address,
    port: server.port,
    secure: server.security === 'tls',
    requireTLS: server.security === 'starttls',
    ignoreTLS: server.security === 'none',
    tls: { servername: target.servername },
    name: 'sampforce',
    auth: login ? { user: login.user, pass: login.pass ?? '' } : undefined,
    connectionTimeout: 20_000,
    greetingTimeout: 15_000,
    socketTimeout: 60_000,
  });
}

/** Why the SMTP server refused, with the usual fix, without echoing the password. */
export function explainSendError(err: unknown, server: MailServer, provider: CommProvider): string {
  if (err instanceof UnsafeTargetError) return err.message;
  const e = err as { code?: string; responseCode?: number; response?: string; message?: string };
  const msg = e?.response || e?.message || String(err);
  const { host, port } = server;
  if (e?.code === 'EAUTH' || e?.responseCode === 535) {
    if (provider === 'microsoft365' || provider === 'outlook') {
      return 'Microsoft refused the user name or password for sending. Microsoft 365 needs Authenticated SMTP switched on for the mailbox (admin center > Users > Mail > Manage email apps) and may not accept passwords at all; use Microsoft 365 under Integrations to send instead.';
    }
    if (provider === 'gmail') return 'Gmail refused the user name or password for sending. Use an app password (myaccount.google.com/apppasswords).';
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
