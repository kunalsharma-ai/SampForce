import { createHmac } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { MeetingCalendarView, MeetingCenterRow, MeetingDetail, MeetingSyncLogRow, MeetingSyncResult } from '@dealflow/types';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SampConnectCalendar } from '../src/client-workspace/sampconnect-calendar.service';
import { SAMPCONNECT_KEY, SAMPCONNECT_SECRET, type SampConnectCalendarFixture, startSampConnectCalendar } from './fixtures/sampconnect-calendar-fixture';
import { api, ownerClient, registerUser, startApp, type TestUser, workspacePerson } from './helpers';

const DAY = 86_400_000;
const at = (days: number, hour: number) => {
  const d = new Date(Date.now() + days * DAY);
  d.setUTCHours(hour, 0, 0, 0);
  return d.toISOString();
};
const sign = (raw: string) => {
  const t = Math.floor(Date.now() / 1000);
  return `t=${t},v1=${createHmac('sha256', SAMPCONNECT_SECRET).update(`${t}.${raw}`).digest('hex')}`;
};

/**
 * SampConnect calendar two-way sync, contract v2 (ADR 0146): meetings made in SampConnect become SampForce meetings,
 * changes are matched by SampConnect's own event id, repeats, late revisions and SampForce's own changes coming back
 * are ignored (no loops), and every step is in the sync log. Runs against the SampConnect stand-in.
 */
describe('meetings: SampConnect two-way sync', () => {
  let app: INestApplication;
  let owner: TestUser & { userId: string };
  let executive: TestUser & { userId: string };
  let sc: SampConnectCalendarFixture;
  let connectionId = '';
  let binaryId = '';
  let taken: MeetingCenterRow;
  const db = ownerClient();
  const hook = (body: object) => {
    const raw = JSON.stringify(body);
    return request(app.getHttpServer())
      .post(`/api/v1/hooks/sampconnect-calendar/${connectionId}`)
      .set('content-type', 'application/json')
      .set('x-sampforce-signature', sign(raw))
      .send(raw);
  };
  const log = async (q = '') => (await api(owner).get(`/meeting-center/sync-log${q}`).expect(200)).body as MeetingSyncLogRow[];

  beforeAll(async () => {
    app = await startApp();
    sc = await startSampConnectCalendar();
    const o = await registerUser(app, 'Frequent Research');
    owner = { ...o, userId: (await o.agent.get('/api/v1/auth/me').expect(200)).body.user.id };
    await db.subscription.update({ where: { tenantId: owner.tenantId }, data: { maxManagerWorkspaces: 3, maxExecutiveWorkspaces: 3 } });
    const e = await workspacePerson(app, owner, 'EXECUTIVE', 'Arun Executive');
    executive = { ...e, userId: (await e.agent.get('/api/v1/auth/me').expect(200)).body.user.id };
    binaryId = (await api(owner).post('/companies', { name: 'Binary Research', domain: 'binary.example', ownerId: owner.userId }).expect(201)).body.id;
    await api(owner).post('/contacts', { firstName: 'Priya', lastName: 'Shah', email: 'priya@binary.example', companyId: binaryId }).expect(201);
    connectionId = (await api(owner).post('/org-integrations', { key: 'sampconnect_calendar', label: 'SampConnect', values: { base_url: sc.url, api_key: SAMPCONNECT_KEY, webhook_secret: SAMPCONNECT_SECRET } }).expect(201)).body.id;
  });

  afterAll(async () => {
    await sc.close();
    await db.$disconnect();
    await app.close();
  });

  it('takes in a meeting made in SampConnect once, under the matching company and with the team', async () => {
    const start = at(4, 6);
    const end = at(4, 7);
    sc.busy.push({ id: 'evt_sc_1', start, end, title: 'Panel review' });
    const created = {
      id: 'dlv_c1',
      event: 'calendar.event.created',
      data: {
        eventId: 'evt_sc_1',
        title: 'Panel review',
        start,
        end,
        timeZone: 'Asia/Kolkata',
        status: 'confirmed',
        joinUrl: 'https://connect.example.com/room/xyz',
        attendees: [
          { name: 'Priya Shah', email: 'Priya@Binary.example' },
          { name: 'Me', email: owner.email },
        ],
        revision: 1,
      },
    };
    await hook(created).expect(200);
    // The same delivery again (SampConnect retrying), and the same event in a new delivery: still one meeting.
    await hook(created).expect(200);
    await hook({ ...created, id: 'dlv_c2' }).expect(200);
    expect(await db.clientMeeting.count({ where: { tenantId: owner.tenantId, externalEventId: 'evt_sc_1' } })).toBe(1);

    const rows = (await api(owner).get('/meeting-center?scope=upcoming').expect(200)).body as MeetingCenterRow[];
    taken = rows.find((r) => r.title === 'Panel review')!;
    expect(taken).toMatchObject({ origin: 'SAMPCONNECT', status: 'SCHEDULED', meetingLink: 'https://connect.example.com/room/xyz', company: { id: binaryId } });
    expect(taken.referenceNo).toMatch(/^MTG-\d{5}$/);
    expect(taken.owner?.id).toBe(owner.userId);
    expect(taken.participants.find((p) => p.email === 'priya@binary.example')).toMatchObject({ role: 'client' });
    expect(taken.participants.find((p) => p.email === owner.email.toLowerCase())).toMatchObject({ role: 'internal' });

    // It counts as a meeting, so the same event is not shown twice as a SampConnect busy time.
    const view = (await api(owner).get(`/meeting-center/calendar?from=${encodeURIComponent(at(3, 0))}&to=${encodeURIComponent(at(6, 0))}`).expect(200)).body as MeetingCalendarView;
    expect(view.meetings.some((m) => m.id === taken.id)).toBe(true);
    expect(view.busy.some((b) => b.title === 'Panel review')).toBe(false);

    const entries = await log();
    expect(entries.filter((r) => r.action === 'calendar.event.created').map((r) => r.status).sort()).toEqual(['OK', 'SKIPPED']);
    expect(entries.find((r) => r.status === 'OK')).toMatchObject({ direction: 'IN', referenceNo: taken.referenceNo });
  });

  it('follows changes by SampConnect event id and ignores late revisions and its own changes coming back', async () => {
    const moved = at(4, 9);
    await hook({ id: 'dlv_u1', event: 'calendar.event.updated', data: { eventId: 'evt_sc_1', start: moved, end: at(4, 10), revision: 3 } }).expect(200);
    let m = (await api(owner).get(`/meeting-center/${taken.id}`).expect(200)).body as MeetingDetail;
    expect(m.startAt).toBe(moved);
    expect(m.history.some((h) => h.source === 'sampconnect' && /Moved in SampConnect/.test(h.summary))).toBe(true);

    // Revision 2 arrives after 3: ignored.
    await hook({ id: 'dlv_u2', event: 'calendar.event.updated', data: { eventId: 'evt_sc_1', start: at(4, 6), end: at(4, 7), revision: 2 } }).expect(200);
    m = (await api(owner).get(`/meeting-center/${taken.id}`).expect(200)).body as MeetingDetail;
    expect(m.startAt).toBe(moved);

    // Moved in SampForce: sent with SampConnect's id and SampForce's revision.
    await api(owner).post(`/meeting-center/${taken.id}/reschedule`, { startAt: at(5, 6), endAt: at(5, 7), reason: 'Team clash' }).expect(200);
    await app.get(SampConnectCalendar).send(owner.tenantId, taken.id);
    const sent = sc.events.get(taken.id)!;
    expect(sent.id).toBe('evt_sc_1');
    expect(sent.body).toMatchObject({ eventId: 'evt_sc_1', start: at(5, 6) });
    const revision = sent.body.revision as number;
    expect(revision).toBeGreaterThan(0);

    // SampConnect reports that very change back: an echo, not applied again (no loop, no second bell or email).
    const before = await db.clientMeetingEvent.count({ where: { meetingId: taken.id } });
    await hook({ id: 'dlv_u3', event: 'calendar.event.updated', data: { eventId: 'evt_sc_1', sampforceId: taken.id, start: at(5, 6), end: at(5, 7), sampforceRevision: revision, revision: 4 } }).expect(200);
    await hook({ id: 'dlv_u4', event: 'calendar.event.updated', data: { eventId: 'evt_sc_1', start: at(5, 8), end: at(5, 9), changedBy: 'sampforce', revision: 5 } }).expect(200);
    expect(await db.clientMeetingEvent.count({ where: { meetingId: taken.id } })).toBe(before);
    m = (await api(owner).get(`/meeting-center/${taken.id}`).expect(200)).body as MeetingDetail;
    expect(m.startAt).toBe(at(5, 6));

    const skipped = await log(`?meetingId=${taken.id}&status=SKIPPED`);
    expect(skipped.map((r) => r.message)).toEqual(expect.arrayContaining(['Older revision 2 (already at 3)', "SampForce's own change coming back"]));
    expect((await log(`?meetingId=${taken.id}`)).some((r) => r.direction === 'OUT' && r.action === 'update' && r.status === 'OK')).toBe(true);
  });

  it('logs a failed send, retries it with Sync now, and keeps the log to the meetings a person sees', async () => {
    await api(owner).patch(`/meeting-center/${taken.id}`, { title: 'Panel review (final)' }).expect(200);
    // Let the send the edit started finish, then make the next one fail.
    await app.get(SampConnectCalendar).send(owner.tenantId, taken.id);
    await db.clientMeeting.update({ where: { id: taken.id }, data: { syncState: 'PENDING' } });
    sc.fail(1);
    expect(await app.get(SampConnectCalendar).send(owner.tenantId, taken.id)).toBe(false);
    const failed = await log('?status=FAILED');
    expect(failed[0]).toMatchObject({ meetingId: taken.id, direction: 'OUT', action: 'update' });
    expect(failed[0]!.message).toMatch(/try 1 of 8/);
    expect(((await api(owner).get(`/meeting-center/${taken.id}`).expect(200)).body as MeetingDetail).sync.state).toBe('FAILED');

    const res = (await api(owner).post('/meeting-center/sync', {}).expect(200)).body as MeetingSyncResult;
    expect(res).toMatchObject({ connected: true, sent: 1, failed: 0 });
    expect(sc.events.get(taken.id)!.body.title).toBe('Panel review (final) (Binary Research)');

    // The executive is not in this meeting, so its log rows are not theirs to see.
    const theirs = (await api(executive).get('/meeting-center/sync-log').expect(200)).body as MeetingSyncLogRow[];
    expect(theirs.some((r) => r.meetingId === taken.id)).toBe(false);
    await api(executive).get(`/meeting-center/sync-log?meetingId=${taken.id}`).expect(404);
  });

  it('cancels the meeting when SampConnect deletes the event, and refuses a body it cannot read', async () => {
    await hook({ id: 'dlv_d1', event: 'calendar.event.deleted', data: { eventId: 'evt_sc_1' } }).expect(200);
    const m = (await api(owner).get(`/meeting-center/${taken.id}`).expect(200)).body as MeetingDetail;
    expect(m.status).toBe('CANCELLED');
    await hook({ id: 'dlv_bad', event: 'calendar.event.created', data: { title: 'No id' } }).expect(400);
    await hook({ id: 'dlv_bad2', event: 'calendar.event.updated', data: { start: at(5, 6) } }).expect(400);
    // An event SampForce does not know is accepted, so SampConnect does not retry it forever.
    await hook({ id: 'dlv_x', event: 'calendar.something.new', data: {} }).expect(200);
  });
});
