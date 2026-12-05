import { ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import {
  buildLocalPart,
  companyNameKey,
  type DuplicateMatch,
  type EmailPattern,
  type ExtensionCompanyChoice,
  type ExtensionLinkedinAddInput,
  type ExtensionLinkedinAddResult,
  type ExtensionLinkedinCompanyInput,
  type ExtensionLinkedinPerson,
  type ExtensionLinkedinPrepareInput,
  type ExtensionLinkedinPrepareResult,
  type EmailLookupResult,
  linkedinCompanyUrl,
  linkedinKey,
  linkedinRoleSearches,
  type LinkedinTargets,
  matchTargets,
  linkedinProfileUrl,
  matchKeys,
  siteDomain,
  splitPersonName,
} from '@dealflow/types';
import type { TenantTx } from '@dealflow/database';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../common/auth-context';
import { PrismaService } from '../common/prisma.service';
import { notFound } from '../crm/crm-helpers';
import { CompaniesService } from '../crm/companies.service';
import { ContactsService } from '../crm/contacts.service';
import { contactMatches, DUPLICATE_COMPANY, DUPLICATE_EMPLOYEE } from '../crm/duplicate-guard';
import { companyScope, visibility } from '../crm/visibility';
import { EmailPatternsService } from '../email-verifier/email-patterns.service';
import { EmailVerifierService } from '../email-verifier/email-verifier.service';
import { LinkedinTargetsService } from './linkedin-targets.service';

const LIVE = { deletedAt: null };
type Existing = NonNullable<ExtensionLinkedinPerson['existing']>;

const short = (m: DuplicateMatch): Existing => ({ id: m.id, name: m.name, company: m.company, visible: m.visible });

/**
 * Adds people the person ticked on a LinkedIn page as employees of a company (ADR 0120). Employees are contacts, so
 * they show under the company's Employees / POCs and in Contacts at once. Every save goes through ContactsService, so
 * the organisation's duplicate rule (ADR 0118), the audit trail and the follow-up cadence apply as for any employee.
 * Emails are built from the company's email pattern (ADR 0110) and checked by the Email Verifier. No AI, no paid
 * provider, and nothing is read from LinkedIn by SampForce itself: the extension sends what the page showed.
 */
@Injectable()
export class LinkedinService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly companies: CompaniesService,
    private readonly contacts: ContactsService,
    private readonly patterns: EmailPatternsService,
    private readonly verifier: EmailVerifierService,
    private readonly targets: LinkedinTargetsService,
  ) {}

  private choice(c: { id: string; name: string; leadNumber: string | null; domain: string | null; website: string | null }, reasons: ExtensionCompanyChoice['reasons'] = []): ExtensionCompanyChoice {
    return { id: c.id, name: c.name, leadNumber: c.leadNumber, domain: siteDomain(c.domain) ?? siteDomain(c.website), reasons };
  }

  /** Companies the person can open that match the LinkedIn page: its LinkedIn link first, then website, then name. */
  private async suggest(tx: TenantTx, auth: AuthContext, page: ExtensionLinkedinPrepareInput['company']): Promise<ExtensionCompanyChoice[]> {
    const li = linkedinKey(linkedinCompanyUrl(page.linkedinUrl));
    const domain = siteDomain(page.website);
    const nameKey = companyNameKey(page.name);
    const keys = [...(li ? [`l:${li}`] : []), ...(domain && !domain.endsWith('linkedin.com') ? matchKeys({ websites: [domain] }) : [])];
    const or = [...(keys.length ? [{ matchKeys: { hasSome: keys } }] : []), ...(nameKey ? [{ nameKey }] : [])];
    if (!or.length) return [];
    const v = await visibility(tx, auth);
    const rows = await tx.company.findMany({
      where: { tenantId: auth.tenantId, ...LIVE, OR: or, ...companyScope(v) },
      select: { id: true, name: true, leadNumber: true, domain: true, website: true, nameKey: true, matchKeys: true },
      orderBy: { createdAt: 'asc' },
      take: 10,
    });
    const scored = rows.map((r) => {
      const reasons: ExtensionCompanyChoice['reasons'] = [];
      if (li && r.matchKeys.includes(`l:${li}`)) reasons.push('linkedin');
      if (keys.some((k) => k.startsWith('d:') && r.matchKeys.includes(k))) reasons.push('domain');
      if (nameKey && r.nameKey === nameKey) reasons.push('name');
      return this.choice(r, reasons);
    });
    const rank = (c: ExtensionCompanyChoice) => (c.reasons.includes('linkedin') ? 0 : c.reasons.includes('domain') ? 1 : 2);
    return scored.sort((a, b) => rank(a) - rank(b));
  }

  /** Company names containing the search, for picking the company by hand. */
  search(auth: AuthContext, q: string): Promise<ExtensionCompanyChoice[]> {
    return this.prisma.run(auth, async (tx) => {
      const v = await visibility(tx, auth);
      const rows = await tx.company.findMany({
        where: { tenantId: auth.tenantId, ...LIVE, ...companyScope(v), OR: [{ name: { contains: q, mode: 'insensitive' } }, { leadNumber: { equals: q.toUpperCase() } }, { domain: { contains: q.toLowerCase() } }] },
        select: { id: true, name: true, leadNumber: true, domain: true, website: true },
        orderBy: { name: 'asc' },
        take: 15,
      });
      return rows.map((r) => this.choice(r));
    });
  }

  /** Creates the company when it is not in SampForce yet (duplicate rule applies: an existing one is named instead). */
  async createCompany(auth: AuthContext, input: ExtensionLinkedinCompanyInput, meta: RequestMeta): Promise<ExtensionCompanyChoice> {
    if (!auth.permissions.includes('companies:write')) throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Your role cannot create companies.' });
    const li = linkedinCompanyUrl(input.linkedinUrl);
    const domain = siteDomain(input.website);
    const row = await this.companies.create(
      auth,
      {
        name: input.name,
        ...(domain && !domain.endsWith('linkedin.com') ? { domain, website: `https://${domain}` } : {}),
        ...(li ? { linkedinUrls: [{ value: li, primary: true }] } : {}),
      } as Parameters<CompaniesService['create']>[1],
      meta,
    );
    return { id: row.id, name: row.name, leadNumber: row.leadNumber ?? null, domain: siteDomain(row.domain) ?? siteDomain(row.website), reasons: [] };
  }

  async prepare(auth: AuthContext, input: ExtensionLinkedinPrepareInput): Promise<ExtensionLinkedinPrepareResult> {
    const { suggestions, company } = await this.prisma.run(auth, async (tx) => {
      const suggestions = await this.suggest(tx, auth, input.company);
      if (!input.companyId) return { suggestions, company: suggestions[0] ?? null };
      const v = await visibility(tx, auth);
      const row = await tx.company.findFirst({ where: { id: input.companyId, tenantId: auth.tenantId, ...LIVE, ...companyScope(v) }, select: { id: true, name: true, leadNumber: true, domain: true, website: true } });
      if (!row) throw notFound('Company');
      return { suggestions, company: suggestions.find((s) => s.id === row.id) ?? this.choice(row) };
    });

    // How the company writes its addresses: learned from its saved employees by the pattern builder.
    let email: ExtensionLinkedinPrepareResult['email'] = { domain: input.domain ?? company?.domain ?? null, domainSource: input.domain ? 'given' : company?.domain ? 'website' : null, pattern: input.pattern ?? null, patternSource: input.pattern ? 'chosen' : null, basedOn: null };
    if (company && auth.permissions.includes('contacts:read')) {
      const plan = await this.patterns.preview(auth, company.id, { ...(input.pattern ? { pattern: input.pattern } : {}), ...(input.domain ? { domain: input.domain } : {}) });
      email = {
        domain: plan.domain,
        domainSource: plan.domainSource,
        pattern: plan.pattern,
        patternSource: plan.patternSource,
        basedOn: plan.pattern ? (plan.examples.find((x) => x.patterns.includes(plan.pattern!))?.email ?? null) : null,
      };
    }

    // The person's target roles (ADR 0121) and the company's LinkedIn page, for LinkedIn's own role searches.
    const { targets, companyPage } = await this.prisma.run(auth, async (tx) => {
      const targets = await this.targets.read(tx, auth);
      let companyPage = linkedinCompanyUrl(input.company.linkedinUrl);
      if (!companyPage && company) {
        const row = await tx.company.findFirst({ where: { id: company.id, tenantId: auth.tenantId }, select: { matchKeys: true } });
        const key = row?.matchKeys.find((k) => k.startsWith('l:company/'))?.slice(2);
        companyPage = key ? linkedinCompanyUrl(`https://www.linkedin.com/${key}`) : null;
      }
      return { targets, companyPage };
    });
    const people = await this.prisma.run(auth, (tx) => this.people(tx, auth, input.people, email.domain, email.pattern, targets));
    // The verifier's last word on each built address (nothing is checked until the person asks or saves).
    const built = people.flatMap((p) => (p.email ? [p.email] : []));
    const statuses: EmailLookupResult = built.length && auth.permissions.includes('contacts:read') ? await this.verifier.lookup(auth, built) : {};
    for (const p of people) if (p.email) p.emailStatus = statuses[p.email] ?? null;

    return {
      suggestions,
      company,
      email,
      people,
      canAdd: auth.permissions.includes('contacts:write'),
      canCreateCompany: auth.permissions.includes('companies:write'),
      targets,
      searches: linkedinRoleSearches({ name: company?.name ?? input.company.name ?? null, linkedinUrl: companyPage }, targets),
    };
  }

  /** Each person with their saved employee (by LinkedIn profile) and the address the pattern gives them. */
  private async people(tx: TenantTx, auth: AuthContext, input: ExtensionLinkedinPrepareInput['people'], domain: string | null, pattern: EmailPattern | null, targets: LinkedinTargets): Promise<ExtensionLinkedinPerson[]> {
    const unique = [...new Map(input.map((p) => [p.linkedinUrl, p])).values()];
    const liKeys = new Map(unique.map((p) => [p.linkedinUrl, `l:${linkedinKey(p.linkedinUrl)}`]));
    const proposals = new Map<string, string | null>();
    for (const p of unique) {
      const n = splitPersonName(p.fullName);
      const local = pattern && domain ? buildLocalPart(pattern, n.firstName, n.lastName) : null;
      proposals.set(p.linkedinUrl, local ? `${local}@${domain}` : null);
    }
    const wanted = [...new Set([...proposals.values()].filter((e): e is string => !!e))];
    const keys = [...liKeys.values(), ...wanted.map((e) => `e:${e}`)];
    const matches = keys.length ? await contactMatches(tx, auth, { keys }, 200) : [];
    const held = matches.length ? new Map((await tx.contact.findMany({ where: { id: { in: matches.map((m) => m.id) } }, select: { id: true, matchKeys: true } })).map((r) => [r.id, new Set(r.matchKeys)])) : new Map<string, Set<string>>();
    const byKey = (key: string) => matches.find((m) => held.get(m.id)?.has(key));
    const leadEmails = wanted.length ? new Set((await tx.lead.findMany({ where: { tenantId: auth.tenantId, ...LIVE, email: { in: wanted, mode: 'insensitive' } }, select: { email: true } })).map((l) => l.email!.toLowerCase())) : new Set<string>();

    const used = new Set<string>();
    return unique.map((p) => {
      const n = splitPersonName(p.fullName);
      const existing = byKey(liKeys.get(p.linkedinUrl)!);
      const proposed = proposals.get(p.linkedinUrl) ?? null;
      let emailState: ExtensionLinkedinPerson['emailState'] = 'ok';
      if (!pattern || !domain) emailState = 'no_pattern';
      else if (!proposed) emailState = 'missing_name';
      // An address belongs to one employee (ADR 0118); two people with the same name on the page get it once.
      else if (byKey(`e:${proposed}`) || leadEmails.has(proposed) || used.has(proposed)) emailState = 'taken';
      if (emailState === 'ok' && proposed) used.add(proposed);
      return {
        linkedinUrl: p.linkedinUrl,
        fullName: p.fullName,
        firstName: n.firstName,
        lastName: n.lastName,
        jobTitle: p.jobTitle || null,
        existing: existing ? short(existing) : null,
        email: emailState === 'ok' ? proposed : null,
        emailState,
        emailStatus: null,
        target: matchTargets([p.jobTitle, p.headline], targets),
      };
    });
  }

  /** Saves the ticked people as employees of the company, one at a time, so one duplicate does not stop the rest. */
  async add(auth: AuthContext, input: ExtensionLinkedinAddInput, meta: RequestMeta): Promise<ExtensionLinkedinAddResult> {
    const company = await this.prisma.run(auth, async (tx) => {
      const v = await visibility(tx, auth);
      const row = await tx.company.findFirst({ where: { id: input.companyId, tenantId: auth.tenantId, ...LIVE, ...companyScope(v) }, select: { id: true, name: true } });
      if (!row) throw notFound('Company');
      return row;
    });
    const day = new Date().toISOString().slice(0, 10);
    const results: ExtensionLinkedinAddResult['results'] = [];
    const saved: string[] = [];
    const people = [...new Map(input.people.map((p) => [linkedinProfileUrl(p.linkedinUrl) ?? p.linkedinUrl, p])).values()];
    for (const p of people) {
      const n = splitPersonName(p.fullName);
      const name = [n.firstName, n.lastName].filter(Boolean).join(' ');
      try {
        const row = await this.prisma.run(auth, (tx) =>
          this.contacts.createIn(
            tx,
            auth,
            {
              firstName: n.firstName,
              ...(n.lastName ? { lastName: n.lastName } : {}),
              ...(p.jobTitle ? { jobTitle: p.jobTitle } : {}),
              linkedinUrl: p.linkedinUrl,
              ...(p.email ? { email: p.email } : {}),
              companyId: company.id,
              // Where the details came from, for the record (GDPR): the page the person had open, and when.
              remarks: `Added from LinkedIn with the SampForce browser extension on ${day}. Source page: ${input.sourceUrl.slice(0, 500)}${p.email ? `. Email built from the company's email pattern${input.pattern ? ` (${input.pattern.replace(/[{}]/g, '')})` : ''}, not shown on LinkedIn` : ''}.`,
            } as Parameters<ContactsService['createIn']>[2],
            meta,
          ),
        );
        results.push({ linkedinUrl: p.linkedinUrl, name, outcome: 'added', contactId: row.id, email: p.email ?? null });
        if (p.email) saved.push(p.email);
      } catch (err) {
        const body = err instanceof ConflictException ? (err.getResponse() as { code?: string; message?: string; duplicates?: DuplicateMatch[] }) : null;
        if (body && (body.code === DUPLICATE_EMPLOYEE || body.code === DUPLICATE_COMPANY)) {
          const first = body.duplicates?.[0];
          results.push({ linkedinUrl: p.linkedinUrl, name, outcome: 'duplicate', message: body.message, ...(first ? { duplicate: short(first) } : {}) });
          continue;
        }
        const message = err instanceof Error && 'getResponse' in err ? ((err as ConflictException).getResponse() as { message?: string }).message : undefined;
        results.push({ linkedinUrl: p.linkedinUrl, name, outcome: 'failed', message: typeof message === 'string' ? message : 'Could not save this person. Try again.' });
      }
    }

    // Addresses checked in the panel keep their result on the new employees; the rest go to the Email Verifier.
    // Both are marked as built from the company's pattern.
    let checked: string[] = [];
    let queued: string[] = [];
    if (saved.length) {
      const guess = input.pattern ? { pattern: input.pattern, from: input.basedOn ?? null } : undefined;
      await this.prisma.run(auth, async (tx) => {
        checked = await this.verifier.copyKnownStatus(tx, auth.tenantId, saved);
        if (guess && checked.length) await this.verifier.markGuessed(tx, auth, checked, guess);
        queued = saved.filter((e) => !checked.includes(e));
        if (queued.length) await this.verifier.enqueue(tx, auth, queued, guess);
      });
    }
    await this.prisma.run(auth, (tx) =>
      this.audit.record(tx, {
        tenantId: auth.tenantId, actorUserId: auth.userId, action: 'extension.linkedin_added', entityType: 'company', entityId: company.id,
        metadata: { sourceUrl: input.sourceUrl.slice(0, 500), added: results.filter((r) => r.outcome === 'added').length, duplicates: results.filter((r) => r.outcome === 'duplicate').length },
        meta,
      }),
    );
    return { company, results, queued: queued.length, checked: checked.length };
  }

  /** Checks addresses now (the panel's Check emails button), before or after saving. */
  check(auth: AuthContext, emails: string[]): Promise<EmailLookupResult> {
    return this.verifier.checkMany(auth, emails);
  }

  status(auth: AuthContext, emails: string[]): Promise<EmailLookupResult> {
    return this.verifier.lookup(auth, emails);
  }
}
