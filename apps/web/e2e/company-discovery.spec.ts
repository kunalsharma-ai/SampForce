import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { signUp } from './helpers';
import { expectCleanLayout, setMode } from './layout-check';

/*
 * Company Discovery (ADR 0119), end to end: a saved profile finds fresh companies from the free sources (the local
 * stand-in, api/test/fixtures/discovery-fixture.ts), never ones already in the CRM; a converted card leaves and the
 * company is in Companies; Not relevant and Put back; own filter options; daily limits up to each free maximum. Every
 * screen is checked for overlapping or cut-off text on a computer and a phone, in light and dark.
 */

const ORIGIN = { origin: 'http://localhost:3000' };
const PREVIEW_DIR = process.env.PREVIEW_DIR;

test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: PREVIEW_DIR ? 2 : 1 });

async function pick(page: Page, field: string, value: string) {
  const box = page.getByRole('dialog').getByRole('combobox', { name: field, exact: true });
  await box.fill(value);
  await box.press('Enter');
  await expect(page.getByRole('dialog').getByRole('list', { name: `${field}: selected` })).toContainText(value);
}

async function shot(page: Page, name: string) {
  if (!PREVIEW_DIR) return;
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${PREVIEW_DIR}/${name}.png`, fullPage: name.includes('full') });
}

test('finds fresh companies by a saved profile and converts them into Companies', async ({ page }) => {
  test.setTimeout(180_000);
  await signUp(page, `Discovery ${Date.now()}`);
  // Already in the CRM: never suggested.
  const res = await page.request.post('/api/v1/companies', { data: { name: 'Existing CRM Co', country: 'IN', website: 'https://existing-crm-co.example' }, headers: ORIGIN });
  expect(res.ok(), await res.text()).toBe(true);

  await page.getByRole('navigation', { name: 'Main' }).locator('[data-nav-section="modules"]').getByRole('link', { name: /^Company Discovery/ }).click();
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 1, name: 'Company Discovery' })).toBeVisible();
  await expect(main.getByText('Find fresh companies that are not in your CRM yet')).toBeVisible();
  await expectCleanLayout(page, 'main');
  await shot(page, '01-welcome-desktop');

  await main.getByRole('button', { name: 'Create your first profile' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Profile name').fill('Healthcare research, India');
  await pick(page, 'Industries', 'Healthcare');
  await pick(page, 'Services & segments', 'Market Research');
  // A value of your own, remembered for next time.
  await pick(page, 'Services & segments', 'Patient panels');
  await pick(page, 'Countries', 'India');
  await pick(page, 'Leave out companies that mention', 'logistics');
  await shot(page, '02-profile-editor-desktop');
  await dialog.getByRole('button', { name: 'Save and find companies' }).click();
  await expect(dialog).toBeHidden();

  // The new profile searches by itself; the first companies arrive as cards.
  const cards = main.getByTestId('discovery-card');
  await expect(cards.first()).toBeVisible({ timeout: 30_000 });
  await expect(main.getByRole('listitem', { name: 'Medivista Insights' })).toBeVisible();
  await expect(main.getByRole('listitem', { name: 'Sunrise Health Research' })).toBeVisible();
  expect(await cards.count()).toBeLessThanOrEqual(20);
  // Already in the CRM, directories, other industries, excluded words and other countries never show.
  for (const bad of ['Existing CRM Co', 'Northwind Steelworks', 'Ironclad Logistics', 'UK Health Insight', 'LinkedIn', 'Justdial', 'Top 10']) await expect(main.getByText(bad)).toHaveCount(0);
  const medivista = main.getByRole('listitem', { name: 'Medivista Insights' });
  await expect(medivista).toContainText('medivista-insights.example');
  await expect(medivista).toContainText('Pune');
  await expect(medivista).toContainText('Healthcare');
  await expect(medivista).toContainText('via Wikidata');
  await expectCleanLayout(page, 'main');
  // Cards fade in once; check colours after they have arrived.
  await page.waitForFunction(() => document.getAnimations().every((x) => x.playState !== 'running'));
  const axe = await new AxeBuilder({ page }).include('main').withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(axe.violations.map((v) => `${v.id} ${v.nodes[0]?.target} ${v.nodes[0]?.failureSummary}`)).toEqual([]);
  await shot(page, '03-cards-desktop');
  await shot(page, '03-cards-desktop-full');

  // Convert: the card leaves by itself and the company is in Companies.
  await medivista.getByRole('button', { name: 'Convert Medivista Insights into a company' }).click();
  await expect(main.getByRole('status').filter({ hasText: 'Medivista Insights is now in Companies' })).toBeVisible();
  await expect(main.getByRole('listitem', { name: 'Medivista Insights' })).toHaveCount(0);
  await shot(page, '04-after-convert-desktop');
  await main.getByRole('tab', { name: /^Converted/ }).click();
  await expect(main.getByText('Medivista Insights')).toBeVisible();
  await main.getByRole('tab', { name: /^New/ }).click();

  // Not relevant, then Put back.
  const sunrise = main.getByRole('listitem', { name: 'Sunrise Health Research' });
  await sunrise.getByRole('button', { name: 'Mark Sunrise Health Research not relevant' }).click();
  await expect(main.getByRole('listitem', { name: 'Sunrise Health Research' })).toHaveCount(0);
  await main.getByRole('tab', { name: /^Not relevant/ }).click();
  await expect(main.getByText('Sunrise Health Research')).toBeVisible();
  await main.getByRole('button', { name: 'Put back' }).first().click();
  await main.getByRole('tab', { name: /^New/ }).click();
  await expect(main.getByRole('listitem', { name: 'Sunrise Health Research' })).toBeVisible();

  // The converted company is a real company, with the website and industry from discovery.
  await page.goto('/app/companies');
  await expect(page.getByRole('main').getByRole('link', { name: 'Medivista Insights' }).first()).toBeVisible();

  // Phone: same cards, nothing overlaps or runs off the screen.
  await page.goto('/app/company-discovery');
  await expect(cards.first()).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expectCleanLayout(page, 'main');
  await shot(page, '05-top-phone');
  await cards.first().scrollIntoViewIfNeeded();
  await shot(page, '06-cards-phone');
  // Light mode too.
  await setMode(page, 'light');
  await page.reload();
  await expect(cards.first()).toBeVisible();
  await expectCleanLayout(page, 'main');
  await cards.first().scrollIntoViewIfNeeded();
  await shot(page, '07-cards-phone-light');
  await page.setViewportSize({ width: 1440, height: 900 });
  await expectCleanLayout(page, 'main');
  await shot(page, '08-cards-desktop-light');
});

test('keeps your own filter options and lets the admin raise daily limits to each free maximum', async ({ page }) => {
  test.setTimeout(120_000);
  await signUp(page, `Discovery Limits ${Date.now()}`);
  await page.goto('/app/company-discovery');
  const main = page.getByRole('main');

  // Manage filters: add an option of your own, rename and hide a ready-made one.
  await main.getByRole('button', { name: 'Manage filters' }).click();
  const filters = page.getByRole('dialog');
  await filters.getByRole('tab', { name: 'Services & segments' }).click();
  await filters.getByRole('textbox', { name: 'Add a new option' }).fill('Hospital audits');
  await filters.getByRole('button', { name: 'Add' }).click();
  await filters.getByRole('textbox', { name: 'Search this list' }).fill('Hospital audits');
  await expect(filters.getByText('Added by you')).toBeVisible();
  await filters.getByRole('textbox', { name: 'Search this list' }).fill('Patient Research');
  await filters.getByRole('button', { name: 'Rename Patient Research' }).click();
  await filters.getByRole('textbox', { name: 'New name for Patient Research' }).fill('Patient insight');
  await filters.getByRole('button', { name: 'Save' }).click();
  await filters.getByRole('textbox', { name: 'Search this list' }).fill('Patient insight');
  await expect(filters.getByText('Ready-made, renamed from Patient Research')).toBeVisible();
  await filters.getByRole('button', { name: 'Hide Patient insight' }).click();
  await expect(filters.getByText(/Hidden/)).toBeVisible();
  await expectCleanLayout(page, '[role="dialog"]');
  await shot(page, '09-manage-filters-desktop');
  await page.keyboard.press('Escape');

  // The new option is offered in a profile.
  await main.getByRole('button', { name: 'Create your first profile' }).click();
  const editor = page.getByRole('dialog');
  await editor.getByRole('combobox', { name: 'Services & segments', exact: true }).fill('Hospital au');
  await expect(page.getByRole('option', { name: 'Hospital audits' })).toBeVisible();
  // The full ready-made lists: every industry, and who companies serve.
  const industries = editor.getByRole('combobox', { name: 'Industries', exact: true });
  await industries.click();
  const industryList = page.getByRole('listbox');
  for (const name of ['Market Research', 'Digital Marketing', 'Information Technology', 'IT Services & Outsourcing', 'Finance', 'Healthcare']) await expect(industryList.getByRole('option', { name, exact: true })).toBeAttached();
  expect(await industryList.getByRole('option').count()).toBeGreaterThanOrEqual(100);
  await shot(page, '12-industries-list-desktop');
  const audience = editor.getByRole('combobox', { name: 'Who they serve', exact: true });
  // The industries list is still open over it, as for a person who tabs on.
  await audience.focus();
  for (const name of ['B2B (businesses)', 'B2C (consumers)', 'SMEs & small businesses', 'Doctors & physicians']) await expect(page.getByRole('listbox').getByRole('option', { name, exact: true })).toBeAttached();
  await audience.fill('Doctors');
  await page.getByRole('listbox').getByRole('option', { name: 'Doctors & physicians', exact: true }).click();
  await expect(editor.getByRole('list', { name: 'Who they serve: selected' })).toContainText('Doctors & physicians');
  await shot(page, '13-who-they-serve-desktop');
  await page.keyboard.press('Escape');
  await editor.getByRole('button', { name: 'Cancel' }).click();

  // Limits & sources: raise to the maximum, which the server keeps.
  await main.getByRole('button', { name: 'Limits & sources' }).click();
  const settings = page.getByRole('dialog');
  await settings.getByRole('button', { name: 'Maximum (2,000)' }).click();
  const wikidata = settings.getByRole('listitem').filter({ hasText: 'Wikidata' });
  await expect(wikidata).toContainText('Free maximum: 2,000 a day');
  await wikidata.getByRole('button', { name: 'Use maximum' }).click();
  await expect(settings.getByRole('spinbutton', { name: 'Searches a day for Wikidata' })).toHaveValue('2000');
  // Typing above the maximum stops at the maximum.
  await settings.getByRole('spinbutton', { name: 'Searches a day for OpenStreetMap' }).fill('99999');
  await expect(settings.getByRole('spinbutton', { name: 'Searches a day for OpenStreetMap' })).toHaveValue('300');
  // One click checks every source that is set up.
  await settings.getByRole('button', { name: 'Check all sources' }).click();
  await expect(settings.getByRole('listitem').filter({ hasText: 'Wikidata' }).getByRole('status')).toContainText('Working');
  await expect(settings.getByRole('listitem').filter({ hasText: 'OpenStreetMap' }).getByRole('status')).toBeVisible();
  // Test uses the address typed in the box, before it is saved.
  const searxngBox = settings.getByLabel('SearXNG address');
  await searxngBox.fill('https://nowhere.discovery.test');
  await settings.getByRole('button', { name: 'Test', exact: true }).click();
  await expect(settings.getByRole('status').filter({ hasText: 'status 404' }).first()).toBeVisible();
  await expect(settings.getByText('Add the SearXNG address first.')).toHaveCount(0);
  await searxngBox.fill('');
  await settings.getByRole('button', { name: 'Test', exact: true }).click();
  await expect(settings.getByRole('status').filter({ hasText: /SearXNG|answered|works|found/i }).first()).toBeVisible();
  await settings.getByRole('button', { name: 'Save settings' }).click();
  await expect(settings.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();
  await expectCleanLayout(page, '[role="dialog"]');
  await shot(page, '10-limits-desktop');
  const saved = await (await page.request.get('/api/v1/company-discovery/settings', { headers: ORIGIN })).json();
  expect(saved).toMatchObject({ companiesPerDay: 2000, limits: expect.objectContaining({ wikidata: 2000, osm: 300 }) });

  await page.setViewportSize({ width: 390, height: 844 });
  await expectCleanLayout(page, '[role="dialog"]');
  await shot(page, '11-limits-phone');
});

test('deletes a profile from its own header', async ({ page }) => {
  await signUp(page, `Discovery delete ${Date.now()}`);
  const body = { name: 'Old campaign', industries: ['Healthcare'], services: [], countries: ['IN'], includeKeywords: [], excludeKeywords: [], autoRefill: false };
  for (const name of ['Old campaign', 'Keep this one']) {
    const res = await page.request.post('/api/v1/company-discovery/profiles', { data: { ...body, name }, headers: ORIGIN });
    expect(res.ok(), await res.text()).toBe(true);
  }
  await page.goto('/app/company-discovery');
  const main = page.getByRole('main');
  const profiles = main.getByRole('navigation', { name: 'Discovery profiles' });
  await profiles.getByRole('button', { name: /Old campaign/ }).click();
  await main.getByRole('button', { name: 'Delete profile Old campaign' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Delete “Old campaign”?' })).toBeVisible();
  await expectCleanLayout(page, '[role="dialog"]');
  await shot(page, '14-delete-profile-desktop');
  await dialog.getByRole('button', { name: 'Delete profile' }).click();
  await expect(dialog).toBeHidden();
  await expect(profiles.getByRole('button', { name: /Old campaign/ })).toHaveCount(0);
  await expect(profiles.getByRole('button', { name: /Keep this one/ })).toBeVisible();
});
