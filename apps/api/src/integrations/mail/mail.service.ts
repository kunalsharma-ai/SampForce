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
import { type MailContext, MailAccountService, type MailSender } from './mail-account.service';
import { EmailTracker } from '../../email-insights/email-tracker.service';
import { buildTrackedBody } from '../../email-insights/tracked-body';
import { closeImap, explainImapError, explainSendError, openImap, smtpTransport } from './mail-connection';
import { CommStore } from '../../communication-settings/comm-store';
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
 * Reading and writing a person's own mailbox (ADR 0111) and the shared email accounts given to them in Communication
 * Settings (ADR 0116). Every query is limited to that one mailbox, and on a shared account every action checks the
 * permission on the caller's access row (read-only people can open mail but not reply, send, move or delete).
 * Changes (read, flag, move, delete) go to the mail server first, so Outlook or a phone shows the same.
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
    private readonly comm: CommStore,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly tracker: EmailTracker,
  ) {}

  /** The mailbox this request works on and what the caller may do there. */
  private ctx(auth: AuthContext, accountId?: string | null): Promise<MailContext> {
    return this.accounts.context(auth, accountId);
  }

  /** Folders the caller may open: Sent needs view sent items, every other folder view inbox. */
  private mayOpen(ctx: MailContext, role: MailFolderRole): boolean {
    return role === 'SENT' ? ctx.perms.has('view_sent') : ctx.perms.has('view_inbox');
  }

  private assertFolder(ctx: MailContext, role: MailFolderRole): void {
    if (!this.mayOpen(ctx, role)) this.accounts.assertMay(ctx, role === 'SENT' ? 'view_sent' : 'view_inbox');
  }

  // ───────────── Reading ─────────────

  async folders(auth: AuthContext, accountId?: string | null): Promise<MailFolderRow[]> {
    const ctx = await this.ctx(auth, accountId);
    this.accounts.assertMay(ctx, 'view_inbox', 'view_sent');
    const conn = ctx.conn;
    const rows = await this.prisma.run(auth, (tx) => tx.mailFolder.findMany({ where: { connectionId: conn.id, userId: conn.userId } }));
    return rows.filter((f) => this.mayOpen(ctx, f.role as MailFolderRole)).sort(folderOrder).map((f) => ({
      id: f.id, path: f.path, name: f.name, role: f.role as MailFolderRole, total: f.total, unread: f.unread, complete: f.complete, syncedAt: f.syncedAt?.toISOString() ?? null,
    }));
  }

  async list(auth: AuthContext, q: MailListQuery, accountId?: string | null): Promise<{ items: MailMessageRow[]; nextCursor: string | null; folder: MailFolderRow }> {
    const ctx = await this.ctx(auth, accountId);
    const conn = ctx.conn;
    return this.prisma.run(auth, async (tx) => {
      const folder = await this.ownFolder(tx, conn, q.folderId);
      this.assertFolder(ctx, folder.role as MailFolderRole);
      const and: Prisma.MailMessageWhereInput[] = [{ folderId: folder.id, userId: conn.userId }];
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

  async get(auth: AuthContext, id: string, accountId?: string | null): Promise<MailMessageDetail> {
    const ctx = await this.ctx(auth, accountId);
    this.accounts.assertMay(ctx, 'read');
    const conn = ctx.conn;
    return this.prisma.run(auth, async (tx) => {
      const m = await this.own(tx, conn, id);
      const folder = await tx.mailFolder.findFirstOrThrow({ where: { id: m.folderId } });
      this.assertFolder(ctx, folder.role as MailFolderRole);
      const visible = (await tx.mailFolder.findMany({ where: { connectionId: conn.id }, select: { id: true, role: true } })).filter((f) => this.mayOpen(ctx, f.role as MailFolderRole)).map((f) => f.id);
      const thread = await tx.mailMessage.findMany({
        where: { connectionId: conn.id, userId: conn.userId, threadKey: m.threadKey, id: { not: m.id }, folderId: { in: visible } },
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
  async document(auth: AuthContext, id: string, accountId?: string | null): Promise<string> {
    const ctx = await this.ctx(auth, accountId);
    this.accounts.assertMay(ctx, 'read');
    const m = await this.prisma.run(auth, async (tx) => {
      const m = await this.own(tx, ctx.conn, id);
      const folder = await tx.mailFolder.findFirstOrThrow({ where: { id: m.folderId } });
      this.assertFolder(ctx, folder.role as MailFolderRole);
      return m;
    });
    return messageDocument({ html: m.bodyHtml, text: m.bodyText });
  }

  async attachment(auth: AuthContext, id: string, index: number, accountId?: string | null): Promise<{ filename: string; contentType: string; content: Buffer }> {
    const ctx = await this.ctx(auth, accountId);
    this.accounts.assertMay(ctx, 'read');
    this.accounts.assertMay(ctx, 'download_attachments');
    const conn = ctx.conn;
    const { m, folder } = await this.prisma.run(auth, async (tx) => {
      const m = await this.own(tx, conn, id);
      return { m, folder: await tx.mailFolder.findFirstOrThrow({ where: { id: m.folderId } }) };
    });
    this.assertFolder(ctx, folder.role as MailFolderRole);
    const source = await this.withImap(conn, (client) => this.source(client, folder.path, m.uid));
    const a = await attachmentOf(source, index);
    if (!a) throw new NotFoundException({ code: 'NOT_FOUND', message: 'That attachment is not in the email any more.' });
    return a;
  }

  // ───────────── Changing ─────────────

  async update(auth: AuthContext, id: string, input: MailUpdateInput, meta: RequestMeta, accountId?: string | null): Promise<MailMessageRow | null> {
    const ctx = await this.ctx(auth, accountId);
    // On a shared account, read / flagged / folder changes show for everyone using it: that is managing folders.
    this.accounts.assertMay(ctx, 'manage_folders');
    const conn = ctx.conn;
    const { m, folder, target } = await this.prisma.run(auth, async (tx) => {
      const m = await this.own(tx, conn, id);
      const folder = await tx.mailFolder.findFirstOrThrow({ where: { id: m.folderId } });
      const target = input.folderId && input.folderId !== folder.id ? await this.ownFolder(tx, conn, input.folderId) : null;
      return { m, folder, target };
    });
    this.assertFolder(ctx, folder.role as MailFolderRole);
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
        await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'mail.moved', entityType: 'integration', entityId: conn.id, metadata: { to: target.role, accountId: ctx.account?.id ?? null }, meta });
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
  async remove(auth: AuthContext, id: string, meta: RequestMeta, accountId?: string | null): Promise<{ permanently: boolean }> {
    const ctx = await this.ctx(auth, accountId);
    this.accounts.assertMay(ctx, 'delete');
    const conn = ctx.conn;
    const { m, folder, trash } = await this.prisma.run(auth, async (tx) => {
      const m = await this.own(tx, conn, id);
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
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: permanently ? 'mail.deleted' : 'mail.trashed', entityType: 'integration', entityId: conn.id, metadata: { accountId: ctx.account?.id ?? null }, meta });
    });
    if (!permanently) await this.sync.sync(conn.id, conn.tenantId, { trigger: 'manual', folderId: trash.id }).catch(() => undefined);
    return { permanently };
  }

  async markAllRead(auth: AuthContext, folderId: string, accountId?: string | null): Promise<MailFolderRow[]> {
    const ctx = await this.ctx(auth, accountId);
    this.accounts.assertMay(ctx, 'manage_folders');
    const conn = ctx.conn;
    const folder = await this.prisma.run(auth, (tx) => this.ownFolder(tx, conn, folderId));
    this.assertFolder(ctx, folder.role as MailFolderRole);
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
    return this.folders(auth, accountId);
  }

  // ───────────── Sending ─────────────

  /** Compose, reply, reply all and forward from the Mail page. */
  async send(auth: AuthContext, input: SendInput, meta: RequestMeta, accountId?: string | null): Promise<MailSendResult> {
    const ctx = await this.ctx(auth, accountId);
    const conn = ctx.conn;
    if (input.inReplyToId) {
      this.accounts.assertMay(ctx, 'read');
      // Answering more than one person is Reply all.
      if (input.to.length + input.cc.length + input.bcc.length > 1) this.accounts.assertMay(ctx, 'reply_all');
      else this.accounts.assertMay(ctx, 'reply', 'reply_all');
    } else if (input.forwardOfId) {
      this.accounts.assertMay(ctx, 'read');
      this.accounts.assertMay(ctx, 'forward');
    } else this.accounts.assertMay(ctx, 'send');
    const sender = await this.accounts.sender(auth, ctx, input.sendingAccountId);
    const files: { filename: string; contentType: string; content: Buffer }[] = input.attachments.map((a) => ({ filename: a.filename, contentType: a.contentType, content: Buffer.from(a.content, 'base64') }));
    let headers: { inReplyTo?: string; references?: string[] } = {};
    let original: { m: MailMessage; folder: MailFolder } | null = null;
    const refId = input.inReplyToId ?? input.forwardOfId;
    if (refId) {
      original = await this.prisma.run(auth, async (tx) => {
        const m = await this.own(tx, conn, refId);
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
          senderId: auth.userId, connectionId: conn.id, senderAddress: sender.address, source: 'MAIL',
          recipients: [...input.to.map((address) => ({ address, type: 'to' as const })), ...input.cc.map((address) => ({ address, type: 'cc' as const })), ...input.bcc.map((address) => ({ address, type: 'bcc' as const }))],
          subject: input.subject || '(no subject)', templateId: input.templateId, campaignId: input.campaignId,
        });
    const built = tracked
      ? buildTrackedBody(input.body, { trackOpens: tracked.trackOpens, trackClicks: tracked.trackClicks, openUrl: this.tracker.openUrl(tracked.token), clickUrl: (u) => this.tracker.clickUrl(tracked.token, u) })
      : null;
    let result: Awaited<ReturnType<MailService['deliver']>>;
    try {
      result = await this.deliver(sender, { actorUserId: auth.userId, accountId: input.sendingAccountId ?? ctx.account?.id ?? null, log: !ctx.personal || !!input.sendingAccountId }, {
        to: input.to, cc: input.cc, bcc: input.bcc, subject: input.subject, text: input.body, ...(built?.html ? { html: built.html } : {}), attachments: files, ...headers,
      });
    } catch (err) {
      await this.tracker.failed(tracked, errorMessage(err));
      throw err;
    }
    await this.tracker.sent(tracked, { evidence: 'smtp_accepted', providerMessageId: result.messageId, threadKey: original?.m.threadKey ?? result.messageId.toLowerCase(), response: result.response || null, rejected: result.rejected.map((a) => a.toLowerCase()) });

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
          fromAddress: sender.address,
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
        metadata: { recipients: input.to.length + input.cc.length + input.bcc.length, attachments: files.length, reply: !!input.inReplyToId, forward: !!input.forwardOfId, accountId: ctx.account?.id ?? null, from: sender.address }, meta,
      });
    });

    // Bring the copy into the Sent folder now when SampForce filed it; servers that file it themselves show it next sync.
    const box = sender.mailbox;
    const sent = box ? await this.prisma.run(auth, (tx) => tx.mailFolder.findFirst({ where: { connectionId: box.id, role: 'SENT' } })) : null;
    if (box && sent) await this.sync.sync(box.id, box.tenantId, { trigger: 'manual', folderId: sent.id }).catch((err) => this.log.warn({ err: errorMessage(err) }, 'could not refresh Sent'));
    return { messageId: result.messageId, savedToSent: result.savedToSent };
  }

  /**
   * Sends for the CRM (one-off emails, inbox replies, sequences) when the sender's mailbox is an IMAP one. Answers
   * like the Gmail and Microsoft adapters; provider errors surface as ProviderError.
   */
  async sendForCrm(conn: IntegrationConnection, mail: OutgoingEmail): Promise<{ providerMessageId: string | null; threadId: string | null; response: string | null }> {
    const thread = mail.threadId && !/^(msg|subject):/.test(mail.threadId) ? mail.threadId : undefined;
    const r = await this.accounts
      .ownContext(conn)
      .then((ctx) => this.accounts.sender({ tenantId: conn.tenantId, userId: conn.userId }, ctx))
      .then((sender) => this.deliver(sender, { actorUserId: conn.userId, accountId: null }, {
      to: [mail.to], cc: [], bcc: [], subject: mail.subject, text: mail.body, html: mail.html, headers: mail.headers, attachments: [],
      ...(thread ? { inReplyTo: angle(thread), references: [angle(thread)] } : {}),
    }))
      .catch((err: unknown) => {
      throw err instanceof ConflictException ? new ProviderError((err.getResponse() as { message: string }).message, 409) : err;
    });
    return { providerMessageId: r.messageId, threadId: thread ?? r.messageId.toLowerCase(), response: r.response || null };
  }

  /**
   * Builds the message, sends it over the account's SMTP connection (Communication Settings, ADR 0116) and files a
   * copy in Sent unless the server does that itself. Health and activity are recorded on the SMTP connection.
   */
  private async deliver(
    sender: MailSender,
    who: { actorUserId: string | null; accountId: string | null; log?: boolean },
    mail: {
      to: string[]; cc: string[]; bcc: string[]; subject: string; text: string; html?: string; headers?: Record<string, string>;
      attachments: { filename: string; contentType: string; content: Buffer }[]; inReplyTo?: string; references?: string[];
    },
  ): Promise<{ messageId: string; savedToSent: boolean; response: string; rejected: string[] }> {
    const box = sender.mailbox;
    if (box && box.status === 'ERROR' && sender.auth === 'microsoft' && /sign-?in/i.test(box.lastError ?? '')) {
      throw new ConflictException({ code: 'REAUTH_REQUIRED', message: 'Your Microsoft sign-in expired. Sign in with Microsoft again on the Mail settings page.' });
    }
    const domain = sender.address.split('@')[1] ?? 'sampforce.local';
    const messageId = `${randomUUID()}@${domain}`;
    const extra = Object.fromEntries(Object.entries(mail.headers ?? {}).filter(([k]) => /^[A-Za-z][A-Za-z0-9-]{0,60}$/.test(k)).map(([k, v]) => [k, v.replace(/[\r\n]+/g, ' ')]));
    const raw = await new MailComposer({
      from: fromHeader(sender.address, sender.displayName),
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

    const explain = { smtp: sender.server, auth: sender.auth, preset: sender.preset };
    const recipients = [...mail.to, ...mail.cc, ...mail.bcc];
    const viaMailbox = !sender.smtp || sender.smtp.authMethod === 'mailbox' || sender.smtp.authMethod === 'microsoft';
    let transport: Awaited<ReturnType<typeof smtpTransport>> | null = null;
    let response = '';
    let rejected: string[] = [];
    try {
      transport = await smtpTransport(this.env, sender.server, sender.login);
      const info = await transport.sendMail({ envelope: { from: sender.address, to: recipients }, raw });
      response = String(info.response ?? '');
      rejected = (info.rejected ?? []).map((r: string | { address: string }) => (typeof r === 'string' ? r : r.address));
      if (box && viaMailbox) await this.accounts.recordSend(box, null);
      if (sender.smtp) {
        await this.comm.record(sender.smtp.tenantId, sender.smtp.id, {
          ok: true, what: 'send', actorUserId: who.actorUserId, accountId: who.accountId,
          ...(who.log ? { summary: `Sent an email to ${recipients.length} ${recipients.length === 1 ? 'person' : 'people'} from ${sender.address}` } : {}),
        });
      }
    } catch (err) {
      const message = explainSendError(err, explain);
      if (box && viaMailbox) await this.accounts.recordSend(box, message);
      if (sender.smtp) {
        await this.comm.record(sender.smtp.tenantId, sender.smtp.id, {
          ok: false, err, message, what: 'send', actorUserId: who.actorUserId, accountId: who.accountId,
          summary: `Sending to ${recipients.length} ${recipients.length === 1 ? 'person' : 'people'} failed: ${message}`,
        });
      }
      throw new ConflictException({ code: 'MAIL_SEND_FAILED', message });
    } finally {
      transport?.close();
    }

    let savedToSent = !!box && sender.serverSavesSent;
    if (box && !sender.serverSavesSent) {
      try {
        await this.withImap(box, async (client) => {
          const sent = await this.prisma.run({ tenantId: box.tenantId }, (tx) => tx.mailFolder.findFirst({ where: { connectionId: box.id, role: 'SENT' } }));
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

  private async own(tx: TenantTx, conn: IntegrationConnection, id: string): Promise<MailMessage> {
    const m = await tx.mailMessage.findFirst({ where: { id, connectionId: conn.id, userId: conn.userId } });
    if (!m) throw notFound();
    return m;
  }

  private async ownFolder(tx: TenantTx, conn: IntegrationConnection, id: string): Promise<MailFolder> {
    const f = await tx.mailFolder.findFirst({ where: { id, connectionId: conn.id, userId: conn.userId } });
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
