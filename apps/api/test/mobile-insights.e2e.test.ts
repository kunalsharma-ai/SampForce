import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { defaultMobileConfig, type MobileAppConfig, type MobileInsights } from '@dealflow/types';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, asTenant, registerUser, startApp, type TestUser, workspacePerson } from './helpers';

/**
 * Role dashboards on the phone (ADR 0123): the organisation for the Super Workspace, the team for a manager, the person
 * for an executive, each figure once, emails as Email Insights tracks them, and only the sections the Super Workspace
 * switched on.
 */
describe('mobile role dashboards', () => {
  let app: INestApplication;
  let owner: TestUser;
  type Person = TestUser & { userId: string; workspaceId: string };
  let manager: Person;
  let e1: Person;
  let e2: Person;
  let e3: Person;
  const tokens: Record<string, string> = {};
  const http = () => request(app.getHttpServer());
  const signIn = async (u: { email: string; password: string }) =>
    (
      await http()
        .post('/api/v1/mobile/auth/login')
        .send({ email: u.email, password: u.password, device: { platform: 'IOS', installId: `ins-${randomUUID().slice(0, 8)}`, model: 'iPhone 17', osVersion: '26', appVersion: '1.0.0' } })
        .expect(200)
    ).body.accessToken as string;
  const insights = async (who: string, query = 'period=today') => (await http().get(`/api/v1/mobile/insights?${query}`).set('authorization', `Bearer ${tokens[who]}`).expect(200)).body as MobileInsights;
  const kpi = (d: MobileInsights, key: string) => d.kpis.find((k) => k.key === key);
  const publish = async (change: (c: MobileAppConfig) => void) => {
    const draft = JSON.parse(JSON.stringify(defaultMobileConfig())) as MobileAppConfig;
    change(draft);
    await api(owner).put('/mobile-config/draft', draft).expect(200);
    await api(owner).post('/mobile-config/publish', { note: 'Insights test' }).expect(200);
  };
  const company = (token: string, name: string) => http().post('/api/v1/mobile/records/companies').set('authorization', `Bearer ${token}`).send({ name }).expect(201);
  const email = (senderId: string, delivery: string, extra: Record<string, unknown> = {}) =>
    asTenant(owner.tenantId, (tx) =>
      tx.trackedEmail.create({
        data: { tenantId: owner.tenantId, senderId, senderAddress: 'me@seller.test', source: 'DIRECT', groupId: randomUUID(), toAddress: `${randomUUID().slice(0, 6)}@buyer.test`, toDomain: 'buyer.test', companyKey: 'domain:buyer.test', companyName: 'Buyer', subject: 'Hello', status: 'SENT', delivery, ...extra },
      }),
    );

  beforeAll(async () => {
    app = await startApp();
    owner = await registerUser(app, 'Insights Org');
    manager = await workspacePerson(app, owner, 'MANAGER', 'Maya Manager');
    await api(owner).put(`/workspaces/${manager.workspaceId}/permissions`, { canCreateExecutives: true }).expect(200);
    e1 = await workspacePerson(app, manager, 'EXECUTIVE', 'Esha One');
    e2 = await workspacePerson(app, manager, 'EXECUTIVE', 'Eli Two');
    e3 = await workspacePerson(app, owner, 'EXECUTIVE', 'Ezra Three');
    await asTenant(owner.tenantId, (tx) => tx.mobileAccess.create({ data: { tenantId: owner.tenantId, status: 'APPROVED', decisionStatus: 'APPROVED', decidedAt: new Date(), activatedAt: new Date(), activatedById: null } }));
    for (const [k, u] of Object.entries({ owner, manager, e1, e2, e3 })) tokens[k] = await signIn(u);

    // Esha: two companies today, one yesterday; Ezra (outside Maya's team): one today.
    await company(tokens.e1!, 'Harbour Labs');
    await company(tokens.e1!, 'Quay Foods');
    const old = (await company(tokens.e1!, 'Yesterday Ltd')).body as { id: string };
    await asTenant(owner.tenantId, (tx) => tx.company.update({ where: { id: old.id }, data: { createdAt: new Date(new Date().setUTCHours(0, 0, 0, 0) - 12 * 3_600_000) } }));
    await company(tokens.e3!, 'Elsewhere Inc');
    // Esha's emails: one delivered, opened and replied; one sent with only a possible privacy-proxy open; one failed.
    await email(e1.userId, 'DELIVERED', { openCount: 1, firstOpenedAt: new Date(), repliedAt: new Date(), replyCount: 1, sentAt: new Date(), deliveredAt: new Date() });
    await email(e1.userId, 'SENT', { uncertainOpenCount: 1, sentAt: new Date() });
    await email(e1.userId, 'FAILED');
    // One follow-up done by Esha today.
    await asTenant(owner.tenantId, (tx) => tx.task.create({ data: { tenantId: owner.tenantId, title: 'Call Harbour Labs back', status: 'DONE', followUpType: 'CALL', assigneeId: e1.userId, completedAt: new Date(), dueAt: new Date() } }));
  });
  afterAll(async () => {
    await app.close();
  });

  it('shows an executive only their own figures, compared with the day before, with honest email statuses', async () => {
    const d = await insights('e1');
    expect(d).toMatchObject({ level: 'EXECUTIVE', scope: 'SELF', title: 'Esha One' });
    expect(kpi(d, 'leads_generated')).toEqual({ key: 'leads_generated', value: 2, previous: 1 });
    expect(kpi(d, 'emails_sent')?.value).toBe(2);
    expect(kpi(d, 'emails_opened')?.value).toBe(1);
    expect(kpi(d, 'emails_replied')?.value).toBe(1);
    expect(d.uncertainOpens).toBe(1);
    expect(kpi(d, 'follow_ups_done')?.value).toBe(1);
    expect(kpi(d, 'follow_ups_pending')?.previous).toBeNull();
    expect(d.today).toMatchObject({ leads: 2, emails: 2, followUpsDone: 1 });
    // Team sections are never sent to an executive.
    expect(d.ranking).toBeNull();
    expect(d.managers).toBeNull();
    expect(d.activity?.some((a) => a.kind === 'company' && a.text === 'Harbour Labs')).toBe(true);
  });

  it('shows a manager the team below them only, with rankings and who did nothing', async () => {
    const d = await insights('manager', 'period=7d');
    expect(d).toMatchObject({ level: 'MANAGER', scope: 'TEAM', title: 'Maya Manager' });
    expect(kpi(d, 'leads_generated')?.value).toBe(3);
    const names = d.ranking!.map((p) => p.name);
    expect(names).toContain('Esha One');
    expect(names).not.toContain('Ezra Three');
    expect(d.ranking![0]!.name).toBe('Esha One');
    expect(d.inactive!.map((p) => p.name)).toContain('Eli Two');
    expect(d.alerts!.some((a) => a.kind === 'no_activity')).toBe(true);
  });

  it('shows the Super Workspace the organisation, its people and each manager side by side', async () => {
    const d = await insights('owner');
    expect(d).toMatchObject({ level: 'SUPER', scope: 'ORGANISATION', title: 'Insights Org' });
    expect(kpi(d, 'leads_generated')?.value).toBe(3);
    expect(d.teamSize).toMatchObject({ managers: 1, executives: 3 });
    expect(d.managers).toEqual([expect.objectContaining({ name: 'Maya Manager', leads: 2, people: 3 })]);
    const custom = await insights('owner', `period=custom&from=2020-01-01&to=2020-01-31`);
    expect(kpi(custom, 'leads_generated')?.value).toBe(0);
    await http().get('/api/v1/mobile/insights?period=custom&from=2026-02-01').set('authorization', `Bearer ${tokens.owner}`).expect(400);
  });

  it('works out only what the Super Workspace switched on, and closes the dashboard when its card is off', async () => {
    await publish((c) => {
      c.insights.SUPER.sections = ['kpis'];
      c.insights.SUPER.kpis = ['deals_won', 'revenue'];
      c.dashboard.EXECUTIVE = c.dashboard.EXECUTIVE.filter((x) => x.card !== 'role_dashboard');
    });
    const d = await insights('owner');
    expect(d.kpis.map((k) => k.key)).toEqual(['deals_won', 'revenue']);
    expect(d.managers).toBeNull();
    expect(d.teamSize).toBeNull();
    const off = await http().get('/api/v1/mobile/insights').set('authorization', `Bearer ${tokens.e1}`).expect(403);
    expect(off.body.error.code).toBe('MOBILE_MODULE_OFF');
  });
});
