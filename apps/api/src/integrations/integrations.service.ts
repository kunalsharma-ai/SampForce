import { storeEmail } from './threading';
import { BadRequestException, ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { type IntegrationConnection, type TenantTx } from '@dealflow/database';
import { INTEGRATION_PROVIDERS, type IntegrationProviderKey, type ProviderStatus } from '@dealflow/types';
import { FollowUpCadenceService } from '../crm/follow-up-cadence.service';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../common/auth-context';
import { SECRET_BOX, type SecretBox, signToken, verifyToken } from '../common/crypto';
import { API_ENV, type ApiEnv } from '../common/env';
import { hasFeature } from '../billing/entitlements';
import { PrismaService } from '../common/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { claimDue, errorMessage } from '../worker/queue';
import { adapterWith, companyApp } from './oauth-apps';
import { googleAdapter, microsoftAdapter, type ProviderAdapter, type ProviderEmail, ProviderError, ReauthRequiredError, type TokenSet } from './providers';

interface OAuthState {
  t: string;
  u: string;
  p: IntegrationProviderKey;
  n: string;
  exp: number;
}

/** Every 5 minutes, so an email sent by hand from Outlook leaves First Email Pending soon after. */
const SYNC_INTERVAL_MS = 5 * 60_000;
const INITIAL_MAIL_WINDOW_MS = 30 * 86_400_000;
const CALENDAR_PAST_MS = 30 * 86_400_000;
const CALENDAR_FUTURE_MS = 60 * 86_400_000;
const MAX_FAILURES = 5;

export interface SyncResult {
  emails: number;
  meetings: number;
}

/** Finishes a company connection's sign-in and answers where the browser goes next. */
export type CompanyCallback = (auth: AuthContext, provider: IntegrationProviderKey, q: { code?: string; state?: string; error?: string }, meta: RequestMeta) => Promise<string>;

/** Runs inside the sync transaction for the connection's tenant. */
export type InboundHook = (tx: TenantTx, conn: IntegrationConnection, messages: ProviderEmail[]) => Promise<void | (() => Promise<void>)>;

@Injectable()
export class IntegrationsService {
  private readonly log = new Logger(IntegrationsService.name);
  readonly adapters: Record<IntegrationProviderKey, ProviderAdapter>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    @Inject(SECRET_BOX) private readonly box: SecretBox,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly cadence: FollowUpCadenceService,
  ) {
    this.adapters = { GOOGLE: googleAdapter(env), MICROSOFT: microsoftAdapter(env) };
  }

  /**
   * Listeners for every message a sync pulls, before the people filter (bounce notices come from
   * mailer daemons, which are never CRM people). Sequences register here to detect replies and bounces.
   */
  private readonly inboundHooks: InboundHook[] = [];

  onInbound(hook: InboundHook): void {
    this.inboundHooks.push(hook);
  }

  private companyCallback: CompanyCallback | null = null;

  /**
   * Company connections (Microsoft 365, Google Workspace; ADR 0105) come back on the same redirect address as people's
   * mailboxes, so the app registered with Microsoft and Google needs no new address. Their state says so.
   */
  onCompanyCallback(handler: CompanyCallback): void {
    this.companyCallback = handler;
  }

  isCompanyState(raw: string | undefined): boolean {
    if (!raw) return false;
    return verifyToken<{ k?: string }>(this.stateSecret(), raw)?.k === 'org';
  }

  completeCompany(auth: AuthContext, provider: IntegrationProviderKey, q: { code?: string; state?: string; error?: string }, meta: RequestMeta): Promise<string> {
    if (!this.companyCallback) throw new ConflictException({ code: 'NOT_READY', message: 'Company connections are not available.' });
    return this.companyCallback(auth, provider, q, meta);
  }

  /** Whether this person may link a mailbox: the permission and the plan feature the mailbox routes need. */
  async mayLinkMailbox(auth: AuthContext): Promise<boolean> {
    if (!auth.permissions.includes('activities:write')) return false;
    return this.prisma.run(auth, (tx) => hasFeature(tx, auth.tenantId, 'email_sync'));
  }

  static parseProvider(raw: string): IntegrationProviderKey {
    const key = raw.toUpperCase();
    if (!(INTEGRATION_PROVIDERS as readonly string[]).includes(key)) {
      throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'Unknown provider.', details: [{ path: 'provider', message: 'Use google or microsoft' }] });
    }
    return key as IntegrationProviderKey;
  }

  redirectUri(provider: IntegrationProviderKey): string {
    return `${this.env.PUBLIC_WEB_URL.replace(/\/$/, '')}/api/v1/integrations/${provider.toLowerCase()}/callback`;
  }

  /**
   * The adapter for a provider in one organisation: signing in with the company's own app when its Super Workspace
   * connected Microsoft 365 / Google Workspace with one (ADR 0105), otherwise SampForce's app.
   */
  async adapterFor(tx: TenantTx, tenantId: string, provider: IntegrationProviderKey): Promise<ProviderAdapter> {
    const app = await companyApp(tx, this.box, tenantId, provider);
    return app ? adapterWith(this.env, provider, app) : this.adapters[provider];
  }

  status(auth: AuthContext): Promise<ProviderStatus[]> {
    return this.prisma.run(auth, async (tx) => {
      const conns = await tx.integrationConnection.findMany({ where: { tenantId: auth.tenantId, userId: auth.userId } });
      const adapters = { GOOGLE: await this.adapterFor(tx, auth.tenantId, 'GOOGLE'), MICROSOFT: await this.adapterFor(tx, auth.tenantId, 'MICROSOFT') };
      return INTEGRATION_PROVIDERS.map((key) => {
        const a = adapters[key];
        const c = conns.find((x) => x.provider === key && x.status !== 'DISCONNECTED');
        const missing = a.missingConfig();
        return {
          provider: key,
          name: a.name,
          configured: missing.length === 0,
          missingConfig: missing,
          connection: c
            ? { id: c.id, accountEmail: c.accountEmail, status: c.status, lastSyncAt: c.lastSyncAt?.toISOString() ?? null, lastError: c.lastError, scopes: c.scopes }
            : null,
        };
      });
    });
  }

  async connectUrl(auth: AuthContext, provider: IntegrationProviderKey): Promise<{ url: string }> {
    const a = await this.prisma.run(auth, (tx) => this.adapterFor(tx, auth.tenantId, provider));
    const missing = a.missingConfig();
    if (missing.length > 0) {
      throw new ConflictException({
        code: 'PROVIDER_NOT_CONFIGURED',
        message: `${a.name} is not connected for your organisation yet. Ask your Super Workspace admin to connect ${provider === 'MICROSOFT' ? 'Microsoft 365' : 'Google Workspace'} under API & Integrations.`,
      });
    }
    const state = signToken(this.stateSecret(), {
      t: auth.tenantId,
      u: auth.userId,
      p: provider,
      n: randomBytes(8).toString('hex'),
      exp: Date.now() + 10 * 60_000,
    } satisfies OAuthState);
    return { url: a.authorizeUrl(state, this.redirectUri(provider)) };
  }

  /** Completes the OAuth redirect. The state must have been issued to the same signed-in user. */
  async completeConnect(auth: AuthContext, provider: IntegrationProviderKey, code: string, rawState: string, meta: RequestMeta): Promise<void> {
    const state = verifyToken<OAuthState>(this.stateSecret(), rawState);
    if (!state || state.exp < Date.now() || state.p !== provider || state.t !== auth.tenantId || state.u !== auth.userId) {
      throw new BadRequestException({ code: 'OAUTH_STATE_INVALID', message: 'The sign-in link expired or belongs to another session. Try connecting again.' });
    }
    const a = await this.prisma.run(auth, (tx) => this.adapterFor(tx, auth.tenantId, provider));
    const tokens = await a.exchangeCode(code, this.redirectUri(provider));
    const accountEmail = await a.accountEmail(tokens.accessToken);
    await this.prisma.run(auth, async (tx) => {
      const data = {
        accountEmail,
        scopes: tokens.scopes.length ? tokens.scopes : a.scopes,
        credentialsEncrypted: this.box.seal(JSON.stringify(tokens)),
        status: 'CONNECTED' as const,
        lastError: null,
        consecutiveFailures: 0,
        nextSyncAt: new Date(),
      };
      const row = await tx.integrationConnection.upsert({
        where: { tenantId_userId_provider: { tenantId: auth.tenantId, userId: auth.userId, provider } },
        create: { tenantId: auth.tenantId, userId: auth.userId, provider, ...data },
        update: data,
      });
      await this.audit.record(tx, {
        tenantId: auth.tenantId, actorUserId: auth.userId, action: 'integration.connected', entityType: 'integration', entityId: row.id,
        metadata: { provider, accountEmail }, meta,
      });
    });
  }

  /** Removes stored tokens. Emails and meetings already synced stay on their records. */
  disconnect(auth: AuthContext, provider: IntegrationProviderKey, meta: RequestMeta): Promise<void> {
    return this.prisma.run(auth, async (tx) => {
      const row = await tx.integrationConnection.findFirst({ where: { tenantId: auth.tenantId, userId: auth.userId, provider } });
      if (!row || row.status === 'DISCONNECTED') return;
      await tx.integrationConnection.update({ where: { id: row.id }, data: { status: 'DISCONNECTED', credentialsEncrypted: '', lastError: null } });
      await this.audit.record(tx, {
        tenantId: auth.tenantId, actorUserId: auth.userId, action: 'integration.disconnected', entityType: 'integration', entityId: row.id,
        metadata: { provider }, meta,
      });
    });
  }

  async syncForUser(auth: AuthContext, provider: IntegrationProviderKey): Promise<SyncResult> {
    const conn = await this.prisma.run(auth, (tx) =>
      tx.integrationConnection.findFirst({ where: { tenantId: auth.tenantId, userId: auth.userId, provider, status: { not: 'DISCONNECTED' } } }),
    );
    if (!conn) throw new ConflictException({ code: 'NOT_CONNECTED', message: 'Connect this account first.' });
    return this.sync(conn.id, conn.tenantId, 'manual');
  }

  /** Returns a valid access token for a connection, refreshing and re-sealing it when needed. */
  async accessToken(tx: TenantTx, conn: IntegrationConnection): Promise<string> {
    if (!conn.credentialsEncrypted) throw new ReauthRequiredError('The account is disconnected');
    // IMAP mailboxes were removed (ADR 0124); their old rows stay only so logged emails keep their mailbox.
    if (conn.provider === 'IMAP') throw new ReauthRequiredError('The account is disconnected');
    let tokens = JSON.parse(this.box.open(conn.credentialsEncrypted)) as TokenSet;
    if (tokens.expiresAt - 60_000 < Date.now()) {
      if (!tokens.refreshToken) throw new ReauthRequiredError('No refresh token stored');
      tokens = await (await this.adapterFor(tx, conn.tenantId, conn.provider)).refresh(tokens.refreshToken);
      await tx.integrationConnection.update({ where: { id: conn.id }, data: { credentialsEncrypted: this.box.seal(JSON.stringify(tokens)) } });
    }
    return tokens.accessToken;
  }

  /**
   * Pulls new mail and the calendar window for one connection. Only messages and meetings that
   * involve a known contact or lead are stored, so unrelated personal mail never enters the CRM.
   */
  async sync(connectionId: string, tenantId: string, trigger: 'manual' | 'scheduled' = 'scheduled'): Promise<SyncResult> {
    const ctx = { tenantId };
    const startedAt = new Date();
    const afterCommit: (() => Promise<void>)[] = [];
    try {
      const result = await this.prisma.run(
        ctx,
        async (tx) => {
          const conn = await tx.integrationConnection.findFirst({ where: { id: connectionId, tenantId } });
          // IMAP mailboxes were removed (ADR 0124); old rows are never read.
          if (!conn || conn.status === 'DISCONNECTED' || conn.provider === 'IMAP') return { emails: 0, meetings: 0 };
          // Mailboxes stay connected but are not read while the plan leaves sync out (ADR 0057).
          if (!(await hasFeature(tx, tenantId, 'email_sync'))) return { emails: 0, meetings: 0 };
          const adapter = this.adapters[conn.provider];
          const token = await this.accessToken(tx, conn);
          const now = new Date();

          const since = conn.mailCursor ? new Date(Number(conn.mailCursor)) : new Date(now.getTime() - INITIAL_MAIL_WINDOW_MS);
          const inbox = await adapter.listMessages(token, since, conn.accountEmail);
          // Outlook keeps sent mail apart: read Sent Items with their own cursor (the first time, the last 30 days).
          const sentSince = conn.sentCursor ? new Date(Number(conn.sentCursor)) : new Date(now.getTime() - INITIAL_MAIL_WINDOW_MS);
          const sent = adapter.listSent ? await adapter.listSent(token, sentSince, conn.accountEmail) : [];
          const messages = [...inbox, ...sent].sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime());
          const events = await adapter.listEvents(token, new Date(now.getTime() - CALENDAR_PAST_MS), new Date(now.getTime() + CALENDAR_FUTURE_MS));

          for (const hook of this.inboundHooks) {
            const after = await hook(tx, conn, messages);
            if (after) afterCommit.push(after);
          }

          const people = [...new Set([...messages.flatMap((m) => [m.from, ...m.to, ...m.cc]), ...events.flatMap((e) => e.attendees)])].filter(
            (e) => e && e !== conn.accountEmail,
          );
          const matches = await matchPeople(tx, tenantId, people);

          let emails = 0;
          for (const m of messages) {
            // An email SampForce sent through this mailbox comes back from Sent Items: link it, never store it twice.
            if (m.outbound && (await linkOwnSend(tx, conn.id, m))) continue;
            const hit = [m.from, ...m.to, ...m.cc].map((e) => matches.get(e)).find(Boolean);
            if (!hit) continue;
            const r = await storeEmail(tx, {
                tenantId,
                connectionId: conn.id,
                providerMessageId: m.providerMessageId,
                threadId: m.threadId,
                direction: m.outbound ? 'OUTBOUND' : 'INBOUND',
                fromAddress: m.from,
                toAddresses: m.to,
                ccAddresses: m.cc,
                subject: m.subject.slice(0, 500),
                snippet: m.snippet?.slice(0, 500) ?? null,
                bodyText: m.bodyText?.slice(0, 100_000) ?? null,
                sentAt: m.sentAt,
                contactId: hit.contactId ?? null,
                leadId: hit.contactId ? null : (hit.leadId ?? null),
              });
            if (r) {
              emails++;
              // The follow-up cadence (ADR 0083): a first email starts it, a reply stops it.
              await this.cadence.emailStored(tx, { tenantId, userId: conn.userId }, r, mailboxSource(conn.provider));
              if (!m.outbound) {
                // Automation Studio: "An email arrives from them".
                await this.audit.publish(tx, {
                  tenantId,
                  type: 'email.received',
                  entityType: r.contactId ? 'contact' : 'lead',
                  entityId: (r.contactId ?? r.leadId)!,
                  actorUserId: null,
                  payload: { emailId: r.id, from: m.from, subject: m.subject.slice(0, 200), mailbox: conn.provider.toLowerCase(), confirmed: true },
                });
              }
            }
          }

          let meetings = 0;
          for (const e of events) {
            const contactIds = [...new Set(e.attendees.map((a) => matches.get(a)?.contactId).filter((v): v is string => !!v))];
            if (contactIds.length === 0) continue;
            const data = {
              title: e.title.slice(0, 300),
              startsAt: e.startsAt,
              endsAt: e.endsAt,
              location: e.location?.slice(0, 300) ?? null,
              attendees: e.attendees.slice(0, 100),
              organizer: e.organizer,
              canceled: e.canceled,
              contactIds,
              joinUrl: e.joinUrl?.slice(0, 1000) ?? null,
            };
            await tx.meeting.upsert({
              where: { connectionId_providerEventId: { connectionId: conn.id, providerEventId: e.providerEventId } },
              create: { tenantId, connectionId: conn.id, providerEventId: e.providerEventId, ...data },
              update: data,
            });
            meetings++;
          }

          const newest = inbox.at(-1)?.sentAt;
          const newestSent = sent.at(-1)?.sentAt;
          await tx.integrationConnection.update({
            where: { id: conn.id },
            data: {
              mailCursor: newest ? String(newest.getTime()) : conn.mailCursor,
              ...(adapter.listSent ? { sentCursor: newestSent ? String(newestSent.getTime()) : (conn.sentCursor ?? String(sentSince.getTime())) } : {}),
              lastSyncAt: now,
              nextSyncAt: new Date(now.getTime() + SYNC_INTERVAL_MS),
              status: 'CONNECTED',
              consecutiveFailures: 0,
              lastError: null,
            },
          });
          return { emails, meetings };
        },
        { timeoutMs: 120_000 },
      );
      for (const fn of afterCommit) await fn().catch((err) => this.log.error({ err: errorMessage(err) }, 'inbound mail hook failed'));
      await this.logSync(connectionId, tenantId, { trigger, startedAt, ok: true, emails: result.emails, meetings: result.meetings });
      return result;
    } catch (err) {
      await this.recordFailure(connectionId, tenantId, err);
      await this.logSync(connectionId, tenantId, {
        trigger, startedAt, ok: false, emails: 0, meetings: 0,
        error: err instanceof ReauthRequiredError ? 'The provider rejected the saved sign-in. Reconnect the account.' : errorMessage(err).slice(0, 500),
      });
      if (err instanceof ReauthRequiredError) {
        throw new ConflictException({ code: 'REAUTH_REQUIRED', message: 'The provider rejected the saved sign-in. Reconnect the account.' });
      }
      if (err instanceof ProviderError) throw new ConflictException({ code: 'PROVIDER_ERROR', message: err.message });
      throw err;
    }
  }

  /** Worker entry point: syncs connections whose next sync time has passed. */
  async syncDue(limit = 10): Promise<number> {
    const now = new Date();
    const due = (
      await claimDue(this.prisma.integrationConnection, {
        where: { status: 'CONNECTED', provider: { in: ['GOOGLE', 'MICROSOFT'] }, nextSyncAt: { lte: now } },
        lease: { nextSyncAt: new Date(now.getTime() + 10 * 60_000) },
        select: { tenantId: true },
        orderBy: { nextSyncAt: 'asc' },
        limit,
      })
    ).map((r) => ({ id: r.id, tenant_id: r.tenantId }));
    for (const c of due) await this.sync(c.id, c.tenant_id).catch(() => undefined);
    return due.length;
  }

  /** One row per sync attempt for the mailbox connection log; the oldest rows beyond 200 per mailbox are dropped. */
  private async logSync(connectionId: string, tenantId: string, entry: { trigger: 'manual' | 'scheduled'; startedAt: Date; ok: boolean; emails: number; meetings: number; error?: string }): Promise<void> {
    await this.prisma
      .run({ tenantId }, async (tx) => {
        if (!(await tx.integrationConnection.findFirst({ where: { id: connectionId, tenantId }, select: { id: true } }))) return;
        await tx.integrationSyncLog.create({ data: { tenantId, connectionId, ...entry, error: entry.error ?? null } });
        const old = await tx.integrationSyncLog.findMany({ where: { connectionId }, orderBy: { startedAt: 'desc' }, skip: 200, select: { id: true } });
        if (old.length) await tx.integrationSyncLog.deleteMany({ where: { id: { in: old.map((o) => o.id) } } });
      })
      .catch((err) => this.log.warn({ connectionId, err: errorMessage(err) }, 'could not write the sync log'));
  }

  private async recordFailure(connectionId: string, tenantId: string, err: unknown): Promise<void> {
    const reauth = err instanceof ReauthRequiredError;
    await this.prisma.run({ tenantId }, async (tx) => {
      const conn = await tx.integrationConnection.findFirst({ where: { id: connectionId, tenantId } });
      if (!conn) return;
      const failures = conn.consecutiveFailures + 1;
      const giveUp = reauth || failures >= MAX_FAILURES;
      await tx.integrationConnection.update({
        where: { id: conn.id },
        data: {
          consecutiveFailures: failures,
          lastError: reauth ? 'The provider rejected the saved sign-in. Reconnect the account.' : errorMessage(err),
          status: giveUp ? 'ERROR' : conn.status,
          // Back off 15, 30, 60 ... minutes; stop scheduling once the connection needs attention.
          nextSyncAt: new Date(Date.now() + (giveUp ? 365 * 86_400_000 : SYNC_INTERVAL_MS * 2 ** (failures - 1))),
        },
      });
      if (giveUp && conn.status !== 'ERROR') {
        await this.notifications.send(tx, tenantId, [conn.userId], {
          type: 'integration.error',
          title: `Mailbox sync stopped for ${conn.accountEmail}`,
          body: reauth ? 'Reconnect the account to resume syncing.' : 'Syncing failed repeatedly. Check the integration settings.',
          link: '/app/integrations',
        });
      }
    });
    this.log.warn({ connectionId, err: errorMessage(err) }, 'integration sync failed');
  }

  /** The secret OAuth states are signed with (also used by the company connections of ADR 0105). */
  stateSecret(): string {
    return `${this.env.JWT_ACCESS_SECRET}:oauth-state`;
  }
}

export interface PersonMatch {
  contactId?: string;
  leadId?: string;
}

/** Maps email addresses to contacts (preferred) or open leads in the tenant. */
export async function matchPeople(tx: TenantTx, tenantId: string, emails: string[]): Promise<Map<string, PersonMatch>> {
  const out = new Map<string, PersonMatch>();
  if (emails.length === 0) return out;
  const [contacts, leads] = await Promise.all([
    tx.contact.findMany({ where: { tenantId, deletedAt: null, email: { in: emails, mode: 'insensitive' } }, select: { id: true, email: true } }),
    tx.lead.findMany({ where: { tenantId, deletedAt: null, email: { in: emails, mode: 'insensitive' } }, select: { id: true, email: true } }),
  ]);
  for (const l of leads) if (l.email) out.set(l.email.toLowerCase(), { leadId: l.id });
  for (const c of contacts) if (c.email) out.set(c.email.toLowerCase(), { contactId: c.id });
  return out;
}

/** Where a first email seen in a synced mailbox came from, for the "Sent via Outlook" badge. */
export function mailboxSource(provider: string): 'OUTLOOK' | 'GMAIL' | 'MAILBOX' {
  return provider === 'MICROSOFT' ? 'OUTLOOK' : provider === 'GOOGLE' ? 'GMAIL' : 'MAILBOX';
}

/** How far apart SampForce's own record and the Sent Items copy of the same email may be, when no reference header came back. */
const OWN_SEND_WINDOW_MS = 10 * 60_000;

/**
 * Links a sent message read back from the mailbox to the email SampForce stored when it sent it (Outlook's send gives no
 * id, so that record carries `dealflow:<ref>`). Matches the X-SampForce-Ref header first; without it, the same
 * recipients and subject within ten minutes. Returns true when the message was SampForce's own.
 */
export async function linkOwnSend(tx: TenantTx, connectionId: string, m: ProviderEmail): Promise<boolean> {
  let own: { id: string } | null = null;
  if (m.sampforceRef) {
    own = await tx.emailMessage.findUnique({ where: { connectionId_providerMessageId: { connectionId, providerMessageId: `dealflow:${m.sampforceRef}` } }, select: { id: true } });
  }
  if (!own && m.to.length) {
    own = await tx.emailMessage.findFirst({
      where: {
        connectionId,
        direction: 'OUTBOUND',
        providerMessageId: { startsWith: 'dealflow:' },
        toAddresses: { hasEvery: m.to },
        subject: m.subject.slice(0, 500),
        sentAt: { gte: new Date(m.sentAt.getTime() - OWN_SEND_WINDOW_MS), lte: new Date(m.sentAt.getTime() + OWN_SEND_WINDOW_MS) },
      },
      orderBy: { sentAt: 'asc' },
      select: { id: true },
    });
  }
  if (!own) return false;
  await tx.emailMessage.update({ where: { id: own.id }, data: { providerMessageId: m.providerMessageId } });
  return true;
}
