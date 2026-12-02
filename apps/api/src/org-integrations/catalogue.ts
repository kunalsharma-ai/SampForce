import type { PlatformIntegration, TenantIntegrationAccess, TenantTx } from '@dealflow/database';
import {
  type IntegrationAvailability,
  integrationAvailability,
  type ClientIntegrationAccess,
  type ConsoleIntegrationTypeInput,
  DEFAULT_INTEGRATION_SETTINGS,
  INTEGRATION_CATALOGUE,
  type IntegrationEntry,
  type PlatformIntegrationSettings,
} from '@dealflow/types';

/** The catalogue as it stands: the shipped entries plus the connection types the Console added (ADR 0104). */
export interface LiveCatalogue {
  entries: IntegrationEntry[];
  byKey: Map<string, IntegrationEntry>;
  settings(key: string): PlatformIntegrationSettings;
}

export const CONSOLE_KEY_PREFIX = 'console_';

/** A Console-made connection type as a catalogue entry. */
export function consoleEntry(key: string, d: ConsoleIntegrationTypeInput): IntegrationEntry {
  return {
    key,
    name: d.name,
    category: d.category,
    description: d.description,
    status: 'connect',
    tier: d.tier,
    baseUrl: d.baseUrl,
    auth: d.auth,
    fields: d.fields,
    ...(d.test ? { test: d.test } : {}),
    setup: d.setup,
    ...(d.docsUrl ? { docsUrl: d.docsUrl } : {}),
    consoleMade: true,
    limitation: 'Added by SampForce for your organisation. SampForce checks the keys and lets your workspaces call its API through SampForce.',
  };
}

export function settingsOf(row: PlatformIntegration | undefined): PlatformIntegrationSettings {
  if (!row) return DEFAULT_INTEGRATION_SETTINGS;
  return {
    enabled: row.enabled,
    plans: row.plansSet ? row.plans : null,
    addOn: row.addOn,
    addOnNote: row.addOnNote,
    maxConnections: row.maxConnections,
    monthlyCalls: row.monthlyCalls,
    shareDown: row.shareDown,
    planLimits: (row.planLimits ?? {}) as unknown as PlatformIntegrationSettings['planLimits'],
  };
}

export function accessOf(row: TenantIntegrationAccess | undefined | null): ClientIntegrationAccess | null {
  if (!row) return null;
  return { mode: (['allow', 'block'].includes(row.mode) ? row.mode : 'default') as ClientIntegrationAccess['mode'], addOn: row.addOn, maxConnections: row.maxConnections, monthlyCalls: row.monthlyCalls, note: row.note };
}

/** What one organisation may do with one catalogue entry right now (the Console's permission), from any module. */
export async function availabilityFor(tx: TenantTx, tenantId: string, key: string): Promise<IntegrationAvailability | null> {
  const cat = await loadCatalogue(tx);
  const entry = cat.byKey.get(key);
  if (!entry) return null;
  const [sub, access, overrides] = await Promise.all([
    tx.subscription.findUnique({ where: { tenantId }, select: { planCode: true } }),
    tx.tenantIntegrationAccess.findUnique({ where: { tenantId_key: { tenantId, key } } }),
    entry.builtIn?.feature ? tx.tenantFeatureOverride.findUnique({ where: { tenantId_feature: { tenantId, feature: entry.builtIn.feature } } }) : Promise.resolve(null),
  ]);
  const featureOk = entry.builtIn?.feature ? overrides?.enabled !== false : true;
  return integrationAvailability(entry, cat.settings(key), accessOf(access), sub?.planCode ?? null, featureOk);
}

export async function loadCatalogue(tx: Pick<TenantTx, 'platformIntegration'>): Promise<LiveCatalogue> {
  const rows = await tx.platformIntegration.findMany({});
  const byRow = new Map(rows.map((r) => [r.key, r]));
  const custom = rows
    .filter((r) => r.key.startsWith(CONSOLE_KEY_PREFIX) && r.definition)
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
    .map((r) => consoleEntry(r.key, r.definition as unknown as ConsoleIntegrationTypeInput));
  const entries = [...INTEGRATION_CATALOGUE, ...custom];
  return { entries, byKey: new Map(entries.map((e) => [e.key, e])), settings: (key) => settingsOf(byRow.get(key)) };
}
