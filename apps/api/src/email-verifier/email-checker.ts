import { randomBytes } from 'node:crypto';
import { lookup, resolve4, resolve6, resolveMx } from 'node:dns/promises';
import { Inject, Injectable } from '@nestjs/common';
import type { EmailCheckReason, EmailStatus } from '@dealflow/types';
import { API_ENV, type ApiEnv } from '../common/env';
import { isPrivateAddress } from '../common/net-guard';
import { isDisposableDomain, isFreeMailbox, isRoleAddress, refusalIsPolicy, splitAddress, validSyntax } from './rules';
import { type ProbeResult, type SmtpReply, smtpProbe } from './smtp-probe';

/** What the checks found for one address. */
export interface CheckOutcome {
  status: EmailStatus;
  reason: EmailCheckReason;
  mx: string | null;
  smtpCode: number | null;
  smtpMessage: string | null;
  role: boolean;
  disposable: boolean;
  free: boolean;
  /** A temporary answer (greylisting, time-out): worth one more try later. */
  retry: boolean;
}

/** How the domain's mail is received. */
export interface MailHosts {
  /** false: the domain does not exist. null: DNS did not answer. */
  exists: boolean | null;
  hosts: string[];
}

/** Longest wait for a mail server to answer one command. */
const TIMEOUT_MS = 10_000;
/** Longest wait for a mail server to accept the connection: a closed port 25 should not hold a check for long. */
const CONNECT_TIMEOUT_MS = 6_000;
/** Addresses asked about in one conversation; more go in a new one, so servers do not cut us off. */
const PER_SESSION = 20;
/** Conversations held with one domain's mail server at the same time (big domains are checked in parallel). */
const PARALLEL_SESSIONS = 3;
/** Mail servers tried per domain (lowest MX preference first). */
const MAX_HOSTS = 2;
/** How long a domain's mail servers are remembered: answers that were found, and DNS that did not answer. */
const MX_CACHE_MS = 10 * 60_000;
const MX_FAIL_CACHE_MS = 60_000;
const MX_CACHE_SIZE = 5_000;
/** How long the outgoing port 25 test is trusted: open for longer, blocked shorter so a fix shows up soon. */
const PORT_OPEN_CACHE_MS = 30 * 60_000;
const PORT_BLOCKED_CACHE_MS = 5 * 60_000;
/** Big public mail servers that always listen on port 25: if none of them can be reached, the port is blocked. */
const PORT_TEST_DOMAINS = ['gmail.com', 'outlook.com', 'yahoo.com'];

/** Whether this server can talk to mail servers on port 25 (ADR 0125), and what the test saw. */
export interface SmtpReach {
  /** open: a mail server answered. blocked: no mail server could be reached. refused: reached, but it would not talk. */
  state: 'open' | 'blocked' | 'refused' | 'off';
  host: string | null;
  /** The mail server's own words when it refused (block lists name themselves here). */
  reply: string | null;
  /** What happened to the connection when it was blocked (time-out, refused). */
  failure: string | null;
  ms: number;
  checkedAt: string;
  helo: string;
  mailFrom: string;
}

/**
 * Rule-based email verification (ADR 0110): spelling, domain and mail server (DNS), throwaway and shared mailboxes,
 * then the domain's own mail server is asked about each mailbox (SMTP RCPT, nothing sent) together with a made-up
 * address, so domains that accept every address are reported as such and never as Valid.
 */
@Injectable()
export class EmailChecker {
  private readonly mxCache = new Map<string, { at: number; value: MailHosts }>();
  private reach: { at: number; value: SmtpReach } | null = null;
  private reaching: Promise<SmtpReach> | null = null;

  constructor(@Inject(API_ENV) private readonly env: ApiEnv) {}

  /** Addresses that enter the CRM are queued by themselves (EMAIL_VERIFIER_AUTO). */
  get autoEnabled(): boolean {
    return this.env.EMAIL_VERIFIER_AUTO;
  }

  /** Queued addresses are checked at once by the API that queued them (EMAIL_VERIFIER_INSTANT). */
  get instant(): boolean {
    return this.env.EMAIL_VERIFIER_INSTANT;
  }

  get smtpEnabled(): boolean {
    return this.env.EMAIL_VERIFIER_SMTP;
  }

  get helo(): string {
    if (this.env.EMAIL_VERIFIER_HELO) return this.env.EMAIL_VERIFIER_HELO;
    try {
      const host = new URL(this.env.PUBLIC_WEB_URL).hostname;
      return /^[\d.]+$|^localhost$/.test(host) ? 'sampforce.localhost' : host;
    } catch {
      return 'sampforce.localhost';
    }
  }

  get mailFrom(): string {
    return this.env.EMAIL_VERIFIER_MAIL_FROM ?? `verify@${this.helo}`;
  }

  /** A domain's mail servers, remembered for a while so a big list of one company's addresses looks them up once. */
  async mailHosts(domain: string): Promise<MailHosts> {
    const now = Date.now();
    const hit = this.mxCache.get(domain);
    if (hit && now - hit.at < (hit.value.exists === null ? MX_FAIL_CACHE_MS : MX_CACHE_MS)) return hit.value;
    const value = await this.lookupMailHosts(domain);
    if (this.mxCache.size >= MX_CACHE_SIZE) this.mxCache.delete(this.mxCache.keys().next().value!);
    this.mxCache.set(domain, { at: now, value });
    return value;
  }

  /** Forgets remembered mail servers (tests change the DNS stand-in between cases). */
  forgetCaches(): void {
    this.mxCache.clear();
    this.reach = null;
  }

  private async lookupMailHosts(domain: string): Promise<MailHosts> {
    const fixture = this.env.EMAIL_VERIFIER_DNS_FIXTURE;
    if (fixture) {
      const map = JSON.parse(fixture) as Record<string, string[]>;
      return domain in map ? { exists: true, hosts: map[domain]! } : { exists: false, hosts: [] };
    }
    try {
      const mx = (await resolveMx(domain)).sort((a, b) => a.priority - b.priority);
      // RFC 7505 "null MX": the domain says it accepts no email.
      if (mx.length === 1 && (mx[0]!.exchange === '' || mx[0]!.exchange === '.')) return { exists: true, hosts: [] };
      if (mx.length) return { exists: true, hosts: mx.map((m) => m.exchange.replace(/\.$/, '').toLowerCase()).filter(Boolean) };
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === 'ENOTFOUND') return { exists: false, hosts: [] };
      if (code !== 'ENODATA') return { exists: null, hosts: [] };
    }
    // No MX record: mail goes to the domain's own address (RFC 5321 implicit MX), if it has one.
    const a = await Promise.any([resolve4(domain), resolve6(domain)]).catch(() => [] as string[]);
    return { exists: true, hosts: a.length ? [domain] : [] };
  }

  /** A public address for a mail server, or null (private networks are never probed unless tests allow them). */
  private async addressOf(host: string, real = false): Promise<string | null> {
    if (this.env.EMAIL_VERIFIER_DNS_FIXTURE && (!real || /^[\d.]+$/.test(host))) return host;
    try {
      const all = await lookup(host, { all: true });
      const ok = all.find((a) => this.env.ALLOW_PRIVATE_NETWORK_TARGETS || !isPrivateAddress(a.address));
      return ok?.address ?? null;
    } catch {
      return null;
    }
  }

  /**
   * Whether this server can ask mail servers anything (ADR 0125). Many hosting providers block outgoing port 25; then
   * no mailbox can be checked, and saying so at once is better than waiting for every domain's server to time out.
   * The test talks to big public mail servers (EMAIL_VERIFIER_PORT_TEST_HOSTS, or the mail servers of gmail.com,
   * outlook.com and yahoo.com) the same way a check does, and asks about a made-up mailbox. Nothing is sent.
   */
  async smtpReach(fresh = false): Promise<SmtpReach> {
    const now = Date.now();
    if (!this.smtpEnabled) return { state: 'off', host: null, reply: null, failure: null, ms: 0, checkedAt: new Date(now).toISOString(), helo: this.helo, mailFrom: this.mailFrom };
    const r = this.reach;
    if (!fresh && r && now - r.at < (r.value.state === 'open' ? PORT_OPEN_CACHE_MS : PORT_BLOCKED_CACHE_MS)) return r.value;
    this.reaching ??= this.testReach().finally(() => {
      this.reaching = null;
    });
    const value = await this.reaching;
    this.reach = { at: Date.now(), value };
    return value;
  }

  private async testReach(): Promise<SmtpReach> {
    const started = Date.now();
    const done = (state: SmtpReach['state'], host: string | null, reply: string | null, failure: string | null): SmtpReach => ({
      state, host, reply, failure, ms: Date.now() - started, checkedAt: new Date().toISOString(), helo: this.helo, mailFrom: this.mailFrom,
    });
    let hosts = this.env.EMAIL_VERIFIER_PORT_TEST_HOSTS?.split(',').map((h) => h.trim()).filter(Boolean) ?? [];
    if (!hosts.length) {
      if (this.env.EMAIL_VERIFIER_DNS_FIXTURE) return done('open', null, null, null);
      const found = await Promise.all(PORT_TEST_DOMAINS.map((d) => this.mailHosts(d).then((m) => m.hosts[0] ?? null)));
      hosts = found.filter((h): h is string => !!h);
    }
    const seen: { refused: SmtpReach | null; failure: string | null } = { refused: null, failure: null };
    // All at once: one answer is enough, and a blocked port then costs one time-out, not three.
    const tries = hosts.map(async (host) => {
      const address = await this.addressOf(host, true);
      if (!address) throw new Error(`${host}: no address`);
      const canary = `sf-port-test-${randomBytes(4).toString('hex')}@${host.split('.').slice(-2).join('.')}`;
      const probe = await smtpProbe({ host, address, port: this.env.EMAIL_VERIFIER_SMTP_PORT, helo: this.helo, from: this.mailFrom, rcpts: [canary], timeoutMs: TIMEOUT_MS, connectTimeoutMs: CONNECT_TIMEOUT_MS });
      if (probe.connected && !probe.sessionReply) return done('open', host, null, null);
      if (probe.sessionReply) {
        seen.refused = done('refused', host, `${probe.sessionReply.code} ${probe.sessionReply.text}`, null);
        throw new Error('refused');
      }
      seen.failure = probe.failure;
      throw new Error(probe.failure ?? 'no answer');
    });
    try {
      return await Promise.any(tries);
    } catch {
      return seen.refused ?? done('blocked', hosts[0] ?? null, null, hosts.length ? seen.failure : 'DNS did not answer for the test mail servers');
    }
  }

  /** Checks addresses that share one domain, with one look-up and as few mail-server conversations as possible. */
  async checkDomain(domain: string, emails: string[]): Promise<Map<string, CheckOutcome>> {
    const out = new Map<string, CheckOutcome>();
    const base = (email: string): Omit<CheckOutcome, 'status' | 'reason'> => {
      const local = splitAddress(email)?.local ?? '';
      return { mx: null, smtpCode: null, smtpMessage: null, role: isRoleAddress(local), disposable: isDisposableDomain(domain), free: isFreeMailbox(email), retry: false };
    };
    const set = (email: string, status: EmailStatus, reason: EmailCheckReason, extra: Partial<CheckOutcome> = {}) => out.set(email, { ...base(email), status, reason, ...extra });

    const todo: string[] = [];
    for (const email of new Set(emails)) {
      if (!validSyntax(email) || splitAddress(email)?.domain !== domain) set(email, 'invalid', 'syntax');
      else todo.push(email);
    }
    if (!todo.length) return out;
    if (isDisposableDomain(domain)) {
      for (const e of todo) set(e, 'risky', 'disposable');
      return out;
    }

    const mail = await this.mailHosts(domain);
    if (mail.exists === false) {
      for (const e of todo) set(e, 'invalid', 'no_domain');
      return out;
    }
    if (mail.exists === null) {
      for (const e of todo) set(e, 'unknown', 'smtp_temporary', { retry: true });
      return out;
    }
    if (!mail.hosts.length) {
      for (const e of todo) set(e, 'invalid', 'no_mail_server');
      return out;
    }
    const mx = mail.hosts[0]!;
    if (!this.smtpEnabled) {
      for (const e of todo) set(e, 'unknown', 'smtp_off', { mx });
      return out;
    }
    // This server cannot reach any mail server: say so now instead of waiting for this one to time out.
    const reach = await this.smtpReach();
    if (reach.state === 'blocked') {
      for (const e of todo) set(e, 'unknown', 'smtp_blocked', { mx });
      return out;
    }

    // A made-up mailbox nobody has: if the server says yes to it, it says yes to everything (accept-all domain).
    const canary = `sf-check-${randomBytes(6).toString('hex')}@${domain}`;
    const chunks: string[][] = [];
    for (let i = 0; i < todo.length; i += PER_SESSION) chunks.push(todo.slice(i, i + PER_SESSION));
    // The first conversation also asks about the made-up address; the rest run alongside, a few at a time.
    const first = await this.probeHosts(mail.hosts, [canary, ...chunks[0]!]);
    const c = first.probe?.rcpt.get(canary);
    const catchAll: boolean | null = !c ? null : c.code >= 200 && c.code < 300 ? true : c.code >= 500 && !refusalIsPolicy(c.text) ? false : null;
    for (const email of chunks[0]!) this.interpret(email, first.probe, first.host ?? mx, catchAll, set);
    const rest = chunks.slice(1);
    const work = async () => {
      for (let chunk = rest.shift(); chunk; chunk = rest.shift()) {
        const { probe, host } = await this.probeHosts(mail.hosts, chunk);
        for (const email of chunk) this.interpret(email, probe, host ?? mx, catchAll, set);
      }
    };
    await Promise.all(Array.from({ length: Math.min(PARALLEL_SESSIONS, rest.length) }, work));
    return out;
  }

  private async probeHosts(hosts: string[], rcpts: string[]): Promise<{ probe: ProbeResult | null; host: string | null }> {
    let last: { probe: ProbeResult | null; host: string | null } = { probe: null, host: null };
    for (const host of hosts.slice(0, MAX_HOSTS)) {
      const address = await this.addressOf(host);
      if (!address) continue;
      const probe = await smtpProbe({ host, address, port: this.env.EMAIL_VERIFIER_SMTP_PORT, helo: this.helo, from: this.mailFrom, rcpts, timeoutMs: TIMEOUT_MS, connectTimeoutMs: CONNECT_TIMEOUT_MS });
      last = { probe, host };
      if (probe.connected) return last;
    }
    return last;
  }

  private interpret(
    email: string,
    probe: ProbeResult | null,
    mx: string,
    catchAll: boolean | null,
    set: (email: string, status: EmailStatus, reason: EmailCheckReason, extra?: Partial<CheckOutcome>) => void,
  ): void {
    const smtp = (r: SmtpReply | null) => ({ mx, smtpCode: r?.code ?? null, smtpMessage: r?.text ?? null });
    if (!probe || !probe.connected) {
      const r = probe?.sessionReply ?? null;
      // A server that answered but refused us is reachable; one that never answered is behind a closed port 25.
      if (r) return set(email, 'unknown', r.code >= 400 && r.code < 500 ? 'smtp_temporary' : 'smtp_refused', { ...smtp(r), retry: r.code < 500 });
      return set(email, 'unknown', 'smtp_unreachable', smtp(null));
    }
    if (probe.sessionReply) {
      const r = probe.sessionReply;
      return set(email, 'unknown', r.code < 500 ? 'smtp_temporary' : 'smtp_refused', { ...smtp(r), retry: r.code < 500 });
    }
    const r = probe.rcpt.get(email) ?? null;
    if (!r) return set(email, 'unknown', 'smtp_temporary', { ...smtp(null), retry: true });
    const text = r.text;
    if (r.code >= 200 && r.code < 300) {
      if (catchAll === false) return set(email, 'valid', 'mailbox_ok', smtp(r));
      if (catchAll === true) return set(email, 'catch_all', 'accept_all', smtp(r));
      return set(email, 'unknown', 'smtp_temporary', { ...smtp(r), retry: true });
    }
    const full = /\b(full|quota|over ?quota|insufficient (storage|space)|mailbox size)\b/i.test(text);
    if (full) return set(email, 'risky', 'mailbox_full', smtp(r));
    if (r.code >= 400 && r.code < 500) return set(email, 'unknown', 'smtp_temporary', { ...smtp(r), retry: true });
    if (/\b(disabled|inactive|suspended|deactivated|no longer (active|in use))\b/i.test(text)) return set(email, 'invalid', 'mailbox_disabled', smtp(r));
    if (refusalIsPolicy(text)) return set(email, 'unknown', 'smtp_refused', smtp(r));
    // 550, 551, 553 and friends without a policy reason: the mailbox does not exist.
    return set(email, 'invalid', 'mailbox_missing', smtp(r));
  }
}
