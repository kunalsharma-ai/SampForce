import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { TenantTx } from '@dealflow/database';
import {
  type CertificateAudience,
  CERTIFICATE_AUDIENCES,
  CERTIFICATE_TEMPLATES,
  CERTIFICATE_WORDING,
  type CertificateTemplate,
  type CertificateTemplateInput,
  type CertificateTemplatesView,
  type CertificateTemplateUpdate,
  type CertificateTemplateView,
  type SignatureInput,
  type SignatureView,
} from '@dealflow/types';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../common/auth-context';
import { PrismaService } from '../common/prisma.service';
import { resolveOrganisation } from '../workspaces/access';
import { assertConfigure, type LearningCaller, learningCaller } from './access';
import { LEARNING_LOGO_URL, learningBrand } from './branding';
import { settingsOf } from './modules.service';
import { SignatureImageError, signaturePng } from './signature-image';

type TemplateRec = NonNullable<Awaited<ReturnType<TenantTx['learningCertificateTemplate']['findFirst']>>>;
type ModuleRef = { certificateTemplateId?: string | null };

/** What a certificate keeps from its template (ADR 0127), so later changes to the template never rewrite it. */
export interface TemplateSnapshot {
  templateId: string | null;
  template: CertificateTemplate;
  title: string | null;
  certificateType: string | null;
  presentedLine: string | null;
  bodyLine: string | null;
  issuerName: string | null;
  signatoryName: string | null;
  signatoryTitle: string | null;
  signatureId: string | null;
  primaryColor: string | null;
  secondaryColor: string | null;
}

const notFound = () => new NotFoundException({ code: 'NOT_FOUND', message: 'Certificate template not found.' });

export const asDesign = (v: string): CertificateTemplate => ((CERTIFICATE_TEMPLATES as readonly string[]).includes(v) ? (v as CertificateTemplate) : 'CLASSIC');
const asAudience = (v: string): CertificateAudience => ((CERTIFICATE_AUDIENCES as readonly string[]).includes(v) ? (v as CertificateAudience) : 'EVERYONE');

export function snapshotOf(t: TemplateRec): TemplateSnapshot {
  return {
    templateId: t.id,
    template: asDesign(t.design),
    title: t.title,
    certificateType: t.certificateType,
    presentedLine: t.presentedLine,
    bodyLine: t.bodyLine,
    issuerName: t.issuerName ?? null,
    signatoryName: t.signatoryName ?? null,
    signatoryTitle: t.signatoryTitle ?? null,
    signatureId: t.signatureId ?? null,
    primaryColor: t.primaryColor ?? null,
    secondaryColor: t.secondaryColor ?? null,
  };
}

/** The workspace level of a person: who a template "for managers" or "for executives" applies to. */
export async function levelOfUser(tx: TenantTx, tenantId: string, userId: string): Promise<{ level: 'SUPER' | 'MANAGER' | 'EXECUTIVE'; nodeId: string | null }> {
  const m = await tx.membership.findFirst({ where: { tenantId, userId }, select: { workspaceNodeId: true } });
  const nodeId = m?.workspaceNodeId ?? null;
  if (!nodeId) return { level: 'SUPER', nodeId: null };
  const org = await resolveOrganisation(tx, tenantId);
  return { level: org.byId.get(nodeId)?.level ?? 'EXECUTIVE', nodeId };
}

/**
 * Certificate templates (ADR 0127): the Super Workspace's learning administrators keep a set of templates (a design
 * with its words, issuer, signatory, signature, colours and audience) and choose the default for managers, for
 * executives and for everyone. Authors pick one per module. The first time templates are opened, the certificate
 * design saved in the learning settings becomes the first template, so nothing saved before is lost.
 */
@Injectable()
export class LearningCertificateTemplatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Turns the certificate design saved in the settings into the first template, once per organisation. */
  async seed(tx: TenantTx, tenantId: string): Promise<void> {
    const s = await settingsOf(tx, tenantId);
    if (s.templatesSeededAt) return;
    const any = await tx.learningCertificateTemplate.count({ where: { tenantId } });
    if (!any) {
      const customised = !!(s.issuerName || s.signatoryName || s.signatoryTitle || (s.template && s.template !== 'CLASSIC'));
      await tx.learningCertificateTemplate.create({
        data: {
          tenantId,
          name: customised ? 'Saved certificate design' : 'Standard certificate',
          design: asDesign(s.template),
          title: CERTIFICATE_WORDING.title,
          certificateType: CERTIFICATE_WORDING.certificateType,
          presentedLine: CERTIFICATE_WORDING.presentedLine,
          bodyLine: CERTIFICATE_WORDING.bodyLine,
          issuerName: s.issuerName ?? null,
          signatoryName: s.signatoryName ?? null,
          signatoryTitle: s.signatoryTitle ?? null,
          // The settings' accent colour only counted when brand colours were switched off.
          primaryColor: s.useBrandColors === false ? s.accentColor : null,
          awardTo: 'EVERYONE',
          isDefault: true,
        },
      });
    }
    await tx.learningSettings.update({ where: { tenantId }, data: { templatesSeededAt: new Date() } });
  }

  /** The template a certificate for this person and module is issued with, or null for the settings' old design. */
  async forIssue(tx: TenantTx, tenantId: string, m: ModuleRef, userId: string, chosen?: string | null): Promise<TemplateRec | null> {
    await this.seed(tx, tenantId);
    for (const id of [chosen, m.certificateTemplateId]) {
      if (!id) continue;
      const t = await tx.learningCertificateTemplate.findFirst({ where: { id, tenantId, archivedAt: null } });
      if (t) return t;
    }
    const defaults = await tx.learningCertificateTemplate.findMany({ where: { tenantId, archivedAt: null, isDefault: true }, orderBy: { updatedAt: 'desc' } });
    if (!defaults.length) return null;
    const { level } = await levelOfUser(tx, tenantId, userId);
    const want: CertificateAudience = level === 'MANAGER' ? 'MANAGERS' : level === 'EXECUTIVE' ? 'EXECUTIVES' : 'EVERYONE';
    return defaults.find((t) => t.awardTo === want) ?? defaults.find((t) => t.awardTo === 'EVERYONE') ?? null;
  }

  private async view(tx: TenantTx, tenantId: string, rows: TemplateRec[]): Promise<CertificateTemplateView[]> {
    const ids = rows.map((r) => r.id);
    const [mods, certs] = ids.length
      ? await Promise.all([
          tx.learningModule.findMany({ where: { tenantId, certificateTemplateId: { in: ids } }, select: { certificateTemplateId: true } }),
          tx.learningCertificate.findMany({ where: { tenantId, templateId: { in: ids } }, select: { templateId: true } }),
        ])
      : [[], []];
    const count = (list: { [k: string]: string | null }[], key: string, id: string) => list.filter((x) => x[key] === id).length;
    return rows.map((t) => ({
      id: t.id,
      name: t.name,
      design: asDesign(t.design),
      title: t.title,
      certificateType: t.certificateType,
      presentedLine: t.presentedLine,
      bodyLine: t.bodyLine,
      issuerName: t.issuerName ?? null,
      signatoryName: t.signatoryName ?? null,
      signatoryTitle: t.signatoryTitle ?? null,
      signatureId: t.signatureId ?? null,
      primaryColor: t.primaryColor ?? null,
      secondaryColor: t.secondaryColor ?? null,
      awardTo: asAudience(t.awardTo),
      isDefault: t.isDefault,
      modules: count(mods as { certificateTemplateId: string | null }[], 'certificateTemplateId', t.id),
      issued: count(certs as { templateId: string | null }[], 'templateId', t.id),
      createdAt: t.createdAt.toISOString(),
      updatedAt: t.updatedAt.toISOString(),
    }));
  }

  private assertCanSee(c: LearningCaller): void {
    if (!c.configure && !c.author && !c.manager) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Certificate templates are for the people who build and send courses.' });
  }

  list(auth: AuthContext): Promise<CertificateTemplatesView> {
    return this.prisma.run(auth, async (tx) => {
      const c = await learningCaller(tx, auth);
      this.assertCanSee(c);
      await this.seed(tx, auth.tenantId);
      const rows = await tx.learningCertificateTemplate.findMany({ where: { tenantId: auth.tenantId, archivedAt: null }, orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }] });
      const { brand } = await learningBrand(tx, auth.tenantId, LEARNING_LOGO_URL);
      return { templates: await this.view(tx, auth.tenantId, rows), organisationName: brand.name, canEdit: c.configure };
    });
  }

  private async checkSignature(tx: TenantTx, tenantId: string, id: string | null | undefined): Promise<void> {
    if (!id) return;
    const sig = await tx.learningSignature.findFirst({ where: { id, tenantId }, select: { id: true } });
    if (!sig) throw new BadRequestException({ code: 'LEARNING_SIGNATURE_UNKNOWN', message: 'That signature was not found. Draw or upload it again.' });
  }

  /** Only one default per audience: making one the default takes it off the others. */
  private async clearDefaults(tx: TenantTx, tenantId: string, awardTo: string, except: string): Promise<void> {
    await tx.learningCertificateTemplate.updateMany({ where: { tenantId, awardTo, isDefault: true, id: { not: except } }, data: { isDefault: false } });
  }

  create(auth: AuthContext, input: CertificateTemplateInput, meta: RequestMeta): Promise<CertificateTemplateView> {
    return this.prisma.run(auth, async (tx) => {
      const c = await learningCaller(tx, auth);
      assertConfigure(c);
      await this.seed(tx, auth.tenantId);
      await this.checkSignature(tx, auth.tenantId, input.signatureId);
      const awardTo = input.awardTo ?? 'EVERYONE';
      const live = await tx.learningCertificateTemplate.count({ where: { tenantId: auth.tenantId, archivedAt: null } });
      if (live >= 100) throw new BadRequestException({ code: 'LEARNING_TEMPLATE_LIMIT', message: 'You have 100 certificate templates. Delete one you no longer use first.' });
      const t = await tx.learningCertificateTemplate.create({
        data: {
          tenantId: auth.tenantId,
          name: input.name,
          design: input.design,
          title: input.title,
          certificateType: input.certificateType,
          presentedLine: input.presentedLine,
          bodyLine: input.bodyLine,
          issuerName: input.issuerName || null,
          signatoryName: input.signatoryName || null,
          signatoryTitle: input.signatoryTitle || null,
          signatureId: input.signatureId ?? null,
          primaryColor: input.primaryColor ?? null,
          secondaryColor: input.primaryColor ? (input.secondaryColor ?? null) : null,
          awardTo,
          isDefault: input.isDefault ?? false,
          createdById: auth.userId,
        },
      });
      if (t.isDefault) await this.clearDefaults(tx, auth.tenantId, awardTo, t.id);
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'learning.certificate_template_created', entityType: 'learning_certificate_template', entityId: t.id, metadata: { name: t.name, design: t.design }, meta });
      return (await this.view(tx, auth.tenantId, [t]))[0]!;
    });
  }

  update(auth: AuthContext, id: string, input: CertificateTemplateUpdate, meta: RequestMeta): Promise<CertificateTemplateView> {
    return this.prisma.run(auth, async (tx) => {
      const c = await learningCaller(tx, auth);
      assertConfigure(c);
      const t = await tx.learningCertificateTemplate.findFirst({ where: { id, tenantId: auth.tenantId, archivedAt: null } });
      if (!t) throw notFound();
      await this.checkSignature(tx, auth.tenantId, input.signatureId);
      const data: Record<string, unknown> = {};
      for (const k of ['name', 'design', 'title', 'certificateType', 'presentedLine', 'bodyLine', 'awardTo', 'isDefault'] as const) if (input[k] !== undefined) data[k] = input[k];
      for (const k of ['issuerName', 'signatoryName', 'signatoryTitle'] as const) if (input[k] !== undefined) data[k] = input[k] || null;
      if (input.signatureId !== undefined) data.signatureId = input.signatureId;
      if (input.primaryColor !== undefined) data.primaryColor = input.primaryColor;
      if (input.secondaryColor !== undefined) data.secondaryColor = input.secondaryColor;
      if (input.primaryColor === null) data.secondaryColor = null;
      const updated = await tx.learningCertificateTemplate.update({ where: { id }, data });
      if (updated.isDefault) await this.clearDefaults(tx, auth.tenantId, updated.awardTo, id);
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'learning.certificate_template_updated', entityType: 'learning_certificate_template', entityId: id, metadata: { changed: Object.keys(data) }, meta });
      return (await this.view(tx, auth.tenantId, [updated]))[0]!;
    });
  }

  /** Takes a template out of use. Certificates issued with it keep their words and signature; modules fall back to the default. */
  archive(auth: AuthContext, id: string, meta: RequestMeta): Promise<void> {
    return this.prisma.run(auth, async (tx) => {
      const c = await learningCaller(tx, auth);
      assertConfigure(c);
      const t = await tx.learningCertificateTemplate.findFirst({ where: { id, tenantId: auth.tenantId, archivedAt: null } });
      if (!t) throw notFound();
      await tx.learningCertificateTemplate.update({ where: { id }, data: { archivedAt: new Date(), isDefault: false } });
      await tx.learningModule.updateMany({ where: { tenantId: auth.tenantId, certificateTemplateId: id }, data: { certificateTemplateId: null } });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'learning.certificate_template_deleted', entityType: 'learning_certificate_template', entityId: id, metadata: { name: t.name }, meta });
    });
  }

  /** A template by id for drawing a sample. */
  async template(auth: AuthContext, id: string): Promise<TemplateRec> {
    return this.prisma.run(auth, async (tx) => {
      const c = await learningCaller(tx, auth);
      this.assertCanSee(c);
      const t = await tx.learningCertificateTemplate.findFirst({ where: { id, tenantId: auth.tenantId } });
      if (!t) throw notFound();
      return t;
    });
  }

  // ───────────── Signatures ─────────────

  async uploadSignature(auth: AuthContext, input: SignatureInput, meta: RequestMeta): Promise<SignatureView> {
    const bytes = Buffer.from(input.dataUrl.slice(input.dataUrl.indexOf(',') + 1), 'base64');
    let out: Awaited<ReturnType<typeof signaturePng>>;
    try {
      out = await signaturePng(bytes);
    } catch (e) {
      if (e instanceof SignatureImageError) throw new BadRequestException({ code: 'LEARNING_SIGNATURE_UNREADABLE', message: e.message });
      throw e;
    }
    return this.prisma.run(auth, async (tx) => {
      const c = await learningCaller(tx, auth);
      assertConfigure(c);
      const sig = await tx.learningSignature.create({ data: { tenantId: auth.tenantId, png: new Uint8Array(out.png), width: out.width, height: out.height, source: input.source, createdById: auth.userId } });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'learning.signature_added', entityType: 'learning_signature', entityId: sig.id, metadata: { source: input.source }, meta });
      return { id: sig.id, width: sig.width, height: sig.height };
    });
  }

  /** A signature image: everyone who can open learning sees the certificates it is on. */
  signature(auth: AuthContext, id: string): Promise<Buffer> {
    return this.prisma.run(auth, async (tx) => {
      await learningCaller(tx, auth);
      const sig = await tx.learningSignature.findFirst({ where: { id, tenantId: auth.tenantId }, select: { png: true } });
      if (!sig) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Signature not found.' });
      return Buffer.from(sig.png);
    });
  }
}

/** A signature's PNG and width / height for drawing, or nulls. */
export async function signatureFor(tx: TenantTx, tenantId: string, id: string | null | undefined): Promise<{ png: Buffer; ratio: number } | null> {
  if (!id) return null;
  const sig = await tx.learningSignature.findFirst({ where: { id, tenantId }, select: { png: true, width: true, height: true } });
  return sig ? { png: Buffer.from(sig.png), ratio: sig.width / Math.max(1, sig.height) } : null;
}
