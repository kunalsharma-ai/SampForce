import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, ownerClient, registerUser, startApp, type TestUser, workspacePerson } from './helpers';

/*
 * Menu sections handed down (ADR 0135). With one click the Super Workspace shows, locks, hides or removes a menu
 * section for any Manager or Executive Workspace, and renames sections for the organisation. Locked means view only
 * and removed means refused, both by the API; hidden is the menu only. Limits only add up down the tree, and only
 * what the workspace above has can be given. Every change moves the organisation's access stamp, which the live
 * connection answers at once so open sessions reload what their people may use.
 */
describe('Menu sections handed down', () => {
  let app: INestApplication;
  let owner: TestUser;
  let manager: TestUser & { userId: string; workspaceId: string };
  let executive: TestUser & { userId: string; workspaceId: string };
  const db = ownerClient();

  beforeAll(async () => {
    app = await startApp();
    owner = await registerUser(app, 'Section Access Ltd');
    await db.subscription.update({ where: { tenantId: owner.tenantId }, data: { maxManagerWorkspaces: 3, maxExecutiveWorkspaces: 3 } });
    manager = await workspacePerson(app, owner, 'MANAGER', 'Mona Manager');
    const ownerMe = (await api(owner).get('/auth/me').expect(200)).body;
    const sup = ownerMe.workspace.actions as Record<string, string[]>;
    const ownerFeatures = ownerMe.tenant.features as string[];
    await api(owner).put(`/workspaces/${manager.workspaceId}/permissions`, { actions: sup, features: ownerFeatures, canCreateExecutives: true }).expect(200);
    executive = await workspacePerson(app, manager, 'EXECUTIVE', 'Eli Executive');
    const mgr = (await api(manager).get('/auth/me').expect(200)).body.workspace.actions as Record<string, string[]>;
    await api(manager).put(`/workspaces/${executive.workspaceId}/permissions`, { actions: mgr, features: ownerFeatures }).expect(200);
  });

  afterAll(async () => {
    await db.$disconnect();
    await app.close();
  });

  const me = async (u: TestUser) => (await api(u).get('/auth/me').expect(200)).body;
  const sections = (u: TestUser, workspaceIds: string[], s: Record<string, string>) => api(u).put('/workspaces/sections', { workspaceIds, sections: s });

  it('locks a feature section: it stays in the menu, reads work, writes are refused', async () => {
    const before = (await me(manager)).accessStamp;
    const r = (await sections(owner, [manager.workspaceId], { companies: 'lock' }).expect(200)).body;
    expect(r.changed).toBe(1);
    expect(r.accessStamp).not.toBe(before);
    const m = await me(manager);
    expect(m.accessStamp).toBe(r.accessStamp);
    expect(m.workspace.sections).toMatchObject({ locked: ['companies'], hidden: [], removed: [] });
    expect(m.tenant.features).toContain('account_management');
    await api(manager).get('/companies').expect(200);
    const refused = await api(manager).post('/companies', { name: `Locked Co ${Date.now()}` }).expect(403);
    expect(refused.body.error.code).toBe('ACTION_NOT_GRANTED');
    // The executive below is locked too, whatever the manager does.
    expect((await me(executive)).workspace.sections.locked).toContain('companies');
    await sections(manager, [executive.workspaceId], { companies: 'show' }).expect(200);
    await api(executive).post('/companies', { name: `Exec Co ${Date.now()}` }).expect(403);
    // The Super Workspace is never limited.
    await api(owner).post('/companies', { name: `Owner Co ${Date.now()}` }).expect(201);

    await sections(owner, [manager.workspaceId], { companies: 'show' }).expect(200);
    await api(manager).post('/companies', { name: `Open Co ${Date.now()}` }).expect(201);
    const entry = await db.auditLog.findFirst({ where: { tenantId: owner.tenantId, action: 'workspace.sections_changed', entityId: manager.workspaceId }, orderBy: { createdAt: 'desc' } });
    expect(entry?.metadata).toMatchObject({ sections: { companies: 'show' } });
  });

  it('removes a feature section by taking the feature away, and gives it back', async () => {
    await sections(owner, [manager.workspaceId], { tasks: 'remove' }).expect(200);
    expect((await me(manager)).tenant.features).not.toContain('task_management');
    expect((await me(executive)).tenant.features).not.toContain('task_management');
    // The Permission Center shows the same thing: the feature is no longer given.
    const row = ((await api(owner).get('/workspaces').expect(200)).body.workspaces as { id: string; features: string[] }[]).find((w) => w.id === manager.workspaceId)!;
    expect(row.features).not.toContain('task_management');
    // A manager cannot give its executive what it does not have.
    const refused = await sections(manager, [executive.workspaceId], { tasks: 'show' }).expect(403);
    expect(refused.body.error.code).toBe('FEATURE_NOT_GRANTED');
    await sections(owner, [manager.workspaceId], { tasks: 'show' }).expect(200);
    expect((await me(manager)).tenant.features).toContain('task_management');
  });

  it('removes and locks sections without a plan feature through their API paths', async () => {
    await api(executive).get('/recognition/me').then((r) => expect(r.status).not.toBe(403));
    await sections(owner, [manager.workspaceId, executive.workspaceId], { recognition: 'remove', 'email-insights': 'lock', approvals: 'hide' }).expect(200);
    const e = await me(executive);
    expect(e.workspace.sections).toMatchObject({ removed: ['recognition'], locked: ['email-insights'], hidden: ['approvals'] });
    const gone = await api(executive).get('/recognition/me').expect(403);
    expect(gone.body.error.code).toBe('SECTION_NOT_GIVEN');
    await api(executive).get('/pips').expect(403);
    // Locked: reads work, writes are refused.
    const read = await api(executive).get('/email-insights/settings');
    expect(read.status).not.toBe(403);
    const write = await api(executive).put('/email-insights/settings', {}).expect(403);
    expect(write.body.error.code).toBe('SECTION_LOCKED');
    // Hidden is the menu only: its API still works.
    const approvals = await api(executive).get('/team-approvals/overview');
    expect(approvals.status).not.toBe(403);

    // What the manager has is a floor for its executive: showing it again there changes nothing.
    await sections(manager, [executive.workspaceId], { recognition: 'show' }).expect(200);
    await api(executive).get('/recognition/me').expect(403);
    await sections(owner, [manager.workspaceId, executive.workspaceId], { recognition: 'show', 'email-insights': 'show', approvals: 'show' }).expect(200);
    expect((await me(executive)).workspace.sections).toEqual({ hidden: [], locked: [], removed: [] });
  });

  it('refuses what cannot be done', async () => {
    expect((await sections(owner, [manager.workspaceId], { home: 'hide' }).expect(400)).body.error.code).toBe('INVALID_SETTING');
    expect((await sections(owner, [manager.workspaceId], { meetings: 'lock' }).expect(400)).body.error.code).toBe('INVALID_SETTING');
    await sections(owner, [manager.workspaceId], { 'Not A Slug': 'hide' }).expect(400);
    // Nobody changes their own sections, and an executive changes nobody's.
    expect((await sections(manager, [manager.workspaceId], { deals: 'hide' }).expect(403)).body.error.code).toBe('SELF_GRANT_FORBIDDEN');
    await sections(executive, [manager.workspaceId], { deals: 'hide' }).expect(403);
  });

  it('renames menu sections for the whole organisation, Super Workspace only', async () => {
    const r = (await api(owner).put('/workspaces/menu-labels', { labels: { deals: '  Opportunities ', rfqs: 'Bids' } }).expect(200)).body;
    expect(r.menuLabels).toEqual({ deals: 'Opportunities', rfqs: 'Bids' });
    expect((await me(executive)).tenant.menuLabels).toEqual({ deals: 'Opportunities', rfqs: 'Bids' });
    expect((await api(owner).get('/workspaces').expect(200)).body).toMatchObject({ menuLabels: { deals: 'Opportunities', rfqs: 'Bids' }, canRenameSections: true });
    expect((await api(manager).get('/workspaces').expect(200)).body.canRenameSections).toBe(false);
    expect((await api(manager).put('/workspaces/menu-labels', { labels: { deals: 'Mine' } }).expect(403)).body.error.code).toBe('WORKSPACE_ADMIN_FORBIDDEN');
    await api(owner).put('/workspaces/menu-labels', { labels: { deals: 'x'.repeat(41) } }).expect(400);
    // An empty name goes back to SampForce's.
    expect((await api(owner).put('/workspaces/menu-labels', { labels: { rfqs: '' } }).expect(200)).body.menuLabels).toEqual({ deals: 'Opportunities' });
  });

  it('answers a waiting live request as soon as access changes', async () => {
    const stamp = (await me(executive)).accessStamp ?? '';
    const started = Date.now();
    const waiting = api(executive).get(`/notifications/wait?after=${encodeURIComponent(new Date().toISOString())}&wait=20&access=${encodeURIComponent(stamp)}`);
    // supertest sends a request only once it is awaited.
    setTimeout(() => void sections(owner, [executive.workspaceId], { deals: 'hide' }).then((r) => expect(r.status).toBe(200)), 1500);
    const answer = (await waiting.expect(200)).body;
    expect(Date.now() - started).toBeLessThan(15_000);
    expect(answer.accessStamp).not.toBe(stamp);
    expect((await me(executive)).workspace.sections.hidden).toContain('deals');
  });
});
