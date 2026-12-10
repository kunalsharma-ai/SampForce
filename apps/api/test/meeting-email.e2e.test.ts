import type { INestApplication } from '@nestjs/common';
import type { MeetingDetail, MomEmailDefaults, MomEmailRow } from '@dealflow/types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type SmtpFixture, startSmtpFixture } from './fixtures/smtp-fixture';
import { api, ownerClient, registerUser, startApp, type TestUser } from './helpers';

const DAY = 86_400_000;
const at = (days: number, hour: number) => {
  const d = new Date(Date.now() + days * DAY);
  d.setUTCHours(hour, 0, 0, 0);
  return d.toISOString();
};

/** Every base64 part of a raw message, decoded, so the test can read HTML and text bodies. */
const readable = (raw: string) =>
  raw +
  raw
    .split(/\r?\n\r?\n/)
    .filter((p) => /^[A-Za-z0-9+/=\r\n]{40,}$/.test(p.trim()))
    .map((p) => Buffer.from(p.replace(/\s+/g, ''), 'base64').toString('utf8'))
    .join('\n') +
  raw.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/g, (_m, h: string) => String.fromCharCode(parseInt(h, 16)));

/**
 * Send MOM to client (ADR 0146, part 4): through a Communication Settings account over SMTP, only with the "send"
 * permission, only once the MOM is final, SENT only when the server accepted it, internal notes never sent, tracked in
 * Email Insights, failures recorded honestly and sendable again.
 */
describe('meetings: send MOM to the client', () => {
  let app: INestApplication;
  let owner: TestUser & { userId: string };
  let meeting: MeetingDetail;
  let smtp: SmtpFixture;
  let broken: SmtpFixture;
  let account: string;
  let brokenAccount: string;
  let otherAccount: string;
  const db = ownerClient();
  const login = { user: 'meetings@frequent.test', pass: 'meet-password' };

  const wizard = (name: string, address: string, port: number, access: { userId: string; permissions: string[] }[]) => ({
    provider: 'custom',
    name,
    address,
    displayName: 'Frequent Research',
    password: login.pass,
    username: login.user,
    smtp: { host: '127.0.0.1', port, security: 'none' },
    sharing: 'SHARED',
    access,
  });

  beforeAll(async () => {
    smtp = await startSmtpFixture(0, login);
    broken = await startSmtpFixture(0, login);
    app = await startApp();
    const o = await registerUser(app, 'Frequent Research');
    owner = { ...o, userId: (await o.agent.get('/api/v1/auth/me').expect(200)).body.user.id };
    const make = async (body: ReturnType<typeof wizard>) => (await api(owner).post('/communication-settings/wizard', body).expect(201)).body.account.id as string;
    account = await make(wizard('Meetings', login.user, smtp.port, [{ userId: owner.userId, permissions: ['send'] }]));
    brokenAccount = await make(wizard('Old server', 'old@frequent.test', broken.port, [{ userId: owner.userId, permissions: ['send', 'reply'] }]));
    otherAccount = await make(wizard('Not mine', 'other@frequent.test', smtp.port, []));
    await broken.close();

    const binary = (await api(owner).post('/companies', { name: 'Binary Research', domain: 'binary.example' }).expect(201)).body.id as string;
    meeting = (await api(owner)
      .post('/meeting-center', {
        title: 'Discovery call',
        meetingType: 'discovery',
        companyId: binary,
        startAt: at(-1, 5),
        endAt: at(-1, 6),
        timeZone: 'Asia/Kolkata',
        platform: 'EXTERNAL',
        platformName: 'Zoom',
        participants: [
          { name: 'Priya Shah', email: 'priya@binary.example', designation: 'Director', role: 'decision_maker' },
          { name: 'Ravi Kumar', email: 'ravi@frequent.test', role: 'internal' },
        ],
      })
      .expect(201)).body;
    await api(owner)
      .put(`/meeting-center/${meeting.id}/mom`, {
        objective: 'Understand the panel needs for India',
        decisions: ['Start with a pilot in Mumbai'],
        actions: [{ item: 'Share the proposal', owner: 'Rahul', side: 'ours', deadline: '2026-12-15', status: 'pending' }],
        internalNotes: 'SECRET-MARGIN-40',
        notes: 'raw call notes RAW-NOTES-77',
      })
      .expect(200);
  }, 60_000);

  afterAll(async () => {
    await db.$disconnect();
    await app.close();
    await smtp.close();
  });

  const base = () => `/meeting-center/${meeting.id}/mom`;
  const body = (over: Record<string, unknown> = {}) => ({
    accountId: account,
    to: ['Priya@Binary.example'],
    cc: ['ravi@frequent.test'],
    bcc: [],
    subject: 'Minutes of Meeting | Binary Research | test',
    message: 'Dear Priya,\nPlease find the minutes below.',
    ...over,
  });

  it('suggests recipients, subject and message, and only accounts with the send permission', async () => {
    const d = (await api(owner).get(`${base()}/email-defaults`).expect(200)).body as MomEmailDefaults;
    expect(d.accounts.map((a) => a.name).sort()).toEqual(['Meetings', 'Old server']);
    expect(d.to).toEqual(['priya@binary.example']);
    expect(d.cc).toEqual(['ravi@frequent.test']);
    expect(d.subject).toMatch(/^Minutes of Meeting \| Binary Research \| \d{1,2} \w+ 20\d\d$/);
    expect(d.message).toContain('Dear Priya,');
    expect(d.blocked).toBe('Make the MOM final before sending it to the client.');
  });

  it('refuses to send a draft MOM or from an account without the send permission, but keeps drafts', async () => {
    const notFinal = await api(owner).post(`${base()}/emails`, body({ send: true })).expect(409);
    expect(notFinal.body.error.code).toBe('MOM_NOT_FINAL');
    expect(await db.meetingEmail.count({ where: { meetingId: meeting.id } })).toBe(0);
    const noPerm = await api(owner).post(`${base()}/emails`, body({ accountId: otherAccount })).expect(403);
    expect(noPerm.body.error.code).toBe('NO_SEND_PERMISSION');
    await api(owner).post(`${base()}/emails`, body({ to: [] })).expect(400);
    const draft = (await api(owner).post(`${base()}/emails`, body()).expect(201)).body as MomEmailRow;
    expect(draft).toMatchObject({ status: 'DRAFT', to: ['priya@binary.example'], sentAt: null, canSend: true });
    await api(owner).del(`${base()}/emails/${draft.id}`).expect(204);
  });

  it('sends the client version through SMTP with the PDF, marks it sent only on acceptance, and tracks it', async () => {
    await api(owner).post(`${base()}/final`).expect(200);
    const draft = (await api(owner).post(`${base()}/emails`, body({ bcc: ['boss@frequent.test'] })).expect(201)).body as MomEmailRow;
    const sent = (await api(owner).post(`${base()}/emails/${draft.id}/send`).expect(200)).body as MomEmailRow;
    expect(sent).toMatchObject({ status: 'SENT', from: login.user, error: null, canSend: false });
    expect(sent.accepted.sort()).toEqual(['boss@frequent.test', 'priya@binary.example', 'ravi@frequent.test']);
    expect(sent.serverResponse).toMatch(/^250/);
    expect(sent.sentAt).toBeTruthy();

    expect(smtp.logins).toContain(login.user);
    const mail = smtp.messages.at(-1)!;
    expect(mail.subject).toBe('Minutes of Meeting | Binary Research | test');
    expect(mail.to.sort()).toEqual(['boss@frequent.test', 'priya@binary.example', 'ravi@frequent.test']);
    expect(mail.raw).not.toMatch(/^Bcc:/im);
    expect(mail.raw).toMatch(/application\/pdf/);
    expect(mail.raw).toMatch(/MOM-MTG-[\w-]+-Binary-Research\.pdf/);
    const text = readable(mail.raw);
    expect(text).toContain('Please find the minutes below.');
    expect(text).toContain('Start with a pilot in Mumbai');
    expect(text).not.toContain('SECRET-MARGIN-40');
    expect(text).not.toContain('RAW-NOTES-77');
    expect(text).not.toContain('Internal only');

    // Sending twice sends once.
    expect((await api(owner).post(`${base()}/emails/${draft.id}/send`).expect(409)).body.error.code).toBe('EMAIL_SENT');
    await api(owner).put(`${base()}/emails/${draft.id}`, body()).expect(409);
    await api(owner).del(`${base()}/emails/${draft.id}`).expect(409);
    expect(smtp.messages.filter((m) => m.subject === 'Minutes of Meeting | Binary Research | test')).toHaveLength(1);

    // Email Insights: one tracked email per outside recipient, source MEETING (colleagues skipped by default).
    const tracked = await db.trackedEmail.findMany({ where: { tenantId: owner.tenantId, source: 'MEETING' } });
    expect(tracked.map((t) => t.toAddress)).toEqual(['priya@binary.example']);
    expect(tracked[0]!.deliveryEvidence).toBe('smtp_accepted');

    const history = (await api(owner).get(`/meeting-center/${meeting.id}`).expect(200)).body as MeetingDetail;
    expect(history.history.some((h) => h.summary.startsWith('MOM emailed to priya@binary.example'))).toBe(true);
    const list = (await api(owner).get(`${base()}/emails`).expect(200)).body as MomEmailRow[];
    expect(list[0]).toMatchObject({ id: draft.id, status: 'SENT', account: { name: 'Meetings' } });
  });

  it('records a failure honestly when the SMTP server cannot be reached, and lets the person try again', async () => {
    const failed = (await api(owner).post(`${base()}/emails`, body({ accountId: brokenAccount, send: true })).expect(201)).body as MomEmailRow;
    expect(failed.status).toBe('FAILED');
    expect(failed.sentAt).toBeNull();
    expect(failed.error).toMatch(/outgoing mail server/i);
    expect(failed.canSend).toBe(true);
    const history = (await api(owner).get(`/meeting-center/${meeting.id}`).expect(200)).body as MeetingDetail;
    expect(history.history.some((h) => h.summary.includes('failed'))).toBe(true);
    const t = await db.trackedEmail.findFirst({ where: { tenantId: owner.tenantId, source: 'MEETING', subject: failed.subject, delivery: 'FAILED' } });
    expect(t).toBeTruthy();
    // Switch to the working account and send again.
    const again = (await api(owner).put(`${base()}/emails/${failed.id}`, body({ send: true, subject: 'Second try' })).expect(200)).body as MomEmailRow;
    expect(again).toMatchObject({ status: 'SENT', error: null, subject: 'Second try' });
    expect(smtp.messages.at(-1)!.subject).toBe('Second try');
  });
});
