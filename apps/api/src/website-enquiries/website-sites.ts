import { Inject, Injectable, Logger } from '@nestjs/common';
import type { OrgIntegration } from '@dealflow/database';
import { SECRET_BOX, type SecretBox } from '../common/crypto';
import { API_ENV, type ApiEnv } from '../common/env';
import { PrismaService } from '../common/prisma.service';
import { readReceipt, type WebhookReceipt } from '../common/webhook-receipts';

/**
 * One organisation's company website (ADR 0105): a "Website enquiries" connection its Super Workspace made in API &
 * Integrations, with the website's API address, its key and (optionally) the webhook signing secret. Before ADR 0105
 * there was one website per server, set in Console Providers; that setup is moved into the receiving organisation's
 * connections the first time it is needed (migrateLegacy), so nothing already received is lost.
 */
export interface WebsiteSite {
  connectionId: string;
  tenantId: string;
  baseUrl: string;
  apiKey: string;
  webhookSecret: string | null;
}

export const WEBSITE_KEY = 'website_enquiries';
const LIVE = ['CONNECTED', 'UNTESTED', 'ERROR'] as const;
/** The connection the old webhook address (/hooks/website-enquiries, without an id) now belongs to. */
export const LEGACY_CONNECTION_KEY = 'website_enquiries:legacy_connection';
/** The old per-server sync state, copied to the moved connection so it does not import everything again. */
export const LEGACY_SYNC_STATE_KEY = 'website_enquiries:sync';
const RECEIPT_PREFIX = 'webhook_receipt:website:';
const RECEIPT_INTERVAL_MS = 30_000;

@Injectable()
export class WebsiteSites {
  private readonly log = new Logger(WebsiteSites.name);
  private migrated = false;
  private lastMigrationCheck = 0;
  private readonly receiptWrites = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    @Inject(SECRET_BOX) private readonly box: SecretBox,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  private toSite(row: Pick<OrgIntegration, 'id' | 'tenantId' | 'config' | 'credentialsEncrypted'>): WebsiteSite | null {
    const config = (row.config ?? {}) as Record<string, string>;
    let secrets: Record<string, string> = {};
    try {
      secrets = row.credentialsEncrypted ? (JSON.parse(this.box.open(row.credentialsEncrypted)) as Record<string, string>) : {};
    } catch {
      return null;
    }
    if (!config.base_url || !secrets.api_key) return null;
    return { connectionId: row.id, tenantId: row.tenantId, baseUrl: config.base_url.replace(/\/+$/, ''), apiKey: secrets.api_key, webhookSecret: secrets.webhook_secret || null };
  }

  /** The organisation's website, or null when its Super Workspace has not connected one. */
  async forTenant(tenantId: string): Promise<WebsiteSite | null> {
    await this.migrateLegacy();
    const row = await this.prisma.run({ tenantId }, (tx) => tx.orgIntegration.findFirst({ where: { tenantId, key: WEBSITE_KEY, status: { in: [...LIVE] } }, orderBy: { updatedAt: 'desc' } }));
    return row ? this.toSite(row) : null;
  }

  /** A connection by its id (the webhook address carries it), or null when it is not a live website connection. */
  async byId(connectionId: string): Promise<WebsiteSite | null> {
    await this.migrateLegacy();
    const row = await this.prisma.run({ workerScan: true }, (tx) => tx.orgIntegration.findFirst({ where: { id: connectionId, key: WEBSITE_KEY, status: { in: [...LIVE] } } }));
    return row ? this.toSite(row) : null;
  }

  /** Every organisation's live website, newest change first per organisation (one per organisation). */
  async all(): Promise<WebsiteSite[]> {
    await this.migrateLegacy();
    const rows = await this.prisma.run({ workerScan: true }, (tx) => tx.orgIntegration.findMany({ where: { key: WEBSITE_KEY, status: { in: [...LIVE] } }, orderBy: { updatedAt: 'desc' } }));
    const seen = new Set<string>();
    const out: WebsiteSite[] = [];
    for (const r of rows) {
      if (seen.has(r.tenantId)) continue;
      seen.add(r.tenantId);
      const site = this.toSite(r);
      if (site) out.push(site);
    }
    return out;
  }

  /** The website behind the old webhook address without an id: the one moved from the Console, if any. */
  async legacy(): Promise<WebsiteSite | null> {
    await this.migrateLegacy();
    const row = await this.prisma.platformSetting.findUnique({ where: { key: LEGACY_CONNECTION_KEY } });
    return row?.value ? this.byId(row.value) : null;
  }

  /**
   * Moves the old one-per-server setup (Console Providers > Website enquiries: WEBSITE_API_BASE_URL, WEBSITE_API_KEY,
   * WEBSITE_WEBHOOK_SECRET and the receiving workspace WEBSITE_ENQUIRY_WORKSPACE) into the receiving organisation's own
   * connections. Runs once: it does nothing while those values are unset, and nothing when the organisation already
   * has a website connection. The Console's values are left where they were, unused.
   */
  async migrateLegacy(): Promise<void> {
    if (this.migrated) return;
    const base = this.env.WEBSITE_API_BASE_URL?.trim();
    const key = this.env.WEBSITE_API_KEY?.trim();
    const slug = this.env.WEBSITE_ENQUIRY_WORKSPACE?.trim().toLowerCase();
    if (!base || !key || !slug) return;
    if (Date.now() - this.lastMigrationCheck < 10_000) return;
    this.lastMigrationCheck = Date.now();
    try {
      const done = await this.prisma.platformSetting.findUnique({ where: { key: LEGACY_CONNECTION_KEY } });
      if (done) {
        this.migrated = true;
        return;
      }
      const tenant = await this.prisma.run({ workerScan: true }, (tx) => tx.tenant.findFirst({ where: { slug }, select: { id: true } }));
      if (!tenant) return;
      const tenantId = tenant.id;
      const secrets: Record<string, string> = { api_key: key, ...(this.env.WEBSITE_WEBHOOK_SECRET ? { webhook_secret: this.env.WEBSITE_WEBHOOK_SECRET } : {}) };
      const hint = (v: string) => (v.length >= 8 ? `••••${v.slice(-4)}` : '••••');
      const id = await this.prisma.run({ tenantId }, async (tx) => {
        const existing = await tx.orgIntegration.findFirst({ where: { tenantId, key: WEBSITE_KEY, status: { in: [...LIVE] } }, select: { id: true } });
        if (existing) return existing.id;
        const row = await tx.orgIntegration.create({
          data: {
            tenantId,
            key: WEBSITE_KEY,
            label: 'Company website',
            status: 'UNTESTED',
            config: { base_url: base.replace(/\/+$/, '') },
            credentialsEncrypted: this.box.seal(JSON.stringify(secrets)),
            secretHints: Object.fromEntries(Object.entries(secrets).map(([k, v]) => [k, hint(v)])),
          },
        });
        await tx.orgIntegrationEvent.create({
          data: { tenantId, integrationId: row.id, kind: 'connected', ok: true, summary: 'Moved from the SampForce Console (Providers > Website enquiries) to your own API & Integrations. Nothing already received changed.', actorLabel: 'SampForce' },
        });
        // The organisation keeps the permission it had, whatever its plan says.
        await tx.tenantIntegrationAccess.upsert({
          where: { tenantId_key: { tenantId, key: WEBSITE_KEY } },
          create: { tenantId, key: WEBSITE_KEY, mode: 'allow', note: 'Kept when Website enquiries moved to the Super Workspace.', updatedBy: 'migration' },
          update: { mode: 'allow' },
        });
        return row.id;
      });
      // Carry on the sync where it was, so nothing is imported twice.
      const old = await this.prisma.platformSetting.findUnique({ where: { key: LEGACY_SYNC_STATE_KEY } });
      if (old?.value) await this.prisma.platformSetting.upsert({ where: { key: `${LEGACY_SYNC_STATE_KEY}:${id}` }, create: { key: `${LEGACY_SYNC_STATE_KEY}:${id}`, value: old.value }, update: {} });
      await this.prisma.platformSetting.upsert({ where: { key: LEGACY_CONNECTION_KEY }, create: { key: LEGACY_CONNECTION_KEY, value: id }, update: { value: id } });
      this.migrated = true;
      this.log.log({ tenantId, connection: id }, 'website enquiries moved to the organisation’s own connection');
    } catch (err) {
      this.log.warn({ err: err instanceof Error ? err.message : String(err) }, 'moving website enquiries failed; trying again later');
    }
  }

  // ───── the webhook's last deliveries, per connection ─────

  async receipt(connectionId: string): Promise<WebhookReceipt> {
    const row = await this.prisma.platformSetting.findUnique({ where: { key: RECEIPT_PREFIX + connectionId } });
    return readReceipt(row?.value);
  }

  async recordReceipt(connectionId: string, outcome: { verified: string } | { rejected: string }): Promise<void> {
    const kind = 'verified' in outcome ? 'verified' : 'rejected';
    const throttle = `${connectionId}:${kind}`;
    if (Date.now() - (this.receiptWrites.get(throttle) ?? 0) < RECEIPT_INTERVAL_MS) return;
    this.receiptWrites.set(throttle, Date.now());
    try {
      const now = await this.receipt(connectionId);
      const at = new Date().toISOString();
      const next: WebhookReceipt = 'verified' in outcome ? { ...now, lastVerified: { at, event: outcome.verified.slice(0, 80), key: null } } : { ...now, lastRejected: { at, reason: outcome.rejected.slice(0, 200) } };
      const value = JSON.stringify(next);
      await this.prisma.platformSetting.upsert({ where: { key: RECEIPT_PREFIX + connectionId }, create: { key: RECEIPT_PREFIX + connectionId, value }, update: { value } });
    } catch {
      // Recording never fails the webhook.
    }
  }
}
