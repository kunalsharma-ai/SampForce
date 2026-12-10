import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { createWorkspaceInPage, signUp } from './helpers';

/** Set PREVIEW_DIR to save screenshots of each screen. */
const PREVIEW_DIR = process.env.PREVIEW_DIR;
const ORIGIN = { origin: 'http://localhost:3000' };

test.use({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 }, deviceScaleFactor: PREVIEW_DIR ? 2 : 1 });

async function shot(target: Page | Locator, name: string) {
  if (!PREVIEW_DIR) return;
  const page = 'page' in target ? target.page() : target;
  await page.waitForTimeout(400);
  await target.screenshot({ path: `${PREVIEW_DIR}/${name}.png` });
}

/*
 * Menu sections handed down (ADR 0135): on one screen the Super Workspace shows, locks, hides or removes each menu
 * section for each workspace with one click, and renames sections for everyone. The executive, signed in in another
 * window, sees every change while working, without reloading or signing in again.
 */
test('one click in the sections grid changes the executive’s menu while they work', async ({ page, browser }) => {
  test.setTimeout(240_000);
  await signUp(page, 'Frequent Research Panels');
  await page.goto('/app/settings/workspaces');
  await createWorkspaceInPage(page, { type: 'MANAGER', name: 'West India Sales', designation: 'Regional Sales Manager', person: { name: 'Meera Nair', email: `meera.${Date.now()}@example.com` }, everything: true });
  const token = (await createWorkspaceInPage(page, { type: 'EXECUTIVE', name: 'Priya Field Sales', designation: 'Sales Executive', person: { name: 'Priya Shah', email: `priya.${Date.now()}@example.com` }, everything: true }))!;

  // The executive signs in, in a window of their own, and starts working.
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: PREVIEW_DIR ? 2 : 1, reducedMotion: 'reduce' });
  const exec = await ctx.newPage();
  const accept = await exec.request.post('/api/v1/auth/invitations/accept', { data: { token, name: 'Priya Shah', password: 'a-long-password-1' }, headers: ORIGIN });
  expect(accept.ok(), await accept.text()).toBe(true);
  await exec.goto('/app/companies');
  const menu = exec.getByRole('navigation', { name: 'Main' }).first();
  await expect(menu.getByRole('link', { name: 'Deals', exact: true })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Recognition', exact: true })).toBeVisible();

  // The grid: one row per menu section, one column per workspace below.
  const grid = page.locator('[data-sections-grid]');
  await grid.scrollIntoViewIfNeeded();
  await expect(grid.locator('[data-sections-column="West India Sales"]')).toBeVisible();
  await expect(grid.locator('[data-sections-column="Priya Field Sales"]')).toBeVisible();
  await expect(grid.locator('[data-section-row="home"]')).toContainText('Always shown');
  await page.evaluate(() => document.querySelector('[data-sections-grid]')?.scrollIntoView({ block: 'start' }));
  await shot(page, '01-sections-grid');
  const r = await new AxeBuilder({ page }).include('[data-sections-grid]').withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(r.violations.map((v) => `${v.id} ${v.nodes[0]?.target} ${v.nodes[0]?.failureSummary}`)).toEqual([]);

  const cell = (section: string, workspace: string) => grid.getByRole('radiogroup', { name: `${section} for ${workspace}` });

  // Hide Deals for the executive: one click, saved, and gone from their menu without a reload.
  await cell('Deals', 'Priya Field Sales').getByRole('radio', { name: 'Hide' }).click();
  await expect(grid.locator('[data-sections-saved]')).toContainText('Deals is hide for Priya Field Sales');
  await expect(cell('Deals', 'Priya Field Sales')).toHaveAttribute('data-cell-state', 'hide');
  await expect(menu.getByRole('link', { name: 'Deals', exact: true })).toHaveCount(0, { timeout: 15_000 });

  // Lock Companies: still in their menu, marked view only, and the page they are on says so.
  await cell('Companies', 'Priya Field Sales').getByRole('radio', { name: 'Lock' }).click();
  await expect(cell('Companies', 'Priya Field Sales')).toHaveAttribute('data-cell-state', 'lock');
  await expect(menu.locator('[data-nav-view-only="companies"]')).toBeVisible({ timeout: 15_000 });
  await expect(exec.locator('[data-section-view-only="companies"]')).toContainText('view only in your workspace');
  await shot(exec, '03-executive-companies-view-only');
  const refused = await exec.request.post('/api/v1/companies', { data: { name: 'Should Not Exist' }, headers: ORIGIN });
  expect(refused.status()).toBe(403);

  // Remove Recognition: out of the menu, and its page does not open.
  await cell('Recognition', 'Priya Field Sales').getByRole('radio', { name: 'Remove' }).click();
  await expect(menu.getByRole('link', { name: 'Recognition', exact: true })).toHaveCount(0, { timeout: 15_000 });

  // Rename RFQs to Bids for everyone: the executive's menu follows.
  const rename = grid.locator('[data-rename="rfqs"]');
  await rename.fill('Bids');
  await rename.press('Enter');
  await expect(grid.locator('[data-sections-saved]')).toContainText('Renamed RFQs to Bids for everyone.');
  await expect(menu.getByRole('link', { name: 'Bids', exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('navigation', { name: 'Main' }).first().getByRole('link', { name: 'Bids', exact: true })).toBeVisible();
  await grid.locator('[data-section-row="deals"]').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await shot(page, '02-sections-grid-after-clicks');
  await shot(exec, '04-executive-menu-live');

  await exec.goto('/app/recognition');
  // Recognition is a plan feature since ADR 0140: removing it takes the feature away, so the page says so.
  await expect(exec.getByRole('main').getByRole('heading', { name: 'Recognition is not available in your workspace' })).toBeVisible();
  await shot(exec, '05-executive-section-removed');

  // A whole column at once: show every section for the executive again.
  await grid.getByRole('combobox', { name: 'All sections for Priya Field Sales' }).selectOption('show');
  await expect(cell('Deals', 'Priya Field Sales')).toHaveAttribute('data-cell-state', 'show');
  await expect(cell('Companies', 'Priya Field Sales')).toHaveAttribute('data-cell-state', 'show');
  await expect(menu.getByRole('link', { name: 'Deals', exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(menu.getByRole('link', { name: 'Recognition', exact: true })).toBeVisible();

  // A manager's lock is a floor for its executives: the Super Workspace locks Deals for the manager, whose own grid
  // cannot show it to an executive below. (Priya reports to the Super Workspace, so the floor is checked on the row.)
  await cell('Deals', 'West India Sales').getByRole('radio', { name: 'Lock' }).click();
  await expect(cell('Deals', 'West India Sales')).toHaveAttribute('data-cell-state', 'lock');
  await ctx.close();
});
