import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EMAIL_PERMISSION_PRESETS } from '@dealflow/types';
import { CommStore } from '../src/communication-settings/comm-store';
import { type SmtpFixture, startSmtpFixture } from './fixtures/smtp-fixture';
import { api, asTenant, registerUser, startApp, type TestUser, workspacePerson } from './helpers';

type Person = TestUser & { userId: string; workspaceId: string };

/**
 * Communication Settings (ADR 0116): a central registry of SMTP connections, email accounts given to workspaces and
 * people with explicit permissions, delegation to Manager Workspaces, health and the activity log. IMAP was removed
 * (ADR 0124). Runs against local stand-in SMTP servers that check the password.
 */
describe('Communication Settings: central SMTP (ADR 0116, IMAP removed in ADR 0124)', () => {
  let app: INestApplication;
  const sales = { user: 'sales@company.test', password: 'sales-app-password' };
  let smtpSales: SmtpFixture;
  let smtpOutreach: SmtpFixture;
  let owner: TestUser;
  let managerA: Person;
  let managerB: Person;
  let execA: Person;
  let execB: Person;
  let execOfB: Person;
  let salesAccount: string;
  let salesSmtp: string;
  const h = (u: TestUser = owner) => api(u);

  const wizardBody = (over: Record<string, unknown> = {}) => ({
    provider: 'custom',
    name: 'Sales team',
    address: sales.user,
    displayName: 'Sales Team',
    password: sales.password,
    smtp: { host: '127.0.0.1', port: smtpSales.port, security: 'none' },
    sharing: 'SHARED',
    ...over,
  });

  beforeAll(async () => {
    smtpSales = await startSmtpFixture(0, { user: sales.user, pass: sales.password });
    smtpOutreach = await startSmtpFixture(0, { user: 'outreach@company.test', pass: 'outreach-password' });
    app = await startApp();
    owner = await registerUser(app, 'Global Sales Co');
    managerA = await workspacePerson(app, owner, 'MANAGER', 'Manager A');
    managerB = await workspacePerson(app, owner, 'MANAGER', 'Manager B');
    for (const m of [managerA, managerB]) await api(owner).put(`/workspaces/${m.workspaceId}/permissions`, { canCreateExecutives: true }).expect(200);
    execA = await workspacePerson(app, managerA, 'EXECUTIVE', 'Executive A');
    execB = await workspacePerson(app, managerA, 'EXECUTIVE', 'Executive B');
    execOfB = await workspacePerson(app, managerB, 'EXECUTIVE', 'Executive of B');
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    for (const f of [smtpSales, smtpOutreach]) await f?.close();
  });

  it('refuses to save an account whose test fails, saying what to fix, and saves nothing', async () => {
    const res = await h().post('/communication-settings/wizard', wizardBody({ password: 'wrong' })).expect(400);
    expect(res.body.error.code).toBe('COMM_TEST_FAILED');
    expect(res.body.error.message).toMatch(/refused the user name or password/);
    const counts = await asTenant(owner.tenantId, async (tx) => [await tx.emailConnection.count({ where: { tenantId: owner.tenantId } }), await tx.emailAccount.count({ where: { tenantId: owner.tenantId } })]);
    expect(counts).toEqual([0, 0]);
    // Unsaved settings can be tested on their own (wizard step 4).
    const t = (await h().post('/communication-settings/test', { provider: 'custom', host: '127.0.0.1', port: smtpSales.port, security: 'none', address: sales.user, password: 'wrong' }).expect(200)).body;
    expect(t).toMatchObject({ ok: false, errorKind: 'auth' });
    expect(t.fix).toMatch(/app password/);
  });

  it('adds an account through the wizard: SMTP tested, password sealed, people given access, activated', async () => {
    const res = (
      await h()
        .post(
          '/communication-settings/wizard',
          wizardBody({
            allocations: [managerA.workspaceId],
            access: [
              { userId: managerA.userId, permissions: [...EMAIL_PERMISSION_PRESETS.full] },
              { userId: execA.userId, permissions: [...EMAIL_PERMISSION_PRESETS.send_only] },
            ],
          }),
        )
        .expect(201)
    ).body;
    expect(res.tests.smtp.ok).toBe(true);
    expect(res.tests).not.toHaveProperty('imap');
    const a = res.account;
    salesAccount = a.id;
    salesSmtp = a.smtp.id;
    expect(a).toMatchObject({ name: 'Sales team', address: sales.user, status: 'ACTIVE', sharing: 'SHARED', isDefault: true, smtp: { status: 'ACTIVE', health: 'ok' } });
    expect(a).not.toHaveProperty('imap');
    expect(a.allocations.map((w: { name: string }) => w.name)).toEqual(['Manager A']);
    expect(a.access.map((x: { name: string; preset: string }) => [x.name, x.preset]).sort()).toEqual([['Executive A', 'send_only'], ['Manager A', 'full']]);
    expect(JSON.stringify(res)).not.toContain(sales.password);

    const conns = (await h().get('/communication-settings/connections').expect(200)).body as { id: string; kind: string; authMethod: string; hasSecret: boolean }[];
    expect(conns).toEqual([expect.objectContaining({ id: salesSmtp, kind: 'SMTP', authMethod: 'password', hasSecret: true })]);
    expect(JSON.stringify(conns)).not.toContain(sales.password);
    // Sealed on the SMTP connection; no mailbox row is made any more.
    const rows = await asTenant(owner.tenantId, async (tx) => ({
      smtp: await tx.emailConnection.findFirstOrThrow({ where: { id: salesSmtp } }),
      mailboxes: await tx.integrationConnection.count({ where: { tenantId: owner.tenantId } }),
    }));
    expect(rows.smtp.credentialsEncrypted).toBeTruthy();
    expect(rows.smtp.credentialsEncrypted).not.toContain(sales.password);
    expect(rows.mailboxes).toBe(0);
    expect(smtpSales.logins).toContain(sales.user);
  });

  it('has no IMAP or Mail routes any more', async () => {
    await h().post('/communication-settings/imap', { name: 'x' }).expect(404);
    await h().post(`/communication-settings/connections/${salesSmtp}/sync`).expect(404);
    await h().post('/communication-settings/microsoft/start', {}).expect(404);
    await h().get('/mail/status').expect(404);
    await h().get('/mail/folders').expect(404);
  });

  it('tests and reports the health of each connection, and refuses a wrong new password before saving it', async () => {
    expect((await h().post(`/communication-settings/connections/${salesSmtp}/test`).expect(200)).body).toMatchObject({ ok: true });
    const conn = async () => ((await h().get('/communication-settings/connections').expect(200)).body as { id: string; health: { state: string } }[]).find((c) => c.id === salesSmtp)!;
    expect((await conn()).health.state).toBe('ok');
    const wrong = await h().patch(`/communication-settings/connections/${salesSmtp}`, { password: 'still-wrong' }).expect(400);
    expect(wrong.body.error.code).toBe('COMM_TEST_FAILED');
    expect((await conn()).health.state).toBe('ok');
    await h().patch(`/communication-settings/connections/${salesSmtp}`, { password: sales.password }).expect(200);
    expect((await h().post(`/communication-settings/connections/${salesSmtp}/test`).expect(200)).body).toMatchObject({ ok: true });
  });

  it('adds a second SMTP connection and account, and changes the organisation’s default sending account', async () => {
    const smtp = (
      await h()
        .post('/communication-settings/smtp', { name: 'Outreach sender', address: 'outreach@company.test', provider: 'custom', host: '127.0.0.1', port: smtpOutreach.port, security: 'none', username: 'outreach@company.test', password: 'outreach-password' })
        .expect(201)
    ).body;
    expect(smtp).toMatchObject({ kind: 'SMTP', authMethod: 'password', hasSecret: true, isDefault: false, health: { state: 'ok' } });
    const acct = (await h().post('/communication-settings/accounts', { name: 'Outreach', address: 'outreach@company.test', smtpId: smtp.id }).expect(201)).body;
    expect(acct).toMatchObject({ smtp: { id: smtp.id } });
    // An account needs its SMTP connection.
    await h().post('/communication-settings/accounts', { name: 'No sender', address: 'none@company.test' }).expect(400);
    await h().post(`/communication-settings/connections/${smtp.id}/default`).expect(200);
    const smtps = (await h().get('/communication-settings/connections').expect(200)).body as { id: string; isDefault: boolean }[];
    expect(smtps.filter((c) => c.isDefault).map((c) => c.id)).toEqual([smtp.id]);
    // Executive B: send and reply from outreach@ only.
    await h().put(`/communication-settings/accounts/${acct.id}/access`, { userId: execB.userId, permissions: ['send', 'reply'] }).expect(200);
  });

  it('gives each person exactly the permissions set, and their list says what they may do', async () => {
    const mine = (await h(execA).get('/communication-settings/mine').expect(200)).body as { id: string; canSend: boolean; permissions: string[] }[];
    expect(mine).toEqual([expect.objectContaining({ id: salesAccount, canSend: true, permissions: ['send', 'compose'] })]);
    expect(mine[0]).not.toHaveProperty('canRead');
    const b = (await h(execB).get('/communication-settings/mine').expect(200)).body as { name: string; canSend: boolean }[];
    expect(b.map((x) => [x.name, x.canSend])).toEqual([['Outreach', true]]);
    // Reading permissions went with IMAP: they are refused, not stored.
    await h().put(`/communication-settings/accounts/${salesAccount}/access`, { userId: execB.userId, permissions: ['read', 'send'] }).expect(400);
  });

  it('lets managers do only what the Super Workspace delegated, inside their own branch', async () => {
    // Nothing delegated: Manager A sees the account it was given, but cannot add connections or change people.
    await h(managerA).post('/communication-settings/smtp', { name: 'Mine', address: 'manager.a@company.test', provider: 'custom', host: '127.0.0.1', port: smtpOutreach.port, security: 'none', password: 'x' }).expect(403);
    await h(managerA).put(`/communication-settings/accounts/${salesAccount}/access`, { userId: execB.userId, permissions: ['send'] }).expect(403);
    await h(managerA).put(`/communication-settings/delegations/${managerA.workspaceId}`, { rights: ['connect_own'] }).expect(403);
    // The IMAP delegation right is gone.
    await h().put(`/communication-settings/delegations/${managerA.workspaceId}`, { rights: ['manage_imap'] }).expect(400);

    await h().put(`/communication-settings/delegations/${managerA.workspaceId}`, { rights: ['assign_executives', 'change_permissions', 'view_activity'] }).expect(200);
    // Within its own executives, and never more than it holds (Manager A has Full email access, not the settings right).
    await h(managerA).put(`/communication-settings/accounts/${salesAccount}/access`, { userId: execB.userId, permissions: ['send', 'reply', 'view_tracking'] }).expect(200);
    const over = await h(managerA).put(`/communication-settings/accounts/${salesAccount}/access`, { userId: execB.userId, permissions: ['send', 'manage_smtp'] }).expect(403);
    expect(over.body.error.message).toMatch(/do not hold: manage_smtp/);
    await h(managerA).put(`/communication-settings/accounts/${salesAccount}/access`, { userId: execOfB.userId, permissions: ['send'] }).expect(403);
    await h(managerA).put(`/communication-settings/accounts/${salesAccount}/allocations`, { workspaceNodeIds: [managerB.workspaceId] }).expect(403);
    // Managers never see another manager's or the Super Workspace's other accounts.
    const seenByA = ((await h(managerA).get('/communication-settings/accounts').expect(200)).body as { name: string }[]).map((a) => a.name);
    expect(seenByA).toEqual(['Sales team']);
    expect((await h(managerB).get('/communication-settings/accounts').expect(200)).body).toEqual([]);
    await h(managerB).get(`/communication-settings/accounts/${salesAccount}`).expect(404);

    // With connect_own + manage_smtp it adds its own sender, managed by its workspace.
    await h().put(`/communication-settings/delegations/${managerA.workspaceId}`, { rights: ['connect_own', 'manage_smtp', 'assign_executives', 'change_permissions', 'view_activity'] }).expect(200);
    const own = (
      await h(managerA)
        .post('/communication-settings/smtp', { name: 'Manager A', address: 'outreach@company.test', provider: 'custom', host: '127.0.0.1', port: smtpOutreach.port, security: 'none', username: 'outreach@company.test', password: 'outreach-password', workspaceNodeId: 'super' })
        .expect(201)
    ).body;
    expect(own.workspace).toMatchObject({ id: managerA.workspaceId, level: 'MANAGER' });
    expect(((await h(managerB).get('/communication-settings/connections').expect(200)).body as { id: string }[]).map((c) => c.id)).not.toContain(own.id);
    // Only the Super Workspace suspends or sets the organisation's default.
    await h(managerA).post(`/communication-settings/connections/${own.id}/status`, { status: 'SUSPENDED' }).expect(403);
    await h(managerA).post(`/communication-settings/connections/${own.id}/default`).expect(403);
  });

  it('revokes access at once without deleting anything, and records who changed what', async () => {
    await h().del(`/communication-settings/accounts/${salesAccount}/access/${execA.userId}`).expect(200);
    expect((await h(execA).get('/communication-settings/mine').expect(200)).body).toEqual([]);
    const row = await asTenant(owner.tenantId, (tx) => tx.emailAccess.findFirstOrThrow({ where: { accountId: salesAccount, userId: execA.userId } }));
    expect(row.status).toBe('REVOKED');
    // Given back with a new set.
    await h().put(`/communication-settings/accounts/${salesAccount}/access`, { userId: execA.userId, permissions: [...EMAIL_PERMISSION_PRESETS.send_only] }).expect(200);
    const log = (await h().get(`/communication-settings/events?accountId=${salesAccount}`).expect(200)).body.items as { kind: string; summary: string; actor: string | null }[];
    expect(log.map((e) => e.kind)).toEqual(expect.arrayContaining(['access_revoked', 'access_granted', 'account_created']));
    expect(log.find((e) => e.kind === 'access_revoked')!.summary).toMatch(/Executive A/);
    // An executive sees the activity of the accounts it holds only; Manager B nothing.
    await h(managerB).get('/communication-settings/events').expect(403);
    const audit = await asTenant(owner.tenantId, (tx) => tx.auditLog.findMany({ where: { tenantId: owner.tenantId, action: { startsWith: 'comm.' } }, select: { action: true } }));
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(['comm.account_created', 'comm.access_changed', 'comm.access_revoked', 'comm.delegation_changed']));
  });

  it('suspends a connection for everyone until the Super Workspace activates it', async () => {
    await h().post(`/communication-settings/connections/${salesSmtp}/status`, { status: 'SUSPENDED' }).expect(200);
    const mine = (await h(execA).get('/communication-settings/mine').expect(200)).body as { canSend: boolean; health: string }[];
    expect(mine[0]).toMatchObject({ canSend: false, health: 'off' });
    await h().post(`/communication-settings/connections/${salesSmtp}/status`, { status: 'ACTIVE' }).expect(200);
    expect(((await h(execA).get('/communication-settings/mine').expect(200)).body as { canSend: boolean }[])[0]!.canSend).toBe(true);
  });

  it('retires what IMAP left behind: mailboxes signed out (logged emails kept), IMAP connections gone, borrowed sign-ins switched off', async () => {
    const t = owner.tenantId;
    const seeded = await asTenant(t, async (tx) => {
      const mailbox = await tx.integrationConnection.create({
        data: { tenantId: t, userId: execA.userId, provider: 'IMAP', accountEmail: 'old@company.test', scopes: ['imap', 'smtp'], credentialsEncrypted: 'sealed-secret', status: 'CONNECTED' },
      });
      const email = await tx.emailMessage.create({
        data: { tenantId: t, connectionId: mailbox.id, providerMessageId: 'imap-1', direction: 'INBOUND', fromAddress: 'buyer@client.test', toAddresses: ['old@company.test'], ccAddresses: [], subject: 'Old RFQ', sentAt: new Date() },
      });
      const imap = await tx.emailConnection.create({ data: { tenantId: t, kind: 'IMAP', name: 'Old inbox', address: 'old@company.test', provider: 'custom', authMethod: 'password' } });
      const smtp = await tx.emailConnection.create({ data: { tenantId: t, kind: 'SMTP', name: 'Old sender', address: 'old@company.test', provider: 'microsoft365', authMethod: 'microsoft', status: 'ACTIVE' } });
      const personal = await tx.emailAccount.create({ data: { tenantId: t, name: 'Old (own mailbox)', address: 'old@company.test', provider: 'custom', smtpId: smtp.id, sharing: 'PRIVATE', personalUserId: execA.userId } });
      const readOnly = await tx.emailAccount.create({ data: { tenantId: t, name: 'Read only inbox', address: 'inbox@company.test', provider: 'custom', sharing: 'SHARED' } });
      return { mailbox, email, imap, smtp, personal, readOnly };
    });
    const store = app.get(CommStore);
    const first = await store.retireImap();
    expect(first.mailboxes).toBeGreaterThanOrEqual(1);
    expect(first.imapConnections).toBeGreaterThanOrEqual(1);
    const after = await asTenant(t, async (tx) => ({
      mailbox: await tx.integrationConnection.findFirstOrThrow({ where: { id: seeded.mailbox.id } }),
      email: await tx.emailMessage.findFirst({ where: { id: seeded.email.id } }),
      imap: await tx.emailConnection.findFirst({ where: { id: seeded.imap.id } }),
      smtp: await tx.emailConnection.findFirstOrThrow({ where: { id: seeded.smtp.id } }),
      personal: await tx.emailAccount.findFirstOrThrow({ where: { id: seeded.personal.id } }),
      readOnly: await tx.emailAccount.findFirstOrThrow({ where: { id: seeded.readOnly.id } }),
    }));
    expect(after.mailbox).toMatchObject({ status: 'DISCONNECTED', credentialsEncrypted: '' });
    expect(after.email).not.toBeNull();
    expect(after.imap).toBeNull();
    expect(after.smtp).toMatchObject({ status: 'INACTIVE', authMethod: 'password', credentialsEncrypted: '', errorKind: 'auth' });
    expect(after.smtp.lastError).toMatch(/no longer reads mailboxes over IMAP/);
    expect(after.personal.status).toBe('INACTIVE');
    expect(after.readOnly.status).toBe('INACTIVE');
    // Running it again changes nothing.
    expect(await store.retireImap()).toEqual({ mailboxes: 0, imapConnections: 0, smtpOff: 0, accountsOff: 0 });
    // The switched-off sender says so, and cannot be activated until a password is entered.
    const row = ((await h().get('/communication-settings/connections').expect(200)).body as { id: string; health: { state: string } }[]).find((c) => c.id === seeded.smtp.id)!;
    expect(row.health.state).toBe('off');
    await h().post(`/communication-settings/connections/${seeded.smtp.id}/status`, { status: 'ACTIVE' }).expect(400);
    // CRM sending does not use the old IMAP mailbox.
    const send = await h(execA).post('/emails/send', { to: 'buyer@client.test', subject: 'Hello', body: 'Hi' });
    expect(send.status).toBe(409);
    expect(send.body.error.code).toBe('NOT_CONNECTED');
  });

  it('shows the Super Workspace dashboard with totals, workspaces and what needs attention', async () => {
    const o = (await h().get('/communication-settings/overview').expect(200)).body;
    expect(o.capabilities).toMatchObject({ isSuper: true, canAddAccounts: true });
    expect(o.capabilities).not.toHaveProperty('microsoftAvailable');
    expect(o.totals.accounts).toBeGreaterThanOrEqual(2);
    expect(o.totals.smtp).toBeGreaterThanOrEqual(2);
    expect(o.totals).not.toHaveProperty('imap');
    expect(o.totals.executiveAccounts).toBeGreaterThanOrEqual(1);
    expect(o.daily).toHaveLength(14);
    expect(o.daily[0]).not.toHaveProperty('synced');
    expect(o.byWorkspace.map((w: { workspace: { name: string } }) => w.workspace.name)).toEqual(expect.arrayContaining(['Super Workspace', 'Manager A']));
    const forA = (await h(managerA).get('/communication-settings/overview').expect(200)).body;
    expect(forA.capabilities).toMatchObject({ isSuper: false, level: 'MANAGER', canAddAccounts: true });
    expect(forA.byWorkspace.map((w: { workspace: { name: string } }) => w.workspace.name)).not.toContain('Manager B');
    const forExec = (await h(execA).get('/communication-settings/overview').expect(200)).body;
    expect(forExec.capabilities).toMatchObject({ level: 'EXECUTIVE', canAddAccounts: false, canSeeHealth: false });
  });

  it('keeps the old "own email server" screen working on top of the registry', async () => {
    const s = (await h().get('/own-servers/email').expect(200)).body;
    expect(s.configured).toBe(false);
    await h().put('/own-servers/email', { host: '127.0.0.1', port: smtpOutreach.port, security: 'none', username: 'outreach@company.test', password: 'outreach-password', fromAddress: 'notify@company.test' }).expect(200);
    const sys = ((await h().get('/communication-settings/connections').expect(200)).body as { systemSender: boolean; address: string }[]).find((c) => c.systemSender)!;
    expect(sys.address).toBe('notify@company.test');
    expect(await asTenant(owner.tenantId, (tx) => tx.appConnection.count({ where: { tenantId: owner.tenantId, provider: 'SMTP' } }))).toBe(0);
  });
});
