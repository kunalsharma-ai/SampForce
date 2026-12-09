import { Injectable, Logger } from '@nestjs/common';
import type { Prisma, TenantTx } from '@dealflow/database';
import {
  type EmailCheckReason,
  type EmailHolder,
  type EmailLookupResult,
  type EmailPattern,
  type EmailServerCheck,
  type EmailStatus,
  type EmailStatusInfo,
  type EmailVerifierCounts,
  type EmailVerifierPage,
  type EmailVerifierQuery,
  type EmailVerifierRow,
  type EmailVerifyInput,
  type EmailVerifyQueued,
  EMAIL_CHECK_REASON_LABELS,
  EMAIL_STATE_NAMES,
  type EmailVerifierExportQuery,
  type EmailVerifierFilter,
  isDomainOnly,
  isVerifierStatus,
} from '@dealflow/types';
import { AuditService } from '../audit/audit.service';
import { featureNotIncluded, hasFeature } from '../billing/entitlements';
import { type ExportFile, toWorkbook } from '../crm/company-export.service';
import { MAX_EXPORT_ROWS } from '../crm/import-export.service';
import type { AuthContext, RequestMeta } from '../common/auth-context';
import { PrismaService } from '../common/prisma.service';
import { claimDue, errorMessage, scan } from '../worker/queue';
import { canSeeDetails, companyScope, contactScope, leadScope, visibility } from '../crm/visibility';
import { type CheckOutcome, EmailChecker } from './email-checker';
import { isDisposableDomain, isFreeMailbox, isRoleAddress, splitAddress } from './rules';

/** Records read when listing a workspace's addresses; far above any real workspace. */
const SCAN_LIMIT = 100_000;
/** Addresses claimed per pass. */
const BATCH = 300;
/** Domains checked at the same time (each domain's own addresses share its look-ups and conversations). */
const PARALLEL_DOMAINS = 12;
/** How long a claimed address is held before another worker may take it. */
const LEASE_MS = 5 * 60_000;
/** A temporary answer (greylisting) is tried again after this long, once. Greylisting usually lifts within minutes. */
const RETRY_MS = 4 * 60_000;
const MAX_ATTEMPTS = 2;
/** How often the worker looks for addresses that entered the CRM since its last look. */
const DISCOVER_EVERY_MS = 10_000;
/** Looks back a little further than the last look, so a record saved during it is not missed. */
const DISCOVER_OVERLAP_MS = 2 * 60_000;

type CheckRow = Prisma.EmailCheckGetPayload<object>;

const norm = (email: string | null | undefined): string | null => {
  const e = (email ?? '').trim().toLowerCase();
  return e && e.includes('@') ? e : null;
};
const domainOf = (email: string) => splitAddress(email)?.domain ?? '';
/** Not deleted. Records written without the field (some imports and look-ups) have no deletedAt at all. */
const LIVE = { AND: [{ OR: [{ deletedAt: null }, { deletedAt: { isSet: false } }] }] };

/** Addresses kept in a JSON list of contact points: [{ value, label?, primary }]. */
function pointValues(json: unknown): string[] {
  return Array.isArray(json) ? json.map((p) => norm((p as { value?: string })?.value)).filter((v): v is string => !!v) : [];
}

function info(row: CheckRow | undefined, fallback: string | null | undefined, email: string): EmailStatusInfo {
  const status = row?.status ?? (isVerifierStatus(fallback) ? fallback : null);
  return {
    status: isVerifierStatus(status) ? status : null,
    reason: (row?.reason as EmailCheckReason | null) ?? (status === 'bounced' ? 'bounced' : null),
    checkedAt: row?.checkedAt?.toISOString() ?? null,
    // Waiting or being checked now. An address waiting to be asked again after greylisting keeps its last answer.
    queued: !!row?.queuedAt && row.attempts === 0,
    guessed: row?.guessed ?? false,
    guessPattern: (row?.guessPattern as EmailPattern | null) ?? null,
    guessFrom: row?.guessFrom ?? null,
    role: row?.role ?? isRoleAddress(splitAddress(email)?.local ?? ''),
    disposable: row?.disposable ?? isDisposableDomain(domainOf(email)),
    free: row?.free ?? isFreeMailbox(email),
  };
}

/**
 * The Email Verifier (ADR 0110). Every address on the contacts, companies and inbound leads a person can see is
 * listed with its last check; checks run in the background worker (a few domains at a time, one conversation per
 * domain) or straight away for one address. The result is kept once per address and copied to the contacts' and
 * leads' email status, so every page shows the same state.
 */
@Injectable()
export class EmailVerifierService {
  private readonly log = new Logger(EmailVerifierService.name);
  private inFlight: Promise<unknown> | null = null;
  /** Per workspace: when the worker last looked for new addresses. Empty after a restart, so the first look reads all. */
  private readonly discoveredAt = new Map<string, Date>();
  private lastDiscovery = 0;
  private draining = false;
  private drainAgain = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly checker: EmailChecker,
    private readonly audit: AuditService,
  ) {}

  /** New addresses are queued by themselves (EMAIL_VERIFIER_AUTO, on by default). */
  get autoEnabled(): boolean {
    return this.checker.autoEnabled;
  }

  /** Every address the person can see in the CRM, with where it is kept, and the contacts' own status as a fallback. */
  private async holders(tx: TenantTx, auth: AuthContext): Promise<Map<string, { holders: EmailHolder[]; fallback: string | null }>> {
    const v = await visibility(tx, auth);
    const [contacts, companies, leads] = await Promise.all([
      tx.contact.findMany({
        where: { tenantId: auth.tenantId, ...LIVE, ...contactScope(v) },
        select: { id: true, firstName: true, lastName: true, email: true, emails: true, emailStatus: true, ownerId: true, companyId: true, jobTitle: true, phone: true },
        take: SCAN_LIMIT,
      }),
      tx.company.findMany({
        where: { tenantId: auth.tenantId, ...LIVE, ...companyScope(v) },
        select: { id: true, name: true, primaryEmail: true, emails: true, ownerId: true, primaryPhone: true },
        take: SCAN_LIMIT,
      }),
      tx.lead.findMany({
        where: { tenantId: auth.tenantId, ...LIVE, ...leadScope(v) },
        select: { id: true, fullName: true, email: true, emailStatus: true, ownerId: true, companyName: true, jobTitle: true, phone: true },
        take: SCAN_LIMIT,
      }),
    ]);
    const companyNames = new Map(companies.map((c) => [c.id, c.name]));
    const missing = [...new Set(contacts.map((c) => c.companyId).filter((id): id is string => !!id && !companyNames.has(id)))];
    if (missing.length) {
      for (const c of await tx.company.findMany({ where: { tenantId: auth.tenantId, id: { in: missing } }, select: { id: true, name: true } })) companyNames.set(c.id, c.name);
    }
    const out = new Map<string, { holders: EmailHolder[]; fallback: string | null }>();
    const add = (email: string | null, holder: EmailHolder, fallback: string | null = null) => {
      if (!email) return;
      const entry = out.get(email) ?? { holders: [], fallback: null };
      if (!entry.holders.some((h) => h.type === holder.type && h.id === holder.id)) entry.holders.push(holder);
      if (fallback && !entry.fallback) entry.fallback = fallback;
      out.set(email, entry);
    };
    for (const c of contacts) {
      if (!canSeeDetails(v, c.ownerId)) continue;
      const holder: EmailHolder = { type: 'contact', id: c.id, name: [c.firstName, c.lastName].filter(Boolean).join(' '), companyId: c.companyId, companyName: c.companyId ? (companyNames.get(c.companyId) ?? null) : null, jobTitle: c.jobTitle, phone: c.phone };
      const primary = norm(c.email);
      add(primary, holder, c.emailStatus);
      for (const e of pointValues(c.emails)) if (e !== primary) add(e, holder);
    }
    for (const c of companies) {
      if (!canSeeDetails(v, c.ownerId)) continue;
      const holder: EmailHolder = { type: 'company', id: c.id, name: c.name, companyId: c.id, companyName: c.name, phone: c.primaryPhone };
      add(norm(c.primaryEmail), holder);
      for (const e of pointValues(c.emails)) add(e, holder);
    }
    // Branch offices of the companies above: their address belongs to the company.
    const visibleCompanies = companies.filter((c) => canSeeDetails(v, c.ownerId)).map((c) => c.id);
    for (let i = 0; i < visibleCompanies.length; i += 1000) {
      const branches = await tx.companyBranch.findMany({ where: { tenantId: auth.tenantId, companyId: { in: visibleCompanies.slice(i, i + 1000) } }, select: { companyId: true, name: true, email: true } });
      for (const b of branches) {
        const company = companyNames.get(b.companyId) ?? '';
        add(norm(b.email), { type: 'company', id: b.companyId, name: company ? `${company} · ${b.name}` : b.name, companyId: b.companyId, companyName: company || null });
      }
    }
    for (const l of leads) {
      if (!canSeeDetails(v, l.ownerId)) continue;
      add(norm(l.email), { type: 'lead', id: l.id, name: l.fullName, companyId: null, companyName: l.companyName, jobTitle: l.jobTitle, phone: l.phone }, l.emailStatus);
    }
    return out;
  }

  /** Where one address is kept, among the records the person can see (the Edit address action, ADR 0125). */
  async holdersOf(auth: AuthContext, email: string): Promise<EmailHolder[]> {
    const e = norm(email);
    if (!e) return [];
    return this.prisma.run(auth, async (tx) => (await this.holders(tx, auth)).get(e)?.holders ?? []);
  }

  /** Whether this server can ask mail servers about mailboxes (outgoing port 25), tested now when `fresh`. */
  async serverCheck(fresh: boolean): Promise<EmailServerCheck> {
    const r = await this.checker.smtpReach(fresh);
    const heloLooksWrong = /(^|\.)localhost$|\.local$|\.test$|^[\d.]+$/i.test(r.helo);
    if (fresh && r.state === 'open') {
      // The port works now: addresses that could not be checked before are checked again by themselves.
      await scan(() => this.prisma.emailCheck.updateMany({ where: { reason: 'smtp_blocked', queuedAt: null }, data: { queuedAt: new Date(), nextRunAt: new Date(), attempts: 0 } }))
        .then((u) => {
          if (u.count) this.kick();
        })
        .catch(() => null);
    }
    return { ...r, heloLooksWrong };
  }

  private async checksFor(tx: TenantTx, tenantId: string, emails: string[] | null): Promise<Map<string, CheckRow>> {
    const rows: CheckRow[] = [];
    if (emails === null) rows.push(...(await tx.emailCheck.findMany({ where: { tenantId } })));
    else for (let i = 0; i < emails.length; i += 1000) rows.push(...(await tx.emailCheck.findMany({ where: { tenantId, email: { in: emails.slice(i, i + 1000) } } })));
    return new Map(rows.map((r) => [r.email, r]));
  }

  /** Every address the person can see with its state, the counts by state, and the rows the filters keep. */
  private async filtered(tx: TenantTx, auth: AuthContext, q: EmailVerifierExportQuery): Promise<{ shown: EmailVerifierRow[]; counts: EmailVerifierCounts; unreachable: number }> {
    const held = await this.holders(tx, auth);
    const checks = await this.checksFor(tx, auth.tenantId, null);
    const all: EmailVerifierRow[] = [...held.entries()].map(([email, h]) => {
      const row = checks.get(email);
      return { ...info(row, h.fallback, email), email, domain: domainOf(email), holders: h.holders, mx: row?.mx ?? null, smtpCode: row?.smtpCode ?? null, smtpMessage: row?.smtpMessage ?? null };
    });
    const counts: EmailVerifierCounts = { all: all.length, valid: 0, invalid: 0, catch_all: 0, unknown: 0, risky: 0, bounced: 0, needs_verification: 0, domain_ok: 0, unchecked: 0, queued: 0, guessed: 0 };
    let unreachable = 0;
    for (const r of all) {
      if (isDomainOnly(r)) counts.domain_ok += 1;
      else if (r.status) counts[r.status] += 1;
      else counts.unchecked += 1;
      if (r.queued) counts.queued += 1;
      if (r.guessed) counts.guessed += 1;
      if (r.reason === 'smtp_unreachable' || r.reason === 'smtp_blocked') unreachable += 1;
    }
    const needle = q.search?.toLowerCase();
    const shown = all
      .filter((r) => !q.status || (q.status === 'unchecked' ? !r.status : q.status === 'domain_ok' ? isDomainOnly(r) : r.status === q.status && !isDomainOnly(r)))
      .filter((r) => !q.source || r.holders.some((h) => h.type === q.source))
      .filter((r) => q.guessed === undefined || r.guessed === (q.guessed === 'true'))
      .filter((r) => !needle || r.email.includes(needle) || r.holders.some((h) => h.name.toLowerCase().includes(needle) || h.companyName?.toLowerCase().includes(needle)))
      .sort((a, b) => a.domain.localeCompare(b.domain) || a.email.localeCompare(b.email));
    return { shown, counts, unreachable };
  }

  async list(auth: AuthContext, q: EmailVerifierQuery): Promise<EmailVerifierPage> {
    return this.prisma.run(auth, async (tx) => {
      const { shown, counts, unreachable } = await this.filtered(tx, auth, q);
      const start = (q.page - 1) * q.pageSize;
      return { rows: shown.slice(start, start + q.pageSize), total: shown.length, page: q.page, pageSize: q.pageSize, counts, smtp: { enabled: this.checker.smtpEnabled, unreachable } };
    });
  }

  /**
   * The list as an Excel workbook (ADR 0125): one row per address and record that keeps it, with the person's name,
   * designation, company and phone, plus a Summary sheet with the count of each status.
   */
  async exportXlsx(auth: AuthContext, q: EmailVerifierExportQuery, meta: RequestMeta): Promise<ExportFile> {
    return this.prisma.run(auth, async (tx) => {
      if (!(await hasFeature(tx, auth.tenantId, 'excel_export'))) throw featureNotIncluded('excel_export');
      const { shown, counts } = await this.filtered(tx, auth, q);
      const KIND: Record<EmailHolder['type'], string> = { contact: 'Employee', company: 'Company', lead: 'Inbound contact' };
      const stateOf = (r: EmailVerifierRow) => (r.queued ? 'queued' : isDomainOnly(r) ? 'domain_ok' : (r.status ?? 'unchecked'));
      const rows: unknown[][] = [];
      for (const r of shown) {
        const base = [
          r.email, EMAIL_STATE_NAMES[stateOf(r)], r.reason ? EMAIL_CHECK_REASON_LABELS[r.reason] : null,
        ];
        const tail = [
          r.checkedAt ? new Date(r.checkedAt) : null, r.domain, r.mx, r.smtpCode ? `${r.smtpCode} ${r.smtpMessage ?? ''}`.trim().slice(0, 300) : null,
          r.role ? 'Yes' : 'No', r.free ? 'Yes' : 'No', r.guessed ? 'Yes' : 'No',
        ];
        const holders = r.holders.length ? r.holders : [null];
        for (const h of holders) rows.push([...base, h?.name ?? null, h ? KIND[h.type] : null, h?.jobTitle ?? null, h?.companyName ?? null, h?.phone ?? null, ...tail]);
        if (rows.length >= MAX_EXPORT_ROWS) break;
      }
      const headers = ['Email', 'Status', 'What it means', 'Name', 'Kept on', 'Designation', 'Company', 'Phone', 'Checked at', 'Domain', 'Mail server', 'Mail server reply', 'Shared mailbox', 'Free email provider', 'Built from a pattern'];
      const order: (keyof EmailVerifierCounts)[] = ['valid', 'invalid', 'bounced', 'catch_all', 'domain_ok', 'risky', 'unknown', 'needs_verification', 'unchecked'];
      const summary = { name: 'Summary', headers: ['Status', 'Addresses'], rows: [...order.map((k) => [EMAIL_STATE_NAMES[k as EmailVerifierFilter], counts[k]]), ['All addresses', counts.all], ['Exported on', new Date()]] };
      const label = q.status ? EMAIL_STATE_NAMES[q.status] : 'All';
      await this.audit.record(tx, {
        tenantId: auth.tenantId, actorUserId: auth.userId, action: 'data.exported', entityType: 'email_addresses',
        metadata: { format: 'xlsx', status: q.status ?? 'all', rows: rows.length, filtered: !!(q.status || q.source || q.search || q.guessed) }, meta,
      });
      const day = new Date().toISOString().slice(0, 10);
      const filename = `sampforce-emails-${label.toLowerCase().replace(/[^a-z]+/g, '-')}-${day}.xlsx`;
      const data = await toWorkbook([{ name: `${label} emails`, headers, rows }, summary]);
      return { data, rows: rows.length, contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', extension: 'xlsx', filename };
    });
  }

  /** The status of each address asked for, for the icons shown next to addresses everywhere. */
  async lookup(auth: AuthContext, emails: string[]): Promise<EmailLookupResult> {
    const wanted = [...new Set(emails.map(norm).filter((e): e is string => !!e))];
    return this.prisma.run(auth, async (tx) => {
      const checks = await this.checksFor(tx, auth.tenantId, wanted);
      const without = wanted.filter((e) => !checks.has(e));
      const fallback = new Map<string, string>();
      if (without.length) {
        const [contacts, leads] = await Promise.all([
          tx.contact.findMany({ where: { tenantId: auth.tenantId, ...LIVE, email: { in: without } }, select: { email: true, emailStatus: true } }),
          tx.lead.findMany({ where: { tenantId: auth.tenantId, ...LIVE, email: { in: without } }, select: { email: true, emailStatus: true } }),
        ]);
        for (const r of [...contacts, ...leads]) if (r.email && r.emailStatus && !fallback.has(r.email.toLowerCase())) fallback.set(r.email.toLowerCase(), r.emailStatus);
      }
      const result: EmailLookupResult = Object.fromEntries(wanted.map((e) => [e, info(checks.get(e), fallback.get(e), e)]));
      if (this.checker.autoEnabled && without.length) {
        // An address shown on a page that has never been checked is queued now (it is in the CRM, or the worker's
        // next look would find it), so its icon turns to Checking at once and then to the result.
        const inCrm = await this.inCrm(tx, auth.tenantId, without.filter((e) => fallback.get(e) !== 'bounced'));
        if (inCrm.length) {
          const queued = await this.prisma.run(auth, (t) => this.queueNew(t, auth.tenantId, inCrm, auth.userId)).catch(() => []);
          for (const e of queued) result[e] = { ...result[e]!, queued: true };
          if (queued.length) this.kick();
        }
      }
      return result;
    });
  }

  /** The addresses of `emails` kept on a live contact, company, branch or inbound lead of the workspace. */
  private async inCrm(tx: TenantTx, tenantId: string, emails: string[]): Promise<string[]> {
    if (!emails.length) return [];
    const ci = { in: emails, mode: 'insensitive' as const };
    const [contacts, companies, branches, leads] = await Promise.all([
      tx.contact.findMany({ where: { tenantId, ...LIVE, email: ci }, select: { email: true } }),
      tx.company.findMany({ where: { tenantId, ...LIVE, primaryEmail: ci }, select: { primaryEmail: true } }),
      tx.companyBranch.findMany({ where: { tenantId, email: ci }, select: { email: true } }),
      tx.lead.findMany({ where: { tenantId, ...LIVE, email: ci }, select: { email: true } }),
    ]);
    const found = new Set([...contacts.map((c) => c.email), ...companies.map((c) => c.primaryEmail), ...branches.map((b) => b.email), ...leads.map((l) => l.email)].map(norm));
    return emails.filter((e) => found.has(e));
  }

  /**
   * Queues addresses that have never been seen by the verifier; addresses it already knows keep their status.
   * Returns the addresses queued.
   */
  private async queueNew(tx: TenantTx, tenantId: string, emails: string[], requestedById: string | null = null): Promise<string[]> {
    const wanted = [...new Set(emails.map(norm).filter((e): e is string => !!e && !!splitAddress(e)))];
    if (!wanted.length) return [];
    const existing = await this.checksFor(tx, tenantId, wanted);
    const fresh = wanted.filter((e) => !existing.has(e));
    const now = new Date();
    for (let i = 0; i < fresh.length; i += 1000) {
      await tx.emailCheck.createMany({
        data: fresh.slice(i, i + 1000).map((email) => ({
          tenantId, email, domain: domainOf(email), queuedAt: now, nextRunAt: now, requestedById,
          role: isRoleAddress(splitAddress(email)?.local ?? ''), disposable: isDisposableDomain(domainOf(email)), free: isFreeMailbox(email),
        })),
      });
    }
    return fresh;
  }

  /**
   * Worker: finds addresses that entered the CRM since the last look (typed, edited, imported, found by company
   * auto-fill or Find people, built from a pattern, sent through the API) and queues the new ones. It watches the
   * stored records rather than each way in, so every way in is covered, including ones added later.
   */
  async discover(now = new Date(), force = false): Promise<number> {
    if (!this.checker.autoEnabled) return 0;
    if (!force && now.getTime() - this.lastDiscovery < DISCOVER_EVERY_MS) return 0;
    this.lastDiscovery = now.getTime();
    const tenants = await this.prisma.run({ workerScan: true }, (tx) => tx.tenant.findMany({ where: { ...LIVE }, select: { id: true } }));
    let queued = 0;
    for (const { id } of tenants) {
      try {
        queued += await this.discoverIn(id, now);
      } catch (err) {
        // Another worker may have queued the same address in the same moment; the next look tries again.
        this.log.warn(`Looking for new addresses in ${id} failed: ${errorMessage(err)}`);
      }
    }
    return queued;
  }

  private async discoverIn(tenantId: string, now: Date): Promise<number> {
    const since = this.discoveredAt.get(tenantId);
    const changed = since ? { updatedAt: { gte: new Date(since.getTime() - DISCOVER_OVERLAP_MS) } } : {};
    const queued = await this.prisma.run({ tenantId }, async (tx) => {
      const [contacts, companies, branches, leads] = await Promise.all([
        tx.contact.findMany({ where: { tenantId, ...LIVE, ...changed }, select: { email: true, emails: true, emailStatus: true }, take: SCAN_LIMIT }),
        tx.company.findMany({ where: { tenantId, ...LIVE, ...changed }, select: { primaryEmail: true, emails: true }, take: SCAN_LIMIT }),
        tx.companyBranch.findMany({ where: { tenantId, ...changed }, select: { email: true }, take: SCAN_LIMIT }),
        tx.lead.findMany({ where: { tenantId, ...LIVE, ...changed }, select: { email: true, emailStatus: true }, take: SCAN_LIMIT }),
      ]);
      const found = new Set<string>();
      const add = (e: string | null) => e && found.add(e);
      // An address a sequence already saw bounce keeps that status until someone checks it on purpose.
      for (const c of contacts) {
        if (c.emailStatus !== 'bounced') add(norm(c.email));
        for (const e of pointValues(c.emails)) add(e);
      }
      for (const c of companies) {
        add(norm(c.primaryEmail));
        for (const e of pointValues(c.emails)) add(e);
      }
      for (const b of branches) add(norm(b.email));
      for (const l of leads) if (l.emailStatus !== 'bounced') add(norm(l.email));
      return (await this.queueNew(tx, tenantId, [...found])).length;
    });
    this.discoveredAt.set(tenantId, now);
    return queued;
  }

  /** Queues addresses the person can see for the background worker. Addresses outside their CRM are left out. */
  async queue(auth: AuthContext, input: EmailVerifyInput): Promise<EmailVerifyQueued> {
    const emails = await this.prisma.run(auth, async (tx) => {
      const held = await this.holders(tx, auth);
      if (input.emails) return [...new Set(input.emails.map(norm).filter((e): e is string => !!e && held.has(e)))];
      const checks = await this.checksFor(tx, auth.tenantId, null);
      return [...held.entries()]
        .filter(([email, h]) => {
          const status = checks.get(email)?.status ?? (isVerifierStatus(h.fallback) ? h.fallback : null);
          if (input.scope === 'unchecked') return !status && !checks.get(email)?.queuedAt;
          if (input.scope === 'retry') return status === 'unknown' || status === 'catch_all';
          return true;
        })
        .map(([email]) => email);
    });
    if (!emails.length) return { queued: 0 };
    await this.prisma.run(auth, (tx) => this.enqueue(tx, auth, emails));
    this.kick();
    return { queued: emails.length };
  }

  /** Marks addresses as waiting for the worker, creating their documents when needed. */
  async enqueue(tx: TenantTx, auth: AuthContext, emails: string[], guess?: { pattern: EmailPattern; from: string | null }): Promise<void> {
    const now = new Date();
    const existing = await this.checksFor(tx, auth.tenantId, emails);
    const fresh = emails.filter((e) => !existing.has(e));
    if (fresh.length) {
      await tx.emailCheck.createMany({
        data: fresh.map((email) => ({
          tenantId: auth.tenantId, email, domain: domainOf(email), queuedAt: now, nextRunAt: now, requestedById: auth.userId,
          role: isRoleAddress(splitAddress(email)?.local ?? ''), disposable: isDisposableDomain(domainOf(email)), free: isFreeMailbox(email),
          ...(guess ? { guessed: true, guessPattern: guess.pattern, guessFrom: guess.from } : {}),
        })),
      });
    }
    const old = emails.filter((e) => existing.has(e));
    for (let i = 0; i < old.length; i += 1000) {
      await tx.emailCheck.updateMany({
        where: { tenantId: auth.tenantId, email: { in: old.slice(i, i + 1000) } },
        data: { queuedAt: now, nextRunAt: now, attempts: 0, requestedById: auth.userId, ...(guess ? { guessed: true, guessPattern: guess.pattern, guessFrom: guess.from } : {}) },
      });
    }
    // Checked within seconds, once the caller's transaction is saved.
    this.kick(400);
  }

  /** Records that the pattern builder made these addresses, without queuing them. */
  async markGuessed(tx: TenantTx, auth: AuthContext, emails: string[], guess: { pattern: EmailPattern; from: string | null }): Promise<void> {
    const existing = await this.checksFor(tx, auth.tenantId, emails);
    const fresh = emails.filter((e) => !existing.has(e));
    if (fresh.length) {
      await tx.emailCheck.createMany({
        data: fresh.map((email) => ({ tenantId: auth.tenantId, email, domain: domainOf(email), guessed: true, guessPattern: guess.pattern, guessFrom: guess.from, free: isFreeMailbox(email), role: isRoleAddress(splitAddress(email)?.local ?? '') })),
      });
    }
    const old = emails.filter((e) => existing.has(e));
    if (old.length) await tx.emailCheck.updateMany({ where: { tenantId: auth.tenantId, email: { in: old } }, data: { guessed: true, guessPattern: guess.pattern, guessFrom: guess.from } });
  }

  /** Checks one address now (the Verify button on one row, or an address typed into the verifier). */
  async checkNow(auth: AuthContext, raw: string): Promise<EmailVerifierRow> {
    const email = norm(raw) ?? raw.trim().toLowerCase();
    const domain = domainOf(email);
    const outcome = (await this.checker.checkDomain(domain, [email])).get(email)!;
    await this.prisma.run(auth, async (tx) => {
      const existing = await tx.emailCheck.findFirst({ where: { tenantId: auth.tenantId, email } });
      if (!existing) await tx.emailCheck.create({ data: { tenantId: auth.tenantId, email, domain, requestedById: auth.userId } });
      await this.save(tx, auth.tenantId, email, outcome, 1, true);
    });
    const [row] = (await this.lookupRows(auth, [email])) ?? [];
    return row!;
  }

  /**
   * Checks several addresses now, one conversation per domain (the browser extension's Check emails button, ADR 0120).
   * Answers each address's new state.
   */
  async checkMany(auth: AuthContext, raw: string[]): Promise<EmailLookupResult> {
    const emails = [...new Set(raw.map(norm).filter((e): e is string => !!e && !!splitAddress(e)))];
    const byDomain = new Map<string, string[]>();
    for (const e of emails) byDomain.set(domainOf(e), [...(byDomain.get(domainOf(e)) ?? []), e]);
    for (const [domain, list] of byDomain) {
      const outcomes = await this.checker.checkDomain(domain, list);
      await this.prisma.run(auth, async (tx) => {
        const existing = await this.checksFor(tx, auth.tenantId, list);
        const fresh = list.filter((e) => !existing.has(e));
        if (fresh.length) {
          await tx.emailCheck.createMany({
            data: fresh.map((email) => ({
              tenantId: auth.tenantId, email, domain, requestedById: auth.userId,
              role: isRoleAddress(splitAddress(email)?.local ?? ''), disposable: isDisposableDomain(domain), free: isFreeMailbox(email),
            })),
          });
        }
        for (const email of list) {
          const o = outcomes.get(email);
          if (o) await this.save(tx, auth.tenantId, email, o, 1, true);
        }
      });
    }
    return this.lookup(auth, emails);
  }

  private async lookupRows(auth: AuthContext, emails: string[]): Promise<EmailVerifierRow[]> {
    return this.prisma.run(auth, async (tx) => {
      const held = await this.holders(tx, auth);
      const checks = await this.checksFor(tx, auth.tenantId, emails);
      return emails.map((email) => {
        const row = checks.get(email);
        const h = held.get(email);
        return { ...info(row, h?.fallback, email), email, domain: domainOf(email), holders: h?.holders ?? [], mx: row?.mx ?? null, smtpCode: row?.smtpCode ?? null, smtpMessage: row?.smtpMessage ?? null };
      });
    });
  }

  /** Stores an outcome and copies the status to every contact and lead with the address. */
  private async save(tx: TenantTx, tenantId: string, email: string, o: CheckOutcome, attempts: number, final: boolean): Promise<void> {
    const again = o.retry && !final && attempts < MAX_ATTEMPTS;
    await tx.emailCheck.updateMany({
      where: { tenantId, email },
      data: {
        status: o.status, reason: o.reason, mx: o.mx, smtpCode: o.smtpCode, smtpMessage: o.smtpMessage, role: o.role, disposable: o.disposable, free: o.free,
        checkedAt: new Date(), attempts, queuedAt: again ? new Date() : null, nextRunAt: again ? new Date(Date.now() + RETRY_MS) : null,
      },
    });
    await this.mirror(tx, tenantId, email, o.status);
  }

  /**
   * Copies the verifier's known result to records just saved with these addresses (the extension checks an address
   * before the employee exists). Returns the addresses that had a result; the rest still need a check.
   */
  async copyKnownStatus(tx: TenantTx, tenantId: string, emails: string[]): Promise<string[]> {
    const checks = await this.checksFor(tx, tenantId, emails);
    const known: string[] = [];
    for (const email of emails) {
      const status = checks.get(email)?.status;
      if (!isVerifierStatus(status)) continue;
      await this.mirror(tx, tenantId, email, status);
      known.push(email);
    }
    return known;
  }

  private async mirror(tx: TenantTx, tenantId: string, email: string, status: EmailStatus): Promise<void> {
    await tx.contact.updateMany({ where: { tenantId, ...LIVE, email: { equals: email, mode: 'insensitive' } }, data: { emailStatus: status } });
    await tx.lead.updateMany({ where: { tenantId, ...LIVE, email: { equals: email, mode: 'insensitive' } }, data: { emailStatus: status } });
  }

  /** Worker: checks queued addresses, a few domains at a time. Returns how many were claimed. */
  async runDue(now = new Date(), wait = false): Promise<number> {
    if (this.inFlight) {
      if (wait) await this.inFlight;
      else return 0;
    }
    const claimed = await claimDue<{ id: string; tenantId: string; email: string; domain: string; attempts: number }>(this.prisma.emailCheck, {
      where: { queuedAt: { not: null }, nextRunAt: { lte: now } },
      lease: { nextRunAt: new Date(now.getTime() + LEASE_MS) },
      select: { tenantId: true, email: true, domain: true, attempts: true },
      orderBy: { nextRunAt: 'asc' },
      limit: BATCH,
    });
    if (!claimed.length) return 0;
    const groups = new Map<string, typeof claimed>();
    for (const c of claimed) groups.set(`${c.tenantId} ${c.domain}`, [...(groups.get(`${c.tenantId} ${c.domain}`) ?? []), c]);
    const queue = [...groups.values()];
    const work = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) await this.checkGroup(next);
    };
    const batch = Promise.all(Array.from({ length: Math.min(PARALLEL_DOMAINS, queue.length) }, work)).finally(() => {
      if (this.inFlight === batch) this.inFlight = null;
    });
    this.inFlight = batch;
    if (wait) await batch;
    return claimed.length;
  }

  /** Waits for checks still running (worker shutdown). */
  async settle(): Promise<void> {
    await this.inFlight;
  }

  /**
   * Starts checking queued addresses in this process straight away (ADR 0125), instead of waiting for the worker's
   * next pass: a new or edited address gets its answer within seconds. Claims are leased, so the worker and every API
   * instance can do this at the same time without checking an address twice. Runs after the caller's transaction.
   */
  kick(delayMs = 150): void {
    if (!this.checker.instant) return;
    if (this.draining) {
      this.drainAgain = true;
      return;
    }
    this.draining = true;
    setTimeout(() => {
      void (async () => {
        try {
          do {
            this.drainAgain = false;
            while ((await this.runDue(new Date(), true)) > 0);
          } while (this.drainAgain);
        } catch (err) {
          this.log.warn(`Checking queued addresses failed: ${errorMessage(err)}`);
        } finally {
          this.draining = false;
        }
      })();
    }, delayMs).unref?.();
  }

  private async checkGroup(group: { tenantId: string; email: string; domain: string; attempts: number }[]): Promise<void> {
    const { tenantId, domain } = group[0]!;
    try {
      const outcomes = await this.checker.checkDomain(domain, group.map((g) => g.email));
      await this.prisma.run({ tenantId }, async (tx) => {
        for (const g of group) await this.save(tx, tenantId, g.email, outcomes.get(g.email)!, g.attempts + 1, false);
      });
    } catch (err) {
      this.log.warn(`Email check for ${domain} failed: ${errorMessage(err)}`);
      // Try again after a while; give up (leaving the last status) after a few failures.
      await this.prisma
        .run({ tenantId }, async (tx) => {
          for (const g of group) {
            const last = g.attempts + 1 >= MAX_ATTEMPTS + 1;
            await tx.emailCheck.updateMany({ where: { tenantId, email: g.email }, data: { attempts: g.attempts + 1, queuedAt: last ? null : new Date(), nextRunAt: last ? null : new Date(Date.now() + RETRY_MS) } });
          }
        })
        .catch(() => null);
    }
  }
}
