import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EMAIL_PERMISSION_PRESETS } from '@dealflow/types';
import { type ImapFixture, startImapFixture, testMail } from './fixtures/imap-fixture';
import { type SmtpFixture, startSmtpFixture } from './fixtures/smtp-fixture';
import { api, asTenant, registerUser, startApp, type TestUser, workspacePerson } from './helpers';

type Person = TestUser & { userId: string; workspaceId: string };

/**
 * Communication Settings (ADR 0116): a central registry of SMTP and IMAP connections, email accounts given to
 * workspaces and people with explicit permissions, delegation to Manager Workspaces, health and the activity log.
 * Runs against local stand-in IMAP and SMTP servers (two mailboxes, two senders).
 */
describe('Communication Settings: central SMTP and IMAP (ADR 0116)', () => {
  let app: INestApplication;
  let sales: ImapFixture;
  let support: ImapFixture;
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
  let salesImap: string;
  const h = (u: TestUser = owner) => api(u);

  const wizardBody = (over: Record<string, unknown> = {}) => ({
    provider: 'custom',
    name: 'Sales team',
    address: sales.user,
    displayName: 'Sales Team',
    password: sales.password,
    smtp: { host: '127.0.0.1', port: smtpSales.port, security: 'none' },
    imap: { host: '127.0.0.1', port: sales.port, security: 'none', syncMinutes: 15 },
    sharing: 'SHARED',
    ...over,
  });

  beforeAll(async () => {
    sales = await startImapFixture({ user: 'sales@company.test', password: 'sales-app-password' });
    support = await startImapFixture({ user: 'support@company.test', password: 'support-app-password' });
    smtpSales = await startSmtpFixture(0, { user: 'sales@company.test', pass: 'sales-app-password' });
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
    for (const f of [sales, support]) await f?.close();
    for (const f of [smtpSales, smtpOutreach]) await f?.close();
  });

  it('refuses to save an account whose test fails, saying what to fix, and saves nothing', async () => {
    const res = await h().post('/communication-settings/wizard', wizardBody({ password: 'wrong' })).expect(400);
    expect(res.body.error.code).toBe('COMM_TEST_FAILED');
    expect(res.body.error.message).toMatch(/refused the user name or password/);
    const counts = await asTenant(owner.tenantId, async (tx) => [await tx.emailConnection.count({ where: { tenantId: owner.tenantId } }), await tx.emailAccount.count({ where: { tenantId: owner.tenantId } })]);
    expect(counts).toEqual([0, 0]);
    // Unsaved settings can be tested on their own (wizard step 5).
    const t = (await h().post('/communication-settings/test', { kind: 'IMAP', provider: 'custom', host: '127.0.0.1', port: sales.port, security: 'none', address: sales.user, password: 'wrong' }).expect(200)).body;
    expect(t).toMatchObject({ ok: false, errorKind: 'auth' });
    expect(t.fix).toMatch(/app password/);
  });

  it('adds an account through the wizard: SMTP and IMAP tested, one sealed sign-in, people given access, activated', async () => {
    const res = (
      await h()
        .post(
          '/communication-settings/wizard',
          wizardBody({
            allocations: [managerA.workspaceId],
            access: [
              { userId: managerA.userId, permissions: [...EMAIL_PERMISSION_PRESETS.full] },
              { userId: execA.userId, permissions: [...EMAIL_PERMISSION_PRESETS.read_only] },
            ],
          }),
        )
        .expect(201)
    ).body;
    expect(res.tests.smtp.ok).toBe(true);
    expect(res.tests.imap.ok).toBe(true);
    const a = res.account;
    salesAccount = a.id;
    salesSmtp = a.smtp.id;
    salesImap = a.imap.id;
    expect(a).toMatchObject({ name: 'Sales team', address: sales.user, status: 'ACTIVE', sharing: 'SHARED', isDefault: true, smtp: { status: 'ACTIVE', health: 'ok' }, imap: { status: 'ACTIVE', health: 'ok' } });
    expect(a.allocations.map((w: { name: string }) => w.name)).toEqual(['Manager A']);
    expect(a.access.map((x: { name: string; preset: string }) => [x.name, x.preset]).sort()).toEqual([['Executive A', 'read_only'], ['Manager A', 'full']]);
    const text = JSON.stringify(res);
    expect(text).not.toContain(sales.password);

    const conns = (await h().get('/communication-settings/connections').expect(200)).body as { id: string; kind: string; authMethod: string; hasSecret: boolean; syncMinutes: number | null }[];
    expect(conns.find((c) => c.id === salesSmtp)).toMatchObject({ kind: 'SMTP', authMethod: 'mailbox', hasSecret: true });
    expect(conns.find((c) => c.id === salesImap)).toMatchObject({ kind: 'IMAP', hasSecret: true, syncMinutes: 15 });
    expect(JSON.stringify(conns)).not.toContain(sales.password);
    // Stored once, sealed: the SMTP connection borrows the mailbox's sign-in.
    const rows = await asTenant(owner.tenantId, async (tx) => ({
      smtp: await tx.emailConnection.findFirstOrThrow({ where: { id: salesSmtp } }),
      mailbox: await tx.integrationConnection.findFirstOrThrow({ where: { tenantId: owner.tenantId, provider: 'IMAP', accountEmail: sales.user } }),
    }));
    expect(rows.smtp.credentialsEncrypted).toBe('');
    expect(rows.mailbox.credentialsEncrypted).not.toContain(sales.password);
    expect(rows.mailbox.userId).toBe(`mailbox:${salesImap}`);
  });

  it('tests, syncs and reports the health of each connection, with a clear fix when the password stops working', async () => {
    sales.deliver(testMail({ from: 'buyer@client.test', to: sales.user, subject: 'RFQ for 500 completes', text: 'Please quote.' }));
    expect((await h().post(`/communication-settings/connections/${salesImap}/test`).expect(200)).body).toMatchObject({ ok: true });
    expect((await h().post(`/communication-settings/connections/${salesSmtp}/test`).expect(200)).body).toMatchObject({ ok: true });
    const synced = (await h().post(`/communication-settings/connections/${salesImap}/sync`).expect(200)).body;
    expect(synced.newMessages).toBeGreaterThanOrEqual(1);
    let imap = ((await h().get('/communication-settings/connections?kind=IMAP').expect(200)).body as { id: string; lastSyncAt: string | null; lastReceivedAt: string | null; health: { state: string } }[]).find((c) => c.id === salesImap)!;
    expect(imap.lastSyncAt).toBeTruthy();
    expect(imap.lastReceivedAt).toBeTruthy();
    expect(imap.health.state).toBe('ok');

    sales.password = 'changed-by-it';
    try {
      const t = (await h().post(`/communication-settings/connections/${salesImap}/test`).expect(200)).body;
      expect(t).toMatchObject({ ok: false, errorKind: 'auth' });
      imap = ((await h().get('/communication-settings/connections?kind=IMAP').expect(200)).body as typeof imap[]).find((c) => c.id === salesImap)!;
      expect(imap.health).toMatchObject({ state: 'error', errorKind: 'auth' });
      const o = (await h().get('/communication-settings/overview').expect(200)).body;
      expect(o.totals.failed).toBe(1);
      expect(o.attention[0]).toMatchObject({ kind: 'IMAP', id: salesImap });
      // Typing the new password fixes it (tested before saving).
      await h().patch(`/communication-settings/connections/${salesImap}`, { password: 'still-wrong' }).expect(400);
      await h().patch(`/communication-settings/connections/${salesImap}`, { password: 'changed-by-it' }).expect(200);
      imap = ((await h().get('/communication-settings/connections?kind=IMAP').expect(200)).body as typeof imap[]).find((c) => c.id === salesImap)!;
      expect(imap.health.state).toBe('ok');
    } finally {
      sales.password = 'changed-by-it';
    }
  });

  it('keeps SMTP and IMAP separate: one account can send through one server and read another', async () => {
    const smtp = (
      await h()
        .post('/communication-settings/smtp', { name: 'Outreach sender', address: 'outreach@company.test', provider: 'custom', host: '127.0.0.1', port: smtpOutreach.port, security: 'none', username: 'outreach@company.test', password: 'outreach-password' })
        .expect(201)
    ).body;
    expect(smtp).toMatchObject({ kind: 'SMTP', authMethod: 'password', hasSecret: true, isDefault: false, health: { state: 'ok' } });
    const imap = (
      await h()
        .post('/communication-settings/imap', { name: 'Support inbox', address: support.user, provider: 'custom', host: '127.0.0.1', port: support.port, security: 'none', password: support.password, syncMinutes: 30 })
        .expect(201)
    ).body;
    const acct = (await h().post('/communication-settings/accounts', { name: 'Outreach', address: 'outreach@company.test', smtpId: smtp.id, imapId: imap.id }).expect(201)).body;
    expect(acct).toMatchObject({ smtp: { id: smtp.id }, imap: { id: imap.id } });
    // Changing the organisation's default sending account.
    await h().post(`/communication-settings/connections/${smtp.id}/default`).expect(200);
    const smtps = (await h().get('/communication-settings/connections?kind=SMTP').expect(200)).body as { id: string; isDefault: boolean }[];
    expect(smtps.filter((c) => c.isDefault).map((c) => c.id)).toEqual([smtp.id]);
    // Executive C: send and reply from outreach@ only.
    await h().put(`/communication-settings/accounts/${acct.id}/access`, { userId: execB.userId, permissions: ['send', 'reply'] }).expect(200);
  });

  it('gives each person exactly the permissions set, and their Mail list says what they may do', async () => {
    const mine = (await h(execA).get('/communication-settings/mine').expect(200)).body as { id: string; canRead: boolean; canSend: boolean; permissions: string[] }[];
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ id: salesAccount, canRead: true, canSend: false, permissions: ['view_inbox', 'read'] });
    const b = (await h(execB).get('/communication-settings/mine').expect(200)).body as { name: string; canRead: boolean; canSend: boolean }[];
    expect(b.map((x) => [x.name, x.canRead, x.canSend])).toEqual([['Outreach', false, true]]);
    // An account without IMAP has no inbox to give.
    const outreach = ((await h().get('/communication-settings/accounts').expect(200)).body as { id: string; name: string }[]).find((a) => a.name === 'Outreach')!;
    await h().patch(`/communication-settings/accounts/${outreach.id}`, { imapId: null }).expect(200);
    const refused = await h().put(`/communication-settings/accounts/${outreach.id}/access`, { userId: execB.userId, permissions: ['read', 'send'] }).expect(400);
    expect(refused.body.error.message).toMatch(/no IMAP connection/);
  });

  it('lets managers do only what the Super Workspace delegated, inside their own branch', async () => {
    // Nothing delegated: Manager A sees the account it was given, but cannot add connections or change people.
    await h(managerA).post('/communication-settings/smtp', { name: 'Mine', address: 'manager.a@company.test', provider: 'custom', host: '127.0.0.1', port: smtpOutreach.port, security: 'none', password: 'x' }).expect(403);
    await h(managerA).put(`/communication-settings/accounts/${salesAccount}/access`, { userId: execB.userId, permissions: ['view_inbox', 'read'] }).expect(403);
    await h(managerA).put(`/communication-settings/delegations/${managerA.workspaceId}`, { rights: ['connect_own'] }).expect(403);

    await h().put(`/communication-settings/delegations/${managerA.workspaceId}`, { rights: ['assign_executives', 'change_permissions', 'view_activity'] }).expect(200);
    // Within its own executives, and never more than it holds (Manager A has Full email access, not the settings rights).
    await h(managerA).put(`/communication-settings/accounts/${salesAccount}/access`, { userId: execB.userId, permissions: ['view_inbox', 'read', 'reply', 'view_sent'] }).expect(200);
    const over = await h(managerA).put(`/communication-settings/accounts/${salesAccount}/access`, { userId: execB.userId, permissions: ['read', 'manage_smtp'] }).expect(403);
    expect(over.body.error.message).toMatch(/do not hold: manage_smtp/);
    await h(managerA).put(`/communication-settings/accounts/${salesAccount}/access`, { userId: execOfB.userId, permissions: ['read'] }).expect(403);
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
    await h().put(`/communication-settings/accounts/${salesAccount}/access`, { userId: execA.userId, permissions: [...EMAIL_PERMISSION_PRESETS.read_only] }).expect(200);
    const log = (await h().get(`/communication-settings/events?accountId=${salesAccount}`).expect(200)).body.items as { kind: string; summary: string; actor: string | null }[];
    expect(log.map((e) => e.kind)).toEqual(expect.arrayContaining(['access_revoked', 'access_granted', 'account_created']));
    expect(log.find((e) => e.kind === 'access_revoked')!.summary).toMatch(/Executive A/);
    // An executive sees the activity of the accounts it holds only; Manager B nothing.
    await h(managerB).get('/communication-settings/events').expect(403);
    const audit = await asTenant(owner.tenantId, (tx) => tx.auditLog.findMany({ where: { tenantId: owner.tenantId, action: { startsWith: 'comm.' } }, select: { action: true } }));
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(['comm.account_created', 'comm.access_changed', 'comm.access_revoked', 'comm.delegation_changed']));
  });

  it('suspends a connection for everyone until the Super Workspace activates it', async () => {
    await h().post(`/communication-settings/connections/${salesImap}/status`, { status: 'SUSPENDED' }).expect(200);
    const mine = (await h(execA).get('/communication-settings/mine').expect(200)).body as { canRead: boolean; health: string }[];
    expect(mine[0]).toMatchObject({ canRead: false, health: 'off' });
    await h().post(`/communication-settings/connections/${salesImap}/sync`).expect(409);
    const mailbox = await asTenant(owner.tenantId, (tx) => tx.integrationConnection.findFirstOrThrow({ where: { tenantId: owner.tenantId, accountEmail: sales.user } }));
    expect(mailbox.status).toBe('DISCONNECTED');
    await h().post(`/communication-settings/connections/${salesImap}/status`, { status: 'ACTIVE' }).expect(200);
    expect(((await h(execA).get('/communication-settings/mine').expect(200)).body as { canRead: boolean }[])[0]!.canRead).toBe(true);
  });

  it('lists everyone’s own mailbox (Mail settings) as a private account, keeps its mail private, and lets the Super Workspace suspend it', async () => {
    const mine = await startImapFixture({ user: 'exec.b@company.test', password: 'exec-b-password' });
    const send = await startSmtpFixture(0, { user: 'exec.b@company.test', pass: 'exec-b-password' });
    try {
      await h(execB)
        .post('/mail/connect', { preset: 'other', email: mine.user, password: mine.password, imap: { host: '127.0.0.1', port: mine.port, security: 'none' }, smtp: { host: '127.0.0.1', port: send.port, security: 'none' } })
        .expect(200);
      const accounts = (await h().get('/communication-settings/accounts').expect(200)).body as { id: string; address: string; sharing: string; personalOf: string | null; canAssign: boolean; access: { name: string; preset: string }[] }[];
      const personal = accounts.find((a) => a.address === mine.user)!;
      expect(personal).toMatchObject({ sharing: 'PRIVATE', personalOf: 'Executive B', canAssign: false });
      expect(personal.access).toEqual([expect.objectContaining({ name: 'Executive B', preset: 'owner' })]);
      // The Super Workspace cannot hand someone's own mailbox to others.
      await h().put(`/communication-settings/accounts/${personal.id}/access`, { userId: managerA.userId, permissions: ['read'] }).expect(403);
      const conns = (await h().get('/communication-settings/connections').expect(200)).body as { id: string; address: string; kind: string; personalOf: string | null }[];
      const imap = conns.find((c) => c.address === mine.user && c.kind === 'IMAP')!;
      expect(imap.personalOf).toBe('Executive B');
      await h().del(`/communication-settings/connections/${imap.id}`).expect(400);
      // Suspended: the owner's Mail stops, and connecting again is refused until it is activated.
      await h().post(`/communication-settings/connections/${imap.id}/status`, { status: 'SUSPENDED' }).expect(200);
      expect((await h(execB).get('/mail/status').expect(200)).body.account).toBeNull();
      const again = await h(execB)
        .post('/mail/connect', { preset: 'other', email: mine.user, password: mine.password, imap: { host: '127.0.0.1', port: mine.port, security: 'none' }, smtp: { host: '127.0.0.1', port: send.port, security: 'none' } })
        .expect(409);
      expect(again.body.error.code).toBe('MAILBOX_SUSPENDED');
      await h().post(`/communication-settings/connections/${imap.id}/status`, { status: 'ACTIVE' }).expect(200);
      expect((await h(execB).get('/mail/status').expect(200)).body.account).toMatchObject({ email: mine.user });
    } finally {
      await mine.close();
      await send.close();
    }
  });

  it('shows the Super Workspace dashboard with totals, workspaces and what needs attention', async () => {
    const o = (await h().get('/communication-settings/overview').expect(200)).body;
    expect(o.capabilities).toMatchObject({ isSuper: true, canAddAccounts: true });
    expect(o.totals.accounts).toBeGreaterThanOrEqual(3);
    expect(o.totals.smtp).toBeGreaterThanOrEqual(3);
    expect(o.totals.imap).toBeGreaterThanOrEqual(2);
    expect(o.totals.executiveAccounts).toBeGreaterThanOrEqual(1);
    expect(o.daily).toHaveLength(14);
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
    const sys = ((await h().get('/communication-settings/connections?kind=SMTP').expect(200)).body as { systemSender: boolean; address: string }[]).find((c) => c.systemSender)!;
    expect(sys.address).toBe('notify@company.test');
    expect(await asTenant(owner.tenantId, (tx) => tx.appConnection.count({ where: { tenantId: owner.tenantId, provider: 'SMTP' } }))).toBe(0);
  });
});
