import AxeBuilder from '@axe-core/playwright';
import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import { signUp } from './helpers';

const ORIGIN = { origin: 'http://localhost:3000' };
/** Set PREVIEW_DIR to save screenshots of each screen. */
const PREVIEW_DIR = process.env.PREVIEW_DIR;

test.use({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 }, deviceScaleFactor: PREVIEW_DIR ? 2 : 1, timezoneId: 'Asia/Kolkata', locale: 'en-GB' });

async function shot(page: Page, name: string, locator?: string) {
  if (!PREVIEW_DIR) return;
  await page.waitForTimeout(400);
  if (locator) await page.locator(locator).evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 88));
  await page.screenshot({ path: `${PREVIEW_DIR}/${name}.png` });
}

async function send(req: APIRequestContext, method: 'post' | 'patch', path: string, data: object) {
  const res = await req[method](`/api/v1${path}`, { data, headers: ORIGIN });
  expect(res.ok(), await res.text()).toBe(true);
  return res.status() === 204 ? null : res.json();
}

/** Time to the second, with the zone: "15:51:38 GMT+5:30". */
const TO_THE_SECOND = /\d{2}:\d{2}:\d{2} GMT\+5:30/;

/*
 * The time log (ADR 0126): every change, by whom and exactly when, to the second in the viewer's time zone; filters
 * by person, record, action and time frame; one record's history on its page.
 */
test('the time log shows who changed what, to the second, and filters by person, record, action and time', async ({ page }) => {
  test.setTimeout(120_000);
  const stamp = Date.now();
  await signUp(page, `Time Log ${stamp}`);
  const company = await send(page.request, 'post', '/companies', { name: `Kantar Panels ${stamp}` });
  await send(page.request, 'patch', `/companies/${company.id}`, { industry: 'Market research', website: 'https://kantar.example.com' });
  // A change whose module writes no entry of its own: the log records it all the same.
  await send(page.request, 'post', '/calls/favorites', { companyId: company.id, on: true });

  await page.goto('/app/administration');
  const log = page.locator('[data-audit-log]');
  await expect(log.getByRole('heading', { name: 'Time log' })).toBeVisible();
  // Chromium names India's zone by its older alias.
  await expect(log).toContainText(/Times are to the second, in your time zone \(Asia\/(Kolkata|Calcutta)\)\./);
  const edited = log.locator('[data-audit-entry="company.updated"]');
  await expect(edited.locator('[data-audit-time]')).toHaveText(TO_THE_SECOND);
  await expect(edited.locator('[data-audit-when]')).toContainText(/\w{3}, \d{1,2} \w{3} \d{4}/);
  await expect(edited.locator('[data-audit-changes]')).toContainText('Industry: none → Market research');
  await expect(log.locator('[data-audit-entry="call.favorite_added"]')).toContainText('Call: favorite added');
  await expect(log.locator('[data-audit-entry="call.favorite_added"] [data-audit-changes]')).toContainText(`Company: Kantar Panels ${stamp}`);
  await expect(log.locator('[data-audit-entry="call.favorite_added"] [data-audit-actor]')).toContainText('Test Person');
  await shot(page, '01-time-log', '[data-audit-log]');

  // Only what this person changed, on companies.
  await log.getByLabel('Person').selectOption({ label: 'Test Person' });
  await log.getByLabel('Record', { exact: true }).selectOption({ label: 'Company' });
  await log.getByLabel('Action', { exact: true }).selectOption({ label: 'Changed' });
  await expect(log.locator('[data-audit-entry]')).toHaveCount(1);
  await expect(log.locator('[data-audit-entry="company.updated"]')).toBeVisible();
  await shot(page, '02-time-log-filtered', '[data-audit-log]');

  // One record's history, from its name.
  await log.getByRole('button', { name: 'Clear filters' }).click();
  await edited.locator('[data-audit-record] button').click();
  await expect(log.locator('[data-audit-record-filter]')).toContainText(`Kantar Panels ${stamp}`);
  await expect(log.locator('[data-audit-entry]')).toHaveCount(3);

  // A time frame that ends before the edit leaves it out.
  await log.getByRole('button', { name: 'Clear filters' }).click();
  await log.getByLabel('To').fill('2020-01-01T09:30:15');
  await expect(log.getByText('Nothing recorded matches these filters.')).toBeVisible();
  await log.getByRole('button', { name: 'Clear filters' }).click();

  const axe = await new AxeBuilder({ page }).include('[data-audit-log]').withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(axe.violations.map((v) => `${v.id} ${v.nodes[0]?.target}`)).toEqual([]);

  // The spreadsheet has the date and the time to the second in the viewer's zone.
  const download = page.waitForEvent('download');
  await log.getByRole('button', { name: 'Download as spreadsheet' }).click();
  const file = await (await download).path();
  const { readFileSync } = await import('node:fs');
  const csv = readFileSync(file, 'utf8');
  expect(csv).toContain('Date,Time,Time zone,Person');
  expect(csv).toMatch(/\d{2} \w{3} \d{4},\d{2}:\d{2}:\d{2},Asia\/(Kolkata|Calcutta),Test Person,/);

  // The company page shows its own history with exact times.
  await page.goto(`/app/companies/${company.id}`);
  const history = page.locator('[data-record-history]');
  await expect(history.locator('[data-history-entry="company.updated"]')).toContainText('Industry: none → Market research');
  await expect(history.locator('[data-history-entry="company.updated"] [data-history-when]')).toContainText(TO_THE_SECOND);
  await expect(history.locator('[data-history-entry="company.created"]')).toBeVisible();
  await shot(page, '03-company-change-history', '[data-record-history]');
});
