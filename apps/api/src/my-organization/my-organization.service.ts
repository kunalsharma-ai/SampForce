import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma, TenantTx } from '@dealflow/database';
import {
  DEFAULT_SHARED_SECTIONS,
  ORG_ACTIVITY_LABELS,
  ORG_DOCUMENT_CATEGORIES,
  ORG_DOCUMENT_CATEGORY_LABELS,
  ORG_PREVIEW_TYPES,
  ORG_SHARE_SECTIONS,
  ORG_SHOWCASE_KINDS,
  type OrgCategoryRow,
  type OrgClientAccess,
  type OrgDocumentLinkInput,
  type OrgDocumentStatus,
  type OrgShowcaseKind,
  orgCategoryLabel,
  orgClientAccessOf,
  orgMediaKind,
  type OrgAccess,
  type OrgActivityRow,
  type OrgAddress,
  type OrgCredentialInput,
  type OrgCredentialRow,
  type OrgCredentialSecret,
  type OrgCredentialUpdate,
  type OrgDocumentDetail,
  type OrgDocumentMeta,
  type OrgDocumentQuery,
  type OrgDocumentRow,
  type OrgDocumentUpdate,
  type OrgDocumentVisibility,
  type OrgOverview,
  type OrgProfile,
  type OrgProfileInput,
  type OrgShareSection,
  orgCompleteness,
  orgExpiryStatus,
} from '@dealflow/types';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../common/auth-context';
import { SECRET_BOX, type SecretBox } from '../common/crypto';
import { PrismaService } from '../common/prisma.service';
import { sniffImage } from '../crm/company-logo-finder';
import { assertCredentials, assertDelete, assertEdit, credentialAudiences, orgAccessOf, visibleAudiences } from './org-access';
import { checkUpload, deleteChunks, readVersion, type StoredFile, storeVersion, type UploadedFile } from './org-files';

export type { UploadedFile } from './org-files';

type Ref = { id: string; name: string };
type ProfileRow = NonNullable<Awaited<ReturnType<TenantTx['orgProfile']['findUnique']>>>;
type DocRow = NonNullable<Awaited<ReturnType<TenantTx['orgDocument']['findFirst']>>>;

/** Custom categories of an organisation, as `{ key: 'custom:<id>', label }`. */
export async function customCategories(tx: TenantTx, tenantId: string): Promise<{ key: string; label: string }[]> {
  const rows = await tx.orgDocumentCategory.findMany({ where: { tenantId }, orderBy: { label: 'asc' }, select: { id: true, label: true } });
  return rows.map((r) => ({ key: `custom:${r.id}`, label: r.label }));
}

/** The fields of the client access a document change asks for, kept in step with ADR 0100's approval flag. */
function clientAccessChange(input: { clientAccess?: OrgClientAccess; clientShareable?: boolean; clientIds?: string[] }, before: { clientAccess?: string | null; clientShareable: boolean } | null) {
  const current = before ? orgClientAccessOf(before) : 'INTERNAL';
  let next: OrgClientAccess = current;
  if (input.clientAccess) next = input.clientAccess;
  else if (input.clientShareable !== undefined) next = input.clientShareable ? (current === 'INTERNAL' ? 'ALL' : current) : 'INTERNAL';
  return { clientAccess: next, clientShareable: next !== 'INTERNAL', changed: next !== current || !before, clientIds: input.clientIds };
}

/** The organisation's day, for expiry: UTC is close enough for a 30-day warning. */
export const todayIso = (now = new Date()) => now.toISOString().slice(0, 10);

export const ORG_ENTITY = 'organization';

/**
 * My Organization (ADR 0100): the organisation's own profile, its documents with versions, its sealed credentials and
 * its activity history. One record per organisation, read by every workspace; what each caller may do comes from
 * orgAccessOf on every call.
 */
@Injectable()
export class MyOrganizationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(SECRET_BOX) private readonly box: SecretBox,
  ) {}

  private log(tx: TenantTx, auth: AuthContext, action: string, metadata: Record<string, unknown>, meta?: RequestMeta) {
    return this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action, entityType: ORG_ENTITY, entityId: auth.tenantId, metadata, meta });
  }

  // ─── Profile ───

  overview(auth: AuthContext): Promise<OrgOverview> {
    return this.prisma.run(auth, async (tx) => {
      const access = await orgAccessOf(tx, auth);
      const profile = await this.profileOf(tx, auth.tenantId);
      const docs = await tx.orgDocument.findMany({ where: { tenantId: auth.tenantId, visibility: { in: visibleAudiences(access) } }, select: { category: true, clientShareable: true, expiryDate: true } });
      const today = todayIso();
      const byCategory: Partial<Record<string, number>> = {};
      let expiringSoon = 0;
      let expired = 0;
      for (const d of docs) {
        const cat = d.category;
        byCategory[cat] = (byCategory[cat] ?? 0) + 1;
        const s = orgExpiryStatus(d.expiryDate, today).status;
        if (s === 'expiring') expiringSoon++;
        if (s === 'expired') expired++;
      }
      const audiences = credentialAudiences(access);
      const credentials = audiences.length ? await tx.orgCredential.count({ where: { tenantId: auth.tenantId, access: { in: audiences } } }) : null;
      const active = await tx.orgShare.count({ where: { tenantId: auth.tenantId, revokedAt: null, expiresAt: { gt: new Date() }, ...(access.canEdit ? {} : { createdById: auth.userId }) } });
      const items = await tx.orgShowcaseItem.findMany({ where: { tenantId: auth.tenantId }, select: { kind: true } });
      const showcase: Partial<Record<OrgShowcaseKind, number>> = {};
      for (const i of items) if ((ORG_SHOWCASE_KINDS as readonly string[]).includes(i.kind)) showcase[i.kind as OrgShowcaseKind] = (showcase[i.kind as OrgShowcaseKind] ?? 0) + 1;
      const storage = await tx.orgDocumentVersion.aggregate({ where: { tenantId: auth.tenantId }, _sum: { sizeBytes: true } });
      return {
        profile,
        access,
        documents: { total: docs.length, shareable: docs.filter((d) => d.clientShareable).length, expiringSoon, expired, byCategory },
        credentials,
        shares: { active },
        showcase,
        storageBytes: storage._sum.sizeBytes ?? 0,
      };
    });
  }

  async profileOf(tx: TenantTx, tenantId: string): Promise<OrgProfile> {
    const row = await tx.orgProfile.findUnique({ where: { tenantId } });
    if (row) return this.toProfile(tx, row);
    // Before anyone sets it up, the workspace's own name is the starting point.
    const tenant = await tx.tenant.findUnique({ where: { id: tenantId }, select: { name: true } });
    const empty: Omit<OrgProfile, 'completeness' | 'missing'> = {
      exists: false, brandName: tenant?.name ?? '', legalName: null, tagline: null, description: null, businessActivities: null, services: [], products: [], industriesServed: [], certifications: [],
      companyType: null, companySize: null, employeeCount: null, foundedYear: null, incorporationDate: null, incorporationCountry: null, registrationNumber: null, registrationAuthority: null,
      taxIds: [], registeredAddress: null, offices: [], phones: [], emails: [], website: null, websiteLinks: [], socialLinks: [], keyContacts: [], moreDetails: [], brandColors: [],
      overview: null, mission: null, vision: null, coreValues: [], highlights: [], specialization: null, industry: null, geographicPresence: [], gstNumber: null, cinNumber: null,
      sharedSections: [...DEFAULT_SHARED_SECTIONS], logoUrl: null, updatedAt: null, updatedBy: null,
    };
    return { ...empty, ...orgCompleteness(empty) };
  }

  private async toProfile(tx: TenantTx, r: ProfileRow): Promise<OrgProfile> {
    const by = r.updatedById ? await tx.user.findUnique({ where: { id: r.updatedById }, select: { id: true, name: true } }) : null;
    const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
    const base: Omit<OrgProfile, 'completeness' | 'missing'> = {
      exists: true,
      brandName: r.brandName,
      legalName: r.legalName,
      tagline: r.tagline,
      description: r.description,
      businessActivities: r.businessActivities,
      services: r.services,
      products: r.products,
      industriesServed: r.industriesServed,
      certifications: r.certifications,
      companyType: r.companyType,
      companySize: r.companySize,
      employeeCount: r.employeeCount,
      foundedYear: r.foundedYear,
      incorporationDate: r.incorporationDate,
      incorporationCountry: r.incorporationCountry,
      registrationNumber: r.registrationNumber,
      registrationAuthority: r.registrationAuthority,
      taxIds: arr(r.taxIds),
      registeredAddress: (r.registeredAddress as OrgAddress | null) ?? null,
      offices: arr(r.offices),
      phones: arr(r.phones),
      emails: arr(r.emails),
      website: r.website,
      websiteLinks: arr(r.websiteLinks),
      socialLinks: arr(r.socialLinks),
      keyContacts: arr(r.keyContacts),
      moreDetails: arr(r.moreDetails),
      overview: r.overview ?? null,
      mission: r.mission ?? null,
      vision: r.vision ?? null,
      coreValues: r.coreValues ?? [],
      highlights: r.highlights ?? [],
      specialization: r.specialization ?? null,
      industry: r.industry ?? null,
      geographicPresence: r.geographicPresence ?? [],
      gstNumber: r.gstNumber ?? null,
      cinNumber: r.cinNumber ?? null,
      brandColors: r.brandColors,
      sharedSections: r.sharedSections.filter((s): s is OrgShareSection => (ORG_SHARE_SECTIONS as readonly string[]).includes(s)),
      logoUrl: r.logoUpdatedAt ? `/api/v1/organization/logo?v=${r.logoUpdatedAt.getTime().toString(36)}` : null,
      updatedAt: r.updatedAt.toISOString(),
      updatedBy: by,
    };
    return { ...base, ...orgCompleteness(base) };
  }

  /** Creates the record the first time, then changes only the fields sent. */
  saveProfile(auth: AuthContext, input: OrgProfileInput, meta: RequestMeta): Promise<OrgProfile> {
    return this.prisma.run(auth, async (tx) => {
      assertEdit(await orgAccessOf(tx, auth));
      const before = await tx.orgProfile.findUnique({ where: { tenantId: auth.tenantId } });
      const data = { ...input } as Record<string, unknown>;
      const changed = Object.keys(data);
      if (!before) {
        if (!input.brandName) throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'The request contains invalid fields.', details: [{ path: 'brandName', message: 'Enter your company name' }] });
        await tx.orgProfile.create({
          data: { ...(data as Prisma.OrgProfileUncheckedCreateInput), tenantId: auth.tenantId, brandName: input.brandName, sharedSections: input.sharedSections ?? [...DEFAULT_SHARED_SECTIONS], createdById: auth.userId, updatedById: auth.userId },
        });
        await this.log(tx, auth, 'organization.profile_created', { fields: changed }, meta);
      } else {
        const really = changed.filter((k) => JSON.stringify((before as Record<string, unknown>)[k] ?? null) !== JSON.stringify(data[k] ?? null));
        if (really.length) {
          await tx.orgProfile.update({ where: { tenantId: auth.tenantId }, data: { ...(data as Prisma.OrgProfileUncheckedUpdateInput), updatedById: auth.userId } });
          await this.log(tx, auth, 'organization.profile_updated', { fields: really }, meta);
        }
      }
      return this.profileOf(tx, auth.tenantId);
    });
  }

  logo(auth: AuthContext): Promise<{ contentType: string; data: Buffer }> {
    return this.prisma.run(auth, async (tx) => {
      const r = await tx.orgProfile.findUnique({ where: { tenantId: auth.tenantId }, select: { logoData: true, logoContentType: true } });
      if (!r?.logoData || !r.logoContentType) throw new NotFoundException({ code: 'NOT_FOUND', message: 'No logo yet.' });
      return { contentType: r.logoContentType, data: Buffer.from(r.logoData) };
    });
  }

  uploadLogo(auth: AuthContext, data: Buffer, meta: RequestMeta): Promise<OrgProfile> {
    const sniffed = sniffImage(data);
    if (!sniffed || !['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'].includes(sniffed.contentType)) {
      throw new BadRequestException({ code: 'UNSUPPORTED_FILE', message: 'Upload a PNG, JPEG, WebP or SVG logo.' });
    }
    return this.prisma.run(auth, async (tx) => {
      assertEdit(await orgAccessOf(tx, auth));
      const exists = await tx.orgProfile.findUnique({ where: { tenantId: auth.tenantId }, select: { id: true } });
      if (!exists) throw new BadRequestException({ code: 'PROFILE_MISSING', message: 'Save the organization profile before adding a logo.' });
      await tx.orgProfile.update({ where: { tenantId: auth.tenantId }, data: { logoData: new Uint8Array(data), logoContentType: sniffed.contentType, logoUpdatedAt: new Date(), updatedById: auth.userId } });
      await this.log(tx, auth, 'organization.logo_uploaded', { size: data.length, type: sniffed.contentType }, meta);
      return this.profileOf(tx, auth.tenantId);
    });
  }

  removeLogo(auth: AuthContext, meta: RequestMeta): Promise<OrgProfile> {
    return this.prisma.run(auth, async (tx) => {
      assertEdit(await orgAccessOf(tx, auth));
      const r = await tx.orgProfile.findUnique({ where: { tenantId: auth.tenantId }, select: { logoUpdatedAt: true } });
      if (r?.logoUpdatedAt) {
        await tx.orgProfile.update({ where: { tenantId: auth.tenantId }, data: { logoData: null, logoContentType: null, logoUpdatedAt: null, updatedById: auth.userId } });
        await this.log(tx, auth, 'organization.logo_removed', {}, meta);
      }
      return this.profileOf(tx, auth.tenantId);
    });
  }

  // ─── Documents ───

  /** Checks an upload and settles its type (org-files.ts): any file except programs and scripts. */
  static checkUpload(file: UploadedFile): UploadedFile {
    return checkUpload(file);
  }

  listDocuments(auth: AuthContext, q: OrgDocumentQuery): Promise<OrgDocumentRow[]> {
    return this.prisma.run(auth, async (tx) => {
      const access = await orgAccessOf(tx, auth);
      const where: Prisma.OrgDocumentWhereInput = { tenantId: auth.tenantId, visibility: { in: visibleAudiences(access) } };
      if (q.category) where.category = q.category;
      if (q.shareable) where.clientShareable = q.shareable === 'true';
      const rows = await tx.orgDocument.findMany({ where, orderBy: { createdAt: 'desc' }, take: 2000 });
      let out = await this.docRows(tx, auth.tenantId, rows);
      if (q.expiry) out = out.filter((d) => d.expiry === q.expiry);
      if (q.clientAccess) out = out.filter((d) => d.clientAccess === q.clientAccess);
      if (q.status) out = out.filter((d) => d.status === q.status);
      if (q.media) out = out.filter((d) => d.media === q.media);
      if (q.q) {
        const needle = q.q.toLowerCase();
        out = out.filter((d) => [d.title, d.description, d.issuer, d.referenceNumber, d.file.fileName, d.categoryLabel, d.externalUrl, ...d.tags].some((v) => v?.toLowerCase().includes(needle)));
      }
      if (q.sort === 'title') out.sort((a, b) => a.title.localeCompare(b.title));
      if (q.sort === 'expiry') out.sort((a, b) => (a.expiryDate ?? '9999').localeCompare(b.expiryDate ?? '9999'));
      return out;
    });
  }

  async docRows(tx: TenantTx, tenantId: string, rows: DocRow[]): Promise<OrgDocumentRow[]> {
    if (!rows.length) return [];
    const custom = rows.some((r) => r.category.startsWith('custom:')) ? await customCategories(tx, tenantId) : [];
    const versions = await tx.orgDocumentVersion.findMany({
      where: { tenantId, documentId: { in: rows.map((r) => r.id) } },
      select: { documentId: true, version: true, fileName: true, contentType: true, sizeBytes: true },
    });
    const people = await names(tx, rows.flatMap((r) => [r.createdById, r.updatedById, r.approvedById]));
    const today = todayIso();
    return rows.map((r) => {
      const mine = versions.filter((v) => v.documentId === r.id);
      const cur = r.currentVersion > 0 ? (mine.find((v) => v.version === r.currentVersion) ?? mine.sort((a, b) => b.version - a.version)[0]) : undefined;
      const exp = orgExpiryStatus(r.expiryDate, today);
      const known = (ORG_DOCUMENT_CATEGORIES as readonly string[]).includes(r.category) || custom.some((c) => c.key === r.category);
      const category = known ? r.category : 'other';
      return {
        id: r.id,
        title: r.title,
        category,
        categoryLabel: orgCategoryLabel(category, custom),
        status: (['ACTIVE', 'DRAFT', 'ARCHIVED'].includes(r.status ?? '') ? r.status : 'ACTIVE') as OrgDocumentStatus,
        internalNotes: r.internalNotes ?? null,
        externalUrl: r.externalUrl ?? null,
        clientAccess: orgClientAccessOf(r),
        clientIds: r.clientIds ?? [],
        media: r.externalUrl && !cur ? 'link' : cur ? orgMediaKind(cur.contentType) : 'other',
        description: r.description,
        issuer: r.issuer,
        referenceNumber: r.referenceNumber,
        issueDate: r.issueDate,
        expiryDate: r.expiryDate,
        expiry: exp.status,
        daysLeft: exp.daysLeft,
        tags: r.tags,
        visibility: r.visibility as OrgDocumentVisibility,
        clientShareable: r.clientShareable,
        approvedBy: r.approvedById ? (people.get(r.approvedById) ?? null) : null,
        approvedAt: r.approvedAt?.toISOString() ?? null,
        file: cur
          ? { version: cur.version, fileName: cur.fileName, contentType: cur.contentType, sizeBytes: cur.sizeBytes, previewable: ORG_PREVIEW_TYPES.includes(cur.contentType) }
          : { version: 0, fileName: '', contentType: '', sizeBytes: 0, previewable: false },
        versionCount: mine.length,
        createdBy: r.createdById ? (people.get(r.createdById) ?? null) : null,
        updatedBy: r.updatedById ? (people.get(r.updatedById) ?? null) : null,
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      };
    });
  }

  /** A document the caller may see, or 404 (a document for another audience is not admitted to exist). */
  private async visibleDoc(tx: TenantTx, auth: AuthContext, access: OrgAccess, id: string): Promise<DocRow> {
    const d = await tx.orgDocument.findFirst({ where: { id, tenantId: auth.tenantId, visibility: { in: visibleAudiences(access) } } });
    if (!d) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Document not found.' });
    return d;
  }

  document(auth: AuthContext, id: string): Promise<OrgDocumentDetail> {
    return this.prisma.run(auth, async (tx) => {
      const access = await orgAccessOf(tx, auth);
      return this.detail(tx, auth, await this.visibleDoc(tx, auth, access, id));
    });
  }

  private async detail(tx: TenantTx, auth: AuthContext, d: DocRow): Promise<OrgDocumentDetail> {
    const [row] = await this.docRows(tx, auth.tenantId, [d]);
    const versions = await tx.orgDocumentVersion.findMany({
      where: { tenantId: auth.tenantId, documentId: d.id },
      orderBy: { version: 'desc' },
      select: { id: true, version: true, fileName: true, contentType: true, sizeBytes: true, note: true, uploadedById: true, createdAt: true },
    });
    const people = await names(tx, versions.map((v) => v.uploadedById));
    return {
      ...row!,
      versions: versions.map((v) => ({ id: v.id, version: v.version, fileName: v.fileName, contentType: v.contentType, sizeBytes: v.sizeBytes, note: v.note, uploadedBy: v.uploadedById ? (people.get(v.uploadedById) ?? null) : null, createdAt: v.createdAt.toISOString() })),
    };
  }

  /** A custom category must exist in this organisation; built-in ones always do. */
  private async checkCategory(tx: TenantTx, tenantId: string, category: string | undefined): Promise<void> {
    if (!category?.startsWith('custom:')) return;
    const exists = await tx.orgDocumentCategory.findFirst({ where: { tenantId, id: category.slice(7) }, select: { id: true } });
    if (!exists) throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'The request contains invalid fields.', details: [{ path: 'category', message: 'Pick a category' }] });
  }

  /** Client ids a document or card names must be this organisation's client accounts. */
  async checkClients(tx: TenantTx, tenantId: string, ids: string[] | undefined): Promise<string[] | undefined> {
    if (!ids) return undefined;
    const unique = [...new Set(ids)];
    if (!unique.length) return [];
    const found = await tx.clientAccount.count({ where: { tenantId, id: { in: unique }, deletedAt: null } });
    if (found !== unique.length) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Client not found.' });
    return unique;
  }

  uploadDocument(auth: AuthContext, meta0: OrgDocumentMeta, file: UploadedFile, meta: RequestMeta): Promise<OrgDocumentDetail> {
    const f = MyOrganizationService.checkUpload(file);
    return this.createDocument(auth, meta0, { file: f }, meta);
  }

  /** A document that is a link to a file kept elsewhere: no upload, nothing stored but the address. */
  addLink(auth: AuthContext, input: OrgDocumentLinkInput, meta: RequestMeta): Promise<OrgDocumentDetail> {
    const { url, ...rest } = input;
    return this.createDocument(auth, rest, { url }, meta);
  }

  private createDocument(auth: AuthContext, meta0: OrgDocumentMeta, source: { file: UploadedFile } | { url: string }, meta: RequestMeta): Promise<OrgDocumentDetail> {
    return this.prisma.run(auth, async (tx) => {
      const access = await orgAccessOf(tx, auth);
      assertEdit(access);
      const visibility = meta0.visibility ?? 'ALL';
      if (!visibleAudiences(access).includes(visibility)) throw new BadRequestException({ code: 'INVALID_SETTING', message: 'You can only keep a document for workspaces you are part of.' });
      await this.checkCategory(tx, auth.tenantId, meta0.category);
      const clientIds = (await this.checkClients(tx, auth.tenantId, meta0.clientIds)) ?? [];
      const ca = clientAccessChange({ clientAccess: meta0.clientAccess, clientShareable: meta0.clientShareable ?? false }, null);
      const shareable = ca.clientShareable;
      const isLink = 'url' in source;
      const doc = await tx.orgDocument.create({
        data: {
          tenantId: auth.tenantId,
          title: meta0.title,
          category: meta0.category,
          description: meta0.description ?? null,
          issuer: meta0.issuer ?? null,
          referenceNumber: meta0.referenceNumber ?? null,
          issueDate: meta0.issueDate ?? null,
          expiryDate: meta0.expiryDate ?? null,
          tags: meta0.tags ?? [],
          visibility,
          clientShareable: shareable,
          clientAccess: ca.clientAccess,
          clientIds,
          status: meta0.status ?? 'ACTIVE',
          internalNotes: meta0.internalNotes ?? null,
          externalUrl: isLink ? source.url : null,
          approvedById: shareable ? auth.userId : null,
          approvedAt: shareable ? new Date() : null,
          currentVersion: isLink ? 0 : 1,
          remindedFor: null,
          createdById: auth.userId,
          updatedById: auth.userId,
        },
      });
      if (isLink) {
        await this.log(tx, auth, 'organization.document_linked', { documentId: doc.id, title: doc.title, category: doc.category, url: source.url, clientAccess: ca.clientAccess }, meta);
      } else {
        const f = source.file;
        await storeVersion(tx, versionBase(auth, doc.id, 1, null), f);
        await this.log(tx, auth, 'organization.document_uploaded', { documentId: doc.id, title: doc.title, category: doc.category, fileName: f.name, size: f.data.length, clientShareable: shareable, clientAccess: ca.clientAccess }, meta);
      }
      return this.detail(tx, auth, doc);
    });
  }

  updateDocument(auth: AuthContext, id: string, input: OrgDocumentUpdate, meta: RequestMeta): Promise<OrgDocumentDetail> {
    return this.prisma.run(auth, async (tx) => {
      const access = await orgAccessOf(tx, auth);
      assertEdit(access);
      const d = await this.visibleDoc(tx, auth, access, id);
      if (input.visibility && !visibleAudiences(access).includes(input.visibility)) throw new BadRequestException({ code: 'INVALID_SETTING', message: 'You can only keep a document for workspaces you are part of.' });
      await this.checkCategory(tx, auth.tenantId, input.category);
      const clientIds = await this.checkClients(tx, auth.tenantId, input.clientIds);
      if (input.externalUrl !== undefined && d.currentVersion > 0 && input.externalUrl) throw new BadRequestException({ code: 'INVALID_SETTING', message: 'This document holds a file. Upload a new version instead of a link.' });
      if (input.externalUrl === null && d.currentVersion === 0) throw new BadRequestException({ code: 'INVALID_SETTING', message: 'A link document needs its address.' });
      const { clientAccess: _a, clientShareable: _s, clientIds: _c, ...plain } = input;
      const data: Prisma.OrgDocumentUncheckedUpdateInput = { ...plain, updatedById: auth.userId };
      if (clientIds) data.clientIds = clientIds;
      const ca = input.clientAccess !== undefined || input.clientShareable !== undefined ? clientAccessChange(input, d) : null;
      const approving = !!ca && ca.clientShareable !== d.clientShareable;
      if (ca) Object.assign(data, { clientAccess: ca.clientAccess, clientShareable: ca.clientShareable });
      if (approving) Object.assign(data, ca!.clientShareable ? { approvedById: auth.userId, approvedAt: new Date() } : { approvedById: null, approvedAt: null });
      // The expiry date changed: a new reminder is due for the new date.
      if (input.expiryDate !== undefined && input.expiryDate !== d.expiryDate) data.remindedFor = null;
      const next = await tx.orgDocument.update({ where: { id: d.id }, data });
      const fields = Object.keys(input).filter((k) => k !== 'clientShareable');
      if (fields.length) await this.log(tx, auth, 'organization.document_updated', { documentId: d.id, title: next.title, fields, ...(ca ? { clientAccess: ca.clientAccess } : {}) }, meta);
      if (approving) await this.log(tx, auth, ca!.clientShareable ? 'organization.document_approved' : 'organization.document_unapproved', { documentId: d.id, title: next.title }, meta);
      return this.detail(tx, auth, next);
    });
  }

  /** Replaces the file with a new version. Earlier versions stay, so the record of what was sent before is kept. */
  replaceDocument(auth: AuthContext, id: string, file: UploadedFile, note: string | null, meta: RequestMeta): Promise<OrgDocumentDetail> {
    const f = MyOrganizationService.checkUpload(file);
    return this.prisma.run(auth, async (tx) => {
      const access = await orgAccessOf(tx, auth);
      assertEdit(access);
      const d = await this.visibleDoc(tx, auth, access, id);
      const last = await tx.orgDocumentVersion.findFirst({ where: { tenantId: auth.tenantId, documentId: d.id }, orderBy: { version: 'desc' }, select: { version: true } });
      const version = (last?.version ?? 0) + 1;
      await storeVersion(tx, versionBase(auth, d.id, version, note), f);
      // A link document that gets a file becomes a file document.
      const next = await tx.orgDocument.update({ where: { id: d.id }, data: { currentVersion: version, externalUrl: null, updatedById: auth.userId } });
      await this.log(tx, auth, 'organization.document_replaced', { documentId: d.id, title: d.title, version, fileName: f.name, size: f.data.length }, meta);
      return this.detail(tx, auth, next);
    });
  }

  /**
   * A stored file to send. `logged` is false for the later ranges of one playback, so a video watched in pieces is one
   * download in the history, not dozens.
   */
  download(auth: AuthContext, id: string, version: number | null, meta: RequestMeta, logged = true): Promise<StoredFile> {
    return this.prisma.run(auth, async (tx) => {
      const access = await orgAccessOf(tx, auth);
      const d = await this.visibleDoc(tx, auth, access, id);
      const v = await tx.orgDocumentVersion.findFirst({ where: { tenantId: auth.tenantId, documentId: d.id, version: version ?? d.currentVersion } });
      if (!v) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Document not found.' });
      if (logged) await this.log(tx, auth, 'organization.document_downloaded', { documentId: d.id, title: d.title, version: v.version }, meta);
      return { name: v.fileName, contentType: v.contentType, size: v.sizeBytes, read: (start, end) => this.prisma.run(auth, (t2) => readVersion(t2, v, start, end)) };
    });
  }

  removeDocument(auth: AuthContext, id: string, meta: RequestMeta): Promise<void> {
    return this.prisma.run(auth, async (tx) => {
      const access = await orgAccessOf(tx, auth);
      assertDelete(access);
      const d = await this.visibleDoc(tx, auth, access, id);
      const versions = await tx.orgDocumentVersion.findMany({ where: { tenantId: auth.tenantId, documentId: d.id }, select: { id: true } });
      await deleteChunks(tx, auth.tenantId, versions.map((v) => v.id));
      await tx.orgDocumentVersion.deleteMany({ where: { tenantId: auth.tenantId, documentId: d.id } });
      await tx.orgDocument.delete({ where: { id: d.id } });
      await this.log(tx, auth, 'organization.document_deleted', { documentId: d.id, title: d.title, category: d.category }, meta);
    });
  }

  // ─── Categories ───

  categories(auth: AuthContext): Promise<OrgCategoryRow[]> {
    return this.prisma.run(auth, async (tx) => {
      const access = await orgAccessOf(tx, auth);
      const docs = await tx.orgDocument.findMany({ where: { tenantId: auth.tenantId, visibility: { in: visibleAudiences(access) } }, select: { category: true } });
      const count = new Map<string, number>();
      for (const d of docs) count.set(d.category, (count.get(d.category) ?? 0) + 1);
      const custom = await customCategories(tx, auth.tenantId);
      return [
        ...ORG_DOCUMENT_CATEGORIES.map((key) => ({ key, label: ORG_DOCUMENT_CATEGORY_LABELS[key], custom: false, documents: count.get(key) ?? 0 })),
        ...custom.map((c) => ({ ...c, custom: true, documents: count.get(c.key) ?? 0 })),
      ];
    });
  }

  addCategory(auth: AuthContext, label: string, meta: RequestMeta): Promise<OrgCategoryRow> {
    return this.prisma.run(auth, async (tx) => {
      assertEdit(await orgAccessOf(tx, auth));
      const labelKey = label.trim().toLowerCase();
      if (Object.values(ORG_DOCUMENT_CATEGORY_LABELS).some((l) => l.toLowerCase() === labelKey) || (await tx.orgDocumentCategory.findFirst({ where: { tenantId: auth.tenantId, labelKey }, select: { id: true } }))) {
        throw new ConflictException({ code: 'DUPLICATE', message: 'A category with this name already exists.' });
      }
      const row = await tx.orgDocumentCategory.create({ data: { tenantId: auth.tenantId, label: label.trim(), labelKey, createdById: auth.userId } });
      await this.log(tx, auth, 'organization.category_added', { title: row.label }, meta);
      return { key: `custom:${row.id}`, label: row.label, custom: true, documents: 0 };
    });
  }

  /** Removes a custom category; its documents move to Additional documents. */
  removeCategory(auth: AuthContext, id: string, meta: RequestMeta): Promise<void> {
    return this.prisma.run(auth, async (tx) => {
      assertDelete(await orgAccessOf(tx, auth));
      const row = await tx.orgDocumentCategory.findFirst({ where: { tenantId: auth.tenantId, id } });
      if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Category not found.' });
      const moved = await tx.orgDocument.updateMany({ where: { tenantId: auth.tenantId, category: `custom:${row.id}` }, data: { category: 'other', updatedById: auth.userId } });
      await tx.orgDocumentCategory.delete({ where: { id: row.id } });
      await this.log(tx, auth, 'organization.category_removed', { title: row.label, moved: moved.count }, meta);
    });
  }

  // ─── Credentials ───

  listCredentials(auth: AuthContext): Promise<OrgCredentialRow[]> {
    return this.prisma.run(auth, async (tx) => {
      const audiences = credentialAudiences(await orgAccessOf(tx, auth));
      if (!audiences.length) return [];
      const rows = await tx.orgCredential.findMany({ where: { tenantId: auth.tenantId, access: { in: audiences } }, orderBy: { createdAt: 'desc' }, take: 500 });
      const people = await names(tx, rows.map((r) => r.updatedById));
      return rows.map((r) => credentialRow(r, people));
    });
  }

  addCredential(auth: AuthContext, input: OrgCredentialInput, meta: RequestMeta): Promise<OrgCredentialRow> {
    return this.prisma.run(auth, async (tx) => {
      const access = await orgAccessOf(tx, auth);
      assertCredentials(access);
      const level = input.access ?? 'SUPER';
      if (!credentialAudiences(access).includes(level)) throw new BadRequestException({ code: 'INVALID_SETTING', message: 'You can only keep a credential for workspaces you are part of.' });
      const row = await tx.orgCredential.create({
        data: {
          tenantId: auth.tenantId,
          label: input.label,
          kind: input.kind,
          url: input.url ?? null,
          username: input.username ?? null,
          secretSealed: input.secret ? this.box.seal(input.secret) : null,
          notesSealed: input.notes ? this.box.seal(input.notes) : null,
          access: level,
          createdById: auth.userId,
          updatedById: auth.userId,
        },
      });
      await this.log(tx, auth, 'organization.credential_added', { credentialId: row.id, label: row.label, kind: row.kind, access: level }, meta);
      return credentialRow(row, await names(tx, [auth.userId]));
    });
  }

  private async visibleCredential(tx: TenantTx, auth: AuthContext, access: OrgAccess, id: string) {
    const row = await tx.orgCredential.findFirst({ where: { id, tenantId: auth.tenantId, access: { in: credentialAudiences(access) } } });
    if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Credential not found.' });
    return row;
  }

  updateCredential(auth: AuthContext, id: string, input: OrgCredentialUpdate, meta: RequestMeta): Promise<OrgCredentialRow> {
    return this.prisma.run(auth, async (tx) => {
      const access = await orgAccessOf(tx, auth);
      assertCredentials(access);
      const row = await this.visibleCredential(tx, auth, access, id);
      if (input.access && !credentialAudiences(access).includes(input.access)) throw new BadRequestException({ code: 'INVALID_SETTING', message: 'You can only keep a credential for workspaces you are part of.' });
      const data: Prisma.OrgCredentialUncheckedUpdateInput = { updatedById: auth.userId };
      if (input.label !== undefined) data.label = input.label;
      if (input.kind !== undefined) data.kind = input.kind;
      if (input.url !== undefined) data.url = input.url;
      if (input.username !== undefined) data.username = input.username;
      if (input.access !== undefined) data.access = input.access;
      if (input.notes !== undefined) data.notesSealed = input.notes ? this.box.seal(input.notes) : null;
      if (input.secret) data.secretSealed = this.box.seal(input.secret);
      else if (input.clearSecret) data.secretSealed = null;
      const next = await tx.orgCredential.update({ where: { id: row.id }, data });
      // Which fields changed, never their values.
      const fields = Object.keys(input).filter((k) => k !== 'clearSecret').concat(input.clearSecret ? ['secret'] : []);
      await this.log(tx, auth, 'organization.credential_updated', { credentialId: row.id, label: next.label, fields: [...new Set(fields)] }, meta);
      return credentialRow(next, await names(tx, [auth.userId]));
    });
  }

  /** Opens the sealed secret for one person, once, and writes it in the history. */
  reveal(auth: AuthContext, id: string, meta: RequestMeta): Promise<OrgCredentialSecret> {
    return this.prisma.run(auth, async (tx) => {
      const access = await orgAccessOf(tx, auth);
      const row = await this.visibleCredential(tx, auth, access, id);
      await tx.orgCredential.update({ where: { id: row.id }, data: { lastRevealedAt: new Date() } });
      await this.log(tx, auth, 'organization.credential_revealed', { credentialId: row.id, label: row.label }, meta);
      return { secret: row.secretSealed ? this.box.open(row.secretSealed) : null, notes: row.notesSealed ? this.box.open(row.notesSealed) : null };
    });
  }

  removeCredential(auth: AuthContext, id: string, meta: RequestMeta): Promise<void> {
    return this.prisma.run(auth, async (tx) => {
      const access = await orgAccessOf(tx, auth);
      assertCredentials(access);
      assertDelete(access);
      const row = await this.visibleCredential(tx, auth, access, id);
      await tx.orgCredential.delete({ where: { id: row.id } });
      await this.log(tx, auth, 'organization.credential_deleted', { credentialId: row.id, label: row.label }, meta);
    });
  }

  // ─── Activity history ───

  activity(auth: AuthContext, limit: number): Promise<OrgActivityRow[]> {
    return this.prisma.run(auth, async (tx) => {
      const access = await orgAccessOf(tx, auth);
      const rows = await tx.auditLog.findMany({
        where: { tenantId: auth.tenantId, entityType: ORG_ENTITY, entityId: auth.tenantId, outcome: 'DONE' },
        orderBy: { createdAt: 'desc' },
        take: Math.min(Math.max(limit, 1), 200) * 2,
      });
      // People who may not see credentials do not see what happens to them either.
      const shown = rows.filter((r) => access.canSeeCredentials || !r.action.startsWith('organization.credential_')).slice(0, Math.min(Math.max(limit, 1), 200));
      const people = await names(tx, shown.map((r) => r.actorUserId));
      return shown.map((r) => {
        const m = (r.metadata ?? {}) as Record<string, unknown>;
        const subject = typeof m.title === 'string' ? m.title : typeof m.label === 'string' ? m.label : typeof m.recipient === 'string' ? m.recipient : null;
        return {
          id: r.id,
          action: r.action,
          label: ORG_ACTIVITY_LABELS[r.action] ?? r.action,
          actor: r.actorUserId ? (people.get(r.actorUserId) ?? null) : null,
          subject,
          details: m,
          createdAt: r.createdAt.toISOString(),
        };
      });
    });
  }
}

function versionBase(auth: AuthContext, documentId: string, version: number, note: string | null) {
  return { tenantId: auth.tenantId, documentId, version, note, uploadedById: auth.userId };
}

function credentialRow(r: NonNullable<Awaited<ReturnType<TenantTx['orgCredential']['findFirst']>>>, people: Map<string, Ref>): OrgCredentialRow {
  return {
    id: r.id,
    label: r.label,
    kind: r.kind as OrgCredentialRow['kind'],
    url: r.url,
    username: r.username,
    hasSecret: !!r.secretSealed,
    hasNotes: !!r.notesSealed,
    access: r.access as OrgCredentialRow['access'],
    lastRevealedAt: r.lastRevealedAt?.toISOString() ?? null,
    updatedBy: r.updatedById ? (people.get(r.updatedById) ?? null) : null,
    updatedAt: r.updatedAt.toISOString(),
  };
}

export async function names(tx: TenantTx, ids: (string | null | undefined)[]): Promise<Map<string, Ref>> {
  const unique = [...new Set(ids.filter((v): v is string => !!v))];
  if (!unique.length) return new Map();
  const users = await tx.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } });
  return new Map(users.map((u) => [u.id, u]));
}
