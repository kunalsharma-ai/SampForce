import { ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import type { FetchMessageObject, ImapFlow, ListResponse } from 'imapflow';
import { Prisma, type IntegrationConnection, type MailFolder, type TenantTx } from '@dealflow/database';
import type { MailFolderRole, MailSettings, MailSyncResult } from '@dealflow/types';
import { AuditService } from '../../audit/audit.service';
import { hasFeature } from '../../billing/entitlements';
import type { AuthContext } from '../../common/auth-context';
import { API_ENV, type ApiEnv } from '../../common/env';
import { PrismaService } from '../../common/prisma.service';
import { FollowUpCadenceService } from '../../crm/follow-up-cadence.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { claimDue, errorMessage } from '../../worker/queue';
import { IntegrationsService, matchPeople } from '../integrations.service';
import type { ProviderEmail } from '../providers';
import { storeEmail } from '../threading';
import { CommStore, isCentralOwner } from '../../communication-settings/comm-store';
import { MailAccountService } from './mail-account.service';
import { closeImap, explainImapError, openImap } from './mail-connection';
import { type ParsedMail, parseMail, threadKeyOf } from './mail-parse';

/** How often a connected mailbox is checked for new mail. */
export const MAIL_SYNC_INTERVAL_MS = 5 * 60_000;
/** Newest messages fetched the first time a folder is opened; "Load older" fetches more. */
export const MAIL_FIRST_BATCH = 200;
export const MAIL_OLDER_BATCH = 200;
/** Messages fetched per IMAP round trip. */
const FETCH_CHUNK = 25;
/** Largest part of one message SampForce downloads to read; attachments are fetched again in full when opened. */
const MAX_SOURCE = 12 * 1024 * 1024;
/** Flags and deletions are re-read for this many of the newest stored messages per folder. */
const FLAG_WINDOW = 2000;
/** Only recent mail is logged on contacts, so connecting an old mailbox does not flood timelines. */
const CRM_WINDOW_MS = 30 * 86_400_000;
const MAX_FAILURES = 5;

/** How often a mailbox is checked: its Communication Settings frequency (ADR 0116), 5 minutes by default. */
export function syncInterval(conn: Pick<IntegrationConnection, 'settings'>): number {
  const m = Number((conn.settings as { syncMinutes?: unknown } | null)?.syncMinutes);
  return Number.isFinite(m) && m >= 5 ? m * 60_000 : MAIL_SYNC_INTERVAL_MS;
}

/** Folders checked on every sync. Other folders are fetched when the person opens them. */
const AUTO_ROLES = new Set<MailFolderRole>(['INBOX', 'SENT']);

const ROLE_BY_FLAG: Record<string, MailFolderRole> = { '\\Sent': 'SENT', '\\Drafts': 'DRAFTS', '\\Trash': 'TRASH', '\\Junk': 'JUNK', '\\Archive': 'ARCHIVE', '\\All': 'ARCHIVE' };
const ROLE_BY_NAME: [RegExp, MailFolderRole][] = [
  [/^(sent|sent items|sent mail|sent messages|\[gmail\]\/sent mail|inbox[./]sent)$/i, 'SENT'],
  [/^(drafts?|\[gmail\]\/drafts|inbox[./]drafts)$/i, 'DRAFTS'],
  [/^(trash|deleted items|deleted messages|bin|\[gmail\]\/trash|\[gmail\]\/bin|inbox[./]trash)$/i, 'TRASH'],
  [/^(junk|junk e-?mail|spam|bulk mail|\[gmail\]\/spam|inbox[./](junk|spam))$/i, 'JUNK'],
  [/^(archive|archives|\[gmail\]\/all mail)$/i, 'ARCHIVE'],
];

export function folderRole(f: Pick<ListResponse, 'path' | 'specialUse' | 'flags'>): MailFolderRole {
  if (f.path.toUpperCase() === 'INBOX' || f.specialUse === '\\Inbox') return 'INBOX';
  if (f.specialUse && ROLE_BY_FLAG[f.specialUse]) return ROLE_BY_FLAG[f.specialUse]!;
  for (const flag of f.flags ?? []) if (ROLE_BY_FLAG[flag]) return ROLE_BY_FLAG[flag]!;
  return ROLE_BY_NAME.find(([re]) => re.test(f.path))?.[1] ?? 'OTHER';
}

const ROLE_ORDER: Record<MailFolderRole, number> = { INBOX: 0, SENT: 1, DRAFTS: 2, ARCHIVE: 3, JUNK: 4, TRASH: 5, OTHER: 6 };
export const folderOrder = (a: { role: string; name: string }, b: { role: string; name: string }) =>
  (ROLE_ORDER[a.role as MailFolderRole] ?? 9) - (ROLE_ORDER[b.role as MailFolderRole] ?? 9) || a.name.localeCompare(b.name);

interface Fetched {
  uid: number;
  seen: boolean;
  flagged: boolean;
  answered: boolean;
  internalDate: Date | null;
  size: number;
  source: Buffer | null;
}

/**
 * Reads a person's mailbox over IMAP into SampForce (ADR 0111): the folder list, new mail in the inbox and Sent
 * folder every few minutes, other folders when opened, older mail on request, and read/flag/deleted changes made in
 * other mail apps. Mail with a known contact is also logged on the contact and filed in the team inbox, the same way
 * Gmail and Microsoft 365 sync do, so the follow-up cadence, sequences and Automation Studio see it.
 */
@Injectable()
export class MailSyncService {
  private readonly log = new Logger(MailSyncService.name);
  /** One sync per mailbox at a time in this process; a second request waits for the first. */
  private readonly running = new Map<string, Promise<MailSyncResult>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly accounts: MailAccountService,
    private readonly integrations: IntegrationsService,
    private readonly cadence: FollowUpCadenceService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly comm: CommStore,
  ) {}

  /** The "Refresh" button and the first sync after connecting. Optionally also a folder the person is looking at. */
  async syncForUser(auth: AuthContext, folderId?: string, accountId?: string | null): Promise<MailSyncResult> {
    const ctx = await this.accounts.context(auth, accountId);
    this.accounts.assertMay(ctx, 'view_inbox', 'view_sent');
    const conn = ctx.conn;
    return this.sync(conn.id, conn.tenantId, { trigger: 'manual', folderId });
  }

  sync(connectionId: string, tenantId: string, opts: { trigger: 'manual' | 'scheduled'; folderId?: string; older?: boolean }): Promise<MailSyncResult> {
    const key = `${connectionId}:${opts.folderId ?? ''}:${opts.older ? 'o' : ''}`;
    const running = this.running.get(key);
    if (running) return running;
    const p = this.run(connectionId, tenantId, opts).finally(() => this.running.delete(key));
    this.running.set(key, p);
    return p;
  }

  /** Fetches the next batch of older messages of one folder. */
  async loadOlder(auth: AuthContext, folderId: string, accountId?: string | null): Promise<MailSyncResult> {
    const ctx = await this.accounts.context(auth, accountId);
    this.accounts.assertMay(ctx, 'view_inbox', 'view_sent');
    const conn = ctx.conn;
    return this.sync(conn.id, conn.tenantId, { trigger: 'manual', folderId, older: true });
  }

  /** Worker entry point: mailboxes whose next check is due. */
  async syncDue(limit = 10): Promise<number> {
    const now = new Date();
    const due = await claimDue<{ id: string; tenantId: string }>(this.prisma.integrationConnection, {
      where: { status: 'CONNECTED', provider: 'IMAP', nextSyncAt: { lte: now } },
      lease: { nextSyncAt: new Date(now.getTime() + 10 * 60_000) },
      select: { tenantId: true },
      orderBy: { nextSyncAt: 'asc' },
      limit,
    });
    for (const c of due) await this.sync(c.id, c.tenantId, { trigger: 'scheduled' }).catch(() => undefined);
    return due.length;
  }

  private async run(connectionId: string, tenantId: string, opts: { trigger: 'manual' | 'scheduled'; folderId?: string; older?: boolean }): Promise<MailSyncResult> {
    const startedAt = new Date();
    const ctx = { tenantId };
    const conn = await this.prisma.run(ctx, (tx) => tx.integrationConnection.findFirst({ where: { id: connectionId, tenantId, provider: 'IMAP' } }));
    if (!conn || conn.status === 'DISCONNECTED') return { folders: 0, newMessages: 0, crmEmails: 0 };
    if (!(await this.prisma.run(ctx, (tx) => hasFeature(tx, tenantId, 'email_sync')))) return { folders: 0, newMessages: 0, crmEmails: 0 };
    let client: ImapFlow | null = null;
    const result: MailSyncResult = { folders: 0, newMessages: 0, crmEmails: 0 };
    try {
      const { imap, settings } = await this.accounts.logins(conn);
      client = await openImap(this.env, settings.imap, imap);
      const folders = await this.syncFolders(client, conn);
      result.folders = folders.length;
      // Communication Settings (ADR 0116) can leave Sent out of the automatic checks of a mailbox.
      const auto = (role: string) => AUTO_ROLES.has(role as MailFolderRole) && (role !== 'SENT' || (conn.settings as { syncSent?: boolean }).syncSent !== false);
      const targets = folders.filter((f) => (opts.folderId ? f.id === opts.folderId : auto(f.role)));
      // A scheduled or manual sync also keeps up the folder the person opened, but INBOX and Sent come first.
      if (opts.folderId && !opts.older) targets.push(...folders.filter((f) => auto(f.role) && f.id !== opts.folderId));
      for (const folder of targets) {
        const r = await this.syncFolder(client, conn, folder, !!opts.older && folder.id === opts.folderId);
        result.newMessages += r.added;
        result.crmEmails += r.crm;
      }
      await this.prisma.run(ctx, (tx) =>
        tx.integrationConnection.update({
          where: { id: conn.id },
          data: { lastSyncAt: new Date(), nextSyncAt: new Date(Date.now() + syncInterval(conn)), status: 'CONNECTED', consecutiveFailures: 0, lastError: null },
        }),
      );
      await this.comm.recordMailbox(conn.tenantId, conn.id, { ok: true });
      await this.logSync(conn, { trigger: opts.trigger, startedAt, ok: true, emails: result.newMessages });
      return result;
    } catch (err) {
      const reauth = !!(err as { reauth?: boolean }).reauth || (conn.settings as unknown as MailSettings).auth === 'microsoft' && !!(err as { authenticationFailed?: boolean }).authenticationFailed;
      const message = (err as { reauth?: boolean }).reauth ? 'The Microsoft sign-in expired or was withdrawn. Sign in with Microsoft again.' : explainImapError(err, conn.settings as unknown as MailSettings);
      await this.recordFailure(conn, message, reauth || !!(err as { authenticationFailed?: boolean }).authenticationFailed);
      await this.comm.recordMailbox(conn.tenantId, conn.id, { ok: false, message, err });
      await this.logSync(conn, { trigger: opts.trigger, startedAt, ok: false, emails: result.newMessages, error: message });
      if (opts.trigger === 'manual') throw new ConflictException({ code: reauth ? 'REAUTH_REQUIRED' : 'MAIL_SYNC_FAILED', message });
      return result;
    } finally {
      await closeImap(client);
    }
  }

  /** Mirrors the server's folder list: new folders are added, renamed or removed ones go (with their copies). */
  private async syncFolders(client: ImapFlow, conn: IntegrationConnection): Promise<MailFolder[]> {
    const list = (await client.list()).filter((f) => !f.flags?.has('\\Noselect') && !f.flags?.has('\\NonExistent'));
    return this.prisma.run({ tenantId: conn.tenantId }, async (tx) => {
      const existing = await tx.mailFolder.findMany({ where: { connectionId: conn.id } });
      const byPath = new Map(existing.map((f) => [f.path, f]));
      const seen = new Set<string>();
      const out: MailFolder[] = [];
      for (const f of list.slice(0, 300)) {
        seen.add(f.path);
        const role = folderRole({ path: f.path, specialUse: f.specialUse, flags: f.flags });
        const name = (f.path.toUpperCase() === 'INBOX' ? 'Inbox' : f.name || f.path).slice(0, 200);
        const row = byPath.get(f.path);
        if (row) out.push(row.role !== role || row.name !== name ? await tx.mailFolder.update({ where: { id: row.id }, data: { role, name } }) : row);
        else out.push(await tx.mailFolder.create({ data: { tenantId: conn.tenantId, connectionId: conn.id, userId: conn.userId, path: f.path, name, role } }));
      }
      const gone = existing.filter((f) => !seen.has(f.path)).map((f) => f.id);
      if (gone.length) {
        await tx.mailMessage.deleteMany({ where: { folderId: { in: gone } } });
        await tx.mailFolder.deleteMany({ where: { id: { in: gone } } });
      }
      return out.sort(folderOrder);
    });
  }

  /** New mail, flag changes and deletions for one folder; or the next older batch. */
  private async syncFolder(client: ImapFlow, conn: IntegrationConnection, folder: MailFolder, older: boolean): Promise<{ added: number; crm: number }> {
    const lock = await client.getMailboxLock(folder.path, { readOnly: true });
    try {
      const box = client.mailbox;
      if (!box) return { added: 0, crm: 0 };
      const validity = String(box.uidValidity);
      let state = folder;
      if (state.uidValidity !== validity) {
        // The server renumbered the folder: start again from the newest messages.
        state = await this.prisma.run({ tenantId: conn.tenantId }, async (tx) => {
          await tx.mailMessage.deleteMany({ where: { folderId: folder.id } });
          return tx.mailFolder.update({ where: { id: folder.id }, data: { uidValidity: validity, lastUid: 0, oldestUid: 0, complete: false } });
        });
      }

      let uids: number[] = [];
      if (older) {
        if (state.complete || state.oldestUid <= 1) return { added: 0, crm: 0 };
        const below = ((await client.search({ uid: `1:${state.oldestUid - 1}` }, { uid: true })) || []) as number[];
        uids = below.sort((a, b) => a - b).slice(-MAIL_OLDER_BATCH);
        await this.prisma.run({ tenantId: conn.tenantId }, (tx) =>
          tx.mailFolder.update({ where: { id: folder.id }, data: { complete: below.length <= MAIL_OLDER_BATCH } }),
        );
      } else if (state.lastUid === 0) {
        const all = box.exists ? (((await client.search({ all: true }, { uid: true })) || []) as number[]) : [];
        uids = all.sort((a, b) => a - b).slice(-MAIL_FIRST_BATCH);
        if (all.length <= MAIL_FIRST_BATCH) await this.prisma.run({ tenantId: conn.tenantId }, (tx) => tx.mailFolder.update({ where: { id: folder.id }, data: { complete: true } }));
      } else if (box.uidNext === undefined || box.uidNext > state.lastUid + 1) {
        const above = ((await client.search({ uid: `${state.lastUid + 1}:*` }, { uid: true })) || []) as number[];
        uids = above.filter((u) => u > state.lastUid).sort((a, b) => a - b);
      }

      let added = 0;
      let crm = 0;
      for (let i = 0; i < uids.length; i += FETCH_CHUNK) {
        const chunk = uids.slice(i, i + FETCH_CHUNK);
        const fetched = await this.fetch(client, chunk.join(','));
        const r = await this.store(conn, state, fetched);
        added += r.added;
        crm += r.crm;
      }

      if (!older) await this.refreshFlags(client, conn, state);
      const unread = ((await client.search({ seen: false }, { uid: true })) || []) as number[];
      await this.prisma.run({ tenantId: conn.tenantId }, async (tx) => {
        const agg = await tx.mailMessage.aggregate({ where: { folderId: folder.id }, _min: { uid: true }, _max: { uid: true } });
        await tx.mailFolder.update({
          where: { id: folder.id },
          data: { total: box.exists, unread: unread.length, syncedAt: new Date(), lastUid: Math.max(agg._max.uid ?? 0, state.lastUid), oldestUid: agg._min.uid ?? 0, ...(box.exists === 0 ? { complete: true } : {}) },
        });
      });
      return { added, crm };
    } finally {
      lock.release();
    }
  }

  private async fetch(client: ImapFlow, range: string): Promise<Fetched[]> {
    const out: Fetched[] = [];
    // The iterator holds the connection: collect first, write to the database afterwards.
    for await (const m of client.fetch(range, { uid: true, flags: true, internalDate: true, size: true, source: { maxLength: MAX_SOURCE } }, { uid: true }) as AsyncIterable<FetchMessageObject>) {
      out.push({
        uid: m.uid,
        seen: !!m.flags?.has('\\Seen'),
        flagged: !!m.flags?.has('\\Flagged'),
        answered: !!m.flags?.has('\\Answered'),
        internalDate: m.internalDate ? new Date(m.internalDate) : null,
        size: m.size ?? m.source?.length ?? 0,
        source: m.source ?? null,
      });
    }
    return out;
  }

  /** Stores fetched messages; the ones with a known contact also go to the CRM. */
  private async store(conn: IntegrationConnection, folder: MailFolder, fetched: Fetched[]): Promise<{ added: number; crm: number }> {
    const parsed: { f: Fetched; p: ParsedMail }[] = [];
    for (const f of fetched) {
      try {
        parsed.push({ f, p: await parseMail(f.source ?? Buffer.alloc(0)) });
      } catch (err) {
        this.log.warn({ uid: f.uid, err: errorMessage(err) }, 'could not read a message');
      }
    }
    if (!parsed.length) return { added: 0, crm: 0 };
    const me = conn.accountEmail.toLowerCase();
    const ctx = { tenantId: conn.tenantId };
    // Messages already stored are skipped: an earlier sync may have stopped part-way through a batch, and the worker's
    // scheduled sync and the Refresh button can run at the same moment in different processes.
    const have = new Set(
      (
        await this.prisma.run(ctx, (tx) =>
          tx.mailMessage.findMany({ where: { folderId: folder.id, uid: { in: parsed.map(({ f }) => f.uid) } }, select: { uid: true } }),
        )
      ).map((m) => m.uid),
    );
    const inserted: { f: Fetched; p: ParsedMail }[] = [];
    for (const item of parsed) {
      const { f, p } = item;
      if (have.has(f.uid)) continue;
      have.add(f.uid);
      const date = p.date && !Number.isNaN(p.date.getTime()) ? p.date : (f.internalDate ?? new Date());
      try {
        // One small transaction per message. On MongoDB a duplicate key aborts the whole transaction it happens in,
        // so a duplicate caught inside one shared transaction left every later write failing with
        // "Transaction ... has been aborted" (and the sync stuck on the same batch for good).
        await this.prisma.run(ctx, (tx) =>
          tx.mailMessage.create({
            data: {
              tenantId: conn.tenantId,
              connectionId: conn.id,
              userId: conn.userId,
              folderId: folder.id,
              uid: f.uid,
              messageId: p.messageId,
              inReplyTo: p.inReplyTo,
              references: p.references,
              threadKey: threadKeyOf(p),
              fromAddress: p.from.address,
              fromName: p.from.name,
              to: p.to as never,
              cc: p.cc as never,
              replyTo: p.replyTo,
              subject: p.subject,
              snippet: p.snippet,
              bodyText: p.text,
              bodyHtml: p.html,
              date,
              seen: f.seen,
              flagged: f.flagged,
              answered: f.answered,
              attachments: p.attachments as never,
              hasAttachments: p.attachments.length > 0,
              size: f.size,
            },
          }),
        );
        inserted.push(item);
      } catch (err) {
        // Another sync stored it a moment ago; that sync also logs it in the CRM.
        if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
      }
    }
    const added = inserted.length;
    let crm = 0;
    if (!added) return { added: 0, crm: 0 };
    const afterCommit: (() => Promise<void>)[] = [];
    // The CRM side runs after the copies are saved. If it fails, the mail stays in Mail and the sync carries on, so
    // one email the CRM cannot file never stops the mailbox from syncing.
    await this.prisma
      .run(
        ctx,
        async (tx) => {
          // withDbContext retries this function on a write conflict: start each attempt clean.
          afterCommit.length = 0;
          crm = 0;
          // The CRM side: inbox and Sent only, recent mail only.
          if (folder.role !== 'INBOX' && folder.role !== 'SENT') return;
          const recent = inserted.filter(({ p, f }) => (p.date ?? f.internalDate ?? new Date()).getTime() > Date.now() - CRM_WINDOW_MS);
          if (!recent.length) return;
          const provider: ProviderEmail[] = recent.map(({ p, f }) => ({
            providerMessageId: p.messageId ?? `imap:${folder.path}:${folder.uidValidity}:${f.uid}`,
            threadId: threadKeyOf(p),
            from: p.from.address,
            to: p.to.map((a) => a.address),
            cc: p.cc.map((a) => a.address),
            subject: p.subject || '(no subject)',
            snippet: p.snippet || null,
            bodyText: p.text,
            sentAt: p.date ?? f.internalDate ?? new Date(),
            outbound: p.from.address === me || folder.role === 'SENT',
          }));
          afterCommit.push(...(await this.integrations.runInboundHooks(tx, conn, provider.filter((m) => !m.outbound))));
          const people = [...new Set(provider.flatMap((m) => [m.from, ...m.to, ...m.cc]))].filter((e) => e && e !== me);
          const matches = await matchPeople(tx, conn.tenantId, people);
          for (const m of provider) {
            const hit = (m.outbound ? [...m.to, ...m.cc] : [m.from]).map((e) => matches.get(e)).find(Boolean);
            if (!hit) continue;
            const stored = await storeEmail(tx, {
              tenantId: conn.tenantId,
              connectionId: conn.id,
              providerMessageId: m.providerMessageId.slice(0, 500),
              threadId: m.threadId,
              direction: m.outbound ? 'OUTBOUND' : 'INBOUND',
              fromAddress: m.from,
              toAddresses: m.to,
              ccAddresses: m.cc,
              subject: m.subject.slice(0, 500),
              snippet: m.snippet?.slice(0, 500) ?? null,
              bodyText: m.bodyText?.slice(0, 100_000) ?? null,
              sentAt: m.sentAt,
              contactId: hit.contactId ?? null,
              leadId: hit.contactId ? null : (hit.leadId ?? null),
            });
            if (!stored) continue;
            crm++;
            await this.cadence.emailStored(tx, { tenantId: conn.tenantId, userId: conn.userId }, stored);
            if (!m.outbound) {
              // Automation Studio: "An email arrives from them".
              await this.audit.publish(tx, {
                tenantId: conn.tenantId,
                type: 'email.received',
                entityType: stored.contactId ? 'contact' : 'lead',
                entityId: (stored.contactId ?? stored.leadId)!,
                actorUserId: null,
                payload: { emailId: stored.id, from: m.from, subject: m.subject.slice(0, 200), mailbox: 'imap', confirmed: true },
              });
            }
          }
        },
        { timeoutMs: 50_000 },
      )
      .catch((err) => {
        afterCommit.length = 0;
        crm = 0;
        this.log.error({ connectionId: conn.id, folder: folder.path, err: errorMessage(err) }, 'could not log synced mail on contacts');
      });
    for (const fn of afterCommit) await fn().catch((err) => this.log.error({ err: errorMessage(err) }, 'inbound mail hook failed'));
    return { added, crm };
  }

  /** Read, flagged and answered marks changed in another mail app, and messages deleted or moved there. */
  private async refreshFlags(client: ImapFlow, conn: IntegrationConnection, folder: MailFolder): Promise<void> {
    const stored = await this.prisma.run({ tenantId: conn.tenantId }, (tx) =>
      tx.mailMessage.findMany({ where: { folderId: folder.id }, orderBy: { uid: 'desc' }, take: FLAG_WINDOW, select: { id: true, uid: true, seen: true, flagged: true, answered: true } }),
    );
    if (!stored.length) return;
    const from = stored.at(-1)!.uid;
    const live = new Map<number, { seen: boolean; flagged: boolean; answered: boolean }>();
    for await (const m of client.fetch(`${from}:*`, { uid: true, flags: true }, { uid: true }) as AsyncIterable<FetchMessageObject>) {
      live.set(m.uid, { seen: !!m.flags?.has('\\Seen'), flagged: !!m.flags?.has('\\Flagged'), answered: !!m.flags?.has('\\Answered') });
    }
    const gone: string[] = [];
    const changes: { id: string; data: { seen: boolean; flagged: boolean; answered: boolean } }[] = [];
    for (const s of stored) {
      const l = live.get(s.uid);
      if (!l) gone.push(s.id);
      else if (l.seen !== s.seen || l.flagged !== s.flagged || l.answered !== s.answered) changes.push({ id: s.id, data: l });
    }
    if (!gone.length && !changes.length) return;
    await this.prisma.run({ tenantId: conn.tenantId }, async (tx) => {
      if (gone.length) await tx.mailMessage.deleteMany({ where: { id: { in: gone } } });
      for (const c of changes) await tx.mailMessage.update({ where: { id: c.id }, data: c.data });
    });
  }

  private async recordFailure(conn: IntegrationConnection, message: string, needsPerson: boolean): Promise<void> {
    await this.prisma.run({ tenantId: conn.tenantId }, async (tx) => {
      const row = await tx.integrationConnection.findFirst({ where: { id: conn.id } });
      if (!row) return;
      const failures = row.consecutiveFailures + 1;
      const giveUp = needsPerson || failures >= MAX_FAILURES;
      await tx.integrationConnection.update({
        where: { id: row.id },
        data: {
          consecutiveFailures: failures,
          lastError: message.slice(0, 1000),
          status: giveUp ? 'ERROR' : row.status,
          // Back off 5, 10, 20 ... minutes; stop once the person must act.
          nextSyncAt: new Date(Date.now() + (giveUp ? 365 * 86_400_000 : Math.min(syncInterval(conn), MAIL_SYNC_INTERVAL_MS) * 2 ** (failures - 1))),
        },
      });
      if (giveUp && row.status !== 'ERROR') {
        // A central mailbox (ADR 0116) has no owner: the people who manage it hear instead.
        const central = isCentralOwner(conn.userId);
        const to = central ? await this.comm.alertRecipients(conn.tenantId, conn.id) : [conn.userId];
        if (to.length) {
          await this.notifications.send(tx, conn.tenantId, to, {
            type: 'integration.error',
            title: `Mail stopped for ${conn.accountEmail}`,
            body: message.slice(0, 300),
            link: central ? '/app/communication-settings?tab=health' : '/app/mail/connect',
          });
        }
      }
    });
    this.log.warn({ connectionId: conn.id, err: message }, 'mail sync failed');
  }

  private async logSync(conn: IntegrationConnection, entry: { trigger: 'manual' | 'scheduled'; startedAt: Date; ok: boolean; emails: number; error?: string }): Promise<void> {
    await this.prisma
      .run({ tenantId: conn.tenantId }, async (tx: TenantTx) => {
        await tx.integrationSyncLog.create({ data: { tenantId: conn.tenantId, connectionId: conn.id, trigger: entry.trigger, startedAt: entry.startedAt, ok: entry.ok, emails: entry.emails, meetings: 0, error: entry.error ?? null } });
        const old = await tx.integrationSyncLog.findMany({ where: { connectionId: conn.id }, orderBy: { startedAt: 'desc' }, skip: 200, select: { id: true } });
        if (old.length) await tx.integrationSyncLog.deleteMany({ where: { id: { in: old.map((o) => o.id) } } });
      })
      .catch((err) => this.log.warn({ err: errorMessage(err) }, 'could not write the mail sync log'));
  }
}
