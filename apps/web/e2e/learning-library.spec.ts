import { readFileSync } from 'node:fs';
import { join as joinPath } from 'node:path';
import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import { signUp } from './helpers';

/*
 * The course library (ADR 0109) in the browser. The Super Workspace sees every course it made in the library, drafts
 * too; makes a playlist of courses in an order; takes a course, writes a note at a moment in the lesson, rates the
 * course and downloads the notes as Word, PDF and TXT; reads who attempted it, their marks, notes and feedback in the
 * course's Progress step; sees the course on the home dashboard; and deletes every course at once, published or not.
 */

const ORIGIN = { origin: 'http://localhost:3000' };
const PREVIEW_DIR = process.env.PREVIEW_DIR;
const LESSON = readFileSync(joinPath(__dirname, '../../api/src/learning/fixtures/sales-communication.txt'), 'utf8');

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

test('course library, playlists, notes downloads, feedback, course progress and deleting every course', async ({ page }) => {
  test.setTimeout(240_000);
  await signUp(page, `Learning Library ${Date.now()}`);
  await page.evaluate(() => localStorage.setItem('dealflow:preferences', JSON.stringify({ state: { theme: 'light', motion: 'off' }, version: 0 })));

  // Three courses: one published with an assessment, two left as drafts.
  const titles = ['Handling price objections with procurement teams', 'Consultative selling', 'GDPR basics for fieldwork'];
  const ids: string[] = [];
  for (const title of titles) {
    const m = await call<{ id: string }>(page.request, 'post', '/learning/modules', { title, subject: 'Research sales', description: 'Keep the price firm by talking about the buyer’s goals.' });
    await call(page.request, 'post', `/learning/modules/${m.id}/lessons`, { title: 'Read: the essentials', kind: 'TEXT', body: LESSON });
    ids.push(m.id);
  }
  const gen = await call<{ created: { id: string }[] }>(page.request, 'post', `/learning/modules/${ids[0]}/generate`, { types: ['MCQ', 'TRUE_FALSE'], count: 4 });
  await call(page.request, 'post', `/learning/modules/${ids[0]}/questions/review`, { ids: gen.created.map((q) => q.id), approve: true });
  await call(page.request, 'post', `/learning/modules/${ids[0]}/publish`);

  // ── The library shows every course, drafts too, for the workspace that made them ──
  await page.goto('/app/learning');
  const library = page.locator('[data-course-library]');
  await expect(library).toBeVisible();
  await expect(library.locator('[data-library-card]')).toHaveCount(3);
  await expect(library.locator('[data-library-card][data-status="DRAFT"]')).toHaveCount(2);
  await library.locator('[data-library-search]').fill('GDPR');
  await expect(library.locator('[data-library-card]')).toHaveCount(1);
  await library.locator('[data-library-search]').fill('');
  await shot(page, '01-course-library');

  // ── A playlist of courses, in order ──
  await page.getByRole('tab', { name: /Playlists/ }).click();
  await page.locator('[data-new-playlist]').click();
  const form = page.locator('[data-playlist-form]');
  await form.getByLabel('Name').fill('New joiner essentials');
  await form.locator('[data-add-course]').filter({ hasText: 'Consultative selling' }).click();
  await form.locator('[data-add-course]').filter({ hasText: 'Handling price objections' }).click();
  // Put the published course first.
  await form.locator('[data-playlist-order] li').nth(1).getByRole('button', { name: 'Move up' }).click();
  await expect(form.locator('[data-playlist-order] li').first()).toContainText('Handling price objections');
  await shot(page, '02-new-playlist', '[data-playlist-form]');
  await form.locator('[data-save-playlist]').click();
  const playlist = page.locator('[data-playlist="New joiner essentials"]');
  await expect(playlist).toBeVisible();
  await expect(playlist.locator('[data-playlist-course]').first()).toContainText('Handling price objections');
  await shot(page, '03-playlists');

  // ── Taking the course: a note at a moment, feedback, and the notes downloaded ──
  await page.goto(`/app/learning/${ids[0]}`);
  await page.getByRole('button', { name: 'Start learning' }).click();
  await expect(page.locator('[data-notes]')).toBeVisible();
  await page.locator('#lrn-note').fill('Anchor on the buyer’s goal before talking about price.');
  await page.locator('[data-save-note]').click();
  await expect(page.locator('[data-my-notes]')).toContainText('Anchor on the buyer’s goal');
  await page.locator('[data-star="4"]').click();
  await page.locator('#lrn-feedback').fill('Clear and practical. More role-play would help.');
  await page.locator('[data-save-feedback]').click();
  await expect(page.locator('[data-feedback]')).toContainText('Your feedback was saved');
  for (const [format, ext] of [['docx', '.docx'], ['pdf', '.pdf'], ['txt', '.txt']] as const) {
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator(`[data-notes] [data-notes-format="${format}"]`).click()]);
    expect(download.suggestedFilename()).toMatch(new RegExp(`\\${ext}$`));
  }
  await shot(page, '04-notes-and-feedback', '[data-notes]');

  // ── Who attempted it, their marks, notes and feedback ──
  await page.goto(`/app/learning/manage/${ids[0]}?step=progress`);
  const progress = page.locator('[data-course-progress]');
  await expect(progress).toBeVisible();
  await expect(progress.locator('[data-status-strip]')).toBeVisible();
  const row = progress.locator('[data-progress-row="Test Person"]');
  await expect(row.locator('[data-attempts]')).toHaveText('0 / 3');
  await expect(progress.locator('[data-feedback-list]')).toContainText('More role-play would help');
  await row.locator('[data-view-notes]').click();
  await expect(page.locator('[data-notes-list]')).toContainText('Anchor on the buyer’s goal');
  await page.keyboard.press('Escape');
  await shot(page, '05-course-progress');

  // ── The course on the home dashboard ──
  await page.goto('/app');
  await expect(page.locator('[data-learning-dashboard] [data-learning-mine]')).toContainText('Handling price objections');

  // ── Delete every course at once, the published one too ──
  await page.goto('/app/learning');
  await library.locator('[data-select-courses]').click();
  await library.locator('[data-pick-all]').click();
  await expect(library.locator('[data-picked-count]')).toContainText('3');
  await library.locator('[data-bulk-delete]').click();
  await shot(page, '06-delete-all-courses', '[data-bulk-bar]');
  await library.locator('[data-bulk-delete-yes]').click();
  await expect(library.locator('[data-library-notice]')).toContainText('3 courses deleted');
  await expect(library.locator('[data-library-card]')).toHaveCount(0);
});
