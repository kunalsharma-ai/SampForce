import { createHmac } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { MeetingDetail, MeetingSyncLogRow, MeetingSyncResult, OrgIntegrationDetail } from '@dealflow/types';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SampConnectCalendar } from '../src/client-workspace/sampconnect-calendar.service';
import { SAMPCONNECT_KEY, type SampConnectCalendarFixture, startSampConnectCalendar } from './fixtures/sampconnect-calendar-fixture';
import { startSmtpFixture, type SmtpFixture } from './fixtures/smtp-fixture';
import { api, ownerClient, registerUser, startApp, type TestUser } from './helpers';

const DAY = 86_400_000;
const at = (days: number, hour: number) => {
  const d = new Date(Date.now() + days * DAY);
  d.setUTCHours(hour, 0, 0, 0);
  return d.toISOString();
};
const dayOf = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);

/**
 * SampConnect's handover guide (2026-12-10, ADR 0148), run against the stand-in: SampForce makes the webhook signing
 * secret and shows it, blocked time and blocked days go to SampConnect as blocks, SampConnect's error bodies, 409 and
 * 429 are handled, and SampForce emails the invitation (with SampConnect's join link) for meetings booked in SampForce
 * unless the connection says SampConnect emails attendees.
 */
describe('SampConnect handover guide', () => {
  let app: INestApplication;
  let owner: TestUser & { userId: string };
  let sc: SampConnectCalendarFixture;
  let smtp: SmtpFixture;
  let connection: OrgIntegrationDetail;
  let companyId = '';
  const db = ownerClient();
  const saved: Record<string, string | undefined> = {};
  const calendar = () => app.get(SampConnectCalendar);
  const log = async (q = '') => (await api(owner).get(`/meeting-center/sync-log${q}`).expect(200)).body as MeetingSyncLogRow[];

  beforeAll(async () => {
    smtp = await startSmtpFixture();
    for (const [k, v] of Object.entries({ SMTP_URL: smtp.url, MAIL_FROM: 'SampForce <no-reply@dealflow.test>' })) {
      saved[k] = process.env[k];
      process.env[k] = v;
    }
    app = await startApp();
    sc = await startSampConnectCalendar();
    const o = await registerUser(app, 'Handover Research');
    owner = { ...o, userId: (await o.agent.get('/api/v1/auth/me').expect(200)).body.user.id };
    companyId = (await api(owner).post('/companies', { name: 'Acme Industries', domain: 'acme.example', ownerId: owner.userId }).expect(201)).body.id;
  });

  afterAll(async () => {
    await sc.close();
    await smtp.close();
    await db.$disconnect();
    await app.close();
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it('makes the webhook signing secret itself and shows it with the webhook address; a ping signed with it is answered', async () => {
    const made = (await api(owner).post('/org-integrations', { key: 'sampconnect_calendar', label: 'SampConnect', values: { base_url: sc.url, api_key: SAMPCONNECT_KEY } }).expect(201)).body as OrgIntegrationDetail;
    connection = made;
    expect(made.webhookUrl).toContain(`/api/v1/hooks/sampconnect-calendar/${made.id}`);
    expect(made.sharedSecret?.value).toMatch(/^whsec_[\w-]{32}$/);
    // Lists never carry it; editing without typing one keeps it.
    const list = (await api(owner).get('/org-integrations').expect(200)).body as { id: string }[];
    expect(JSON.stringify(list)).not.toContain(made.sharedSecret!.value);
    const edited = (await api(owner).patch(`/org-integrations/${made.id}`, { label: 'SampConnect calendar' }).expect(200)).body as OrgIntegrationDetail;
    expect(edited.sharedSecret?.value).toBe(made.sharedSecret!.value);

    const raw = JSON.stringify({ id: 'scd_ping', event: 'ping', createdAt: new Date().toISOString(), data: {} });
    const t = Math.floor(Date.now() / 1000);
    const sig = `t=${t},v1=${createHmac('sha256', made.sharedSecret!.value).update(`${t}.${raw}`).digest('hex')}`;
    await request(app.getHttpServer()).post(`/api/v1/hooks/sampconnect-calendar/${made.id}`).set('content-type', 'application/json').set('x-sampforce-signature', sig).send(raw).expect(200);
    await request(app.getHttpServer()).post(`/api/v1/hooks/sampconnect-calendar/${made.id}`).set('content-type', 'application/json').set('x-sampforce-signature', `t=${t},v1=${'0'.repeat(64)}`).send(raw).expect(401);
  });

  it('sends marked busy time and blocked days to SampConnect as blocks, and removes them again', async () => {
    const block = (await api(owner).post('/client-workspace-admin/calendar/blocks', { title: 'Quarterly pipeline review', startAt: at(3, 9), endAt: at(3, 11), userId: owner.userId }).expect(201)).body as { id: string };
    const settings = (await api(owner).get('/client-workspace-admin/settings').expect(200)).body as { availability: Record<string, unknown> };
    await api(owner).put('/client-workspace-admin/settings', { availability: { ...settings.availability, blockedDates: [dayOf(10)] } }).expect(200);
    await calendar().syncBlocks(owner.tenantId);

    expect(sc.blocks.get(`blk_${block.id}`)?.body).toMatchObject({ title: 'Quarterly pipeline review', start: at(3, 9), end: at(3, 11), allDay: false, person: owner.email.toLowerCase() });
    expect(sc.blocks.get(`day_${dayOf(10)}`)?.body).toMatchObject({ allDay: true, person: '', title: 'Blocked day' });
    // Busy times SampConnect reports for SampForce's own blocks are not counted twice.
    await calendar().refresh(owner.tenantId, { force: true });
    expect(await db.clientCalendarBlock.count({ where: { tenantId: owner.tenantId, source: 'SAMPCONNECT' } })).toBe(0);

    // Nothing changed: nothing sent again.
    const calls = sc.calls.length;
    await calendar().syncBlocks(owner.tenantId);
    expect(sc.calls.slice(calls).filter((c) => c.includes('/blocks/'))).toEqual([]);

    await api(owner).del(`/client-workspace-admin/calendar/blocks/${block.id}`).expect(204);
    await api(owner).put('/client-workspace-admin/settings', { availability: { ...settings.availability, blockedDates: [] } }).expect(200);
    await calendar().syncBlocks(owner.tenantId);
    expect(sc.blocks.size).toBe(0);
    expect(await db.calendarBlockPush.count({ where: { tenantId: owner.tenantId } })).toBe(0);
    const entries = await log();
    expect(entries.filter((r) => r.action === 'block' && r.status === 'OK').length).toBe(2);
    expect(entries.filter((r) => r.action === 'block.delete' && r.status === 'OK').length).toBe(2);
  });

  it('emails the invitation with the SampConnect join link for a meeting booked in SampForce, then the update and the cancellation', async () => {
    const before = smtp.messages.length;
    const made = (await api(owner)
      .post('/meeting-center', {
        title: 'Demo',
        meetingType: 'demo',
        companyId,
        startAt: at(5, 5),
        endAt: at(5, 6),
        timeZone: 'Asia/Kolkata',
        platform: 'SAMPCONNECT',
        media: 'audio',
        participants: [{ name: 'Neha Gupta', email: 'neha@acme.example', role: 'decision_maker' }],
      })
      .expect(201)).body as MeetingDetail;
    expect(made.media).toBe('audio');
    await calendar().send(owner.tenantId, made.id);
    const evt = sc.events.get(made.id)!;
    expect(evt.body).toMatchObject({ media: 'audio', type: 'Demo', mtgRef: made.referenceNo, revision: expect.any(Number) });

    let mails = smtp.messages.slice(before);
    expect(mails).toHaveLength(1);
    expect(mails[0]!.to).toEqual(['neha@acme.example']);
    expect(mails[0]!.subject).toMatch(/^Invitation: Demo/);
    expect(mails[0]!.text).toContain(`https://connect.example.com/join/${evt.id}`);
    expect(mails[0]!.raw).toContain('text/calendar; method=REQUEST');

    // A change that does not touch the invitation (the agenda) sends none; a new time sends an update.
    await api(owner).patch(`/meeting-center/${made.id}`, { agenda: 'Walk through the tracker' }).expect(200);
    await calendar().send(owner.tenantId, made.id);
    expect(smtp.messages.length - before).toBe(1);
    await api(owner).post(`/meeting-center/${made.id}/reschedule`, { startAt: at(6, 5), endAt: at(6, 6) }).expect(200);
    await calendar().send(owner.tenantId, made.id);
    await api(owner).post(`/meeting-center/${made.id}/status`, { status: 'CANCELLED' }).expect(200);
    await calendar().send(owner.tenantId, made.id);
    mails = smtp.messages.slice(before);
    expect(mails.map((m) => m.subject.split(':')[0])).toEqual(['Invitation', 'Updated invitation', 'Cancelled']);
    expect(mails[2]!.raw).toContain('text/calendar; method=CANCEL');
    const detail = (await api(owner).get(`/meeting-center/${made.id}`).expect(200)).body as MeetingDetail;
    expect(detail.history.filter((h) => h.kind === 'invitation')).toHaveLength(3);
  });

  it('sends no invitation when the connection says SampConnect emails attendees', async () => {
    await api(owner).patch(`/org-integrations/${connection.id}`, { values: { invitations: 'SampConnect' } }).expect(200);
    const before = smtp.messages.length;
    const made = (await api(owner)
      .post('/meeting-center', { title: 'Discovery', meetingType: 'discovery', companyId, startAt: at(7, 5), endAt: at(7, 6), timeZone: 'Asia/Kolkata', platform: 'SAMPCONNECT', participants: [{ name: 'Neha Gupta', email: 'neha@acme.example', role: 'decision_maker' }] })
      .expect(201)).body as MeetingDetail;
    expect(await calendar().send(owner.tenantId, made.id)).toBe(true);
    expect(smtp.messages.length).toBe(before);
    await api(owner).patch(`/org-integrations/${connection.id}`, { values: { invitations: 'SampForce' } }).expect(200);
  });

  it('refuses meetings over 12 hours, retries 409 and 429, and logs SampConnect\'s own error message', async () => {
    await api(owner).post('/meeting-center', { title: 'Too long', meetingType: 'demo', startAt: at(8, 0), endAt: at(8, 13), timeZone: 'UTC', platform: 'SAMPCONNECT' }).expect(400);

    const made = (await api(owner).post('/meeting-center', { title: 'Retry me', meetingType: 'demo', startAt: at(9, 5), endAt: at(9, 6), timeZone: 'UTC', platform: 'SAMPCONNECT' }).expect(201)).body as MeetingDetail;
    // Each change is sent first by the request itself; once that is done the next send meets the forced answer.
    const again = async (title: string, status: number, retryAfter?: number) => {
      await api(owner).patch(`/meeting-center/${made.id}`, { title }).expect(200);
      await calendar().send(owner.tenantId, made.id);
      await db.clientMeeting.update({ where: { id: made.id }, data: { syncState: 'PENDING', syncRevision: { increment: 1 } } });
      sc.failWith(status, 1, retryAfter);
      return calendar().send(owner.tenantId, made.id);
    };
    expect(await again('Retry me (409)', 409)).toBe(true);
    expect(await again('Retry me (429)', 429, 1)).toBe(true);
    expect(sc.events.get(made.id)!.body.title).toBe('Retry me (429)');

    // A 400 is not retried by the worker; SampConnect's code is in the log.
    expect(await again('Refused', 400)).toBe(false);
    const row = await db.clientMeeting.findFirstOrThrow({ where: { id: made.id } });
    expect(row.syncAttempts).toBe(8);
    const failed = (await log(`?meetingId=${made.id}&status=FAILED`))[0]!;
    expect(failed.message).toMatch(/HTTP 400 VALIDATION_FAILED/);
    expect(failed.message).toMatch(/Not tried again/);
    // Sync now still tries it.
    const res = (await api(owner).post('/meeting-center/sync', {}).expect(200)).body as MeetingSyncResult;
    expect(res.failed).toBe(0);
    expect(sc.events.get(made.id)!.body.title).toBe('Refused');
  });

  it('takes in a SampConnect meeting with the organizer as owner and the audio room', async () => {
    const t = Math.floor(Date.now() / 1000);
    const raw = JSON.stringify({
      id: 'scd_c1',
      event: 'calendar.event.created',
      data: {
        eventId: 'mtg_sc_1',
        revision: 1,
        changedBy: 'sampconnect',
        title: 'Quarterly review',
        start: at(11, 9),
        end: at(11, 10),
        timeZone: 'Asia/Kolkata',
        status: 'confirmed',
        joinUrl: 'https://connect.example.com/meet/mtg_sc_1',
        attendees: [
          { name: 'Owner', email: owner.email, role: 'organizer' },
          { name: 'Jane Doe', email: 'jane@acme.example', role: 'client' },
        ],
        company: { name: 'Acme Ltd', domain: 'acme.example' },
        location: 'Online',
        category: 'client',
        media: 'audio',
      },
    });
    const sig = `t=${t},v1=${createHmac('sha256', connection.sharedSecret!.value).update(`${t}.${raw}`).digest('hex')}`;
    await request(app.getHttpServer()).post(`/api/v1/hooks/sampconnect-calendar/${connection.id}`).set('content-type', 'application/json').set('x-sampforce-signature', sig).send(raw).expect(200);
    const m = await db.clientMeeting.findFirstOrThrow({ where: { tenantId: owner.tenantId, externalEventId: 'mtg_sc_1' } });
    expect(m).toMatchObject({ origin: 'SAMPCONNECT', ownerId: owner.userId, companyId, media: 'audio', meetingLink: 'https://connect.example.com/meet/mtg_sc_1' });
  });
});
