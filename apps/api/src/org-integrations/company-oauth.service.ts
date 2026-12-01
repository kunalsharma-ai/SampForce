import { BadRequestException, ConflictException, Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import type { OrgIntegration } from '@dealflow/database';
import type { IntegrationEntry, IntegrationProviderKey, IntegrationTestResult, OrgIntegrationOAuthStartInput } from '@dealflow/types';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../common/auth-context';
import { SECRET_BOX, type SecretBox, signToken, verifyToken } from '../common/crypto';
import { API_ENV, type ApiEnv } from '../common/env';
import { PrismaService } from '../common/prisma.service';
import { IntegrationsService } from '../integrations/integrations.service';
import { adapterWith, ownAppOf, PROVIDER_OF_ENTRY } from '../integrations/oauth-apps';
import { ProviderError, type ProviderAdapter, ReauthRequiredError, type TokenSet } from '../integrations/providers';
import { OrgIntegrationsService, splitValues } from './org-integrations.service';

interface CompanyState {
  k: 'org';
  t: string;
  u: string;
  /** The connection being connected. */
  i: string;
  p: IntegrationProviderKey;
  /** Its status before, so a cancelled reconnect leaves a working connection as it was. */
  prev: OrgIntegration['status'];
  /** A reconnect of an existing connection. */
  r: boolean;
  n: string;
  exp: number;
}

const hint = (v: string) => (v.length >= 8 ? `••••${v.slice(-4)}` : '••••');
const PROVIDER_NAME: Record<IntegrationProviderKey, string> = { MICROSOFT: 'Microsoft', GOOGLE: 'Google' };

/** The sealed credentials of a sign-in connection: the company's own app secret (if any) and the tokens. */
interface SealedOAuth {
  client_secret?: string;
  tokens?: TokenSet;
}

/**
 * Company connections that sign in with the provider's own page (ADR 0105): Microsoft 365 and Google Workspace. The
 * Super Workspace admin presses Connect, signs in with the company account, the provider sends the browser back, and
 * SampForce checks the account before showing it as Connected. Tokens are sealed and never shown, not even to the
 * Console. By default SampForce's own Microsoft / Google app is used; a company may use its own app instead.
 */
@Injectable()
export class CompanyOAuthService implements OnModuleInit {
  private readonly log = new Logger(CompanyOAuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly integrations: IntegrationsService,
    private readonly orgs: OrgIntegrationsService,
    @Inject(SECRET_BOX) private readonly box: SecretBox,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  onModuleInit(): void {
    this.integrations.onCompanyCallback((auth, provider, q, meta) => this.complete(auth, provider, q, meta));
    this.orgs.onOAuthTest((auth, row, entry) => this.test(auth, row, entry));
  }

  private web(path: string): string {
    return `${this.env.PUBLIC_WEB_URL.replace(/\/+$/, '')}${path}`;
  }

  private sealed(row: Pick<OrgIntegration, 'credentialsEncrypted'>): SealedOAuth {
    return row.credentialsEncrypted ? (JSON.parse(this.box.open(row.credentialsEncrypted)) as SealedOAuth) : {};
  }

  private adapter(provider: IntegrationProviderKey, config: Record<string, string>, sealed: SealedOAuth): ProviderAdapter {
    return adapterWith(this.env, provider, ownAppOf(config, sealed.client_secret ? { client_secret: sealed.client_secret } : {}));
  }

  /**
   * Starts the sign-in: saves the connection as Connecting (with the company's own app, if it gave one) and answers
   * the provider's sign-in address. With an id it reconnects that connection.
   */
  async start(auth: AuthContext, input: OrgIntegrationOAuthStartInput, meta: RequestMeta): Promise<{ id: string; url: string }> {
    const out = await this.prisma.run(auth, async (tx) => {
      await this.orgs.superOnly(tx, auth);
      const ctx = await this.orgs.context(tx, auth.tenantId);
      const entry = this.orgs.entry(ctx, input.key);
      if (entry.auth?.type !== 'oauth2') throw new BadRequestException({ code: 'VALIDATION_FAILED', message: `${entry.name} is connected with keys, not by signing in.` });
      const a = this.orgs.usable(ctx, entry);
      const provider = PROVIDER_OF_ENTRY[entry.key]!;
      const before = input.id ? await this.orgs.find(tx, auth.tenantId, input.id) : null;
      if (before && before.key !== entry.key) throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'That connection is for another integration.' });
      if (!before) await this.orgs.checkLimit(tx, auth.tenantId, entry, a);
      const old = before ? this.sealed(before) : {};
      const { config, secrets } = splitValues(entry, input.values ?? {}, before ? { config: (before.config ?? {}) as Record<string, string>, secrets: old.client_secret ? { client_secret: old.client_secret } : {} } : null, true);
      if (config.client_id && !secrets.client_secret) throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'Enter your app’s client secret too, or leave the client ID empty to use SampForce’s app.' });
      const adapter = adapterWith(this.env, provider, ownAppOf(config, secrets));
      if (adapter.missingConfig().length) {
        throw new ConflictException({
          code: 'OAUTH_APP_MISSING',
          message: `SampForce’s ${PROVIDER_NAME[provider]} sign-in is not set up on this server yet. Enter your company’s own ${provider === 'MICROSOFT' ? 'Microsoft Entra' : 'Google Cloud'} app below, or ask SampForce to add its ${PROVIDER_NAME[provider]} app keys (Console > Providers).`,
        });
      }
      const sealed: SealedOAuth = { ...(secrets.client_secret ? { client_secret: secrets.client_secret } : {}), ...(old.tokens ? { tokens: old.tokens } : {}) };
      const data = {
        label: input.label,
        status: 'CONNECTING' as const,
        config,
        credentialsEncrypted: Object.keys(sealed).length ? this.box.seal(JSON.stringify(sealed)) : null,
        secretHints: secrets.client_secret ? { client_secret: hint(secrets.client_secret) } : {},
        updatedById: auth.userId,
      };
      const row = before
        ? await tx.orgIntegration.update({ where: { id: before.id }, data })
        : await tx.orgIntegration.create({ data: { tenantId: auth.tenantId, key: entry.key, createdById: auth.userId, ...data } });
      await this.orgs.event(tx, row, { kind: 'connecting', ok: true, summary: `Signing in to ${PROVIDER_NAME[provider]}${ownAppOf(config, secrets) ? ' with your own app' : ''}.`, actorUserId: auth.userId });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'integration.connecting', entityType: 'org_integration', entityId: row.id, metadata: { key: entry.key, label: input.label }, meta });
      const state = signToken(this.integrations.stateSecret(), {
        k: 'org', t: auth.tenantId, u: auth.userId, i: row.id, p: provider, prev: before?.status ?? 'DISCONNECTED', r: !!before, n: randomBytes(8).toString('hex'), exp: Date.now() + 15 * 60_000,
      } satisfies CompanyState);
      let url = adapter.authorizeUrl(state, this.integrations.redirectUri(provider));
      // Let the admin pick the company account rather than whoever is signed in to the browser.
      if (provider === 'MICROSOFT') url += '&prompt=select_account';
      return { id: row.id, url };
    });
    return out;
  }

  /** Reads the account the tokens belong to: "Organisation (admin@company.com)". */
  private async account(provider: IntegrationProviderKey, adapter: ProviderAdapter, token: string): Promise<string> {
    const email = await adapter.accountEmail(token);
    if (provider !== 'MICROSOFT') return email;
    try {
      const res = await fetch(`${this.env.MICROSOFT_GRAPH_BASE_URL}/v1.0/organization?$select=displayName`, { headers: { authorization: `Bearer ${token}`, accept: 'application/json' }, signal: AbortSignal.timeout(15_000), redirect: 'error' });
      const body = (await res.json().catch(() => null)) as { value?: { displayName?: string }[] } | null;
      const org = res.ok ? body?.value?.[0]?.displayName?.trim() : null;
      return org ? `${org} (${email})` : email;
    } catch {
      // A personal Microsoft account has no organisation; the email is enough.
      return email;
    }
  }

  private why(err: unknown, provider: IntegrationProviderKey): string {
    if (err instanceof ReauthRequiredError) return `${PROVIDER_NAME[provider]} refused the sign-in. If you use your own app, check its client ID and secret; otherwise sign in again.`;
    if (err instanceof ProviderError) return err.message.slice(0, 300);
    return err instanceof Error ? err.message.slice(0, 300) : 'The sign-in did not complete.';
  }

  /** The provider sent the browser back: check the state, swap the code for tokens, check the account, save. */
  async complete(auth: AuthContext, provider: IntegrationProviderKey, q: { code?: string; state?: string; error?: string }, meta: RequestMeta): Promise<string> {
    const state = q.state ? verifyToken<CompanyState>(this.integrations.stateSecret(), q.state) : null;
    if (!state || state.k !== 'org' || state.exp < Date.now() || state.p !== provider || state.t !== auth.tenantId || state.u !== auth.userId) {
      return this.web('/app/integrations?error=oauth_state_invalid');
    }
    const back = (qs: string) => this.web(`/app/integrations/connections/${state.i}?${qs}`);
    const row = await this.prisma.run(auth, (tx) => tx.orgIntegration.findFirst({ where: { tenantId: auth.tenantId, id: state.i } }));
    if (!row || row.status !== 'CONNECTING') return back('error=oauth_state_invalid');
    const sealed = this.sealed(row);
    const config = (row.config ?? {}) as Record<string, string>;

    const fail = async (message: string, code: string) => {
      // A reconnect that was cancelled leaves a working connection as it was.
      const restore = !!sealed.tokens && ['CONNECTED', 'UNTESTED'].includes(state.prev);
      await this.prisma.run(auth, async (tx) => {
        await tx.orgIntegration.update({ where: { id: row.id }, data: { status: restore ? state.prev : 'ERROR', lastError: restore ? row.lastError : message } });
        await this.orgs.event(tx, row, { kind: 'connect_failed', ok: false, summary: message, actorUserId: auth.userId });
      });
      return back(`error=${encodeURIComponent(code)}`);
    };

    if (q.error || !q.code) return fail(q.error === 'access_denied' ? `The sign-in was cancelled at ${PROVIDER_NAME[provider]}.` : `${PROVIDER_NAME[provider]} did not finish the sign-in (${q.error ?? 'no code'}).`, q.error ?? 'missing_code');

    const adapter = this.adapter(provider, config, sealed);
    let tokens: TokenSet;
    let account: string;
    try {
      tokens = await adapter.exchangeCode(q.code, this.integrations.redirectUri(provider));
      account = await this.account(provider, adapter, tokens.accessToken);
    } catch (err) {
      this.log.warn({ err: this.why(err, provider), connection: row.id }, 'company sign-in failed');
      return fail(this.why(err, provider), 'connect_failed');
    }
    await this.prisma.run(auth, async (tx) => {
      const next: SealedOAuth = { ...(sealed.client_secret ? { client_secret: sealed.client_secret } : {}), tokens };
      const updated = await tx.orgIntegration.update({
        where: { id: row.id },
        data: { status: 'CONNECTED', credentialsEncrypted: this.box.seal(JSON.stringify(next)), account, lastTestedAt: new Date(), lastError: null, updatedById: auth.userId, ...(row.createdById ? {} : { createdById: auth.userId }) },
      });
      const kind = state.r ? 'reconnected' : 'connected';
      await this.orgs.event(tx, updated, { kind, ok: true, summary: `Connected as ${account}.`, actorUserId: auth.userId });
      await this.orgs.bump(tx, updated, true);
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: `integration.${kind}`, entityType: 'org_integration', entityId: row.id, metadata: { key: row.key, label: row.label, account }, meta });
    });
    return back('connected=1');
  }

  /** Test again: refreshes the token when it is old and reads the account. A refused sign-in means sign in again. */
  async test(auth: AuthContext, row: OrgIntegration, entry: IntegrationEntry): Promise<IntegrationTestResult> {
    const provider = PROVIDER_OF_ENTRY[entry.key]!;
    const sealed = this.sealed(row);
    const config = (row.config ?? {}) as Record<string, string>;
    const adapter = this.adapter(provider, config, sealed);
    const request = provider === 'MICROSOFT' ? `GET ${this.env.MICROSOFT_GRAPH_BASE_URL}/v1.0/me` : `GET ${this.env.GOOGLE_API_BASE_URL}/oauth2/v3/userinfo`;
    let result: IntegrationTestResult;
    let tokens = sealed.tokens ?? null;
    let reauth = false;
    try {
      if (!tokens) throw new ReauthRequiredError('No sign-in saved.');
      if (tokens.expiresAt - 60_000 < Date.now()) {
        if (!tokens.refreshToken) throw new ReauthRequiredError('No refresh token saved.');
        tokens = await adapter.refresh(tokens.refreshToken);
      }
      const account = await this.account(provider, adapter, tokens.accessToken);
      result = { ok: true, status: 200, message: `${PROVIDER_NAME[provider]} answered: the sign-in works.`, account, request };
    } catch (err) {
      reauth = err instanceof ReauthRequiredError;
      result = { ok: false, status: err instanceof ProviderError ? err.status : reauth ? 401 : null, message: reauth ? `${PROVIDER_NAME[provider]} no longer accepts the saved sign-in. Press Reconnect and sign in again.` : this.why(err, provider), account: null, request };
    }
    await this.prisma.run(auth, async (tx) => {
      const next: SealedOAuth = { ...(sealed.client_secret ? { client_secret: sealed.client_secret } : {}), ...(tokens ? { tokens } : {}) };
      await tx.orgIntegration.update({
        where: { id: row.id },
        data: {
          status: result.ok ? 'CONNECTED' : reauth ? 'REAUTH' : 'ERROR',
          lastTestedAt: new Date(),
          lastError: result.ok ? null : result.message,
          ...(result.ok ? { account: result.account, credentialsEncrypted: this.box.seal(JSON.stringify(next)) } : {}),
        },
      });
      await this.orgs.bump(tx, row, result.ok);
      await this.orgs.event(tx, row, { kind: result.ok ? 'tested' : 'test_failed', ok: result.ok, summary: result.message, actorUserId: auth.userId, detail: { request, status: result.status } });
    });
    return result;
  }
}
