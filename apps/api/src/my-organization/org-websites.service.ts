import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma, TenantTx } from '@dealflow/database';
import {
  ORG_SHOWCASE_IMAGE_TYPES,
  ORG_WEBSITE_CATEGORIES,
  ORG_WEBSITE_MAX,
  type OrgFact,
  type OrgWebsite,
  type OrgWebsiteCategory,
  type OrgWebsiteSocialLink,
  type orgWebsiteInputSchema,
  type orgWebsiteOrderSchema,
  type orgWebsiteUpdateSchema,
  websiteDomain,
  type z,
} from '@dealflow/types';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../common/auth-context';
import { PrismaService } from '../common/prisma.service';
import { sniffImage } from '../crm/company-logo-finder';
import { MyOrganizationService, names, ORG_ENTITY } from './my-organization.service';
import { assertDelete, assertEdit, orgAccessOf } from './org-access';

export type WebsiteRow = NonNullable<Awaited<ReturnType<TenantTx['orgWebsite']['findFirst']>>>;

export function factsOf(v: unknown): OrgFact[] {
  return Array.isArray(v) ? (v as OrgFact[]).filter((f) => f && typeof f.label === 'string' && typeof f.value === 'string') : [];
}
export function socialsOf(v: unknown): OrgWebsiteSocialLink[] {
  return Array.isArray(v) ? (v as OrgWebsiteSocialLink[]).filter((s) => s && typeof s.platform === 'string' && typeof s.url === 'string') : [];
}

/** A website profile as the team sees it. `logoBase` is where its logo is served (the team's or the client's API). */
export function websiteOf(r: WebsiteRow, updatedBy: { id: string; name: string } | null, logoBase = '/api/v1/organization/websites'): OrgWebsite {
  return {
    id: r.id,
    name: r.name,
    url: r.url,
    domain: websiteDomain(r.url),
    tagline: r.tagline,
    shortDescription: r.shortDescription,
    description: r.description,
    category: ((ORG_WEBSITE_CATEGORIES as readonly string[]).includes(r.category) ? r.category : 'other') as OrgWebsiteCategory,
    features: r.features,
    usps: r.usps,
    targetAudience: r.targetAudience,
    countries: r.countries,
    worldwide: r.worldwide,
    facts: factsOf(r.facts),
    socials: socialsOf(r.socials),
    status: r.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE',
    brandColor: r.brandColor,
    logoUrl: r.logoUpdatedAt ? `${logoBase}/${r.id}/logo?v=${r.logoUpdatedAt.getTime().toString(36)}` : null,
    sortOrder: r.sortOrder,
    clientAccess: r.clientAccess === 'INTERNAL' || r.clientAccess === 'SELECTED' ? r.clientAccess : 'ALL',
    clientIds: r.clientIds,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    updatedBy,
  };
}

/**
 * Company websites & digital presence (ADR 0152): the organisation's websites, brands and platforms as profile cards,
 * each with its own logo, story, features, USPs, audience, countries, facts and social links. Same rules as the rest
 * of My Organization: everyone reads, Edit on Administration changes, Delete on Administration removes.
 */
@Injectable()
export class OrgWebsitesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly org: MyOrganizationService,
  ) {}

  private log(tx: TenantTx, auth: AuthContext, action: string, metadata: Record<string, unknown>, meta?: RequestMeta) {
    return this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action, entityType: ORG_ENTITY, entityId: auth.tenantId, metadata, meta });
  }

  private async rows(tx: TenantTx, rows: WebsiteRow[]): Promise<OrgWebsite[]> {
    const people = await names(tx, rows.map((r) => r.updatedById));
    return rows.map((r) => websiteOf(r, r.updatedById ? (people.get(r.updatedById) ?? null) : null));
  }

  private async one(tx: TenantTx, tenantId: string, id: string): Promise<WebsiteRow> {
    const r = await tx.orgWebsite.findFirst({ where: { id, tenantId } });
    if (!r) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Website not found.' });
    return r;
  }

  list(auth: AuthContext): Promise<OrgWebsite[]> {
    return this.prisma.run(auth, async (tx) => this.rows(tx, await tx.orgWebsite.findMany({ where: { tenantId: auth.tenantId }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }], take: ORG_WEBSITE_MAX })));
  }

  private data(input: z.output<typeof orgWebsiteUpdateSchema>): Prisma.OrgWebsiteUncheckedUpdateInput {
    const { clientIds: _c, ...rest } = input;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rest)) if (v !== undefined) out[k] = v;
    if (input.clientAccess && input.clientAccess !== 'SELECTED') out.clientIds = [];
    return out as Prisma.OrgWebsiteUncheckedUpdateInput;
  }

  create(auth: AuthContext, input: z.output<typeof orgWebsiteInputSchema>, meta: RequestMeta): Promise<OrgWebsite> {
    return this.prisma.run(auth, async (tx) => {
      assertEdit(await orgAccessOf(tx, auth));
      const count = await tx.orgWebsite.count({ where: { tenantId: auth.tenantId } });
      if (count >= ORG_WEBSITE_MAX) throw new BadRequestException({ code: 'LIMIT_REACHED', message: `An organization can have up to ${ORG_WEBSITE_MAX} website profiles.` });
      const clientIds = (await this.org.checkClients(tx, auth.tenantId, input.clientIds)) ?? [];
      const last = await tx.orgWebsite.findFirst({ where: { tenantId: auth.tenantId }, orderBy: { sortOrder: 'desc' }, select: { sortOrder: true } });
      const row = await tx.orgWebsite.create({
        data: {
          ...(this.data(input) as Prisma.OrgWebsiteUncheckedCreateInput),
          tenantId: auth.tenantId,
          name: input.name,
          url: input.url,
          clientIds: input.clientAccess === 'SELECTED' ? clientIds : [],
          sortOrder: (last?.sortOrder ?? -1) + 1,
          createdById: auth.userId,
          updatedById: auth.userId,
        },
      });
      await this.log(tx, auth, 'organization.website_added', { websiteId: row.id, title: row.name, url: row.url }, meta);
      return (await this.rows(tx, [row]))[0]!;
    });
  }

  update(auth: AuthContext, id: string, input: z.output<typeof orgWebsiteUpdateSchema>, meta: RequestMeta): Promise<OrgWebsite> {
    return this.prisma.run(auth, async (tx) => {
      assertEdit(await orgAccessOf(tx, auth));
      const row = await this.one(tx, auth.tenantId, id);
      const data = this.data(input);
      const clientIds = await this.org.checkClients(tx, auth.tenantId, input.clientIds);
      if (clientIds && (input.clientAccess ?? row.clientAccess) === 'SELECTED') data.clientIds = clientIds;
      data.updatedById = auth.userId;
      const next = await tx.orgWebsite.update({ where: { id: row.id }, data });
      const fields = Object.keys(input);
      const action = fields.length === 1 && fields[0] === 'status' ? 'organization.website_status' : 'organization.website_updated';
      await this.log(tx, auth, action, { websiteId: row.id, title: next.name, fields, status: next.status }, meta);
      return (await this.rows(tx, [next]))[0]!;
    });
  }

  reorder(auth: AuthContext, input: z.output<typeof orgWebsiteOrderSchema>, meta: RequestMeta): Promise<OrgWebsite[]> {
    return this.prisma.run(auth, async (tx) => {
      assertEdit(await orgAccessOf(tx, auth));
      const rows = await tx.orgWebsite.findMany({ where: { tenantId: auth.tenantId }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }], select: { id: true } });
      const mine = new Set(rows.map((r) => r.id));
      if (input.ids.some((id) => !mine.has(id))) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Website not found.' });
      const order = [...input.ids, ...rows.map((r) => r.id).filter((id) => !input.ids.includes(id))];
      for (let i = 0; i < order.length; i++) await tx.orgWebsite.update({ where: { id: order[i]! }, data: { sortOrder: i } });
      await this.log(tx, auth, 'organization.websites_reordered', { count: order.length }, meta);
      return this.rows(tx, await tx.orgWebsite.findMany({ where: { tenantId: auth.tenantId }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] }));
    });
  }

  remove(auth: AuthContext, id: string, meta: RequestMeta): Promise<void> {
    return this.prisma.run(auth, async (tx) => {
      assertDelete(await orgAccessOf(tx, auth));
      const row = await this.one(tx, auth.tenantId, id);
      await tx.orgWebsite.delete({ where: { id: row.id } });
      await this.log(tx, auth, 'organization.website_removed', { websiteId: row.id, title: row.name }, meta);
    });
  }

  logo(auth: AuthContext, id: string): Promise<{ contentType: string; data: Buffer }> {
    return this.prisma.run(auth, async (tx) => logoOf(await this.one(tx, auth.tenantId, id)));
  }

  setLogo(auth: AuthContext, id: string, data: Buffer, meta: RequestMeta): Promise<OrgWebsite> {
    const sniffed = sniffImage(data);
    if (!sniffed || !(ORG_SHOWCASE_IMAGE_TYPES as readonly string[]).includes(sniffed.contentType)) {
      throw new BadRequestException({ code: 'UNSUPPORTED_FILE', message: 'Upload a PNG, JPEG, WebP, GIF or SVG logo.' });
    }
    return this.prisma.run(auth, async (tx) => {
      assertEdit(await orgAccessOf(tx, auth));
      const row = await this.one(tx, auth.tenantId, id);
      const next = await tx.orgWebsite.update({ where: { id: row.id }, data: { logoData: new Uint8Array(data), logoContentType: sniffed.contentType, logoUpdatedAt: new Date(), updatedById: auth.userId } });
      await this.log(tx, auth, 'organization.website_updated', { websiteId: row.id, title: row.name, fields: ['logo'] }, meta);
      return (await this.rows(tx, [next]))[0]!;
    });
  }

  removeLogo(auth: AuthContext, id: string, meta: RequestMeta): Promise<OrgWebsite> {
    return this.prisma.run(auth, async (tx) => {
      assertEdit(await orgAccessOf(tx, auth));
      const row = await this.one(tx, auth.tenantId, id);
      const next = await tx.orgWebsite.update({ where: { id: row.id }, data: { logoData: null, logoContentType: null, logoUpdatedAt: null, updatedById: auth.userId } });
      await this.log(tx, auth, 'organization.website_updated', { websiteId: row.id, title: row.name, fields: ['logo'] }, meta);
      return (await this.rows(tx, [next]))[0]!;
    });
  }
}

export function logoOf(row: { logoData: Uint8Array | null; logoContentType: string | null }): { contentType: string; data: Buffer } {
  if (!row.logoData || !row.logoContentType) throw new NotFoundException({ code: 'NOT_FOUND', message: 'No logo yet.' });
  return { contentType: row.logoContentType, data: Buffer.from(row.logoData) };
}
