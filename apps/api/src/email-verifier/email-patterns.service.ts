import { Injectable } from '@nestjs/common';
import {
  buildLocalPart,
  EMAIL_PATTERNS,
  type EmailPattern,
  type EmailPatternApplyInput,
  type EmailPatternApplyResult,
  type EmailPatternEmployee,
  type EmailPatternExample,
  type EmailPatternPlan,
  type EmailPatternPreviewInput,
  isPersonalEmail,
  patternsOf,
  siteDomain,
  splitName,
} from '@dealflow/types';
import type { TenantTx } from '@dealflow/database';
import type { AuthContext, RequestMeta } from '../common/auth-context';
import { PrismaService } from '../common/prisma.service';
import { notFound } from '../crm/crm-helpers';
import { ContactsService } from '../crm/contacts.service';
import { canSeeDetails, companyScope, contactScope, visibility, type Visibility } from '../crm/visibility';
import { EmailVerifierService } from './email-verifier.service';
import { splitAddress } from './rules';

interface Person {
  id: string;
  firstName: string;
  lastName: string | null;
  jobTitle: string | null;
  email: string | null;
  emails: unknown;
  ownerId: string | null;
}

/** First and last name of an employee; "Jane van Doe" typed into the first name alone is split. */
function nameParts(p: { firstName: string; lastName: string | null }): { first: string; last: string | null } {
  if (p.lastName?.trim()) return { first: p.firstName.trim().split(/\s+/)[0]!, last: p.lastName.trim() };
  const split = splitName(p.firstName);
  return split ? { first: split.first, last: split.last } : { first: p.firstName.trim(), last: null };
}

const addresses = (p: Person): string[] => {
  const list = Array.isArray(p.emails) ? (p.emails as { value?: string }[]).map((e) => e?.value?.toLowerCase()).filter((v): v is string => !!v) : [];
  return [...new Set([...(p.email ? [p.email.toLowerCase()] : []), ...list])];
};

/**
 * The email pattern builder (ADR 0110). It learns how a company writes its addresses from the employees whose
 * address is known (first.last, flast, firstl...) and builds the same kind of address for the employees without
 * one. Nothing is saved until the person approves the list; saved addresses are marked as guessed and can go
 * straight into the Email Verifier.
 */
@Injectable()
export class EmailPatternsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly contacts: ContactsService,
    private readonly verifier: EmailVerifierService,
  ) {}

  private async load(tx: TenantTx, auth: AuthContext, companyId: string): Promise<{ v: Visibility; company: { id: string; domain: string | null; website: string | null }; people: Person[] }> {
    const v = await visibility(tx, auth);
    const company = await tx.company.findFirst({ where: { id: companyId, tenantId: auth.tenantId, deletedAt: null, ...companyScope(v) }, select: { id: true, domain: true, website: true } });
    if (!company) throw notFound('Company');
    const people = await tx.contact.findMany({
      where: { tenantId: auth.tenantId, companyId, deletedAt: null, ...contactScope(v) },
      select: { id: true, firstName: true, lastName: true, jobTitle: true, email: true, emails: true, ownerId: true },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
      take: 5000,
    });
    return { v, company, people };
  }

  async preview(auth: AuthContext, companyId: string, input: EmailPatternPreviewInput): Promise<EmailPatternPlan> {
    return this.prisma.run(auth, (tx) => this.plan(tx, auth, companyId, input));
  }

  private async plan(tx: TenantTx, auth: AuthContext, companyId: string, input: EmailPatternPreviewInput): Promise<EmailPatternPlan> {
    const { v, company, people } = await this.load(tx, auth, companyId);

    // Known addresses with the name of the person they belong to. Personal mailboxes say nothing about the company.
    const known: { email: string; name: string; first: string; last: string | null }[] = [];
    if (input.example) known.push({ email: input.example.email, name: [input.example.firstName, input.example.lastName].filter(Boolean).join(' '), first: input.example.firstName, last: input.example.lastName ?? null });
    for (const p of people) {
      if (!canSeeDetails(v, p.ownerId)) continue;
      const n = nameParts(p);
      for (const email of addresses(p)) if (!isPersonalEmail(email)) known.push({ email, name: [p.firstName, p.lastName].filter(Boolean).join(' '), first: n.first, last: n.last });
    }

    // The domain: asked for, else the example's, else the one most known addresses use, else the company website.
    const byDomain = new Map<string, number>();
    for (const k of known) {
      const d = splitAddress(k.email)?.domain;
      if (d) byDomain.set(d, (byDomain.get(d) ?? 0) + 1);
    }
    const website = siteDomain(company.domain) ?? siteDomain(company.website);
    let domain: string | null = null;
    let domainSource: EmailPatternPlan['domainSource'] = null;
    if (input.domain) [domain, domainSource] = [input.domain, 'given'];
    else if (input.example) [domain, domainSource] = [splitAddress(input.example.email)!.domain, 'given'];
    else if (byDomain.size) [domain, domainSource] = [[...byDomain.entries()].sort((a, b) => b[1] - a[1] || (a[0] === website ? -1 : 1))[0]![0], 'emails'];
    else if (website) [domain, domainSource] = [website, 'website'];

    const examples: EmailPatternExample[] = [];
    const unmatched: string[] = [];
    const counts = new Map<EmailPattern, number>();
    for (const k of known) {
      const parts = splitAddress(k.email);
      if (!parts || parts.domain !== domain) continue;
      if (examples.some((e) => e.email === k.email)) continue;
      const patterns = patternsOf(parts.local, k.first, k.last);
      if (!patterns.length) {
        unmatched.push(k.email);
        continue;
      }
      examples.push({ email: k.email, name: k.name, patterns });
      for (const p of patterns) counts.set(p, (counts.get(p) ?? 0) + 1);
    }
    // An example given by hand decides the pattern; otherwise the most used, then the most common in general.
    const order = (p: EmailPattern) => EMAIL_PATTERNS.indexOf(p);
    const candidates = [...counts.entries()].map(([pattern, count]) => ({ pattern, count })).sort((a, b) => b.count - a.count || order(a.pattern) - order(b.pattern));
    const givenPatterns = input.example ? (examples.find((e) => e.email === input.example!.email)?.patterns ?? []) : [];
    const pattern = input.pattern ?? givenPatterns[0] ?? candidates[0]?.pattern ?? null;
    const patternSource: EmailPatternPlan['patternSource'] = input.pattern ? 'chosen' : pattern ? 'detected' : null;

    // The address each employee without one would get.
    const proposals = new Map<string, string>();
    for (const p of people) {
      if (!pattern || !domain || addresses(p).length || !canSeeDetails(v, p.ownerId)) continue;
      const n = nameParts(p);
      const local = buildLocalPart(pattern, n.first, n.last);
      if (local) proposals.set(p.id, `${local}@${domain}`);
    }
    const wanted = [...new Set(proposals.values())];
    const taken = new Set<string>();
    if (wanted.length) {
      const [c, l] = await Promise.all([
        // Any employee's address counts, not only main ones: an address belongs to one employee (ADR 0118).
        tx.contact.findMany({ where: { tenantId: auth.tenantId, deletedAt: null, OR: [{ email: { in: wanted } }, { matchKeys: { hasSome: wanted.map((w) => `e:${w}`) } }] }, select: { email: true, matchKeys: true } }),
        tx.lead.findMany({ where: { tenantId: auth.tenantId, deletedAt: null, email: { in: wanted } }, select: { email: true } }),
      ]);
      for (const r of [...c, ...l]) if (r.email) taken.add(r.email.toLowerCase());
      for (const r of c) for (const k of r.matchKeys) if (k.startsWith('e:')) taken.add(k.slice(2));
    }
    const used = new Set<string>();
    const employees: EmailPatternEmployee[] = people.map((p) => {
      const base = { contactId: p.id, name: [p.firstName, p.lastName].filter(Boolean).join(' '), jobTitle: p.jobTitle };
      if (!canSeeDetails(v, p.ownerId)) return { ...base, email: null, proposed: null, state: 'hidden' };
      const current = addresses(p)[0] ?? null;
      if (current) return { ...base, email: current, proposed: null, state: 'has_email' };
      const proposed = proposals.get(p.id) ?? null;
      if (!proposed) return { ...base, email: null, proposed: null, state: pattern && domain ? 'missing_name' : 'ok' };
      // Two employees with the same name would get the same address: only the first one keeps it.
      if (taken.has(proposed) || used.has(proposed)) return { ...base, email: null, proposed, state: 'taken' };
      used.add(proposed);
      return { ...base, email: null, proposed, state: 'ok' };
    });
    return { companyId: company.id, domain, domainSource, pattern, patternSource, candidates, examples, unmatched, employees };
  }

  async apply(auth: AuthContext, companyId: string, input: EmailPatternApplyInput, meta: RequestMeta): Promise<EmailPatternApplyResult> {
    return this.prisma.run(auth, async (tx) => {
      const plan = await this.plan(tx, auth, companyId, { pattern: input.pattern, domain: input.domain });
      const byId = new Map(plan.employees.map((e) => [e.contactId, e]));
      const v = await visibility(tx, auth);
      const saved: EmailPatternApplyResult['saved'] = [];
      const skipped: EmailPatternApplyResult['skipped'] = [];
      for (const id of new Set(input.contactIds)) {
        const e = byId.get(id);
        if (!e) skipped.push({ contactId: id, reason: 'not_found' });
        else if (e.state !== 'ok' || !e.proposed) skipped.push({ contactId: id, reason: e.state === 'ok' ? 'missing_name' : e.state });
        else {
          await this.contacts.updateIn(tx, auth, v, id, { email: e.proposed }, meta);
          saved.push({ contactId: id, email: e.proposed });
        }
      }
      const emails = saved.map((s) => s.email);
      const guess = { pattern: input.pattern, from: input.basedOn ?? plan.examples.find((x) => x.patterns.includes(input.pattern))?.email ?? null };
      // With automatic checks on, addresses built here are always checked, like every other new address.
      const verify = input.verify || this.verifier.autoEnabled;
      if (emails.length) {
        if (verify) await this.verifier.enqueue(tx, auth, emails, guess);
        else await this.verifier.markGuessed(tx, auth, emails, guess);
      }
      return { saved, skipped, queued: verify ? emails.length : 0 };
    });
  }
}
