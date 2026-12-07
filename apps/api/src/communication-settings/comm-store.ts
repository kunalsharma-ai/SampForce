import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { AppConnection, EmailConnection, TenantTx } from '@dealflow/database';
import type { CommErrorKind } from '@dealflow/types';
import { SECRET_BOX, type SecretBox } from '../common/crypto';
import { PrismaService } from '../common/prisma.service';
import type { OwnEmailSecrets, OwnEmailSettings } from '../own-servers/own-servers.store';
import { errorMessage } from '../worker/queue';
import { errorKindOf } from './comm-errors';

/** Shown on connections and mailboxes that depended on IMAP, which SampForce no longer supports (ADR 0124). */
export const IMAP_REMOVED_MESSAGE = 'SampForce no longer reads mailboxes over IMAP. Enter an SMTP password to send from this account again.';

/**
 * The Communication Settings registry's storage (ADR 0116), in the global mail module so the system mailer and the
 * settings pages share it without module cycles: moving the old own SMTP server in, sealing, the system sender, and
 * recording what happened to each connection. On start it also retires what IMAP left behind (ADR 0124).
 */
@Injectable()
export class CommStore implements OnApplicationBootstrap {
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

  onApplicationBootstrap(): void {
    // In the background: a slow database must not hold up start-up, and every step can run again safely.
    void this.retireImap().catch((err: unknown) => this.log.warn({ err: errorMessage(err) }, 'could not retire old IMAP data'));
  }

  /**
   * IMAP and the Mail inbox were removed (ADR 0124). What they left behind is made harmless, once per start and
   * idempotent:
   *  - IMAP mailbox rows (IntegrationConnection provider IMAP) are signed out and their sealed sign-in is wiped. The
   *    rows stay, because emails already logged on contacts point at them;
   *  - IMAP connections of Communication Settings are deleted, and accounts are unlinked from them;
   *  - SMTP connections that borrowed an IMAP mailbox's sign-in (Microsoft or one shared password) are switched off
   *    until someone enters an SMTP password; accounts with no SMTP connection and personal mailboxes are switched off;
   *  - the synced copies of mailboxes (mail_folders, mail_messages) are dropped.
   */
  async retireImap(): Promise<{ mailboxes: number; imapConnections: number; smtpOff: number; accountsOff: number }> {
    // The accounts' old link to an IMAP connection is no longer in the schema: clear it with a raw update first.
    await this.prisma.$runCommandRaw({ update: 'email_accounts', updates: [{ q: { imap_id: { $type: 'string' } }, u: { $unset: { imap_id: '' } }, multi: true }] });
    const out = await this.prisma.run({ system: true }, async (tx) => {
      const mailboxes = await tx.integrationConnection.updateMany({
        where: { provider: 'IMAP', OR: [{ status: { not: 'DISCONNECTED' } }, { credentialsEncrypted: { not: '' } }] },
        data: { status: 'DISCONNECTED', credentialsEncrypted: '', lastError: 'IMAP mailboxes are no longer supported.' },
      });
      const imap = await tx.emailConnection.deleteMany({ where: { kind: 'IMAP' } });
      const smtpOff = await tx.emailConnection.updateMany({
        where: { kind: 'SMTP', authMethod: { in: ['mailbox', 'microsoft'] } },
        data: { authMethod: 'password', credentialsEncrypted: '', status: 'INACTIVE', isDefault: false, lastError: IMAP_REMOVED_MESSAGE, lastErrorAt: new Date(), errorKind: 'auth' },
      });
      const accountsOff = await tx.emailAccount.updateMany({
        where: { status: 'ACTIVE', OR: [{ personalUserId: { not: null } }, { smtpId: null }, { smtpId: { isSet: false } }] },
        data: { status: 'INACTIVE' },
      });
      return { mailboxes: mailboxes.count, imapConnections: imap.count, smtpOff: smtpOff.count, accountsOff: accountsOff.count };
    });
    for (const collection of ['mail_messages', 'mail_folders']) {
      // Dropping a collection that is not there fails with NamespaceNotFound: nothing to do then.
      await this.prisma.$runCommandRaw({ drop: collection }).catch(() => undefined);
    }
    if (out.mailboxes || out.imapConnections || out.smtpOff || out.accountsOff) this.log.log(out, 'retired old IMAP data');
    return out;
  }

  /**
   * Moves the workspace's own email server (AppConnection SMTP, ADR 0068) into the registry as the system-sender SMTP
   * connection, once (the new record remembers where it came from), with its sealed password copied as it is.
   */
  async reconcile(tenantId: string, { force = false } = {}): Promise<void> {
    const last = this.fresh.get(tenantId);
    if (!force && last && Date.now() - last < 5_000) return;
    this.fresh.set(tenantId, Date.now());
    if (this.fresh.size > 5_000) this.fresh.clear();
    await this.prisma.run({ tenantId }, async (tx) => {
      const smtp = await tx.appConnection.findFirst({ where: { tenantId, provider: 'SMTP' } });
      if (smtp) await this.moveOwnServer(tx, tenantId, smtp);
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
