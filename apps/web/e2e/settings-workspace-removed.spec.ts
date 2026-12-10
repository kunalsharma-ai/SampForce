import { expect, test } from '@playwright/test';
import { signUp } from './helpers';

/*
 * Settings no longer has a Workspace section (2026-12-09). What only lived there moved, and still saves:
 * language & region and calling hours to My profile, the AI sales profile to My Organization > Profile.
 * Theme Studio keeps mode, motion and density. Close company stays on Settings for the owner.
 */

test.use({ reducedMotion: 'reduce' });

test('Settings has no Workspace section; its personal and sales settings live on My profile and My Organization', async ({ page }) => {
  await signUp(page, 'Moved Settings Org');

  // Settings: eight link sections, no workspace forms, Close company still there for the owner.
  await page.goto('/app/settings');
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
  await expect(page.locator('[data-settings-section]')).toHaveCount(8);
  await expect(page.locator('[data-settings-section="workspace"]')).toHaveCount(0);
  for (const gone of ['Workspace name', 'Brand colour', 'Default currency', 'Organisation name in emails']) await expect(main.getByLabel(gone)).toHaveCount(0);
  await expect(page.getByTestId('regional-settings')).toHaveCount(0);
  await expect(page.getByTestId('contact-times-settings')).toHaveCount(0);
  await expect(page.locator('[data-close-company]')).toBeVisible();

  // My profile: language & region and calling hours, both saved to the account.
  await page.goto('/app/profile');
  const regional = page.getByTestId('regional-settings');
  await expect(regional.getByRole('heading', { name: 'Language & region' })).toBeVisible();
  await regional.getByLabel('Formats').selectOption('en-GB');
  await regional.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByTestId('regional-status')).toBeVisible();
  const times = page.getByTestId('contact-times-settings');
  await times.getByLabel('Your time zone').selectOption('Europe/London');
  await times.getByRole('button', { name: 'Save' }).click();
  await expect(times.getByRole('status')).toHaveText('Saved.');
  await page.reload();
  await expect(page.getByTestId('regional-settings').getByLabel('Formats')).toHaveValue('en-GB');
  await expect(page.getByTestId('contact-times-settings').getByLabel('Your time zone')).toHaveValue('Europe/London');

  // My Organization > Profile: the sales profile the AI emails are written with.
  await page.goto('/app/my-organization?tab=profile#sales-profile');
  const sales = page.locator('[data-sales-profile]');
  await expect(sales.getByLabel('Services')).toBeEnabled();
  await sales.getByLabel('Services').fill('Online surveys\nB2B panels');
  await sales.getByLabel('Value proposition').fill('Verified respondents in 40 countries.');
  await sales.getByRole('button', { name: 'Save sales profile' }).click();
  await expect(sales.getByRole('status')).toHaveText('Saved.');
  const saved = await (await page.request.get('/api/v1/tenants/current/sales-profile')).json();
  expect(saved.services).toEqual(['Online surveys', 'B2B panels']);

  // Theme Studio still opens from the Settings path for mode, motion and density.
  await page.goto('/app/settings/appearance');
  await expect(page.getByRole('group', { name: 'Motion' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Interface density' })).toBeVisible();
});
