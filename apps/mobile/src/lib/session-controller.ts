import { type MobileConfigResponse, type MobileDeviceInfo, type MobileResolvedConfig, type MobileSession, mobileConfigFingerprint } from '@dealflow/types';
import { ApiClient, ApiError, NetworkError, normalizeServer, type TokenStore } from './api';
import { CONFIG_KEY, configOwner, type KeyValueStore, readCachedConfig, syncConfig } from './config-sync';

/**
 * The app's sign-in state, kept out of React so it can be tested on its own. Screens read `state` and call the
 * methods; the provider in session.tsx re-renders on every change.
 */

export type SessionState =
  | { status: 'starting' }
  | { status: 'signedOut'; server: string; error: string | null }
  | { status: 'mfa'; server: string; challenge: string; error: string | null }
  /** The organisation's phones are stopped (Console, plan or Super Workspace). The tokens are kept. */
  | { status: 'blocked'; server: string; reason: string | null; message: string }
  /** Signed in, but the server could not be reached to load the session. */
  | { status: 'unreachable'; server: string; message: string }
  | { status: 'signedIn'; server: string; session: MobileSession; config: MobileResolvedConfig; configVersion: number; offline?: boolean };

export const SERVER_KEY = 'sampforce.server';
/** The last session, so the app opens offline with the last configuration (ADR 0122). Not secret: no tokens. */
export const SESSION_KEY = 'sampforce.session';
/** The email of a person who ticked "Remember me", to fill in next time. */
export const EMAIL_KEY = 'sampforce.email';
/** What the sign-in screen shows before anyone signs in: kept after sign-out, holds nothing private (ADR 0122). */
export const SIGN_IN_KEY = 'sampforce.signin';

export interface SignInLook {
  appName: string;
  primaryColor: string;
  accentColor: string;
  logoDataUrl: string | null;
  message: string;
  rememberMe: boolean;
  biometrics: boolean;
  onboarding: MobileResolvedConfig['welcome']['onboarding'];
  appearance: MobileResolvedConfig['appearance'];
}

export function signInLookOf(config: MobileResolvedConfig): SignInLook {
  return {
    appName: config.branding.appName,
    primaryColor: config.branding.primaryColor,
    accentColor: config.branding.accentColor,
    logoDataUrl: config.branding.logoDataUrl ?? null,
    message: config.welcome?.signInMessage ?? '',
    rememberMe: config.security?.rememberMe ?? true,
    biometrics: config.security?.biometrics ?? true,
    onboarding: config.welcome?.onboarding ?? { enabled: false, slides: [] },
    appearance: config.appearance,
  };
}

/** How the live link to the Super Workspace's configuration is doing, for the "Synced" line in Settings. */
export interface SyncInfo {
  status: 'idle' | 'live' | 'offline' | 'paused';
  /** When the phone last heard from the server (ms since epoch). */
  lastSyncedAt: number | null;
  /** When the configuration last changed while the app was open: screens show a short "updated" note. */
  lastChangeAt: number | null;
}

export interface SessionDeps {
  tokens: TokenStore;
  kv: KeyValueStore;
  device: () => Promise<MobileDeviceInfo>;
  defaultServer: string;
  language: () => string;
  fetch?: typeof fetch;
  now?: () => number;
  /** Switches the token store between remembered (secure store) and this-session-only (ADR 0122). */
  remember?: (remember: boolean) => Promise<void>;
  /** Waits between live requests after an error; tests make it instant. */
  sleep?: (ms: number) => Promise<void>;
  /** How long one live request is held open by the server, in seconds. */
  liveWaitSeconds?: number;
}

export class SessionController {
  private current: SessionState = { status: 'starting' };
  private readonly listeners = new Set<(s: SessionState) => void>();
  private client: ApiClient | null = null;
  private busy: Promise<void> | null = null;
  private remembered = true;
  private liveRun = 0;
  private liveActive = false;
  private syncState: SyncInfo = { status: 'idle', lastSyncedAt: null, lastChangeAt: null };
  private readonly syncListeners = new Set<(s: SyncInfo) => void>();
  private lastLook: SignInLook | null = null;

  constructor(private readonly deps: SessionDeps) {}

  get sync(): SyncInfo {
    return this.syncState;
  }

  subscribeSync(fn: (s: SyncInfo) => void): () => void {
    this.syncListeners.add(fn);
    return () => this.syncListeners.delete(fn);
  }

  private setSync(patch: Partial<SyncInfo>) {
    this.syncState = { ...this.syncState, ...patch };
    for (const fn of this.syncListeners) fn(this.syncState);
  }

  get state(): SessionState {
    return this.current;
  }

  subscribe(fn: (s: SessionState) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** The signed-in client for screens. Throws before sign-in. */
  get api(): ApiClient {
    if (!this.client || this.current.status !== 'signedIn') throw new ApiError(401, 'UNAUTHENTICATED', 'Sign in again.');
    return this.client;
  }

  private set(s: SessionState) {
    this.current = s;
    for (const fn of this.listeners) fn(s);
  }

  private clientFor(server: string): ApiClient {
    if (this.client?.server === server) return this.client;
    this.client = new ApiClient({
      server,
      store: this.deps.tokens,
      fetch: this.deps.fetch,
      now: this.deps.now,
      language: this.deps.language,
      onSignedOut: () => this.set({ status: 'signedOut', server, error: 'You were signed out. Sign in again.' }),
    });
    return this.client;
  }

  private async server(): Promise<string> {
    return (await this.deps.kv.getItem(SERVER_KEY)) ?? this.deps.defaultServer;
  }

  /** On app start: carry on with stored tokens, or show sign-in. */
  async start(): Promise<void> {
    this.lastLook = await this.signInLook();
    const server = await this.server();
    const api = this.clientFor(server);
    if (!(await api.hasTokens())) return this.set({ status: 'signedOut', server, error: null });
    await this.reload();
  }

  /** Loads the session and its configuration again (on start, on returning to the app, after a switch). */
  reload(): Promise<void> {
    this.busy ??= this.load().finally(() => {
      this.busy = null;
    });
    return this.busy;
  }

  private async load(): Promise<void> {
    const server = await this.server();
    const api = this.clientFor(server);
    try {
      const session = await api.get<MobileSession>('/mobile/session');
      const cfg = await syncConfig(api, session, this.deps.kv);
      await this.deps.kv.setItem(SESSION_KEY, JSON.stringify(session));
      await this.saveSignInLook(cfg.config);
      this.set({ status: 'signedIn', server, session, config: cfg.config, configVersion: cfg.version });
      this.setSync({ status: 'live', lastSyncedAt: this.now() });
      this.startLive();
    } catch (e) {
      // Offline with a configuration downloaded before: carry on with it, if the organisation allows (ADR 0122).
      if (e instanceof NetworkError && (await this.openOffline(server))) return;
      this.fail(server, e);
    }
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  private async openOffline(server: string): Promise<boolean> {
    try {
      const raw = await this.deps.kv.getItem(SESSION_KEY);
      if (!raw) return false;
      const session = JSON.parse(raw) as MobileSession;
      const cached = await readCachedConfig(this.deps.kv);
      if (!cached || cached.owner !== configOwner(session) || !cached.config.security?.offlineCache) return false;
      this.set({ status: 'signedIn', server, session, config: cached.config, configVersion: cached.version, offline: true });
      this.setSync({ status: 'offline' });
      this.startLive();
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Live sync (ADR 0122): one request at a time to /mobile/config/live, which the server holds open until this
   * person's configuration changes. A change is applied at once: modules, fields, tabs, colours and sounds follow
   * within seconds of the Super Workspace publishing. After an error it waits 2, 4, 8… up to 30 seconds; when the app
   * goes to the background it stops (pauseLive) and starts again when the app comes back.
   */
  startLive(): void {
    if (this.liveActive) return;
    this.liveActive = true;
    const run = ++this.liveRun;
    void this.liveLoop(run);
  }

  pauseLive(): void {
    this.liveActive = false;
    this.liveRun++;
    if (this.syncState.status !== 'offline') this.setSync({ status: 'paused' });
  }

  private async liveLoop(run: number): Promise<void> {
    const sleep = this.deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const wait = this.deps.liveWaitSeconds ?? 25;
    let failures = 0;
    while (run === this.liveRun) {
      const now = this.current;
      if (now.status !== 'signedIn') break;
      try {
        const fp = mobileConfigFingerprint(now.config);
        const res = await this.client!.get<MobileConfigResponse>(`/mobile/config/live?wait=${wait}&fingerprint=${fp}`);
        if (run !== this.liveRun) break;
        failures = 0;
        if (now.offline) {
          // Back online: load the session again (it may have changed while offline), which restarts the loop.
          this.liveActive = false;
          this.liveRun++;
          await this.reload();
          return;
        }
        this.setSync({ status: 'live', lastSyncedAt: this.now() });
        const latest = this.current;
        if (!res.unchanged && res.config && latest.status === 'signedIn') {
          await this.deps.kv.setItem(CONFIG_KEY, JSON.stringify({ owner: configOwner(latest.session), version: res.version, config: res.config }));
          await this.saveSignInLook(res.config);
          this.set({ ...latest, config: res.config, configVersion: res.version });
          this.setSync({ lastChangeAt: this.now() });
        }
      } catch (e) {
        if (run !== this.liveRun) break;
        if (this.report(e)) break;
        failures++;
        this.setSync({ status: e instanceof NetworkError ? 'offline' : this.syncState.status });
        await sleep(Math.min(30_000, 1000 * 2 ** Math.min(failures, 5)));
      }
    }
    if (run === this.liveRun) this.liveActive = false;
  }

  /** Screens hand errors here so a block or a sign-out anywhere changes the whole app. Returns true if it did. */
  report(e: unknown): boolean {
    if (this.current.status !== 'signedIn') return false;
    const server = this.current.server;
    if (e instanceof ApiError && (e.blockReason || e.status === 401)) {
      this.fail(server, e);
      return true;
    }
    return false;
  }

  private fail(server: string, e: unknown) {
    this.pauseLive();
    if (e instanceof ApiError && e.blockReason) return this.set({ status: 'blocked', server, reason: e.blockReason, message: e.message });
    if (e instanceof ApiError && e.status === 401) return this.set({ status: 'signedOut', server, error: 'You were signed out. Sign in again.' });
    if (e instanceof NetworkError) return this.set({ status: 'unreachable', server, message: e.message });
    this.set({ status: 'unreachable', server, message: e instanceof Error ? e.message : 'Something went wrong. Try again.' });
  }

  async signIn(serverInput: string, email: string, password: string, remember = true): Promise<void> {
    const server = normalizeServer(serverInput);
    if (!server) return this.set({ status: 'signedOut', server: serverInput, error: 'Enter the server address with https://, for example https://crm.example.com.' });
    await this.deps.kv.setItem(SERVER_KEY, server);
    this.remembered = remember;
    await this.deps.remember?.(remember);
    if (remember) await this.deps.kv.setItem(EMAIL_KEY, email.trim());
    else await this.deps.kv.removeItem(EMAIL_KEY);
    const api = this.clientFor(server);
    try {
      const res = await api.login(email.trim(), password, await this.deps.device(), remember);
      if ('mfaRequired' in res) return this.set({ status: 'mfa', server, challenge: res.challenge, error: null });
    } catch (e) {
      return this.set({ status: 'signedOut', server, error: this.signInError(e) });
    }
    await this.reload();
  }

  async verifyMfa(code: string): Promise<void> {
    if (this.current.status !== 'mfa') return;
    const { server, challenge } = this.current;
    try {
      await this.clientFor(server).verifyMfa(challenge, code.replace(/\s+/g, ''), await this.deps.device(), this.remembered);
    } catch (e) {
      const expired = e instanceof ApiError && e.status === 401 && /challenge/i.test(e.message);
      if (expired) return this.set({ status: 'signedOut', server, error: e.message });
      return this.set({ status: 'mfa', server, challenge, error: this.signInError(e) });
    }
    await this.reload();
  }

  async switchWorkspace(tenantId: string): Promise<void> {
    await this.api.switchWorkspace(tenantId);
    await this.deps.kv.removeItem(CONFIG_KEY);
    await this.reload();
  }

  async signOut(): Promise<void> {
    const server = await this.server();
    this.pauseLive();
    await this.clientFor(server).logout();
    await this.deps.kv.removeItem(CONFIG_KEY);
    await this.deps.kv.removeItem(SESSION_KEY);
    this.setSync({ status: 'idle', lastSyncedAt: null, lastChangeAt: null });
    this.set({ status: 'signedOut', server, error: null });
  }

  private async saveSignInLook(config: MobileResolvedConfig) {
    try {
      this.lastLook = signInLookOf(config);
      await this.deps.kv.setItem(SIGN_IN_KEY, JSON.stringify(this.lastLook));
    } catch {
      // Only a nicer sign-in screen next time; never worth failing the session for.
    }
  }

  /** The last organisation's look as read at start: the sign-in screen and its theme draw with it. */
  get rememberedLook(): SignInLook | null {
    return this.lastLook;
  }

  /** The organisation's look, message and sign-in rules from the last session on this phone. */
  async signInLook(): Promise<SignInLook | null> {
    try {
      const raw = await this.deps.kv.getItem(SIGN_IN_KEY);
      return raw ? (JSON.parse(raw) as SignInLook) : null;
    } catch {
      return null;
    }
  }

  /** The email a person who ticked "Remember me" signed in with last time. */
  rememberedEmail(): Promise<string | null> {
    return this.deps.kv.getItem(EMAIL_KEY);
  }

  /** Sends a password reset email (the server answers the same for any address, so nobody learns who has an account). */
  async forgotPassword(serverInput: string, email: string): Promise<void> {
    const server = normalizeServer(serverInput) ?? this.deps.defaultServer;
    await this.clientFor(server).requestPasswordReset(email.trim());
  }

  private signInError(e: unknown): string {
    if (e instanceof NetworkError) return 'The server could not be reached. Check the address and your connection.';
    if (e instanceof ApiError) return e.message;
    return 'Something went wrong. Try again.';
  }
}
