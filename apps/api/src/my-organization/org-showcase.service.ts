import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma, TenantTx } from '@dealflow/database';
import {
  ORG_DETAIL_KEYS,
  ORG_SHOWCASE_IMAGE_TYPES,
  ORG_SHOWCASE_KINDS,
  type OrgImportCompanyResult,
  type OrgLink,
  type OrgShowcaseDetails,
  type OrgShowcaseItem,
  type OrgShowcaseKind,
  type orgImportCompanySchema,
  type orgShowcaseBulkSchema,
  type orgShowcaseInputSchema,
  type orgShowcaseOrderSchema,
  type orgShowcaseUpdateSchema,
  SOCIAL_PLATFORMS,
  type SocialLink,
  type z,
} from '@dealflow/types';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../common/auth-context';
import { PrismaService } from '../common/prisma.service';
import { sniffImage } from '../crm/company-logo-finder';
import { MyOrganizationService, names, ORG_ENTITY } from './my-organization.service';
import { assertDelete, assertEdit, orgAccessOf, visibleAudiences } from './org-access';

type ItemRow = NonNullable<Awaited<ReturnType<TenantTx['orgShowcaseItem']['findFirst']>>>;

/** Keeps only the detail fields of the card's kind; a team member's contact stays private unless ticked. */
export function detailsFor(kind: OrgShowcaseKind, details: OrgShowcaseDetails | undefined | null): OrgShowcaseDetails {
  const out: Record<string, unknown> = {};
  for (const k of ORG_DETAIL_KEYS[kind]) {
    const v = details?.[k];
    if (v !== undefined && v !== null && !(Array.isArray(v) && !v.length)) out[k] = v;
  }
  return out as OrgShowcaseDetails;
}

/**
 * The showcase sections of My Organization (ADR 0134): capabilities and services, case studies, digital platforms and
 * their product families, social channels, the team, media and custom sections. The same rules as the profile apply:
 * every workspace reads them, Edit on Administration changes them, Delete on Administration removes them.
 */
@Injectable()
export class OrgShowcaseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly org: MyOrganizationService,
  ) {}

  private log(tx: TenantTx, auth: AuthContext, action: string, metadata: Record<string, unknown>, meta?: RequestMeta) {
    return this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action, entityType: ORG_ENTITY, entityId: auth.tenantId, metadata, meta });
  }

  /** Items as rows. `docAudiences` limits the supporting documents listed to those the reader may see. */
  async rows(tx: TenantTx, tenantId: string, items: ItemRow[], docWhere: Prisma.OrgDocumentWhereInput): Promise<OrgShowcaseItem[]> {
    const docIds = [...new Set(items.flatMap((i) => i.documentIds))];
    const docs = docIds.length ? await tx.orgDocument.findMany({ where: { ...docWhere, tenantId, id: { in: docIds } }, select: { id: true, title: true, currentVersion: true, externalUrl: true } }) : [];
    const versions = docs.length
      ? await tx.orgDocumentVersion.findMany({ where: { tenantId, documentId: { in: docs.map((d) => d.id) } }, select: { documentId: true, version: true, fileName: true, contentType: true, sizeBytes: true } })
      : [];
    const ref = new Map(
      docs.map((d) => {
        const v = versions.find((x) => x.documentId === d.id && x.version === d.currentVersion);
        return [d.id, { id: d.id, title: d.title, fileName: v?.fileName ?? '', contentType: v?.contentType ?? '', sizeBytes: v?.sizeBytes ?? 0, externalUrl: d.externalUrl ?? null }];
      }),
    );
    const people = await names(tx, items.map((i) => i.updatedById));
    return items.map((i) => ({
      id: i.id,
      kind: i.kind as OrgShowcaseKind,
      parentId: i.parentId,
      title: i.title,
      subtitle: i.subtitle,
      summary: i.summary,
      body: i.body,
      details: detailsFor(i.kind as OrgShowcaseKind, i.details as OrgShowcaseDetails),
      url: i.url,
      videoUrl: i.videoUrl,
      links: Array.isArray(i.links) ? (i.links as OrgLink[]) : [],
      documentIds: i.documentIds,
      documents: i.documentIds.flatMap((id) => (ref.has(id) ? [ref.get(id)!] : [])),
      imageUrl: i.imageUpdatedAt ? `/api/v1/organization/showcase/${i.id}/image?v=${i.imageUpdatedAt.getTime().toString(36)}` : null,
      active: i.active,
      sortOrder: i.sortOrder,
      clientAccess: (['INTERNAL', 'ALL', 'SELECTED'].includes(i.clientAccess) ? i.clientAccess : 'ALL') as OrgShowcaseItem['clientAccess'],
      clientIds: i.clientIds,
      updatedAt: i.updatedAt.toISOString(),
      updatedBy: i.updatedById ? (people.get(i.updatedById) ?? null) : null,
    }));
  }

  list(auth: AuthContext, kind: OrgShowcaseKind | null): Promise<OrgShowcaseItem[]> {
    return this.prisma.run(auth, async (tx) => {
      const access = await orgAccessOf(tx, auth);
      if (!kind || kind === 'social') await this.importSocials(tx, auth);
      const items = await tx.orgShowcaseItem.findMany({ where: { tenantId: auth.tenantId, ...(kind ? { kind } : {}) }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }], take: 2000 });
      return this.rows(tx, auth.tenantId, items, { visibility: { in: visibleAudiences(access) } });
    });
  }

  /** The profile's social links (ADR 0100) become "Connect with us" cards once, the first time anyone opens them. */
  private async importSocials(tx: TenantTx, auth: AuthContext): Promise<void> {
    const p = await tx.orgProfile.findUnique({ where: { tenantId: auth.tenantId }, select: { socialLinks: true, socialsImportedAt: true } });
    if (!p || p.socialsImportedAt) return;
    const links = Array.isArray(p.socialLinks) ? (p.socialLinks as SocialLink[]) : [];
    const existing = await tx.orgShowcaseItem.count({ where: { tenantId: auth.tenantId, kind: 'social' } });
    if (!existing) {
      let order = 0;
      for (const l of links) {
        await tx.orgShowcaseItem.create({
          data: { tenantId: auth.tenantId, kind: 'social', title: platformName(l.platform), url: l.url, details: { platform: l.platform }, sortOrder: order++, clientAccess: 'ALL', createdById: auth.userId, updatedById: auth.userId },
        });
      }
    }
    await tx.orgProfile.update({ where: { tenantId: auth.tenantId }, data: { socialsImportedAt: new Date() } });
  }

  /** Social cards also keep the profile's socialLinks up to date, so ADR 0100 share links and completeness follow. */
  private async syncSocials(tx: TenantTx, tenantId: string): Promise<void> {
    const p = await tx.orgProfile.findUnique({ where: { tenantId }, select: { id: true } });
    if (!p) return;
    const items = await tx.orgShowcaseItem.findMany({ where: { tenantId, kind: 'social', active: true }, orderBy: { sortOrder: 'asc' }, select: { url: true, details: true } });
    const links: SocialLink[] = [];
    for (const i of items) {
      const platform = (i.details as OrgShowcaseDetails | null)?.platform;
      if (i.url && platform && (SOCIAL_PLATFORMS as readonly string[]).includes(platform) && !links.some((l) => l.platform === platform)) links.push({ platform: platform as SocialLink['platform'], url: i.url });
    }
    await tx.orgProfile.update({ where: { tenantId }, data: { socialLinks: links as unknown as Prisma.InputJsonValue, socialsImportedAt: new Date() } });
  }

  private async checkRefs(tx: TenantTx, auth: AuthContext, kind: OrgShowcaseKind, input: { parentId?: string | null; documentIds?: string[]; clientIds?: string[]; details?: OrgShowcaseDetails }, selfId?: string) {
    if (input.parentId) {
      if (kind !== 'product_family') throw new BadRequestException({ code: 'INVALID_SETTING', message: 'Only product families belong to a platform.' });
      const parent = await tx.orgShowcaseItem.findFirst({ where: { tenantId: auth.tenantId, id: input.parentId, kind: 'platform' }, select: { id: true } });
      if (!parent) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Platform not found.' });
    }
    if (input.documentIds?.length) {
      const found = await tx.orgDocument.count({ where: { tenantId: auth.tenantId, id: { in: [...new Set(input.documentIds)] } } });
      if (found !== new Set(input.documentIds).size) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Document not found.' });
    }
    const cases = input.details?.caseStudyIds;
    if (kind === 'service' && cases?.length) {
      const found = await tx.orgShowcaseItem.count({ where: { tenantId: auth.tenantId, id: { in: [...new Set(cases)] }, kind: 'case_study' } });
      if (found !== new Set(cases).size) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Case study not found.' });
    }
    if (selfId && input.parentId === selfId) throw new BadRequestException({ code: 'INVALID_SETTING', message: 'Only product families belong to a platform.' });
    return this.org.checkClients(tx, auth.tenantId, input.clientIds);
  }

  create(auth: AuthContext, input: z.output<typeof orgShowcaseInputSchema>, meta: RequestMeta): Promise<OrgShowcaseItem> {
    return this.prisma.run(auth, async (tx) => {
      const access = await orgAccessOf(tx, auth);
      assertEdit(access);
      const clientIds = await this.checkRefs(tx, auth, input.kind, input);
      const last = await tx.orgShowcaseItem.findFirst({ where: { tenantId: auth.tenantId, kind: input.kind, parentId: input.parentId ?? null }, orderBy: { sortOrder: 'desc' }, select: { sortOrder: true } });
      const row = await tx.orgShowcaseItem.create({
        data: {
          tenantId: auth.tenantId,
          kind: input.kind,
          parentId: input.kind === 'product_family' ? (input.parentId ?? null) : null,
          title: input.title,
          subtitle: input.subtitle ?? null,
          summary: input.summary ?? null,
          body: input.body ?? null,
          details: detailsFor(input.kind, input.details) as Prisma.InputJsonValue,
          url: input.url ?? null,
          videoUrl: input.videoUrl ?? null,
          links: (input.links ?? []) as unknown as Prisma.InputJsonValue,
          documentIds: [...new Set(input.documentIds ?? [])],
          active: input.active ?? true,
          sortOrder: (last?.sortOrder ?? -1) + 1,
          clientAccess: input.clientAccess ?? 'ALL',
          clientIds: clientIds ?? [],
          createdById: auth.userId,
          updatedById: auth.userId,
        },
      });
      if (row.kind === 'social') await this.syncSocials(tx, auth.tenantId);
      await this.log(tx, auth, 'organization.showcase_added', { itemId: row.id, kind: row.kind, title: row.title }, meta);
      return (await this.rows(tx, auth.tenantId, [row], { visibility: { in: visibleAudiences(access) } }))[0]!;
    });
  }

  /** Several cards at once by name (for example the organisation's websites), each to be filled in later. */
  bulk(auth: AuthContext, input: z.output<typeof orgShowcaseBulkSchema>, meta: RequestMeta): Promise<OrgShowcaseItem[]> {
    return this.prisma.run(auth, async (tx) => {
      const access = await orgAccessOf(tx, auth);
      assertEdit(access);
      await this.checkRefs(tx, auth, input.kind, { parentId: input.parentId });
      const existing = await tx.orgShowcaseItem.findMany({ where: { tenantId: auth.tenantId, kind: input.kind, parentId: input.parentId ?? null }, select: { title: true, sortOrder: true } });
      const have = new Set(existing.map((e) => e.title.trim().toLowerCase()));
      let order = Math.max(-1, ...existing.map((e) => e.sortOrder)) + 1;
      const made: ItemRow[] = [];
      for (const title of input.titles) {
        const key = title.trim().toLowerCase();
        if (have.has(key)) continue;
        have.add(key);
        made.push(
          await tx.orgShowcaseItem.create({
            data: { tenantId: auth.tenantId, kind: input.kind, parentId: input.kind === 'product_family' ? (input.parentId ?? null) : null, title: title.trim(), details: {}, links: [], sortOrder: order++, clientAccess: 'ALL', createdById: auth.userId, updatedById: auth.userId },
          }),
        );
      }
      if (made.length) await this.log(tx, auth, 'organization.showcase_added', { kind: input.kind, title: made.map((m) => m.title).join(', '), count: made.length }, meta);
      return this.rows(tx, auth.tenantId, made, { visibility: { in: visibleAudiences(access) } });
    });
  }

  private async item(tx: TenantTx, tenantId: string, id: string): Promise<ItemRow> {
    const row = await tx.orgShowcaseItem.findFirst({ where: { tenantId, id } });
    if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Showcase card not found.' });
    return row;
  }

  update(auth: AuthContext, id: string, input: z.output<typeof orgShowcaseUpdateSchema>, meta: RequestMeta): Promise<OrgShowcaseItem> {
    return this.prisma.run(auth, async (tx) => {
      const access = await orgAccessOf(tx, auth);
      assertEdit(access);
      const row = await this.item(tx, auth.tenantId, id);
      const kind = row.kind as OrgShowcaseKind;
      const clientIds = await this.checkRefs(tx, auth, kind, input, row.id);
      const data: Prisma.OrgShowcaseItemUncheckedUpdateInput = { updatedById: auth.userId };
      for (const k of ['title', 'subtitle', 'summary', 'body', 'url', 'videoUrl', 'active', 'clientAccess'] as const) if (input[k] !== undefined) (data as Record<string, unknown>)[k] = input[k];
      if (input.parentId !== undefined && kind === 'product_family') data.parentId = input.parentId;
      if (input.details !== undefined) data.details = detailsFor(kind, { ...(row.details as OrgShowcaseDetails), ...input.details }) as Prisma.InputJsonValue;
      if (input.links !== undefined) data.links = input.links as unknown as Prisma.InputJsonValue;
      if (input.documentIds !== undefined) data.documentIds = [...new Set(input.documentIds)];
      if (clientIds) data.clientIds = clientIds;
      const next = await tx.orgShowcaseItem.update({ where: { id: row.id }, data });
      if (kind === 'social') await this.syncSocials(tx, auth.tenantId);
      await this.log(tx, auth, 'organization.showcase_updated', { itemId: row.id, kind, title: next.title, fields: Object.keys(input) }, meta);
      return (await this.rows(tx, auth.tenantId, [next], { visibility: { in: visibleAudiences(access) } }))[0]!;
    });
  }

  reorder(auth: AuthContext, input: z.output<typeof orgShowcaseOrderSchema>, meta: RequestMeta): Promise<void> {
    return this.prisma.run(auth, async (tx) => {
      assertEdit(await orgAccessOf(tx, auth));
      const rows = await tx.orgShowcaseItem.findMany({ where: { tenantId: auth.tenantId, kind: input.kind, ...(input.kind === 'product_family' ? { parentId: input.parentId ?? null } : {}) }, select: { id: true } });
      const mine = new Set(rows.map((r) => r.id));
      if (input.ids.some((id) => !mine.has(id))) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Showcase card not found.' });
      // Cards left out of the list keep their place after the ones sent.
      const order = [...input.ids, ...rows.map((r) => r.id).filter((id) => !input.ids.includes(id))];
      for (let i = 0; i < order.length; i++) await tx.orgShowcaseItem.update({ where: { id: order[i]! }, data: { sortOrder: i } });
      if (input.kind === 'social') await this.syncSocials(tx, auth.tenantId);
      await this.log(tx, auth, 'organization.showcase_reordered', { kind: input.kind, count: order.length }, meta);
    });
  }

  remove(auth: AuthContext, id: string, meta: RequestMeta): Promise<void> {
    return this.prisma.run(auth, async (tx) => {
      assertDelete(await orgAccessOf(tx, auth));
      const row = await this.item(tx, auth.tenantId, id);
      // A platform's product families go with it.
      const children = row.kind === 'platform' ? await tx.orgShowcaseItem.deleteMany({ where: { tenantId: auth.tenantId, parentId: row.id } }) : { count: 0 };
      await tx.orgShowcaseItem.delete({ where: { id: row.id } });
      if (row.kind === 'social') await this.syncSocials(tx, auth.tenantId);
      await this.log(tx, auth, 'organization.showcase_removed', { itemId: row.id, kind: row.kind, title: row.title, children: children.count }, meta);
    });
  }

  image(auth: AuthContext, id: string): Promise<{ contentType: string; data: Buffer }> {
    return this.prisma.run(auth, async (tx) => imageOf(await this.item(tx, auth.tenantId, id)));
  }

  setImage(auth: AuthContext, id: string, data: Buffer, meta: RequestMeta): Promise<OrgShowcaseItem> {
    const sniffed = sniffImage(data);
    if (!sniffed || !(ORG_SHOWCASE_IMAGE_TYPES as readonly string[]).includes(sniffed.contentType)) {
      throw new BadRequestException({ code: 'UNSUPPORTED_FILE', message: 'Upload a PNG, JPEG, WebP, GIF or SVG picture.' });
    }
    return this.prisma.run(auth, async (tx) => {
      const access = await orgAccessOf(tx, auth);
      assertEdit(access);
      const row = await this.item(tx, auth.tenantId, id);
      const next = await tx.orgShowcaseItem.update({ where: { id: row.id }, data: { imageData: new Uint8Array(data), imageContentType: sniffed.contentType, imageUpdatedAt: new Date(), updatedById: auth.userId } });
      await this.log(tx, auth, 'organization.showcase_updated', { itemId: row.id, kind: row.kind, title: row.title, fields: ['image'] }, meta);
      return (await this.rows(tx, auth.tenantId, [next], { visibility: { in: visibleAudiences(access) } }))[0]!;
    });
  }

  removeImage(auth: AuthContext, id: string, meta: RequestMeta): Promise<OrgShowcaseItem> {
    return this.prisma.run(auth, async (tx) => {
      const access = await orgAccessOf(tx, auth);
      assertEdit(access);
      const row = await this.item(tx, auth.tenantId, id);
      const next = await tx.orgShowcaseItem.update({ where: { id: row.id }, data: { imageData: null, imageContentType: null, imageUpdatedAt: null, updatedById: auth.userId } });
      await this.log(tx, auth, 'organization.showcase_updated', { itemId: row.id, kind: row.kind, title: row.title, fields: ['image'] }, meta);
      return (await this.rows(tx, auth.tenantId, [next], { visibility: { in: visibleAudiences(access) } }))[0]!;
    });
  }

  /**
   * Fills My Organization from a company record of the CRM: profile fields that are still empty, and the company's
   * employees as Our team cards (people already there are left alone). It reads what the record holds; it does not run
   * company auto-fill.
   */
  importCompany(auth: AuthContext, input: z.output<typeof orgImportCompanySchema>, meta: RequestMeta): Promise<OrgImportCompanyResult> {
    return this.prisma.run(auth, async (tx) => {
      assertEdit(await orgAccessOf(tx, auth));
      const c = await tx.company.findFirst({ where: { tenantId: auth.tenantId, id: input.companyId, deletedAt: null } });
      if (!c) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Company not found.' });
      const filled: string[] = [];
      if (input.profile) {
        const p = await tx.orgProfile.findUnique({ where: { tenantId: auth.tenantId } });
        const data: Record<string, unknown> = {};
        const empty = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);
        const offer = (key: string, value: unknown) => {
          if (empty(value)) return;
          if (!p || empty((p as Record<string, unknown>)[key])) {
            data[key] = value;
            filled.push(key);
          }
        };
        offer('legalName', c.legalName);
        offer('website', c.website ?? (c.domain ? `https://${c.domain}` : null));
        offer('industry', c.industry);
        offer('foundedYear', c.foundedYear);
        offer('employeeCount', c.employeeCount);
        offer('companySize', c.companySize);
        offer('services', c.services);
        offer('products', c.products);
        const socials = [...(Array.isArray(c.socialLinks) ? (c.socialLinks as SocialLink[]) : [])];
        if (c.linkedinUrl && !socials.some((s) => s.platform === 'linkedin')) socials.unshift({ platform: 'linkedin', url: c.linkedinUrl });
        offer('socialLinks', socials);
        if (c.primaryPhone) offer('phones', [{ value: c.primaryPhone, label: null }]);
        if (c.primaryEmail) offer('emails', [{ value: c.primaryEmail.toLowerCase(), label: null }]);
        if (c.address || c.city || c.country) offer('registeredAddress', { label: null, country: c.country ?? null, state: c.state ?? null, city: c.city ?? null, address: c.address ?? null, postalCode: c.postalCode ?? null });
        if (p) {
          if (filled.length) await tx.orgProfile.update({ where: { tenantId: auth.tenantId }, data: { ...(data as Prisma.OrgProfileUncheckedUpdateInput), updatedById: auth.userId } });
        } else {
          await tx.orgProfile.create({ data: { ...(data as Prisma.OrgProfileUncheckedCreateInput), tenantId: auth.tenantId, brandName: c.name, sharedSections: ['overview', 'services', 'contact', 'addresses', 'links'], createdById: auth.userId, updatedById: auth.userId } });
          filled.unshift('brandName');
        }
        // Social links brought in show under Connect with us too.
        if (filled.includes('socialLinks')) {
          const p2 = await tx.orgProfile.findUnique({ where: { tenantId: auth.tenantId }, select: { socialsImportedAt: true } });
          if (p2?.socialsImportedAt) {
            const have = await tx.orgShowcaseItem.findMany({ where: { tenantId: auth.tenantId, kind: 'social' }, select: { details: true } });
            let order = have.length;
            for (const s of socials) {
              if (have.some((h) => (h.details as OrgShowcaseDetails | null)?.platform === s.platform)) continue;
              await tx.orgShowcaseItem.create({ data: { tenantId: auth.tenantId, kind: 'social', title: platformName(s.platform), url: s.url, details: { platform: s.platform }, sortOrder: order++, clientAccess: 'ALL', createdById: auth.userId, updatedById: auth.userId } });
            }
          }
        }
      }
      let added = 0;
      let skipped = 0;
      if (input.team) {
        const people = await tx.contact.findMany({ where: { tenantId: auth.tenantId, companyId: c.id, deletedAt: null }, orderBy: { createdAt: 'asc' }, take: 500 });
        const team = await tx.orgShowcaseItem.findMany({ where: { tenantId: auth.tenantId, kind: 'team' }, select: { title: true, details: true, sortOrder: true } });
        const seen = new Set(
          team.flatMap((t) => {
            const d = (t.details ?? {}) as OrgShowcaseDetails;
            return [t.title.trim().toLowerCase(), d.email ?? '', d.linkedinUrl?.toLowerCase() ?? ''].filter(Boolean);
          }),
        );
        let order = Math.max(-1, ...team.map((t) => t.sortOrder)) + 1;
        for (const person of people) {
          const name = [person.firstName, person.lastName].filter(Boolean).join(' ').trim();
          if (!name) continue;
          const keys = [name.toLowerCase(), person.email?.toLowerCase() ?? '', person.linkedinUrl?.toLowerCase() ?? ''].filter(Boolean);
          if (keys.some((k) => seen.has(k))) {
            skipped++;
            continue;
          }
          keys.forEach((k) => seen.add(k));
          const details = detailsFor('team', {
            department: person.department ?? null,
            email: person.email?.toLowerCase() ?? null,
            phone: person.phone && /^\+?[0-9 ().-]{6,}$/.test(person.phone) ? person.phone : null,
            linkedinUrl: person.linkedinUrl && /^https?:\/\//i.test(person.linkedinUrl) ? person.linkedinUrl : null,
            // Contact details stay inside the organisation until someone ticks them for clients.
            showEmail: false,
            showPhone: false,
          });
          await tx.orgShowcaseItem.create({
            data: { tenantId: auth.tenantId, kind: 'team', title: name.slice(0, 200), subtitle: person.jobTitle?.slice(0, 200) ?? null, details: details as Prisma.InputJsonValue, links: [], sortOrder: order++, clientAccess: 'ALL', createdById: auth.userId, updatedById: auth.userId },
          });
          added++;
        }
        await this.log(tx, auth, 'organization.team_imported', { companyId: c.id, title: c.name, added, skipped }, meta);
      }
      if (input.profile && filled.length) await this.log(tx, auth, 'organization.company_imported', { companyId: c.id, title: c.name, fields: filled }, meta);
      return { filled, added, skipped };
    });
  }
}

export function imageOf(row: { imageData: Uint8Array | null; imageContentType: string | null }): { contentType: string; data: Buffer } {
  if (!row.imageData || !row.imageContentType) throw new NotFoundException({ code: 'NOT_FOUND', message: 'No picture yet.' });
  return { contentType: row.imageContentType, data: Buffer.from(row.imageData) };
}

const PLATFORM_NAMES: Record<string, string> = { linkedin: 'LinkedIn', x: 'X (Twitter)', facebook: 'Facebook', instagram: 'Instagram', youtube: 'YouTube', whatsapp: 'WhatsApp', tiktok: 'TikTok', github: 'GitHub', telegram: 'Telegram' };
function platformName(p: string): string {
  return PLATFORM_NAMES[p] ?? p.charAt(0).toUpperCase() + p.slice(1);
}

export { ORG_SHOWCASE_KINDS };
