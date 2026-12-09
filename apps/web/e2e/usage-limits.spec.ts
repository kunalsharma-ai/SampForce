import { expect, type Page, test } from '@playwright/test';
import { setUsageLimits, setUsagePlans, signUp } from './helpers';

/**
 * Usage limits (ADR 0140): the Console sets how many times a plan, a client or a workspace may press a counted button
 * (Find details / Enrich, Find people, Discovery searches, email checks, campaign launches) per day, week, month or in
 * total. Once used up the button locks for everyone in that scope, says when it opens again and which plans allow
 * more, with a link to Billing. The API refuses the action anyway.
 */
const ORIGIN = { origin: 'http://localhost:3000' };
/** Set PREVIEW_DIR to save screenshots of each screen (used for previews). */
const PREVIEW_DIR = process.env.PREVIEW_DIR;

test.use({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 }, deviceScaleFactor: PREVIEW_DIR ? 2 : 1 });

async function shot(page: Page, name: string, locator: ReturnType<Page['locator']>) {
  if (!PREVIEW_DIR) return;
  await locator.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${PREVIEW_DIR}/${name}.png` });
}

test('the auto-fill button locks at the plan limit, says when it opens and offers plans with more', async ({ page }) => {
  test.setTimeout(90_000);
  await signUp(page, 'Usage Limits Org');
  await setUsagePlans(
    page,
    [
      { code: 'custom_e2e_basic', name: 'Basic Research', usage: { company_autofill: { day: 5 } } },
      { code: 'custom_e2e_pro', name: 'Pro Research', usage: { company_autofill: { day: 50 } } },
    ],
    'custom_e2e_basic',
  );
  const res = await page.request.post('/api/v1/companies', { data: { name: 'Limit Test Ltd' }, headers: ORIGIN });
  expect(res.ok(), await res.text()).toBe(true);
  const { id } = await res.json();

  // Four of five used: the button still works and says how many are left.
  await setUsageLimits(page, null, { company_autofill: 4 });
  await page.goto(`/app/companies/${id}`);
  const panel = page.locator('#company-autofill');
  await expect(panel.locator('[data-usage-left="company_autofill"]')).toHaveText('1 left today');

  // All five used: locked, with the reset time and the plans that allow more.
  await setUsageLimits(page, null, { company_autofill: 5 });
  await page.reload();
  const note = panel.locator('[data-usage-locked="company_autofill"]');
  await expect(note).toContainText('Limit reached: Company auto-fill.');
  await expect(note).toContainText('It opens again on');
  await expect(panel.locator('[data-usage-button="company_autofill"]')).toBeDisabled();
  await expect(note.getByRole('list', { name: 'Plans with more:' })).toContainText('Pro Research · 50 a day');
  await expect(note.getByRole('link', { name: 'Upgrade plan' })).toHaveAttribute('href', '/app/billing');
  await shot(page, '01-autofill-locked', panel);

  // The API refuses it too, with the same reset time.
  const refused = await page.request.post(`/api/v1/companies/${id}/enrich`, { headers: ORIGIN });
  expect(refused.status()).toBe(429);
  expect((await refused.json()).error.code).toBe('USAGE_LIMIT_REACHED');

  // The next day the count starts again and the button opens by itself.
  await setUsageLimits(page, null, { company_autofill: 0 });
  await page.reload();
  await expect(note).toHaveCount(0);
});

test('a client limit set by the Console locks Find people on the company page', async ({ page }) => {
  test.setTimeout(90_000);
  await signUp(page, 'Usage Client Org');
  const res = await page.request.post('/api/v1/companies', { data: { name: 'People Limit Ltd' }, headers: ORIGIN });
  const { id } = await res.json();
  await setUsageLimits(page, { people_finder: { day: 1 } }, { people_finder: 1 });
  await page.goto(`/app/companies/${id}`);
  const employees = page.locator('#company-employees');
  const button = employees.locator('[data-usage-button="people_finder"]');
  await expect(button).toBeDisabled();
  const note = employees.locator('[data-usage-locked="people_finder"]');
  await expect(note).toContainText('Limit reached: Find people.');
  // A client limit is the Console's: the upgrade link shows (no plan chips, since the plan itself has no limit).
  await expect(note.getByRole('link', { name: 'Upgrade plan' })).toBeVisible();
  await shot(page, '02-find-people-locked', note);
});
