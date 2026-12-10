import { createHmac, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { ClientAccountRow, ClientCalendarView, ClientCredentials, ClientMeetingRow, ClientPresentation, ClientSlotDay, ClientWorkspaceOverview } from '@dealflow/types';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ClientWorkspaceSweep } from '../src/client-workspace/client-workspace-sweep.service';
import { SampConnectCalendar } from '../src/client-workspace/sampconnect-calendar.service';
import { SAMPCONNECT_KEY, SAMPCONNECT_SECRET, type SampConnectCalendarFixture, startSampConnectCalendar } from './fixtures/sampconnect-calendar-fixture';
import { api, ORIGIN, ownerClient, registerUser, startApp, type TestUser, workspacePerson } from './helpers';

const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');

function uploadDoc(user: TestUser, title: string, meta: Record<string, unknown>) {
  return user.agent
    .post('/api/v1/organization/documents')
    .set('origin', ORIGIN)
    .set('content-type', 'application/pdf')
    .query({ name: `${title}.pdf`, meta: JSON.stringify({ title, ...meta }) })
    .send(PDF);
}

function clientAgent(app: INestApplication) {
  const agent = request.agent(app.getHttpServer());
  return {
    agent,
    get: (url: string) => agent.get(`/api/v1/client-workspace${url}`),
    post: (url: string, body?: object) => agent.post(`/api/v1/client-workspace${url}`).set('origin', ORIGIN).send(body ?? {}),
  };
}

const sign = (secret: string, raw: string) => {
  const t = Math.floor(Date.now() / 1000);
  return `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')}`;
};

/**
 * Client Workspace (ADR 0134): client logins with hashed passwords, the read-only presentation with per-client access,
 * the activity record, comments, reactions, chat, and meetings on the company booking calendar synced with the
 * SampConnect calendar (stand-in).
 */
describe('client workspace', () => {
  let app: INestApplication;
  let owner: TestUser;
  let executive: TestUser & { userId: string; workspaceId: string };
  let sc: SampConnectCalendarFixture;
  let binary: ClientCredentials;
  let other: ClientCredentials;
  let client: ReturnType<typeof clientAgent>;
  const docs: Record<string, string> = {};
  const db = ownerClient();

  beforeAll(async () => {
    app = await startApp();
    sc = await startSampConnectCalendar();
    owner = await registerUser(app, 'Frequent Research');
    await db.subscription.update({ where: { tenantId: owner.tenantId }, data: { maxManagerWorkspaces: 3, maxExecutiveWorkspaces: 3 } });
    executive = await workspacePerson(app, owner, 'EXECUTIVE', 'Arun Executive');
    await api(owner).put('/organization/profile', { brandName: 'Frequent Research', tagline: 'Fieldwork you can trust', description: 'Market research data collection.' }).expect(200);
    docs.brochure = (await uploadDoc(owner, 'Company brochure', { category: 'presentation', clientAccess: 'ALL' }).expect(201)).body.id;
    docs.iso = (await uploadDoc(owner, 'ISO 20252 certificate', { category: 'certification', clientAccess: 'RESTRICTED' }).expect(201)).body.id;
    docs.financials = (await uploadDoc(owner, 'Internal financials', { category: 'financial', clientAccess: 'INTERNAL' }).expect(201)).body.id;
    docs.gst = (await uploadDoc(owner, 'GST certificate', { category: 'tax', clientAccess: 'ALL' }).expect(201)).body.id;
  });

  afterAll(async () => {
    await sc.close();
    await db.$disconnect();
    await app.close();
  });

  it('creates a client login with a generated password that is stored only as a hash', async () => {
    binary = (await api(owner).post('/client-workspace-admin/accounts', { companyName: 'Binary Research', brandName: 'Binary', contactName: 'Priya Shah', email: 'priya@binary.example', hiddenSections: ['legal'] }).expect(201)).body;
    expect(binary.username).toBe('binary_client');
    expect(binary.password).toMatch(/^.{16}$/);
    expect(binary.loginUrl).toMatch(/\/client-workspace$/);
    const stored = await db.clientAccount.findUniqueOrThrow({ where: { id: binary.account.id } });
    expect(stored.passwordHash).toMatch(/^\$argon2/);
    expect(JSON.stringify(stored)).not.toContain(binary.password!);
    // Usernames are unique across every organisation: the next Binary gets a number.
    const check = (await api(owner).get('/client-workspace-admin/usernames/check?username=binary_client').expect(200)).body;
    expect(check).toMatchObject({ available: false, suggestion: 'binary_client2' });
    other = (await api(owner).post('/client-workspace-admin/accounts', { companyName: 'Acme Panels', username: 'acme_panels', password: 'Acme-panels-2026!' }).expect(201)).body;
    expect(other.password).toBe('Acme-panels-2026!');
  });

  it('signs the client in on its own page, and refuses a wrong password without saying which part was wrong', async () => {
    client = clientAgent(app);
    const wrong = await client.post('/login', { username: 'binary_client', password: 'not-the-password' }).expect(401);
    expect(wrong.body.error).toMatchObject({ code: 'INVALID_CREDENTIALS', message: 'That username and password do not match.' });
    await client.post('/login', { username: 'BINARY_client', password: binary.password }).expect(204);
    const me = (await client.get('/me').expect(200)).body;
    expect(me).toMatchObject({ client: { username: 'binary_client', companyName: 'Binary Research' }, organization: { brandName: 'Frequent Research' } });
    // A workspace session does not reach client data, and the client session does not reach the CRM.
    await api(owner).get('/client-workspace/me').expect(401);
    await client.agent.get('/api/v1/organization').expect(401);
  });

  it('shows only what this client may see: shared documents, restricted ones locked, internal ones and hidden sections never', async () => {
    const p = (await client.get('/presentation').expect(200)).body as ClientPresentation;
    expect(p.organization.brandName).toBe('Frequent Research');
    const titles = p.documents.map((d) => d.title);
    expect(titles).toContain('Company brochure');
    expect(titles).not.toContain('Internal financials');
    // The GST certificate is in Legal, which is hidden for Binary.
    expect(p.sections).not.toContain('legal');
    expect(titles).not.toContain('GST certificate');
    const iso = p.documents.find((d) => d.title === 'ISO 20252 certificate')!;
    expect(iso.locked).toBe(true);
    await client.get(`/documents/${docs.iso}/file`).expect(404);
    await client.get(`/documents/${docs.financials}/file`).expect(404);
    await client.post(`/documents/${docs.iso}/access`, { note: 'Needed for our vendor audit' }).expect(201);
    // Granting it to Binary opens it.
    await api(owner).patch(`/organization/documents/${docs.iso}`, { clientAccess: 'RESTRICTED', clientIds: [binary.account.id] }).expect(200);
    const after = (await client.get('/presentation').expect(200)).body as ClientPresentation;
    expect(after.documents.find((d) => d.title === 'ISO 20252 certificate')!.locked).toBe(false);
    const file = await client.get(`/documents/${docs.iso}/file`).expect(200);
    expect(file.headers['content-type']).toContain('application/pdf');
  });

  it('records views, downloads, links and the heartbeat, and shows the client online to the team', async () => {
    await client.get(`/documents/${docs.brochure}/file?inline=1`).expect(200);
    await client.post('/events', { type: 'section_view', section: 'presentations' }).expect(204);
    await client.post('/heartbeat', { section: 'presentations' }).expect(201);
    const o = (await api(owner).get('/client-workspace-admin/overview').expect(200)).body as ClientWorkspaceOverview;
    expect(o.online.map((x) => x.companyName)).toContain('Binary Research');
    expect(o.online.find((x) => x.companyName === 'Binary Research')!.viewing).toBe('presentations');
    const acts = (await api(owner).get(`/client-workspace-admin/activity?accountId=${binary.account.id}`).expect(200)).body as { type: string; subject: { title: string | null } | null }[];
    const types = acts.map((a) => a.type);
    expect(types).toEqual(expect.arrayContaining(['login', 'login_failed', 'document_view', 'document_download', 'section_view', 'access_requested']));
    const csv = await api(owner).get(`/client-workspace-admin/activity/export?accountId=${binary.account.id}`).expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain('ISO 20252 certificate');
  });

  it('takes comments and reactions from the client, and the team answers and resolves them', async () => {
    const c = (await client.post('/comments', { subjectType: 'document', subjectId: docs.brochure, body: 'Can you share the India panel size?' }).expect(201)).body;
    expect(c).toMatchObject({ status: 'PENDING', mine: true });
    await client.post('/reactions', { subjectType: 'document', subjectId: docs.brochure, kind: 'helpful' }).expect(201);
    const list = (await api(owner).get('/client-workspace-admin/comments?status=PENDING').expect(200)).body as { id: string; client: { companyName: string } }[];
    expect(list.map((x) => x.client.companyName)).toContain('Binary Research');
    const answered = (await api(owner).post(`/client-workspace-admin/comments/${c.id}/replies`, { body: '2.1 million members, profiled.', resolve: true }).expect(201)).body;
    expect(answered.status).toBe('RESOLVED');
    // Once the team answered, the client can no longer change the comment.
    await client.agent.patch(`/api/v1/client-workspace/comments/${c.id}`).set('origin', ORIGIN).send({ body: 'edited' }).expect(409);
    const thread = (await client.get(`/comments/document/${docs.brochure}`).expect(200)).body;
    expect(thread[0].replies[0]).toMatchObject({ by: 'team', body: '2.1 million members, profiled.' });
    const reactions = (await api(owner).get('/client-workspace-admin/reactions').expect(200)).body;
    expect(reactions[0]).toMatchObject({ subjectTitle: 'Company brochure', counts: { helpful: 1 } });
  });

  it('runs a two-way chat with status, priority and an assignee', async () => {
    await client.post('/messages', { body: 'Hello, can we talk about a B2B study?' }).expect(201);
    const conv = (await api(owner).get('/client-workspace-admin/chats').expect(200)).body;
    expect(conv[0]).toMatchObject({ unread: 1, status: 'OPEN' });
    await api(owner).post(`/client-workspace-admin/chats/${binary.account.id}/messages`, { body: 'Of course. Pick a time under Meetings.' }).expect(201);
    const updated = (await api(owner).patch(`/client-workspace-admin/chats/${binary.account.id}`, { priority: 'HIGH', assigneeId: executive.userId }).expect(200)).body;
    expect(updated).toMatchObject({ priority: 'HIGH', status: 'PENDING', assignee: { name: 'Arun Executive' } });
    const msgs = (await client.get('/messages').expect(200)).body;
    expect(msgs.map((m: { body: string }) => m.body)).toEqual(['Hello, can we talk about a B2B study?', 'Of course. Pick a time under Meetings.']);
  });

  it('puts the client chat in Team chat, named after the client, for the person who created the login', async () => {
    const convs = (await api(owner).get('/chat/conversations').expect(200)).body as { id: string; kind: string; title: string; client?: { accountId: string } }[];
    const line = convs.find((c) => c.kind === 'CLIENT')!;
    expect(line).toMatchObject({ title: 'Binary', client: { accountId: binary.account.id } });
    const thread = (await api(owner).get(`/chat/conversations/${line.id}/messages`).expect(200)).body as { items?: unknown[] } | unknown[];
    const items = (Array.isArray(thread) ? thread : (thread.items ?? [])) as { body: string; fromClient?: boolean; external?: { role: string } }[];
    expect(items.map((m) => m.body)).toEqual(['Hello, can we talk about a B2B study?', 'Of course. Pick a time under Meetings.']);
    expect(items[0]).toMatchObject({ fromClient: true, external: { role: 'Client' } });
    // An answer written in Team chat reaches the client.
    await api(owner).post(`/chat/conversations/${line.id}/messages`, { clientId: randomUUID(), body: 'Sending the deck now.' }).expect(201);
    const after = (await client.get('/messages').expect(200)).body as { body: string; fromClient: boolean }[];
    expect(after.at(-1)).toMatchObject({ body: 'Sending the deck now.', fromClient: false });
    // Client chats are not edited or reacted to, since the client already has them.
    const sent = (await api(owner).get(`/chat/conversations/${line.id}/messages`).expect(200)).body;
    const last = ((Array.isArray(sent) ? sent : sent.items) as { id: string }[]).at(-1)!;
    await api(owner).patch(`/chat/messages/${last.id}`, { body: 'changed' }).expect(403);
    // The executive did not create Binary's login, so the conversation is not theirs.
    const theirs = (await api(executive).get('/chat/conversations').expect(200)).body as { kind: string }[];
    expect(theirs.some((c) => c.kind === 'CLIENT')).toBe(false);
  });

  it('refuses executables in chat attachments', async () => {
    const res = await client.agent.post('/api/v1/client-workspace/messages/files').set('origin', ORIGIN).set('content-type', 'application/octet-stream').query({ name: 'setup.exe' }).send(Buffer.from('MZ\x90\x00'));
    expect(res.status).toBe(400);
  });

  it('lets people other than managers see only the clients assigned to them', async () => {
    expect(((await api(executive).get('/client-workspace-admin/accounts').expect(200)).body as ClientAccountRow[]).length).toBe(0);
    await api(owner).patch(`/client-workspace-admin/accounts/${binary.account.id}`, { assignedUserIds: [executive.userId] }).expect(200);
    const mine = (await api(executive).get('/client-workspace-admin/accounts').expect(200)).body as ClientAccountRow[];
    expect(mine.map((a) => a.companyName)).toEqual(['Binary Research']);
    // Credentials of a client someone else created are not theirs to change.
    await api(executive).post(`/client-workspace-admin/accounts/${binary.account.id}/password`, {}).expect(403);
  });

  it('lets every workspace create its own client logins, and the client writes only to that person', async () => {
    const own = (await api(executive).post('/client-workspace-admin/accounts', { companyName: 'Kite Analytics', brandName: 'Kite', contactName: 'Ravi' }).expect(201)).body as ClientCredentials;
    expect(own.account).toMatchObject({ canManage: true, createdBy: { name: 'Arun Executive' } });
    const kite = clientAgent(app);
    const fresh = (await api(executive).post(`/client-workspace-admin/accounts/${own.account.id}/password`, {}).expect(201)).body as ClientCredentials;
    await kite.post('/login', { username: fresh.username, password: fresh.password }).expect(204);
    await kite.post('/messages', { body: 'Hi Arun, quick question.' }).expect(201);
    const execChats = (await api(executive).get('/chat/conversations').expect(200)).body as { kind: string; title: string }[];
    expect(execChats.filter((c) => c.kind === 'CLIENT').map((c) => c.title)).toEqual(['Kite']);
    const ownerChats = (await api(owner).get('/chat/conversations').expect(200)).body as { kind: string; title: string }[];
    expect(ownerChats.some((c) => c.title === 'Kite')).toBe(false);
    // The Super Workspace still sees every client in the Client Workspace.
    const all = (await api(owner).get('/client-workspace-admin/accounts').expect(200)).body as ClientAccountRow[];
    expect(all.map((a) => a.companyName)).toContain('Kite Analytics');
  });

  describe('meetings on the company booking calendar', () => {
    let slots: ClientSlotDay[];
    let meeting: ClientMeetingRow;
    let connectionId = '';

    it('offers free slots from the availability, and a busy mark closes them for every client', async () => {
      await api(owner)
        .put('/client-workspace-admin/settings', { availability: { timeZone: 'UTC', days: [0, 1, 2, 3, 4, 5, 6], start: '09:00', end: '17:00', slotMinutes: 60, bufferMinutes: 0, noticeHours: 0, daysAhead: 7, blockedDates: [], types: ['introductory', 'business'] } })
        .expect(200);
      slots = ((await client.get('/meetings/slots').expect(200)).body as { days: ClientSlotDay[] }).days;
      expect(slots.length).toBeGreaterThan(5);
      const target = slots[1]!.slots[0]!;
      const end = new Date(new Date(target).getTime() + 3_600_000).toISOString();
      await api(owner).post('/client-workspace-admin/calendar/blocks', { title: 'Board meeting', startAt: target, endAt: end }).expect(201);
      const after = ((await client.get('/meetings/slots').expect(200)).body as { days: ClientSlotDay[] }).days;
      expect(after.flatMap((d) => d.slots)).not.toContain(target);
      // Executives may only mark their own time.
      await api(executive).post('/client-workspace-admin/calendar/blocks', { startAt: target, endAt: end, userId: null }).expect(403);
    });

    it('connects the SampConnect calendar as its own integration and closes the times busy there', async () => {
      await api(owner).post('/org-integrations', { key: 'sampconnect_calendar', label: 'SampConnect', values: { base_url: sc.url, api_key: 'wrong-key-123456' } }).expect(400);
      const made = (await api(owner).post('/org-integrations', { key: 'sampconnect_calendar', label: 'SampConnect', values: { base_url: sc.url, api_key: SAMPCONNECT_KEY, webhook_secret: SAMPCONNECT_SECRET } }).expect(201)).body;
      connectionId = made.id;
      const busyAt = slots[2]!.slots[1]!;
      sc.busy.push({ id: 'evt_board', start: busyAt, end: new Date(new Date(busyAt).getTime() + 3_600_000).toISOString(), title: '3 PM client call' });
      await api(owner).post('/client-workspace-admin/calendar/sync').expect(201);
      const open = ((await client.get('/meetings/slots').expect(200)).body as { days: ClientSlotDay[] }).days.flatMap((d) => d.slots);
      expect(open).not.toContain(busyAt);
      const from = new Date(Date.now() - 86_400_000).toISOString();
      const to = new Date(Date.now() + 8 * 86_400_000).toISOString();
      const view = (await api(owner).get(`/client-workspace-admin/calendar?from=${from}&to=${to}`).expect(200)).body as ClientCalendarView;
      expect(view.sampconnect).toMatchObject({ connected: true, error: null });
      expect(view.blocks.map((b) => [b.source, b.title])).toEqual(expect.arrayContaining([['MANUAL', 'Board meeting'], ['SAMPCONNECT', '3 PM client call']]));
      // Clients never see why a time is busy.
      expect(JSON.stringify((await client.get('/meetings/slots').expect(200)).body)).not.toContain('client call');
    });

    it('books a free slot once: the meeting goes to SampConnect and a second booking of the same time is refused', async () => {
      const at = slots[3]!.slots[2]!;
      const [a, b] = await Promise.all([
        client.post('/meetings', { type: 'introductory', subject: 'Panel capabilities', startAt: at, timeZone: 'Europe/London' }),
        (async () => {
          const acme = clientAgent(app);
          await acme.post('/login', { username: 'acme_panels', password: 'Acme-panels-2026!' }).expect(204);
          return acme.post('/meetings', { type: 'business', subject: 'Pricing', startAt: at, timeZone: 'UTC' });
        })(),
      ]);
      const statuses = [a.status, b.status].sort();
      expect(statuses).toEqual([201, 409]);
      meeting = (a.status === 201 ? a.body : b.body) as ClientMeetingRow;
      expect(meeting.status).toBe('REQUESTED');
      await app.get(SampConnectCalendar).send(owner.tenantId, meeting.id);
      expect(sc.events.get(meeting.id)?.body).toMatchObject({ status: 'tentative', start: at });
      const team = (await api(owner).get('/client-workspace-admin/meetings').expect(200)).body as ClientMeetingRow[];
      expect(team.find((m) => m.id === meeting.id)?.calendarSync).toMatchObject({ state: 'SYNCED' });
    });

    it('confirms, follows a move made in SampConnect, and removes a cancelled meeting there', async () => {
      const confirmed = (await api(owner).patch(`/client-workspace-admin/meetings/${meeting.id}`, { action: 'confirm', meetingLink: 'https://meet.example.com/abc' }).expect(200)).body as ClientMeetingRow;
      expect(confirmed.status).toBe('CONFIRMED');
      await app.get(SampConnectCalendar).send(owner.tenantId, meeting.id);
      expect(sc.events.get(meeting.id)?.body).toMatchObject({ status: 'confirmed', location: 'https://meet.example.com/abc' });

      const moved = new Date(new Date(meeting.startAt).getTime() + 2 * 3_600_000);
      const raw = JSON.stringify({ id: 'dlv_1', event: 'calendar.event.updated', data: { sampforceId: meeting.id, start: moved.toISOString(), end: new Date(moved.getTime() + 3_600_000).toISOString() } });
      await request(app.getHttpServer()).post(`/api/v1/hooks/sampconnect-calendar/${connectionId}`).set('content-type', 'application/json').set('x-sampforce-signature', 't=1,v1=00').send(raw).expect(401);
      await request(app.getHttpServer()).post(`/api/v1/hooks/sampconnect-calendar/${connectionId}`).set('content-type', 'application/json').set('x-sampforce-signature', sign(SAMPCONNECT_SECRET, raw)).send(raw).expect(200);
      const mine = (await client.get('/meetings').expect(200)).body as ClientMeetingRow[];
      expect(mine.find((m) => m.id === meeting.id)?.startAt).toBe(moved.toISOString());
      expect(mine[0]!.teamNote).toBeNull();

      await client.post(`/meetings/${meeting.id}/cancel`).expect(201);
      await app.get(SampConnectCalendar).send(owner.tenantId, meeting.id);
      expect(sc.deleted).toContain(meeting.id);
      expect(sc.events.has(meeting.id)).toBe(false);
    });

    it('retries a meeting SampConnect could not take, and reminds before a confirmed meeting', async () => {
      const at = slots[4]!.slots[0]!;
      const m = (await client.post('/meetings', { type: 'business', subject: 'Follow-up', description: 'Quarterly tracker', agenda: 'Sample size\nTimeline', startAt: at, timeZone: 'UTC' }).expect(201)).body as ClientMeetingRow;
      // Title, subject and discussion points (ADR 0150): the points are kept as the meeting's agenda.
      expect([m.subject, m.description, m.agenda]).toEqual(['Follow-up', 'Quarterly tracker', 'Sample size\nTimeline']);
      expect((await db.clientMeeting.findUniqueOrThrow({ where: { id: m.id } })).agenda).toBe('Sample size\nTimeline');
      sc.fail(2);
      await app.get(SampConnectCalendar).send(owner.tenantId, m.id).catch(() => undefined);
      expect((await db.clientMeeting.findUniqueOrThrow({ where: { id: m.id } })).syncState).toBe('FAILED');
      sc.fail(0);
      await api(owner).post('/client-workspace-admin/calendar/sync').expect(201);
      expect((await db.clientMeeting.findUniqueOrThrow({ where: { id: m.id } })).syncState).toBe('SYNCED');

      await api(owner).patch(`/client-workspace-admin/meetings/${m.id}`, { action: 'confirm' }).expect(200);
      await db.clientMeeting.update({ where: { id: m.id }, data: { startAt: new Date(Date.now() + 30 * 60_000), endAt: new Date(Date.now() + 90 * 60_000) } });
      const sweep = app.get(ClientWorkspaceSweep);
      expect(await sweep.reminders()).toBeGreaterThanOrEqual(1);
      expect((await db.clientMeeting.findUniqueOrThrow({ where: { id: m.id } })).reminded).toEqual(expect.arrayContaining(['24h', '1h']));
    });
  });

  it('ends the client’s sessions when access is disabled, and refuses the next sign-in', async () => {
    await api(owner).patch(`/client-workspace-admin/accounts/${binary.account.id}`, { status: 'DISABLED' }).expect(200);
    await client.get('/me').expect(401);
    const refused = await clientAgent(app).post('/login', { username: 'binary_client', password: binary.password }).expect(403);
    expect(refused.body.error.code).toBe('ACCESS_DISABLED');
  });
});
