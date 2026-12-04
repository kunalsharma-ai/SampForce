import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { defaultMobileConfig, type MobileAppConfig, type MobileConfigCenter, type MobileConfigResponse, mobileConfigFingerprint } from '@dealflow/types';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ownerClient } from './helpers';
const prisma = ownerClient();
import { api, asTenant, registerUser, startApp, type TestUser, workspacePerson } from './helpers';

/**
 * Super Workspace control of the phone app (ADR 0122): appearance, sounds, welcome, sign-in rules, quick actions,
 * the Attendance / Approvals / Help modules enforced by the API, live sync and Remember me.
 */
describe('mobile control (ADR 0122)', () => {
  let app: INestApplication;
  let owner: TestUser;
  let member: TestUser & { userId: string };
  const http = () => request(app.getHttpServer());
  const signIn = (u: { email: string; password: string }, extra: Record<string, unknown> = {}) =>
    http()
      .post('/api/v1/mobile/auth/login')
      .send({ email: u.email, password: u.password, device: { platform: 'IOS', installId: `ctl-${randomUUID().slice(0, 8)}`, model: 'iPhone 18', osVersion: '20', appVersion: '2.0.0' }, ...extra });
  const phone = (token: string) => ({
    get: (url: string) => http().get(`/api/v1${url}`).set('authorization', `Bearer ${token}`),
    post: (url: string, body?: object) => http().post(`/api/v1${url}`).set('authorization', `Bearer ${token}`).send(body ?? {}),
  });
  const copy = (c: MobileAppConfig) => JSON.parse(JSON.stringify(c)) as MobileAppConfig;
  const publish = async (c: MobileAppConfig) => {
    await api(owner).put('/mobile-config/draft', c).expect(200);
    return (await api(owner).post('/mobile-config/publish', {}).expect(200)).body as MobileConfigCenter;
  };
  let memberToken = '';

  beforeAll(async () => {
    app = await startApp();
    // Listening for real: the live request stays open while other requests publish.
    await app.listen(0, '127.0.0.1');
    owner = await registerUser(app, 'Control Org');
    member = await workspacePerson(app, owner, 'EXECUTIVE', 'Control Exec');
    await asTenant(owner.tenantId, (tx) => tx.mobileAccess.create({ data: { tenantId: owner.tenantId, status: 'APPROVED', decisionStatus: 'APPROVED', decidedAt: new Date(), activatedAt: new Date(), activatedById: null } }));
    memberToken = (await signIn(member).expect(200)).body.accessToken;
  });
  afterAll(async () => {
    await app.close();
  });

  it('fills the new sections with defaults and sends them to the phone, with a fingerprint', async () => {
    const d = defaultMobileConfig();
    expect(d.appearance).toMatchObject({ defaultMode: 'system', defaultPalette: 'brand', personalChoice: true, motion: 'full' });
    expect(d.sounds.categories.approval).toEqual({ enabled: true, sound: 'sparkle', vibrate: true });
    expect(d.security).toMatchObject({ rememberMe: true, rememberDays: 30, sessionHours: 12 });
    const r = (await phone(memberToken).get('/mobile/config').expect(200)).body as MobileConfigResponse;
    expect(r.config?.modules.map((m) => m.key)).toEqual(expect.arrayContaining(['attendance', 'approvals', 'help']));
    expect(r.config?.quickActions).toEqual(['add_company', 'add_follow_up', 'check_in', 'add_contact']);
    expect(r.config?.welcome.onboarding.slides.length).toBe(3);
    expect(r.fingerprint).toBe(mobileConfigFingerprint(r.config!));
  });

  it('keeps an older saved configuration readable: the sections it lacks get their defaults', async () => {
    const old = copy(defaultMobileConfig()) as Partial<MobileAppConfig>;
    delete old.appearance;
    delete old.sounds;
    delete old.welcome;
    delete old.security;
    delete old.quickActions;
    const saved = (await api(owner).put('/mobile-config/draft', old).expect(200)).body as MobileConfigCenter;
    expect(saved.draft.appearance.palettes.length).toBe(7);
    expect(saved.draft.security.rememberDays).toBe(30);
  });

  it('validates the new sections and keeps the defaults among the allowed choices', async () => {
    const bad = copy(defaultMobileConfig());
    bad.security.rememberDays = 365;
    expect((await api(owner).put('/mobile-config/draft', bad).expect(400)).body.error.code).toBe('VALIDATION_FAILED');
    const noPalettes = copy(defaultMobileConfig());
    noPalettes.appearance.palettes = [];
    await api(owner).put('/mobile-config/draft', noPalettes).expect(400);
    const mismatch = copy(defaultMobileConfig());
    mismatch.appearance = { ...mismatch.appearance, palettes: ['ocean', 'forest'], defaultPalette: 'ember', modes: ['dark'], defaultMode: 'light' };
    const saved = (await api(owner).put('/mobile-config/draft', mismatch).expect(200)).body as MobileConfigCenter;
    expect(saved.draft.appearance).toMatchObject({ defaultPalette: 'ocean', defaultMode: 'dark', modes: ['dark'] });
  });

  it('publishes appearance, sounds, banner and quick actions to the phone, narrowed to what the person may use', async () => {
    const c = copy(defaultMobileConfig());
    c.appearance = { modes: ['light', 'dark'], palettes: ['ember', 'aurora'], defaultMode: 'dark', defaultPalette: 'ember', personalChoice: false, motion: 'reduced' };
    c.sounds.categories.message = { enabled: false, sound: 'none', vibrate: false };
    c.welcome.banner = { enabled: true, text: 'Quarter close: log every RFQ today', tone: 'warning', module: 'deals' };
    c.welcome.message = 'Ready to make today productive?';
    // Executives may not create companies: the "Add company" quick action goes away for them.
    c.modules.companies.levels.EXECUTIVE = { view: true, create: false, edit: true, delete: false };
    c.modules.deals.levels.EXECUTIVE = { view: false, create: false, edit: false, delete: false };
    await publish(c);
    const r = (await phone(memberToken).get('/mobile/config').expect(200)).body as MobileConfigResponse;
    expect(r.config?.appearance).toMatchObject({ palettes: ['ember', 'aurora'], defaultPalette: 'ember', personalChoice: false, motion: 'reduced' });
    expect(r.config?.sounds.categories.message).toEqual({ enabled: false, sound: 'none', vibrate: false });
    expect(r.config?.welcome.message).toBe('Ready to make today productive?');
    // The banner keeps its text but cannot open a module the person does not have.
    expect(r.config?.welcome.banner).toMatchObject({ enabled: true, tone: 'warning', module: null });
    expect(r.config?.quickActions).not.toContain('add_company');
  });

  it('refuses Attendance, Approvals and Help on the phone once they are switched off, and leaves the web alone', async () => {
    await phone(memberToken).get('/availability/me').expect(200);
    await phone(memberToken).get('/team-approvals').expect(200);
    await phone(memberToken).get('/help').expect((res) => expect([200, 404]).toContain(res.status));
    const c = copy((await api(owner).get('/mobile-config').expect(200)).body.draft as MobileAppConfig);
    c.modules.attendance.enabled = false;
    c.modules.approvals.levels.EXECUTIVE = { view: false, create: false, edit: false, delete: false };
    c.modules.help.enabled = false;
    await publish(c);
    for (const url of ['/availability/me', '/team-approvals', '/support/tickets']) {
      const res = await phone(memberToken).get(url).expect(403);
      expect(res.body.error.code).toBe('MOBILE_MODULE_OFF');
    }
    expect((await phone(memberToken).post('/availability/check-in').expect(403)).body.error.code).toBe('MOBILE_MODULE_OFF');
    // The same person in the browser is not affected by the phone's configuration.
    await api(member).get('/availability/me').expect(200);
    await api(member).get('/team-approvals').expect(200);
  });

  it('live sync answers as soon as a change is published, and says unchanged when nothing changed', async () => {
    const first = (await phone(memberToken).get('/mobile/config').expect(200)).body as MobileConfigResponse;
    const idle = (await phone(memberToken).get(`/mobile/config/live?fingerprint=${first.fingerprint}&wait=1`).expect(200)).body as MobileConfigResponse;
    expect(idle).toMatchObject({ unchanged: true, config: null, fingerprint: first.fingerprint });

    const started = Date.now();
    const c = copy((await api(owner).get('/mobile-config').expect(200)).body.draft as MobileAppConfig);
    c.modules.attendance.enabled = true;
    const waiting = phone(memberToken).get(`/mobile/config/live?fingerprint=${first.fingerprint}&wait=20`).then((r) => r);
    await new Promise((r) => setTimeout(r, 300));
    await publish(c);
    const res = await waiting;
    expect(res.status).toBe(200);
    const changed = res.body as MobileConfigResponse;
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(changed.unchanged).toBe(false);
    expect(changed.fingerprint).not.toBe(first.fingerprint);
    expect(changed.config?.modules.map((m) => m.key)).toContain('attendance');
    // A phone without a fingerprint gets the configuration at once.
    expect(((await phone(memberToken).get('/mobile/config/live?wait=5').expect(200)).body as MobileConfigResponse).unchanged).toBe(false);
  });

  it('live sync stops with the block reason when the Super Workspace switches phones off', async () => {
    const fp = ((await phone(memberToken).get('/mobile/config').expect(200)).body as MobileConfigResponse).fingerprint;
    await asTenant(owner.tenantId, (tx) => tx.mobileAccess.update({ where: { tenantId: owner.tenantId }, data: { activatedAt: null } }));
    const res = await phone(memberToken).get(`/mobile/config/live?fingerprint=${fp}&wait=2`).expect(403);
    expect(res.body.error.code).toBe('MOBILE_ACCESS_BLOCKED');
    await asTenant(owner.tenantId, (tx) => tx.mobileAccess.update({ where: { tenantId: owner.tenantId }, data: { activatedAt: new Date() } }));
  });

  it('Remember me: a remembered phone stays signed in for the remember period, any other for the short session', async () => {
    const c = copy((await api(owner).get('/mobile-config').expect(200)).body.draft as MobileAppConfig);
    c.security = { ...c.security, rememberMe: true, rememberDays: 7, sessionHours: 2 };
    await publish(c);
    const ends = async (remember: boolean | undefined) => {
      const body = (await signIn(member, remember === undefined ? {} : { remember }).expect(200)).body;
      const s = await prisma.session.findFirst({ where: { deviceId: body.deviceId, revokedAt: null } });
      return (s!.expiresAt.getTime() - Date.now()) / 3_600_000;
    };
    expect(await ends(true)).toBeCloseTo(7 * 24, 0);
    expect(await ends(false)).toBeCloseTo(2, 0);
    // Older apps send nothing and are remembered, as before.
    expect(await ends(undefined)).toBeCloseTo(7 * 24, 0);

    // Remember me switched off by the organisation: every phone gets the short session.
    c.security.rememberMe = false;
    await publish(c);
    expect(await ends(true)).toBeCloseTo(2, 0);

    // A refresh keeps the end date: the session is never stretched.
    const body = (await signIn(member, { remember: false }).expect(200)).body;
    const before = await prisma.session.findFirst({ where: { deviceId: body.deviceId, revokedAt: null } });
    const refreshed = (await http().post('/api/v1/mobile/auth/refresh').send({ refreshToken: body.refreshToken }).expect(200)).body;
    const after = await prisma.session.findFirst({ where: { deviceId: refreshed.deviceId, revokedAt: null } });
    expect(after!.expiresAt.getTime()).toBe(before!.expiresAt.getTime());
  });
});
