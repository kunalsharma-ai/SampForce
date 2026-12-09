import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { WorkAnalytics, WorkCalendar, WorkHistory, WorkOverview, WorkReminderCard, WorkReportDetail, WorkSettingsView } from '@dealflow/types';
import { DEFAULT_WORK_POLICY } from '@dealflow/types';
import { api, ownerClient, registerUser, type TestUser, workspacePerson } from './helpers';

/*
 * WorkPulse – Daily Work Status (ADR 0126) through the API with a real database. Two executives report to a manager,
 * the manager reports to the Super Workspace. An executive writes notes and activities, submits; the report locks,
 * the manager is told, reviews it (clarification, reply, amendment, reviewed) and can never change it. Overview,
 * history, calendar, analytics, the PDF and Excel exports, settings, exceptions, categories and the reminder sweep are
 * all checked, with every refusal on the server.
 */

type Person = TestUser & { userId: string; workspaceId: string };
type Note = { type: string; title: string; body: string | null; actionRequired?: boolean; link: string | null };

async function notes(u: TestUser): Promise<Note[]> {
  return (await api(u).get('/notifications?limit=100').expect(200)).body.items as Note[];
}

/** The organisation works every day until late, so the flow passes at any hour; the reminder test sets its own times. */
const ALL_DAY = { officeStart: '00:05', officeEnd: '23:59', deadline: '23:59', reminders: ['23:00', '23:30', '23:45'], workingDays: [1, 2, 3, 4, 5, 6, 7] };

describe('WorkPulse daily work status', () => {
  let app: INestApplication;
  let superAdmin: TestUser;
  let manager: Person;
  let priya: Person;
  let arjun: Person;
  let other: TestUser;
  let today: string;
  let reportId: string;
  const db = ownerClient();

  beforeAll(async () => {
    const { startApp } = await import('./helpers');
    app = await startApp();
    superAdmin = await registerUser(app, 'Frequent Research WorkPulse');
    manager = await workspacePerson(app, superAdmin, 'MANAGER', 'Rahul Verma');
    await api(superAdmin).put(`/workspaces/${manager.workspaceId}/permissions`, { canCreateExecutives: true }).expect(200);
    priya = await workspacePerson(app, manager, 'EXECUTIVE', 'Priya Nair');
    arjun = await workspacePerson(app, manager, 'EXECUTIVE', 'Arjun Mehta');
    other = await registerUser(app, 'Another Client');
    await api(superAdmin).put('/workpulse/settings/policy', { ...DEFAULT_WORK_POLICY, schedule: ALL_DAY }).expect(200);
    const tenant = await db.tenant.findUniqueOrThrow({ where: { id: superAdmin.tenantId }, select: { defaultTimezone: true } });
    today = new Intl.DateTimeFormat('en-CA', { timeZone: tenant.defaultTimezone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  });

  afterAll(async () => {
    await db.$disconnect();
    await app.close();
  });

  it('opens today’s report with the header filled in from the directory', async () => {
    const my = (await api(priya).get('/workpulse/my').expect(200)).body as WorkReportDetail;
    expect(my.id).toBeNull();
    expect(my.status).toBe('DRAFT');
    expect(my.header.day).toBe(today);
    expect(my.header.title).toMatch(/^Daily Work Status – \d{2} [A-Z][a-z]+ \d{4}$/);
    expect(my.header.person).toMatchObject({ id: priya.userId, name: 'Priya Nair', level: 'EXECUTIVE', managers: [{ id: manager.userId, name: 'Rahul Verma' }] });
    expect(my.sentTo).toEqual([{ id: manager.userId, name: 'Rahul Verma' }]);
    expect(my.can).toMatchObject({ edit: true, submit: false });
    // Nothing to send yet, and never a day in the future.
    await api(priya).get('/workpulse/my?day=2999-01-01').expect(400);
  });

  it('saves notes and activities as a draft, with calls, off-site meetings, a target and a file', async () => {
    let my = (await api(priya).put('/workpulse/my/notes', { notes: { todaysActivities: 'Called three panel partners.', challenges: 'One client asked for a lower CPI.', tomorrowsPlan: 'Visit Acme.' } }).expect(200)).body as WorkReportDetail;
    expect(my.id).toBeTruthy();
    reportId = my.id!;
    expect(my.notes.todaysActivities).toBe('Called three panel partners.');
    expect(my.can.submit).toBe(true);

    const target = (await api(manager).post('/targets', { workspaceId: priya.workspaceId, metric: 'QUALIFIED_COMPANIES', period: 'MONTHLY', startsOn: `${today.slice(0, 7)}-01`, amount: 20 }).expect(201)).body as { id: string };
    my = (await api(priya)
      .post('/workpulse/my/activities', { title: 'Call with Acme Research', categoryKey: 'client_calls', startTime: '10:00', endTime: '10:30', companyName: 'Acme Research', contactName: 'Meera', contactNumber: '+91 98100 00000', durationMinutes: 25, purpose: 'Rates for the Q1 tracker', outcome: 'Asked for a proposal', followUpRequired: true, followUpDate: today, targetId: target.id, targetQuantity: 1 })
      .expect(201)).body as WorkReportDetail;
    my = (await api(priya)
      .post('/workpulse/my/activities', { title: 'Visit to Globex office', categoryKey: 'offsite_meetings', startTime: '14:00', endTime: '15:30', companyName: 'Globex', location: 'Globex HQ', address: '12 MG Road, Gurugram', purpose: 'Kick-off', outcome: 'Signed the NDA' })
      .expect(201)).body as WorkReportDetail;
    expect(my.activities.map((a) => a.title)).toEqual(['Call with Acme Research', 'Visit to Globex office']);
    expect(my.activities[0]).toMatchObject({ category: { key: 'client_calls', kind: 'CALL' }, target: { id: target.id }, targetQuantity: 1, followUpRequired: true });
    expect(my.counts).toMatchObject({ activities: 2, calls: 1, meetings: 1, offsite: 1, pending: 1, minutesRecorded: 120 });

    // Wrong input is refused: an unknown category, someone else's target, an end before the start.
    await api(priya).post('/workpulse/my/activities', { title: 'Nope', categoryKey: 'no_such' }).expect(400);
    const arjunTarget = (await api(manager).post('/targets', { workspaceId: arjun.workspaceId, metric: 'LEADS', period: 'MONTHLY', startsOn: `${today.slice(0, 7)}-01`, amount: 5 }).expect(201)).body as { id: string };
    await api(priya).post('/workpulse/my/activities', { title: 'Nope', categoryKey: 'client_calls', targetId: arjunTarget.id }).expect(400);
    await api(priya).post('/workpulse/my/activities', { title: 'Nope', categoryKey: 'client_calls', startTime: '11:00', endTime: '10:00' }).expect(400);

    // A file on the call.
    const callId = my.activities[0]!.id;
    const file = await priya.agent.post(`/api/v1/workpulse/activities/${callId}/files?name=minutes.csv`).set('origin', 'http://localhost:3000').set('content-type', 'text/csv').send(Buffer.from('a,b\n1,2\n')).expect(201);
    expect(file.body).toMatchObject({ name: 'minutes.csv', sizeBytes: 8 });
    // Nobody else can change Priya's activity.
    await api(arjun).patch(`/workpulse/activities/${callId}`, { title: 'Hijack', categoryKey: 'other' }).expect(403);
    await api(manager).patch(`/workpulse/activities/${callId}`, { title: 'Hijack', categoryKey: 'other' }).expect(403);
  });

  it('keeps an unsent draft private, refuses an empty report, and submits to the manager', async () => {
    // The manager sees Priya is writing, but not what she wrote, until she submits.
    const before = (await api(manager).get(`/workpulse/people/${priya.userId}`).expect(200)).body as WorkReportDetail;
    expect(before.id).toBeNull();
    expect(before.activities).toEqual([]);

    const empty = (await api(arjun).put('/workpulse/my/notes', { notes: {} }).expect(200)).body as WorkReportDetail;
    await api(arjun).post(`/workpulse/reports/${empty.id}/submit`).expect(400);
    // Only the writer submits.
    await api(manager).post(`/workpulse/reports/${reportId}/submit`).expect(403);

    const sent = (await api(priya).post(`/workpulse/reports/${reportId}/submit`).expect(200)).body as WorkReportDetail;
    expect(sent).toMatchObject({ status: 'SUBMITTED', state: 'SUBMITTED', version: 1, can: { edit: false, amend: true, submit: false } });
    expect(sent.submittedAt).toBeTruthy();
    expect(sent.revisions).toHaveLength(1);
    expect(sent.revisions[0]!.activities).toHaveLength(2);

    // Locked: no more changes, and no second submission.
    await api(priya).put('/workpulse/my/notes', { notes: { remarks: 'late edit' } }).expect(409);
    await api(priya).post('/workpulse/my/activities', { title: 'Late', categoryKey: 'other' }).expect(409);
    await api(priya).post(`/workpulse/reports/${reportId}/submit`).expect(409);

    const mine = await notes(manager);
    const n = mine.find((x) => x.type === 'workpulse.submitted');
    expect(n).toMatchObject({ actionRequired: true, link: `/app/workpulse/reports/${reportId}` });
    expect(n!.title).toMatch(/^Priya Nair submitted the daily work status for /);
    // An executive's submission does not reach the Super Workspace under the default notices.
    expect((await notes(superAdmin)).some((x) => x.type === 'workpulse.submitted')).toBe(false);
  });

  it('lets only the people above read the report', async () => {
    await api(manager).get(`/workpulse/reports/${reportId}`).expect(200);
    await api(superAdmin).get(`/workpulse/reports/${reportId}`).expect(200);
    await api(arjun).get(`/workpulse/reports/${reportId}`).expect(404);
    await api(other).get(`/workpulse/reports/${reportId}`).expect(404);
    await api(arjun).get(`/workpulse/people/${priya.userId}`).expect(403);
    await api(other).get(`/workpulse/people/${priya.userId}`).expect(403);
    // The manager opens the file; a teammate cannot.
    const r = (await api(manager).get(`/workpulse/reports/${reportId}`).expect(200)).body as WorkReportDetail;
    const fileId = r.activities[0]!.attachments[0]!.id;
    const dl = await api(manager).get(`/workpulse/files/${fileId}/download`).expect(200);
    expect(dl.text).toBe('a,b\n1,2\n');
    await api(arjun).get(`/workpulse/files/${fileId}/download`).expect(404);
  });

  it('shows the manager one card per person and the team summary', async () => {
    const o = (await api(manager).get('/workpulse/overview').expect(200)).body as WorkOverview;
    expect(o.scope).toBe('TEAM');
    expect(o.people.map((p) => p.person.name).sort()).toEqual(['Arjun Mehta', 'Priya Nair']);
    const p = o.people.find((x) => x.person.id === priya.userId)!;
    expect(p).toMatchObject({ state: 'SUBMITTED', status: 'SUBMITTED', reportId, counts: { activities: 2, calls: 1, meetings: 1, offsite: 1 } });
    const a = o.people.find((x) => x.person.id === arjun.userId)!;
    expect(a.reportId).toBeNull();
    expect(['IN_PROGRESS', 'PENDING', 'NOT_SUBMITTED']).toContain(a.state);
    expect(o.summary).toMatchObject({ people: 2, executives: 2, submitted: 1, awaitingReview: 1 });
    expect(o.me?.person.id).toBe(manager.userId);
    // An executive sees only themselves.
    const e = (await api(arjun).get('/workpulse/overview').expect(200)).body as WorkOverview;
    expect(e.scope).toBe('SELF');
    expect(e.people).toEqual([]);
    // The Super Workspace sees everyone, with the manager's card and departments.
    const s = (await api(superAdmin).get('/workpulse/overview').expect(200)).body as WorkOverview;
    expect(s.scope).toBe('ORGANISATION');
    expect(s.summary).toMatchObject({ people: 3, managers: 1, executives: 2 });
    expect(s.managers).toHaveLength(1);
    expect(s.managers[0]).toMatchObject({ manager: { id: manager.userId }, team: 2, submitted: 1 });
    expect(s.departments.reduce((n, d) => n + d.people, 0)).toBe(3);
    expect(s.me).toBeNull();
    // The manager's inbox holds Priya's report.
    const inbox = (await api(manager).get('/workpulse/inbox').expect(200)).body as { id: string }[];
    expect(inbox.map((r) => r.id)).toContain(reportId);
  });

  it('runs the review: clarification, reply, amendment with the original kept, reviewed', async () => {
    await api(arjun).post(`/workpulse/reports/${reportId}/review`, { action: 'COMMENT', body: 'Nice' }).expect(403);
    await api(priya).post(`/workpulse/reports/${reportId}/review`, { action: 'REVIEWED' }).expect(403);
    let r = (await api(manager).post(`/workpulse/reports/${reportId}/review`, { action: 'CLARIFICATION_REQUEST', body: 'What CPI did Acme ask for?' }).expect(200)).body as WorkReportDetail;
    expect(r.status).toBe('CLARIFICATION_REQUIRED');
    expect((await notes(priya)).find((x) => x.type === 'workpulse.clarification_requested')).toMatchObject({ actionRequired: true, body: 'What CPI did Acme ask for?' });

    r = (await api(priya).post(`/workpulse/reports/${reportId}/reply`, { body: 'USD 4.50 per complete.' }).expect(200)).body as WorkReportDetail;
    expect(r.status).toBe('UNDER_REVIEW');
    expect((await notes(manager)).some((x) => x.type === 'workpulse.clarification_answered')).toBe(true);

    // The amendment: the notes change, the call stays (by id), the visit is dropped, a follow-up is added.
    const current = (await api(priya).get(`/workpulse/reports/${reportId}`).expect(200)).body as WorkReportDetail;
    const call = current.activities[0]!;
    await api(priya).post(`/workpulse/reports/${reportId}/amend`, { notes: { todaysActivities: 'x' }, reason: 'x', activities: [] }).expect(400);
    r = (await api(priya)
      .post(`/workpulse/reports/${reportId}/amend`, {
        notes: { ...current.notes, clientDiscussions: 'Acme asked for USD 4.50 CPI.' },
        reason: 'Added the CPI Acme asked for',
        activities: [
          { id: call.id, title: call.title, categoryKey: 'client_calls', startTime: '10:00', endTime: '10:30', companyName: 'Acme Research', outcome: 'Asked for a proposal at USD 4.50' },
          { title: 'Follow-up with Initech', categoryKey: 'follow_up_calls', startTime: '16:00', endTime: '16:15' },
        ],
      })
      .expect(200)).body as WorkReportDetail;
    expect(r).toMatchObject({ status: 'AMENDMENT_SUBMITTED', version: 2 });
    expect(r.activities.map((a) => a.title)).toEqual(['Call with Acme Research', 'Follow-up with Initech']);
    expect(r.activities[0]!.id).toBe(call.id);
    expect(r.activities[0]!.attachments).toHaveLength(1);
    expect(r.revisions.map((v) => [v.version, v.kind])).toEqual([[1, 'SUBMITTED'], [2, 'AMENDED']]);
    // The original stays exactly as first sent.
    expect(r.revisions[0]!.activities.map((a) => a.title)).toEqual(['Call with Acme Research', 'Visit to Globex office']);
    expect(r.revisions[0]!.notes.clientDiscussions).toBeUndefined();
    expect(r.revisions[1]!.reason).toBe('Added the CPI Acme asked for');
    expect((await notes(manager)).some((x) => x.type === 'workpulse.amended')).toBe(true);
    // Revisions and the conversation are append-only in the database.
    await expect(db.workReportRevision.findFirstOrThrow({ where: { reportId } })).resolves.toBeTruthy();

    r = (await api(manager).post(`/workpulse/reports/${reportId}/review`, { action: 'REVIEWED', body: 'Thanks, all clear.' }).expect(200)).body as WorkReportDetail;
    expect(r).toMatchObject({ status: 'REVIEWED', state: 'REVIEWED', reviewedBy: { id: manager.userId } });
    expect(r.comments.map((c) => c.kind)).toEqual(['CLARIFICATION_REQUEST', 'REPLY', 'AMENDMENT', 'REVIEWED']);
    expect((await notes(priya)).some((x) => x.type === 'workpulse.reviewed')).toBe(true);
  });

  it('sends a manager’s own report to the Super Workspace', async () => {
    const m = (await api(manager).put('/workpulse/my/notes', { notes: { workCompleted: 'Reviewed the team’s reports.' } }).expect(200)).body as WorkReportDetail;
    expect(m.sentTo.map((s) => s.id)).toEqual([expect.any(String)]);
    const sent = (await api(manager).post(`/workpulse/reports/${m.id}/submit`).expect(200)).body as WorkReportDetail;
    expect(sent.status).toBe('SUBMITTED');
    const n = (await notes(superAdmin)).find((x) => x.type === 'workpulse.submitted');
    expect(n?.title).toMatch(/^Rahul Verma submitted the daily work status/);
    // Executives cannot read their manager's report.
    await api(priya).get(`/workpulse/reports/${m.id}`).expect(404);
  });

  it('keeps the history, calendar and analytics, and exports PDF and Excel', async () => {
    const h = (await api(manager).get(`/workpulse/history?userId=${priya.userId}&range=THIS_MONTH`).expect(200)).body as WorkHistory;
    expect(h.person?.id).toBe(priya.userId);
    expect(h.rows).toHaveLength(1);
    expect(h.rows[0]).toMatchObject({ id: reportId, day: today, status: 'REVIEWED', version: 2 });
    expect(h.totals).toMatchObject({ reports: 1, reviewed: 1 });
    await api(arjun).get(`/workpulse/history?userId=${priya.userId}`).expect(403);
    const custom = (await api(superAdmin).get(`/workpulse/history?range=CUSTOM&from=${today}&to=${today}`).expect(200)).body as WorkHistory;
    expect(custom.rows.map((r) => r.person.name).sort()).toEqual(['Priya Nair', 'Rahul Verma']);
    await api(superAdmin).get('/workpulse/history?range=CUSTOM&from=2025-01-01&to=2026-12-31').expect(400);

    const cal = (await api(manager).get(`/workpulse/calendar?range=CUSTOM&from=${today}&to=${today}`).expect(200)).body as WorkCalendar;
    expect(cal.items.map((i) => i.title)).toEqual(expect.arrayContaining(['Call with Acme Research', 'Follow-up with Initech']));
    const an = (await api(manager).get('/workpulse/analytics?range=TODAY').expect(200)).body as WorkAnalytics;
    expect(an.totals.submitted).toBeGreaterThanOrEqual(2);
    expect(an.byCategory.find((c) => c.category.key === 'client_calls')?.activities).toBe(1);

    const pdf = await api(manager).get(`/workpulse/export.pdf?userId=${priya.userId}&range=CUSTOM&from=${today}&to=${today}`).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    }).expect(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.headers['content-disposition']).toContain('work-status-priya-nair');
    // WORKPULSE_PDF_OUT=/some/dir writes the PDFs out to look at them.
    if (process.env.WORKPULSE_PDF_OUT) (await import('node:fs')).writeFileSync(`${process.env.WORKPULSE_PDF_OUT}/workpulse-day.pdf`, pdf.body as Buffer);

    const xlsx = await api(superAdmin).get('/workpulse/export.xlsx?range=THIS_WEEK').buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    }).expect(200);
    expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    await api(arjun).get(`/workpulse/export.pdf?userId=${priya.userId}`).expect(403);
  });

  it('lets the Super Workspace set policy and categories, managers their team hours and leave', async () => {
    await api(manager).put('/workpulse/settings/policy', DEFAULT_WORK_POLICY).expect(403);
    await api(superAdmin).put('/workpulse/settings/policy', { ...DEFAULT_WORK_POLICY, schedule: { ...ALL_DAY, reminders: ['23:59'] } }).expect(400);

    const teamSchedule = { officeStart: '09:00', officeEnd: '18:00', deadline: '18:00', reminders: ['16:30', '17:15', '17:45'], workingDays: [1, 2, 3, 4, 5] };
    let s = (await api(manager).put('/workpulse/settings/team', { schedule: teamSchedule }).expect(200)).body as WorkSettingsView;
    expect(s.team).toMatchObject({ schedule: teamSchedule, editable: true });
    expect(((await api(priya).get('/workpulse/settings').expect(200)).body as WorkSettingsView).mine).toEqual(teamSchedule);
    await api(priya).put('/workpulse/settings/team', { schedule: teamSchedule }).expect(403);
    s = (await api(manager).put('/workpulse/settings/team', { schedule: null }).expect(200)).body as WorkSettingsView;
    expect(s.team?.schedule).toBeNull();

    // Categories: the Super Workspace adds one; managers cannot.
    const cat = (await api(superAdmin).post('/workpulse/categories', { label: 'Panel Recruitment', group: 'SALES', kind: 'GENERAL', colour: '#123456' }).expect(201)).body as { key: string };
    await api(superAdmin).post('/workpulse/categories', { label: 'panel recruitment', group: 'SALES' }).expect(409);
    await api(manager).post('/workpulse/categories', { label: 'Other thing', group: 'SALES' }).expect(403);
    await api(superAdmin).patch('/workpulse/categories/travel', { hidden: true }).expect(200);
    const cats = (await api(arjun).get('/workpulse/categories').expect(200)).body as { key: string; hidden: boolean; builtIn: boolean }[];
    expect(cats.find((c) => c.key === cat.key)).toMatchObject({ builtIn: false, hidden: false });
    expect(cats.find((c) => c.key === 'travel')).toMatchObject({ hidden: true });

    // Leave: the manager marks it for an executive; the executive cannot mark their own.
    await api(arjun).post('/workpulse/exceptions', { userId: arjun.userId, kind: 'LEAVE', from: today, to: today }).expect(403);
    const ex = (await api(manager).post('/workpulse/exceptions', { userId: arjun.userId, kind: 'LEAVE', from: today, to: today, note: 'Sick leave' }).expect(201)).body as { id: string };
    const o = (await api(manager).get('/workpulse/overview').expect(200)).body as WorkOverview;
    expect(o.people.find((p) => p.person.id === arjun.userId)).toMatchObject({ state: 'ON_LEAVE', exception: { kind: 'LEAVE', note: 'Sick leave' } });
    expect(o.summary.onLeave).toBe(1);
    await api(manager).del(`/workpulse/exceptions/${ex.id}`).expect(204);
    // Managers lose the right when the Super Workspace takes it away.
    await api(superAdmin).put('/workpulse/settings/policy', { ...DEFAULT_WORK_POLICY, schedule: ALL_DAY, managersSetExceptions: false }).expect(200);
    await api(manager).post('/workpulse/exceptions', { userId: arjun.userId, kind: 'LEAVE', from: today, to: today }).expect(403);
  });

  it('reminds people before the deadline, once each, and tells the managers after it', async () => {
    const { WorkPulseRemindersService } = await import('../src/workpulse/reminders.service');
    const sweep = app.get(WorkPulseRemindersService);
    // Rahul is on leave today: never reminded. Priya submitted: never reminded. Arjun has not submitted.
    await api(superAdmin).put('/workpulse/settings/policy', { ...DEFAULT_WORK_POLICY, schedule: { officeStart: '09:00', officeEnd: '18:00', deadline: '18:00', reminders: ['16:00', '17:00', '17:30'], workingDays: [1, 2, 3, 4, 5, 6, 7] } }).expect(200);
    await db.workReport.deleteMany({ where: { tenantId: superAdmin.tenantId, userId: manager.userId } });
    await api(superAdmin).post('/workpulse/exceptions', { userId: manager.userId, kind: 'LEAVE', from: today, to: today }).expect(201);
    const at = (hm: string) => new Date(`${today}T${hm}:00Z`);
    const reminders = async (u: TestUser) => (await notes(u)).filter((n) => n.type.startsWith('workpulse.reminder'));

    await sweep.sweep(at('15:59'), true);
    expect(await reminders(arjun)).toHaveLength(0);
    await sweep.sweep(at('16:01'), true);
    await sweep.sweep(at('16:05'), true);
    let r = await reminders(arjun);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ type: 'workpulse.reminder', title: 'Daily Work Status Pending', actionRequired: true, link: '/app/workpulse?tab=my' });
    expect(r[0]!.body).toMatch(/^Your daily work status for .+ has not been submitted yet\. Please complete and submit your report before the office closing time\./);
    // A worker that missed the second reminder sends only the final one.
    await sweep.sweep(at('17:40'), true);
    r = await reminders(arjun);
    expect(r.map((n) => n.type).sort()).toEqual(['workpulse.reminder', 'workpulse.reminder_final']);
    expect(await reminders(priya)).toHaveLength(0);
    expect(await reminders(manager)).toHaveLength(0);

    // After the deadline: Arjun, his manager and one summary for the Super Workspace.
    await sweep.sweep(at('18:10'), true);
    await sweep.sweep(at('18:20'), true);
    expect((await notes(arjun)).filter((n) => n.type === 'workpulse.missed')).toHaveLength(1);
    expect((await notes(manager)).filter((n) => n.type === 'workpulse.pending_after_deadline').map((n) => n.title)).toEqual([expect.stringMatching(/^Arjun Mehta has not submitted the daily work status for /)]);
    expect((await notes(superAdmin)).filter((n) => n.type === 'workpulse.missed_summary')).toHaveLength(1);

    const card = (await api(arjun).get('/workpulse/card').expect(200)).body as WorkReminderCard;
    expect(card.day).toBe(today);
    expect(card.workingDay).toBe(true);
    const mcard = (await api(manager).get('/workpulse/card').expect(200)).body as WorkReminderCard;
    expect(mcard).toMatchObject({ workingDay: false, state: 'ON_LEAVE' });
  });
});
