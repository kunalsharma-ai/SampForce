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

const TIMEOUT_MS = 12_000;
/** Addresses asked about in one conversation; more go in a new one, so servers do not cut us off. */
const PER_SESSION = 20;
/** Mail servers tried per domain (lowest MX preference first). */
const MAX_HOSTS = 2;

/**
 * Rule-based email verification (ADR 0110): spelling, domain and mail server (DNS), throwaway and shared mailboxes,
 * then the domain's own mail server is asked about each mailbox (SMTP RCPT, nothing sent) together with a made-up
 * address, so domains that accept every address are reported as such and never as Valid.
 */
@Injectable()
export class EmailChecker {
  constructor(@Inject(API_ENV) private readonly env: ApiEnv) {}

  /** Addresses that enter the CRM are queued by themselves (EMAIL_VERIFIER_AUTO). */
  get autoEnabled(): boolean {
    return this.env.EMAIL_VERIFIER_AUTO;
  }

  get smtpEnabled(): boolean {
    return this.env.EMAIL_VERIFIER_SMTP;
  }

  private get helo(): string {
    if (this.env.EMAIL_VERIFIER_HELO) return this.env.EMAIL_VERIFIER_HELO;
    try {
      const host = new URL(this.env.PUBLIC_WEB_URL).hostname;
      return /^[\d.]+$|^localhost$/.test(host) ? 'sampforce.localhost' : host;
    } catch {
      return 'sampforce.localhost';
    }
  }

  private get mailFrom(): string {
    return this.env.EMAIL_VERIFIER_MAIL_FROM ?? `verify@${this.helo}`;
  }

  async mailHosts(domain: string): Promise<MailHosts> {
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
  private async addressOf(host: string): Promise<string | null> {
    if (this.env.EMAIL_VERIFIER_DNS_FIXTURE) return host;
    try {
      const all = await lookup(host, { all: true });
      const ok = all.find((a) => this.env.ALLOW_PRIVATE_NETWORK_TARGETS || !isPrivateAddress(a.address));
      return ok?.address ?? null;
    } catch {
      return null;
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

    // A made-up mailbox nobody has: if the server says yes to it, it says yes to everything (accept-all domain).
    const canary = `sf-check-${randomBytes(6).toString('hex')}@${domain}`;
    let catchAll: boolean | null = null;
    for (let i = 0; i < todo.length; i += PER_SESSION) {
      const chunk = todo.slice(i, i + PER_SESSION);
      const { probe, host } = await this.probeHosts(mail.hosts, i === 0 ? [canary, ...chunk] : chunk);
      if (i === 0) {
        const c = probe?.rcpt.get(canary);
        catchAll = !c ? null : c.code >= 200 && c.code < 300 ? true : c.code >= 500 && !refusalIsPolicy(c.text) ? false : null;
      }
      for (const email of chunk) this.interpret(email, probe, host ?? mx, catchAll, set);
    }
    return out;
  }

  private async probeHosts(hosts: string[], rcpts: string[]): Promise<{ probe: ProbeResult | null; host: string | null }> {
    let last: { probe: ProbeResult | null; host: string | null } = { probe: null, host: null };
    for (const host of hosts.slice(0, MAX_HOSTS)) {
      const address = await this.addressOf(host);
      if (!address) continue;
      const probe = await smtpProbe({ host, address, port: this.env.EMAIL_VERIFIER_SMTP_PORT, helo: this.helo, from: this.mailFrom, rcpts, timeoutMs: TIMEOUT_MS });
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
