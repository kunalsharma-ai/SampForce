import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import MailComposer from 'nodemailer/lib/mail-composer';
import type { ImapFlow } from 'imapflow';
import type { IntegrationConnection, MailFolder, MailMessage, Prisma, TenantTx } from '@dealflow/database';
import {
  MAIL_ATTACHMENTS_MAX_BYTES,
  type MailAddress,
  type MailAttachmentRow,
  type MailFolderRole,
  type MailFolderRow,
  type MailListQuery,
  type MailMessageDetail,
  type MailMessageRow,
  type MailSendResult,
  type MailSettings,
  type MailUpdateInput,
  mailSendSchema,
} from '@dealflow/types';
import type { z } from 'zod';
import { AuditService } from '../../audit/audit.service';
import type { AuthContext, RequestMeta } from '../../common/auth-context';
import { API_ENV, type ApiEnv } from '../../common/env';
import { PrismaService } from '../../common/prisma.service';
import { FollowUpCadenceService } from '../../crm/follow-up-cadence.service';
import { fromHeader } from '../../own-servers/own-servers.store';
import { errorMessage } from '../../worker/queue';
import { matchPeople } from '../integrations.service';
import { ProviderError, type OutgoingEmail } from '../providers';
import { storeEmail } from '../threading';
import { MailAccountService } from './mail-account.service';
import { EmailTracker } from '../../email-insights/email-tracker.service';
import { buildTrackedBody } from '../../email-insights/tracked-body';
import { closeImap, explainImapError, explainSendError, openImap, smtpTransport } from './mail-connection';
import { attachmentOf, attachmentsOf, cleanHtml, messageDocument } from './mail-parse';
import { folderOrder, MailSyncService } from './mail-sync.service';

type SendInput = z.output<typeof mailSendSchema>;

const rowSelect = {
  id: true, folderId: true, fromAddress: true, fromName: true, to: true, subject: true, snippet: true, date: true, seen: true, flagged: true, answered: true, hasAttachments: true,
} satisfies Prisma.MailMessageSelect;
type RowData = Prisma.MailMessageGetPayload<{ select: typeof rowSelect }>;

const notFound = () => new NotFoundException({ code: 'NOT_FOUND', message: 'That email is no longer in your mailbox.' });
const angle = (id: string) => `<${id.replace(/^<|>$/g, '')}>`;

/**
 * Reading and writing a person's own mailbox (ADR 0111). Only the mailbox owner ever sees its mail: every query is
 * limited to their own connection, whatever their role. Changes (read, flag, move, delete) go to the mail server first,
 * so Outlook or a phone shows the same.
 */
@Injectable()
export class MailService {
  private readonly log = new Logger(MailService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly accounts: MailAccountService,
    private readonly sync: MailSyncService,
    private readonly cadence: FollowUpCadenceService,
    private readonly audit: AuditService,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly tracker: EmailTracker,
  ) {}

  // ───────────── Reading ─────────────

  async folders(auth: AuthContext): Promise<MailFolderRow[]> {
    const conn = await this.accounts.require(auth);
    const rows = await this.prisma.run(auth, (tx) => tx.mailFolder.findMany({ where: { connectionId: conn.id, userId: auth.userId } }));
    return rows.sort(folderOrder).map((f) => ({
      id: f.id, path: f.path, name: f.name, role: f.role as MailFolderRole, total: f.total, unread: f.unread, complete: f.complete, syncedAt: f.syncedAt?.toISOString() ?? null,
    }));
  }

  async list(auth: AuthContext, q: MailListQuery): Promise<{ items: MailMessageRow[]; nextCursor: string | null; folder: MailFolderRow }> {
    const conn = await this.accounts.require(auth);
    return this.prisma.run(auth, async (tx) => {
      const folder = await this.ownFolder(tx, auth, conn, q.folderId);
      const and: Prisma.MailMessageWhereInput[] = [{ folderId: folder.id, userId: auth.userId }];
      if (q.filter === 'unread') and.push({ seen: false });
      if (q.filter === 'flagged') and.push({ flagged: true });
      if (q.filter === 'attachments') and.push({ hasAttachments: true });
      if (q.q) {
        const term = q.q;
        and.push({
          OR: [
            { subject: { contains: term, mode: 'insensitive' } },
            { fromAddress: { contains: term, mode: 'insensitive' } },
            { fromName: { contains: term, mode: 'insensitive' } },
            { snippet: { contains: term, mode: 'insensitive' } },
            { bodyText: { contains: term, mode: 'insensitive' } },
          ],
        });
      }
      const cursor = parseCursor(q.cursor);
      if (cursor) and.push({ OR: [{ date: { lt: cursor.at } }, { date: cursor.at, id: { lt: cursor.id } }] });
      const rows = await tx.mailMessage.findMany({ where: { AND: and }, select: rowSelect, orderBy: [{ date: 'desc' }, { id: 'desc' }], take: q.limit + 1 });
      const page = rows.slice(0, q.limit);
      const last = page.at(-1);
      return {
        items: await this.toRows(tx, auth, conn, page, folder.role as MailFolderRole),
        nextCursor: rows.length > q.limit && last ? `${last.date.toISOString()}_${last.id}` : null,
        folder: { id: folder.id, path: folder.path, name: folder.name, role: folder.role as MailFolderRole, total: folder.total, unread: folder.unread, complete: folder.complete, syncedAt: folder.syncedAt?.toISOString() ?? null },
      };
    });
  }

  async get(auth: AuthContext, id: string): Promise<MailMessageDetail> {
    const conn = await this.accounts.require(auth);
    return this.prisma.run(auth, async (tx) => {
      const m = await this.own(tx, auth, conn, id);
      const folder = await tx.mailFolder.findFirstOrThrow({ where: { id: m.folderId } });
      const thread = await tx.mailMessage.findMany({
        where: { connectionId: conn.id, userId: auth.userId, threadKey: m.threadKey, id: { not: m.id } },
        select: rowSelect,
        orderBy: { date: 'asc' },
        take: 50,
      });
      const [row] = await this.toRows(tx, auth, conn, [m], folder.role as MailFolderRole);
      return {
        ...row!,
        cc: (m.cc as unknown as MailAddress[]) ?? [],
        replyTo: m.replyTo,
        messageId: m.messageId,
        bodyText: m.bodyText,
        bodyHtml: m.bodyHtml ? cleanHtml(m.bodyHtml).html : null,
        hasRemoteImages: m.bodyHtml ? cleanHtml(m.bodyHtml).hasRemoteImages : false,
        attachments: (m.attachments as unknown as MailAttachmentRow[]) ?? [],
        thread: await this.toRows(tx, auth, conn, thread, 'OTHER'),
      };
    });
  }

  /** The page shown in the message frame. Pictures from the internet load only when the reader allows them. */
  async document(auth: AuthContext, id: string): Promise<string> {
    const conn = await this.accounts.require(auth);
    const m = await this.prisma.run(auth, (tx) => this.own(tx, auth, conn, id));
    return messageDocument({ html: m.bodyHtml, text: m.bodyText });
  }

  async attachment(auth: AuthContext, id: string, index: number): Promise<{ filename: string; contentType: string; content: Buffer }> {
    const conn = await this.accounts.require(auth);
    const { m, folder } = await this.prisma.run(auth, async (tx) => {
      const m = await this.own(tx, auth, conn, id);
      return { m, folder: await tx.mailFolder.findFirstOrThrow({ where: { id: m.folderId } }) };
    });
    const source = await this.withImap(conn, (client) => this.source(client, folder.path, m.uid));
    const a = await attachmentOf(source, index);
    if (!a) throw new NotFoundException({ code: 'NOT_FOUND', message: 'That attachment is not in the email any more.' });
    return a;
  }

  // ───────────── Changing ─────────────

  async update(auth: AuthContext, id: string, input: MailUpdateInput, meta: RequestMeta): Promise<MailMessageRow | null> {
    const conn = await this.accounts.require(auth);
    const { m, folder, target } = await this.prisma.run(auth, async (tx) => {
      const m = await this.own(tx, auth, conn, id);
      const folder = await tx.mailFolder.findFirstOrThrow({ where: { id: m.folderId } });
      const target = input.folderId && input.folderId !== folder.id ? await this.ownFolder(tx, auth, conn, input.folderId) : null;
      return { m, folder, target };
    });
    await this.withImap(conn, async (client) => {
      const lock = await client.getMailboxLock(folder.path);
      try {
        const set = (flag: string, on: boolean | undefined) =>
          on === undefined ? null : on ? client.messageFlagsAdd(String(m.uid), [flag], { uid: true }) : client.messageFlagsRemove(String(m.uid), [flag], { uid: true });
        await set('\\Seen', input.seen);
        await set('\\Flagged', input.flagged);
        if (target) await client.messageMove(String(m.uid), target.path, { uid: true });
      } finally {
        lock.release();
      }
    });
    if (target) {
      await this.prisma.run(auth, async (tx) => {
        await tx.mailMessage.deleteMany({ where: { id: m.id } });
        await this.recount(tx, folder.id);
        await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'mail.moved', entityType: 'integration', entityId: conn.id, metadata: { to: target.role }, meta });
      });
      await this.sync.sync(conn.id, conn.tenantId, { trigger: 'manual', folderId: target.id }).catch(() => undefined);
      return null;
    }
    return this.prisma.run(auth, async (tx) => {
      const data: Prisma.MailMessageUpdateInput = {};
      if (input.seen !== undefined) data.seen = input.seen;
      if (input.flagged !== undefined) data.flagged = input.flagged;
      const row = await tx.mailMessage.update({ where: { id: m.id }, data, select: rowSelect });
      await this.recount(tx, folder.id);
      const [out] = await this.toRows(tx, auth, conn, [row], folder.role as MailFolderRole);
      return out!;
    });
  }

  /** Moves to Deleted Items; in Deleted Items (or without one) deletes for good. */
  async remove(auth: AuthContext, id: string, meta: RequestMeta): Promise<{ permanently: boolean }> {
    const conn = await this.accounts.require(auth);
    const { m, folder, trash } = await this.prisma.run(auth, async (tx) => {
      const m = await this.own(tx, auth, conn, id);
      const folder = await tx.mailFolder.findFirstOrThrow({ where: { id: m.folderId } });
      const trash = await tx.mailFolder.findFirst({ where: { connectionId: conn.id, role: 'TRASH' } });
      return { m, folder, trash };
    });
    const permanently = !trash || folder.id === trash.id;
    await this.withImap(conn, async (client) => {
      const lock = await client.getMailboxLock(folder.path);
      try {
        if (permanently) await client.messageDelete(String(m.uid), { uid: true });
        else await client.messageMove(String(m.uid), trash.path, { uid: true });
      } finally {
        lock.release();
      }
    });
    await this.prisma.run(auth, async (tx) => {
      await tx.mailMessage.deleteMany({ where: { id: m.id } });
      await this.recount(tx, folder.id);
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: permanently ? 'mail.deleted' : 'mail.trashed', entityType: 'integration', entityId: conn.id, metadata: {}, meta });
    });
    if (!permanently) await this.sync.sync(conn.id, conn.tenantId, { trigger: 'manual', folderId: trash.id }).catch(() => undefined);
    return { permanently };
  }

  async markAllRead(auth: AuthContext, folderId: string): Promise<MailFolderRow[]> {
    const conn = await this.accounts.require(auth);
    const folder = await this.prisma.run(auth, (tx) => this.ownFolder(tx, auth, conn, folderId));
    await this.withImap(conn, async (client) => {
      const lock = await client.getMailboxLock(folder.path);
      try {
        await client.messageFlagsAdd({ seen: false }, ['\\Seen']);
      } finally {
        lock.release();
      }
    });
    await this.prisma.run(auth, async (tx) => {
      await tx.mailMessage.updateMany({ where: { folderId: folder.id, seen: false }, data: { seen: true } });
      await tx.mailFolder.update({ where: { id: folder.id }, data: { unread: 0 } });
    });
    return this.folders(auth);
  }

  // ───────────── Sending ─────────────

  /** Compose, reply, reply all and forward from the Mail page. */
  async send(auth: AuthContext, input: SendInput, meta: RequestMeta): Promise<MailSendResult> {
    const conn = await this.accounts.require(auth);
    const settings = conn.settings as unknown as MailSettings;
    const files: { filename: string; contentType: string; content: Buffer }[] = input.attachments.map((a) => ({ filename: a.filename, contentType: a.contentType, content: Buffer.from(a.content, 'base64') }));
    let headers: { inReplyTo?: string; references?: string[] } = {};
    let original: { m: MailMessage; folder: MailFolder } | null = null;
    const refId = input.inReplyToId ?? input.forwardOfId;
    if (refId) {
      original = await this.prisma.run(auth, async (tx) => {
        const m = await this.own(tx, auth, conn, refId);
        return { m, folder: await tx.mailFolder.findFirstOrThrow({ where: { id: m.folderId } }) };
      });
      if (input.inReplyToId && original.m.messageId) {
        headers = { inReplyTo: angle(original.m.messageId), references: [...original.m.references, original.m.messageId].slice(-20).map(angle) };
      }
    }
    if (input.forwardOfId && original && (original.m.attachments as unknown as MailAttachmentRow[]).length) {
      const wanted = input.forwardAttachments ? new Set(input.forwardAttachments) : null;
      const source = await this.withImap(conn, (client) => this.source(client, original!.folder.path, original!.m.uid));
      for (const a of await attachmentsOf(source)) if (!wanted || wanted.has(a.index)) files.push({ filename: a.filename, contentType: a.contentType, content: a.content });
    }
    const size = files.reduce((n, f) => n + f.content.length, 0);
    if (size > MAIL_ATTACHMENTS_MAX_BYTES) throw new BadRequestException({ code: 'VALIDATION_FAILED', message: `Attachments come to ${Math.ceil(size / 1048576)} MB; the limit is ${MAIL_ATTACHMENTS_MAX_BYTES / 1048576} MB per email.` });

    // Email Insights (ADR 0115): one tracked email per outside recipient; colleagues are left out by default.
    const tracked = input.track === false
      ? null
      : await this.tracker.prepare(auth.tenantId, {
          senderId: auth.userId, connectionId: conn.id, senderAddress: conn.accountEmail, source: 'MAIL',
          recipients: [...input.to.map((address) => ({ address, type: 'to' as const })), ...input.cc.map((address) => ({ address, type: 'cc' as const })), ...input.bcc.map((address) => ({ address, type: 'bcc' as const }))],
          subject: input.subject || '(no subject)', templateId: input.templateId, campaignId: input.campaignId,
        });
    const built = tracked
      ? buildTrackedBody(input.body, { trackOpens: tracked.trackOpens, trackClicks: tracked.trackClicks, openUrl: this.tracker.openUrl(tracked.token), clickUrl: (u) => this.tracker.clickUrl(tracked.token, u) })
      : null;
    let result: Awaited<ReturnType<MailService['deliver']>>;
    try {
      result = await this.deliver(conn, settings, {
        to: input.to, cc: input.cc, bcc: input.bcc, subject: input.subject, text: input.body, ...(built?.html ? { html: built.html } : {}), attachments: files, ...headers,
      });
    } catch (err) {
      await this.tracker.failed(tracked, errorMessage(err));
      throw err;
    }
    await this.tracker.sent(tracked, { evidence: 'smtp_accepted', providerMessageId: result.messageId, threadKey: original?.m.threadKey ?? result.messageId.toLowerCase(), response: result.response, rejected: result.rejected });

    if (input.inReplyToId && original) {
      // Mark the answered email, as Outlook does.
      await this.withImap(conn, async (client) => {
        const lock = await client.getMailboxLock(original!.folder.path);
        try {
          await client.messageFlagsAdd(String(original!.m.uid), ['\\Answered', '\\Seen'], { uid: true });
        } finally {
          lock.release();
        }
      }).catch(() => undefined);
      await this.prisma.run(auth, (tx) => tx.mailMessage.updateMany({ where: { id: original!.m.id }, data: { answered: true, seen: true } }));
    }

    // Log it on a known contact right away (the Sent folder sync would, minutes later) and tell Automation Studio.
    await this.prisma.run(auth, async (tx) => {
      const recipients = [...input.to, ...input.cc];
      const matches = await matchPeople(tx, auth.tenantId, recipients);
      const to = recipients.find((r) => matches.get(r));
      const hit = to ? matches.get(to) : undefined;
      if (hit) {
        const email = await storeEmail(tx, {
          tenantId: auth.tenantId,
          connectionId: conn.id,
          providerMessageId: result.messageId,
          threadId: original?.m.threadKey ?? result.messageId.toLowerCase(),
          direction: 'OUTBOUND',
          fromAddress: conn.accountEmail,
          toAddresses: input.to,
          ccAddresses: input.cc,
          subject: (input.subject || '(no subject)').slice(0, 500),
          snippet: input.body.slice(0, 200),
          bodyText: input.body.slice(0, 100_000),
          sentAt: new Date(),
          contactId: hit.contactId ?? null,
          leadId: hit.contactId ? null : (hit.leadId ?? null),
        });
        if (email) {
          await this.cadence.emailStored(tx, auth, email, 'SENT');
          await this.audit.publish(tx, {
            tenantId: auth.tenantId, type: 'email.sent', entityType: email.contactId ? 'contact' : 'lead', entityId: (email.contactId ?? email.leadId)!, actorUserId: auth.userId,
            payload: { emailId: email.id, to, subject: input.subject.slice(0, 200), source: 'mail', confirmed: true },
          });
        }
      }
      await this.audit.record(tx, {
        tenantId: auth.tenantId, actorUserId: auth.userId, action: 'mail.sent', entityType: 'integration', entityId: conn.id,
        metadata: { recipients: input.to.length + input.cc.length + input.bcc.length, attachments: files.length, reply: !!input.inReplyToId, forward: !!input.forwardOfId }, meta,
      });
    });

    // Bring the copy into the Sent folder now when SampForce filed it; servers that file it themselves show it next sync.
    const sent = await this.prisma.run(auth, (tx) => tx.mailFolder.findFirst({ where: { connectionId: conn.id, role: 'SENT' } }));
    if (sent) await this.sync.sync(conn.id, conn.tenantId, { trigger: 'manual', folderId: sent.id }).catch((err) => this.log.warn({ err: errorMessage(err) }, 'could not refresh Sent'));
    return { messageId: result.messageId, savedToSent: result.savedToSent };
  }

  /**
   * Sends for the CRM (one-off emails, inbox replies, sequences) when the sender's mailbox is an IMAP one. Answers
   * like the Gmail and Microsoft adapters; provider errors surface as ProviderError.
   */
  async sendForCrm(conn: IntegrationConnection, mail: OutgoingEmail): Promise<{ providerMessageId: string | null; threadId: string | null; response: string | null }> {
    const settings = conn.settings as unknown as MailSettings;
    const thread = mail.threadId && !/^(msg|subject):/.test(mail.threadId) ? mail.threadId : undefined;
    const r = await this.deliver(conn, settings, {
      to: [mail.to], cc: [], bcc: [], subject: mail.subject, text: mail.body, html: mail.html, headers: mail.headers, attachments: [],
      ...(thread ? { inReplyTo: angle(thread), references: [angle(thread)] } : {}),
    }).catch((err: unknown) => {
      throw err instanceof ConflictException ? new ProviderError((err.getResponse() as { message: string }).message, 409) : err;
    });
    return { providerMessageId: r.messageId, threadId: thread ?? r.messageId.toLowerCase(), response: r.response };
  }

  /** Builds the message, sends it over SMTP and files a copy in Sent unless the server does that itself. */
  private async deliver(
    conn: IntegrationConnection,
    settings: MailSettings,
    mail: {
      to: string[]; cc: string[]; bcc: string[]; subject: string; text: string; html?: string; headers?: Record<string, string>;
      attachments: { filename: string; contentType: string; content: Buffer }[]; inReplyTo?: string; references?: string[];
    },
  ): Promise<{ messageId: string; savedToSent: boolean; response: string | null; rejected: string[] }> {
    if (conn.status === 'ERROR' && settings.auth === 'microsoft' && /sign-?in/i.test(conn.lastError ?? '')) {
      throw new ConflictException({ code: 'REAUTH_REQUIRED', message: 'Your Microsoft sign-in expired. Sign in with Microsoft again on the Mail settings page.' });
    }
    const domain = conn.accountEmail.split('@')[1] ?? 'sampforce.local';
    const messageId = `${randomUUID()}@${domain}`;
    const extra = Object.fromEntries(Object.entries(mail.headers ?? {}).filter(([k]) => /^[A-Za-z][A-Za-z0-9-]{0,60}$/.test(k)).map(([k, v]) => [k, v.replace(/[\r\n]+/g, ' ')]));
    const raw = await new MailComposer({
      from: fromHeader(conn.accountEmail, settings.displayName),
      to: mail.to,
      cc: mail.cc.length ? mail.cc : undefined,
      bcc: mail.bcc.length ? mail.bcc : undefined,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
      messageId: angle(messageId),
      date: new Date(),
      inReplyTo: mail.inReplyTo,
      references: mail.references,
      headers: extra,
      attachments: mail.attachments.map((a) => ({ filename: a.filename, contentType: a.contentType, content: a.content })),
    })
      .compile()
      .build();

    let logins: Awaited<ReturnType<MailAccountService['logins']>>;
    try {
      logins = await this.accounts.logins(conn);
    } catch (err) {
      if ((err as { reauth?: boolean }).reauth) throw new ConflictException({ code: 'REAUTH_REQUIRED', message: 'Your Microsoft sign-in expired. Sign in with Microsoft again on the Mail settings page.' });
      throw err;
    }
    let transport: Awaited<ReturnType<typeof smtpTransport>> | null = null;
    let response: string | null = null;
    let rejected: string[] = [];
    try {
      transport = await smtpTransport(this.env, settings.smtp, logins.smtp);
      const info = (await transport.sendMail({ envelope: { from: conn.accountEmail, to: [...mail.to, ...mail.cc, ...mail.bcc] }, raw })) as { response?: string; rejected?: (string | { address: string })[] };
      response = typeof info?.response === 'string' ? info.response.slice(0, 500) : null;
      rejected = (info?.rejected ?? []).map((r) => (typeof r === 'string' ? r : r.address).toLowerCase());
      await this.accounts.recordSend(conn, null);
    } catch (err) {
      const message = explainSendError(err, settings);
      await this.accounts.recordSend(conn, message);
      throw new ConflictException({ code: 'MAIL_SEND_FAILED', message });
    } finally {
      transport?.close();
    }

    let savedToSent = settings.serverSavesSent;
    if (!settings.serverSavesSent) {
      try {
        await this.withImap(conn, async (client) => {
          const sent = await this.prisma.run({ tenantId: conn.tenantId }, (tx) => tx.mailFolder.findFirst({ where: { connectionId: conn.id, role: 'SENT' } }));
          let path = sent?.path;
          if (!path) {
            const list = await client.list();
            path = list.find((f) => f.specialUse === '\\Sent')?.path ?? list.find((f) => /^(sent|sent items)$/i.test(f.path))?.path;
            if (!path) path = (await client.mailboxCreate('Sent')).path;
          }
          await client.append(path, raw, ['\\Seen'], new Date());
        });
        savedToSent = true;
      } catch (err) {
        // The email went out; only the copy is missing. Say so in the log, not as a failure.
        this.log.warn({ err: errorMessage(err) }, 'sent, but could not file a copy in Sent');
      }
    }
    return { messageId, savedToSent, response, rejected };
  }

  // ───────────── Helpers ─────────────

  private async withImap<T>(conn: IntegrationConnection, fn: (client: ImapFlow) => Promise<T>): Promise<T> {
    let client: ImapFlow | null = null;
    const settings = conn.settings as unknown as MailSettings;
    try {
      const { imap } = await this.accounts.logins(conn);
      client = await openImap(this.env, settings.imap, imap);
      return await fn(client);
    } catch (err) {
      if (err instanceof NotFoundException || err instanceof BadRequestException || err instanceof ConflictException) throw err;
      if ((err as { reauth?: boolean }).reauth) throw new ConflictException({ code: 'REAUTH_REQUIRED', message: 'Your Microsoft sign-in expired. Sign in with Microsoft again on the Mail settings page.' });
      throw new ConflictException({ code: 'MAIL_SERVER_ERROR', message: explainImapError(err, settings) });
    } finally {
      await closeImap(client);
    }
  }

  private async source(client: ImapFlow, path: string, uid: number): Promise<Buffer> {
    const lock = await client.getMailboxLock(path, { readOnly: true });
    try {
      const m = await client.fetchOne(String(uid), { source: true }, { uid: true });
      if (!m || !m.source) throw notFound();
      return m.source;
    } finally {
      lock.release();
    }
  }

  private async own(tx: TenantTx, auth: AuthContext, conn: IntegrationConnection, id: string): Promise<MailMessage> {
    const m = await tx.mailMessage.findFirst({ where: { id, connectionId: conn.id, userId: auth.userId } });
    if (!m) throw notFound();
    return m;
  }

  private async ownFolder(tx: TenantTx, auth: AuthContext, conn: IntegrationConnection, id: string): Promise<MailFolder> {
    const f = await tx.mailFolder.findFirst({ where: { id, connectionId: conn.id, userId: auth.userId } });
    if (!f) throw new NotFoundException({ code: 'NOT_FOUND', message: 'That folder is no longer in your mailbox.' });
    return f;
  }

  private async recount(tx: TenantTx, folderId: string): Promise<void> {
    const [total, unread] = await Promise.all([tx.mailMessage.count({ where: { folderId } }), tx.mailMessage.count({ where: { folderId, seen: false } })]);
    const f = await tx.mailFolder.findFirst({ where: { id: folderId }, select: { total: true, complete: true } });
    // The server's total includes messages not fetched yet; only the unread count is ours to correct downwards.
    await tx.mailFolder.update({ where: { id: folderId }, data: { unread, ...(f?.complete ? { total } : {}) } });
  }

  /** Rows for a list, with the known contact or lead each email is with. */
  private async toRows(tx: TenantTx, auth: AuthContext, conn: IntegrationConnection, rows: RowData[], role: MailFolderRole): Promise<MailMessageRow[]> {
    if (!rows.length) return [];
    const me = conn.accountEmail.toLowerCase();
    const other = (r: RowData) => {
      const to = (r.to as unknown as MailAddress[]) ?? [];
      return role === 'SENT' || r.fromAddress === me ? to[0]?.address : r.fromAddress;
    };
    const addrs = [...new Set(rows.map(other).filter((a): a is string => !!a))];
    const matches = await matchPeople(tx, auth.tenantId, addrs);
    const contactIds = [...new Set([...matches.values()].map((m) => m.contactId).filter((v): v is string => !!v))];
    const leadIds = [...new Set([...matches.values()].map((m) => m.leadId).filter((v): v is string => !!v))];
    const [contacts, leads] = await Promise.all([
      contactIds.length ? tx.contact.findMany({ where: { id: { in: contactIds } }, select: { id: true, firstName: true, lastName: true } }) : [],
      leadIds.length ? tx.lead.findMany({ where: { id: { in: leadIds } }, select: { id: true, fullName: true } }) : [],
    ]);
    const cName = new Map(contacts.map((c) => [c.id, [c.firstName, c.lastName].filter(Boolean).join(' ')]));
    const lName = new Map(leads.map((l) => [l.id, l.fullName]));
    return rows.map((r) => {
      const hit = matches.get(other(r) ?? '');
      const person = hit?.contactId
        ? { kind: 'contact' as const, id: hit.contactId, name: cName.get(hit.contactId) ?? '' }
        : hit?.leadId
          ? { kind: 'lead' as const, id: hit.leadId, name: lName.get(hit.leadId) ?? '' }
          : null;
      return {
        id: r.id,
        folderId: r.folderId,
        from: { name: r.fromName, address: r.fromAddress },
        to: (r.to as unknown as MailAddress[]) ?? [],
        subject: r.subject,
        snippet: r.snippet,
        date: r.date.toISOString(),
        seen: r.seen,
        flagged: r.flagged,
        answered: r.answered,
        hasAttachments: r.hasAttachments,
        person,
      };
    });
  }
}

function parseCursor(c: string | undefined): { at: Date; id: string } | null {
  if (!c) return null;
  const i = c.lastIndexOf('_');
  const at = new Date(c.slice(0, i));
  const id = c.slice(i + 1);
  if (i < 0 || Number.isNaN(at.getTime()) || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  return { at, id };
}
