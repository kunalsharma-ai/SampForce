import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { signUp } from './helpers';

/** Set PREVIEW_DIR to save screenshots of the new screens (used for previews). */
const PREVIEW_DIR = process.env.PREVIEW_DIR;
test.use({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 }, deviceScaleFactor: PREVIEW_DIR ? 2 : 1 });

const shot = async (page: Page, name: string) => {
  if (PREVIEW_DIR) await page.screenshot({ path: `${PREVIEW_DIR}/${name}.png`, fullPage: true });
};

async function expectNoA11yViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => `${n.target.join(' ')} ${n.failureSummary ?? ''}`).join(', ')}`)).toEqual([]);
}

/**
 * The Mobile Configuration Center (ADR 0072, M2), through the screens: the Super Workspace names the app, hides a
 * field from Executives, previews each level and publishes. What phones then receive is checked in the API tests.
 */
test('the Super Workspace configures the app, previews each level and publishes a version', async ({ page }) => {
  test.setTimeout(90_000);
  await signUp(page, `Config ${Date.now().toString(36)}`);
  await page.goto('/app/settings/mobile');
  await page.getByRole('link', { name: 'Open the Configuration Center' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Mobile configuration' })).toBeVisible();
  await expect(page.getByText('Not published yet: phones use the standard layout')).toBeVisible();

  // Step 1: name and colour, and switch off a module.
  await page.getByLabel('App name').fill('Field Force');
  await page.getByRole('textbox', { name: 'Main colour' }).fill('#E11D48');
  await page.getByRole('checkbox', { name: 'Sales reports' }).uncheck();
  await expect(page.getByText('Unsaved changes', { exact: true })).toBeVisible();
  await shot(page, '05-config-modules');
  await expectNoA11yViolations(page);

  // Step 2: Executives may not see a lead's website.
  await page.getByRole('button', { name: /Fields$/ }).click();
  await page.getByLabel('Module').selectOption('companies');
  await page.getByLabel('Workspace level').selectOption('EXECUTIVE');
  const website = page.getByRole('checkbox', { name: 'Website: View' });
  await expect(website).toBeChecked();
  await website.uncheck();
  await expect(page.getByRole('checkbox', { name: 'Website: Edit' })).not.toBeChecked();
  await shot(page, '06-config-fields');
  await expectNoA11yViolations(page);
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByText('Saved, not published', { exact: true })).toBeVisible();

  // Steps 3 and 4 are there to change; the defaults stand.
  await page.getByRole('button', { name: /Workspace permissions$/ }).click();
  await expect(page.getByRole('table', { name: 'Workspace permissions' })).toBeVisible();
  await page.getByRole('button', { name: /Dashboard and navigation$/ }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard cards' })).toBeVisible();
  await shot(page, '07-config-dashboard');
  await expectNoA11yViolations(page);

  // Step 5: one phone per level, each with the new name.
  await page.getByRole('button', { name: /Preview$/ }).click();
  await expect(page.getByRole('figure')).toHaveCount(3);
  await expect(page.getByRole('figure').filter({ hasText: 'Executive Workspace' }).getByText('Field Force')).toBeVisible();
  await shot(page, '08-config-preview');
  await expectNoA11yViolations(page);

  // Step 6: publish with a note; the version list shows it as live.
  await page.getByRole('button', { name: /Publish$/ }).first().click();
  await page.getByLabel('What changed (optional)').fill('Website hidden from executives');
  await page.getByRole('button', { name: 'Publish to phones' }).click();
  await expect(page.getByText('Version 1 is live')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Published versions' }).getByText('“Website hidden from executives”')).toBeVisible();
  await shot(page, '09-config-published');
  await expectNoA11yViolations(page);

  const center = await (await page.request.get('/api/v1/mobile-config')).json();
  expect(center.published.version).toBe(1);
  expect(center.draft.branding).toMatchObject({ appName: 'Field Force', primaryColor: '#E11D48' });
  expect(center.draft.modules.reports.enabled).toBe(false);
  expect(center.draft.fields.companies.website.EXECUTIVE).toEqual({ view: false, edit: false, create: false, delete: false });
});

/**
 * The app's look, sounds, welcome and sign-in rules (ADR 0122): the Super Workspace limits the colour themes, gives
 * approvals a different sound, writes a banner, shortens sessions and picks quick actions; the preview follows.
 */
test('the Super Workspace sets the app’s themes, sounds, banner, sign-in rules and quick actions', async ({ page }) => {
  test.setTimeout(90_000);
  await signUp(page, `Look ${Date.now().toString(36)}`);
  await page.goto('/app/settings/mobile/configure');
  await expect(page.getByRole('heading', { level: 1, name: 'Mobile configuration' })).toBeVisible();

  await page.getByRole('button', { name: /Appearance$/ }).click();
  for (const p of ['Our brand', 'Ocean', 'Forest', 'Sunset', 'Midnight']) await page.getByRole('checkbox', { name: p, exact: true }).uncheck();
  await page.getByLabel('Starting colour theme').selectOption('aurora');
  await page.getByLabel('Starting mode').selectOption('dark');
  await shot(page, '20-config-appearance');
  await expectNoA11yViolations(page);

  await page.getByRole('button', { name: /Notification sounds$/ }).click();
  await page.getByLabel('Approvals: sound').selectOption('bell');
  await page.getByRole('checkbox', { name: 'Chat messages: vibrate' }).uncheck();
  await shot(page, '21-config-sounds');
  await expectNoA11yViolations(page);

  await page.getByRole('button', { name: /Welcome and banner$/ }).click();
  await page.getByRole('checkbox', { name: 'Show the banner' }).check();
  await page.getByLabel('Banner text').fill('Quarter close: log every RFQ today');
  await page.getByLabel('Style').selectOption('warning');
  await page.getByLabel('Line under the greeting').fill('Let’s win the day');
  await shot(page, '22-config-welcome');
  await expectNoA11yViolations(page);

  await page.getByRole('button', { name: /Sign-in and quick actions$/ }).click();
  await page.getByLabel('Remembered phones stay signed in (days)').fill('14');
  await page.getByLabel('Other phones stay signed in (hours)').fill('8');
  await page.getByRole('checkbox', { name: 'Ask for approval' }).check();
  await shot(page, '23-config-sign-in');
  await expectNoA11yViolations(page);
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByText('Saved, not published', { exact: true })).toBeVisible();

  // The preview uses the starting colour theme and shows the banner and the quick actions.
  await page.getByRole('button', { name: /Preview$/ }).click();
  const exec = page.getByRole('figure').filter({ hasText: 'Executive Workspace' });
  await expect(exec.getByText('Quarter close: log every RFQ today')).toBeVisible();
  await expect(exec.getByLabel('Quick actions').getByText('Ask for approval')).toBeVisible();

  const center = await (await page.request.get('/api/v1/mobile-config')).json();
  expect(center.draft.appearance).toMatchObject({ palettes: ['ember', 'aurora'], defaultPalette: 'aurora', defaultMode: 'dark' });
  expect(center.draft.sounds.categories.approval.sound).toBe('bell');
  expect(center.draft.sounds.categories.message.vibrate).toBe(false);
  expect(center.draft.welcome.banner).toMatchObject({ enabled: true, text: 'Quarter close: log every RFQ today', tone: 'warning' });
  expect(center.draft.security).toMatchObject({ rememberDays: 14, sessionHours: 8 });
  expect(center.draft.quickActions.EXECUTIVE).toContain('ask_approval');
});

/**
 * Role dashboards (ADR 0123): the Super Workspace chooses each level's sections, figures, order, opening period and
 * refresh. What the phone then gets back from /mobile/insights is checked in the API tests.
 */
test('the Super Workspace sets up the Manager’s role dashboard', async ({ page }) => {
  test.setTimeout(90_000);
  await signUp(page, `Insights ${Date.now().toString(36)}`);
  await page.goto('/app/settings/mobile/configure');
  await expect(page.getByRole('heading', { level: 1, name: 'Mobile configuration' })).toBeVisible();

  await page.getByRole('button', { name: /Role dashboards$/ }).click();
  await page.getByLabel('Workspace level').selectOption('MANAGER');
  await page.getByLabel('Opens on').selectOption('30d');
  await page.getByLabel('Refresh').selectOption('300');
  const sections = page.getByRole('list', { name: 'Sections' });
  await sections.getByRole('checkbox', { name: /^No activity/ }).uncheck();
  await sections.getByRole('checkbox', { name: /^What to do next/ }).check();
  // A Super-only section is never offered to managers.
  await expect(sections.getByText('Manager comparison', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Move Targets up' }).click();
  const figures = page.getByRole('list', { name: 'Chosen figures' });
  await figures.getByRole('listitem').filter({ hasText: 'Meetings' }).getByRole('button', { name: 'Remove' }).click();
  await page.getByRole('button', { name: '+ Deals lost' }).click();
  await shot(page, '24-config-role-dashboards');
  await expectNoA11yViolations(page);
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByText('Saved, not published', { exact: true })).toBeVisible();

  const center = await (await page.request.get('/api/v1/mobile-config')).json();
  const manager = center.draft.insights.MANAGER;
  expect(manager).toMatchObject({ defaultPeriod: '30d', refreshSeconds: 300 });
  expect(manager.sections).not.toContain('inactive');
  expect(manager.sections).toContain('queue');
  expect(manager.sections.indexOf('targets')).toBeLessThan(manager.sections.indexOf('kpis'));
  expect(manager.kpis).not.toContain('meetings');
  expect(manager.kpis.at(-1)).toBe('deals_lost');
  expect(center.draft.dashboard.MANAGER.map((c: { card: string }) => c.card)).toContain('role_dashboard');
});
