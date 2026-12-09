import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PASSED_DOWN_FEATURES } from '@dealflow/types';
import { api, ownerClient, registerUser, startApp, type TestUser, workspacePerson } from './helpers';

/**
 * Every menu section is a Console feature (ADR 0140). Sections every organisation already had are in every plan, pass
 * down to Manager and Executive Workspaces without a grant, and close their API as well as their page once the
 * Console withholds them.
 */
describe('every section under Console control', () => {
  let app: INestApplication;
  let owner: TestUser;

  beforeAll(async () => {
    app = await startApp();
    owner = await registerUser(app, 'Every Section Ltd');
  });
  afterAll(async () => {
    await app.close();
  });

  /** What the Console's Features tab does for one client: grant (true), withhold (false) or back to the plan (null). */
  const withhold = async (feature: string, enabled: boolean | null) => {
    const db = ownerClient();
    try {
      await db.tenantFeatureOverride.deleteMany({ where: { tenantId: owner.tenantId, feature } });
      if (enabled !== null) await db.tenantFeatureOverride.create({ data: { tenantId: owner.tenantId, feature, enabled, reason: 'Console test', updatedBy: 'operator:test' } });
    } finally {
      await db.$disconnect();
    }
  };

  it('includes the new sections for the organisation and passes them down to a Manager Workspace without a grant', async () => {
    const me = (await api(owner).get('/auth/me').expect(200)).body as { tenant: { features: string[] } };
    expect(me.tenant.features).toEqual(expect.arrayContaining(PASSED_DOWN_FEATURES));
    const manager = await workspacePerson(app, owner, 'MANAGER', 'Mona Manager');
    const mine = (await api(manager).get('/auth/me').expect(200)).body as { tenant: { features: string[] } };
    expect(mine.tenant.features).toEqual(expect.arrayContaining(['team_status', 'team_approvals', 'email_verifier', 'my_organization']));
    await api(manager).get('/availability/team').expect(200);
  });

  it('refuses a withheld section’s API by its path, and keeps reads other pages need', async () => {
    await api(owner).get('/availability/team').expect(200);
    await withhold('team_status', false);
    const refused = await api(owner).get('/availability/team').expect(403);
    expect(refused.body.error.code).toBe('FEATURE_NOT_GRANTED');
    // The caller's own availability is not part of the section.
    await api(owner).get('/availability/me').expect(200);
    const me = (await api(owner).get('/auth/me').expect(200)).body as { tenant: { features: string[] } };
    expect(me.tenant.features).not.toContain('team_status');

    // Email verifier: other pages read its results, so only its writes close.
    await withhold('email_verifier', false);
    const write = await api(owner).post('/email-verifier/verify', { email: 'someone@example.com' });
    expect(write.status).toBe(403);

    await withhold('team_status', null);
    await withhold('email_verifier', null);
    await api(owner).get('/availability/team').expect(200);
  });

  it('withholds a section from a Manager Workspace when the Console takes it from the organisation', async () => {
    const manager = await workspacePerson(app, owner, 'MANAGER', 'Max Manager');
    await withhold('team_approvals', false);
    const mine = (await api(manager).get('/auth/me').expect(200)).body as { tenant: { features: string[] } };
    expect(mine.tenant.features).not.toContain('team_approvals');
    await api(manager).get('/team-approvals/overview').expect(403);
    await withhold('team_approvals', null);
    await api(manager).get('/team-approvals/overview').expect(200);
  });
});
