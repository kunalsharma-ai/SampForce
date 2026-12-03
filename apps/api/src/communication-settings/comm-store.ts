import { Inject, Injectable, Logger } from '@nestjs/common';
import type { AppConnection, EmailConnection, IntegrationConnection, TenantTx } from '@dealflow/database';
import { type CommErrorKind, type CommProvider, EMAIL_PERMISSIONS, type MailSettings } from '@dealflow/types';
import { SECRET_BOX, type SecretBox } from '../common/crypto';
import { PrismaService } from '../common/prisma.service';
import type { OwnEmailSecrets, OwnEmailSettings } from '../own-servers/own-servers.store';
import { errorMessage } from '../worker/queue';
import { errorKindOf } from './comm-errors';

/** Mailbox presets (ADR 0111) and Communication Settings providers (ADR 0116) name the same services. */
export function providerOfPreset(preset: string | undefined): CommProvider {
  if (preset === 'microsoft365' || preset === 'outlook' || preset === 'gmail' || preset === 'zoho' || preset === 'yahoo' || preset === 'icloud') return preset;
  return 'custom';
}
export function presetOfProvider(p: CommProvider): MailSettings['preset'] {
  return p === 'custom' ? 'other' : p;
}

/** The synthetic owner of a central mailbox's runtime row: central mailboxes belong to no one person. */
export const centralOwner = (imapConnectionId: string) => `mailbox:${imapConnectionId}`;
export const isCentralOwner = (userId: string) => userId.startsWith('mailbox:');

/**
 * The Communication Settings registry's storage (ADR 0116), in the global mail module so the system mailer, Mail and
 * the settings pages share it without module cycles: moving existing SMTP and IMAP connections in, sealing, the
 * system sender, and recording what happened to each connection.
 */
@Injectable()
export class CommStore {
  private readonly log = new Logger(CommStore.name);
  /** Tenants reconciled recently in this process (moving data in again is safe but not free). */
  private readonly fresh = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    @Inject(SECRET_BOX) private readonly box: SecretBox,
  ) {}

  seal(value: unknown): string {
    return this.box.seal(JSON.stringify(value));
  }

  open<T>(sealed: string | null | undefined): T | null {
    if (!sealed) return null;
    try {
      return JSON.parse(this.box.open(sealed)) as T;
    } catch {
      return null;
    }
  }

  /**
   * Moves existing connections into the registry, once per record (each new record remembers where it came from):
   *  - the workspace's own email server (AppConnection SMTP, ADR 0068) becomes the system-sender SMTP connection,
   *    with its sealed password copied as it is (never opened), and the AppConnection row is removed;
   *  - every person's IMAP mailbox (ADR 0111) becomes a private email account they have full access to.
   * Personal mailboxes are refreshed on every run (servers, state), because Mail settings can still change them.
   */
  async reconcile(tenantId: string, { force = false } = {}): Promise<void> {
    const last = this.fresh.get(tenantId);
    if (!force && last && Date.now() - last < 5_000) return;
    this.fresh.set(tenantId, Date.now());
    if (this.fresh.size > 5_000) this.fresh.clear();
    await this.prisma.run({ tenantId }, async (tx) => {
      const smtp = await tx.appConnection.findFirst({ where: { tenantId, provider: 'SMTP' } });
      if (smtp) await this.moveOwnServer(tx, tenantId, smtp);
      const mailboxes = await tx.integrationConnection.findMany({ where: { tenantId, provider: 'IMAP' } });
      if (mailboxes.length) await this.movePersonal(tx, tenantId, mailboxes.filter((m) => !isCentralOwner(m.userId)));
    });
  }

  private async moveOwnServer(tx: TenantTx, tenantId: string, row: AppConnection): Promise<void> {
    const ref = `app_connection:${row.id}`;
    if (row.status !== 'DISCONNECTED' && !(await tx.emailConnection.findFirst({ where: { tenantId, legacyRef: ref }, select: { id: true } }))) {
      const s = (row.settings ?? {}) as unknown as OwnEmailSettings;
      const hasDefault = !!(await tx.emailConnection.findFirst({ where: { tenantId, kind: 'SMTP', isDefault: true }, select: { id: true } }));
      // Only one system sender: a newer save through the old screen replaces the previous one.
      await tx.emailConnection.updateMany({ where: { tenantId, kind: 'SMTP', systemSender: true }, data: { systemSender: false } });
      const conn = await tx.emailConnection.create({
        data: {
          tenantId,
          kind: 'SMTP',
          name: 'Workspace email server',
          address: s.fromAddress,
          displayName: s.fromName ?? null,
          provider: 'custom',
          host: s.host,
          port: s.port,
          security: s.security,
          authMethod: s.username ? 'password' : 'none',
          username: s.username ?? null,
          credentialsEncrypted: row.credentialsEncrypted,
          status: s.lastError && (!s.lastOkAt || s.lastError.at > s.lastOkAt) ? 'ERROR' : 'ACTIVE',
          isDefault: !hasDefault,
          systemSender: true,
          lastOkAt: s.lastOkAt ? new Date(s.lastOkAt) : null,
          lastError: s.lastError?.message ?? null,
          lastErrorAt: s.lastError ? new Date(s.lastError.at) : null,
          errorKind: s.lastError ? errorKindOf(null, s.lastError.message) : null,
          lastSentAt: row.lastUsedAt,
          legacyRef: ref,
          createdById: row.connectedById,
        },
      });
      await tx.emailAccount.create({
        data: { tenantId, name: 'Workspace email', address: s.fromAddress, displayName: s.fromName ?? null, provider: 'custom', smtpId: conn.id, sharing: 'SHARED', legacyRef: ref, createdById: row.connectedById },
      });
      await tx.emailCommEvent.create({ data: { tenantId, connectionId: conn.id, kind: 'migrated', summary: `Moved the workspace email server ${s.host}:${s.port} from Integrations to Communication Settings`, actorUserId: null } });
    }
    await tx.appConnection.delete({ where: { id: row.id } });
  }

  private async movePersonal(tx: TenantTx, tenantId: string, mailboxes: IntegrationConnection[]): Promise<void> {
    const refs = mailboxes.flatMap((m) => [`mailbox:${m.id}`, `mailbox-smtp:${m.id}`]);
    const existing = await tx.emailConnection.findMany({ where: { tenantId, legacyRef: { in: refs } } });
    const byRef = new Map(existing.map((c) => [c.legacyRef!, c]));
    const missing = mailboxes.filter((m) => !byRef.has(`mailbox:${m.id}`) && m.status !== 'DISCONNECTED');
    const owners = new Map(
      (await tx.user.findMany({ where: { id: { in: missing.map((m) => m.userId) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]),
    );
    const nodes = new Map(
      (await tx.membership.findMany({ where: { tenantId, userId: { in: mailboxes.map((m) => m.userId) } }, select: { userId: true, workspaceNodeId: true } })).map((m) => [m.userId, m.workspaceNodeId]),
    );
    for (const m of mailboxes) {
      const s = (m.settings ?? {}) as unknown as Partial<MailSettings>;
      const imap = byRef.get(`mailbox:${m.id}`);
      const smtp = byRef.get(`mailbox-smtp:${m.id}`);
      const provider = providerOfPreset(s.preset);
      const authMethod = s.auth === 'microsoft' ? 'microsoft' : 'password';
      const mailboxState = m.status === 'DISCONNECTED' ? 'INACTIVE' : m.status === 'ERROR' ? 'ERROR' : 'ACTIVE';
      if (!imap) {
        if (m.status === 'DISCONNECTED') continue;
        const owner = owners.get(m.userId) ?? 'Personal';
        const imapRow = await tx.emailConnection.create({
          data: {
            tenantId, kind: 'IMAP', name: `${owner} (own mailbox)`, address: m.accountEmail, displayName: s.displayName ?? null, provider,
            host: s.imap?.host ?? null, port: s.imap?.port ?? null, security: s.imap?.security ?? null, authMethod, username: s.username ?? m.accountEmail,
            mailboxId: m.id, status: mailboxState, syncMinutes: 5, syncSent: true, workspaceNodeId: nodes.get(m.userId) ?? null,
            lastOkAt: s.imapOkAt ? new Date(s.imapOkAt) : null, lastError: m.lastError, errorKind: m.lastError ? errorKindOf(null, m.lastError) : null,
            legacyRef: `mailbox:${m.id}`, createdById: m.userId,
          },
        });
        const smtpRow = await tx.emailConnection.create({
          data: {
            tenantId, kind: 'SMTP', name: `${owner} (own mailbox)`, address: m.accountEmail, displayName: s.displayName ?? null, provider,
            host: s.smtp?.host ?? null, port: s.smtp?.port ?? null, security: s.smtp?.security ?? null, authMethod: 'mailbox', username: s.smtpUsername ?? s.username ?? m.accountEmail,
            mailboxId: m.id, status: s.smtpError ? 'ERROR' : 'ACTIVE', workspaceNodeId: nodes.get(m.userId) ?? null,
            lastOkAt: s.smtpOkAt ? new Date(s.smtpOkAt) : null, lastError: s.smtpError ?? null, errorKind: s.smtpError ? errorKindOf(null, s.smtpError) : null,
            legacyRef: `mailbox-smtp:${m.id}`, createdById: m.userId,
          },
        });
        const account = await tx.emailAccount.create({
          data: {
            tenantId, name: `${owner} (own mailbox)`, address: m.accountEmail, displayName: s.displayName ?? null, provider, smtpId: smtpRow.id, imapId: imapRow.id,
            sharing: 'PRIVATE', workspaceNodeId: nodes.get(m.userId) ?? null, personalUserId: m.userId, legacyRef: `mailbox:${m.id}`, createdById: m.userId,
          },
        });
        const hasDefault = !!(await tx.emailAccess.findFirst({ where: { tenantId, userId: m.userId, isDefault: true, status: 'ACTIVE' }, select: { id: true } }));
        await tx.emailAccess.create({ data: { tenantId, accountId: account.id, userId: m.userId, permissions: [...EMAIL_PERMISSIONS], isDefault: !hasDefault, grantedById: m.userId } });
        await tx.emailCommEvent.create({ data: { tenantId, accountId: account.id, connectionId: imapRow.id, kind: 'migrated', summary: `${owner}'s own mailbox ${m.accountEmail} is now listed in Communication Settings`, actorUserId: m.userId } });
        continue;
      }
      // Refresh what Mail settings may have changed. A Super Workspace suspension stays until lifted there.
      const keep = (c: EmailConnection) => c.status === 'SUSPENDED';
      await tx.emailConnection.update({
        where: { id: imap.id },
        data: {
          address: m.accountEmail, provider, authMethod, host: s.imap?.host ?? imap.host, port: s.imap?.port ?? imap.port, security: s.imap?.security ?? imap.security,
          username: s.username ?? imap.username, ...(keep(imap) ? {} : { status: mailboxState }),
          ...(m.lastError ? { lastError: m.lastError, errorKind: errorKindOf(null, m.lastError) } : m.status === 'CONNECTED' ? { lastError: null, errorKind: null } : {}),
        },
      });
      if (smtp) {
        await tx.emailConnection.update({
          where: { id: smtp.id },
          data: {
            address: m.accountEmail, provider, host: s.smtp?.host ?? smtp.host, port: s.smtp?.port ?? smtp.port, security: s.smtp?.security ?? smtp.security,
            ...(keep(smtp) ? {} : { status: m.status === 'DISCONNECTED' ? 'INACTIVE' : s.smtpError ? 'ERROR' : 'ACTIVE' }),
            lastError: s.smtpError ?? null, errorKind: s.smtpError ? errorKindOf(null, s.smtpError) : null, lastOkAt: s.smtpOkAt ? new Date(s.smtpOkAt) : smtp.lastOkAt,
          },
        });
      }
      await tx.emailAccount.updateMany({ where: { tenantId, legacyRef: `mailbox:${m.id}` }, data: { address: m.accountEmail, provider, displayName: s.displayName ?? null } });
    }
  }

  /** The registry's IMAP connection of a mailbox row, if any. */
  imapOfMailbox(tenantId: string, mailboxId: string): Promise<EmailConnection | null> {
    return this.prisma.run({ tenantId }, (tx) => tx.emailConnection.findFirst({ where: { tenantId, kind: 'IMAP', mailboxId } }));
  }

  /** Records a mailbox sync on its IMAP connection (Health tab); failures also go to the activity log. */
  async recordMailbox(tenantId: string, mailboxId: string, outcome: { ok: boolean; message?: string; err?: unknown }): Promise<void> {
    const c = await this.imapOfMailbox(tenantId, mailboxId).catch(() => null);
    if (c) await this.record(tenantId, c.id, { ...outcome, what: 'sync' });
  }

  /**
   * Who hears that a central mailbox stopped (it has no owner): whoever added or last changed it and everyone who may
   * manage its IMAP settings.
   */
  async alertRecipients(tenantId: string, mailboxId: string): Promise<string[]> {
    const c = await this.imapOfMailbox(tenantId, mailboxId).catch(() => null);
    if (!c) return [];
    return this.prisma.run({ tenantId }, async (tx) => {
      const accounts = await tx.emailAccount.findMany({ where: { tenantId, imapId: c.id }, select: { id: true } });
      const access = accounts.length
        ? await tx.emailAccess.findMany({ where: { tenantId, accountId: { in: accounts.map((a) => a.id) }, status: 'ACTIVE' }, select: { userId: true, permissions: true } })
        : [];
      const ids = new Set([c.createdById, c.updatedById, ...access.filter((a) => a.permissions.includes('manage_imap')).map((a) => a.userId)].filter((x): x is string => !!x));
      return [...ids];
    });
  }

  /** The organisation's system-sender SMTP connection with its own server (portal invitations, ADR 0068), if active. */
  async systemSender(tenantId: string): Promise<EmailConnection | null> {
    await this.reconcile(tenantId).catch((err: unknown) => this.log.warn({ err: errorMessage(err) }, 'could not move connections into Communication Settings'));
    return this.prisma.run({ tenantId }, (tx) =>
      tx.emailConnection.findFirst({ where: { tenantId, kind: 'SMTP', systemSender: true, status: { in: ['ACTIVE', 'ERROR'] }, authMethod: { in: ['password', 'none'] } } }),
    );
  }

  /** Server settings of an SMTP connection with its own sign-in, in the shape the own-server transport takes. */
  ownServer(conn: EmailConnection): { settings: Omit<OwnEmailSettings, 'lastOkAt' | 'lastError'>; password: string | null } {
    const secrets = this.open<OwnEmailSecrets>(conn.credentialsEncrypted);
    return {
      settings: {
        host: conn.host ?? '',
        port: conn.port ?? 587,
        security: (conn.security as OwnEmailSettings['security']) ?? 'starttls',
        username: conn.authMethod === 'none' ? null : (conn.username ?? conn.address),
        fromAddress: conn.address,
        fromName: conn.displayName,
      },
      password: secrets?.password ?? null,
    };
  }

  /**
   * Records a test, send or sync outcome on a connection (state, last success or error with its kind) and, for
   * tests and failures, in the activity log. Successful sends only touch the row now and then.
   */
  async record(
    tenantId: string,
    connectionId: string,
    outcome: { ok: boolean; message?: string; err?: unknown; what: 'test' | 'send' | 'sync'; actorUserId?: string | null; accountId?: string | null; summary?: string },
  ): Promise<{ errorKind: CommErrorKind | null }> {
    const errorKind = outcome.ok ? null : errorKindOf(outcome.err ?? null, outcome.message ?? '');
    await this.prisma
      .run({ tenantId }, async (tx) => {
        const row = await tx.emailConnection.findFirst({ where: { id: connectionId, tenantId } });
        if (!row) return;
        const now = new Date();
        const quiet = outcome.ok && outcome.what !== 'test' && row.status === 'ACTIVE' && row.lastOkAt && now.getTime() - row.lastOkAt.getTime() < 10 * 60_000;
        if (!quiet) {
          await tx.emailConnection.update({
            where: { id: row.id },
            data: {
              ...(outcome.what === 'test' ? { lastTestAt: now } : {}),
              ...(outcome.what === 'send' && outcome.ok ? { lastSentAt: now } : {}),
              ...(outcome.ok
                ? { lastOkAt: now, lastError: null, errorKind: null, ...(row.status === 'ERROR' ? { status: 'ACTIVE' } : {}) }
                : { lastError: (outcome.message ?? 'Failed').slice(0, 1000), lastErrorAt: now, errorKind, ...(row.status === 'ACTIVE' ? { status: 'ERROR' } : {}) }),
            },
          });
        } else if (outcome.what === 'send') {
          await tx.emailConnection.update({ where: { id: row.id }, data: { lastSentAt: now } });
        }
        if (outcome.what === 'test' || !outcome.ok || outcome.summary) {
          await tx.emailCommEvent.create({
            data: {
              tenantId, connectionId, accountId: outcome.accountId ?? null, actorUserId: outcome.actorUserId ?? null, ok: outcome.ok,
              kind: `${outcome.what}${outcome.ok ? '' : '_failed'}`,
              summary: (outcome.summary ?? (outcome.ok ? `${row.kind} ${outcome.what} worked` : `${row.kind} ${outcome.what} failed: ${outcome.message ?? ''}`)).slice(0, 500),
            },
          });
        }
      })
      .catch((err: unknown) => this.log.warn({ err: errorMessage(err) }, 'could not record a Communication Settings result'));
    return { errorKind };
  }
}
