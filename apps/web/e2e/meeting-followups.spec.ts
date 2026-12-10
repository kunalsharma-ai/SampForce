import { expect, type Page, test } from '@playwright/test';
import { signUp } from './helpers';

/*
 * Follow-up meetings (ADR 0146, part 5): from a held meeting, "Book a follow-up" opens the meeting form with the same
 * company, people and host, and the date, time and objective the MOM gave for the next meeting. The two meetings link
 * to each other.
 */

const ORIGIN = { origin: 'http://localhost:3000' };
const PREVIEW_DIR = process.env.PREVIEW_DIR;
const TZ = 'Asia/Kolkata';

test.use({ reducedMotion: 'reduce', viewport: { width: 1440, height: 1000 }, deviceScaleFactor: PREVIEW_DIR ? 2 : 1, timezoneId: TZ });

async function call(page: Page, method: 'post' | 'put', path: string, data: unknown) {
  const res = await page.request[method](`/api/v1${path}`, { headers: ORIGIN, data });
  expect(res.ok(), await res.text()).toBe(true);
  return res.json();
}

test('books a follow-up from the meeting page, prefilled from the MOM, and links both meetings', async ({ page }) => {
  test.setTimeout(90_000);
  await signUp(page, 'Frequent Research');
  const binary = await call(page, 'post', '/companies', { name: 'Binary Research', domain: 'binary.example' });
  const start = new Date(Date.now() - 3 * 3_600_000);
  start.setUTCMinutes(0, 0, 0);
  const first = await call(page, 'post', '/meeting-center', {
    title: 'Discovery call',
    meetingType: 'discovery',
    companyId: binary.id,
    startAt: start.toISOString(),
    endAt: new Date(start.getTime() + 3_600_000).toISOString(),
    timeZone: TZ,
    platform: 'EXTERNAL',
    platformName: 'Zoom',
    participants: [{ name: 'Priya Shah', email: 'priya@binary.example', designation: 'Director', role: 'decision_maker' }],
  });
  const next = new Date(Date.now() + 30 * 86_400_000).toLocaleDateString('en-CA', { timeZone: TZ });
  await call(page, 'put', `/meeting-center/${first.id}/mom`, { objective: 'Panel needs', nextMeeting: { date: next, time: '15:00', objective: 'Review the pilot', participants: '', status: 'proposed' } });

  await page.goto(`/app/meetings/${first.id}`);
  const box = page.getByRole('region', { name: 'Follow-up meetings' }).or(page.locator('section', { has: page.getByRole('heading', { name: 'Follow-up meetings' }) }));
  await expect(box.getByText('No follow-up booked yet.')).toBeVisible();
  await box.getByRole('button', { name: 'Book a follow-up' }).click();
  const form = page.getByRole('dialog', { name: 'Book a follow-up meeting' });
  await expect(form.getByLabel('Meeting title')).toHaveValue('Follow-up meeting – Binary Research');
  await expect(form.getByLabel('Date')).toHaveValue(next);
  await expect(form.getByLabel('Start time')).toHaveValue('15:00');
  await expect(form.getByLabel('Agenda')).toHaveValue('Review the pilot');
  await expect(form.getByLabel('Name').first()).toHaveValue('Priya Shah');
  if (PREVIEW_DIR) await page.screenshot({ path: `${PREVIEW_DIR}/16-book-follow-up.png` });
  await form.getByRole('button', { name: 'Save meeting' }).click();

  await expect(page.getByRole('heading', { name: 'Follow-up meeting – Binary Research', level: 1 })).toBeVisible();
  await expect(page.getByRole('link', { name: /Discovery call/ })).toBeVisible();
  await page.getByRole('link', { name: /Discovery call/ }).click();
  await expect(page.getByRole('heading', { name: 'Discovery call', level: 1 })).toBeVisible();
  await expect(page.getByRole('link', { name: /Follow-up meeting – Binary Research/ })).toBeVisible();
  await expect(page.getByText(/^Follow-up MTG-\d{5} booked for/)).toBeVisible();
});
