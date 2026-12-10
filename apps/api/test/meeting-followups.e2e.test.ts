import type { INestApplication } from '@nestjs/common';
import type { MeetingDetail } from '@dealflow/types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ClientWorkspaceSweep } from '../src/client-workspace/client-workspace-sweep.service';
import { api, ownerClient, registerUser, startApp, type TestUser } from './helpers';

/**
 * Meetings part 5 (ADR 0146): reminders 24 h, 1 h, 30 min and 10 min before a meeting (only the reminder of the window
 * it is in, never one twice, none for a cancelled meeting), and follow-up meetings linked both ways.
 */
describe('meetings: reminders and follow-ups', () => {
  let app: INestApplication;
  let owner: TestUser & { userId: string };
  let company: string;
  const db = ownerClient();

  const book = async (minutesAhead: number, extra: Record<string, unknown> = {}) =>
    (await api(owner)
      .post('/meeting-center', {
        title: `Call in ${minutesAhead} min`,
        meetingType: 'business',
        companyId: company,
        startAt: new Date(Date.now() + minutesAhead * 60_000).toISOString(),
        endAt: new Date(Date.now() + (minutesAhead + 30) * 60_000).toISOString(),
        timeZone: 'Asia/Kolkata',
        platform: 'EXTERNAL',
        platformName: 'Zoom',
        meetingLink: 'https://zoom.example/j/1',
        participants: [{ name: 'Priya Shah', email: 'priya@binary.example', role: 'client' }],
        ...extra,
      })
      .expect(201)).body as MeetingDetail;

  beforeAll(async () => {
    app = await startApp();
    const o = await registerUser(app, 'Frequent Research');
    owner = { ...o, userId: (await o.agent.get('/api/v1/auth/me').expect(200)).body.user.id };
    company = (await api(owner).post('/companies', { name: 'Binary Research', domain: 'binary.example' }).expect(201)).body.id;
  });

  afterAll(async () => {
    await db.$disconnect();
    await app.close();
  });

  const reminders = (meetingId: string) => db.notification.findMany({ where: { tenantId: owner.tenantId, userId: owner.userId, title: { contains: 'Call in' } }, orderBy: { createdAt: 'asc' } }).then((l) => l.filter((n) => n.eventId?.includes(meetingId)));

  it('sends only the reminder of the window the meeting is in, once, and the 10-minute one later', async () => {
    const m = await book(25);
    const sweep = app.get(ClientWorkspaceSweep);
    await sweep.reminders();
    expect((await db.clientMeeting.findUniqueOrThrow({ where: { id: m.id } })).reminded.sort()).toEqual(['1h', '24h', '30m']);
    let mine = await reminders(m.id);
    expect(mine.map((n) => n.title)).toEqual(['Meeting with Binary Research in 30 minutes: Call in 25 min']);
    expect(mine[0]!.body).toBe('Join: https://zoom.example/j/1');

    await sweep.reminders();
    expect(await reminders(m.id)).toHaveLength(1);

    await db.clientMeeting.update({ where: { id: m.id }, data: { startAt: new Date(Date.now() + 5 * 60_000) } });
    await sweep.reminders();
    mine = await reminders(m.id);
    expect(mine.map((n) => n.title).at(-1)).toBe('Meeting with Binary Research in 10 minutes: Call in 25 min');
  });

  it('reminds a day ahead, and never for a cancelled meeting', async () => {
    const tomorrow = await book(20 * 60);
    const cancelled = await book(50);
    await api(owner).post(`/meeting-center/${cancelled.id}/status`, { status: 'CANCELLED', reason: 'Client asked' }).expect(200);
    await app.get(ClientWorkspaceSweep).reminders();
    expect((await reminders(tomorrow.id)).map((n) => n.title)).toEqual(['Meeting with Binary Research tomorrow: Call in 1200 min']);
    expect(await reminders(cancelled.id)).toHaveLength(0);
  });

  it('books a follow-up linked both ways and recorded in the first meeting’s history', async () => {
    const first = await book(-120);
    await api(owner).post('/meeting-center', { title: 'x', meetingType: 'follow_up', startAt: new Date().toISOString(), endAt: new Date(Date.now() + 60_000).toISOString(), timeZone: 'UTC', platform: 'SAMPCONNECT', followUpOf: '00000000-0000-4000-8000-000000000000' }).expect(400);
    const next = await book(3 * 24 * 60, { title: 'Pilot review', meetingType: 'follow_up', followUpOf: first.id });
    expect(next.followUpOf).toMatchObject({ id: first.id, title: first.title });
    const parent = (await api(owner).get(`/meeting-center/${first.id}`).expect(200)).body as MeetingDetail;
    expect(parent.followUps.map((f) => f.title)).toEqual(['Pilot review']);
    expect(parent.history.some((h) => h.kind === 'follow_up_booked' && h.summary.includes(next.referenceNo!))).toBe(true);
  });
});
