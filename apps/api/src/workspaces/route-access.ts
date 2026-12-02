import { actionAllowed, type ActionGrants, type FeatureKey, PERMISSIONS, type Permission, type WorkspaceAction } from '@dealflow/types';

/*
 * How a route maps onto the catalogue (ADR 0071). Most routes already say which permission they need
 * (`leads:write`); the resource names the feature and the verb plus the HTTP method name the action. Routes can be
 * more specific with @RequireFeature (a subfeature) and @RequireAction (assign, approve, export...).
 */

/** The feature each permission resource belongs to, for routes without a more specific @RequireFeature. */
export const RESOURCE_FEATURE: Partial<Record<string, FeatureKey>> = {
  leads: 'lead_management',
  contacts: 'contact_management',
  companies: 'account_management',
  deals: 'opportunity_management',
  pipelines: 'sales_pipeline',
  activities: 'activity_tracking',
  members: 'user_management',
  audit: 'audit_log',
  quotes: 'quotes',
  catalog: 'quotes',
  contracts: 'contracts',
  marketing: 'marketing',
  success: 'customer_success',
  reports: 'reports',
  sequences: 'sequences',
  gamification: 'gamification',
  enquiries: 'website_enquiries',
  prospects: 'prospect_lists',
  ai: 'ai_assistant',
  automation: 'automation',
};

/** Whole permissions that name a feature regardless of their resource. */
export const PERMISSION_FEATURE: Partial<Record<string, FeatureKey>> = {
  'crm:configure': 'crm_configuration',
  'data:export': 'data_export',
};

/** The action a permission asks for on a request with this HTTP method. */
export function actionFor(permission: string | null, method: string): WorkspaceAction {
  const verb = permission?.split(':')[1];
  const resource = permission?.split(':')[0];
  if (resource === 'reports' && verb === 'read') return 'reports';
  if (verb === 'manage') return 'manage';
  if (verb === 'approve') return 'approve';
  if (verb === 'export' || permission === 'data:export') return 'export';
  if (verb === 'configure') return 'configure';
  if (verb === 'read') return 'view';
  switch (method.toUpperCase()) {
    case 'GET':
    case 'HEAD':
      return 'view';
    case 'POST':
      return 'create';
    case 'DELETE':
      return 'delete';
    default:
      return 'edit';
  }
}

/** Features a route needs in the caller's workspace: its explicit one plus those its permissions belong to. */
export function routeFeatures(explicit: FeatureKey | null, permissions: readonly string[]): FeatureKey[] {
  const out = new Set<FeatureKey>();
  if (explicit) out.add(explicit);
  for (const p of permissions) {
    const f = PERMISSION_FEATURE[p] ?? RESOURCE_FEATURE[p.split(':')[0]!];
    if (f) out.add(f);
  }
  return [...out];
}

/**
 * Permissions a Manager, HR or Executive Workspace's grants open (ADR 0112). Below the Super Workspace a person's
 * built-in role is only their level's; what the Super Workspace ticks for their workspace is what they may do. So a
 * permission counts as held when the workspace has its feature and the action its verb asks for (any of create, edit
 * or delete for `write`). HierarchyGuard still checks the exact action of every request. Permissions that belong to
 * no feature (company settings, billing, integrations) are never opened this way: they stay with the role.
 */
export function permissionsFromGrants(features: readonly FeatureKey[], actions: ActionGrants): Permission[] {
  const has = new Set(features);
  const out: Permission[] = [];
  for (const p of PERMISSIONS) {
    const feature = PERMISSION_FEATURE[p] ?? RESOURCE_FEATURE[p.split(':')[0]!];
    if (!feature || !has.has(feature)) continue;
    const verb = p.split(':')[1];
    const wanted: WorkspaceAction[] =
      verb === 'write' ? ['create', 'edit', 'delete'] : verb === 'read' || verb === 'use' || verb === 'search' ? ['view'] : [actionFor(p, 'GET')];
    if (wanted.some((a) => actionAllowed(actions, feature, a))) out.push(p);
  }
  return out;
}
