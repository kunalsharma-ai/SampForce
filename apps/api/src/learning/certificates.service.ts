import { randomBytes } from 'node:crypto';
import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { nextSequenceValue, type TenantTx } from '@dealflow/database';
import {
  type CertificateAwardInput,
  type CertificateCandidate,
  type CertificateEditInput,
  type CertificateRow,
  type CertificateVerification,
  CERTIFICATE_WORDING,
  type LearningBrand,
  normaliseHex,
  secondaryFor,
} from '@dealflow/types';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../common/auth-context';
import { API_ENV, type ApiEnv } from '../common/env';
import { PrismaService } from '../common/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { assertConfigure, assertManager, inScope, learningCaller, peopleById } from './access';
import { LEARNING_LOGO_URL, learningBrand, type ResolvedBrand, VERIFY_LOGO_URL } from './branding';
import { type CertificatePdfData, renderCertificatePdf } from './certificate-pdf';
import { asDesign, levelOfUser, LearningCertificateTemplatesService, signatureFor, snapshotOf, type TemplateSnapshot } from './certificate-templates.service';
import { settingsView } from './modules.service';
import { type AssignmentRec, certificateRow, type ModuleRec } from './views';

/** Letters and digits that cannot be mistaken for one another when typed from paper. */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function certificateCode(): string {
  const bytes = randomBytes(12);
  let s = '';
  for (const b of bytes) s += CODE_ALPHABET[b % CODE_ALPHABET.length];
  return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}`;
}

const notFound = () => new NotFoundException({ code: 'NOT_FOUND', message: 'Certificate not found.' });

/**
 * Certificates (ADR 0097). One per assignment, issued automatically the moment a certificate-eligible module is passed;
 * the unique assignment key means a retry, a refresh or a second marker never issues another. The public verification
 * page confirms a certificate by its code and shows nothing else about the organisation.
 */
@Injectable()
export class LearningCertificatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly templates: LearningCertificateTemplatesService,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  verifyUrl(code: string): string {
    return `${this.env.PUBLIC_WEB_URL.replace(/\/$/, '')}/verify/certificate/${encodeURIComponent(code)}`;
  }

  /**
   * Issues the certificate for a passed assignment, once. Returns the existing one when it was issued already. The
   * template is the one chosen (when given by hand), else the module's, else the default for the person's level
   * (ADR 0127); its words and signature are copied onto the certificate.
   */
  async issue(tx: TenantTx, a: AssignmentRec, m: ModuleRec, attemptId: string | null, score: number, award?: { byUserId: string; templateId?: string | null }): Promise<CertificateRow> {
    const existing = await tx.learningCertificate.findUnique({ where: { assignmentId: a.id } });
    if (existing) return certificateRow(existing);
    const settings = await settingsView(tx, a.tenantId);
    const tpl = await this.templates.forIssue(tx, a.tenantId, m, a.userId, award?.templateId);
    const snap: TemplateSnapshot | null = tpl ? snapshotOf(tpl) : null;
    const user = await tx.user.findUnique({ where: { id: a.userId }, select: { name: true } });
    const category = m.categoryId ? await tx.learningCategory.findUnique({ where: { id: m.categoryId }, select: { name: true } }) : null;
    const { nodeId } = await levelOfUser(tx, a.tenantId, a.userId);
    const n = await nextSequenceValue(tx, `learning-certificate:${a.tenantId}`);
    const now = new Date();
    const cert = await tx.learningCertificate.create({
      data: {
        tenantId: a.tenantId,
        number: `CERT-${now.getUTCFullYear()}-${String(n).padStart(5, '0')}`,
        code: certificateCode(),
        userId: a.userId,
        moduleId: m.id,
        assignmentId: a.id,
        attemptId,
        recipientName: user?.name ?? 'Learner',
        moduleTitle: m.title,
        category: category?.name ?? null,
        score,
        completedAt: a.completedAt ?? now,
        issuerName: snap?.issuerName || settings.issuerName,
        signatoryName: snap ? snap.signatoryName : settings.signatoryName,
        signatoryTitle: snap ? snap.signatoryTitle : settings.signatoryTitle,
        template: snap?.template ?? settings.template,
        accentColor: settings.accentColor,
        templateId: snap?.templateId ?? null,
        title: snap?.title ?? null,
        certificateType: snap?.certificateType ?? null,
        presentedLine: snap?.presentedLine ?? null,
        bodyLine: snap?.bodyLine ?? null,
        signatureId: snap?.signatureId ?? null,
        primaryColor: snap?.primaryColor ?? null,
        secondaryColor: snap?.secondaryColor ?? null,
        workspaceNodeId: a.workspaceNodeId ?? nodeId,
        awardedById: award?.byUserId ?? null,
      },
    });
    await tx.learningAssignment.update({ where: { id: a.id }, data: { certificateId: cert.id } });
    await this.notifications.send(tx, a.tenantId, [a.userId], {
      type: 'learning.certificate_issued',
      title: 'Your certificate is ready',
      body: m.title,
      link: `/app/learning/certificates?open=${cert.id}`,
      eventId: `learning.certificate:${cert.id}`,
      priority: 'HIGH',
    });
    await this.audit.record(tx, {
      tenantId: a.tenantId,
      actorUserId: award?.byUserId ?? null,
      actorType: award ? 'USER' : 'SYSTEM',
      action: award ? 'learning.certificate_awarded' : 'learning.certificate_issued',
      entityType: 'learning_certificate',
      entityId: cert.id,
      metadata: { number: cert.number, userId: a.userId, moduleId: m.id, templateId: cert.templateId },
    });
    return certificateRow(cert);
  }

  /**
   * The workspace a certificate belongs to, for deciding which managers see it: the assignment's, else the one saved
   * on the certificate, else the person's workspace now (a certificate outlives its course and assignment, ADR 0127).
   */
  private async nodesOf(tx: TenantTx, tenantId: string, certs: CertRec[]): Promise<Map<string, string | null>> {
    const out = new Map<string, string | null>();
    if (!certs.length) return out;
    const assignments = await tx.learningAssignment.findMany({ where: { tenantId, id: { in: certs.map((x) => x.assignmentId) } }, select: { id: true, workspaceNodeId: true } });
    const byAssignment = new Map(assignments.map((a) => [a.id, a.workspaceNodeId ?? null]));
    const missing = certs.filter((x) => !byAssignment.has(x.assignmentId) && !x.workspaceNodeId).map((x) => x.userId);
    const members = missing.length ? await tx.membership.findMany({ where: { tenantId, userId: { in: [...new Set(missing)] } }, select: { userId: true, workspaceNodeId: true } }) : [];
    const byUser = new Map(members.map((m) => [m.userId, m.workspaceNodeId ?? null]));
    for (const x of certs) out.set(x.id, byAssignment.has(x.assignmentId) ? byAssignment.get(x.assignmentId)! : (x.workspaceNodeId ?? byUser.get(x.userId) ?? null));
    return out;
  }

  /** A certificate the caller may see: their own, or one of the people they manage. */
  private async visible(tx: TenantTx, auth: AuthContext, id: string) {
    const cert = await tx.learningCertificate.findFirst({ where: { id, tenantId: auth.tenantId } });
    if (!cert) throw notFound();
    if (cert.userId === auth.userId) return cert;
    const c = await learningCaller(tx, auth);
    if (!c.manager) throw notFound();
    const node = (await this.nodesOf(tx, auth.tenantId, [cert])).get(cert.id);
    if (!inScope(c, node)) throw notFound();
    return cert;
  }

  get(auth: AuthContext, id: string): Promise<CertificateRow & { verifyUrl: string }> {
    return this.prisma.run(auth, async (tx) => {
      const cert = await this.visible(tx, auth, id);
      return { ...certificateRow(cert), verifyUrl: this.verifyUrl(cert.code) };
    });
  }

  async pdf(auth: AuthContext, id: string): Promise<{ name: string; data: Buffer }> {
    const { cert, brand, signature } = await this.prisma.run(auth, async (tx) => {
      const cert = await this.visible(tx, auth, id);
      const brand = await learningBrand(tx, auth.tenantId, LEARNING_LOGO_URL);
      return { cert, brand, signature: await signatureFor(tx, auth.tenantId, cert.signatureId) };
    });
    const data = await renderCertificatePdf(pdfData(cert, brand, this.verifyUrl(cert.code), signature));
    return { name: `${cert.number} ${cert.moduleTitle}.pdf`.replace(/[\\/:*?"<>|]+/g, ' '), data };
  }

  /** How the organisation's certificates are branded, for the app's on-screen certificate. */
  brand(auth: AuthContext): Promise<LearningBrand> {
    return this.prisma.run(auth, async (tx) => {
      await learningCaller(tx, auth);
      return (await learningBrand(tx, auth.tenantId, LEARNING_LOGO_URL)).brand;
    });
  }

  /** The logo on the organisation's certificates, as PNG. */
  logo(auth: AuthContext): Promise<Buffer> {
    return this.prisma.run(auth, async (tx) => {
      await learningCaller(tx, auth);
      const { logoPng } = await learningBrand(tx, auth.tenantId, LEARNING_LOGO_URL);
      if (!logoPng) throw new NotFoundException({ code: 'NOT_FOUND', message: 'No logo yet.' });
      return logoPng;
    });
  }

  /** The logo of the organisation that issued a certificate, for its public check page. */
  async verifyLogo(code: string): Promise<Buffer> {
    const cert = await this.byCode(code);
    if (!cert) throw new NotFoundException({ code: 'NOT_FOUND', message: 'No logo yet.' });
    const { logoPng } = await this.prisma.run({ tenantId: cert.tenantId }, (tx) => learningBrand(tx, cert.tenantId, VERIFY_LOGO_URL(cert.code)));
    if (!logoPng) throw new NotFoundException({ code: 'NOT_FOUND', message: 'No logo yet.' });
    return logoPng;
  }

  private async byCode(code: string) {
    const clean = code.trim().toUpperCase();
    if (!/^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(clean)) return null;
    return this.prisma.run({ lookup: { LearningCertificate: { code: clean } } }, (tx) => tx.learningCertificate.findUnique({ where: { code: clean } }));
  }

  /** Certificates of the people the caller manages (the Super Workspace: everyone). */
  team(auth: AuthContext): Promise<CertificateRow[]> {
    return this.prisma.run(auth, async (tx) => {
      const c = await learningCaller(tx, auth);
      assertManager(c);
      const certs = await tx.learningCertificate.findMany({ where: { tenantId: auth.tenantId }, orderBy: { issuedAt: 'desc' }, take: 2000 });
      if (c.scope === null) return certs.map(certificateRow);
      const nodeOf = await this.nodesOf(tx, auth.tenantId, certs);
      return certs.filter((x) => inScope(c, nodeOf.get(x.id))).map(certificateRow);
    });
  }

  revoke(auth: AuthContext, id: string, revoked: boolean, meta: RequestMeta): Promise<CertificateRow> {
    return this.prisma.run(auth, async (tx) => {
      const c = await learningCaller(tx, auth);
      if (!c.configure) throw notFound();
      const cert = await tx.learningCertificate.findFirst({ where: { id, tenantId: auth.tenantId } });
      if (!cert) throw notFound();
      const updated = await tx.learningCertificate.update({ where: { id }, data: { revokedAt: revoked ? new Date() : null } });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: revoked ? 'learning.certificate_revoked' : 'learning.certificate_restored', entityType: 'learning_certificate', entityId: id, metadata: { number: cert.number }, meta });
      return certificateRow(updated);
    });
  }

  /**
   * Changes one certificate after it was issued (ADR 0127): another template, or its words, design, signatory,
   * signature or the name on it. The number and verification code stay; the change is in the audit log.
   */
  edit(auth: AuthContext, id: string, input: CertificateEditInput, meta: RequestMeta): Promise<CertificateRow> {
    return this.prisma.run(auth, async (tx) => {
      const c = await learningCaller(tx, auth);
      assertConfigure(c);
      const cert = await tx.learningCertificate.findFirst({ where: { id, tenantId: auth.tenantId } });
      if (!cert) throw notFound();
      const data: Record<string, unknown> = {};
      if (input.templateId) {
        const tpl = await tx.learningCertificateTemplate.findFirst({ where: { id: input.templateId, tenantId: auth.tenantId, archivedAt: null } });
        if (!tpl) throw new BadRequestException({ code: 'LEARNING_TEMPLATE_UNKNOWN', message: 'That certificate template does not exist any more. Choose another.' });
        const snap = snapshotOf(tpl);
        const { brand } = await learningBrand(tx, auth.tenantId, LEARNING_LOGO_URL);
        Object.assign(data, { ...snap, issuerName: snap.issuerName || brand.name });
      }
      if (input.signatureId) {
        const sig = await tx.learningSignature.findFirst({ where: { id: input.signatureId, tenantId: auth.tenantId }, select: { id: true } });
        if (!sig) throw new BadRequestException({ code: 'LEARNING_SIGNATURE_UNKNOWN', message: 'That signature was not found. Draw or upload it again.' });
      }
      for (const k of ['design', 'title', 'certificateType', 'presentedLine', 'bodyLine', 'recipientName', 'issuerName', 'signatureId'] as const) {
        if (input[k] === undefined) continue;
        data[k === 'design' ? 'template' : k] = input[k];
      }
      for (const k of ['signatoryName', 'signatoryTitle'] as const) if (input[k] !== undefined) data[k] = input[k] || null;
      data.editedAt = new Date();
      const updated = await tx.learningCertificate.update({ where: { id }, data });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'learning.certificate_edited', entityType: 'learning_certificate', entityId: id, metadata: { number: cert.number, changed: Object.keys(data).filter((k) => k !== 'editedAt') }, meta });
      return certificateRow(updated);
    });
  }

  /** People the caller manages who passed a course and have no certificate for it: a certificate can be given by hand. */
  candidates(auth: AuthContext): Promise<CertificateCandidate[]> {
    return this.prisma.run(auth, async (tx) => {
      const c = await learningCaller(tx, auth);
      assertManager(c);
      const rows = (await tx.learningAssignment.findMany({ where: { tenantId: auth.tenantId, removedAt: null, status: 'COMPLETED', certificateId: null }, orderBy: { completedAt: 'desc' }, take: 2000 })).filter((a) => inScope(c, a.workspaceNodeId));
      if (!rows.length) return [];
      const [modules, people] = await Promise.all([
        tx.learningModule.findMany({ where: { tenantId: auth.tenantId, id: { in: [...new Set(rows.map((a) => a.moduleId))] } }, select: { id: true, title: true } }),
        peopleById(tx, c, rows.map((a) => a.userId)),
      ]);
      const title = new Map(modules.map((m) => [m.id, m.title]));
      return rows
        .filter((a) => title.has(a.moduleId) && people.has(a.userId))
        .map((a) => {
          const p = people.get(a.userId)!;
          return { assignmentId: a.id, userId: a.userId, name: p.name, workspace: p.workspace, level: p.level, moduleId: a.moduleId, moduleTitle: title.get(a.moduleId)!, score: a.bestScore ?? null, completedAt: a.completedAt?.toISOString() ?? null };
        });
    });
  }

  /** Gives a certificate by hand to someone who passed (ADR 0127), with a chosen template or the usual one. */
  award(auth: AuthContext, input: CertificateAwardInput): Promise<CertificateRow> {
    return this.prisma.run(auth, async (tx) => {
      const c = await learningCaller(tx, auth);
      assertManager(c);
      const a = await tx.learningAssignment.findFirst({ where: { id: input.assignmentId, tenantId: auth.tenantId, removedAt: null } });
      if (!a || !inScope(c, a.workspaceNodeId)) throw new NotFoundException({ code: 'NOT_FOUND', message: 'That course is not assigned to anyone you manage.' });
      if (a.status !== 'COMPLETED' || a.passed === false) throw new BadRequestException({ code: 'LEARNING_NOT_PASSED', message: 'A certificate is given to people who passed the course. This person has not passed it yet.' });
      if (a.certificateId) throw new BadRequestException({ code: 'LEARNING_CERTIFICATE_EXISTS', message: 'This person already has a certificate for this course. Open it to change it.' });
      if (input.templateId && !(await tx.learningCertificateTemplate.findFirst({ where: { id: input.templateId, tenantId: auth.tenantId, archivedAt: null }, select: { id: true } })))
        throw new BadRequestException({ code: 'LEARNING_TEMPLATE_UNKNOWN', message: 'That certificate template does not exist any more. Choose another.' });
      const m = await tx.learningModule.findFirst({ where: { id: a.moduleId, tenantId: auth.tenantId } });
      if (!m) throw new NotFoundException({ code: 'NOT_FOUND', message: 'That course was deleted.' });
      const attempt = await tx.learningAttempt.findFirst({ where: { tenantId: auth.tenantId, assignmentId: a.id, passed: true }, orderBy: { submittedAt: 'desc' }, select: { id: true, percent: true } });
      return this.issue(tx, a, m, attempt?.id ?? null, a.bestScore ?? attempt?.percent ?? 100, { byUserId: auth.userId, templateId: input.templateId ?? null });
    });
  }

  /** A sample certificate drawn with a template, as a PDF, to check it before anyone receives it. */
  async samplePdf(auth: AuthContext, templateId: string): Promise<{ name: string; data: Buffer }> {
    const tpl = await this.templates.template(auth, templateId);
    const { brand, signature, me } = await this.prisma.run(auth, async (tx) => ({
      brand: await learningBrand(tx, auth.tenantId, LEARNING_LOGO_URL),
      signature: await signatureFor(tx, auth.tenantId, tpl.signatureId),
      me: await tx.user.findUnique({ where: { id: auth.userId }, select: { name: true } }),
    }));
    const snap = snapshotOf(tpl);
    const now = new Date();
    const cert = {
      number: 'CERT-SAMPLE',
      code: 'SAMP-LECE-RT00',
      recipientName: me?.name ?? 'Alex Morgan',
      moduleTitle: 'Sales communication essentials',
      category: null,
      score: 92,
      completedAt: now,
      issuedAt: now,
      issuerName: snap.issuerName || brand.brand.name,
      signatoryName: snap.signatoryName,
      signatoryTitle: snap.signatoryTitle,
      template: snap.template,
      primaryColor: snap.primaryColor,
      secondaryColor: snap.secondaryColor,
      title: snap.title,
      certificateType: snap.certificateType,
      presentedLine: snap.presentedLine,
      bodyLine: snap.bodyLine,
      revokedAt: null,
    };
    const data = await renderCertificatePdf(pdfData(cert, brand, this.verifyUrl(cert.code), signature));
    return { name: `${tpl.name} sample.pdf`.replace(/[\\/:*?"<>|]+/g, ' '), data };
  }

  /** The public check of a certificate code: valid or not, the few facts printed on it and the issuer's branding. */
  async verify(code: string): Promise<CertificateVerification> {
    const cert = await this.byCode(code);
    if (!cert) return { valid: false };
    const { brand } = await this.prisma.run({ tenantId: cert.tenantId }, (tx) => learningBrand(tx, cert.tenantId, VERIFY_LOGO_URL(cert.code)));
    return {
      valid: !cert.revokedAt,
      brand,
      number: cert.number,
      recipientName: cert.recipientName,
      moduleTitle: cert.moduleTitle,
      score: cert.score,
      completedAt: cert.completedAt.toISOString(),
      issuerName: cert.issuerName,
      revoked: !!cert.revokedAt,
    };
  }
}

type CertRec = NonNullable<Awaited<ReturnType<TenantTx['learningCertificate']['findUnique']>>>;

type DrawableCert = Pick<
  CertRec,
  'number' | 'code' | 'recipientName' | 'moduleTitle' | 'category' | 'score' | 'completedAt' | 'issuedAt' | 'issuerName' | 'signatoryName' | 'signatoryTitle' | 'template' | 'primaryColor' | 'secondaryColor' | 'title' | 'certificateType' | 'presentedLine' | 'bodyLine' | 'revokedAt'
>;

/**
 * What the PDF needs: the certificate as issued (with its template's words, signature and colours), drawn in the
 * organisation's branding as it is today. Certificates from before templates (ADR 0127) have no words of their own
 * and get the standard wording.
 */
export function pdfData(cert: DrawableCert, { brand, logoPng }: ResolvedBrand, verifyUrl: string, signature: { png: Buffer; ratio: number } | null = null): CertificatePdfData {
  const own = normaliseHex(cert.primaryColor);
  return {
    number: cert.number,
    code: cert.code,
    recipientName: cert.recipientName,
    moduleTitle: cert.moduleTitle,
    category: cert.category ?? null,
    score: cert.score,
    completedAt: cert.completedAt,
    issuedAt: cert.issuedAt,
    issuerName: cert.issuerName,
    tagline: brand.tagline,
    signatoryName: cert.signatoryName ?? null,
    signatoryTitle: cert.signatoryTitle ?? null,
    template: asDesign(cert.template),
    primary: own ?? brand.primary,
    secondary: own ? (normaliseHex(cert.secondaryColor) ?? secondaryFor(own)) : brand.secondary,
    logoPng,
    logoRatio: brand.logoRatio,
    verifyUrl,
    revoked: !!cert.revokedAt,
    title: cert.title ?? CERTIFICATE_WORDING.title,
    certificateType: cert.certificateType ?? CERTIFICATE_WORDING.certificateType,
    presentedLine: cert.presentedLine ?? CERTIFICATE_WORDING.presentedLine,
    bodyLine: cert.bodyLine ?? CERTIFICATE_WORDING.bodyLine,
    signaturePng: signature?.png ?? null,
    signatureRatio: signature?.ratio ?? null,
  };
}
