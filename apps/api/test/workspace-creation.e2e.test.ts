import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, inviteMember, ORIGIN, ownerClient, registerUser, startApp, type TestUser, workspacePerson } from './helpers';

/*
 * Workspace creation in one section (ADR 0112): the Super Workspace is one person's, so nobody is invited or moved into
 * it; Manager, HR and Executive Workspaces are created with everything the Permission Center sets; a lost link is
 * replaced from the workspace; and what a workspace is given is what its person may do, whatever their role says.
 */

type Person = TestUser & { userId: string };

describe('workspace creation (one Super Workspace person)', () => {
  let app: INestApplication;
  let owner: TestUser;
  const db = ownerClient();
  const tokenOf = (url: string) => url.split('/invite/')[1]!;

  async function accept(inviteUrl: string, name = 'Someone'): Promise<Person> {
    const agent = request.agent(app.getHttpServer());
    await agent.post('/api/v1/auth/invitations/accept').set('origin', ORIGIN).send({ token: tokenOf(inviteUrl), name, password: 'a-long-password-1' }).expect(200);
    const me = (await agent.get('/api/v1/auth/me').expect(200)).body as { user: { id: string; email: string }; tenant: { id: string } };
    return { agent, email: me.user.email, password: 'a-long-password-1', tenantId: me.tenant.id, userId: me.user.id };
  }

  beforeAll(async () => {
    app = await startApp();
    owner = await registerUser(app, 'One Person Co');
  });

  afterAll(async () => {
    await db.$disconnect();
    await app.close();
  });

  it('never invites anyone into the Super Workspace, and never as an owner', async () => {
    const noPlace = await api(owner).post('/tenants/current/invitations', { email: 'second.super@one.test', roleKey: 'admin' }).expect(403);
    expect(noPlace.body.error.code).toBe('SUPER_WORKSPACE_ONE_PERSON');
    const tree = (await api(owner).get('/workspaces').expect(200)).body as { mine: { id: string } };
    // Creating a workspace stores the Super Workspace's node, so its id can be named too.
    const team = (await api(owner).post('/workspaces', { level: 'MANAGER', name: 'North' }).expect(201)).body as { id: string; parentId: string };
    const root = team.parentId ?? tree.mine.id;
    expect((await api(owner).post('/tenants/current/invitations', { email: 'root@one.test', roleKey: 'member', workspaceId: root }).expect(403)).body.error.code).toBe('SUPER_WORKSPACE_ONE_PERSON');
    expect((await api(owner).post('/tenants/current/invitations', { email: 'owner@one.test', roleKey: 'owner', workspaceId: team.id }).expect(403)).body.error.code).toBe('SUPER_WORKSPACE_ONE_PERSON');
    // Into a Manager Workspace it works, and the accept page names the workspace's designation.
    const inv = (await api(owner).post('/tenants/current/invitations', { email: 'north@one.test', roleKey: 'manager', workspaceId: team.id }).expect(201)).body as { inviteUrl: string };
    expect((await request(app.getHttpServer()).get(`/api/v1/auth/invitations/${tokenOf(inv.inviteUrl)}`).expect(200)).body.roleName).toBe('Sales Manager');
    expect(await db.invitation.count({ where: { tenantId: owner.tenantId, acceptedAt: null, revokedAt: null, OR: [{ workspaceNodeId: null }, { workspaceNodeId: root }] } })).toBe(0);
  });

  it('nobody is moved into the Super Workspace; a person moved out of it gets their level’s role', async () => {
    const tree = (await api(owner).get('/workspaces').expect(200)).body as { workspaces: { id: string; level: string }[] };
    const root = tree.workspaces.find((w) => w.level === 'SUPER')!.id;
    // Someone who joined the Super Workspace before ADR 0112, as an administrator.
    const legacy = await inviteMember(app, owner, 'admin');
    const shown = (await api(owner).get('/workspaces').expect(200)).body as { mine: { people: { email: string }[] } };
    expect(shown.mine.people.map((p) => p.email)).toContain(legacy.email);

    const exec = (await api(owner).post('/workspaces', { level: 'EXECUTIVE', name: 'Legacy Desk' }).expect(201)).body as { id: string };
    expect((await api(owner).post(`/workspaces/${root}/members`, { userId: legacy.userId }).expect(403)).body.error.code).toBe('SUPER_WORKSPACE_ONE_PERSON');
    await api(owner).post(`/workspaces/${exec.id}/members`, { userId: legacy.userId }).expect(201);
    const me = (await legacy.agent.get('/api/v1/auth/me').expect(200)).body as { role: string };
    expect(me.role).toBe('member');
    const after = (await api(owner).get('/workspaces').expect(200)).body as { mine: { people: { email: string }[] } };
    expect(after.mine.people.map((p) => p.email)).not.toContain(legacy.email);
  });

  it('creates an HR Workspace with every permission chosen at once', async () => {
    const me = (await api(owner).get('/auth/me').expect(200)).body as { tenant: { features: string[] } };
    const hr = (
      await api(owner)
        .post('/workspaces', {
          level: 'MANAGER',
          kind: 'HR',
          name: 'People Team',
          department: 'Human Resources',
          features: me.tenant.features.filter((f) => ['learning', 'user_management', 'audit_log'].includes(f)),
          actions: { Administration: ['view', 'manage'] },
          canCreateExecutives: true,
          canViewAuditLog: true,
          canChatWithPeers: true,
          hiddenFields: ['company.primaryEmail'],
          lockedFields: ['company.website'],
          person: { inviteEmail: 'hr@one.test', name: 'Hema Rao' },
        })
        .expect(201)
    ).body as { id: string; kind: string; designation: string; canCreateExecutives: boolean; canViewAuditLog: boolean; canChatWithPeers: boolean; hiddenFields: string[]; lockedFields: string[]; inviteUrl: string; invitations: { email: string }[] };
    expect(hr).toMatchObject({ kind: 'HR', designation: 'HR Manager', canCreateExecutives: true, canViewAuditLog: true, canChatWithPeers: true, hiddenFields: ['company.primaryEmail'], lockedFields: ['company.website'] });
    expect(hr.invitations.map((i) => i.email)).toEqual(['hr@one.test']);
    const audit = await db.auditLog.findFirst({ where: { tenantId: owner.tenantId, action: 'workspace.created', entityId: hr.id } });
    expect(audit?.metadata).toMatchObject({ kind: 'HR', canViewAuditLog: true, fieldsHidden: ['company.primaryEmail'] });

    // The HR person holds what the workspace was given: managing people, which the Sales Manager role alone lacks.
    const hema = await accept(hr.inviteUrl, 'Hema Rao');
    const perms = ((await hema.agent.get('/api/v1/auth/me').expect(200)).body as { role: string; permissions: string[] });
    expect(perms.role).toBe('manager');
    expect(perms.permissions).toEqual(expect.arrayContaining(['members:read', 'members:manage']));
    // Nothing the workspace was not given: no billing, no company settings.
    expect(perms.permissions).not.toContain('billing:manage');
    expect(perms.permissions).not.toContain('tenant:manage');

    // An HR Workspace is a kind of Manager Workspace only; Manager settings are refused on an Executive Workspace.
    expect((await api(owner).post('/workspaces', { level: 'EXECUTIVE', kind: 'HR', name: 'Wrong HR' }).expect(400)).body.error.code).toBe('INVALID_SETTING');
    expect((await api(owner).post('/workspaces', { level: 'EXECUTIVE', name: 'Wrong Flag', canViewAuditLog: true }).expect(400)).body.error.code).toBe('INVALID_SETTING');
  });

  it('a lost link is replaced from the workspace; the old link stops working; a withdrawn one too', async () => {
    const made = (await api(owner).post('/workspaces', { level: 'EXECUTIVE', name: 'Priya Desk', person: { inviteEmail: 'priya@one.test', name: 'Priya Shah', phone: '+91 98765 43210' } }).expect(201)).body as { id: string; inviteUrl: string };
    const again = (await api(owner).post(`/workspaces/${made.id}/invitation`, {}).expect(201)).body as { email: string; name: string; inviteUrl: string; workspaceId: string };
    expect(again).toMatchObject({ email: 'priya@one.test', name: 'Priya Shah', workspaceId: made.id });
    expect(again.inviteUrl).not.toBe(made.inviteUrl);
    await request(app.getHttpServer()).get(`/api/v1/auth/invitations/${tokenOf(made.inviteUrl)}`).expect(404);
    expect((await request(app.getHttpServer()).get(`/api/v1/auth/invitations/${tokenOf(again.inviteUrl)}`).expect(200)).body).toMatchObject({ email: 'priya@one.test', name: 'Priya Shah', roleName: 'Sales Executive' });

    // Someone else for the same Executive Workspace: the waiting invitation is replaced, not kept beside it.
    const other = (await api(owner).post(`/workspaces/${made.id}/invitation`, { email: 'pooja@one.test', name: 'Pooja Iyer' }).expect(201)).body as { inviteUrl: string };
    await request(app.getHttpServer()).get(`/api/v1/auth/invitations/${tokenOf(again.inviteUrl)}`).expect(404);
    const row = ((await api(owner).get('/workspaces').expect(200)).body as { workspaces: { id: string; pendingInvites: string[] }[] }).workspaces.find((w) => w.id === made.id)!;
    expect(row.pendingInvites).toEqual(['pooja@one.test']);

    // Withdrawing stops the link; there is nothing left to withdraw afterwards.
    expect((await api(owner).post(`/workspaces/${made.id}/invitation/withdraw`).expect(200)).body).toEqual({ withdrawn: 1 });
    await request(app.getHttpServer()).get(`/api/v1/auth/invitations/${tokenOf(other.inviteUrl)}`).expect(404);
    expect((await api(owner).post(`/workspaces/${made.id}/invitation/withdraw`).expect(404)).body.error.code).toBe('NOT_FOUND');

    // A new link after a withdrawal needs the email again only if none was ever sent; here Pooja's is reused.
    const fresh = (await api(owner).post(`/workspaces/${made.id}/invitation`, {}).expect(201)).body as { email: string; inviteUrl: string };
    expect(fresh.email).toBe('pooja@one.test');
    await accept(fresh.inviteUrl, 'Pooja Iyer');
    // Once someone works in an Executive Workspace, it has its one person.
    expect((await api(owner).post(`/workspaces/${made.id}/invitation`, { email: 'third@one.test' }).expect(409)).body.error.code).toBe('WORKSPACE_OCCUPIED');
    // An email already working elsewhere is refused for a new workspace's link.
    const empty = (await api(owner).post('/workspaces', { level: 'EXECUTIVE', name: 'Empty Desk' }).expect(201)).body as { id: string };
    expect((await api(owner).post(`/workspaces/${empty.id}/invitation`, {}).expect(400)).body.error.code).toBe('VALIDATION_FAILED');
    expect((await api(owner).post(`/workspaces/${empty.id}/invitation`, { email: 'pooja@one.test' }).expect(409)).body.error.code).toBe('EMAIL_IN_WORKSPACE');
  });

  it('only the workspace above makes links; a manager invites into its own team only, never through the plain route', async () => {
    const mgr = await workspacePerson(app, owner, 'MANAGER', 'Mona Manager');
    await api(owner).put(`/workspaces/${mgr.workspaceId}/permissions`, { canCreateExecutives: true }).expect(200);
    const own = (await api(mgr).post('/workspaces', { level: 'EXECUTIVE', name: 'Mona Exec' }).expect(201)).body as { id: string };
    await api(mgr).post(`/workspaces/${own.id}/invitation`, { email: 'mona.exec@one.test' }).expect(201);
    const elsewhere = (await api(owner).post('/workspaces', { level: 'EXECUTIVE', name: 'Not Mona’s' }).expect(201)).body as { id: string };
    await api(mgr).post(`/workspaces/${elsewhere.id}/invitation`, { email: 'x@one.test' }).expect(404);
    expect((await api(mgr).post(`/workspaces/${mgr.workspaceId}/invitation`, { email: 'y@one.test' }).expect(403)).body.error.code).toBe('SELF_GRANT_FORBIDDEN');
    expect((await api(mgr).post('/tenants/current/invitations', { email: 'z@one.test', roleKey: 'member', workspaceId: own.id }).expect(403)).body.error.code).toBe('WORKSPACE_ADMIN_FORBIDDEN');
  });
});
