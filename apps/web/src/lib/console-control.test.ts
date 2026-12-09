import { describe, expect, it } from 'vitest';
import { FEATURE_BY_KEY, FEATURES, featureForApiPath, featureForPath } from '@dealflow/types';
import { MODULES, moduleHref } from './navigation';

/*
 * Every section is Console-controlled (ADR 0140). A section of the menu must belong to a plan feature, so the Console
 * Admin can include it in plans, grant or withhold it for one client or one workspace, and hide it per level. A new
 * module that is not in the catalogue fails here: add it to FEATURES in packages/types/src/features.ts (with `api`
 * path prefixes when its routes carry no @RequireFeature), or, only for what no organisation can work without, to
 * ALWAYS_THERE below with the reason.
 */
const ALWAYS_THERE: Record<string, string> = {
  '': 'The dashboard: the page everyone lands on.',
  settings: 'Settings: profile, password and the screens of other sections.',
  billing: 'Billing: a client must always be able to pay and upgrade.',
  administration: 'Administration: the Super Workspace’s own admin hub, controlled by the Console through workspace rules.',
  integrations: 'Integrations: connections the Console grants one by one (ADR 0105); left as built (standing rule).',
  marketplace: 'Marketplace: a placeholder being removed (ADR 0136).',
};

describe('Console control of every section (ADR 0140)', () => {
  it('maps every menu section to a plan feature, apart from the few every organisation needs', () => {
    const missing = MODULES.filter((m) => !(m.slug in ALWAYS_THERE) && !featureForPath(moduleHref(m))).map((m) => m.slug);
    expect(missing).toEqual([]);
  });

  it('keeps the sections every organisation had in every plan, passed down without a grant', () => {
    for (const f of FEATURES.filter((x) => x.everyPlan)) {
      expect(f.optIn, f.key).toBeFalsy();
      // From Free, or from where its parent feature starts (a subfeature never works without it).
      expect(f.defaultFrom, f.key).toBe(f.parent ? FEATURE_BY_KEY[f.parent].defaultFrom : 'free');
      expect(f.since, f.key).toBeGreaterThanOrEqual(8);
    }
  });

  it('closes a feature’s API with it, keeping reads that other pages need', () => {
    expect(featureForApiPath('/workpulse/my', 'GET')).toBe('workpulse');
    expect(featureForApiPath('/team-approvals/123/approve', 'POST')).toBe('team_approvals');
    expect(featureForApiPath('/master-data/values', 'GET')).toBeNull();
    expect(featureForApiPath('/master-data/values', 'POST')).toBe('master_data');
    expect(featureForApiPath('/learning/certificate-templates', 'POST')).toBe('certificates');
    expect(featureForApiPath('/organizations', 'POST')).toBeNull();
    expect(featureForApiPath('/companies', 'POST')).toBeNull();
    for (const f of FEATURES) for (const p of f.api ?? []) expect(p.startsWith('/') && !p.startsWith('/api/'), `${f.key} ${p}`).toBe(true);
    expect(FEATURE_BY_KEY.campaign_batches.parent).toBe('campaigns');
  });
});
