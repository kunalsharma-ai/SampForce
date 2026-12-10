import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ConsoleWorkspaceDetail } from '@dealflow/types';
import { PasswordService } from '../src/auth/password.service';
import { api, appClient, asTenant, ORIGIN, ownerClient, registerUser, startApp, type TestUser, workspacePerson } from './helpers';

const OP_SECRET = 'operator-secret-that-is-at-least-32-chars';

/**
 * The Console's say on one workspace's sections (ADR 0140): allow, hide, lock or remove, over what the Super
 * Workspace gave, applied on the workspace's next request.
 */
describe('Console sections per workspace', () => {
  let app: INestApplication;
  let admin: ReturnType<typeof request.agent>;
  let owner: TestUser;
  let manager: TestUser & { workspaceId: string };
  const adminEmail = `ops-${randomUUID().slice(0, 8)}@platform.test`;
  const password = 'operator-password-1';
  const put = (id: string, access: object, reason = 'Console decision') => admin.put(`/api/v1/operator/workspaces/${encodeURIComponent(id)}/sections`).set('origin', ORIGIN).send({ access, reason });
  const me = async (u: TestUser) => (await api(u).get('/auth/me').expect(200)).body as { workspace: { hiddenSections?: string[]; lockedSections?: string[] } };

  beforeAll(async () => {
    process.env.OPERATOR_JWT_SECRET = OP_SECRET;
    app = await startApp();
    const db = appClient();
    await db.platformOperator.create({ data: { email: adminEmail, name: 'Ada Ops', passwordHash: await new PasswordService().hash(password), role: 'ADMIN' } });
    await db.$disconnect();
    owner = await registerUser(app, 'Sections Ltd');
    manager = await workspacePerson(app, owner, 'MANAGER', 'Mia Manager');
    admin = request.agent(app.getHttpServer());
    await admin.post('/api/v1/operator/login').set('origin', ORIGIN).send({ email: adminEmail, password }).expect(200);
  });
  afterAll(async () => {
    await app.close();
    delete process.env.OPERATOR_JWT_SECRET;
  });

  it('removes a section from one workspace while the rest of the client keeps it', async () => {
    await api(manager).get('/availability/team').expect(200);
    const res = await put(manager.workspaceId, { team_status: 'remove' }).expect(200);
    expect((res.body as ConsoleWorkspaceDetail).consoleAccess).toEqual({ team_status: 'remove' });
    expect((res.body as ConsoleWorkspaceDetail).features).not.toContain('team_status');
    const refused = await api(manager).get('/availability/team').expect(403);
    expect(refused.body.error.code).toBe('FEATURE_NOT_GRANTED');
    await api(owner).get('/availability/team').expect(200);
  });

  it('hides a section from the menu without taking it away', async () => {
    await put(manager.workspaceId, { team_status: 'hide' }).expect(200);
    await api(manager).get('/availability/team').expect(200);
    expect((await me(manager)).workspace.hiddenSections).toContain('team_status');
  });

  it('locks a section to viewing: reads work, changes are refused', async () => {
    await put(manager.workspaceId, { email_verifier: 'lock', rfqs: 'lock' }).expect(200);
    expect((await me(manager)).workspace.lockedSections).toEqual(expect.arrayContaining(['email_verifier', 'rfqs']));
    const refused = await api(manager).post('/email-verifier/check', { email: 'a@example.com' }).expect(403);
    expect(refused.body.error.code).toBe('SECTION_LOCKED');
    await api(manager).get('/rfqs').expect(200);
    const write = await api(manager).post('/rfqs', {}).expect(403);
    expect(write.body.error.code).toBe('ACTION_NOT_GRANTED');
  });

  it('allows a section the Super Workspace did not give, as long as the client has it', async () => {
    await put(manager.workspaceId, {}).expect(200);
    await asTenant(owner.tenantId, async (tx) => {
      const node = await tx.workspaceNode.findUniqueOrThrow({ where: { id: manager.workspaceId } });
      await tx.workspaceNode.update({ where: { id: node.id }, data: { features: node.features.filter((f) => f !== 'rfqs') } });
    });
    await api(manager).get('/rfqs').expect(403);
    const res = await put(manager.workspaceId, { rfqs: 'allow' }).expect(200);
    expect((res.body as ConsoleWorkspaceDetail).features).toContain('rfqs');
    await api(manager).get('/rfqs').expect(200);
  });

  it('leaves the Super Workspace to the client’s features and records every change', async () => {
    const root = await asTenant(owner.tenantId, (tx) => tx.workspaceNode.findFirst({ where: { tenantId: owner.tenantId, level: 'SUPER', parentId: null }, select: { id: true } }));
    await put(root?.id ?? `root:${owner.tenantId}`, { rfqs: 'remove' }).expect(400);
    const db = ownerClient();
    try {
      const entries = await db.platformAuditLog.findMany({ where: { targetTenantId: owner.tenantId, action: 'workspace.sections_changed' }, orderBy: { createdAt: 'asc' } });
      expect(entries.length).toBeGreaterThanOrEqual(4);
    } finally {
      await db.$disconnect();
    }
  });
});
