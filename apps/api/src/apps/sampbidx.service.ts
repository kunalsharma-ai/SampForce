import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException, Optional, UnauthorizedException } from '@nestjs/common';
import { AchievementsService } from '../achievements/achievements.service';
import { createHash, randomBytes } from 'node:crypto';
import { type AppConnection, Prisma, type SampbidxTransfer } from '@dealflow/database';
import {
  type AppStatus,
  domainKey,
  FREE_MAIL_DOMAINS,
  mentionsAttachments,
  parsePastedEmail,
  pastedEmailKey,
  SAMPBIDX_MAX_FILES,
  SAMPBIDX_MAX_TOTAL_BYTES,
  SAMPBIDX_REQUIRED_RFQ_FIELDS,
  type RfqRow,
  type SampbidxCallback,
  sampbidxCallbackSchema,
  type SampbidxConnectInput,
  type SampbidxEmailFileQuery,
  type SampbidxMailboxEmail,
  type SampbidxRemoteStatus,
  type SampbidxRequiredField,
  type SampbidxRfqReadiness,
  type SampbidxSendMailboxEmailInput,
  type SampbidxCaptureSource,
  type SampbidxPastedCheck,
  type SampbidxPastedCheckInput,
  type SampbidxPastedEmail,
  type SampbidxSendRfqInput,
  type SampbidxSettings,
  type SampbidxTransferKind,
  type SampbidxTransferListQuery,
  type SampbidxTransferRow,
  type SampbidxCompanyPreview,
  type SampbidxCompanySendResult,
  type SampbidxPreviewContact,
  type sampbidxSendCompanySchema,
  contributorStatus,
  type z,
  SAMPBIDX_MAX_CONTACTS_PER_ROLE,
  sampbidxContactRoles,
} from '@dealflow/types';
import { AuditService } from '../audit/audit.service';
import { hasFeature } from '../billing/entitlements';
import type { AuthContext, RequestMeta } from '../common/auth-context';
import { SECRET_BOX, type SecretBox } from '../common/crypto';
import { API_ENV, type ApiEnv } from '../common/env';
import { PrismaService } from '../common/prisma.service';
import { CompanyWorkService } from '../crm/company-work.service';
import { CustomFieldsService } from '../crm/custom-fields.service';
import { EmployeeStagesService } from '../crm/employee-stages.service';
import { clientPayload, companyDashboard, missingContactFields, previewContact, recipients, rfqLinesOut, value, website } from './sampbidx-company';
import { personRefs } from '../crm/visibility';
import { NotificationsService } from '../notifications/notifications.service';
import { AppError, AppsService } from './apps.service';
import { emlHeaders, type Part, SampbidxClient, SampbidxError, type SampbidxKeys, verifySampbidxSignature } from './sampbidx';

/** A send still "SENDING" after this long is treated as interrupted, so it can be retried. */
const STALE_SENDING_MS = 2 * 60_000;

/**
 * Sends RFQs to the workspace's SampBidx (ADR 0061), in one of two ways the person picks:
 * 1. A filled-in RFQ: its details (checked for the fields SampBidx needs) and the files attached to it.
 * 2. The RFQ email itself: one from the person's synced mailbox, an .eml/.msg file they upload, or its text pasted
 *    on the company page.
 * Every send is a row in sampbidx_transfers with SampBidx's id once it accepts it; SampBidx reports progress back
 * through a signed callback. A failed send keeps its row and can be retried with the same Idempotency-Key.
 */
@Injectable()
export class SampbidxService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly apps: AppsService,
    private readonly client: SampbidxClient,
    private readonly work: CompanyWorkService,
    private readonly stages: EmployeeStagesService,
    private readonly notifications: NotificationsService,
    private readonly customFields: CustomFieldsService,
    @Inject(SECRET_BOX) private readonly box: SecretBox,
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Optional() private readonly achievements?: AchievementsService,
  ) {}

  // ─── Connection ───

  /** Saves the address and key after GET /v1/ping accepts them. The callback URL and secret survive replacing the key. */
  async connect(auth: AuthContext, input: SampbidxConnectInput, meta: RequestMeta): Promise<AppStatus> {
    const baseUrl = input.baseUrl.replace(/\/+$/, '');
    let checked: { accountName: string };
    try {
      checked = await this.client.check({ baseUrl, apiKey: input.apiKey });
    } catch (e) {
      throw e instanceof SampbidxError ? new AppError(e.message) : e;
    }
    const existing = await this.prisma.run(auth, (tx) => tx.appConnection.findUnique({ where: { tenantId_provider: { tenantId: auth.tenantId, provider: 'SAMPBIDX' } } }));
    const prior = existing ? this.keys(existing) : null;
    const prevSettings = existing?.settings as Partial<SampbidxSettings> | undefined;
    const hookId = existing?.externalAccountId ?? randomBytes(12).toString('hex');
    const keys: SampbidxKeys = { baseUrl, apiKey: input.apiKey, callbackSecret: prior?.callbackSecret ?? newSecret() };
    const settings: SampbidxSettings = { baseUrl, accountName: checked.accountName, callbackUrl: this.callbackUrl(hookId), lastCallbackAt: prior?.baseUrl === baseUrl ? (prevSettings?.lastCallbackAt ?? null) : null };
    const data = {
      externalAccountId: hookId,
      accountName: checked.accountName,
      scopes: [],
      credentialsEncrypted: this.box.seal(JSON.stringify(keys)),
      settings: settings as unknown as Prisma.InputJsonValue,
      status: 'CONNECTED' as const,
      lastError: null,
      lastUsedAt: new Date(),
      connectedById: auth.userId,
    };
    await this.prisma.run(auth, async (tx) => {
      const row = await tx.appConnection.upsert({ where: { tenantId_provider: { tenantId: auth.tenantId, provider: 'SAMPBIDX' } }, create: { tenantId: auth.tenantId, provider: 'SAMPBIDX', ...data }, update: data });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: existing && existing.status !== 'DISCONNECTED' ? 'app.keys_replaced' : 'app.connected', entityType: 'app_connection', entityId: row.id, metadata: { app: 'sampbidx', baseUrl }, meta });
    });
    const conn = await this.apps.requireConnection(auth.tenantId, 'sampbidx');
    await this.apps.recordEvent(auth.tenantId, conn, { kind: 'keys.checked', ok: true, externalId: null, summary: `API key checked with ${checked.accountName} at ${baseUrl}`, actorUserId: auth.userId });
    return (await this.apps.status(auth)).find((a) => a.key === 'sampbidx')!;
  }

  /**
   * The callback URL and signing secret before there is an API key (ADR 0099). SampBidx asks for both before it
   * creates the key, so SampForce makes them first: a connection row that stays "not connected" (DISCONNECTED, no
   * address, no key) until "Check and save" succeeds, which keeps the same URL and secret. Callbacks to it are refused
   * until then. Calling it again returns the same pair.
   */
  async prepareCallback(auth: AuthContext, meta: RequestMeta): Promise<{ callbackUrl: string; secret: string }> {
    const existing = await this.prisma.run(auth, (tx) => tx.appConnection.findUnique({ where: { tenantId_provider: { tenantId: auth.tenantId, provider: 'SAMPBIDX' } } }));
    if (existing) return { callbackUrl: this.callbackUrl(existing.externalAccountId), secret: this.keys(existing).callbackSecret };
    const hookId = randomBytes(12).toString('hex');
    const keys: SampbidxKeys = { baseUrl: '', apiKey: '', callbackSecret: newSecret() };
    const settings: SampbidxSettings = { baseUrl: '', accountName: '', callbackUrl: this.callbackUrl(hookId), lastCallbackAt: null };
    try {
      await this.prisma.run(auth, async (tx) => {
        const row = await tx.appConnection.create({
          data: {
            tenantId: auth.tenantId,
            provider: 'SAMPBIDX',
            externalAccountId: hookId,
            accountName: 'SampBidx',
            scopes: [],
            credentialsEncrypted: this.box.seal(JSON.stringify(keys)),
            settings: settings as unknown as Prisma.InputJsonValue,
            status: 'DISCONNECTED',
            connectedById: auth.userId,
          },
        });
        await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'app.callback_prepared', entityType: 'app_connection', entityId: row.id, metadata: { app: 'sampbidx' }, meta });
      });
    } catch (e) {
      // Two clicks at once: the other request made the row first, so hand back its pair.
      if ((e as { code?: string }).code !== 'P2002') throw e;
      const conn = await this.connection(auth.tenantId);
      return { callbackUrl: this.callbackUrl(conn.externalAccountId), secret: this.keys(conn).callbackSecret };
    }
    return { callbackUrl: this.callbackUrl(hookId), secret: keys.callbackSecret };
  }

  /** The callback signing secret, for an admin to paste into SampBidx. */
  async callbackSecret(auth: AuthContext): Promise<{ callbackUrl: string; secret: string }> {
    const conn = await this.connection(auth.tenantId);
    return { callbackUrl: this.callbackUrl(conn.externalAccountId), secret: this.keys(conn).callbackSecret };
  }

  /** A new callback secret; SampBidx must be given it, since callbacks signed with the old one are refused from now on. */
  async rotateCallbackSecret(auth: AuthContext, meta: RequestMeta): Promise<{ callbackUrl: string; secret: string }> {
    const conn = await this.connection(auth.tenantId);
    const keys = { ...this.keys(conn), callbackSecret: newSecret() };
    await this.prisma.run(auth, async (tx) => {
      await tx.appConnection.update({ where: { id: conn.id }, data: { credentialsEncrypted: this.box.seal(JSON.stringify(keys)) } });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'app.secret_rotated', entityType: 'app_connection', entityId: conn.id, metadata: { app: 'sampbidx' }, meta });
    });
    return { callbackUrl: this.callbackUrl(conn.externalAccountId), secret: keys.callbackSecret };
  }

  // ─── Option 1: a filled-in RFQ with its attachments ───

  /** Step 1 and 2 of "Send to SampBidx": which required details are missing, the files that can go, and earlier sends. */
  async readiness(auth: AuthContext, rfqId: string): Promise<SampbidxRfqReadiness> {
    const rfq = await this.work.getRfq(auth, rfqId);
    const conn = await this.prisma.run(auth, (tx) => tx.appConnection.findUnique({ where: { tenantId_provider: { tenantId: auth.tenantId, provider: 'SAMPBIDX' } } }));
    const files = await this.prisma.run(auth, (tx) =>
      tx.companyFile.findMany({ where: { tenantId: auth.tenantId, rfqId }, select: { id: true, name: true, sizeBytes: true, contentType: true }, orderBy: { createdAt: 'asc' } }),
    );
    return { connected: !!conn && conn.status !== 'DISCONNECTED', missing: missingFields(rfq), files, transfers: await this.list(auth, { rfqId, limit: 50 }) };
  }

  async sendRfq(auth: AuthContext, input: SampbidxSendRfqInput, meta: RequestMeta): Promise<SampbidxTransferRow> {
    const conn = await this.usableConnection(auth.tenantId);
    const rfq = await this.work.editableRfq(auth, input.rfqId);
    const missing = missingFields(rfq);
    if (missing.length) {
      throw new BadRequestException({ code: 'SAMPBIDX_INCOMPLETE', message: 'Fill in the missing RFQ details before sending it to SampBidx.', details: missing.map((m) => ({ path: m, message: 'is required' })) });
    }
    const files = await this.prisma.run(auth, (tx) =>
      tx.companyFile.findMany({ where: { tenantId: auth.tenantId, rfqId: rfq.id, ...(input.fileIds ? { id: { in: input.fileIds } } : {}) }, select: { id: true, name: true, sizeBytes: true }, orderBy: { createdAt: 'asc' } }),
    );
    if (input.fileIds && files.length !== new Set(input.fileIds).size) throw new BadRequestException({ code: 'INVALID_FILE', message: 'One of the chosen files is not attached to this RFQ.' });
    checkFileLimits(files);
    const transfer = await this.prisma.run(auth, async (tx) => {
      await this.assertNotDuplicate(tx, auth.tenantId, { rfqId: rfq.id, kind: 'RFQ' }, input.resend, `${rfq.number} is already with SampBidx. Send it again only if SampBidx should get a second copy.`);
      const t = await tx.sampbidxTransfer.create({
        data: {
          tenantId: auth.tenantId,
          kind: 'RFQ',
          title: `${rfq.number} ${rfq.projectName}`,
          rfqId: rfq.id,
          companyId: rfq.company.id,
          fileIds: files.map((f) => f.id),
          files: files.map((f) => ({ name: f.name, sizeBytes: f.sizeBytes })),
          note: input.note ?? null,
          createdById: auth.userId,
        },
      });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'sampbidx.rfq_sent', entityType: 'rfq', entityId: rfq.id, metadata: { transferId: t.id, files: files.length }, meta });
      return t;
    });
    return this.deliver(auth, conn, transfer);
  }

  // ─── Option 2: the RFQ email itself ───

  /** Emails from the person's own connected mailboxes, newest first, to pick one to transfer. */
  async mailbox(auth: AuthContext, q: { q?: string; limit: number }): Promise<SampbidxMailboxEmail[]> {
    return this.prisma.run(auth, async (tx) => {
      const connections = await tx.integrationConnection.findMany({ where: { tenantId: auth.tenantId, userId: auth.userId }, select: { id: true } });
      if (!connections.length) return [];
      const term = q.q?.trim();
      const rows = await tx.emailMessage.findMany({
        where: {
          tenantId: auth.tenantId,
          connectionId: { in: connections.map((c) => c.id) },
          ...(term ? { OR: [{ subject: { contains: term, mode: 'insensitive' } }, { fromAddress: { contains: term, mode: 'insensitive' } }, { snippet: { contains: term, mode: 'insensitive' } }] } : {}),
        },
        orderBy: { sentAt: 'desc' },
        take: q.limit,
        select: { id: true, subject: true, fromAddress: true, toAddresses: true, sentAt: true, snippet: true, direction: true, contactId: true },
      });
      const [contacts, transfers] = await Promise.all([
        tx.contact.findMany({ where: { tenantId: auth.tenantId, id: { in: rows.map((r) => r.contactId).filter((c): c is string => !!c) }, deletedAt: null }, select: { id: true, firstName: true, lastName: true, companyId: true } }),
        tx.sampbidxTransfer.findMany({ where: { tenantId: auth.tenantId, emailMessageId: { in: rows.map((r) => r.id) }, delivery: 'SENT' }, select: { emailMessageId: true, sentAt: true }, orderBy: { sentAt: 'desc' } }),
      ]);
      const companies = await tx.company.findMany({ where: { tenantId: auth.tenantId, id: { in: contacts.map((c) => c.companyId).filter((c): c is string => !!c) } }, select: { id: true, name: true } });
      return rows.map((r) => {
        const c = contacts.find((x) => x.id === r.contactId);
        return {
          id: r.id,
          subject: r.subject,
          fromAddress: r.fromAddress,
          toAddresses: r.toAddresses,
          sentAt: r.sentAt.toISOString(),
          snippet: r.snippet,
          direction: r.direction,
          transferredAt: transfers.find((t) => t.emailMessageId === r.id)?.sentAt?.toISOString() ?? null,
          contact: c ? { id: c.id, name: [c.firstName, c.lastName].filter(Boolean).join(' '), companyId: c.companyId, companyName: companies.find((x) => x.id === c.companyId)?.name ?? null } : null,
        };
      });
    });
  }

  async sendMailboxEmail(auth: AuthContext, input: SampbidxSendMailboxEmailInput, meta: RequestMeta): Promise<SampbidxTransferRow> {
    const conn = await this.usableConnection(auth.tenantId);
    const email = await this.prisma.run(auth, async (tx) => {
      const m = await tx.emailMessage.findFirst({ where: { id: input.emailMessageId, tenantId: auth.tenantId }, include: { connection: { select: { userId: true } } } });
      // Only the mailbox's owner can pick its emails; anyone else is told it does not exist.
      if (!m || m.connection.userId !== auth.userId) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Email not found.' });
      return m;
    });
    const link = await this.links(auth, input.companyId ?? null, input.rfqId ?? null, email.contactId);
    const transfer = await this.prisma.run(auth, async (tx) => {
      await this.assertNotDuplicate(tx, auth.tenantId, { emailMessageId: email.id }, input.resend, 'This email is already with SampBidx. Send it again only if SampBidx should get a second copy.');
      const t = await tx.sampbidxTransfer.create({
        data: {
          tenantId: auth.tenantId,
          kind: 'MAILBOX_EMAIL',
          title: email.subject || '(no subject)',
          emailMessageId: email.id,
          emailFrom: email.fromAddress,
          emailDate: email.sentAt,
          companyId: link.companyId,
          rfqId: link.rfqId,
          files: [],
          note: input.note ?? null,
          createdById: auth.userId,
        },
      });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'sampbidx.email_sent', entityType: 'email_message', entityId: email.id, metadata: { transferId: t.id }, meta });
      return t;
    });
    return this.deliver(auth, conn, transfer);
  }

  /** An .eml or .msg file the person saved from their mail program, sent to SampBidx as it is, attachments included. */
  async sendEmailFile(auth: AuthContext, q: SampbidxEmailFileQuery, file: { name: string; contentType: string; data: Buffer }, meta: RequestMeta): Promise<SampbidxTransferRow> {
    const conn = await this.usableConnection(auth.tenantId);
    const kind = emailFileKind(file.name, file.contentType, file.data);
    if (!kind) throw new BadRequestException({ code: 'UNSUPPORTED_TYPE', message: 'Upload the email as an .eml file (or an Outlook .msg file). Save or drag it out of your mail program.' });
    const head = kind === 'message/rfc822' ? emlHeaders(file.data) : { subject: null, from: null, date: null };
    const link = await this.links(auth, q.companyId ?? null, q.rfqId ?? null, null);
    const transfer = await this.prisma.run(auth, async (tx) => {
      const t = await tx.sampbidxTransfer.create({
        data: {
          tenantId: auth.tenantId,
          kind: 'EMAIL_FILE',
          title: head.subject || file.name,
          emailFrom: head.from,
          emailDate: head.date,
          emailFileName: file.name,
          emailFileType: kind,
          emailFileData: new Uint8Array(file.data),
          companyId: link.companyId,
          rfqId: link.rfqId,
          files: [{ name: file.name, sizeBytes: file.data.length }],
          note: q.note ?? null,
          createdById: auth.userId,
        },
      });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'sampbidx.email_file_sent', entityType: 'sampbidx_transfer', entityId: t.id, metadata: { name: file.name, bytes: file.data.length }, meta });
      return t;
    });
    return this.deliver(auth, conn, transfer);
  }

  /**
   * What SampForce reads from pasted RFQ email text, and who it would link it to, before anything is sent: the
   * employee whose address sent it, else a company whose domain matches, with a sentence when the person should
   * check. Also says when the same text was sent before. Only records the person may change are suggested.
   */
  async checkPasted(auth: AuthContext, input: SampbidxPastedCheckInput): Promise<SampbidxPastedCheck> {
    const parsed = parsePastedEmail(input.text);
    const link = await this.resolveClient(auth, parsed.fromEmail, input.companyId ?? null, input.contactId ?? null);
    const duplicate = input.text.trim().length >= 20 ? await this.findPastedDuplicate(auth, input.text) : null;
    return {
      subject: parsed.subject,
      from: parsed.from,
      fromEmail: parsed.fromEmail,
      to: parsed.to,
      cc: parsed.cc,
      date: parsed.date?.toISOString() ?? null,
      ...link,
      mentionsAttachments: mentionsAttachments(input.text),
      duplicate,
    };
  }

  /** A file to send next to pasted text (the raw request body). Kept until a transfer uses it; unused ones go after a day. */
  async uploadAttachment(auth: AuthContext, file: { name: string; contentType: string; data: Buffer }, meta: RequestMeta): Promise<{ id: string; name: string; sizeBytes: number; contentType: string }> {
    if (!file.data.length) throw new BadRequestException({ code: 'EMPTY_FILE', message: 'The file is empty.' });
    const row = await this.prisma.run(auth, async (tx) => {
      await tx.sampbidxAttachment.deleteMany({ where: { tenantId: auth.tenantId, transferId: null, createdAt: { lt: new Date(Date.now() - 24 * 3600_000) } } });
      const a = await tx.sampbidxAttachment.create({
        data: {
          tenantId: auth.tenantId,
          createdById: auth.userId,
          name: file.name.slice(0, 200),
          contentType: file.contentType || 'application/octet-stream',
          sizeBytes: file.data.length,
          sha256: createHash('sha256').update(file.data).digest('hex'),
          data: new Uint8Array(file.data),
        },
        select: { id: true, name: true, sizeBytes: true, contentType: true },
      });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'sampbidx.attachment_added', entityType: 'sampbidx_attachment', entityId: a.id, metadata: { name: a.name, bytes: a.sizeBytes }, meta });
      return a;
    });
    return row;
  }

  /** Removes an attachment the person added but has not sent yet. */
  async removeAttachment(auth: AuthContext, id: string): Promise<void> {
    const n = await this.prisma.run(auth, (tx) => tx.sampbidxAttachment.deleteMany({ where: { id, tenantId: auth.tenantId, createdById: auth.userId, transferId: null } }));
    if (!n.count) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Attachment not found.' });
  }

  /**
   * RFQ email text a client sent, pasted wherever the person works with that client (company, employee, lead, deal,
   * an email in the inbox, or the RFQs page) and sent in one click. The text goes exactly as pasted, with any files
   * added next to it. It is linked to the company and employee the person confirmed, or to the employee whose
   * address sent it; it is never linked on a guess, and no company or contact is created. It is logged on the
   * company as an "RFQ received" interaction unless the person turns that off.
   */
  async sendPastedEmail(auth: AuthContext, input: SampbidxPastedEmail, meta: RequestMeta, people?: { primaryIds: string[]; ccIds: string[] }): Promise<SampbidxTransferRow> {
    const conn = await this.usableConnection(auth.tenantId);
    const parsed = parsePastedEmail(input.text);
    const from = input.from?.trim() || parsed.from;
    const date = input.date ? new Date(input.date) : parsed.date;
    const resolved = await this.resolveClient(auth, parsed.fromEmail, input.companyId ?? null, input.contactId ?? null);
    if (input.contactId && !resolved.contact) throw new BadRequestException({ code: 'INVALID_CONTACT', message: 'That employee is not at this company.' });
    // A company found only by the email's domain is used when the person sent it on (they saw it on screen as the
    // suggestion); without an explicit company, only a certain match (the sender's own employee record) links it.
    const companyId = input.companyId ?? (resolved.confidence === 'contact' ? (resolved.company?.id ?? null) : null);
    const contact = resolved.contact && (!companyId || resolved.contact.companyId === companyId) ? resolved.contact : null;
    const link = await this.links(auth, companyId, input.rfqId ?? null, null);
    const source = input.source ?? null;
    const emailMessageId = source?.type === 'email' && source.id ? await this.visibleEmail(auth, source.id) : null;
    const companyName = link.companyId ? (await this.prisma.run(auth, (tx) => tx.company.findFirst({ where: { id: link.companyId!, tenantId: auth.tenantId }, select: { name: true } })))?.name ?? null : null;
    const subject = input.subject?.trim() || parsed.subject || (contact || companyName ? `RFQ email from ${contact?.name ?? companyName}` : 'RFQ email');
    const hash = createHash('sha256').update(pastedEmailKey(input.text)).digest('hex');
    const attachmentIds = [...new Set(input.attachmentIds ?? [])];
    const { transfer, isCopy } = await this.prisma.run(auth, async (tx) => {
      const prior = await tx.sampbidxTransfer.count({ where: { tenantId: auth.tenantId, kind: 'PASTED_EMAIL', emailTextHash: hash, delivery: 'SENT' } });
      await this.assertNotDuplicate(tx, auth.tenantId, { kind: 'PASTED_EMAIL', emailTextHash: hash }, input.resend, 'This RFQ email is already with SampBidx. Send it again only if SampBidx should get a second copy.');
      const files = attachmentIds.length
        ? await tx.sampbidxAttachment.findMany({ where: { tenantId: auth.tenantId, id: { in: attachmentIds }, createdById: auth.userId, transferId: null }, select: { id: true, name: true, sizeBytes: true } })
        : [];
      if (files.length !== attachmentIds.length) throw new BadRequestException({ code: 'INVALID_FILE', message: 'One of the attachments was already sent or removed. Add it again.' });
      checkFileLimits(files);
      const t = await tx.sampbidxTransfer.create({
        data: {
          tenantId: auth.tenantId,
          kind: 'PASTED_EMAIL',
          title: subject.slice(0, 300),
          emailFrom: from ?? null,
          emailDate: date,
          emailText: input.text,
          emailTextHash: hash,
          emailMessageId,
          contactId: contact?.id ?? null,
          companyId: link.companyId,
          rfqId: link.rfqId,
          sourceType: source?.type ?? null,
          sourceId: source?.id ?? null,
          attachmentIds: files.map((f) => f.id),
          files: files.map((f) => ({ name: f.name, sizeBytes: f.sizeBytes })),
          note: input.note ?? null,
          // Sent from the company dialog (ADR 0137): the primary and CC people go with the email.
          ...(people ? { sentPayload: { withClient: true, primaryIds: people.primaryIds, ccIds: people.ccIds } as Prisma.InputJsonValue } : {}),
          createdById: auth.userId,
        },
      });
      if (files.length) await tx.sampbidxAttachment.updateMany({ where: { tenantId: auth.tenantId, id: { in: files.map((f) => f.id) } }, data: { transferId: t.id } });
      await this.audit.record(tx, {
        tenantId: auth.tenantId,
        actorUserId: auth.userId,
        action: 'sampbidx.pasted_email_sent',
        entityType: link.companyId ? 'company' : 'sampbidx_transfer',
        entityId: link.companyId ?? t.id,
        metadata: { transferId: t.id, chars: input.text.length, files: files.length, source: source?.type ?? null, confidence: resolved.confidence },
        meta,
      });
      return { transfer: t, isCopy: prior > 0 };
    });
    // The client's email belongs in the company's communication history whatever SampBidx answers; a second copy is not logged twice.
    if (input.logInteraction && !isCopy && link.companyId && (await this.prisma.run(auth, (tx) => hasFeature(tx, auth.tenantId, 'interactions')))) {
      const logged = await this.work.logInteraction(
        auth,
        {
          companyId: link.companyId,
          contactId: contact?.id ?? null,
          kind: 'RFQ_RECEIVED',
          subject: subject.slice(0, 200),
          occurredAt: (date ?? new Date()).toISOString(),
          sender: from ? from.slice(0, 200) : null,
          remarks: input.text.slice(0, 10_000),
          rfqId: link.rfqId,
        },
        meta,
      );
      await this.prisma.run(auth, (tx) => tx.sampbidxTransfer.update({ where: { id: transfer.id }, data: { activityId: logged.id } }));
    }
    return this.deliver(auth, conn, transfer);
  }

  /** The client behind pasted text: given ids first, then the sender's employee record, then the email's domain. */
  private async resolveClient(
    auth: AuthContext,
    fromEmail: string | null,
    companyId: string | null,
    contactId: string | null,
  ): Promise<Pick<SampbidxPastedCheck, 'company' | 'contact' | 'confidence' | 'review' | 'candidates'>> {
    return this.prisma.run(auth, async (tx) => {
      const name = (c: { firstName: string; lastName: string | null }) => [c.firstName, c.lastName].filter(Boolean).join(' ');
      const pick = { id: true, firstName: true, lastName: true, email: true, companyId: true } as const;
      const editable = async (id: string) => {
        try {
          await this.work.assertEditable(auth, id);
          return true;
        } catch {
          return false;
        }
      };
      const companyRef = async (id: string | null) => (id && (await editable(id)) ? await tx.company.findFirst({ where: { id, tenantId: auth.tenantId, deletedAt: null }, select: { id: true, name: true } }) : null);
      const given = await companyRef(companyId);
      if (companyId && !given) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Company not found.' });
      if (contactId) {
        const c = await tx.contact.findFirst({ where: { id: contactId, tenantId: auth.tenantId, deletedAt: null, ...(companyId ? { companyId } : {}) }, select: pick });
        if (!c) return { company: given, contact: null, confidence: given ? 'given' : 'none', review: null, candidates: [] };
        return { company: given ?? (await companyRef(c.companyId)), contact: { id: c.id, name: name(c), email: c.email, companyId: c.companyId }, confidence: 'given', review: null, candidates: [] };
      }
      const senders = fromEmail
        ? await tx.contact.findMany({ where: { tenantId: auth.tenantId, deletedAt: null, OR: [{ matchKeys: { has: `e:${fromEmail}` } }, { email: { equals: fromEmail, mode: 'insensitive' } }] }, select: pick, take: 10 })
        : [];
      if (given) {
        const own = senders.find((c) => c.companyId === given.id);
        if (own) return { company: given, contact: { id: own.id, name: name(own), email: own.email, companyId: own.companyId }, confidence: 'given', review: null, candidates: [] };
        const elsewhere = senders.find((c) => c.companyId && c.companyId !== given.id);
        const other = elsewhere ? await companyRef(elsewhere.companyId) : null;
        return {
          company: given,
          contact: null,
          confidence: 'given',
          review: other ? `${fromEmail} is ${name(elsewhere!)} at ${other.name}, not ${given.name}. Check this is the right company before sending.` : null,
          candidates: other ? [other] : [],
        };
      }
      for (const c of senders) {
        const company = await companyRef(c.companyId);
        if (c.companyId && !company) continue;
        return {
          company,
          contact: { id: c.id, name: name(c), email: c.email, companyId: c.companyId },
          confidence: 'contact',
          review: senders.length > 1 ? `${fromEmail} belongs to more than one employee. Check it is ${name(c)}.` : null,
          candidates: [],
        };
      }
      const domain = fromEmail ? domainKey(fromEmail) : null;
      if (domain && !FREE_MAIL_DOMAINS.has(domain)) {
        const found = await tx.company.findMany({ where: { tenantId: auth.tenantId, deletedAt: null, OR: [{ matchKeys: { has: `d:${domain}` } }, { domain: { equals: domain, mode: 'insensitive' } }] }, select: { id: true, name: true }, take: 5, orderBy: { createdAt: 'asc' } });
        const usable: { id: string; name: string }[] = [];
        for (const f of found) if (await editable(f.id)) usable.push(f);
        if (usable.length) {
          return {
            company: usable[0]!,
            contact: null,
            confidence: 'domain',
            review: `No employee has the address ${fromEmail}. ${usable[0]!.name} was found by the domain ${domain}; check it before sending.`,
            candidates: usable,
          };
        }
      }
      return {
        company: null,
        contact: null,
        confidence: 'none',
        review: fromEmail ? `No client in SampForce has the address ${fromEmail}. Choose the company, or send it without one.` : 'SampForce could not find who sent this. Choose the company, or send it without one.',
        candidates: [],
      };
    });
  }

  /** The latest send of the same pasted text (spacing and case ignored) that is with SampBidx or on its way. */
  private async findPastedDuplicate(auth: AuthContext, text: string): Promise<SampbidxPastedCheck['duplicate']> {
    const hash = createHash('sha256').update(pastedEmailKey(text)).digest('hex');
    return this.prisma.run(auth, async (tx) => {
      const t = await tx.sampbidxTransfer.findFirst({ where: { tenantId: auth.tenantId, kind: 'PASTED_EMAIL', emailTextHash: hash, delivery: { in: ['SENT', 'SENDING'] } }, orderBy: { createdAt: 'desc' }, select: { id: true, remoteId: true, sentAt: true, createdById: true, companyId: true } });
      if (!t) return null;
      const [people, company] = await Promise.all([personRefs(tx, auth.tenantId, [t.createdById]), t.companyId ? tx.company.findFirst({ where: { id: t.companyId, tenantId: auth.tenantId }, select: { name: true } }) : null]);
      return { transferId: t.id, remoteId: t.remoteId, sentAt: t.sentAt?.toISOString() ?? null, sentBy: people.get(t.createdById)?.name ?? null, company: company?.name ?? null };
    });
  }

  /** An email the person may read (their own mailbox's, or one in the shared inbox they can open). */
  private async visibleEmail(auth: AuthContext, id: string): Promise<string> {
    const m = await this.prisma.run(auth, (tx) => tx.emailMessage.findFirst({ where: { id, tenantId: auth.tenantId }, select: { id: true } }));
    if (!m) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Email not found.' });
    return m.id;
  }

  // ─── Send a company (client) and its RFQ (ADR 0080) ───

  /**
   * The preview of "Send to SampBidx" on a company: the client, the employees to pick from (RFQ contributors first),
   * the chosen employee(s) as SampBidx contacts, the chosen RFQ with its country rows, and what still blocks sending.
   */
  async companyPreview(auth: AuthContext, companyId: string, q: { contactId?: string; rfqId?: string; contactIds?: string; ccContactIds?: string }): Promise<SampbidxCompanyPreview> {
    await this.work.assertEditable(auth, companyId);
    const ids = (v: string | undefined) => (v ?? '').split(',').map((x) => x.trim()).filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, SAMPBIDX_MAX_CONTACTS_PER_ROLE);
    const ctx = await this.companyContext(auth, companyId, q.contactId ?? null, ids(q.contactIds), ids(q.ccContactIds));
    const conn = await this.prisma.run(auth, (tx) => tx.appConnection.findUnique({ where: { tenantId_provider: { tenantId: auth.tenantId, provider: 'SAMPBIDX' } } }));
    const tid = auth.tenantId;
    const { company, link, employees, chosen } = ctx;
    const [allRfqs, sentRfqs, contactRfqs, looseRfq, stageRows] = await this.prisma.run(auth, async (tx) =>
      Promise.all([
        tx.rfq.findMany({ where: { tenantId: tid, companyId, deletedAt: null }, orderBy: { receivedAt: 'desc' }, take: 200 }),
        tx.sampbidxTransfer.findMany({ where: { tenantId: tid, companyId, kind: 'RFQ', delivery: 'SENT' }, select: { rfqId: true } }),
        tx.rfq.findMany({ where: { tenantId: tid, companyId, deletedAt: null, contactId: { not: null } }, select: { contactId: true, receivedAt: true } }),
        tx.activity.findMany({ where: { tenantId: tid, companyId, deletedAt: null, interaction: 'RFQ_RECEIVED', contactId: { not: null }, OR: [{ rfqId: null }, { rfqId: { isSet: false } }] }, select: { contactId: true, occurredAt: true } }),
        this.stages.ensureStages(tx, tid),
      ]),
    );
    const contributorOf = (e: (typeof employees)[number]) => {
      const dates = [...contactRfqs.filter((r) => r.contactId === e.id).map((r) => r.receivedAt), ...looseRfq.filter((a) => a.contactId === e.id).map((a) => a.occurredAt)].sort((a, b) => b.getTime() - a.getTime());
      return { rfqCount: dates.length, status: contributorStatus({ rfqCount: dates.length, lastRfqAt: dates[0] ?? null, markedAt: e.rfqContributorAt }) };
    };
    const rank = { ACTIVE: 0, CONTRIBUTOR: 1, NONE: 2 } as const;
    const employeeRows = employees
      .map((e) => {
        const k = contributorOf(e);
        const st = e.stageId ? stageRows.find((s) => s.id === e.stageId) : undefined;
        return {
          id: e.id, name: [e.firstName, e.lastName].filter(Boolean).join(' '), jobTitle: e.jobTitle, email: e.email, phone: e.phone, contributor: k.status, rfqCount: k.rfqCount,
          stage: st ? { name: st.name, color: st.color, key: st.key, phase: st.phase ?? 'NEW' } : null,
        };
      })
      .sort((a, b) => rank[a.contributor] - rank[b.contributor] || b.rfqCount - a.rfqCount || a.name.localeCompare(b.name));
    const sentIds = new Set(sentRfqs.map((r) => r.rfqId));
    const nameOf = (id: string | null) => {
      const e = id ? employees.find((x) => x.id === id) : undefined;
      return e ? { id: e.id, name: [e.firstName, e.lastName].filter(Boolean).join(' ') } : null;
    };
    const rfqList = allRfqs
      .map((r) => ({ id: r.id, number: r.number, projectName: r.projectName, status: r.status, receivedAt: r.receivedAt.toISOString(), contact: nameOf(r.contactId), alreadySent: sentIds.has(r.id) }))
      .sort((a, b) => Number(b.contact?.id === q.contactId) - Number(a.contact?.id === q.contactId));
    let rfq: SampbidxCompanyPreview['rfq'] = null;
    if (q.rfqId) {
      const r = await this.work.getRfq(auth, q.rfqId);
      if (r.company.id !== companyId) throw new BadRequestException({ code: 'INVALID_RFQ', message: 'That RFQ is not from this company.' });
      rfq = {
        id: r.id, number: r.number, projectName: r.projectName, description: r.description, serviceCategory: r.serviceCategory, service: r.service, methodology: r.methodology,
        currency: r.currency, receivedAt: r.receivedAt, deadlineAt: r.deadlineAt,
        lines: rfqLinesOut(r).map((l) => ({ country: l.country, targetGroup: l.targetGroup, quota: l.quota, loi: l.loiMinutes, ir: l.incidenceRatePercent, cpi: l.cpi, description: l.description })),
        totalQuotation: r.totalQuotation, missing: missingFields(r), files: r.files,
        contactMismatch: r.contact && q.contactId && r.contact.id !== q.contactId ? r.contact : null,
      };
    }
    const blockers: string[] = [];
    if (!conn || conn.status === 'DISCONNECTED') blockers.push('SampBidx is not connected. A workspace admin connects it in Integrations.');
    if (!chosen.some((p) => p.role === 'PRIMARY')) blockers.push('Pick at least one primary contact: the employee who shared the RFQ.');
    for (const p of chosen) for (const f of missingContactFields(p)) blockers.push(`${p.name.value || 'An employee'}: ${CONTACT_FIELD_LABEL[f]} is required by SampBidx.`);
    if (rfq?.missing.length) blockers.push(`${rfq.number} is missing ${rfq.missing.map((m) => RFQ_FIELD_LABEL[m]).join(', ')}. Fill these in on the RFQ.`);
    return {
      connected: !!conn && conn.status !== 'DISCONNECTED',
      company: {
        id: company.id,
        name: value(company.name, true),
        website: value(website(company), false),
        industry: value(company.industry, false),
        leadNumber: company.leadNumber,
        logoUrl: null,
        office: { label: 'Head office', country: value(company.country, false), city: value(company.city, false), address: value(company.address, false) },
      },
      dashboard: await this.dashboardFor(auth, company, false),
      client: link ? { remoteId: link.remoteId, remoteUrl: link.remoteUrl, lastSyncedAt: link.lastSyncedAt?.toISOString() ?? null } : null,
      employees: employeeRows,
      contacts: chosen,
      rfqs: rfqList,
      rfq,
      blockers,
      transfers: await this.list(auth, { companyId, limit: 30 }),
    };
  }

  /**
   * Sends the company to SampBidx as a client with the picked employees, then (if one is picked) the RFQ from the
   * employee who shared it. Gaps typed on the preview are saved to the SampForce records first. The RFQ goes only
   * after SampBidx confirms the client, so the bid can be linked to it.
   */
  async sendCompany(auth: AuthContext, input: z.output<typeof sampbidxSendCompanySchema>, meta: RequestMeta): Promise<SampbidxCompanySendResult> {
    const conn = await this.usableConnection(auth.tenantId);
    await this.work.assertEditable(auth, input.companyId, input.rfqId ?? null);
    const roles = sampbidxContactRoles(input);
    const contactIds = [...roles.primary, ...roles.cc];
    await this.saveCompletion(auth, input, contactIds, meta);
    const ctx = await this.companyContext(auth, input.companyId, input.contactId, roles.primary.slice(1), roles.cc);
    if (ctx.chosen.length !== contactIds.length) throw new BadRequestException({ code: 'INVALID_CONTACT', message: 'One of the chosen employees is not at this company.' });
    const gaps = ctx.chosen.flatMap((p) => missingContactFields(p).map((f) => ({ path: `contacts.${p.id}.${f}`, message: 'is required' })));
    if (gaps.length) throw new BadRequestException({ code: 'SAMPBIDX_INCOMPLETE', message: 'Fill in the details SampBidx requires before sending.', details: gaps });
    let rfq: RfqRow | null = null;
    if (input.rfqId) {
      rfq = await this.work.editableRfq(auth, input.rfqId);
      const missing = missingFields(rfq);
      if (missing.length) throw new BadRequestException({ code: 'SAMPBIDX_INCOMPLETE', message: 'Fill in the missing RFQ details before sending it to SampBidx.', details: missing.map((m) => ({ path: `rfq.${m}`, message: 'is required' })) });
      await this.prisma.run(auth, (tx) => this.assertNotDuplicate(tx, auth.tenantId, { rfqId: rfq!.id, kind: 'RFQ' }, input.resend, `${rfq!.number} is already with SampBidx. Send it again only if SampBidx should get a second copy.`));
    }
    // The RFQ email and its documents (ADR 0137) are checked before anything goes, so the client never goes alone by mistake.
    const email = input.rfqEmail ?? null;
    if (email) {
      const hash = createHash('sha256').update(pastedEmailKey(email.text)).digest('hex');
      const ids = [...new Set(email.attachmentIds)];
      await this.prisma.run(auth, async (tx) => {
        await this.assertNotDuplicate(tx, auth.tenantId, { kind: 'PASTED_EMAIL', emailTextHash: hash }, input.resend, 'This RFQ email is already with SampBidx. Send it again only if SampBidx should get a second copy.');
        const files = ids.length ? await tx.sampbidxAttachment.findMany({ where: { tenantId: auth.tenantId, id: { in: ids }, createdById: auth.userId, transferId: null }, select: { id: true, name: true, sizeBytes: true } }) : [];
        if (files.length !== ids.length) throw new BadRequestException({ code: 'INVALID_FILE', message: 'One of the documents was already sent or removed. Add it again.' });
        checkFileLimits(files);
      });
    }
    const companyName = ctx.company.name;
    const clientTransfer = await this.prisma.run(auth, async (tx) => {
      const t = await tx.sampbidxTransfer.create({
        data: {
          tenantId: auth.tenantId,
          kind: 'CLIENT',
          title: `Client ${companyName}`,
          companyId: input.companyId,
          contactId: input.contactId,
          rfqId: input.rfqId ?? null,
          note: input.note ?? null,
          sentPayload: { contactIds, primaryIds: roles.primary, ccIds: roles.cc, mayReceiveQuotes: input.mayReceiveQuotes } as Prisma.InputJsonValue,
          createdById: auth.userId,
        },
      });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'sampbidx.client_sent', entityType: 'company', entityId: input.companyId, metadata: { transferId: t.id, contacts: contactIds.length, primary: roles.primary.length, cc: roles.cc.length, rfqId: input.rfqId ?? null }, meta });
      return t;
    });
    const client = await this.deliver(auth, conn, clientTransfer);
    if (client.delivery !== 'SENT') return { client, rfq: null, email: null };
    const sendEmail = () =>
      email
        ? this.sendPastedEmail(
            auth,
            { companyId: input.companyId, contactId: input.contactId, attachmentIds: email.attachmentIds, source: { type: 'company', id: input.companyId }, rfqId: input.rfqId ?? null, text: email.text, subject: email.subject, note: input.note ?? null, logInteraction: true, resend: input.resend },
            meta,
            { primaryIds: roles.primary, ccIds: roles.cc },
          )
        : Promise.resolve(null);
    if (!rfq) return { client, rfq: null, email: await sendEmail() };
    // The RFQ goes with the employee the person picked as the one who shared it.
    if (rfq.contact?.id !== input.contactId) {
      await this.work.updateRfq(auth, rfq.id, { contactId: input.contactId }, meta);
      rfq = await this.work.getRfq(auth, rfq.id);
    }
    const files = await this.prisma.run(auth, (tx) =>
      tx.companyFile.findMany({ where: { tenantId: auth.tenantId, rfqId: rfq!.id, ...(input.fileIds ? { id: { in: input.fileIds } } : {}) }, select: { id: true, name: true, sizeBytes: true }, orderBy: { createdAt: 'asc' } }),
    );
    if (input.fileIds && files.length !== new Set(input.fileIds).size) throw new BadRequestException({ code: 'INVALID_FILE', message: 'One of the chosen files is not attached to this RFQ.' });
    checkFileLimits(files);
    const rfqTransfer = await this.prisma.run(auth, async (tx) => {
      const t = await tx.sampbidxTransfer.create({
        data: {
          tenantId: auth.tenantId,
          kind: 'RFQ',
          title: `${rfq!.number} ${rfq!.projectName}`,
          rfqId: rfq!.id,
          companyId: input.companyId,
          contactId: input.contactId,
          fileIds: files.map((f) => f.id),
          files: files.map((f) => ({ name: f.name, sizeBytes: f.sizeBytes })),
          note: input.note ?? null,
          sentPayload: { withClient: true, primaryIds: roles.primary, ccIds: roles.cc } as Prisma.InputJsonValue,
          createdById: auth.userId,
        },
      });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'sampbidx.rfq_sent', entityType: 'rfq', entityId: rfq!.id, metadata: { transferId: t.id, files: files.length, withClient: true }, meta });
      return t;
    });
    const rfqRow = await this.deliver(auth, conn, rfqTransfer);
    return { client, rfq: rfqRow, email: await sendEmail() };
  }

  /** Saves what the person typed on the preview into the company and employee records (audited like any edit). */
  async saveCompletion(auth: AuthContext, input: z.output<typeof sampbidxSendCompanySchema>, contactIds: string[], meta: RequestMeta) {
    const done = input.completion;
    if (!done) return;
    await this.prisma.run(auth, async (tx) => {
      const co = done.company ?? {};
      const companyData: Prisma.CompanyUpdateInput = {};
      if (co.website !== undefined && co.website) companyData.website = co.website;
      if (co.industry !== undefined && co.industry) companyData.industry = co.industry;
      if (co.country) companyData.country = co.country;
      if (co.city !== undefined && co.city) companyData.city = co.city;
      if (Object.keys(companyData).length) {
        await tx.company.update({ where: { id: input.companyId }, data: { ...companyData, updatedById: auth.userId } });
        await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'company.updated', entityType: 'company', entityId: input.companyId, metadata: { fields: Object.keys(companyData), via: 'sampbidx_preview' }, meta });
      }
      for (const [id, c] of Object.entries(done.contacts ?? {})) {
        if (!contactIds.includes(id)) continue;
        const exists = await tx.contact.findFirst({ where: { id, tenantId: auth.tenantId, companyId: input.companyId, deletedAt: null }, select: { id: true } });
        if (!exists) throw new BadRequestException({ code: 'INVALID_CONTACT', message: 'One of the chosen employees is not at this company.' });
        const data: Prisma.ContactUpdateInput = {};
        if (c.email) data.email = c.email;
        if (c.jobTitle) data.jobTitle = c.jobTitle;
        if (c.phone) data.phone = c.phone;
        if (c.country) data.country = c.country;
        if (c.timeZone) data.timezone = c.timeZone;
        if (!Object.keys(data).length) continue;
        await tx.contact.update({ where: { id }, data: { ...data, updatedById: auth.userId } });
        await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'contact.updated', entityType: 'contact', entityId: id, metadata: { fields: Object.keys(data), via: 'sampbidx_preview' }, meta });
      }
    });
  }

  /** The company, its link to a SampBidx client, its employees, and the chosen ones as SampBidx contacts. */
  async companyContext(auth: AuthContext, companyId: string, contactId: string | null, extra: string[], cc: string[] = []) {
    return this.prisma.run(auth, async (tx) => {
      const company = await tx.company.findFirst({ where: { id: companyId, tenantId: auth.tenantId, deletedAt: null } });
      if (!company) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Company not found.' });
      const [link, employees] = await Promise.all([
        tx.sampbidxClient.findUnique({ where: { tenantId_companyId: { tenantId: auth.tenantId, companyId } } }),
        tx.contact.findMany({ where: { tenantId: auth.tenantId, companyId, deletedAt: null }, orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }], take: 1000 }),
      ]);
      const remote = new Map(((link?.contacts as { contactId: string; remoteId: string }[] | null) ?? []).map((c) => [c.contactId, c.remoteId]));
      const primary = [...new Set([contactId, ...extra].filter((x): x is string => !!x))];
      const copied = [...new Set(cc)].filter((id) => !primary.includes(id));
      const pick = (list: string[], role: 'PRIMARY' | 'CC') =>
        list
          .map((id) => employees.find((e) => e.id === id))
          .filter((e): e is (typeof employees)[number] => !!e)
          .map((e) => previewContact(e, company, remote.get(e.id) ?? null, role, role === 'PRIMARY' && e.id === contactId));
      const chosen: SampbidxPreviewContact[] = [...pick(primary, 'PRIMARY'), ...pick(copied, 'CC')];
      return { company, link, employees, chosen };
    });
  }

  // ─── History and retries ───

  async list(auth: AuthContext, q: Partial<SampbidxTransferListQuery>): Promise<SampbidxTransferRow[]> {
    return this.prisma.run(auth, async (tx) => {
      const rows = await tx.sampbidxTransfer.findMany({
        where: { tenantId: auth.tenantId, ...(q.rfqId ? { rfqId: q.rfqId } : {}), ...(q.companyId ? { companyId: q.companyId } : {}), ...(q.delivery ? { delivery: q.delivery } : {}) },
        orderBy: { createdAt: 'desc' },
        take: q.limit ?? 50,
        omit: { emailFileData: true },
      });
      return this.rows(tx, auth.tenantId, rows);
    });
  }

  /** Sends a failed (or interrupted) transfer again, with the same Idempotency-Key. */
  async retry(auth: AuthContext, id: string, meta: RequestMeta): Promise<SampbidxTransferRow> {
    const conn = await this.usableConnection(auth.tenantId);
    const t = await this.prisma.run(auth, (tx) => tx.sampbidxTransfer.findFirst({ where: { id, tenantId: auth.tenantId } }));
    if (!t) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Transfer not found.' });
    if (t.delivery === 'SENT') throw new ConflictException({ code: 'ALREADY_SENT', message: 'SampBidx already has this one.' });
    if (t.delivery === 'SENDING' && Date.now() - t.updatedAt.getTime() < STALE_SENDING_MS) throw new ConflictException({ code: 'IN_PROGRESS', message: 'This is being sent right now.' });
    if (t.companyId) await this.work.assertEditable(auth, t.companyId, t.rfqId);
    else if (t.createdById !== auth.userId) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Transfer not found.' });
    await this.prisma.run(auth, (tx) => this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'sampbidx.retried', entityType: 'sampbidx_transfer', entityId: t.id, metadata: { attempts: t.attempts }, meta }));
    return this.deliver(auth, conn, t);
  }

  /** Set by SampBidx chat (ADR 0078): a status change as a line in the RFQ's chat. */
  onStatus: ((tenantId: string, transferId: string, text: string) => Promise<void>) | null = null;

  // ─── SampBidx's status callback ───

  /** A status update from SampBidx, signed with the workspace's callback secret. Unknown transfers are ignored. */
  async callback(hookId: string, raw: Buffer | undefined, timestamp: string | undefined, signature: string | undefined): Promise<{ ok: true; matched: boolean }> {
    const conn = /^[a-f0-9]{24}$/.test(hookId)
      ? await this.prisma.run({ lookup: { AppConnection: { provider: 'SAMPBIDX', externalAccountId: hookId } } }, (tx) => tx.appConnection.findFirst({ where: { provider: 'SAMPBIDX', externalAccountId: hookId } }))
      : null;
    if (!conn || conn.status === 'DISCONNECTED' || !raw || !verifySampbidxSignature(this.keys(conn).callbackSecret, timestamp, raw, signature)) {
      throw new UnauthorizedException({ code: 'INVALID_SIGNATURE', message: 'The request signature is not valid.' });
    }
    let body: SampbidxCallback;
    try {
      body = sampbidxCallbackSchema.parse(JSON.parse(raw.toString('utf8')));
    } catch {
      throw new BadRequestException({ code: 'INVALID_BODY', message: 'The request body is not valid.' });
    }
    const tenantId = conn.tenantId;
    const now = new Date();
    const updated = await this.prisma.run({ tenantId }, async (tx) => {
      const t = await tx.sampbidxTransfer.findFirst({
        where: { tenantId, OR: [...(body.transferId ? [{ id: body.transferId }] : []), ...(body.sampbidxId ? [{ remoteId: body.sampbidxId }] : [])] },
        omit: { emailFileData: true },
      });
      await tx.appConnection.update({ where: { id: conn.id }, data: { settings: { ...(conn.settings as object), lastCallbackAt: now.toISOString() } as Prisma.InputJsonValue } });
      if (!t) return null;
      const row = await tx.sampbidxTransfer.update({
        where: { id: t.id },
        data: {
          remoteStatus: body.status,
          remoteNote: body.note ?? t.remoteNote,
          remoteUrl: body.url ?? t.remoteUrl,
          remoteId: t.remoteId ?? body.sampbidxId ?? null,
          remoteUpdatedAt: now,
          // A callback proves SampBidx has it, even if SampForce never saw the answer to the send.
          ...(t.delivery !== 'SENT' ? { delivery: 'SENT', sentAt: t.sentAt ?? now, lastError: null } : {}),
        },
        omit: { emailFileData: true },
      });
      await this.notifications.send(tx, tenantId, [t.createdById], {
        type: 'sampbidx.status',
        title: remoteTitle(body.status, t.title),
        body: body.note ?? '',
        link: t.rfqId ? `/app/rfqs?open=${t.rfqId}` : '/app/rfqs?tab=sampbidx',
      });
      return row;
    });
    // The RFQ's chat with the SampBidx team shows the change too (ADR 0078).
    if (updated) await this.onStatus?.(tenantId, updated.id, `${remoteTitle(body.status, updated.title)}${body.note ? `: ${body.note}` : ''}`);
    await this.apps.recordEvent(tenantId, conn, {
      kind: 'status.received',
      ok: true,
      externalId: body.sampbidxId ?? null,
      summary: updated ? `${updated.title}: ${REMOTE_LABEL[body.status]}` : `Status ${body.status} for an RFQ SampForce does not know`,
      actorUserId: null,
      entityType: updated?.rfqId ? 'rfq' : null,
      entityId: updated?.rfqId ?? null,
    });
    return { ok: true, matched: !!updated };
  }

  // ─── Sending ───

  async deliver(auth: AuthContext, conn: AppConnection, t: SampbidxTransfer | Omit<SampbidxTransfer, 'emailFileData'>): Promise<SampbidxTransferRow> {
    const keys = this.keys(conn);
    await this.prisma.run(auth, (tx) => tx.sampbidxTransfer.update({ where: { id: t.id }, data: { delivery: 'SENDING', attempts: { increment: 1 } } }));
    let accepted: { id: string; url: string | null; status: string | null; contacts?: { externalId: string; id: string }[] } | null = null;
    let failure: string | null = null;
    try {
      accepted = await this.send(auth, keys, t.id);
    } catch (e) {
      if (!(e instanceof SampbidxError)) {
        await this.prisma.run(auth, (tx) => tx.sampbidxTransfer.update({ where: { id: t.id }, data: { delivery: 'FAILED', lastError: 'SampForce could not prepare this RFQ for sending.' } }));
        throw e;
      }
      failure = e.message;
      if (e.revoked) await this.prisma.run({ tenantId: auth.tenantId }, (tx) => tx.appConnection.update({ where: { id: conn.id }, data: { status: 'ERROR', lastError: e.message } }));
    }
    const row = await this.prisma.run(auth, async (tx) => {
      const remoteStatus = accepted?.status ? accepted.status.toUpperCase() : null;
      const updated = await tx.sampbidxTransfer.update({
        where: { id: t.id },
        data: accepted
          ? { delivery: 'SENT', sentAt: new Date(), lastError: null, remoteId: accepted.id, remoteUrl: accepted.url, remoteStatus: isRemote(remoteStatus) ? remoteStatus : 'RECEIVED', remoteUpdatedAt: new Date() }
          : { delivery: 'FAILED', lastError: failure },
        omit: { emailFileData: true },
      });
      if (accepted) await tx.appConnection.update({ where: { id: conn.id }, data: { lastUsedAt: new Date(), status: 'CONNECTED', lastError: null } });
      if (accepted && t.kind === 'CLIENT' && t.companyId) {
        // One SampBidx client per company: later sends update it. Contacts SampBidx named are remembered by id.
        const prev = await tx.sampbidxClient.findUnique({ where: { tenantId_companyId: { tenantId: auth.tenantId, companyId: t.companyId } } });
        const known = new Map(((prev?.contacts as { contactId: string; remoteId: string }[] | null) ?? []).map((c) => [c.contactId, c.remoteId]));
        for (const c of (accepted as { contacts?: { externalId: string; id: string }[] }).contacts ?? []) known.set(c.externalId, c.id);
        const contacts = [...known.entries()].map(([contactId, remoteId]) => ({ contactId, remoteId })) as Prisma.InputJsonValue;
        await tx.sampbidxClient.upsert({
          where: { tenantId_companyId: { tenantId: auth.tenantId, companyId: t.companyId } },
          create: { tenantId: auth.tenantId, companyId: t.companyId, remoteId: accepted.id, remoteUrl: accepted.url, contacts, lastSyncedAt: new Date() },
          update: { remoteId: accepted.id, remoteUrl: accepted.url ?? prev?.remoteUrl ?? null, contacts, lastSyncedAt: new Date() },
        });
      }
      if (accepted && t.kind !== 'CLIENT' && t.kind !== 'DEAL') {
        // SampBidx confirmed it: the employee who shared the RFQ moves to "RFQ Sent to SampBidx" (ADR 0080).
        const contactId = t.contactId ?? (t.rfqId ? (await tx.rfq.findFirst({ where: { id: t.rfqId, tenantId: auth.tenantId }, select: { contactId: true } }))?.contactId : null);
        await this.stages.advance(tx, auth, contactId, 'RFQ_SENT_SAMPBIDX', { source: 'SAMPBIDX', rfqId: t.rfqId, note: `SampBidx reference ${accepted.id}` });
        // Only now, with SampBidx's confirmation, is it an achievement (ADR 0090): never for drafts, failures or while sending.
        this.achievements?.rfqDelivered(tx, auth.tenantId, t.createdById ?? auth.userId, t.id);
      }
      return (await this.rows(tx, auth.tenantId, [updated]))[0]!;
    });
    await this.apps.recordEvent(auth.tenantId, conn, {
      kind: accepted ? 'transfer.sent' : 'transfer.failed',
      ok: !!accepted,
      externalId: accepted?.id ?? null,
      summary: accepted ? `${t.title} sent to SampBidx` : `${t.title} not sent: ${failure}`,
      actorUserId: auth.userId,
      entityType: t.rfqId ? 'rfq' : null,
      entityId: t.rfqId,
    });
    return row;
  }

  /** Builds the request from what is stored now, so a retry sends the RFQ as it is at that moment. */
  private async send(auth: AuthContext, keys: SampbidxKeys, transferId: string) {
    const t = await this.prisma.run(auth, (tx) => tx.sampbidxTransfer.findUniqueOrThrow({ where: { id: transferId } }));
    const tenant = await this.prisma.run(auth, (tx) => tx.tenant.findUniqueOrThrow({ where: { id: auth.tenantId }, select: { name: true } }));
    const team = await this.clientTeam(auth, t.createdById, t.companyId);
    // sentBy is the person who sent it (also on a retry by someone else); clientTeam is who looks after the client.
    const source = { system: 'SampForce', workspace: tenant.name, transferId: t.id, sentBy: team.sentBy, clientTeam: team.clientTeam, note: t.note };
    if (t.kind === 'CLIENT') {
      const saved = (t.sentPayload ?? {}) as { contactIds?: string[]; primaryIds?: string[]; ccIds?: string[]; mayReceiveQuotes?: boolean };
      // Sends from before ADR 0137 have no roles: everyone in them is a primary contact.
      const primary = saved.primaryIds ?? saved.contactIds ?? (t.contactId ? [t.contactId] : []);
      const ctx = await this.companyContext(auth, t.companyId!, primary[0] ?? null, primary.slice(1), saved.ccIds ?? []);
      const gap = ctx.chosen.find((p) => missingContactFields(p).length);
      if (gap) throw new SampbidxError('invalid_local', `${gap.name.value || 'An employee'} is missing ${missingContactFields(gap).map((f) => CONTACT_FIELD_LABEL[f as keyof typeof CONTACT_FIELD_LABEL]).join(', ')}.`);
      return this.client.upsertClient(keys, t.companyId!, t.id, {
        ...clientPayload({ workspace: tenant.name, transferId: t.id, company: ctx.company, contacts: ctx.chosen, mayReceiveQuotes: saved.mayReceiveQuotes ?? true, dashboard: await this.dashboardFor(auth, ctx.company, true) }),
        relationship: await this.relationship(auth, ctx.company),
        sentBy: team.sentBy,
        clientTeam: team.clientTeam,
        note: t.note,
      });
    }
    if (t.kind === 'DEAL') {
      const deal = await this.prisma.run(auth, (tx) =>
        tx.opportunity.findFirst({ where: { id: t.dealId!, tenantId: auth.tenantId, deletedAt: null }, include: { pipeline: { select: { name: true } }, stage: { select: { name: true } } } }),
      );
      if (!deal) throw new SampbidxError('gone', 'The deal is no longer in SampForce.');
      if (!deal.companyId) throw new SampbidxError('invalid_local', 'The deal has no company, so SampBidx would not know the client.');
      const withClient = await this.clientRefs(auth, deal.companyId, deal.contactId);
      if (!withClient.client) throw new SampbidxError('invalid_local', 'SampBidx does not have this deal’s company as a client yet. Send the company first.');
      const people = await this.prisma.run(auth, (tx) => personRefs(tx, auth.tenantId, [deal.ownerId, deal.managerId]));
      return this.client.upsertDeal(keys, deal.id, t.id, {
        ...source,
        externalId: deal.id,
        ...withClient,
        deal: {
          id: deal.id,
          number: deal.dealNumber,
          name: deal.name,
          amount: deal.amount,
          currency: deal.currency,
          status: deal.status,
          pipeline: deal.pipeline.name,
          stage: deal.stage.name,
          probability: deal.probability,
          expectedCloseDate: deal.expectedCloseDate?.toISOString() ?? null,
          closedAt: deal.closedAt?.toISOString() ?? null,
          lossReason: deal.lossReason,
          owner: deal.ownerId ? (people.get(deal.ownerId)?.name ?? null) : null,
          manager: deal.managerId ? (people.get(deal.managerId)?.name ?? null) : null,
          createdAt: deal.createdAt.toISOString(),
        },
      });
    }
    if (t.kind === 'RFQ') {
      const rfq = await this.work.getRfq(auth, t.rfqId!);
      const files = await this.prisma.run(auth, (tx) => tx.companyFile.findMany({ where: { tenantId: auth.tenantId, id: { in: t.fileIds }, rfqId: t.rfqId }, orderBy: { createdAt: 'asc' } }));
      const parts: Part[] = files.map((f) => ({ name: 'files', filename: f.name, contentType: f.contentType || 'application/octet-stream', data: Buffer.from(f.data) }));
      const withClient = await this.clientRefs(auth, rfq.company.id, t.contactId ?? rfq.contact?.id ?? null);
      // Sent with the client (ADR 0137): the primary and CC people picked then, so the quote reaches all of them.
      const saved = (t.sentPayload ?? {}) as { primaryIds?: string[]; ccIds?: string[] };
      const people = saved.primaryIds?.length ? (await this.companyContext(auth, rfq.company.id, saved.primaryIds[0]!, saved.primaryIds.slice(1), saved.ccIds ?? [])).chosen : null;
      return this.client.sendRfq(keys, t.id, { ...source, ...withClient, ...(people ? { recipients: recipients(people) } : {}), rfq: rfqPayload(rfq), attachments: files.map((f) => ({ name: f.name, contentType: f.contentType, sizeBytes: f.sizeBytes, sha256: f.sha256 })) }, parts);
    }
    const links = await this.linkPayload(auth, t);
    if (t.kind === 'MAILBOX_EMAIL') {
      const m = await this.prisma.run(auth, (tx) => tx.emailMessage.findFirst({ where: { id: t.emailMessageId!, tenantId: auth.tenantId } }));
      if (!m) throw new SampbidxError('gone', 'The email is no longer in the synced mailbox.');
      return this.client.sendEmail(
        keys,
        t.id,
        { ...source, ...links, source: 'mailbox', email: { subject: m.subject, from: m.fromAddress, to: m.toAddresses, cc: m.ccAddresses, date: m.sentAt.toISOString(), text: m.bodyText ?? m.snippet ?? '', attachmentsIncluded: false } },
        null,
      );
    }
    if (t.kind === 'PASTED_EMAIL') {
      const parsed = parsePastedEmail(t.emailText ?? '');
      const [contact, files, email] = await this.prisma.run(auth, (tx) =>
        Promise.all([
          t.contactId ? tx.contact.findFirst({ where: { id: t.contactId, tenantId: auth.tenantId }, select: { id: true, firstName: true, lastName: true, email: true } }) : null,
          t.attachmentIds.length ? tx.sampbidxAttachment.findMany({ where: { tenantId: auth.tenantId, id: { in: t.attachmentIds } }, orderBy: { createdAt: 'asc' } }) : [],
          t.emailMessageId ? tx.emailMessage.findFirst({ where: { id: t.emailMessageId, tenantId: auth.tenantId }, select: { conversationId: true } }) : null,
        ]),
      );
      if (files.length !== t.attachmentIds.length) throw new SampbidxError('gone', 'An attachment of this RFQ email is no longer stored. Send the email again with its files.');
      // From the company dialog (ADR 0137): the client and its primary and CC people, as on the client itself.
      const saved = (t.sentPayload ?? {}) as { primaryIds?: string[]; ccIds?: string[] };
      const withPeople =
        saved.primaryIds?.length && t.companyId
          ? {
              client: (await this.clientRefs(auth, t.companyId, null)).client,
              recipients: recipients((await this.companyContext(auth, t.companyId, saved.primaryIds[0]!, saved.primaryIds.slice(1), saved.ccIds ?? [])).chosen),
            }
          : {};
      return this.client.sendEmail(
        keys,
        t.id,
        {
          ...source,
          ...links,
          ...withPeople,
          source: 'pasted',
          sourceReference: this.sourceReference(t, email?.conversationId ?? null),
          contact: contact ? { id: contact.id, name: [contact.firstName, contact.lastName].filter(Boolean).join(' '), email: contact.email } : null,
          email: { subject: t.title, from: t.emailFrom, to: parsed.to, cc: parsed.cc, date: t.emailDate?.toISOString() ?? null, text: t.emailText ?? '', attachmentsIncluded: files.length > 0 },
          attachments: files.map((f) => ({ name: f.name, contentType: f.contentType, sizeBytes: f.sizeBytes, sha256: f.sha256 })),
        },
        null,
        files.map((f) => ({ name: 'files', filename: f.name, contentType: f.contentType, data: Buffer.from(f.data) })),
      );
    }
    return this.client.sendEmail(
      keys,
      t.id,
      { ...source, ...links, source: 'file', email: { subject: t.title, from: t.emailFrom, date: t.emailDate?.toISOString() ?? null, fileName: t.emailFileName, attachmentsIncluded: true } },
      { name: 'message', filename: t.emailFileName ?? 'rfq.eml', contentType: t.emailFileType ?? 'message/rfc822', data: Buffer.from(t.emailFileData ?? []) },
    );
  }

  // ─── Helpers ───

  /** The whole company page for SampBidx (ADR 0137); with the logo bytes only for the real request. */
  private async dashboardFor(auth: AuthContext, company: Prisma.CompanyGetPayload<object>, withLogoData: boolean) {
    const [extra, kpis] = await Promise.all([
      this.prisma.run(auth, async (tx) => {
        const [status, parent, branches, logo, access] = await Promise.all([
          company.statusId ? tx.crmStatus.findFirst({ where: { id: company.statusId, tenantId: auth.tenantId }, select: { name: true, color: true } }) : null,
          company.parentCompanyId ? tx.company.findFirst({ where: { id: company.parentCompanyId, tenantId: auth.tenantId, deletedAt: null }, select: { name: true } }) : null,
          tx.companyBranch.findMany({ where: { tenantId: auth.tenantId, companyId: company.id }, orderBy: { createdAt: 'asc' }, take: 200 }),
          tx.companyLogo.findFirst({ where: { tenantId: auth.tenantId, companyId: company.id }, select: { contentType: true, data: withLogoData, sizeBytes: true, width: true, status: true } }),
          this.customFields.accessFor(tx, auth, 'COMPANY'),
        ]);
        return { status, parent, branches, logo, defs: access.defs.filter((d) => d.access.view && d.type !== 'FILE') };
      }),
      this.work.dashboard(auth, company.id).catch(() => null),
    ]);
    const logo = extra.logo && extra.logo.status === 'FOUND' ? extra.logo : null;
    const d = companyDashboard({
      company,
      status: extra.status,
      parentName: extra.parent?.name ?? null,
      branches: extra.branches,
      // The preview reads no bytes; the size still says there is a logo.
      logo: logo ? { contentType: logo.contentType, data: withLogoData ? logo.data : Buffer.alloc(0), sizeBytes: logo.sizeBytes, width: logo.width } : null,
      customFieldDefs: extra.defs,
      kpis,
      withLogoData,
    });
    if (!withLogoData && d.logo) delete d.logo.dataBase64;
    return d;
  }

  /** A won company's win, so SampBidx knows the client is a customer (ADR 0099). Null while it is not won. */
  private async relationship(auth: AuthContext, company: { wonAt: Date | null; wonDealId: string | null }) {
    if (!company.wonAt) return null;
    const deal = company.wonDealId
      ? await this.prisma.run(auth, (tx) => tx.opportunity.findFirst({ where: { id: company.wonDealId!, tenantId: auth.tenantId }, select: { id: true, dealNumber: true, name: true, amount: true, currency: true, closedAt: true } }))
      : null;
    return {
      status: 'WON',
      wonAt: company.wonAt.toISOString(),
      wonDeal: deal ? { externalId: deal.id, number: deal.dealNumber, name: deal.name, amount: deal.amount, currency: deal.currency, closedAt: deal.closedAt?.toISOString() ?? null } : null,
    };
  }

  /** The SampBidx client and the employee who shared the RFQ, with SampBidx's ids where known (ADR 0080). */
  private async clientRefs(auth: AuthContext, companyId: string, contactId: string | null) {
    return this.prisma.run(auth, async (tx) => {
      const [link, c] = await Promise.all([
        tx.sampbidxClient.findUnique({ where: { tenantId_companyId: { tenantId: auth.tenantId, companyId } } }),
        contactId ? tx.contact.findFirst({ where: { id: contactId, tenantId: auth.tenantId } }) : null,
      ]);
      const remote = ((link?.contacts as { contactId: string; remoteId: string }[] | null) ?? []).find((x) => x.contactId === contactId)?.remoteId ?? null;
      return {
        client: link ? { id: link.remoteId, externalId: companyId } : null,
        contact: c ? { id: remote, externalId: c.id, name: [c.firstName, c.lastName].filter(Boolean).join(' '), email: c.email, jobTitle: c.jobTitle, phone: c.phone } : null,
      };
    });
  }

  private async linkPayload(auth: AuthContext, t: Pick<SampbidxTransfer, 'companyId' | 'rfqId'>) {
    const company = t.companyId ? await this.prisma.run(auth, (tx) => tx.company.findFirst({ where: { id: t.companyId!, tenantId: auth.tenantId }, select: { id: true, name: true, leadNumber: true, country: true } })) : null;
    const rfq = t.rfqId ? await this.work.getRfq(auth, t.rfqId).catch(() => null) : null;
    return { company: company ? { id: company.id, name: company.name, leadNumber: company.leadNumber, country: company.country } : null, rfq: rfq ? rfqPayload(rfq) : null };
  }

  /** Optional company and RFQ links for an email transfer; the email's contact's company is used when none is given. */
  private async links(auth: AuthContext, companyId: string | null, rfqId: string | null, contactId: string | null): Promise<{ companyId: string | null; rfqId: string | null }> {
    if (rfqId && !companyId) companyId = (await this.work.getRfq(auth, rfqId)).company.id;
    if (companyId) {
      await this.work.assertEditable(auth, companyId, rfqId);
      return { companyId, rfqId };
    }
    if (contactId) {
      const c = await this.prisma.run(auth, (tx) => tx.contact.findFirst({ where: { id: contactId, tenantId: auth.tenantId, deletedAt: null }, select: { companyId: true } }));
      if (c?.companyId) {
        try {
          await this.work.assertEditable(auth, c.companyId);
          return { companyId: c.companyId, rfqId: null };
        } catch {
          // A company the person cannot change is simply not linked.
        }
      }
    }
    return { companyId: null, rfqId: null };
  }

  private async assertNotDuplicate(tx: Prisma.TransactionClient, tenantId: string, where: Prisma.SampbidxTransferWhereInput, resend: boolean | undefined, message: string) {
    const prior = await tx.sampbidxTransfer.findMany({ where: { tenantId, ...where, delivery: { in: ['SENT', 'SENDING'] } }, select: { delivery: true, updatedAt: true }, take: 5 });
    if (prior.some((p) => p.delivery === 'SENDING' && Date.now() - p.updatedAt.getTime() < STALE_SENDING_MS)) throw new ConflictException({ code: 'IN_PROGRESS', message: 'This is being sent right now.' });
    if (!resend && prior.some((p) => p.delivery === 'SENT')) throw new ConflictException({ code: 'ALREADY_SENT', message });
  }

  async rows(tx: Prisma.TransactionClient, tenantId: string, rows: Omit<SampbidxTransfer, 'emailFileData'>[]): Promise<SampbidxTransferRow[]> {
    if (!rows.length) return [];
    const [rfqs, companies, people, contacts] = await Promise.all([
      tx.rfq.findMany({ where: { tenantId, id: { in: rows.map((r) => r.rfqId).filter((x): x is string => !!x) } }, select: { id: true, number: true, projectName: true } }),
      tx.company.findMany({ where: { tenantId, id: { in: rows.map((r) => r.companyId).filter((x): x is string => !!x) } }, select: { id: true, name: true, pocUserId: true, ownerId: true } }),
      personRefs(tx as never, tenantId, rows.map((r) => r.createdById)),
      tx.contact.findMany({ where: { tenantId, id: { in: rows.map((r) => r.contactId).filter((x): x is string => !!x) } }, select: { id: true, firstName: true, lastName: true } }),
    ]);
    const pocs = await personRefs(tx as never, tenantId, companies.flatMap((c) => [c.pocUserId, c.ownerId]));
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind as SampbidxTransferKind,
      title: r.title,
      rfq: rfqs.find((x) => x.id === r.rfqId) ?? null,
      company: ((c) => (c ? { id: c.id, name: c.name } : null))(companies.find((x) => x.id === r.companyId)),
      clientPoc: ((c) => { const id = c?.pocUserId ?? c?.ownerId; return id ? (pocs.get(id)?.name ?? null) : null; })(companies.find((x) => x.id === r.companyId)),
      emailFrom: r.emailFrom,
      emailDate: r.emailDate?.toISOString() ?? null,
      contact: ((c) => (c ? { id: c.id, name: [c.firstName, c.lastName].filter(Boolean).join(' ') } : null))(contacts.find((x) => x.id === r.contactId)),
      source: r.sourceType ? { type: r.sourceType as SampbidxCaptureSource, id: r.sourceId } : null,
      files: Array.isArray(r.files) ? (r.files as { name: string; sizeBytes: number }[]) : [],
      note: r.note,
      delivery: r.delivery as SampbidxTransferRow['delivery'],
      attempts: r.attempts,
      lastError: r.lastError,
      remoteId: r.remoteId,
      remoteUrl: safeLink(r.remoteUrl),
      remoteStatus: isRemote(r.remoteStatus) ? r.remoteStatus : null,
      remoteNote: r.remoteNote,
      remoteUpdatedAt: r.remoteUpdatedAt?.toISOString() ?? null,
      sentBy: people.get(r.createdById)?.name ?? null,
      sentAt: r.sentAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  private async connection(tenantId: string): Promise<AppConnection> {
    const conn = await this.prisma.run({ tenantId }, (tx) => tx.appConnection.findUnique({ where: { tenantId_provider: { tenantId, provider: 'SAMPBIDX' } } }));
    if (!conn) throw new NotFoundException({ code: 'NOT_CONNECTED', message: 'SampBidx is not connected. A workspace admin can connect it in Integrations.' });
    return conn;
  }

  async usableConnection(tenantId: string): Promise<AppConnection> {
    let conn: AppConnection;
    try {
      conn = await this.apps.requireConnection(tenantId, 'sampbidx');
    } catch (e) {
      if (e instanceof AppError) throw new BadRequestException({ code: 'APP_ERROR', message: e.message });
      throw e;
    }
    if (conn.status === 'ERROR') throw new BadRequestException({ code: 'APP_ERROR', message: `SampBidx cannot be used right now: ${conn.lastError ?? 'the last call was refused'} A workspace admin can test and fix the connection on the SampBidx settings page.` });
    return conn;
  }

  keys(conn: AppConnection): SampbidxKeys {
    return JSON.parse(this.box.open(conn.credentialsEncrypted)) as SampbidxKeys;
  }

  /**
   * The SampForce people behind a send, by name, email and designation: who sent it, and for the linked client its
   * point of contact (POC), owner and manager.
   */
  private async clientTeam(auth: AuthContext, senderId: string, companyId: string | null) {
    return this.prisma.run(auth, async (tx) => {
      const company = companyId ? await tx.company.findFirst({ where: { id: companyId, tenantId: auth.tenantId }, select: { pocUserId: true, ownerId: true, managerId: true } }) : null;
      const ids = [senderId, company?.pocUserId, company?.ownerId, company?.managerId];
      const [refs, users] = await Promise.all([personRefs(tx, auth.tenantId, ids), tx.user.findMany({ where: { id: { in: ids.filter((x): x is string => !!x) } }, select: { id: true, email: true } })]);
      const person = (id: string | null | undefined) => {
        const r = id ? refs.get(id) : undefined;
        return r ? { id: r.id, name: r.name, email: users.find((u) => u.id === r.id)?.email ?? null, designation: r.designation } : null;
      };
      return { sentBy: person(senderId), clientTeam: company ? { poc: person(company.pocUserId), owner: person(company.ownerId), manager: person(company.managerId) } : null };
    });
  }

  /** Where the RFQ email was captured in SampForce, with a link back to that page for the SampBidx team. */
  private sourceReference(t: Pick<SampbidxTransfer, 'sourceType' | 'sourceId' | 'emailMessageId'>, conversationId: string | null) {
    if (!t.sourceType) return null;
    const web = this.env.PUBLIC_WEB_URL.replace(/\/$/, '');
    const path: Record<string, string | null> = {
      company: t.sourceId ? `/app/companies/${t.sourceId}` : null,
      contact: t.sourceId ? `/app/contacts/${t.sourceId}` : null,
      lead: t.sourceId ? `/app/leads/${t.sourceId}` : null,
      deal: t.sourceId ? `/app/deals/${t.sourceId}` : null,
      email: conversationId ? `/app/communication?conversation=${conversationId}` : null,
      rfqs: '/app/rfqs?tab=sampbidx',
    };
    const p = path[t.sourceType] ?? null;
    return { type: t.sourceType, id: t.sourceId, url: p ? `${web}${p}` : null };
  }

  private callbackUrl(hookId: string): string {
    return `${this.env.PUBLIC_WEB_URL.replace(/\/$/, '')}/api/v1/apps/sampbidx/callbacks/${hookId}`;
  }
}

const REMOTE_LABEL: Record<SampbidxRemoteStatus, string> = {
  RECEIVED: 'received',
  IN_REVIEW: 'in review',
  BIDDING: 'in bidding',
  QUOTED: 'quoted',
  WON: 'won',
  LOST: 'lost',
  REJECTED: 'rejected',
  CANCELLED: 'cancelled',
};

/** One whole sentence per status, so each can be translated as a sentence. */
function remoteTitle(status: SampbidxRemoteStatus, title: string): string {
  switch (status) {
    case 'RECEIVED':
      return `SampBidx received ${title}`;
    case 'IN_REVIEW':
      return `SampBidx is reviewing ${title}`;
    case 'BIDDING':
      return `SampBidx is bidding on ${title}`;
    case 'QUOTED':
      return `SampBidx quoted ${title}`;
    case 'WON':
      return `${title} was won in SampBidx`;
    case 'LOST':
      return `${title} was lost in SampBidx`;
    case 'REJECTED':
      return `SampBidx rejected ${title}`;
    default:
      return `${title} was cancelled in SampBidx`;
  }
}

function isRemote(s: string | null): s is SampbidxRemoteStatus {
  return !!s && s in REMOTE_LABEL;
}

function newSecret(): string {
  return `sbxcb_${randomBytes(24).toString('base64url')}`;
}

/** Only http(s) links from SampBidx are shown as links. */
function safeLink(u: string | null): string | null {
  return u && /^https?:\/\//i.test(u) ? u : null;
}

export function missingFields(rfq: RfqRow): SampbidxRequiredField[] {
  return SAMPBIDX_REQUIRED_RFQ_FIELDS.filter((f) => {
    const v = rfq[f];
    return v === null || v === undefined || (typeof v === 'string' && !v.trim()) || (typeof v === 'number' && v <= 0);
  });
}

function checkFileLimits(files: { sizeBytes: number }[]) {
  if (files.length > SAMPBIDX_MAX_FILES) throw new BadRequestException({ code: 'TOO_MANY_FILES', message: `Send at most ${SAMPBIDX_MAX_FILES} files with one RFQ.` });
  if (files.reduce((n, f) => n + f.sizeBytes, 0) > SAMPBIDX_MAX_TOTAL_BYTES) throw new BadRequestException({ code: 'FILES_TOO_LARGE', message: 'The chosen files are over 40 MB together. Leave some out.' });
}

/** .eml (checked by its headers) or Outlook .msg (checked by its file signature). */
function emailFileKind(name: string, contentType: string, data: Buffer): 'message/rfc822' | 'application/vnd.ms-outlook' | null {
  const lower = name.toLowerCase();
  const msgMagic = data.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]));
  if ((lower.endsWith('.msg') || contentType === 'application/vnd.ms-outlook') && msgMagic) return 'application/vnd.ms-outlook';
  if (lower.endsWith('.eml') || contentType === 'message/rfc822') {
    const head = data.subarray(0, 8192).toString('latin1');
    if (/^(from|subject|date|to|received|return-path|message-id|mime-version|delivered-to|x-[\w-]+):/im.test(head)) return 'message/rfc822';
  }
  return null;
}

/** The RFQ as SampBidx receives it (docs/integrations/sampbidx-api.md). */
function rfqPayload(r: RfqRow) {
  return {
    id: r.id,
    number: r.number,
    projectName: r.projectName,
    description: r.description,
    status: r.status,
    methodology: r.methodology,
    market: r.market,
    industry: r.industry,
    targetAudience: r.targetAudience,
    serviceCategory: r.serviceCategory,
    service: r.service,
    countries: [...new Set(rfqLinesOut(r).map((l) => l.country))],
    lines: rfqLinesOut(r),
    sampleSize: r.sampleSize,
    loiMinutes: r.loi,
    incidenceRatePercent: r.ir,
    cpi: r.cpi,
    totalQuotation: r.totalQuotation,
    currency: r.currency,
    receivedAt: r.receivedAt,
    deadlineAt: r.deadlineAt,
    company: { id: r.company.id, name: r.company.name, leadNumber: r.company.leadNumber },
    contact: r.contact,
    owner: r.owner ? { name: r.owner.name } : null,
    manager: r.manager ? { name: r.manager.name } : null,
  };
}

const CONTACT_FIELD_LABEL = { name: 'name', email: 'email', country: 'country', timeZone: 'time zone' } as const;
const RFQ_FIELD_LABEL: Record<SampbidxRequiredField, string> = { projectName: 'project name', methodology: 'methodology', market: 'country/market', sampleSize: 'sample size', deadlineAt: 'submission deadline' };
