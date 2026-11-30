import type { TenantTx } from '@dealflow/database';
import type { FeatureKey } from '@dealflow/types';

/**
 * Switches on an opt-in plan feature for one organisation because its Super Workspace connected what the feature
 * needs (ADR 0105: connecting Website enquiries opens the Website Enquiry section). A feature the Console switched off
 * for the organisation stays off: the Console's own choice wins.
 */
export async function grantOptInFeature(tx: TenantTx, tenantId: string, feature: FeatureKey): Promise<void> {
  const row = await tx.tenantFeatureOverride.findUnique({ where: { tenantId_feature: { tenantId, feature } } });
  if (row) return;
  await tx.tenantFeatureOverride.create({ data: { tenantId, feature, enabled: true, reason: 'Connected by the Super Workspace in API & Integrations.', updatedBy: 'super-workspace' } });
}
