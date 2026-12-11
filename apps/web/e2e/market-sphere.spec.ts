import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { signUp } from './helpers';
import { expectCleanLayout } from './layout-check';

/*
 * MarketSphere (ADR 0136), end to end against the real API and database: the dashboard counts real contacts, the
 * Industry > Department > Job title cards drill down to the people with breadcrumbs, several cards open together (OR)
 * and Clear all resets, the directory downloads only the filtered people, a filter saves as a segment, and
 * "Create campaign" checks who can be emailed and hands only them to Campaigns (no sending here). Also: the contact
 * form's job title picks its department from Master Data.
 */

const ORIGIN = { origin: 'http://localhost:3000' };
const PREVIEW_DIR = process.env.PREVIEW_DIR;

test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: PREVIEW_DIR ? 2 : 1 });

async function shot(page: Page, name: string) {
  if (!PREVIEW_DIR) return;
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${PREVIEW_DIR}/${name}.png` });
}

async function axe(page: Page) {
  const r = await new AxeBuilder({ page }).include('main').analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
}

async function seed(page: Page) {
  const post = async (path: string, data: object) => {
    const r = await page.request.post(`/api/v1${path}`, { data, headers: ORIGIN });
    expect(r.ok(), await r.text()).toBe(true);
    return (await r.json()) as { id: string };
  };
  const binary = await post('/companies', { name: 'Binary Labs', country: 'IN', industries: ['Information Technology'] });
  const medi = await post('/companies', { name: 'MediCore', country: 'IN', industries: ['Healthcare', 'Information Technology'] });
  const bank = await post('/companies', { name: 'Rupee Bank', country: 'IN', industries: ['Banking'] });
  await post('/contacts', { firstName: 'Asha', lastName: 'Rao', companyId: binary.id, email: 'asha@binary.example', phone: '+91 98200 11111', jobTitle: 'HR Manager', department: 'Human Resources', remarks: 'Met at the expo' });
  await post('/contacts', { firstName: 'Ravi', lastName: 'Iyer', companyId: medi.id, email: 'ravi@medicore.example', jobTitle: 'HR Manager' });
  await post('/contacts', { firstName: 'Neha', lastName: 'Shah', companyId: binary.id, jobTitle: 'HR Manager' });
  await post('/contacts', { firstName: 'Omar', lastName: 'Ali', companyId: binary.id, email: 'omar@binary.example', jobTitle: 'HR Manager', marketingConsent: 'OPTED_OUT' });
  await post('/contacts', { firstName: 'Vikram', lastName: 'Das', companyId: bank.id, email: 'vikram@rupee.example', jobTitle: 'Chief Financial Officer' });
  await post('/contacts', { firstName: 'Kiran', lastName: 'Mehta', companyId: medi.id, email: 'kiran@medicore.example', jobTitle: 'Software Engineer' });
}

test('drills from industry to people, downloads, saves a segment and hands eligible people to Campaigns', async ({ page }) => {
  test.setTimeout(240_000);
  await signUp(page, `Sphere ${Date.now()}`);
  await seed(page);

  // The menu item opens the dashboard with real counts.
  await page.getByRole('navigation', { name: 'Main' }).locator('[data-nav-section="modules"]').getByRole('link', { name: /^MarketSphere/ }).click();
  await expect(page).toHaveURL(/\/app\/market-sphere$/);
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 1, name: /MarketSphere/ })).toBeVisible();
  // The first visit of a new workspace seeds its Master Data lists (~8,000 designations) before counting: allow for a slow CI machine.
  await expect(main.getByRole('link', { name: /Total contacts\s*6/ })).toBeVisible({ timeout: 30_000 });
  await expect(main.getByRole('link', { name: /Total companies\s*3/ })).toBeVisible();
  await expect(main.getByRole('link', { name: /Contacts missing email\s*1/ })).toBeVisible();
  await expectCleanLayout(page, 'main');
  await axe(page);
  await shot(page, '01-dashboard');

  // Industry > Department > Job title > people, with breadcrumbs.
  await main.getByRole('navigation', { name: 'MarketSphere sections' }).getByRole('link', { name: 'Industry Explorer' }).click();
  await expect(main.getByRole('heading', { level: 2, name: /^Industries/ })).toBeVisible();
  await expect(main.getByRole('button', { name: /^Information Technology/ })).toBeVisible();
  await expectCleanLayout(page, 'main');
  await axe(page);
  await shot(page, '02-industries');
  await main.getByRole('button', { name: /^Information Technology/ }).click();
  await expect(main.getByRole('heading', { level: 2, name: /^Departments/ })).toBeVisible();
  const crumbs = main.getByRole('navigation', { name: 'Breadcrumb' });
  await expect(crumbs).toContainText('Information Technology');
  await shot(page, '03-departments');
  await main.getByRole('button', { name: /^Human Resource/ }).first().click();
  await expect(main.getByRole('heading', { level: 2, name: /^Designations/ })).toBeVisible();
  await expect(main.getByRole('button', { name: /^Software Engineer/ })).toHaveCount(0);
  // HR Manager is another name of Human Resource Manager: one Designation list (ADR 0151).
  await main.getByRole('button', { name: /^Human Resource Manager/ }).click();
  const people = main.getByRole('region', { name: 'Contacts' });
  await expect(people.getByRole('row', { name: /Asha Rao/ })).toBeVisible();
  await expect(people.getByRole('row', { name: /Asha Rao/ })).toContainText('98200');
  await expect(people.getByRole('row', { name: /Asha Rao/ })).toContainText('Met at the expo');
  await expect(people.getByRole('row', { name: /Vikram Das/ })).toHaveCount(0);
  await expect(crumbs.getByRole('listitem')).toHaveCount(5);
  await expectCleanLayout(page, 'main');
  await axe(page);
  await shot(page, '04-people');

  // Back up a level from the breadcrumb, then Clear all.
  await crumbs.getByRole('link', { name: 'Industries' }).click();
  await expect(main.getByRole('heading', { level: 2, name: /^Industries/ })).toBeVisible();

  // Several cards together: Information Technology OR Banking.
  await main.getByRole('checkbox', { name: 'Select Information Technology' }).check();
  await main.getByRole('checkbox', { name: 'Select Banking' }).check();
  await main.getByRole('button', { name: 'Open the chosen together' }).click();
  await expect(main.getByText(/any of these/)).toBeVisible();
  await expect(main.getByText('Within a level: any of the chosen (OR). Across levels: all must match (AND).')).toBeVisible();
  await shot(page, '05-combined');
  await main.getByRole('button', { name: 'Clear all' }).click();
  await expect(main.getByText(/any of these/)).toHaveCount(0);

  // Directory: filter by job title, download a CSV of exactly those people.
  await main.getByRole('navigation', { name: 'MarketSphere sections' }).getByRole('link', { name: 'Contact Directory' }).click();
  await page.goto('/app/market-sphere/directory?titles=HR%20Manager');
  await expect(main.getByRole('region', { name: 'Contacts' })).toContainText('4 contacts');
  await expectCleanLayout(page, 'main');
  await axe(page);
  await shot(page, '06-directory');
  await main.getByRole('button', { name: 'Download' }).first().click();
  const dl = page.getByRole('dialog');
  await expect(dl).toContainText('4 contacts match');
  await dl.getByText('CSV', { exact: true }).click();
  await shot(page, '07-download');
  const [file] = await Promise.all([page.waitForEvent('download'), dl.getByRole('button', { name: 'Download' }).click()]);
  const csv = readFileSync((await file.path())!, 'utf8');
  expect(csv).toContain('Asha Rao');
  expect(csv).toContain('Neha Shah');
  expect(csv).not.toContain('Vikram Das');

  // Save the filter as a segment, then find it in Saved Segments.
  await main.getByRole('button', { name: 'Save segment' }).first().click();
  const seg = page.getByRole('dialog');
  await seg.getByLabel('Segment name').fill('HR managers');
  await seg.getByText('Static (snapshot)').click();
  await seg.getByRole('button', { name: 'Save segment' }).click();
  await expect(page).toHaveURL(/\/app\/market-sphere\/segments/);
  await expect(main.getByRole('heading', { level: 2, name: 'HR managers' })).toBeVisible();
  await expectCleanLayout(page, 'main');
  await axe(page);
  await shot(page, '08-segments');

  // Create campaign: only people who can be emailed are handed over (no email and opted out are left out).
  await page.goto('/app/market-sphere/directory?titles=HR%20Manager');
  await main.getByRole('button', { name: 'Create campaign' }).first().click();
  const camp = page.getByRole('dialog');
  const go = camp.getByRole('button', { name: /Continue in Campaigns with 2/ });
  await expect(go).toBeEnabled();
  await shot(page, '09-campaign');
  await go.click();
  await expect(page).toHaveURL(/\/app\/campaigns\?view=create&audience=marketsphere/);
  const handoff = await page.evaluate(() => JSON.parse(sessionStorage.getItem('sampforce.campaignAudience') ?? 'null'));
  expect(handoff.source).toBe('marketsphere');
  expect(handoff.contactIds).toHaveLength(2);
});

test('the other screens load cleanly and the contact form picks a department for a job title', async ({ page }) => {
  test.setTimeout(180_000);
  await signUp(page, `Sphere Screens ${Date.now()}`);
  await seed(page);
  const main = page.getByRole('main');
  for (const [path, name, heading] of [
    ['/app/market-sphere/departments', '10-department-explorer', /^Departments/],
    ['/app/market-sphere/titles', '11-title-explorer', /^Designations/],
    ['/app/market-sphere/targeting', '12-targeting', null],
    ['/app/market-sphere/reports', '13-reports', null],
    ['/app/market-sphere/settings', '14-settings', 'How contacts are sorted'],
  ] as const) {
    await page.goto(path);
    await expect(main.getByRole('heading', { level: 1, name: /MarketSphere/ })).toBeVisible();
    if (heading) await expect(main.getByRole('heading', { level: 2, name: heading })).toBeVisible({ timeout: 30_000 });
    await page.waitForLoadState('networkidle');
    await expectCleanLayout(page, 'main');
    await axe(page);
    await shot(page, name);
  }

  // Contact form: a job title from Master Data fills its department.
  await page.goto('/app/contacts');
  await main.getByRole('button', { name: /New contact|Create contact/ }).first().click();
  const form = page.getByRole('dialog');
  await form.getByLabel('First name *').fill('Dev');
  await form.getByLabel('Designation').fill('Chief Financial Officer');
  await expect(form.getByLabel('Department')).not.toHaveValue('');
  await shot(page, '15-contact-form');
});
