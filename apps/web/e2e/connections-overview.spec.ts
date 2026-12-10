import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { signUp } from './helpers';

/** Set PREVIEW_DIR to save screenshots of the new screens (used for previews). */
const PREVIEW_DIR = process.env.PREVIEW_DIR;
test.use({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 }, deviceScaleFactor: PREVIEW_DIR ? 2 : 1 });

const shot = async (page: Page, name: string, fullPage = false) => {
  if (PREVIEW_DIR) await page.screenshot({ path: `${PREVIEW_DIR}/${name}.png`, fullPage });
};

/**
 * "Your connections" (ADR 0110), the way Kunal (2026-12-02) uses it: the email server (SMTP) is connected from the
 * Integrations page in a panel, without jumping to another tab, and then shows in the one list of connections with
 * what was entered (password hidden), whether it works, a test, and the map. The SMTP stand-in on 127.0.0.1:4400 is
 * the e2e mail fixture.
 */
test('a connected email server shows in Your connections, set up and managed without leaving the page', async ({ page }) => {
  test.setTimeout(120_000);
  await signUp(page, 'Frequent Research Connections');
  await page.goto('/app/integrations');
  const hub = page.getByRole('main').locator('[data-integrations-hub]');
  await expect(hub.getByRole('heading', { name: 'Nothing connected yet' })).toBeVisible();
  await shot(page, '01-empty');

  // Add a connection lists only what SampForce gives every company (ADR 0142); Email (SMTP) goes to Communication
  // Settings. The older panel form (?open=smtp) still works for links made before.
  await hub.getByRole('button', { name: 'Add a connection' }).first().click();
  const panel = page.getByRole('dialog');
  await expect(panel.locator('[data-add-connection] [data-integration]')).toHaveCount(5);
  for (const key of ['sampbidx', 'sampconnect', 'sampconnect_calendar', 'smtp', 'website_enquiries']) await expect(panel.locator(`[data-integration="${key}"]`)).toBeVisible();
  await expect(panel.getByRole('searchbox', { name: 'Search integrations' })).toHaveCount(0);
  await shot(page, '02-add-a-connection');
  await panel.getByRole('link', { name: 'Connect Email (SMTP)' }).click();
  await expect(page).toHaveURL(/\/app\/communication-settings/);
  await page.goto('/app/integrations?open=smtp');
  const mail = panel.getByRole('region', { name: 'Your own email server' });
  await mail.getByLabel('SMTP server').fill('127.0.0.1');
  await mail.getByLabel('Encryption').selectOption('none');
  await mail.getByLabel('Port').fill('4400');
  await mail.getByLabel('From address').fill('sales@frequentresearch.test');
  await mail.getByLabel('From name (optional)').fill('Frequent Research');
  await mail.getByRole('button', { name: 'Check and save' }).click();
  await expect(mail.getByText('In use')).toBeVisible();
  await shot(page, '03-smtp-in-panel');

  // Close the panel. SMTP is managed in Communication Settings (ADR 0116): the server just saved moved there,
  // and one row here says how many there are, whether they work, and opens that page.
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/\/app\/integrations$/);
  const row = hub.locator('[data-connection-row="communication:email"]');
  await expect(row).toHaveAttribute('data-connection-state', 'connected');
  await expect(hub.locator('[data-connection-row="app:SMTP"]')).toHaveCount(0);
  await expect(hub.getByRole('button', { name: /Connections/ })).toContainText('1');
  await expect(hub.locator('[data-connection-map] [data-map-node="communication:email"]')).toBeVisible();
  await row.getByRole('button', { name: /1 email address/ }).click();
  const entered = row.getByRole('definition');
  await expect(row.getByRole('term').filter({ hasText: 'SMTP connections' })).toBeVisible();
  await expect(entered.filter({ hasText: /^1$/ }).first()).toBeVisible();
  const results = await new AxeBuilder({ page }).include('[data-integrations-hub]').withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
  await shot(page, '04-your-connections', true);

  // Open Communication Settings from the row: the server is there as the system sender.
  await row.getByRole('link', { name: 'Open Communication Settings' }).click();
  await expect(page).toHaveURL(/\/app\/communication-settings/);
  await page.getByRole('tab', { name: 'SMTP' }).click();
  await expect(page.getByText('sales@frequentresearch.test').first()).toBeVisible();
  await page.goto('/app/integrations');

  // Filters: nothing needs attention.
  await hub.getByRole('button', { name: /Needs attention/ }).click();
  await expect(hub.getByText('No connection matches this filter.')).toBeVisible();
  await hub.getByRole('button', { name: /Needs attention/ }).click();
  await expect(row).toBeVisible();

  // Links from elsewhere still work: the catalogue's Connect opens the panel, and the old Apps & servers tab opens.
  await page.goto('/app/integrations/catalogue');
  await page.getByRole('main').getByRole('searchbox', { name: 'Search integrations' }).fill('Email');
  await page.getByRole('main').getByRole('link', { name: 'Connect Email (SMTP)' }).click();
  await expect(page).toHaveURL(/\/app\/communication-settings/);
  await page.goto('/app/integrations?open=smtp');
  await expect(panel.getByRole('region', { name: 'Your own email server' })).toBeVisible();
  await page.goto('/app/integrations?tab=apps');
  await expect(page.getByRole('heading', { level: 2, name: 'Your own servers' })).toBeVisible();
});
