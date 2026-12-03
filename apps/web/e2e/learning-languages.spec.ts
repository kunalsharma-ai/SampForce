import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import { signUp } from './helpers';

/*
 * Course languages and links of any kind (ADR 0114) in the browser. The author pastes the test in Hindi, turns the
 * Hindi into Hinglish without AI and saves both; the learner switches the course, the test and the result between
 * English, हिन्दी and Hinglish with the same answers and marks. A pasted video link fills the lesson in (title,
 * description, chapters) and a new course can start from a link. The provider look-up itself is covered by the API
 * tests; here the link details are a fixed answer so the page is tested without reaching YouTube.
 */

const ORIGIN = { origin: 'http://localhost:3000' };
const PREVIEW_DIR = process.env.PREVIEW_DIR;

test.use({ reducedMotion: 'reduce', viewport: { width: 1366, height: 900 }, deviceScaleFactor: PREVIEW_DIR ? 2 : 1 });

async function call<T = Record<string, unknown>>(req: APIRequestContext, method: 'get' | 'post' | 'put' | 'patch', path: string, data?: object): Promise<T> {
  const res = method === 'get' ? await req.get(`/api/v1${path}`) : await req[method](`/api/v1${path}`, { data: data ?? {}, headers: ORIGIN });
  expect(res.ok(), await res.text()).toBe(true);
  return res.json() as Promise<T>;
}

async function shot(page: Page, name: string, target?: string) {
  if (!PREVIEW_DIR) return;
  await page.waitForTimeout(500);
  if (target) await page.locator(target).first().screenshot({ path: `${PREVIEW_DIR}/${name}.png` });
  else await page.screenshot({ path: `${PREVIEW_DIR}/${name}.png`, fullPage: true });
}

const HINDI_TEST = `प्रश्न 1. जब ग्राहक कहे कि कीमत ज़्यादा है, तो आप पहले क्या करते हैं?
A) छूट दें
B) पूछें कि वे किससे तुलना कर रहे हैं
उत्तर: B
व्याख्या: पहले तुलना समझें।

प्रश्न 2. किसी भी पिच से पहले _____ आती है।
उत्तर: खोज`;

/** What the look-up of a YouTube link answers, as the API's own tests check it does. */
const VIDEO_INFO = {
  url: 'https://www.youtube.com/watch?v=SalesTrain01',
  provider: 'YOUTUBE',
  videoId: 'SalesTrain01',
  embedUrl: 'https://www.youtube-nocookie.com/embed/SalesTrain01?rel=0',
  title: 'Sales Communication Essentials',
  thumbnailUrl: null,
  durationSeconds: 754,
  author: 'SampForce Academy',
  captions: 'AVAILABLE',
  note: 'Read the video’s captions (English).',
  description: "How to keep a sales conversation on the buyer's needs.\n\n0:00 Introduction\n1:15 Ask before you pitch\n5:30 Handling price objections\n\nhttps://example.org/checklist\n#sales",
  chapters: [
    { seconds: 0, title: 'Introduction' },
    { seconds: 75, title: 'Ask before you pitch' },
    { seconds: 330, title: 'Handling price objections' },
  ],
  tags: ['sales', 'objections'],
  publishedAt: '2026-10-05T00:00:00.000Z',
};

test('course languages: paste in Hindi, Hinglish without AI, the learner switch, and links that fill lessons', async ({ page }) => {
  test.setTimeout(240_000);
  await signUp(page, `Learning Languages ${Date.now()}`);
  await page.evaluate(() => {
    localStorage.setItem('dealflow:preferences', JSON.stringify({ state: { theme: 'light', motion: 'off' }, version: 0 }));
    localStorage.removeItem('sampforce:learning-lang');
  });

  const m = await call<{ id: string }>(page.request, 'post', '/learning/modules', { title: 'Handling price objections', subject: 'Price', description: 'What to say when the price is questioned.' });
  await call(page.request, 'post', `/learning/modules/${m.id}/lessons`, { title: 'The essentials', kind: 'TEXT', body: 'Ask what the buyer compares the price with before you talk about a discount. '.repeat(5) });
  await call(page.request, 'post', `/learning/modules/${m.id}/questions/import`, {
    questions: [
      { type: 'MCQ', text: 'What do you do first when a buyer says the price is too high?', options: [{ id: 'a', text: 'Offer a discount' }, { id: 'b', text: 'Ask what they compare it with' }], correctOptionIds: ['b'], marks: 4, explanation: 'Understand the comparison first.' },
      { type: 'FILL_BLANK', text: 'Before any pitch comes _____.', blanks: [['discovery']], marks: 2 },
    ],
  });

  // ── The author pastes the Hindi test; the options land on the same letters, so the right answers stay ──
  await page.goto(`/app/learning/manage/${m.id}?step=languages`);
  const langs = page.locator('[data-course-languages]');
  await expect(langs).toBeVisible();
  await expect(page.locator('[data-language-tab="hi"]')).toHaveAttribute('aria-selected', 'true');
  await page.locator('[data-tool="paste"]').click();
  await page.locator('[data-paste-version-text]').fill(HINDI_TEST);
  await page.locator('[data-paste-version-fill]').click();
  await expect(page.locator('[data-language-note]')).toContainText('2');
  const q1 = page.locator('[data-version-question]').first();
  await expect(q1.locator('input').nth(1)).toHaveValue('पूछें कि वे किससे तुलना कर रहे हैं');
  await page.locator('#cl-title').fill('कीमत पर आपत्तियाँ');
  await page.locator('#cl-about').fill('जब कीमत पर सवाल हो तो क्या कहें।');
  await shot(page, '01-languages-hindi-pasted');
  await page.locator('[data-version-save]').click();
  await expect(page.locator('[data-language-tab="hi"]')).toContainText('saved');
  const saved = await call<{ languages: string[]; questionList: { translations: { hi?: { options?: Record<string, string>; blanks?: string[][] } } }[] }>(page.request, 'get', `/learning/modules/${m.id}`);
  expect(saved.languages).toEqual(['en', 'hi']);
  expect(saved.questionList[0]!.translations.hi?.options).toEqual({ a: 'छूट दें', b: 'पूछें कि वे किससे तुलना कर रहे हैं' });
  expect(saved.questionList[1]!.translations.hi?.blanks).toEqual([['खोज']]);

  // ── Hinglish from the Hindi, by SampForce's own rules ──
  await page.locator('[data-language-tab="hinglish"]').click();
  await page.locator('[data-tool="romanise"]').click();
  await expect(page.locator('#cl-title')).toHaveValue('Kimat par aapattiyan');
  await shot(page, '02-languages-hinglish-from-hindi');
  await page.locator('[data-version-save]').click();
  await expect(page.locator('[data-language-tab="hinglish"]')).toContainText('saved');
  await expect(page.locator('[data-step="languages"]')).toContainText('Hinglish');
  await shot(page, '03-languages-step', '[data-steps]');

  // ── The learner switches the course to Hindi; the choice is remembered for the test ──
  await call(page.request, 'post', `/learning/modules/${m.id}/publish`);
  const player = await call<{ lessons: { id: string }[] }>(page.request, 'post', `/learning/modules/${m.id}/enrol`);
  await page.goto(`/app/learning/${m.id}`);
  const sw = page.locator('[data-language-switch]').first();
  await expect(sw.locator('[data-language]')).toHaveCount(3);
  await sw.locator('[data-language="hi"]').click();
  await expect(page.getByRole('heading', { name: 'कीमत पर आपत्तियाँ' })).toBeVisible();
  await shot(page, '04-learner-course-in-hindi');
  await call(page.request, 'put', `/learning/modules/${m.id}/lessons/${player.lessons[0]!.id}/progress`, { done: true });

  const attempt = await call<{ id: string; questions: { id: string; type: string }[] }>(page.request, 'post', `/learning/modules/${m.id}/attempts`);
  await page.goto(`/app/learning/${m.id}/attempts/${attempt.id}`);
  await expect(page.locator('[data-language-switch] [data-language="hi"]')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByText('जब ग्राहक कहे कि कीमत ज़्यादा है, तो आप पहले क्या करते हैं?')).toBeVisible();
  await expect(page.getByText('पूछें कि वे किससे तुलना कर रहे हैं')).toBeVisible();
  await shot(page, '05-test-in-hindi');
  await page.locator('[data-language-switch] [data-language="hinglish"]').click();
  await expect(page.getByText('Poochhen ki ve kisase tulana kar rahe hain')).toBeVisible();
  await shot(page, '06-test-in-hinglish');

  // Answers given in Hindi are marked with the original key.
  const [mcq, blank] = [attempt.questions.find((q) => q.type === 'MCQ')!, attempt.questions.find((q) => q.type === 'FILL_BLANK')!];
  await call(page.request, 'post', `/learning/attempts/${attempt.id}/submit`, { answers: { [mcq.id]: { optionIds: ['b'] }, [blank.id]: { blanks: ['खोज'] } } });
  await page.locator('[data-language-switch] [data-language="hi"]').click();
  await page.reload();
  await expect(page.locator('[data-result="passed"]')).toBeVisible();
  await expect(page.getByText('पहले तुलना समझें।')).toBeVisible();
  await shot(page, '07-result-in-hindi');

  // ── A pasted link fills the lesson: title, about, source and chapters, all still editable ──
  await page.route('**/api/v1/learning/video/inspect', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(VIDEO_INFO) }));
  const draft = await call<{ id: string }>(page.request, 'post', '/learning/modules', { title: 'Video course' });
  await page.goto(`/app/learning/manage/${draft.id}?step=lessons`);
  await expect(page.locator('[data-add-lesson="video"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#lrn-video-url').fill(VIDEO_INFO.url);
  await page.locator('[data-inspect-video]').click();
  await expect(page.locator('[data-video-filled]')).toContainText('3');
  await expect(page.locator('#lrn-video-title')).toHaveValue('Sales Communication Essentials');
  await expect(page.locator('[data-chapter-row]')).toHaveCount(3);
  await expect(page.locator('#lx-comment')).toHaveValue("How to keep a sales conversation on the buyer's needs.");
  await expect(page.locator('#lx-source')).toHaveValue(/SampForce Academy/);
  await shot(page, '08-video-link-filled');
  await page.locator('[data-add-video]').click();
  await expect(page.locator('[data-lesson-row="Sales Communication Essentials"]')).toBeVisible();

  // ── A new course from a link ──
  await page.goto('/app/learning');
  await page.locator('[data-library-new]').click();
  await page.locator('#lrn-new-link').fill(VIDEO_INFO.url);
  await page.locator('[data-new-link-fill]').click();
  await expect(page.locator('[data-new-link-found]')).toBeVisible();
  await expect(page.locator('#lrn-new-title')).toHaveValue('Sales Communication Essentials');
  await page.locator('[data-new-language]').selectOption('hi');
  await shot(page, '09-new-course-from-link', '[role="dialog"]');
});
