import type { TenantTx } from '@dealflow/database';
import type { IntegrationProviderKey } from '@dealflow/types';
import type { SecretBox } from '../common/crypto';
import type { ApiEnv } from '../common/env';
import { googleAdapter, microsoftAdapter, type ProviderAdapter } from './providers';

/**
 * Which OAuth app signs people in to Microsoft or Google (ADR 0105). By default SampForce's own app, whose keys are a
 * platform key in the Console (Providers). A company that connected Microsoft 365 or Google Workspace with its own
 * Entra / Google Cloud app uses that one instead, for the company connection and for everyone's mailbox.
 */
export interface OAuthApp {
  clientId: string;
  clientSecret: string;
  /** Microsoft: the directory (tenant) the app signs in to; empty = any work account. */
  directory: string | null;
}

/** The catalogue entry whose connection can carry a company's own app, per mailbox provider. */
export const COMPANY_APP_ENTRY: Record<IntegrationProviderKey, 'microsoft_365' | 'google_workspace'> = { MICROSOFT: 'microsoft_365', GOOGLE: 'google_workspace' };

export const PROVIDER_OF_ENTRY: Record<string, IntegrationProviderKey> = { microsoft_365: 'MICROSOFT', google_workspace: 'GOOGLE' };

/** The adapter for a provider, signing in with the given app (null = SampForce's own app from the platform keys). */
export function adapterWith(env: ApiEnv, provider: IntegrationProviderKey, app: OAuthApp | null): ProviderAdapter {
  if (!app) return provider === 'MICROSOFT' ? microsoftAdapter(env) : googleAdapter(env);
  // A view of the environment with the company's app in place of SampForce's; every other value stays live.
  const view = Object.create(env as object) as ApiEnv;
  const set = (values: Record<string, string>) => {
    for (const [k, v] of Object.entries(values)) Object.defineProperty(view, k, { value: v, enumerable: true });
  };
  if (provider === 'MICROSOFT') {
    set({ MICROSOFT_CLIENT_ID: app.clientId, MICROSOFT_CLIENT_SECRET: app.clientSecret, MICROSOFT_TENANT: app.directory || 'organizations' });
    return microsoftAdapter(view);
  }
  set({ GOOGLE_CLIENT_ID: app.clientId, GOOGLE_CLIENT_SECRET: app.clientSecret });
  return googleAdapter(view);
}

/** Reads an own app from a connection's settings and sealed secrets, or null when it uses SampForce's app. */
export function ownAppOf(config: Record<string, string>, secrets: Record<string, string>): OAuthApp | null {
  const clientId = config.client_id?.trim();
  const clientSecret = secrets.client_secret?.trim();
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret, directory: config.directory?.trim() || null };
}

/** The company's own app for a provider, from its live Microsoft 365 / Google Workspace connection; null if none. */
export async function companyApp(tx: TenantTx, box: SecretBox, tenantId: string, provider: IntegrationProviderKey): Promise<OAuthApp | null> {
  const row = await tx.orgIntegration.findFirst({
    where: { tenantId, key: COMPANY_APP_ENTRY[provider], status: { in: ['CONNECTED', 'UNTESTED', 'ERROR', 'REAUTH'] } },
    orderBy: { updatedAt: 'desc' },
    select: { config: true, credentialsEncrypted: true },
  });
  if (!row?.credentialsEncrypted) return null;
  try {
    return ownAppOf((row.config ?? {}) as Record<string, string>, JSON.parse(box.open(row.credentialsEncrypted)) as Record<string, string>);
  } catch {
    return null;
  }
}
