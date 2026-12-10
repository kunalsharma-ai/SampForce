import { BadRequestException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import type { ContactPoint, EmailChangeInput, EmailChangeResult, EmailHolder } from '@dealflow/types';
import type { AuthContext, RequestMeta } from '../common/auth-context';
import { PrismaService } from '../common/prisma.service';
import { CompaniesService } from '../crm/companies.service';
import { ContactsService } from '../crm/contacts.service';
import { LeadsService } from '../crm/leads.service';
import { EmailVerifierService } from './email-verifier.service';
import { validSyntax } from './rules';

const same = (a: string | null | undefined, b: string) => (a ?? '').trim().toLowerCase() === b;

/** The list with `from` replaced by `to` (its label and primary mark kept), or null when `from` is not in it. */
function replaced(list: unknown, from: string, to: string): ContactPoint[] | null {
  if (!Array.isArray(list)) return null;
  const points = list as ContactPoint[];
  if (!points.some((p) => same(p.value, from))) return null;
  const out: ContactPoint[] = [];
  for (const p of points) {
    if (same(p.value, from)) {
      // The new address is already in the list: keep one entry, primary if either was.
      const dup = out.find((q) => same(q.value, to));
      if (dup) dup.primary = dup.primary || p.primary;
      else out.push({ ...p, value: to });
    } else if (same(p.value, to)) {
      const dup = out.find((q) => same(q.value, to));
      if (dup) dup.primary = dup.primary || p.primary;
      else out.push(p);
    } else out.push(p);
  }
  return out;
}

/**
 * Corrects an email address wherever it is kept (ADR 0125): each record goes through its own service, so the
 * usual permission, duplicate and audit rules apply, then the new address is checked straight away.
 */
@Injectable()
export class EmailEditService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly verifier: EmailVerifierService,
    private readonly contacts: ContactsService,
    private readonly companies: CompaniesService,
    private readonly leads: LeadsService,
  ) {}

  async change(auth: AuthContext, input: EmailChangeInput, meta: RequestMeta): Promise<EmailChangeResult> {
    const { from, to } = input;
    if (!validSyntax(to)) throw new BadRequestException({ code: 'INVALID_EMAIL', message: 'Enter a valid email address' });
    const holders = await this.verifier.holdersOf(auth, from);
    if (!holders.length) throw new NotFoundException({ code: 'NOT_FOUND', message: 'This address is not in your CRM.' });
    const changed: EmailHolder[] = [];
    const skipped: EmailChangeResult['skipped'] = [];
    for (const h of holders) {
      try {
        if (await this.changeOne(auth, h, from, to, meta)) changed.push(h);
      } catch (err) {
        const body = err instanceof HttpException ? (err.getResponse() as { message?: unknown }) : null;
        skipped.push({ holder: h, message: typeof body?.message === 'string' ? body.message : 'Could not change this record.' });
      }
    }
    if (!changed.length && skipped.length) throw new BadRequestException({ code: 'NOT_CHANGED', message: skipped[0]!.message });
    const row = await this.verifier.checkNow(auth, to);
    return { row, changed, skipped };
  }

  private async changeOne(auth: AuthContext, h: EmailHolder, from: string, to: string, meta: RequestMeta): Promise<boolean> {
    if (h.type === 'contact') {
      const c = await this.prisma.run(auth, (tx) => tx.contact.findFirst({ where: { id: h.id, tenantId: auth.tenantId }, select: { email: true, emails: true } }));
      if (!c) return false;
      const list = replaced(c.emails, from, to);
      if (list) await this.contacts.update(auth, h.id, { emails: list }, meta);
      else if (same(c.email, from)) await this.contacts.update(auth, h.id, { email: to }, meta);
      else return false;
      return true;
    }
    if (h.type === 'lead') {
      await this.leads.update(auth, h.id, { email: to }, meta);
      return true;
    }
    const c = await this.prisma.run(auth, (tx) => tx.company.findFirst({ where: { id: h.id, tenantId: auth.tenantId }, select: { primaryEmail: true, emails: true } }));
    if (!c) return false;
    const list = replaced(c.emails, from, to);
    let done = false;
    if (list) {
      await this.companies.update(auth, h.id, { emails: list }, meta);
      done = true;
    } else if (same(c.primaryEmail, from)) {
      await this.companies.update(auth, h.id, { primaryEmail: to }, meta);
      done = true;
    }
    // A branch office's address belongs to the company too.
    const branches = await this.prisma.run(auth, (tx) => tx.companyBranch.updateMany({ where: { tenantId: auth.tenantId, companyId: h.id, email: { equals: from, mode: 'insensitive' } }, data: { email: to } }));
    return done || branches.count > 0;
  }
}
