import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { signUp } from './helpers';

/*
 * The email pattern builder and the Email Verifier (ADR 0110), end to end: one known address teaches the company's
 * pattern, the missing addresses are built and checked against a local stand-in mail server (port 4410), and the
 * status icon next to each address shows the result on every page.
 */
const ORIGIN = { origin: 'http://localhost:3000' };
const PREVIEW_DIR = process.env.PREVIEW_DIR;

test.use({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 }, deviceScaleFactor: PREVIEW_DIR ? 2 : 1 });

async function post(page: Page, path: string, data: object) {
  const res = await page.request.post(`/api/v1${path}`, { data, headers: ORIGIN });
  expect(res.ok(), await res.text()).toBe(true);
  return res.json();
}

async function shot(page: Page, name: string) {
  if (PREVIEW_DIR) await page.screenshot({ path: `${PREVIEW_DIR}/${name}.png` });
}

test('builds missing addresses from a company’s pattern and verifies every address in the CRM', async ({ page }) => {
  test.setTimeout(150_000);
  await signUp(page, 'Frequent Research');
  const acme = await post(page, '/companies', { name: 'Acme Panels', industry: 'Market research', country: 'IN', city: 'Mumbai', website: 'https://www.acme.test', primaryEmail: 'info@acme.test' });
  await post(page, '/contacts', { firstName: 'Jane', lastName: 'Doe', jobTitle: 'Head of Research', email: 'jane.doe@acme.test', companyId: acme.id });
  await post(page, '/contacts', { firstName: 'Ravi', lastName: 'Kumar', jobTitle: 'Project Manager', companyId: acme.id });
  await post(page, '/contacts', { firstName: 'Tomás', lastName: 'Herrera', jobTitle: 'Fieldwork Lead', companyId: acme.id });
  await post(page, '/contacts', { firstName: 'Madonna', jobTitle: 'Advisor', companyId: acme.id });
  await post(page, '/contacts', { firstName: 'Owen', lastName: 'Price', email: 'owen@catchall.test' });

  // Before any check, the known address shows "Not checked".
  await page.goto(`/app/companies/${acme.id}`);
  const section = page.locator('#company-employees');
  await section.scrollIntoViewIfNeeded();
  await expect(section.getByText('Jane Doe')).toBeVisible();
  await expect(section.getByRole('button', { name: 'Email status: Not checked' })).toHaveCount(1);

  // The pattern builder learns first.last from Jane and proposes the rest.
  await section.getByRole('button', { name: 'Build emails from pattern' }).click();
  const dialog = page.getByRole('dialog', { name: 'Build emails from a pattern' });
  await expect(dialog.getByText('first.last@acme.test')).toBeVisible();
  await expect(dialog.getByText('ravi.kumar@acme.test', { exact: true })).toBeVisible();
  await expect(dialog.getByText('tomas.herrera@acme.test', { exact: true })).toBeVisible();
  await expect(dialog.getByText('Needs a last name')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Save 2 addresses' })).toBeEnabled();
  await shot(page, '01-pattern-builder');
  expect((await new AxeBuilder({ page }).include('[role="dialog"]').analyze()).violations).toEqual([]);

  // Another pattern previews at once; back to first.last and save.
  await dialog.getByLabel('Pattern', { exact: true }).selectOption('{f}{last}');
  await expect(dialog.getByText('rkumar@acme.test', { exact: true })).toBeVisible();
  await dialog.getByLabel('Pattern', { exact: true }).selectOption('{first}.{last}');
  await expect(dialog.getByText('ravi.kumar@acme.test', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Save 2 addresses' }).click();
  await expect(dialog.getByText('Saved 2 addresses.')).toBeVisible();
  await page.keyboard.press('Escape');

  // The background checks finish and the icons on the company page follow: Ravi exists, Tomás does not.
  await expect(section.getByRole('row', { name: /Ravi Kumar/ }).getByRole('button', { name: 'Email status: Valid' })).toBeVisible({ timeout: 30_000 });
  await expect(section.getByRole('row', { name: /Tomás Herrera/ }).getByRole('button', { name: 'Email status: Invalid' })).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => document.getElementById('company-employees')?.scrollIntoView({ block: 'center' }));
  await shot(page, '02-employees-with-status-icons');

  // The icon opens the details: built from a pattern, learned from Jane's address.
  await section.getByRole('row', { name: /Ravi Kumar/ }).getByRole('button', { name: 'Email status: Valid' }).click();
  const details = page.getByRole('dialog').filter({ hasText: 'ravi.kumar@acme.test' });
  await expect(details.getByText('The mail server confirmed this mailbox exists.')).toBeVisible();
  await expect(details.getByText('Built from the pattern first.last')).toBeVisible();
  await expect(details.getByText('Learned from jane.doe@acme.test')).toBeVisible();
  await shot(page, '03-status-details');
  await page.keyboard.press('Escape');

  // The Email Verifier lists every address in the CRM; Verify all checks the rest.
  await page.goto('/app/email-verifier');
  await expect(page.getByRole('heading', { name: 'Email Verifier', level: 1 })).toBeVisible();
  const table = page.getByRole('table', { name: 'Email addresses' });
  for (const email of ['info@acme.test', 'jane.doe@acme.test', 'ravi.kumar@acme.test', 'tomas.herrera@acme.test', 'owen@catchall.test']) await expect(table.getByRole('link', { name: email })).toBeVisible();
  await page.getByRole('button', { name: 'Verify all' }).click();
  await expect(page.locator('[data-email-row="owen@catchall.test"]').getByText('Accept-all')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[data-email-row="jane.doe@acme.test"]').getByText('Valid', { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[data-email-row="info@acme.test"]').getByText('Invalid', { exact: true })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Addresses by status' }).getByRole('button', { name: /Valid\s*2/ })).toBeVisible();
  await shot(page, '04-email-verifier');
  expect((await new AxeBuilder({ page }).include('main').analyze()).violations).toEqual([]);

  // A status tile filters the list.
  await page.getByRole('group', { name: 'Addresses by status' }).getByRole('button', { name: /Invalid/ }).click();
  await expect(table.getByRole('link', { name: 'tomas.herrera@acme.test' })).toBeVisible();
  await expect(table.getByRole('link', { name: 'jane.doe@acme.test' })).toHaveCount(0);

  // Any address can be checked on its own.
  await page.getByLabel('Check any address').fill('nobody@nomail.test');
  await page.getByRole('button', { name: 'Check', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'nobody@nomail.test' }).getByText('This domain has no mail server, so it cannot receive email.')).toBeVisible();

  // The contacts list shows the same icons.
  await page.goto('/app/contacts');
  await expect(page.getByRole('button', { name: 'Email status: Accept-all' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Email status: Valid' }).first()).toBeVisible();
  await shot(page, '05-contacts-list');

  // No sideways scroll on a phone-sized screen.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/app/email-verifier');
  await expect(page.getByRole('heading', { name: 'Email Verifier', level: 1 })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await shot(page, '06-email-verifier-phone');
});
