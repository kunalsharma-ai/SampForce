import { BadRequestException, Injectable } from '@nestjs/common';
import type { Prisma, TenantTx } from '@dealflow/database';
import {
  DEFAULT_SHARED_SECTIONS,
  type EnrichmentPreview,
  type OrgAutofillApply,
  type OrgAutofillApplyResult,
  type OrgAutofillInput,
  type OrgAutofillPerson,
  type OrgAutofillResult,
  type OrgAutofillSuggestion,
  type OrgProfileInput,
  type OrgShowcaseDetails,
  orgProfileInputSchema,
  type SocialLink,
  socialPlatformOf,
} from '@dealflow/types';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../common/auth-context';
import { PrismaService } from '../common/prisma.service';
import { CompanyEnrichmentService } from '../crm/company-enrichment.service';
import { logoDomain } from '../crm/company-logo-finder';
import { CompanyLogosService } from '../crm/company-logos.service';
import { ORG_ENTITY } from './my-organization.service';
import { assertEdit, orgAccessOf } from './org-access';
import { detailsFor } from './org-showcase.service';

/*
 * "Find our details" in My Organization (ADR 0134, Kunal 2026-12-09). The company auto-fill engine (ADR 0076, 0079) is
 * called through its own preview, as Create Company calls it; nothing in auto-fill is changed. What it finds becomes
 * suggested profile changes, the website's logo and team members. The person keeps what they tick (apply).
 */

type Found = EnrichmentPreview['found'][number];

const LOGO_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml']);
const PLATFORM_NAMES: Record<string, string> = { linkedin: 'LinkedIn', x: 'X (Twitter)', facebook: 'Facebook', instagram: 'Instagram', youtube: 'YouTube', whatsapp: 'WhatsApp', tiktok: 'TikTok', github: 'GitHub', telegram: 'Telegram' };
const platformName = (p: string) => PLATFORM_NAMES[p] ?? p.charAt(0).toUpperCase() + p.slice(1);

const empty = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0) || (typeof v === 'object' && !Array.isArray(v) && Object.values(v as object).every((x) => x === null || x === ''));
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());
const strings = (v: unknown): string[] => (Array.isArray(v) ? v : [v]).map((x) => (typeof x === 'string' ? x : str((x as { value?: unknown; name?: unknown })?.value ?? (x as { name?: unknown })?.name))).map((s) => s.trim()).filter(Boolean);
/** Country codes only (the profile stores ISO codes); a written-out name is left in the address line instead. */
const code = (v: unknown) => (/^[A-Za-z]{2}$/.test(str(v)) ? str(v).toUpperCase() : null);
const regionName = (c: string) => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(c) ?? c;
  } catch {
    return c;
  }
};
const values = (v: unknown): string[] => (Array.isArray(v) ? v : [v]).map((x) => (typeof x === 'object' && x ? str((x as { value?: unknown }).value) : str(x))).filter(Boolean);

@Injectable()
export class OrgAutofillService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly enrichment: CompanyEnrichmentService,
    private readonly logos: CompanyLogosService,
  ) {}

  async find(auth: AuthContext, input: OrgAutofillInput): Promise<OrgAutofillResult> {
    const profile = await this.prisma.run(auth, async (tx) => {
      assertEdit(await orgAccessOf(tx, auth));
      return tx.orgProfile.findUnique({ where: { tenantId: auth.tenantId }, omit: { logoData: true } });
    });
    const website = input.website?.trim() || null;
    const domain = logoDomain(website);
    const [preview, logo] = await Promise.all([this.enrichment.preview(auth, { name: input.name, website }), domain ? this.logos.lookUpDomain(domain) : Promise.resolve(null)]);
    const found = logo?.status === 'FOUND' && LOGO_TYPES.has(logo.logo.contentType) ? logo.logo : null;
    const current = (profile ?? {}) as Record<string, unknown>;
    const suggestions = suggest(preview.found, website, current);
    await this.prisma.run(auth, (tx) =>
      this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'organization.details_looked_up', entityType: ORG_ENTITY, entityId: auth.tenantId, metadata: { domain, found: suggestions.length, people: preview.people.length, logo: !!found } }),
    );
    return {
      domain,
      suggestions,
      people: preview.people.slice(0, 60).map((p): OrgAutofillPerson => ({ name: p.name, title: p.title, email: p.email, linkedinUrl: p.linkedinUrl })),
      logo: found ? { contentType: found.contentType, dataUrl: `data:${found.contentType};base64,${found.data.toString('base64')}` } : null,
      hasLogo: !!profile?.logoContentType,
      sources: preview.sources,
      error: preview.error,
    };
  }

  /** Writes the ticked profile changes, adds social cards for new social links and the ticked people to Our team. */
  apply(auth: AuthContext, input: OrgAutofillApply, meta: RequestMeta): Promise<OrgAutofillApplyResult> {
    return this.prisma.run(auth, async (tx) => {
      assertEdit(await orgAccessOf(tx, auth));
      const before = await tx.orgProfile.findUnique({ where: { tenantId: auth.tenantId }, select: { id: true, socialsImportedAt: true } });
      const data = { ...input.profile } as Record<string, unknown>;
      const filled = Object.keys(data).filter((k) => !empty(data[k]));
      if (!before) {
        if (!input.profile.brandName) throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'The request contains invalid fields.', details: [{ path: 'profile.brandName', message: 'Enter your company name' }] });
        await tx.orgProfile.create({ data: { ...(data as Prisma.OrgProfileUncheckedCreateInput), tenantId: auth.tenantId, brandName: input.profile.brandName, sharedSections: input.profile.sharedSections ?? [...DEFAULT_SHARED_SECTIONS], createdById: auth.userId, updatedById: auth.userId } });
      } else if (filled.length) {
        await tx.orgProfile.update({ where: { tenantId: auth.tenantId }, data: { ...(data as Prisma.OrgProfileUncheckedUpdateInput), updatedById: auth.userId } });
      }
      // Social links: once the profile's links have become "Connect with us" cards, new ones are added as cards too.
      if (input.profile.socialLinks?.length && before?.socialsImportedAt) {
        const have = await tx.orgShowcaseItem.findMany({ where: { tenantId: auth.tenantId, kind: 'social' }, select: { details: true, sortOrder: true } });
        let order = Math.max(-1, ...have.map((h) => h.sortOrder)) + 1;
        for (const s of input.profile.socialLinks) {
          if (have.some((h) => (h.details as OrgShowcaseDetails | null)?.platform === s.platform)) continue;
          await tx.orgShowcaseItem.create({ data: { tenantId: auth.tenantId, kind: 'social', title: platformName(s.platform), url: s.url, details: { platform: s.platform }, sortOrder: order++, clientAccess: 'ALL', createdById: auth.userId, updatedById: auth.userId } });
        }
      }
      const { added, skipped } = await this.addTeam(tx, auth, input.people);
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'organization.details_filled', entityType: ORG_ENTITY, entityId: auth.tenantId, metadata: { fields: filled, added, skipped }, meta });
      return { filled, added, skipped };
    });
  }

  private async addTeam(tx: TenantTx, auth: AuthContext, people: OrgAutofillApply['people']): Promise<{ added: number; skipped: number }> {
    if (!people.length) return { added: 0, skipped: 0 };
    const team = await tx.orgShowcaseItem.findMany({ where: { tenantId: auth.tenantId, kind: 'team' }, select: { title: true, details: true, sortOrder: true } });
    const seen = new Set(
      team.flatMap((t) => {
        const d = (t.details ?? {}) as OrgShowcaseDetails;
        return [t.title.trim().toLowerCase(), d.email ?? '', d.linkedinUrl?.toLowerCase() ?? ''].filter(Boolean);
      }),
    );
    let order = Math.max(-1, ...team.map((t) => t.sortOrder)) + 1;
    let added = 0;
    let skipped = 0;
    for (const p of people) {
      const keys = [p.name.toLowerCase(), p.email ?? '', p.linkedinUrl?.toLowerCase() ?? ''].filter(Boolean);
      if (keys.some((k) => seen.has(k))) {
        skipped++;
        continue;
      }
      keys.forEach((k) => seen.add(k));
      // Contact details stay inside the organisation until someone ticks them for clients.
      const details = detailsFor('team', { email: p.email ?? null, linkedinUrl: p.linkedinUrl ?? null, showEmail: false, showPhone: false });
      await tx.orgShowcaseItem.create({
        data: { tenantId: auth.tenantId, kind: 'team', title: p.name.slice(0, 200), subtitle: p.title?.slice(0, 200) ?? null, details: details as Prisma.InputJsonValue, links: [], sortOrder: order++, clientAccess: 'ALL', createdById: auth.userId, updatedById: auth.userId },
      });
      added++;
    }
    return { added, skipped };
  }
}

/** Found values as profile changes, each checked against the profile's own rules; values that do not fit are left out. */
export function suggest(found: Found[], website: string | null, current: Record<string, unknown>): OrgAutofillSuggestion[] {
  const out: OrgAutofillSuggestion[] = [];
  const by = (f: string) => found.filter((x) => x.field === f);
  const first = (f: string) => by(f)[0];
  const add = (field: keyof OrgProfileInput, label: string, raw: unknown, src: Found | undefined, display?: string) => {
    if (empty(raw)) return;
    const parsed = orgProfileInputSchema.safeParse({ [field]: raw });
    if (!parsed.success) return;
    const patch = parsed.data;
    if (empty((patch as Record<string, unknown>)[field])) return;
    if (out.some((s) => s.field === field)) return;
    out.push({
      id: `${field}`,
      field,
      label,
      display: display ?? (Array.isArray(raw) ? (raw as unknown[]).map((x) => (typeof x === 'object' && x ? str((x as { value?: unknown; url?: unknown }).value ?? (x as { url?: unknown }).url) : str(x))).join(', ') : str(raw)),
      patch,
      source: src?.source ?? 'WEBSITE',
      sourceUrl: src?.url ?? null,
      filledAlready: !empty(current[field]),
    });
  };
  const w = first('website');
  add('website', 'Website', str(w?.value) || website, w);
  const overview = first('overview');
  if (overview) {
    if (empty(current.description)) add('description', 'Introduction', str(overview.value), overview);
    else add('overview', 'Detailed overview', str(overview.value), overview);
  }
  add('legalName', 'Legal name', str(first('legalName')?.value), first('legalName'));
  add('industry', 'Industry', str(first('industry')?.value), first('industry'));
  const spec = first('specialties') ?? first('businessCategory');
  add('specialization', 'Specialization', strings(spec?.value).join(', '), spec);
  for (const [f, label] of [['services', 'Services'], ['products', 'Products'], ['industriesServed', 'Industries served'], ['certifications', 'Certifications']] as const) {
    add(f, label, strings(first(f)?.value), first(f));
  }
  const founded = first('foundedYear');
  if (founded && /^\d{4}$/.test(str(founded.value))) add('foundedYear', 'Founded in', Number(str(founded.value)), founded);
  const employees = first('employeeCount');
  if (employees && /^\d+$/.test(str(employees.value))) add('employeeCount', 'Number of employees', Number(str(employees.value)), employees);
  add('companySize', 'Company size', str(first('companySize')?.value), first('companySize'));
  add('companyType', 'Company type', str(first('companyType')?.value), first('companyType'));
  // Contact: the main email and phone first, then the others, without repeats.
  const uniq = (list: string[], key: (v: string) => string) => [...new Map(list.map((v) => [key(v), v])).values()];
  const emails = uniq([...values(first('primaryEmail')?.value), ...values(first('emails')?.value)].map((v) => v.toLowerCase()), (v) => v);
  add('emails', 'Emails', emails.slice(0, 10).map((value) => ({ value, label: null })), first('primaryEmail') ?? first('emails'), emails.slice(0, 10).join(', '));
  const phones = uniq([...values(first('primaryPhone')?.value), ...values(first('phones')?.value)], (v) => v.replace(/\D/g, '').slice(-10));
  add('phones', 'Phone numbers', phones.slice(0, 10).map((value) => ({ value, label: null })), first('primaryPhone') ?? first('phones'), phones.slice(0, 10).join(', '));
  // Social links (each becomes a "Connect with us" card).
  const socials: SocialLink[] = [];
  const li = str(first('linkedinUrl')?.value);
  if (li && socialPlatformOf(li) === 'linkedin') socials.push({ platform: 'linkedin', url: li });
  for (const s of (Array.isArray(first('socialLinks')?.value) ? (first('socialLinks')!.value as SocialLink[]) : [])) {
    if (s?.platform && s.url && !socials.some((x) => x.platform === s.platform)) socials.push({ platform: s.platform, url: s.url });
  }
  add('socialLinks', 'Social links', socials.slice(0, 20), first('socialLinks') ?? first('linkedinUrl'), socials.map((s) => `${platformName(s.platform)}: ${s.url}`).join(', '));
  // Addresses: the head office from the single fields, other offices from the list.
  const hq = { label: 'Head office', country: code(first('country')?.value), state: str(first('state')?.value) || null, city: str(first('city')?.value) || str(first('headquarters')?.value) || null, address: str(first('address')?.value) || null, postalCode: str(first('postalCode')?.value) || null };
  if (hq.address || hq.city) add('registeredAddress', 'Head office address', hq, first('address') ?? first('city') ?? first('headquarters'), [hq.address, hq.city, hq.state, hq.postalCode, hq.country].filter(Boolean).join(', '));
  const offices = (Array.isArray(first('addresses')?.value) ? (first('addresses')!.value as Record<string, unknown>[]) : [])
    .map((a) => ({ label: str(a.label) || null, country: code(a.country), state: str(a.state) || null, city: str(a.city) || null, address: str(a.address) || null, postalCode: str(a.postalCode) || null }))
    .filter((a) => a.address || a.city)
    .slice(0, 20);
  add('offices', 'Offices', offices, first('addresses'), offices.map((a) => [a.label ? `${a.label}:` : null, a.address, a.city, a.country].filter(Boolean).join(' ')).join(' · '));
  const geo = [...new Set(offices.map((a) => a.country).concat(hq.country ? [hq.country] : []).filter((c): c is string => !!c))].map(regionName);
  add('geographicPresence', 'Geographic presence', geo, first('addresses') ?? first('country'));
  const more = (Array.isArray(first('moreDetails')?.value) ? (first('moreDetails')!.value as { label?: unknown; value?: unknown }[]) : []).map((m) => ({ label: str(m.label), value: str(m.value) })).filter((m) => m.label && m.value).slice(0, 30);
  add('moreDetails', 'More details', more, first('moreDetails'), more.map((m) => `${m.label}: ${m.value}`).join(' · '));
  return out;
}
