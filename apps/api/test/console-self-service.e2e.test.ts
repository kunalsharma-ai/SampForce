import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PasswordService } from '../src/auth/password.service';
import { issueServerKey, SETUP_OPENED_SETTING } from '../src/operator/console-server-keys';
import { appClient, ORIGIN, ownerClient, startApp } from './helpers';

const OP_SECRET = 'operator-secret-that-is-at-least-32-chars';
type Agent = ReturnType<typeof request.agent>;

/**
 * Console self-service (ADR 0154): the first Super Admin is created on the sign-in page with a one-time server key,
 * and a forgotten password is reset with a server key when no email can be sent. Test files share one database, so
 * the Super Admins earlier files made are switched off while this file runs and switched back on after.
 */
describe('Console first-time setup and password reset with a server key', () => {
  let app: INestApplication;
  const tag = randomUUID().slice(0, 6);
  const email = `founder-${tag}@platform.test`;
  const first = 'first-passphrase-1';
  const second = 'second-passphrase-2';
  let parked: string[] = [];
  const op = (agent: Agent) => ({
    get: (url: string) => agent.get(`/api/v1/operator${url}`),
    post: (url: string, body: object = {}) => agent.post(`/api/v1/operator${url}`).set('origin', ORIGIN).send(body),
  });
  /** A plain PrismaClient, as the CLI uses: it leaves usedAt unset rather than null. */
  const newKey = async () => {
    const db = ownerClient();
    try {
      return (await issueServerKey(db, 'test')).key;
    } finally {
      await db.$disconnect();
    }
  };

  /** When the Console was first seen without a Super Admin: open setup (no key) lasts 24 hours from then. */
  const setupOpenedHoursAgo = async (hours: number) => {
    const db = appClient();
    const value = new Date(Date.now() - hours * 3_600_000).toISOString();
    await db.platformSetting.upsert({ where: { key: SETUP_OPENED_SETTING }, create: { key: SETUP_OPENED_SETTING, value }, update: { value } });
    await db.$disconnect();
  };

  beforeAll(async () => {
    process.env.OPERATOR_JWT_SECRET = OP_SECRET;
    // This part tests the optional time limit on open setup; the default (no limit) is tested below.
    process.env.CONSOLE_OPEN_SETUP_HOURS = '24';
    app = await startApp();
    const db = appClient();
    parked = (await db.platformOperator.findMany({ where: { role: 'ADMIN', status: 'ACTIVE' }, select: { id: true } })).map((o) => o.id);
    await db.platformOperator.updateMany({ where: { id: { in: parked } }, data: { status: 'DISABLED' } });
    await db.$disconnect();
  });
  afterAll(async () => {
    const db = appClient();
    await db.platformOperator.updateMany({ where: { id: { in: parked } }, data: { status: 'ACTIVE' } });
    await db.platformSetting.deleteMany({ where: { key: SETUP_OPENED_SETTING } });
    await db.$disconnect();
    await app.close();
    delete process.env.OPERATOR_JWT_SECRET;
    delete process.env.CONSOLE_OPEN_SETUP_HOURS;
  });

  it('after the open-setup hours, setup needs a real server key', async () => {
    await setupOpenedHoursAgo(25);
    const anon = request.agent(app.getHttpServer());
    expect((await op(anon).get('/setup').expect(200)).body).toEqual({ setupOpen: true, emailReady: false, keyRequired: true, openUntil: null });
    const body = { username: `fran-${tag}`, name: 'Fran Founder', email, password: first };
    expect((await op(anon).post('/setup', body).expect(400)).body.error.code).toBe('SERVER_KEY_REQUIRED');
    expect((await op(anon).post('/setup', { ...body, key: '' }).expect(400)).body.error.code).toBe('SERVER_KEY_REQUIRED');
    const wrong = await op(anon).post('/setup', { ...body, key: 'ABCD-EFGH-JKMN-PQRS' }).expect(400);
    expect(wrong.body.error.code).toBe('SERVER_KEY_INVALID');
    await op(anon).post('/setup', { ...body, key: 'short' }).expect(400);
    await op(anon).post('/setup', { ...body, key: (await newKey()), password: 'short' }).expect(400);
  });

  it('creates the first Super Admin, signs them in, then closes setup for good', async () => {
    const key = await newKey();
    const agent = request.agent(app.getHttpServer());
    // Typed in lower case without dashes: still the same key.
    const done = await op(agent).post('/setup', { key: key.toLowerCase().replace(/-/g, ''), username: `fran-${tag}`, name: 'Fran Founder', email: email.toUpperCase(), password: first }).expect(200);
    expect(done.body).toMatchObject({ signedIn: true, email, role: 'ADMIN', consoleRole: 'super_admin' });
    expect((await op(agent).get('/me').expect(200)).body).toMatchObject({ email, roleName: 'Super Admin' });

    expect((await op(request.agent(app.getHttpServer())).get('/setup').expect(200)).body.setupOpen).toBe(false);
    const again = await op(request.agent(app.getHttpServer())).post('/setup', { key: await newKey(), username: `mallory-${tag}`, name: 'Mallory', email: `mallory-${tag}@platform.test`, password: first }).expect(409);
    expect(again.body.error.code).toBe('SETUP_CLOSED');
    // The key used for setup cannot be used again, for anything.
    const reuse = await op(request.agent(app.getHttpServer())).post('/password/server-key', { key, email, password: second }).expect(400);
    expect(reuse.body.error.code).toBe('SERVER_KEY_INVALID');
  });

  it('resets a forgotten password with a server key: old sessions end, lockout clears, the key works once', async () => {
    const old = request.agent(app.getHttpServer());
    await op(old).post('/login', { email, password: first }).expect(200);
    const db = appClient();
    await db.platformOperator.update({ where: { email }, data: { failedLoginCount: 5, lockedUntil: new Date(Date.now() + 3_600_000) } });

    const anon = request.agent(app.getHttpServer());
    const stale = await newKey();
    const key = await newKey();
    // A newer key cancels the older unused one.
    expect((await op(anon).post('/password/server-key', { key: stale, email, password: second }).expect(400)).body.error.code).toBe('SERVER_KEY_INVALID');
    // Without a valid key nothing tells whether an email has an account.
    expect((await op(anon).post('/password/server-key', { key: 'ZZZZ-ZZZZ-ZZZZ-ZZZZ', email: `nobody-${tag}@platform.test`, password: second }).expect(400)).body.error.code).toBe('SERVER_KEY_INVALID');
    expect((await op(anon).post('/password/server-key', { key, email: `nobody-${tag}@platform.test`, password: second }).expect(404)).body.error.code).toBe('NOT_FOUND');
    expect((await op(anon).post('/password/server-key', { key, email, password: first }).expect(400)).body.error.code).toBe('PASSWORD_REUSED');

    const agent = request.agent(app.getHttpServer());
    expect((await op(agent).post('/password/server-key', { key, email, password: second }).expect(200)).body).toMatchObject({ signedIn: true, email });
    await op(agent).get('/me').expect(200);
    await op(old).get('/me').expect(401);
    await op(request.agent(app.getHttpServer())).post('/login', { email, password: first }).expect(401);
    await op(request.agent(app.getHttpServer())).post('/login', { email, password: second }).expect(200);
    expect((await op(anon).post('/password/server-key', { key, email, password: 'third-passphrase-3' }).expect(400)).body.error.code).toBe('SERVER_KEY_INVALID');

    // An expired key is refused.
    const late = await newKey();
    await db.consoleServerKey.updateMany({ where: { usedAt: null }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await op(anon).post('/password/server-key', { key: late, email, password: 'third-passphrase-3' }).expect(400)).body.error.code).toBe('SERVER_KEY_INVALID');
    await db.$disconnect();
  });

  it('like a WordPress install, creates the first Super Admin without a key during the open-setup hours', async () => {
    const db = appClient();
    const keyless = `keyless-${tag}@platform.test`;
    // Back to a Console without a Super Admin, first seen an hour ago.
    await db.platformOperator.update({ where: { email }, data: { status: 'DISABLED' } });
    await setupOpenedHoursAgo(1);
    const anon = request.agent(app.getHttpServer());
    const state = (await op(anon).get('/setup').expect(200)).body;
    expect(state).toMatchObject({ setupOpen: true, keyRequired: false });
    expect(Math.round((Date.parse(state.openUntil) - Date.now()) / 3_600_000)).toBe(23);
    const done = await op(anon).post('/setup', { username: `kay-${tag}`, name: 'Kay Keyless', email: keyless, password: first }).expect(200);
    expect(done.body).toMatchObject({ signedIn: true, email: keyless, consoleRole: 'super_admin' });
    await op(anon).get('/me').expect(200);
    // Closed for good once a Super Admin exists, even inside the hours.
    expect((await op(request.agent(app.getHttpServer())).post('/setup', { username: `mallory2-${tag}`, name: 'Mallory', email: `mallory2-${tag}@platform.test`, password: first }).expect(409)).body.error.code).toBe('SETUP_CLOSED');
    const audit = await db.platformAuditLog.findFirst({ where: { action: 'console.setup_completed' }, orderBy: { createdAt: 'desc' } });
    expect(audit?.metadata).toMatchObject({ email: keyless, withKey: false });
    await db.platformOperator.update({ where: { email }, data: { status: 'ACTIVE' } });
    await db.$disconnect();
  });

  it('lets an invited operator who lost the link choose a password, and refuses switched-off accounts', async () => {
    const db = appClient();
    const invited = `invited-${tag}@platform.test`;
    const off = `off-${tag}@platform.test`;
    await db.platformOperator.createMany({
      data: [
        { email: invited, name: 'Ivy Invited', passwordHash: '!invited', role: 'SUPPORT', consoleRole: 'support' },
        { email: off, name: 'Otto Off', passwordHash: await new PasswordService().hash(first), role: 'SUPPORT', status: 'DISABLED' },
      ],
    });
    const anon = request.agent(app.getHttpServer());
    const key = await newKey();
    expect((await op(anon).post('/password/server-key', { key, email: off, password: second }).expect(409)).body.error.code).toBe('OPERATOR_DISABLED');
    expect((await op(anon).post('/password/server-key', { key, email: invited, password: second }).expect(200)).body).toMatchObject({ signedIn: true, email: invited, consoleRole: 'support' });

    // Forgot password answers the same for an invited account, whether or not email is set up.
    await op(anon).post('/password/forgot', { email: invited }).expect(204);

    const audit = await db.platformAuditLog.findMany({ where: { createdAt: { gte: new Date(Date.now() - 10 * 60_000) }, action: { in: ['console.server_key_issued', 'console.setup_completed', 'operator.password_reset', 'operator.joined'] } }, select: { action: true, metadata: true } });
    const actions = new Set(audit.filter((a) => a.action === 'console.server_key_issued' || JSON.stringify(a.metadata).includes('server_key') || JSON.stringify(a.metadata).includes(tag)).map((a) => a.action));
    expect(actions).toEqual(new Set(['console.server_key_issued', 'console.setup_completed', 'operator.password_reset', 'operator.joined']));
    await db.$disconnect();
  });
});

/**
 * The default (ADR 0154, Kunal 2026-12-11: no server steps at all): setup in the browser until the first Super Admin
 * exists, with a username; sign-in by username or email; password recovery codes shown at setup reset a forgotten
 * password in the browser.
 */
describe('Console setup and recovery entirely in the browser', () => {
  let app: INestApplication;
  const tag = randomUUID().slice(0, 6);
  const username = `owner-${tag}`;
  const email = `owner-${tag}@platform.test`;
  const first = 'first-passphrase-1';
  const second = 'second-passphrase-2';
  let parked: string[] = [];
  const op = (agent: Agent) => ({
    get: (url: string) => agent.get(`/api/v1/operator${url}`),
    post: (url: string, body: object = {}) => agent.post(`/api/v1/operator${url}`).set('origin', ORIGIN).send(body),
  });

  beforeAll(async () => {
    process.env.OPERATOR_JWT_SECRET = OP_SECRET;
    app = await startApp();
    const db = appClient();
    parked = (await db.platformOperator.findMany({ where: { role: 'ADMIN', status: 'ACTIVE' }, select: { id: true } })).map((o) => o.id);
    await db.platformOperator.updateMany({ where: { id: { in: parked } }, data: { status: 'DISABLED' } });
    // First seen without a Super Admin long ago: with no time limit that does not matter.
    await db.platformSetting.upsert({ where: { key: SETUP_OPENED_SETTING }, create: { key: SETUP_OPENED_SETTING, value: '2020-01-01T00:00:00.000Z' }, update: { value: '2020-01-01T00:00:00.000Z' } });
    await db.$disconnect();
  });
  afterAll(async () => {
    const db = appClient();
    await db.platformOperator.updateMany({ where: { id: { in: parked } }, data: { status: 'ACTIVE' } });
    await db.platformSetting.deleteMany({ where: { key: SETUP_OPENED_SETTING } });
    await db.$disconnect();
    await app.close();
    delete process.env.OPERATOR_JWT_SECRET;
  });

  it('creates the first Super Admin with a username, no key and no time limit, and hands out recovery codes once', async () => {
    const anon = request.agent(app.getHttpServer());
    expect((await op(anon).get('/setup').expect(200)).body).toMatchObject({ setupOpen: true, keyRequired: false, openUntil: null });
    expect((await op(anon).post('/setup', { username: 'x', name: 'Owner', email, password: first }).expect(400)).body.error.code).toBe('VALIDATION_FAILED');
    const done = await op(anon).post('/setup', { username: username.toUpperCase(), name: 'Olive Owner', email, password: first }).expect(200);
    expect(done.body).toMatchObject({ signedIn: true, email, consoleRole: 'super_admin' });
    expect(done.body.recoveryCodes).toHaveLength(8);
    codes = done.body.recoveryCodes;
    expect((await op(anon).get('/me/password-recovery-codes').expect(200)).body).toEqual({ remaining: 8 });
    expect((await op(anon).get('/setup').expect(200)).body.setupOpen).toBe(false);
  });
  let codes: string[] = [];

  it('signs in with the username or the email', async () => {
    await op(request.agent(app.getHttpServer())).post('/login', { email: username, password: first }).expect(200);
    await op(request.agent(app.getHttpServer())).post('/login', { email: username.toUpperCase(), password: first }).expect(200);
    await op(request.agent(app.getHttpServer())).post('/login', { email, password: first }).expect(200);
    await op(request.agent(app.getHttpServer())).post('/login', { email: username, password: 'not-the-password-1' }).expect(401);
  });

  it('resets a forgotten password in the browser with a recovery code, once per code', async () => {
    const old = request.agent(app.getHttpServer());
    await op(old).post('/login', { email: username, password: first }).expect(200);
    const anon = request.agent(app.getHttpServer());
    // The answer never tells whether the username exists.
    expect((await op(anon).post('/password/recovery-code', { login: `nobody-${tag}`, code: codes[0], password: second }).expect(400)).body.error.code).toBe('RECOVERY_CODE_INVALID');
    expect((await op(anon).post('/password/recovery-code', { login: username, code: 'aaaaa-bbbbb', password: second }).expect(400)).body.error.code).toBe('RECOVERY_CODE_INVALID');
    expect((await op(anon).post('/password/recovery-code', { login: username, code: codes[0], password: first }).expect(400)).body.error.code).toBe('PASSWORD_REUSED');
    const agent = request.agent(app.getHttpServer());
    const done = await op(agent).post('/password/recovery-code', { login: username, code: codes[0]!.toUpperCase(), password: second }).expect(200);
    expect(done.body).toMatchObject({ signedIn: true, email, recoveryCodesLeft: 7 });
    await op(old).get('/me').expect(401);
    expect((await op(anon).post('/password/recovery-code', { login: email, code: codes[0], password: 'third-passphrase-3' }).expect(400)).body.error.code).toBe('RECOVERY_CODE_INVALID');
    await op(request.agent(app.getHttpServer())).post('/login', { email: username, password: second }).expect(200);

    // New codes from the account page need the current password; the old ones stop working.
    expect((await op(agent).post('/me/password-recovery-codes', { password: first }).expect(400)).body.error.code).toBe('INVALID_PASSWORD');
    const fresh = (await op(agent).post('/me/password-recovery-codes', { password: second }).expect(200)).body;
    expect(fresh.recoveryCodes).toHaveLength(8);
    expect((await op(anon).post('/password/recovery-code', { login: username, code: codes[1], password: 'third-passphrase-3' }).expect(400)).body.error.code).toBe('RECOVERY_CODE_INVALID');
    await op(anon).post('/password/recovery-code', { login: email, code: fresh.recoveryCodes[0], password: 'third-passphrase-3' }).expect(200);
  });

  it('pauses recovery after repeated wrong codes, like sign-in', async () => {
    const anon = request.agent(app.getHttpServer());
    for (let i = 0; i < 12; i++) await op(anon).post('/password/recovery-code', { login: username, code: `wrong-${i}aaaa`, password: 'fourth-passphrase-4' }).expect(400);
    const db = appClient();
    const row = await db.platformOperator.findUniqueOrThrow({ where: { email } });
    expect(row.lockedUntil && row.lockedUntil > new Date()).toBe(true);
    await db.platformOperator.update({ where: { email }, data: { lockedUntil: null, failedLoginCount: 0 } });
    await db.$disconnect();
  });
});
