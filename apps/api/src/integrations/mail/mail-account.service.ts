import { BadRequestException, ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import { randomBytes, randomUUID } from 'node:crypto';
import type { IntegrationConnection, TenantTx } from '@dealflow/database';
import {
  type MailAccount,
  type MailConnectInput,
  MAIL_PRESETS,
  type MailMicrosoftStartInput,
  type MailPresetKey,
  type MailServer,
  type MailSettings,
  type MailStatus,
  type MailTestResult,
  type MailTestStep,
} from '@dealflow/types';
import { AuditService } from '../../audit/audit.service';
import { hasFeature } from '../../billing/entitlements';
import type { AuthContext, RequestMeta } from '../../common/auth-context';
import { SECRET_BOX, type SecretBox, signToken, verifyToken } from '../../common/crypto';
import { API_ENV, type ApiEnv } from '../../common/env';
import { PrismaService } from '../../common/prisma.service';
import { errorMessage } from '../../worker/queue';
import { companyApp } from '../oauth-apps';
import { CommStore } from '../../communication-settings/comm-store';
import { closeImap, explainImapError, explainSendError, type MailLogin, type MailSecrets, openImap, smtpTransport } from './mail-connection';

/** Scopes for reading and sending a Microsoft mailbox over IMAP and SMTP (not Microsoft Graph). */
export const MICROSOFT_MAIL_SCOPES = ['offline_access', 'openid', 'email', 'profile', 'https://outlook.office.com/IMAP.AccessAsUser.All', 'https://outlook.office.com/SMTP.Send'];

interface MailState {
  k: 'mail';
  t: string;
  u: string;
  preset: 'microsoft365' | 'outlook';
  email: string;
  name: string | null;
  n: string;
  exp: number;
  /** Set when the Super Workspace (or a delegated manager) connects a central mailbox in Communication Settings. */
  c?: { name: string; ws: string | null; sharing: 'SHARED' | 'PRIVATE'; provider: 'microsoft365' | 'outlook' };
}

/** host:port:security from the environment (tests only), or null. */
function serverOverride(v: string | undefined): MailServer | null {
  if (!v) return null;
  const [host, port, security] = v.split(':');
  return { host: host!, port: Number(port), security: security as MailServer['security'] };
}

const bad = (message: string) => new BadRequestException({ code: 'VALIDATION_FAILED', message });

/**
 * A person's own mailbox over IMAP and SMTP (ADR 0111): connecting with a password or Microsoft sign-in, testing,
 * and the credentials the sync and the sender use. Stored as an IntegrationConnection with provider IMAP, so the
 * Integrations page lists it next to Gmail and Microsoft 365 mailboxes. Passwords and tokens are sealed.
 */
@Injectable()
export class MailAccountService {
  private readonly log = new Logger(MailAccountService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(SECRET_BOX) private readonly box: SecretBox,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly comm: CommStore,
  ) {}

  /** The permission and the plan feature a person needs for their own mailbox (as for Gmail / Microsoft 365 sync). */
  async allowed(auth: AuthContext): Promise<boolean> {
    if (!auth.permissions.includes('activities:write')) return false;
    return this.prisma.run(auth, (tx) => hasFeature(tx, auth.tenantId, 'email_sync'));
  }

  find(tx: TenantTx, auth: Pick<AuthContext, 'tenantId' | 'userId'>): Promise<IntegrationConnection | null> {
    return tx.integrationConnection.findFirst({ where: { tenantId: auth.tenantId, userId: auth.userId, provider: 'IMAP', status: { not: 'DISCONNECTED' } } });
  }

  /** The caller's connected mailbox, or a clear 409 that sends them to the set-up page. */
  async require(auth: AuthContext): Promise<IntegrationConnection> {
    const conn = await this.prisma.run(auth, (tx) => this.find(tx, auth));
    if (!conn) throw new ConflictException({ code: 'MAIL_NOT_CONNECTED', message: 'Connect your mailbox first (Mail > Connect your mailbox).' });
    return conn;
  }

  async status(auth: AuthContext): Promise<MailStatus> {
    const [allowed, conn, microsoftAvailable] = await Promise.all([
      this.allowed(auth),
      this.prisma.run(auth, (tx) => this.find(tx, auth)),
      this.prisma.run(auth, async (tx) => !!(await this.microsoftApp(tx, auth.tenantId))),
    ]);
    return { allowed, account: conn ? this.toAccount(conn) : null, microsoftAvailable };
  }

  toAccount(conn: IntegrationConnection): MailAccount {
    const settings = conn.settings as unknown as MailSettings;
    let hasPassword = false;
    try {
      const s = this.secrets(conn);
      hasPassword = !!s.password || !!s.microsoft;
    } catch {
      hasPassword = false;
    }
    return {
      id: conn.id,
      email: conn.accountEmail,
      displayName: settings.displayName,
      state: conn.status,
      settings,
      hasPassword,
      lastSyncAt: conn.lastSyncAt?.toISOString() ?? null,
      nextSyncAt: conn.status === 'CONNECTED' ? conn.nextSyncAt.toISOString() : null,
      lastError: conn.lastError,
      connectedAt: conn.createdAt.toISOString(),
    };
  }

  secrets(conn: IntegrationConnection): MailSecrets {
    if (!conn.credentialsEncrypted) return {};
    return JSON.parse(this.box.open(conn.credentialsEncrypted)) as MailSecrets;
  }

  // ───────────── Connecting with a password ─────────────

  /**
   * Saves the mailbox only after the IMAP server accepted the sign-in and the SMTP server accepted the login, so a
   * typo is caught at once. A changed setting without a new password keeps the saved one.
   */
  async connect(auth: AuthContext, input: MailConnectInput, meta: RequestMeta): Promise<MailStatus> {
    if (MAIL_PRESETS[input.preset].auth === 'microsoft') {
      throw bad('Microsoft no longer accepts passwords for IMAP. Use "Sign in with Microsoft" for Microsoft 365 and Outlook.com.');
    }
    await this.assertNotSuspended(auth);
    const existing = await this.prisma.run(auth, (tx) => this.find(tx, auth));
    const prior = existing && (existing.settings as unknown as MailSettings)?.auth === 'password' ? this.secrets(existing) : {};
    const password = input.password ?? prior.password ?? null;
    if (!password) throw bad('Enter the password (or app password) of your mailbox.');
    const smtpPassword = input.smtpLogin ? (input.smtpLogin.password ?? prior.smtpPassword ?? null) : null;
    const settings: MailSettings = {
      auth: 'password',
      preset: input.preset,
      imap: { host: input.imap.host.replace(/^\[|\]$/g, ''), port: input.imap.port, security: input.imap.security },
      smtp: { host: input.smtp.host.replace(/^\[|\]$/g, ''), port: input.smtp.port, security: input.smtp.security },
      username: input.username || input.email,
      smtpUsername: input.smtpLogin?.username || null,
      displayName: input.displayName || null,
      serverSavesSent: MAIL_PRESETS[input.preset].serverSavesSent,
      imapOkAt: null,
      smtpOkAt: null,
      smtpError: null,
    };
    const secrets: MailSecrets = { password, smtpPassword };
    const steps = await this.check(settings, secrets);
    const failed = steps.find((s) => !s.ok);
    if (failed) throw new BadRequestException({ code: 'MAIL_CHECK_FAILED', message: failed.message, details: steps.map((s) => ({ path: s.step, message: s.message })) });
    const now = new Date().toISOString();
    settings.imapOkAt = now;
    settings.smtpOkAt = now;
    await this.save(auth, input.email, settings, secrets, meta);
    return this.status(auth);
  }

  // ───────────── Microsoft sign-in ─────────────

  /** SampForce's Microsoft app, or the company's own one from its Microsoft 365 connection (ADR 0105). */
  async microsoftApp(tx: TenantTx, tenantId: string): Promise<{ clientId: string; clientSecret: string; directory: string } | null> {
    const own = await companyApp(tx, this.box, tenantId, 'MICROSOFT');
    if (own) return { clientId: own.clientId, clientSecret: own.clientSecret, directory: own.directory || 'organizations' };
    if (!this.env.MICROSOFT_CLIENT_ID || !this.env.MICROSOFT_CLIENT_SECRET) return null;
    return { clientId: this.env.MICROSOFT_CLIENT_ID, clientSecret: this.env.MICROSOFT_CLIENT_SECRET, directory: this.env.MICROSOFT_TENANT || 'common' };
  }

  private tokenUrl(directory: string): string {
    return `${this.env.MICROSOFT_LOGIN_BASE_URL}/${encodeURIComponent(directory)}/oauth2/v2.0`;
  }

  /** Same redirect address as people's Microsoft 365 mailboxes, so the registered app needs nothing new. */
  redirectUri(): string {
    return `${this.env.PUBLIC_WEB_URL.replace(/\/$/, '')}/api/v1/integrations/microsoft/callback`;
  }

  async microsoftStart(auth: AuthContext, input: MailMicrosoftStartInput, central?: MailState['c']): Promise<{ url: string }> {
    const app = await this.prisma.run(auth, (tx) => this.microsoftApp(tx, auth.tenantId));
    if (!app) {
      throw new ConflictException({
        code: 'PROVIDER_NOT_CONFIGURED',
        message: 'Microsoft sign-in is not set up for your organisation yet. Ask your Super Workspace admin to connect Microsoft 365 under API & Integrations.',
      });
    }
    const state = signToken(this.stateSecret(), {
      k: 'mail', t: auth.tenantId, u: auth.userId, preset: input.preset, email: input.email, name: input.displayName || null, n: randomBytes(8).toString('hex'), exp: Date.now() + 10 * 60_000,
      ...(central ? { c: central } : {}),
    } satisfies MailState);
    const q = new URLSearchParams({
      client_id: app.clientId,
      response_type: 'code',
      redirect_uri: this.redirectUri(),
      response_mode: 'query',
      scope: MICROSOFT_MAIL_SCOPES.join(' '),
      state,
      login_hint: input.email,
      prompt: 'select_account',
    });
    return { url: `${this.tokenUrl(app.directory)}/authorize?${q}` };
  }

  /** Signed with the same secret as mailbox and company states; the `k` field tells them apart. */
  stateSecret(): string {
    return `${this.env.JWT_ACCESS_SECRET}:oauth-state`;
  }

  isMailState(raw: string | undefined): boolean {
    if (!raw) return false;
    return verifyToken<{ k?: string }>(this.stateSecret(), raw)?.k === 'mail';
  }

  /** Finishes Microsoft sign-in and answers where the browser goes next. */
  async completeMicrosoft(auth: AuthContext, q: { code?: string; state?: string; error?: string }, meta: RequestMeta): Promise<string> {
    const state = q.state ? verifyToken<MailState>(this.stateSecret(), q.state) : null;
    const web = this.env.PUBLIC_WEB_URL.replace(/\/$/, '');
    const back = state?.c ? `${web}/app/communication-settings` : `${web}/app/mail/connect`;
    const sep = state?.c ? '?tab=accounts&' : '?';
    const backWith = (code: string, message?: string) => `${back}${sep}error=${encodeURIComponent(code)}${message ? `&message=${encodeURIComponent(message.slice(0, 400))}` : ''}`;
    if (!state || state.k !== 'mail' || state.exp < Date.now() || state.t !== auth.tenantId || state.u !== auth.userId) return backWith('oauth_state_invalid');
    if (!(await this.allowed(auth))) return backWith('not_allowed');
    if (q.error || !q.code) return backWith(q.error ?? 'missing_code');
    try {
      const app = await this.prisma.run(auth, (tx) => this.microsoftApp(tx, auth.tenantId));
      if (!app) return backWith('provider_not_configured');
      const tokens = await this.microsoftToken(app, { grant_type: 'authorization_code', code: q.code, redirect_uri: this.redirectUri() });
      const email = tokens.email ?? state.email;
      const preset = MAIL_PRESETS[state.preset];
      const settings: MailSettings = {
        auth: 'microsoft',
        preset: state.preset,
        imap: serverOverride(this.env.MICROSOFT_IMAP_SERVER) ?? { ...preset.imap },
        smtp: serverOverride(this.env.MICROSOFT_SMTP_SERVER) ?? { ...preset.smtp },
        username: email,
        smtpUsername: null,
        displayName: state.name,
        serverSavesSent: preset.serverSavesSent,
        imapOkAt: null,
        smtpOkAt: null,
        smtpError: null,
      };
      const secrets: MailSecrets = { microsoft: { accessToken: tokens.accessToken, refreshToken: tokens.refreshToken, expiresAt: tokens.expiresAt } };
      const steps = await this.check(settings, secrets);
      const imap = steps.find((s) => s.step === 'imap')!;
      if (!imap.ok) return backWith('imap_failed', imap.message);
      const smtp = steps.find((s) => s.step === 'smtp')!;
      const now = new Date().toISOString();
      settings.imapOkAt = now;
      // Reading works; sending may still be switched off by the admin. Save, and show what to ask for.
      if (smtp.ok) settings.smtpOkAt = now;
      else settings.smtpError = smtp.message;
      if (state.c) {
        const accountId = await this.saveCentral(auth, email, settings, secrets, state.c, meta);
        return `${back}?tab=accounts&connected=${accountId}${smtp.ok ? '' : '&smtp=blocked'}`;
      }
      await this.save(auth, email, settings, secrets, meta);
      return `${back}?connected=1${smtp.ok ? '' : '&smtp=blocked'}`;
    } catch (err) {
      this.log.warn({ err: errorMessage(err) }, 'Microsoft mail sign-in failed');
      return backWith('connect_failed', errorMessage(err));
    }
  }

  private async microsoftToken(
    app: { clientId: string; clientSecret: string; directory: string },
    form: Record<string, string>,
  ): Promise<{ accessToken: string; refreshToken: string | null; expiresAt: number; email: string | null }> {
    const res = await fetch(`${this.tokenUrl(app.directory)}/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: app.clientId, client_secret: app.clientSecret, scope: MICROSOFT_MAIL_SCOPES.join(' '), ...form }).toString(),
      signal: AbortSignal.timeout(15_000),
      redirect: 'error',
    });
    const body = (await res.json().catch(() => null)) as { access_token?: string; refresh_token?: string; expires_in?: number; id_token?: string; error?: string; error_description?: string } | null;
    if (!res.ok || !body?.access_token) {
      const err = new Error(`Microsoft refused the sign-in (${res.status}): ${body?.error_description?.split('\r\n')[0] ?? body?.error ?? 'no token'}`);
      (err as { reauth?: boolean }).reauth = body?.error === 'invalid_grant' || res.status === 401;
      throw err;
    }
    let email: string | null = null;
    if (body.id_token) {
      try {
        const claims = JSON.parse(Buffer.from(body.id_token.split('.')[1] ?? '', 'base64url').toString('utf8')) as { email?: string; preferred_username?: string };
        const v = claims.email ?? claims.preferred_username;
        if (v && /@/.test(v)) email = v.trim().toLowerCase();
      } catch {
        email = null;
      }
    }
    return { accessToken: body.access_token, refreshToken: body.refresh_token ?? form.refresh_token ?? null, expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000, email };
  }

  // ───────────── Logins, checks, saving ─────────────

  /**
   * The IMAP and SMTP logins for a mailbox, refreshing and re-sealing Microsoft tokens when they are close to expiry.
   * Throws an error with `reauth: true` when Microsoft refused the saved sign-in.
   */
  async logins(conn: IntegrationConnection): Promise<{ imap: MailLogin; smtp: MailLogin; settings: MailSettings }> {
    const settings = conn.settings as unknown as MailSettings;
    const secrets = this.secrets(conn);
    if (settings.auth === 'microsoft') {
      let ms = secrets.microsoft;
      if (!ms) throw Object.assign(new Error('The Microsoft sign-in is missing. Sign in again.'), { reauth: true });
      if (ms.expiresAt - 120_000 < Date.now()) {
        if (!ms.refreshToken) throw Object.assign(new Error('The Microsoft sign-in expired. Sign in again.'), { reauth: true });
        const app = await this.prisma.run({ tenantId: conn.tenantId }, (tx) => this.microsoftApp(tx, conn.tenantId));
        if (!app) throw Object.assign(new Error('Microsoft sign-in is no longer set up for your organisation.'), { reauth: true });
        const t = await this.microsoftToken(app, { grant_type: 'refresh_token', refresh_token: ms.refreshToken });
        ms = { accessToken: t.accessToken, refreshToken: t.refreshToken, expiresAt: t.expiresAt };
        await this.prisma.run({ tenantId: conn.tenantId }, (tx) =>
          tx.integrationConnection.update({ where: { id: conn.id }, data: { credentialsEncrypted: this.box.seal(JSON.stringify({ ...secrets, microsoft: ms })) } }),
        );
      }
      const login = { user: settings.username, accessToken: ms.accessToken };
      return { imap: login, smtp: login, settings };
    }
    return {
      imap: { user: settings.username, pass: secrets.password ?? '' },
      smtp: settings.smtpUsername ? { user: settings.smtpUsername, pass: secrets.smtpPassword ?? secrets.password ?? '' } : { user: settings.username, pass: secrets.password ?? '' },
      settings,
    };
  }

  /** Signs in to IMAP (and opens the inbox) and logs in to SMTP; sends nothing. */
  async check(settings: MailSettings, secrets: MailSecrets): Promise<MailTestStep[]> {
    const imapLogin: MailLogin = secrets.microsoft ? { user: settings.username, accessToken: secrets.microsoft.accessToken } : { user: settings.username, pass: secrets.password ?? '' };
    const smtpLogin: MailLogin = secrets.microsoft
      ? imapLogin
      : settings.smtpUsername
        ? { user: settings.smtpUsername, pass: secrets.smtpPassword ?? secrets.password ?? '' }
        : imapLogin;
    const steps: MailTestStep[] = [];
    let client: Awaited<ReturnType<typeof openImap>> | null = null;
    try {
      client = await openImap(this.env, settings.imap, imapLogin);
      const box = await client.mailboxOpen('INBOX', { readOnly: true });
      steps.push({ step: 'imap', ok: true, message: `Signed in to ${settings.imap.host}. Your inbox has ${box.exists} message${box.exists === 1 ? '' : 's'}.` });
    } catch (err) {
      steps.push({ step: 'imap', ok: false, message: explainImapError(err, settings) });
    } finally {
      await closeImap(client);
    }
    let transport: Awaited<ReturnType<typeof smtpTransport>> | null = null;
    try {
      transport = await smtpTransport(this.env, settings.smtp, smtpLogin);
      await transport.verify();
      steps.push({ step: 'smtp', ok: true, message: `${settings.smtp.host} accepted the login for sending.` });
    } catch (err) {
      steps.push({ step: 'smtp', ok: false, message: explainSendError(err, settings) });
    } finally {
      transport?.close();
    }
    return steps;
  }

  /** Re-checks the saved mailbox and records the outcome. */
  async test(auth: AuthContext): Promise<MailTestResult> {
    const conn = await this.require(auth);
    let steps: MailTestStep[];
    try {
      const { settings } = await this.logins(conn);
      const fresh = await this.prisma.run(auth, (tx) => tx.integrationConnection.findFirstOrThrow({ where: { id: conn.id } }));
      steps = await this.check(settings, this.secrets(fresh));
    } catch (err) {
      steps = [{ step: 'imap', ok: false, message: (err as { reauth?: boolean }).reauth ? 'The Microsoft sign-in expired or was withdrawn. Sign in with Microsoft again.' : errorMessage(err) }];
    }
    const imap = steps.find((s) => s.step === 'imap');
    const smtp = steps.find((s) => s.step === 'smtp');
    await this.prisma.run(auth, async (tx) => {
      const row = await tx.integrationConnection.findFirst({ where: { id: conn.id } });
      if (!row) return;
      const s = row.settings as unknown as MailSettings;
      const now = new Date().toISOString();
      if (imap?.ok) s.imapOkAt = now;
      if (smtp?.ok) {
        s.smtpOkAt = now;
        s.smtpError = null;
      } else if (smtp) s.smtpError = smtp.message;
      await tx.integrationConnection.update({
        where: { id: row.id },
        data: {
          settings: s as never,
          ...(imap?.ok ? { status: 'CONNECTED' as const, lastError: null, consecutiveFailures: 0, ...(row.status === 'ERROR' ? { nextSyncAt: new Date() } : {}) } : { lastError: imap?.message ?? null }),
        },
      });
    });
    return { ok: steps.every((s) => s.ok), steps };
  }

  /** Records whether sending worked, for the status shown on the Mail and Integrations pages. */
  async recordSend(conn: IntegrationConnection, error: string | null): Promise<void> {
    await this.prisma
      .run({ tenantId: conn.tenantId }, async (tx) => {
        const row = await tx.integrationConnection.findFirst({ where: { id: conn.id } });
        if (!row) return;
        const s = row.settings as unknown as MailSettings;
        if (error) s.smtpError = error;
        else {
          if (!s.smtpError && s.smtpOkAt && Date.now() - Date.parse(s.smtpOkAt) < 10 * 60_000) return;
          s.smtpOkAt = new Date().toISOString();
          s.smtpError = null;
        }
        await tx.integrationConnection.update({ where: { id: row.id }, data: { settings: s as never } });
      })
      .catch((err) => this.log.warn({ err: errorMessage(err) }, 'could not record the send result'));
  }

  private async save(auth: AuthContext, email: string, settings: MailSettings, secrets: MailSecrets, meta: RequestMeta): Promise<void> {
    await this.prisma.run(auth, async (tx) => {
      const before = await tx.integrationConnection.findUnique({ where: { tenantId_userId_provider: { tenantId: auth.tenantId, userId: auth.userId, provider: 'IMAP' } } });
      // Another address (or server) is another mailbox: its synced copies go, the CRM's logged emails stay.
      const changedMailbox = before && (before.accountEmail !== email || (before.settings as unknown as MailSettings | null)?.imap?.host !== settings.imap.host);
      if (before && (changedMailbox || before.status === 'DISCONNECTED')) {
        await tx.mailMessage.deleteMany({ where: { connectionId: before.id } });
        await tx.mailFolder.deleteMany({ where: { connectionId: before.id } });
      }
      const data = {
        accountEmail: email,
        scopes: settings.auth === 'microsoft' ? MICROSOFT_MAIL_SCOPES : ['imap', 'smtp'],
        credentialsEncrypted: this.box.seal(JSON.stringify(secrets)),
        settings: settings as never,
        status: 'CONNECTED' as const,
        lastError: null,
        consecutiveFailures: 0,
        nextSyncAt: new Date(),
      };
      const row = await tx.integrationConnection.upsert({
        where: { tenantId_userId_provider: { tenantId: auth.tenantId, userId: auth.userId, provider: 'IMAP' } },
        create: { tenantId: auth.tenantId, userId: auth.userId, provider: 'IMAP', ...data },
        update: { ...data, ...(changedMailbox ? { mailCursor: null, lastSyncAt: null } : {}) },
      });
      await this.audit.record(tx, {
        tenantId: auth.tenantId, actorUserId: auth.userId, action: before && before.status !== 'DISCONNECTED' ? 'mail.updated' : 'mail.connected', entityType: 'integration', entityId: row.id,
        metadata: { provider: 'IMAP', accountEmail: email, auth: settings.auth, preset: settings.preset as MailPresetKey, imapHost: settings.imap.host, smtpHost: settings.smtp.host }, meta,
      });
    });
    // Listed in Communication Settings at once (ADR 0116).
    await this.comm.reconcile(auth.tenantId, { force: true });
  }

  /** A mailbox the Super Workspace suspended in Communication Settings (ADR 0116) cannot be connected again by its owner. */
  async assertNotSuspended(auth: AuthContext): Promise<void> {
    const suspended = await this.prisma.run(auth, async (tx) => {
      const row = await tx.integrationConnection.findFirst({ where: { tenantId: auth.tenantId, userId: auth.userId, provider: 'IMAP' }, select: { id: true } });
      if (!row) return false;
      return !!(await tx.emailConnection.findFirst({ where: { tenantId: auth.tenantId, legacyRef: `mailbox:${row.id}`, status: 'SUSPENDED' }, select: { id: true } }));
    });
    if (suspended) throw new ConflictException({ code: 'MAILBOX_SUSPENDED', message: 'Your Super Workspace administrator suspended this mailbox in Communication Settings. Ask them to activate it.' });
  }

  /**
   * A central mailbox signed in with Microsoft from Communication Settings (ADR 0116): the mailbox row belongs to no
   * person, and one Microsoft sign-in serves its IMAP and SMTP connections. Returns the new email account's id.
   */
  private async saveCentral(auth: AuthContext, email: string, settings: MailSettings, secrets: MailSecrets, c: NonNullable<MailState['c']>, meta: RequestMeta): Promise<string> {
    return this.prisma.run(auth, async (tx) => {
      const imapId = randomUUID();
      const mailbox = await tx.integrationConnection.create({
        data: {
          tenantId: auth.tenantId, userId: `mailbox:${imapId}`, provider: 'IMAP', accountEmail: email, scopes: MICROSOFT_MAIL_SCOPES,
          credentialsEncrypted: this.box.seal(JSON.stringify(secrets)), settings: { ...settings, syncMinutes: 5, syncSent: true } as never, status: 'CONNECTED', nextSyncAt: new Date(),
        },
      });
      const common = { tenantId: auth.tenantId, address: email, displayName: settings.displayName, provider: c.provider, username: email, mailboxId: mailbox.id, workspaceNodeId: c.ws, createdById: auth.userId, updatedById: auth.userId };
      const imap = await tx.emailConnection.create({
        data: { id: imapId, ...common, kind: 'IMAP', name: `${c.name} (IMAP)`, ...settings.imap, authMethod: 'microsoft', status: 'ACTIVE', syncMinutes: 5, syncSent: true, lastTestAt: new Date(), lastOkAt: new Date() },
      });
      const smtp = await tx.emailConnection.create({
        data: {
          ...common, kind: 'SMTP', name: `${c.name} (SMTP)`, ...settings.smtp, authMethod: 'mailbox', status: settings.smtpError ? 'ERROR' : 'ACTIVE', lastTestAt: new Date(),
          ...(settings.smtpError ? { lastError: settings.smtpError, lastErrorAt: new Date(), errorKind: 'auth' } : { lastOkAt: new Date() }),
        },
      });
      const account = await tx.emailAccount.create({
        data: { tenantId: auth.tenantId, name: c.name, address: email, displayName: settings.displayName, provider: c.provider, smtpId: smtp.id, imapId: imap.id, sharing: c.sharing, workspaceNodeId: c.ws, createdById: auth.userId, updatedById: auth.userId },
      });
      await tx.emailCommEvent.create({ data: { tenantId: auth.tenantId, accountId: account.id, connectionId: imap.id, kind: 'account_created', summary: `Signed in with Microsoft and added ${c.name} (${email})${settings.smtpError ? '; sending is blocked until Authenticated SMTP is allowed' : ''}`, actorUserId: auth.userId } });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'comm.account_created', entityType: 'email_account', entityId: account.id, metadata: { provider: c.provider, accountEmail: email, auth: 'microsoft' }, meta });
      return account.id;
    });
  }

  /** Signs out: removes the password or tokens and the synced copies. Emails logged on contacts stay. */
  async disconnect(auth: AuthContext, meta: RequestMeta): Promise<MailStatus> {
    await this.prisma.run(auth, async (tx) => {
      const row = await this.find(tx, auth);
      if (!row) return;
      await tx.mailMessage.deleteMany({ where: { connectionId: row.id } });
      await tx.mailFolder.deleteMany({ where: { connectionId: row.id } });
      await tx.integrationConnection.update({ where: { id: row.id }, data: { status: 'DISCONNECTED', credentialsEncrypted: '', lastError: null } });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'mail.disconnected', entityType: 'integration', entityId: row.id, metadata: { provider: 'IMAP' }, meta });
    });
    await this.comm.reconcile(auth.tenantId, { force: true });
    return this.status(auth);
  }
}
