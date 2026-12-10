import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';
import { API_ENV, type ApiEnv } from '../common/env';
import { describeSmtpTarget, type SmtpOptions, smtpOptionsFrom, transportOptions } from '../common/smtp-url';
import { explainSmtpError, OwnServersStore } from '../own-servers/own-servers.store';

export interface SystemMail {
  to: string;
  subject: string;
  text: string;
  /** Files sent with it, such as a meeting's calendar invitation (ADR 0134). */
  attachments?: { filename: string; content: string | Buffer; contentType?: string }[];
}

export const MAIL_NOT_CONFIGURED = {
  code: 'MAIL_NOT_CONFIGURED',
  message: 'This SampForce site cannot send email yet. Ask your workspace administrator for help.',
};

/**
 * SampForce's own email (password resets), sent through the email service set in the operator console (SMTP_HOST and the settings next to it, or SMTP_URL). This is separate from
 * people's connected mailboxes, which send their one-to-one and sequence emails.
 */
@Injectable()
export class MailerService {
  private readonly log = new Logger(MailerService.name);
  private cached: { key: string; transport: Transporter } | null = null;

  constructor(
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly own: OwnServersStore,
  ) {}

  /**
   * Built on first use and rebuilt when the SMTP settings or MAIL_FROM change, so a value saved in the operator
   * console applies at once. Written out as host, port, secure and auth, as in Nodemailer's own examples.
   */
  private get transport(): Transporter | null {
    let opts: SmtpOptions | null;
    try {
      opts = smtpOptionsFrom(this.env);
    } catch (err) {
      this.log.error({ err: err instanceof Error ? err.message : String(err) }, 'The SMTP settings could not be read');
      return null;
    }
    if (!opts) return null;
    const key = JSON.stringify([transportOptions(opts), this.env.MAIL_FROM ?? ''] );
    if (this.cached?.key !== key) {
      this.cached?.transport.close();
      this.cached = { key, transport: createTransport(transportOptions(opts), { from: this.env.MAIL_FROM }) };
    }
    return this.cached.transport;
  }

  /** Where system email goes, without the password: for the console's connection test. */
  get target(): SmtpOptions | null {
    try {
      return smtpOptionsFrom(this.env);
    } catch {
      return null;
    }
  }

  /** Opens a connection and signs in without sending anything (the operator console's connection test). */
  async verify(): Promise<string> {
    const target = smtpOptionsFrom(this.env);
    const t = this.transport;
    if (!t || !target) throw new Error('Add SMTP_HOST (or SMTP_URL) first.');
    if (!this.env.MAIL_FROM) throw new Error('MAIL_FROM is not set.');
    await t.verify();
    return `Connected to ${describeSmtpTarget(target)}${target.user ? ` and signed in as ${target.user}` : ''}. No email was sent.`;
  }

  get configured(): boolean {
    return !!(this.env.SMTP_HOST || this.env.SMTP_URL) && !!this.env.MAIL_FROM;
  }

  /** Whether email can go out for this workspace: through its own email server (ADR 0068) or the shared one. */
  async configuredFor(tenantId: string | null | undefined): Promise<boolean> {
    if (this.configured) return true;
    if (!tenantId) return false;
    return this.own.hasEmail(tenantId);
  }

  /**
   * Throws MAIL_NOT_CONFIGURED when there is no email service, and a 503 when it refuses the message. With a
   * workspace, email the workspace sends (portal invitations, replies, portal password resets) goes through the
   * workspace's own email server first; when that fails, through the shared one, so a message is not lost.
   */
  async send(mail: SystemMail, tenantId?: string | null): Promise<void> {
    if (tenantId) {
      let own: Awaited<ReturnType<OwnServersStore['mailer']>> = null;
      let ownHost: { host: string; port: number } | null = null;
      try {
        own = await this.own.mailer(tenantId);
        if (own) {
          ownHost = own.host;
          await own.transport.sendMail({ from: own.from, to: mail.to, subject: mail.subject, text: mail.text, ...(mail.attachments ? { attachments: mail.attachments } : {}) });
          void this.own.recordEmail(tenantId, null).catch(() => undefined);
          return;
        }
      } catch (err) {
        const e = new Error(ownHost ? explainSmtpError(err, ownHost.host, ownHost.port) : err instanceof Error ? err.message : String(err));
        this.log.warn({ err: e.message }, 'The workspace’s own email server did not take the message; trying the shared one');
        void this.own.recordEmail(tenantId, e).catch(() => undefined);
        if (!this.configured) throw new ServiceUnavailableException({ code: 'MAIL_FAILED', message: 'The email could not be sent. Try again in a few minutes.' });
      } finally {
        own?.close();
      }
    }
    const transport = this.transport;
    if (!transport || !this.env.MAIL_FROM) throw new ServiceUnavailableException(MAIL_NOT_CONFIGURED);
    try {
      await transport.sendMail({ from: this.env.MAIL_FROM, to: mail.to, subject: mail.subject, text: mail.text, ...(mail.attachments ? { attachments: mail.attachments } : {}) });
    } catch (err) {
      // The address stays out of the log; the provider's message says what went wrong.
      this.log.error({ err: err instanceof Error ? err.message : String(err) }, 'System email was not sent');
      throw new ServiceUnavailableException({ code: 'MAIL_FAILED', message: 'The email could not be sent. Try again in a few minutes.' });
    }
  }
}
