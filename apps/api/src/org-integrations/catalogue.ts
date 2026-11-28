import type { PlatformIntegration, TenantIntegrationAccess, TenantTx } from '@dealflow/database';
import {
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
  };
}

export function accessOf(row: TenantIntegrationAccess | undefined | null): ClientIntegrationAccess | null {
  if (!row) return null;
  return { mode: (['allow', 'block'].includes(row.mode) ? row.mode : 'default') as ClientIntegrationAccess['mode'], addOn: row.addOn, maxConnections: row.maxConnections, monthlyCalls: row.monthlyCalls, note: row.note };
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
