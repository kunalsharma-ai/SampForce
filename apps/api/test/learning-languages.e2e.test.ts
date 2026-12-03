import type { INestApplication } from '@nestjs/common';
import type { AttemptView, LearningModuleDetail, PlayerView, VideoInfo } from '@dealflow/types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DAILYMOTION_LINK, DRIVE_LINK, type LearningVideoFixture, PAGE_LINK, startLearningVideoFixture, VIDEO_WITH_CAPTIONS } from './fixtures/learning-video-fixture';
import { api, ownerClient, registerUser, startApp, type TestUser, workspacePerson } from './helpers';

function setEnv(vars: Record<string, string | undefined>): () => void {
  const saved = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(vars)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  return () => setEnv(saved);
}

type Person = TestUser & { userId: string; workspaceId: string };

/*
 * Course languages and links of any kind (ADR 0114): a course written in English carries a Hindi version, learners
 * read the course and the test in either language with the same answer key, and answers written in Hindi count. A
 * pasted YouTube, Dailymotion, Google Drive or ordinary web link fills in the lesson's details, with no AI.
 */
describe('course languages and video details', () => {
  let app: INestApplication;
  let fixture: LearningVideoFixture;
  let restore: () => void;
  let owner: TestUser;
  let exec: Person;
  const db = ownerClient();
  let course: LearningModuleDetail;

  beforeAll(async () => {
    fixture = await startLearningVideoFixture();
    restore = setEnv({ LEARNING_FIXTURE_URL: fixture.url, LEARNING_OCR: 'false' });
    app = await startApp();
    owner = await registerUser(app, 'Languages Org');
    exec = await workspacePerson(app, owner, 'EXECUTIVE', 'Priya Executive');
  });

  afterAll(async () => {
    await db.$disconnect();
    await app.close();
    await fixture.close();
    restore();
  });

  it('reads a YouTube video’s description, chapters, tags and upload date', async () => {
    const v = (await api(owner).post('/learning/video/inspect', { url: VIDEO_WITH_CAPTIONS }).expect(200)).body as VideoInfo;
    expect(v).toMatchObject({ provider: 'YOUTUBE', title: 'Sales Communication Essentials', author: 'SampForce Academy', durationSeconds: 754, captions: 'AVAILABLE', tags: ['sales', 'objections'], publishedAt: '2026-10-05T00:00:00.000Z' });
    expect(v.description).toContain('How to keep a sales conversation');
    expect(v.chapters).toEqual([
      { seconds: 0, title: 'Introduction' },
      { seconds: 75, title: 'Ask before you pitch' },
      { seconds: 330, title: 'Handling price objections' },
      { seconds: 602, title: 'Closing the call' },
    ]);
  });

  it('accepts Dailymotion, Google Drive and any web page, filling in what each one shares', async () => {
    const dm = (await api(owner).post('/learning/video/inspect', { url: DAILYMOTION_LINK }).expect(200)).body as VideoInfo;
    expect(dm).toMatchObject({ provider: 'DAILYMOTION', title: 'Cold calling in five steps', author: 'Sales Lab', durationSeconds: 300, thumbnailUrl: 'https://s1.dmcdn.net/v/x8sales1/720', tags: ['calling'] });
    expect(dm.chapters?.map((c) => c.title)).toEqual(['Open', 'Ask', 'Close']);

    const drive = (await api(owner).post('/learning/video/inspect', { url: DRIVE_LINK }).expect(200)).body as VideoInfo;
    expect(drive).toMatchObject({ provider: 'GOOGLE_DRIVE', title: 'Onboarding call', description: 'Recorded onboarding call for new sales executives.', siteName: 'Google Drive', embeddable: true });
    expect(drive.embedUrl).toBe('https://drive.google.com/file/d/DriveVideo0123456/preview');
    expect(drive.thumbnailUrl).toContain('drive.google.com/thumbnail?id=DriveVideo0123456');

    const page = (await api(owner).post('/learning/video/inspect', { url: PAGE_LINK }).expect(200)).body as VideoInfo;
    expect(page).toMatchObject({ provider: 'LINK', title: 'Objections and answers', author: 'Training Hub team', siteName: 'Training Hub', durationSeconds: 540, thumbnailUrl: 'https://training.example.org/img/objections.jpg', embeddable: false });
    expect(page.chapters?.map((c) => c.seconds)).toEqual([0, 160, 375]);

    // A page that cannot be read is still accepted, to be filled in by hand.
    const missing = (await api(owner).post('/learning/video/inspect', { url: 'https://nowhere.example.net/talk' }).expect(200)).body as VideoInfo;
    expect(missing).toMatchObject({ provider: 'LINK', title: null, siteName: 'nowhere.example.net' });
    expect(missing.note).toMatch(/could not open this page/);

    // The lesson keeps the link, and the player opens it.
    const m = (await api(owner).post('/learning/modules', { title: 'Links of every kind' }).expect(201)).body as LearningModuleDetail;
    const withLesson = (await api(owner).post(`/learning/modules/${m.id}/lessons`, { title: 'Objections and answers', kind: 'VIDEO', videoUrl: PAGE_LINK }).expect(201)).body as LearningModuleDetail;
    expect(withLesson.lessonList[0]!.video).toMatchObject({ provider: 'LINK', embeddable: false, siteName: 'Training Hub' });
  });

  it('keeps a Hindi version of the course with the same questions and answer key', async () => {
    const m = (await api(owner).post('/learning/modules', { title: 'Handling price objections', description: 'What to say when the price is questioned.', contentLanguage: 'en' }).expect(201)).body as LearningModuleDetail;
    expect(m).toMatchObject({ contentLanguage: 'en', languages: ['en'], translations: {} });
    await api(owner).post(`/learning/modules/${m.id}/lessons`, { title: 'The essentials', kind: 'TEXT', body: 'Ask what the buyer compares the price with before you talk about a discount. '.repeat(4) }).expect(201);
    await api(owner)
      .post(`/learning/modules/${m.id}/questions/import`, {
        questions: [
          { type: 'MCQ', text: 'What do you do first when a buyer says the price is too high?', options: [{ id: 'a', text: 'Offer a discount' }, { id: 'b', text: 'Ask what they compare it with' }], correctOptionIds: ['b'], marks: 4, explanation: 'Understand the comparison first.' },
          { type: 'FILL_BLANK', text: 'Before any pitch comes _____.', blanks: [['discovery']], marks: 2 },
          { type: 'SHORT', text: 'One word: what do you build before you talk price?', acceptedAnswers: ['value'], marks: 2 },
          { type: 'MATCHING', text: 'Match each objection with its answer.', pairs: [{ id: 'p1', left: 'Too expensive', right: 'Compare value' }, { id: 'p2', left: 'Not now', right: 'Agree a date' }], marks: 2 },
        ],
      })
      .expect(200);
    course = (await api(owner).get(`/learning/modules/${m.id}`).expect(200)).body as LearningModuleDetail;
    const [mcq, blank, short, match] = course.questionList;
    const lesson = course.lessonList[0]!;

    // Writing the version in the course's own language, or for a question or option the course does not have, is refused.
    expect((await api(owner).put(`/learning/modules/${m.id}/translations/en`, { module: { title: 'Same' } }).expect(400)).body.error.code).toBe('LEARNING_LANGUAGE_IS_ORIGINAL');
    expect((await api(owner).put(`/learning/modules/${m.id}/translations/fr`, { module: { title: 'Prix' } }).expect(400)).body.error.code).toBe('VALIDATION_FAILED');
    expect((await api(owner).put(`/learning/modules/${m.id}/translations/hi`, { questions: [{ id: mcq!.id, options: { z: 'नहीं' } }] }).expect(400)).body.error.code).toBe('LEARNING_TRANSLATION_UNKNOWN_PART');
    expect((await api(exec).put(`/learning/modules/${m.id}/translations/hi`, { module: { title: 'कीमत' } }).expect(404)).body.error.code).toBeDefined();

    const hi = (await api(owner)
      .put(`/learning/modules/${m.id}/translations/hi`, {
        module: { title: 'कीमत पर आपत्तियाँ', description: 'जब कीमत पर सवाल हो तो क्या कहें।' },
        lessons: [{ id: lesson.id, title: 'ज़रूरी बातें', body: 'छूट की बात करने से पहले पूछें कि ग्राहक कीमत की तुलना किससे कर रहा है। '.repeat(3) }],
        questions: [
          { id: mcq!.id, text: 'जब ग्राहक कहे कि कीमत ज़्यादा है, तो आप पहले क्या करते हैं?', options: { a: 'छूट दें', b: 'पूछें कि वे किससे तुलना कर रहे हैं' }, explanation: 'पहले तुलना समझें।' },
          { id: blank!.id, text: 'किसी भी पिच से पहले _____ आती है।', blanks: [['खोज']] },
          { id: short!.id, text: 'एक शब्द: कीमत की बात से पहले आप क्या बनाते हैं?', acceptedAnswers: ['मूल्य'] },
          { id: match!.id, pairs: { p1: { left: 'बहुत महँगा', right: 'मूल्य की तुलना करें' }, p2: { left: 'अभी नहीं', right: 'तारीख तय करें' } } },
        ],
      })
      .expect(200)).body as LearningModuleDetail;
    expect(hi.languages).toEqual(['en', 'hi']);
    expect(hi.translations.hi).toMatchObject({ title: 'कीमत पर आपत्तियाँ' });
    expect(hi.questionList[0]!.translations.hi?.options).toEqual({ a: 'छूट दें', b: 'पूछें कि वे किससे तुलना कर रहे हैं' });
    expect(hi.lessonList[0]!.translations.hi?.title).toBe('ज़रूरी बातें');
    // The answer key is the original's.
    expect(hi.questionList[0]!.correctOptionIds).toEqual(['b']);
    expect(hi.history[0]).toMatchObject({ kind: 'translated' });

    await api(owner).post(`/learning/modules/${m.id}/publish`, {}).expect(200);
    await api(owner).post(`/learning/modules/${m.id}/assign`, { userIds: [exec.userId] }).expect(200);
  });

  it('lets a learner read the course and the test in Hindi, and marks Hindi answers with the same key', async () => {
    const player = (await api(exec).get(`/learning/modules/${course.id}/player`).expect(200)).body as PlayerView;
    expect(player.module).toMatchObject({ contentLanguage: 'en', languages: ['en', 'hi'] });
    expect(player.module.translations.hi?.title).toBe('कीमत पर आपत्तियाँ');
    expect(player.lessons[0]!.translations.hi?.title).toBe('ज़रूरी बातें');
    await api(exec).put(`/learning/modules/${course.id}/lessons/${player.lessons[0]!.id}/progress`, { done: true }).expect(200);

    const attempt = (await api(exec).post(`/learning/modules/${course.id}/attempts`, {}).expect(201)).body as AttemptView;
    const byText = (s: string) => attempt.questions.find((q) => q.text.startsWith(s))!;
    const mcq = byText('What do you do first');
    expect(mcq.translations.hi).toMatchObject({ text: 'जब ग्राहक कहे कि कीमत ज़्यादा है, तो आप पहले क्या करते हैं?' });
    // Same option ids in every language: the learner's choice means the same whichever they read.
    expect(mcq.translations.hi!.options.map((o) => o.id)).toEqual(mcq.options.map((o) => o.id));
    const match = byText('Match each');
    expect(match.translations.hi!.left).toEqual([{ id: 'p1', text: 'बहुत महँगा' }, { id: 'p2', text: 'अभी नहीं' }]);
    expect(match.translations.hi!.right.map((r) => r.id).sort()).toEqual(match.right.map((r) => r.id).sort());
    // The test as a learner sees it gives nothing away.
    expect(JSON.stringify(attempt.questions)).not.toContain('correctOptionIds');

    const rightFor = (pairLeft: string) => match.right.find((r) => r.text === pairLeft)!.id;
    const result = (await api(exec)
      .post(`/learning/attempts/${attempt.id}/submit`, {
        answers: {
          [mcq.id]: { optionIds: ['b'] },
          [byText('Before any pitch').id]: { blanks: ['खोज'] },
          [byText('One word').id]: { text: 'मूल्य' },
          [match.id]: { pairs: { p1: rightFor('Compare value'), p2: rightFor('Agree a date') } },
        },
      })
      .expect(200)).body as AttemptView;
    expect(result).toMatchObject({ score: 10, maxScore: 10, passed: true });
    const mcqResult = result.results!.find((r) => r.questionId === mcq.id)!;
    expect(mcqResult.translations.hi).toEqual({ correctAnswer: 'पूछें कि वे किससे तुलना कर रहे हैं', explanation: 'पहले तुलना समझें।' });
    expect(mcqResult.correctAnswer).toBe('Ask what they compare it with');
  });

  it('takes a language version off without touching the original or the results', async () => {
    const after = (await api(owner).del(`/learning/modules/${course.id}/translations/hi`).expect(200)).body as LearningModuleDetail;
    expect(after.languages).toEqual(['en']);
    expect(after.questionList.every((q) => !q.translations.hi)).toBe(true);
    expect(after.title).toBe('Handling price objections');
    // The course can also be written in Hindi from the start, with an English version.
    const hiCourse = (await api(owner).patch(`/learning/modules/${course.id}`, { contentLanguage: 'hi' }).expect(200)).body as LearningModuleDetail;
    expect(hiCourse).toMatchObject({ contentLanguage: 'hi', languages: ['hi'] });
  });

  it('says plainly when no AI provider is set up for the optional translation', async () => {
    const ai = await api(owner).post(`/learning/modules/${course.id}/translate`, { from: 'hi', to: 'en' });
    expect([503, 403]).toContain(ai.status);
    expect(ai.body.error.code).toMatch(/^AI_/);
    expect((await api(owner).post(`/learning/modules/${course.id}/translate`, { from: 'hi', to: 'hi' }).expect(400)).body.error.code).toBe('LEARNING_TRANSLATE_SAME');
  });
});
