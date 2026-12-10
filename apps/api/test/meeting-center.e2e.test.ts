import type { INestApplication } from '@nestjs/common';
import type { ClientCredentials, ClientMeetingRow, MeetingCalendarView, MeetingCenterRow, MeetingConflict, MeetingDetail, MeetingOverview } from '@dealflow/types';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SampConnectCalendar } from '../src/client-workspace/sampconnect-calendar.service';
import { SAMPCONNECT_KEY, SAMPCONNECT_SECRET, type SampConnectCalendarFixture, startSampConnectCalendar } from './fixtures/sampconnect-calendar-fixture';
import { api, ORIGIN, ownerClient, registerUser, startApp, type TestUser, workspacePerson } from './helpers';

const DAY = 86_400_000;
const at = (days: number, hour: number) => {
  const d = new Date(Date.now() + days * DAY);
  d.setUTCHours(hour, 0, 0, 0);
  return d.toISOString();
};

/**
 * Meetings (ADR 0146): one meeting record for the Meetings calendar, the Client Workspace and SampConnect. Meetings are
 * made with a company and its people, shown on the calendar with clashes, moved with their history kept, closed, and
 * sent to SampConnect (stand-in) without internal notes; a client's booking shows in Meetings under their company.
 */
describe('meetings', () => {
  let app: INestApplication;
  let owner: TestUser & { userId: string };
  let executive: TestUser & { userId: string; workspaceId: string };
  let sc: SampConnectCalendarFixture;
  let binaryId: string;
  let priyaId: string;
  let creds: ClientCredentials;
  let meeting: MeetingDetail;
  const db = ownerClient();

  beforeAll(async () => {
    app = await startApp();
    sc = await startSampConnectCalendar();
    const o = await registerUser(app, 'Frequent Research');
    owner = { ...o, userId: (await o.agent.get('/api/v1/auth/me').expect(200)).body.user.id };
    await db.subscription.update({ where: { tenantId: owner.tenantId }, data: { maxManagerWorkspaces: 3, maxExecutiveWorkspaces: 3 } });
    executive = await workspacePerson(app, owner, 'EXECUTIVE', 'Arun Executive');
    binaryId = (await api(owner).post('/companies', { name: 'Binary Research', domain: 'binary.example', ownerId: owner.userId }).expect(201)).body.id;
    priyaId = (await api(owner).post('/contacts', { firstName: 'Priya', lastName: 'Shah', email: 'priya@binary.example', jobTitle: 'Director', companyId: binaryId }).expect(201)).body.id;
    creds = (await api(owner).post('/client-workspace-admin/accounts', { companyName: 'Binary Research', contactName: 'Priya Shah', email: 'priya@binary.example', companyId: binaryId }).expect(201)).body;
  });

  afterAll(async () => {
    await sc.close();
    await db.$disconnect();
    await app.close();
  });

  it('schedules a meeting with a company, its employee and a new person saved as an employee', async () => {
    const res = await api(owner)
      .post('/meeting-center', {
        title: 'Discovery call',
        meetingType: 'discovery',
        companyId: binaryId,
        accountId: creds.account.id,
        startAt: at(3, 5),
        endAt: at(3, 6),
        timeZone: 'Asia/Kolkata',
        agenda: 'Panel reach in India\nTimelines',
        internalNotes: 'They are price sensitive',
        platform: 'EXTERNAL',
        platformName: 'Zoom',
        meetingLink: 'https://zoom.example/j/1',
        teamUserIds: [executive.userId],
        participants: [
          { name: 'Priya Shah', email: 'priya@binary.example', designation: 'Director', role: 'decision_maker', contactId: priyaId },
          { name: 'Rahul Mehta', email: 'Rahul@Binary.example', designation: 'Manager', role: 'client' },
        ],
      })
      .expect(201);
    meeting = res.body;
    expect(meeting).toMatchObject({ title: 'Discovery call', status: 'SCHEDULED', origin: 'MEETINGS', meetingType: 'discovery', company: { id: binaryId, name: 'Binary Research' }, client: { id: creds.account.id }, platform: 'EXTERNAL', platformName: 'Zoom', canEdit: true });
    expect(meeting.referenceNo).toMatch(/^MTG-\d{5}$/);
    expect(meeting.team.map((t) => t.id).sort()).toEqual([owner.userId, executive.userId].sort());
    expect(meeting.participants).toHaveLength(2);
    const rahul = meeting.participants.find((p) => p.name === 'Rahul Mehta')!;
    expect(rahul.email).toBe('rahul@binary.example');
    expect(rahul.contactId).toBeTruthy();
    const saved = await db.contact.findUniqueOrThrow({ where: { id: rahul.contactId! } });
    expect(saved).toMatchObject({ companyId: binaryId, firstName: 'Rahul', lastName: 'Mehta', jobTitle: 'Manager' });
    expect(meeting.history[0]).toMatchObject({ kind: 'created', source: 'meetings' });
    // The team member is told in the bell.
    const bell = await db.notification.findFirst({ where: { tenantId: owner.tenantId, userId: executive.userId, type: 'meeting.scheduled' } });
    expect(bell?.link).toBe(`/app/meetings/${meeting.id}`);
  });

  it('refuses a meeting that ends before it starts, an unknown company, and a client login of another company', async () => {
    const base = { title: 'X', meetingType: 'other', startAt: at(4, 6), endAt: at(4, 5), timeZone: 'Asia/Kolkata', platform: 'EXTERNAL' };
    await api(owner).post('/meeting-center', base).expect(400);
    await api(owner).post('/meeting-center', { ...base, endAt: at(4, 7), timeZone: 'Mars/Base' }).expect(400);
    await api(owner).post('/meeting-center', { ...base, endAt: at(4, 7), companyId: '00000000-0000-4000-8000-000000000000' }).expect(404);
    const other = (await api(owner).post('/companies', { name: 'Zeta Panels', ownerId: owner.userId }).expect(201)).body.id;
    await api(owner).post('/meeting-center', { ...base, endAt: at(4, 7), companyId: other, accountId: creds.account.id }).expect(400);
  });

  it('shows several meetings on the same day, with the clash warned about', async () => {
    const conflicts = (await api(owner).post('/meeting-center/conflicts', { startAt: at(3, 5), endAt: at(3, 6), teamUserIds: [] }).expect(200)).body as MeetingConflict[];
    expect(conflicts.map((c) => c.id)).toContain(meeting.id);
    // A second and third meeting that day: allowed, the clash is only a warning.
    for (const [h, title] of [
      [5, 'Overlapping review'],
      [10, 'Commercial discussion'],
    ] as const) {
      await api(owner).post('/meeting-center', { title, meetingType: 'review', companyId: binaryId, startAt: at(3, h), endAt: at(3, h + 1), timeZone: 'Asia/Kolkata', platform: 'EXTERNAL' }).expect(201);
    }
    const view = (await api(owner).get(`/meeting-center/calendar?from=${encodeURIComponent(at(3, 0))}&to=${encodeURIComponent(at(4, 0))}`).expect(200)).body as MeetingCalendarView;
    expect(view.meetings.map((m) => m.title)).toEqual(['Discovery call', 'Overlapping review', 'Commercial discussion']);
    // Search by company name finds its meetings.
    const found = (await api(owner).get('/meeting-center?q=binary&scope=upcoming').expect(200)).body as MeetingCenterRow[];
    expect(found).toHaveLength(3);
    const overview = (await api(owner).get('/meeting-center/overview').expect(200)).body as MeetingOverview;
    expect(overview.counts.upcoming).toBe(3);
    expect(overview.next[0]!.id).toBe(meeting.id);
  });

  it('keeps meetings to the people in them: an executive sees only the meetings they are in', async () => {
    const mine = (await api(executive).get('/meeting-center?scope=upcoming').expect(200)).body as MeetingCenterRow[];
    expect(mine.map((m) => m.id)).toEqual([meeting.id]);
    const others = (await api(owner).get('/meeting-center?q=Commercial').expect(200)).body as MeetingCenterRow[];
    await api(executive).get(`/meeting-center/${others[0]!.id}`).expect(404);
  });

  it('moves a meeting and keeps the old time in its history; the client sees it without internal notes', async () => {
    const moved = (await api(owner).post(`/meeting-center/${meeting.id}/reschedule`, { startAt: at(5, 6), endAt: at(5, 7), reason: 'Client asked' }).expect(200)).body as MeetingDetail;
    expect(moved.status).toBe('RESCHEDULED');
    expect(moved.history[0]).toMatchObject({ kind: 'rescheduled' });
    expect((moved.history[0]!.detail as { from: { startAt: string } }).from.startAt).toBe(at(3, 5));
    // The client portal shows the same meeting record, never the internal notes.
    const agent = request.agent(app.getHttpServer());
    await agent.post('/api/v1/client-workspace/login').set('origin', ORIGIN).send({ username: creds.username, password: creds.password }).expect(204);
    const portal = (await agent.get('/api/v1/client-workspace/meetings').expect(200)).body as ClientMeetingRow[];
    expect(portal.map((m) => m.id)).toContain(meeting.id);
    expect(JSON.stringify(portal)).not.toContain('price sensitive');
  });

  it('sends meetings to SampConnect with their people, and never the internal notes', async () => {
    await api(owner).post('/org-integrations', { key: 'sampconnect_calendar', label: 'SampConnect', values: { base_url: sc.url, api_key: SAMPCONNECT_KEY, webhook_secret: SAMPCONNECT_SECRET } }).expect(201);
    const made = (await api(owner)
      .post('/meeting-center', {
        title: 'Requirement gathering',
        meetingType: 'requirements',
        companyId: binaryId,
        startAt: at(6, 8),
        endAt: at(6, 9),
        timeZone: 'Asia/Kolkata',
        platform: 'SAMPCONNECT',
        internalNotes: 'Secret pricing floor',
        participants: [{ name: 'Priya Shah', email: 'priya@binary.example', role: 'decision_maker', contactId: priyaId }],
      })
      .expect(201)).body as MeetingDetail;
    await app.get(SampConnectCalendar).send(owner.tenantId, made.id);
    const evt = sc.events.get(made.id)!;
    // The handover guide's shape: organizer / team / client roles, CRM link, MTG reference, company, kind, room media.
    expect(evt.body).toMatchObject({ title: 'Requirement gathering', status: 'confirmed', mtgRef: made.referenceNo, company: { name: 'Binary Research', domain: 'binary.example' }, media: 'video', link: expect.stringContaining(`/app/meetings/${made.id}`) });
    expect((evt.body.attendees as { email: string; role: string }[]).find((a) => a.role === 'organizer')?.email).toBe(owner.email.toLowerCase());
    expect((evt.body.attendees as { email: string; role: string }[]).find((a) => a.email === 'priya@binary.example')?.role).toBe('client');
    expect((evt.body.attendees as { email: string; role: string }[]).map((a) => a.email)).toContain('priya@binary.example');
    expect(JSON.stringify(evt.body)).not.toContain('Secret pricing floor');
    const after = (await api(owner).get(`/meeting-center/${made.id}`).expect(200)).body as MeetingDetail;
    expect(after.sync.state).toBe('SYNCED');
    // The SampConnect room link comes back as the meeting link.
    expect(after.meetingLink).toBe(`https://connect.example.com/join/${evt.id}`);
    // Cancelling removes it there.
    await api(owner).post(`/meeting-center/${made.id}/status`, { status: 'CANCELLED', reason: 'Postponed' }).expect(200);
    await app.get(SampConnectCalendar).send(owner.tenantId, made.id);
    expect(sc.deleted).toContain(made.id);
  });

  it('shows a meeting a client booked in the Client Workspace under their company in Meetings', async () => {
    const agent = request.agent(app.getHttpServer());
    await agent.post('/api/v1/client-workspace/login').set('origin', ORIGIN).send({ username: creds.username, password: creds.password }).expect(204);
    const slots = (await agent.get('/api/v1/client-workspace/meetings/slots').expect(200)).body as { days: { slots: string[] }[] };
    const slot = slots.days.at(-1)!.slots[0]!;
    const booked = (await agent.post('/api/v1/client-workspace/meetings').set('origin', ORIGIN).send({ type: 'capability', subject: 'Capabilities', startAt: slot, timeZone: 'Europe/London' }).expect(201)).body as ClientMeetingRow;
    const row = (await api(owner).get(`/meeting-center/${booked.id}`).expect(200)).body as MeetingDetail;
    expect(row).toMatchObject({ origin: 'CLIENT_WORKSPACE', status: 'REQUESTED', meetingType: 'demo', company: { id: binaryId } });
    expect(row.referenceNo).toMatch(/^MTG-/);
    // Confirmed from Meetings, it is confirmed for the Client Workspace too (one record).
    await api(owner).post(`/meeting-center/${booked.id}/status`, { status: 'CONFIRMED' }).expect(200);
    const portal = (await agent.get('/api/v1/client-workspace/meetings').expect(200)).body as ClientMeetingRow[];
    expect(portal.find((m) => m.id === booked.id)?.status).toBe('CONFIRMED');
    const pending = (await api(owner).get('/meeting-center?scope=pending').expect(200)).body as MeetingCenterRow[];
    expect(pending.map((m) => m.id)).not.toContain(booked.id);
  });

  it('marks a meeting as held and refuses to move a closed one', async () => {
    await api(owner).post(`/meeting-center/${meeting.id}/status`, { status: 'COMPLETED' }).expect(200);
    await api(owner).post(`/meeting-center/${meeting.id}/reschedule`, { startAt: at(7, 6), endAt: at(7, 7) }).expect(409);
    const history = (await api(owner).get('/meeting-center?scope=history').expect(200)).body as MeetingCenterRow[];
    expect(history.map((m) => m.id)).toContain(meeting.id);
    // An executive in the meeting may change its details; edits are kept in the history.
    const edited = (await api(executive).patch(`/meeting-center/${meeting.id}`, { agenda: 'Panel reach, timelines and budget' }).expect(200)).body as MeetingDetail;
    expect(edited.history[0]).toMatchObject({ kind: 'updated', summary: 'Changed agenda' });
  });
});
