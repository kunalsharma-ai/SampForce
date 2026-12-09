import type { INestApplication } from '@nestjs/common';
import JSZip from 'jszip';
import type { AttemptView, CourseProgressView, LearningDashboardView, LearningLibraryView, LearningModuleDetail, LearningSettingsView, MyLearningView, PlayerView, PlaylistView } from '@dealflow/types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, ownerClient, registerUser, startApp, type TestUser, workspacePerson } from './helpers';

type Person = TestUser & { userId: string; workspaceId: string };

/** A binary download through the agent, as a Buffer. */
async function download(u: TestUser, url: string, expectStatus = 200) {
  return u.agent
    .get(`/api/v1${url}`)
    .buffer(true)
    .parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    })
    .expect(expectStatus);
}

/** A published course with one written lesson and one multiple-choice question worth 5 marks. */
async function course(u: TestUser, title: string): Promise<{ id: string; lessonId: string }> {
  const m = (await api(u).post('/learning/modules', { title, subject: 'Price objections' }).expect(201)).body as LearningModuleDetail;
  const withLesson = (await api(u).post(`/learning/modules/${m.id}/lessons`, { title: 'Read: the essentials', kind: 'TEXT', body: 'Ask what the buyer compares the price with before you talk about a discount. '.repeat(6) }).expect(201)).body as LearningModuleDetail;
  await api(u)
    .post(`/learning/modules/${m.id}/questions/import`, { questions: [{ type: 'MCQ', text: 'What do you do first when a buyer says the price is too high?', options: [{ id: 'a', text: 'Offer a discount' }, { id: 'b', text: 'Ask what they compare it with' }], correctOptionIds: ['b'], marks: 5 }] })
    .expect(200);
  await api(u).post(`/learning/modules/${m.id}/publish`, {}).expect(200);
  return { id: m.id, lessonId: withLesson.lessonList[0]!.id };
}

/*
 * The course library, playlists, progress, feedback and notes (ADR 0109): course creators such as an HR workspace,
 * every open course offered to everyone, deleting any course (also several at once), playlists sent to people, the
 * per-course status with attempts and marks, learners' feedback, notes downloaded as Word, text or PDF by the learner
 * and their manager, and the dashboard card.
 */
describe('learning library, playlists, progress and notes', () => {
  let app: INestApplication;
  let owner: TestUser;
  let manager: Person;
  let exec: Person;
  let hr: Person;
  let outsider: Person;
  const db = ownerClient();
  let hrCourse: { id: string; lessonId: string };
  let teamCourse: { id: string; lessonId: string };
  let superCourse: { id: string; lessonId: string };
  let playlist: PlaylistView;

  beforeAll(async () => {
    app = await startApp();
    owner = await registerUser(app, 'Library Org');
    manager = await workspacePerson(app, owner, 'MANAGER', 'Meera Manager');
    await api(owner).put(`/workspaces/${manager.workspaceId}/permissions`, { canCreateExecutives: true }).expect(200);
    exec = await workspacePerson(app, manager, 'EXECUTIVE', 'Ravi Executive');
    hr = await workspacePerson(app, owner, 'EXECUTIVE', 'Hana People Team');
    outsider = await workspacePerson(app, owner, 'EXECUTIVE', 'Olga Outside');
  });

  afterAll(async () => {
    await db.$disconnect();
    await app.close();
  });

  it('lets the Super Workspace name an HR workspace as a course creator, which then builds and sends courses to anyone', async () => {
    expect((await api(hr).post('/learning/modules', { title: 'Code of conduct' }).expect(403)).body.error.code).toBe('LEARNING_AUTHOR_ONLY');
    expect((await api(owner).put('/learning/settings', { creatorWorkspaceIds: ['00000000-0000-4000-8000-000000000000'] }).expect(400)).body.error.code).toBe('LEARNING_UNKNOWN_WORKSPACE');
    const s = (await api(owner).put('/learning/settings', { creatorWorkspaceIds: [hr.workspaceId] }).expect(200)).body as LearningSettingsView;
    expect(s.creatorWorkspaceIds).toEqual([hr.workspaceId]);
    expect((await api(hr).put('/learning/settings', { creatorWorkspaceIds: [] }).expect(403)).body.error.code).toBe('LEARNING_SUPER_ONLY');

    hrCourse = await course(hr, 'Code of conduct for client calls');
    teamCourse = await course(manager, 'Handling price objections');
    superCourse = await course(owner, 'GDPR basics for fieldwork');
    // HR sends its course to an executive in another branch; it may not change the Super Workspace's course.
    const assigned = (await api(hr).post(`/learning/modules/${hrCourse.id}/assign`, { userIds: [exec.userId] }).expect(200)).body as { assigned: number };
    expect(assigned.assigned).toBe(1);
    expect((await api(hr).patch(`/learning/modules/${superCourse.id}`, { title: 'Changed by HR' }).expect(403)).body.error.code).toBe('LEARNING_EDIT_FORBIDDEN');
  });

  it('offers every open course to everyone in the organisation, and shows authors their drafts in the library', async () => {
    const draft = (await api(owner).post('/learning/modules', { title: 'Draft for later' }).expect(201)).body as LearningModuleDetail;
    expect(draft.visibility).toBe('OPEN');

    // The manager's course reaches someone outside the manager's branch.
    const outside = (await api(outsider).get('/learning/library').expect(200)).body as LearningLibraryView;
    const titles = outside.courses.map((c) => c.title);
    expect(titles).toEqual(expect.arrayContaining(['Handling price objections', 'Code of conduct for client calls', 'GDPR basics for fieldwork']));
    expect(titles).not.toContain('Draft for later');
    expect(outside.courses.every((c) => c.canTake && !c.canEdit && c.stats === null)).toBe(true);
    expect(outside.canCreate).toBe(false);
    const explore = (await api(outsider).get('/learning/me').expect(200)).body as MyLearningView;
    expect(explore.explore.map((c) => c.title)).toContain('Handling price objections');

    const mine = (await api(owner).get('/learning/library').expect(200)).body as LearningLibraryView;
    const d = mine.courses.find((c) => c.moduleId === draft.id)!;
    expect(d).toMatchObject({ status: 'DRAFT', canEdit: true, canTake: false });
    expect(mine.courses.find((c) => c.moduleId === hrCourse.id)).toMatchObject({ canEdit: true, canAssign: true, ownerWorkspace: 'Hana People Team', stats: { assigned: 1, attempted: 0, passed: 0 } });
    expect(mine.canCreate).toBe(true);

    // A course kept to the people it is sent to is not offered to others.
    await api(owner).patch(`/learning/modules/${superCourse.id}`, { visibility: 'ASSIGNED' }).expect(200);
    expect(((await api(outsider).get('/learning/library').expect(200)).body as LearningLibraryView).courses.map((c) => c.moduleId)).not.toContain(superCourse.id);
    await api(owner).patch(`/learning/modules/${superCourse.id}`, { visibility: 'OPEN' }).expect(200);
  });

  it('makes playlists of courses, sends them to people and shows each person their progress through them', async () => {
    expect((await api(exec).post('/learning/playlists', { title: 'Onboarding', moduleIds: [hrCourse.id] }).expect(403)).body.error.code).toBe('LEARNING_AUTHOR_ONLY');
    expect((await api(owner).post('/learning/playlists', { title: 'Onboarding', moduleIds: [] }).expect(400)).body.error.code).toBe('VALIDATION_FAILED');
    playlist = (await api(owner).post('/learning/playlists', { title: 'New starter essentials', description: 'Week one', moduleIds: [superCourse.id, hrCourse.id, teamCourse.id] }).expect(201)).body as PlaylistView;
    expect(playlist.courses.map((c) => c.title)).toEqual(['GDPR basics for fieldwork', 'Code of conduct for client calls', 'Handling price objections']);
    expect(playlist.canEdit).toBe(true);
    playlist = (await api(owner).patch(`/learning/playlists/${playlist.id}`, { moduleIds: [hrCourse.id, superCourse.id, teamCourse.id] }).expect(200)).body as PlaylistView;
    expect(playlist.courses[0]!.title).toBe('Code of conduct for client calls');
    // Only the workspace that made it changes it.
    expect((await api(hr).patch(`/learning/playlists/${playlist.id}`, { title: 'Mine now' }).expect(403)).body.error.code).toBe('LEARNING_EDIT_FORBIDDEN');

    const sent = (await api(owner).post(`/learning/playlists/${playlist.id}/assign`, { userIds: [exec.userId] }).expect(200)).body as { courses: number; assigned: number; already: number };
    expect(sent).toMatchObject({ courses: 3, assigned: 2, already: 1 });
    const seen = ((await api(exec).get('/learning/library').expect(200)).body as LearningLibraryView).playlists.find((p) => p.id === playlist.id)!;
    expect(seen.courses.every((c) => c.mine?.status === 'NOT_STARTED')).toBe(true);
    expect(seen).toMatchObject({ completed: 0, canEdit: false });

    const dash = (await api(exec).get('/learning/dashboard').expect(200)).body as LearningDashboardView;
    expect(dash.counts.assignedToMe).toBe(3);
    expect(dash.mine.map((c) => c.title)).toEqual(expect.arrayContaining(['Code of conduct for client calls', 'GDPR basics for fieldwork', 'Handling price objections']));
    const ownerDash = (await api(owner).get('/learning/dashboard').expect(200)).body as LearningDashboardView;
    expect(ownerDash.sent.map((r) => r.title)).toEqual(expect.arrayContaining(['GDPR basics for fieldwork', 'Handling price objections']));
  });

  it('shows who attempted a course, their attempts and marks, their feedback and notes, and lets learner and manager download the notes', async () => {
    // Ravi learns the HR course, writes notes, passes and rates it.
    await api(exec).put(`/learning/modules/${hrCourse.id}/lessons/${hrCourse.lessonId}/progress`, { done: true, seconds: 120 }).expect(200);
    await api(exec).post(`/learning/modules/${hrCourse.id}/notes`, { lessonId: hrCourse.lessonId, body: 'Ask what they compare with — then pause.' }).expect(201);
    await api(exec).post(`/learning/modules/${hrCourse.id}/notes`, { lessonId: hrCourse.lessonId, bookmark: true, positionSeconds: 95 }).expect(201);
    const attempt = (await api(exec).post(`/learning/modules/${hrCourse.id}/attempts`, {}).expect(201)).body as AttemptView;
    const q = attempt.questions[0]!;
    const right = q.options.find((o) => o.text === 'Ask what they compare it with')!;
    const result = (await api(exec).post(`/learning/attempts/${attempt.id}/submit`, { answers: { [q.id]: { optionIds: [right.id] } } }).expect(200)).body as AttemptView;
    expect(result.passed).toBe(true);

    expect((await api(exec).put(`/learning/modules/${hrCourse.id}/feedback`, { rating: 7 }).expect(400)).body.error.code).toBe('VALIDATION_FAILED');
    await api(exec).put(`/learning/modules/${hrCourse.id}/feedback`, { rating: 4, comment: 'Clear and short. More role plays please.' }).expect(200);
    const player = (await api(exec).get(`/learning/modules/${hrCourse.id}/player`).expect(200)).body as PlayerView;
    expect(player.myFeedback).toMatchObject({ rating: 4, comment: 'Clear and short. More role plays please.' });
    // The course's maker hears about the first feedback.
    expect(await db.notification.count({ where: { userId: hr.userId, type: 'learning.feedback' } })).toBe(1);
    // A course nobody gave them and that is not open cannot be rated.
    await api(owner).patch(`/learning/modules/${superCourse.id}`, { visibility: 'ASSIGNED' }).expect(200);
    await api(outsider).put(`/learning/modules/${superCourse.id}/feedback`, { rating: 5 }).expect(404);

    const p = (await api(owner).get(`/learning/modules/${hrCourse.id}/progress`).expect(200)).body as CourseProgressView;
    expect(p.summary).toMatchObject({ assigned: 1, attempted: 1, passed: 1, notStarted: 0 });
    expect(p.rows[0]).toMatchObject({ user: { name: 'Ravi Executive' }, status: 'COMPLETED', attemptsUsed: 1, bestMarks: 5, maxMarks: 5, bestScore: 100, notes: 2, feedback: { rating: 4 } });
    expect(p.feedback).toMatchObject({ average: 4, count: 1 });
    expect(p.passMark).toBe('80%');
    // An executive sees no one else's progress.
    expect((await api(outsider).get(`/learning/modules/${hrCourse.id}/progress`).expect(403)).body.error.code).toBe('LEARNING_MANAGER_ONLY');

    // Notes: as text, Word and PDF, for the learner; their manager may read and download them; someone else may not.
    const txt = (await download(exec, `/learning/modules/${hrCourse.id}/notes/export?format=txt`)).body as Buffer;
    expect(txt.toString('utf8')).toContain('Ask what they compare with — then pause.');
    expect(txt.toString('utf8')).toContain('at 1:35 · Bookmark');
    const docx = await download(exec, `/learning/modules/${hrCourse.id}/notes/export?format=docx`);
    expect(docx.headers['content-type']).toContain('wordprocessingml');
    expect(docx.headers['content-disposition']).toMatch(/attachment; filename=.*\.docx/);
    const zip = await JSZip.loadAsync(docx.body as Buffer);
    expect(await zip.file('word/document.xml')!.async('string')).toContain('Ask what they compare with — then pause.');
    const pdf = await download(exec, `/learning/modules/${hrCourse.id}/notes/export?format=pdf`);
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');

    const read = (await api(manager).get(`/learning/modules/${hrCourse.id}/notes?userId=${exec.userId}`).expect(200)).body as { user: { name: string }; notes: { body: string | null }[] };
    expect(read.user.name).toBe('Ravi Executive');
    expect(read.notes).toHaveLength(2);
    await download(manager, `/learning/modules/${hrCourse.id}/notes/export?format=txt&userId=${exec.userId}`);
    await download(owner, `/learning/modules/${hrCourse.id}/notes/export?format=pdf&userId=${exec.userId}`);
    expect((await api(outsider).get(`/learning/modules/${hrCourse.id}/notes?userId=${exec.userId}`).expect(403)).body.error.code).toBe('LEARNING_MANAGER_ONLY');
    await api(exec).get(`/learning/modules/${hrCourse.id}/notes/export?format=rtf`).expect(400);
  });

  it('deletes any course, published or not, one at a time or many at once, keeping issued certificates', async () => {
    const cert = await db.learningCertificate.findFirstOrThrow({ where: { moduleId: hrCourse.id, userId: exec.userId } });
    // A manager may not delete what another workspace made: it is skipped.
    const skipped = (await api(manager).postConfirmed('/learning/modules/bulk-delete', { ids: [superCourse.id] }).expect(200)).body as { deleted: number; skipped: number };
    expect(skipped).toEqual({ deleted: 0, skipped: 1 });
    // Deleting asks for the password.
    await api(owner).post('/learning/modules/bulk-delete', { ids: [hrCourse.id] }).expect(403);

    // A published course with learners, attempts, notes and feedback.
    await api(owner).del(`/learning/modules/${hrCourse.id}`).expect(204);
    expect(await db.learningAssignment.count({ where: { moduleId: hrCourse.id } })).toBe(0);
    expect(await db.learningAttempt.count({ where: { moduleId: hrCourse.id } })).toBe(0);
    expect(await db.learningNote.count({ where: { moduleId: hrCourse.id } })).toBe(0);
    expect(await db.learningFeedback.count({ where: { moduleId: hrCourse.id } })).toBe(0);
    expect(await db.learningCertificate.findUnique({ where: { id: cert.id } })).not.toBeNull();
    // The certificate is kept and still shown: to the person, in their count, to their manager and to the Super Workspace.
    const mineAfter = (await api(exec).get('/learning/me').expect(200)).body as MyLearningView;
    expect(mineAfter.certificates.map((c) => c.id)).toContain(cert.id);
    expect(mineAfter.stats.certificates).toBeGreaterThanOrEqual(1);
    await api(exec).get(`/learning/certificates/${cert.id}`).expect(200);
    await download(exec, `/learning/certificates/${cert.id}/pdf`);
    await api(manager).get(`/learning/certificates/${cert.id}`).expect(200);
    expect(((await api(manager).get('/learning/certificates').expect(200)).body as { id: string }[]).map((c) => c.id)).toContain(cert.id);
    expect(((await api(owner).get('/learning/certificates').expect(200)).body as { id: string }[]).map((c) => c.id)).toContain(cert.id);
    await api(outsider).get(`/learning/certificates/${cert.id}`).expect(404);
    const after = ((await api(owner).get('/learning/library').expect(200)).body as LearningLibraryView).playlists.find((p) => p.id === playlist.id)!;
    expect(after.courses.map((c) => c.moduleId)).not.toContain(hrCourse.id);

    // Everything at once.
    const all = ((await api(owner).get('/learning/library').expect(200)).body as LearningLibraryView).courses.map((c) => c.moduleId);
    const out = (await api(owner).postConfirmed('/learning/modules/bulk-delete', { ids: all }).expect(200)).body as { deleted: number; skipped: number };
    expect(out).toEqual({ deleted: all.length, skipped: 0 });
    expect(((await api(owner).get('/learning/library').expect(200)).body as LearningLibraryView).courses).toEqual([]);
    expect((await api(exec).get('/learning/dashboard').expect(200)).body).toMatchObject({ mine: [], counts: { assignedToMe: 0 } });
    // The playlist stays (empty) for its maker to fill again or delete.
    await api(owner).del(`/learning/playlists/${playlist.id}`).expect(204);
  });
});
