import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { signUp } from './helpers';
import { expectCleanLayout, setMode } from './layout-check';

/*
 * Master Data > Manage lists (ADR 0128), end to end against the real API and database: the shipped lists are there,
 * a value added here is saved and counted, a value typed on a company before the list knew it shows up under "On
 * records but not in the list", a rename reaches the records, a used value can only be turned off, an unused one can
 * be deleted, a custom email pattern is checked and previewed, and a CSV import shows its preview before saving.
 */

const ORIGIN = { origin: 'http://localhost:3000' };
const PREVIEW_DIR = process.env.PREVIEW_DIR;

test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: PREVIEW_DIR ? 2 : 1 });

async function shot(page: Page, name: string) {
  if (!PREVIEW_DIR) return;
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${PREVIEW_DIR}/${name}.png` });
}

async function open(page: Page, section: string) {
  await page.getByRole('navigation', { name: 'Master data lists' }).getByRole('button', { name: new RegExp(`^${section.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( \\d+)?$`) }).click();
  await expect(page.getByRole('main').getByRole('heading', { level: 2, name: section })).toBeVisible();
}

test('manages the shared lists: add, usage, rename, turn off, delete, patterns and import', async ({ page }) => {
  test.setTimeout(180_000);
  await signUp(page, `Master ${Date.now()}`);
  const made = await page.request.post('/api/v1/companies', {
    data: { name: 'Orbit Panels Ltd', country: 'IN', industry: 'Space Tourism' },
    headers: ORIGIN,
  });
  expect(made.ok(), await made.text()).toBe(true);

  await page.getByRole('navigation', { name: 'Main' }).locator('[data-nav-section="modules"]').getByRole('link', { name: /^Master Data/ }).click();
  await expect(page).toHaveURL(/\/app\/master-data\/manage/);
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 1, name: 'Manage master data' })).toBeVisible();

  // Industries: the shipped list. The value typed on the company before the list knew it waits in Approvals
  // (ADR 0151): nothing joins a list until an administrator approves it.
  await open(page, 'Industries');
  // A workspace's first visit seeds its lists (8,000+ designations) and checks its records: give it time on CI.
  await expect(main.getByRole('row', { name: /Market Research/ })).toBeVisible({ timeout: 30_000 });
  await expect(main.getByText(/new values from imports, records or requests are waiting for approval/)).toBeVisible({ timeout: 30_000 });
  await expectCleanLayout(page, 'main');
  await shot(page, '01-industries');
  await main.getByRole('button', { name: 'Review them' }).click();
  await expect(main.getByRole('heading', { level: 2, name: /Approvals/ })).toBeVisible();
  const card = main.getByTestId('pending-row').filter({ hasText: 'Space Tourism' });
  await expect(card).toContainText('Found on records');
  await expect(card).toContainText('On 1 records now');
  await card.getByRole('button', { name: 'Approve & add' }).click();
  await card.getByRole('button', { name: 'Approve & add' }).last().click();
  await expect(main.getByText('Space Tourism approved and added. Everyone can pick it now.')).toBeVisible();
  await open(page, 'Industries');
  const dialog = page.getByRole('dialog');
  // The list has 160+ industries, shown 100 at a time: search finds the new one.
  await expect(main.getByText(/Showing 100 of 1\d\d/)).toBeVisible();
  await main.getByLabel('Search this list').fill('Space');
  const row = main.getByRole('row', { name: /Space Tourism/ });
  await expect(row).toBeVisible();
  await expect(row).toContainText('1');

  // Rename reaches the company.
  await row.getByRole('button', { name: 'Edit Space Tourism' }).click();
  await dialog.getByLabel('Name', { exact: true }).fill('Space Travel');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(main.getByText('Saved. 1 records now use the new name.')).toBeVisible();
  const company = await (await page.request.get('/api/v1/companies?q=Orbit', { headers: ORIGIN })).json();
  expect(JSON.stringify(company)).toContain('Space Travel');

  // In use: it cannot be deleted, only turned off.
  const used = main.getByRole('row', { name: /Space Travel/ });
  await expect(used.getByRole('button', { name: 'Delete Space Travel' })).toBeDisabled();
  await used.getByRole('button', { name: 'Turn off Space Travel' }).click();
  await expect(main.getByText('Space Travel is turned off. Records keep it; pickers no longer offer it.')).toBeVisible();

  // A new, unused value can be deleted.
  await main.getByRole('button', { name: 'Add industry' }).click();
  await dialog.getByLabel('Name', { exact: true }).fill('Quantum Widgets');
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(dialog).toBeHidden();
  await main.getByLabel('Search this list').fill('Quantum');
  page.once('dialog', (d) => void d.accept());
  await main.getByRole('row', { name: /Quantum Widgets/ }).getByRole('button', { name: 'Delete Quantum Widgets' }).click();
  await expect(main.getByText('Quantum Widgets deleted.')).toBeVisible();
  await expect(main.getByRole('row', { name: /Quantum Widgets/ })).toHaveCount(0);

  // Email patterns: a custom one is cleaned up and previewed with sample names.
  await open(page, 'Email patterns');
  await expect(main.getByRole('row', { name: /^first\.last \{first\}/ })).toBeVisible();
  await main.getByRole('button', { name: 'Add email pattern' }).click();
  await dialog.getByLabel('Name').fill('Initials then last');
  await dialog.getByLabel('Pattern').fill('{FirstInitial}{LastInitial}_{LastName}@company.com');
  await expect(dialog.getByRole('list', { name: 'Preview' })).toContainText('ps_sharma');
  await shot(page, '02-custom-email-pattern');
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(main.getByRole('row', { name: /Initials then last/ })).toContainText('{f}{l}_{last}');

  // Kunal's lists: departments belong to industries, 8,000+ designations belong to departments.
  await open(page, 'Departments');
  await expect(main.getByRole('row', { name: /Sales & Business Development Department/ })).toBeVisible();
  await shot(page, '07-departments');
  // Import designations from CSV: preview first, nothing saved until Import.
  await open(page, 'Designations');
  await expect(main.getByText(/Showing 100 of 8,\d\d\d/)).toBeVisible();
  await shot(page, '08-designations');
  await main.getByRole('button', { name: 'Import' }).click();
  await dialog.getByLabel('Choose a file').setInputFiles({
    name: 'designations.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('Designation,Department\nHead of Panels,Market Research\nPanel Recruiter,Field Operations Plus\n'),
  });
  await dialog.getByLabel('Create departments the file names that are not in the list').check();
  await dialog.getByRole('button', { name: 'Check the file' }).click();
  await expect(dialog.getByText(/Checked, nothing saved yet: 2 new/)).toBeVisible();
  await shot(page, '03-import-preview');
  await dialog.getByRole('button', { name: 'Import 2 rows' }).click();
  await expect(dialog.getByText(/Imported: 2 new, 0 changed/)).toBeVisible();
  await expect(dialog.getByText('New departments: Field Operations Plus')).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).first().click();
  await main.getByLabel('Search this list').fill('Panel');
  await expect(main.getByRole('row', { name: /Head of Panels/ })).toBeVisible();
  await expect(main.getByRole('row', { name: /Panel Recruiter/ })).toContainText('Field Operations Plus');

  // Time zones, and the screen in dark mode on a phone.
  await page.getByRole('navigation', { name: 'Master data lists' }).getByRole('button', { name: 'Time zones', exact: true }).click();
  await main.getByLabel('Search by country, city or offset').fill('Kolkata');
  await expect(main.getByRole('listitem').filter({ hasText: 'Asia/Kolkata' })).toBeVisible();
  const axe = await new AxeBuilder({ page }).include('main').analyze();
  expect(axe.violations).toEqual([]);
  await setMode(page, 'dark');
  await page.setViewportSize({ width: 390, height: 844 });
  // On a phone the lists are one dropdown instead of the side list.
  await main.getByLabel('List', { exact: true }).selectOption({ label: 'Industries' });
  await expect(main.getByRole('heading', { level: 2, name: 'Industries' })).toBeVisible();
  await shot(page, '04-phone-dark');
  await expectCleanLayout(page, 'main');
});

test('place pickers: flags, frequent countries, + Add state, postal code rules, time zone and two clocks', async ({ page }) => {
  test.setTimeout(150_000);
  await signUp(page, `Places ${Date.now()}`);
  for (const [name, country] of [['Lakeview Research', 'GB'], ['Harbour Panels', 'GB'], ['Pune Fieldwork', 'IN']] as const) {
    const res = await page.request.post('/api/v1/companies', { data: { name, country }, headers: ORIGIN });
    expect(res.ok(), await res.text()).toBe(true);
  }
  await page.goto('/app/companies/new');
  const main = page.getByRole('main');
  await main.getByLabel('Company name *').fill('Northwind Insights');
  await main.getByRole('button', { name: 'Next' }).click();
  await expect(main.getByRole('heading', { name: /Company location/ })).toBeVisible();

  // Countries: the workspace's most used first, each with flag, ISO codes and dialling code.
  const country = main.getByRole('combobox', { name: 'Country' });
  await country.click();
  const list = main.getByRole('listbox');
  await expect(list.getByText('Frequently used')).toBeVisible();
  await expect(list.getByRole('option').first()).toContainText('United Kingdom');
  await expect(list.getByRole('option').first()).toContainText('GB · GBR · +44');
  await expect(list.getByRole('option').nth(1)).toContainText('India');
  await shot(page, '05-country-picker');
  // Search by dialling code.
  await country.fill('+91');
  await expect(list.getByRole('option').first()).toContainText('India');
  await country.press('Enter');
  await expect(country).toHaveValue('India');
  await expect(main.getByRole('combobox', { name: 'Time zone' })).toHaveValue('Kolkata · India');
  await expect(main.getByRole('group', { name: 'Your time and theirs' })).toContainText('Same time as you.');

  // A state that is not in the list is added for everyone.
  const state = main.getByRole('combobox', { name: 'State / province' });
  await state.fill('Navi Region');
  await main.getByRole('option', { name: 'Add “Navi Region” to the list' }).click();
  await expect(state).toHaveValue('Navi Region');
  await expect
    .poll(async () => ((await (await page.request.get('/api/v1/master-data/values?kind=STATE&countryCode=IN', { headers: ORIGIN })).json()) as { rows: { name: string }[] }).rows.map((r) => r.name))
    .toContain('Navi Region');
  // Cities follow the state; a shipped city is offered for a shipped state.
  await state.fill('Maharashtra');
  await main.getByRole('option', { name: 'Maharashtra' }).click();
  const city = main.getByRole('combobox', { name: 'City' });
  await city.fill('Pun');
  await expect(main.getByRole('option', { name: 'Pune', exact: true })).toBeVisible();
  await main.getByRole('option', { name: 'Pune', exact: true }).click();
  await expect(city).toHaveValue('Pune');

  // PIN codes: six digits, not starting with 0.
  const pin = main.getByLabel('ZIP / postal code');
  await pin.fill('041104');
  await pin.blur();
  await expect(main.getByText('This does not look like a PIN code for India. Example: 110001')).toBeVisible();
  await expect(main.getByLabel('Keep this code as typed')).toBeVisible();
  await pin.fill('411 045');
  await pin.blur();
  await expect(pin).toHaveValue('411045');
  await expect(main.getByText(/This does not look like/)).toHaveCount(0);

  // Another zone: the clock pair shows the difference.
  const zone = main.getByRole('combobox', { name: 'Time zone' });
  await zone.fill('London');
  await zone.press('Enter');
  await expect(zone).toHaveValue('London · United Kingdom');
  await expect(main.getByRole('group', { name: 'Your time and theirs' })).toContainText(/hours behind you\./);
  await shot(page, '06-location-step');
  const axe = await new AxeBuilder({ page }).include('main').analyze();
  expect(axe.violations).toEqual([]);
});

test('create new company in seven steps, by hand: several industries, lists with + Add, year, branches, status, email pattern', async ({ page }) => {
  test.setTimeout(180_000);
  await signUp(page, `Wizard ${Date.now()}`);
  await page.goto('/app/companies/new');
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: 'Step 1 of 7: Company information' })).toBeVisible();

  // Two ways in: Find details (the auto-fill, as it was) or by hand, which hides the look-up.
  await expect(main.getByRole('region', { name: 'Fill in the rest automatically' })).toBeVisible();
  await main.getByText('Enter details manually').click();
  await expect(main.getByRole('radio', { name: /Enter details manually/ })).toBeChecked();
  await expect(main.getByRole('region', { name: 'Fill in the rest automatically' })).toHaveCount(0);
  await main.getByLabel('Company name *').fill('Bluefin Analytics');
  await main.getByLabel('Official website URL 1', { exact: true }).fill('https://www.bluefin-analytics.example');
  await shot(page, '09-wizard-step1-manual');
  await main.getByRole('button', { name: 'Next' }).click();
  await main.getByRole('combobox', { name: 'Country' }).fill('India');
  await main.getByRole('combobox', { name: 'Country' }).press('Enter');
  await main.getByRole('button', { name: 'Next' }).click();

  // Business: several industries from Kunal's list, a new category added to the list, master types and sizes.
  await expect(main.getByRole('heading', { name: 'Step 3 of 7: Business details' })).toBeVisible();
  const industries = main.getByRole('combobox', { name: 'Industries' });
  await industries.fill('Healthcare');
  await main.getByRole('option', { name: 'Healthcare', exact: true }).click();
  await industries.fill('Market Research');
  await main.getByRole('option', { name: 'Market Research', exact: true }).click();
  await industries.press('Escape');
  const categories = main.getByRole('combobox', { name: 'Business categories' });
  await categories.fill('Panel Analytics');
  await categories.press('Enter');
  await categories.press('Escape');
  await expect
    .poll(async () => ((await (await page.request.get('/api/v1/master-data/values?kind=BUSINESS_CATEGORY', { headers: ORIGIN })).json()) as { rows: { name: string }[] }).rows.map((r) => r.name))
    .toContain('Panel Analytics');
  const type = main.getByRole('combobox', { name: 'Company type' });
  await type.fill('Private Limited');
  await main.getByRole('option', { name: 'Private Limited Company' }).click();
  const size = main.getByRole('combobox', { name: 'Company size' });
  await size.click();
  await expect(main.getByRole('option', { name: '100,000+ Employees' })).toBeAttached();
  await size.fill('201');
  await main.getByRole('option', { name: '201–500 Employees' }).click();
  const year = main.getByRole('combobox', { name: 'Founded year' });
  await year.fill('2014');
  await main.getByRole('option', { name: '2014' }).click();
  await main.getByRole('button', { name: 'Increase Number of branches' }).click();
  await main.getByRole('button', { name: 'Increase Number of branches' }).click();
  await expect(main.getByRole('spinbutton', { name: 'Number of branches' })).toHaveValue('2');
  await main.getByRole('button', { name: 'Decrease Number of branches' }).click();
  await main.getByRole('button', { name: 'Decrease Number of branches' }).click();
  await expect(main.getByRole('button', { name: 'Decrease Number of branches' })).toBeDisabled();
  await main.getByRole('button', { name: 'Increase Number of branches' }).click();
  await shot(page, '10-wizard-step3-business');
  await main.getByRole('button', { name: 'Next' }).click();

  // Employees, then ownership and status on one step, with a new status added here.
  await main.getByRole('button', { name: 'Add employee / POC' }).click();
  await main.getByLabel('Employee name *').fill('Meera Iyer');
  await main.getByRole('button', { name: 'Next' }).click();
  await expect(main.getByRole('heading', { name: 'Step 5 of 7: Ownership & status' })).toBeVisible();
  await main.getByRole('button', { name: 'Add status' }).click();
  await main.getByLabel('Status name').fill('Pilot running');
  await main.getByRole('radio', { name: '#16a34a' }).click();
  await main.getByRole('button', { name: 'Add status' }).click();
  await expect(main.getByLabel('Company status')).toHaveValue(/[0-9a-f-]{36}/);
  await expect(main.getByLabel('Company status').locator('option:checked')).toHaveText('Pilot running');
  await shot(page, '11-wizard-step5-ownership-status');
  await main.getByRole('button', { name: 'Next' }).click();

  // Email pattern: a custom one, previewed at the company's domain, saved for reuse, filling the employee's address.
  await expect(main.getByRole('heading', { name: 'Step 6 of 7: Email pattern & more' })).toBeVisible();
  await main.getByRole('button', { name: 'Write a custom pattern' }).click();
  await main.getByLabel('Custom pattern').fill('{f}{last}.in');
  await expect(main.getByRole('list', { name: 'Preview' })).toContainText('psharma.in@bluefin-analytics.example');
  await main.getByRole('button', { name: 'Save for reuse' }).click();
  await expect(main.getByRole('button', { name: 'Saved for reuse' })).toBeDisabled();
  await expect(main.getByText('1 employees have no email address.')).toBeVisible();
  await main.getByRole('button', { name: 'Fill them from this pattern' }).click();
  await expect(main.getByText(/employees have no email address/)).toHaveCount(0);
  await expect(main.getByText(/not marked verified until the Email Verifier checks them/)).toBeVisible();
  await shot(page, '12-wizard-step6-email-pattern');
  const axe = await new AxeBuilder({ page }).include('main').analyze();
  expect(axe.violations).toEqual([]);
  await main.getByRole('button', { name: 'Next' }).click();

  await expect(main.getByRole('heading', { name: 'Step 7 of 7: Review & save' })).toBeVisible();
  await expect(main).toContainText('Healthcare, Market Research');
  await expect(main).toContainText('{f}{last}.in@bluefin-analytics.example');
  await shot(page, '13-wizard-step7-review');
  await main.getByRole('button', { name: 'Save company' }).click();
  await expect(page).toHaveURL(/\/app\/companies\/[0-9a-f-]{36}$/);
  const id = page.url().split('/').pop()!;
  const saved = await (await page.request.get(`/api/v1/companies/${id}`)).json();
  expect(saved.industries).toEqual(['Healthcare', 'Market Research']);
  expect(saved.industry).toBe('Healthcare');
  expect(saved.businessCategories).toEqual(['Panel Analytics']);
  expect(saved.companyType).toBe('Private Limited Company');
  expect(saved.companySize).toBe('201–500 Employees');
  expect(saved.foundedYear).toBe(2014);
  expect(saved.branchCount).toBe(1);
  expect(saved.emailPattern).toBe('{f}{last}.in');
  expect(saved.status.name).toBe('Pilot running');
  const people = await (await page.request.get(`/api/v1/contacts?companyId=${id}`)).json();
  expect(JSON.stringify(people)).toContain('miyer.in@bluefin-analytics.example');
});

/*
 * ADR 0151: full geography, one Designation list, approvals of new values from an import, the Industry → Department →
 * Designation tree and possible duplicates, against the real API and database.
 */
test('geography in full, designations with their other names, an import checked against Master Data, approvals and the hierarchy', async ({ page }) => {
  test.setTimeout(240_000);
  await signUp(page, `Master v2 ${Date.now()}`);
  await page.goto('/app/master-data/manage?section=countries');
  const main = page.getByRole('main');

  // Countries: every country is built in, with ISO codes, flag and dialling code.
  await expect(main.getByTestId('geo-summary')).toContainText(/2\d\d built in/);
  await main.getByLabel('Search this list').fill('India');
  const india = main.getByRole('row', { name: /^India/ });
  await expect(india).toContainText('IN');
  await expect(india).toContainText('IND');
  await expect(india).toContainText('+91');
  await expectCleanLayout(page, 'main');
  await shot(page, '05-countries');

  // States of the chosen country, then cities narrowed to a state.
  await open(page, 'States & provinces');
  await main.getByLabel('Search this list').fill('Maharashtra');
  await expect(main.getByRole('row', { name: /Maharashtra/ })).toBeVisible();
  await shot(page, '06-states');
  await open(page, 'Cities');
  await main.getByLabel('State / province').selectOption({ label: 'Maharashtra' });
  await main.getByLabel('Search this list').fill('Mumbai');
  await expect(main.getByRole('row', { name: /^Mumbai/ }).first()).toBeVisible();
  await expectCleanLayout(page, 'main');
  await shot(page, '07-cities');

  // One Designation list: short forms are other names of a designation, found by search.
  await open(page, 'Designations');
  await main.getByLabel('Search this list').fill('CEO');
  await expect(main.getByRole('row', { name: /Chief Executive Officer/ }).first()).toContainText('CEO');
  await shot(page, '08-designations-other-names');

  // An import: listed values are standardised, new ones are shown with the closest listed values and held.
  await page.goto('/app/settings/import?entity=companies_contacts');
  const sheet = ['Company,Website,Industry,Employee name,Email,Designation', 'Vibe Labs,https://vibelabs.example,market research,Kim Lee,kim@vibelabs.example,Chief Vibes Curator', 'Vibe Labs,,market research,Raj Rao,raj@vibelabs.example,Sr. Mgr - Sales'].join('\n');
  await main.getByLabel('Choose a CSV or Excel file').setInputFiles({ name: 'vibe-labs.csv', mimeType: 'text/csv', buffer: Buffer.from(sheet) });
  await main.getByRole('button', { name: 'Check file' }).click();
  const check = main.getByTestId('master-check');
  // The check matches every value against the lists of a freshly seeded workspace: slower on a loaded CI runner.
  await expect(check).toContainText('Chief Vibes Curator', { timeout: 30_000 });
  await expect(check.getByLabel('What to do with Chief Vibes Curator')).toHaveValue('hold');
  await expectCleanLayout(page, 'main');
  await check.scrollIntoViewIfNeeded();
  await shot(page, '09-import-master-check');
  await main.getByRole('button', { name: /Import \d+ rows/ }).click();
  await expect(main.getByText('Import complete')).toBeVisible();
  await expect(main.getByText(/waiting for approval/)).toBeVisible();
  await main.getByRole('link', { name: 'Review them' }).click();

  // Approvals: the held value with where it came from; approve it under a tidier name.
  await expect(main.getByRole('heading', { level: 2, name: /Approvals/ })).toBeVisible();
  const card = main.getByTestId('pending-row').filter({ hasText: 'Chief Vibes Curator' });
  await expect(card).toContainText('Import: vibe-labs.csv');
  await expect(card).toContainText('1 imported records wait for it');
  await expectCleanLayout(page, 'main');
  await shot(page, '10-approvals');
  await card.getByRole('button', { name: 'Approve & add' }).click();
  await card.getByLabel('Add it as').fill('Chief Vibes Officer');
  await shot(page, '11-approve-and-add');
  await card.getByRole('button', { name: 'Approve & add' }).last().click();
  await expect(main.getByText('Chief Vibes Officer approved and added. Everyone can pick it now.')).toBeVisible();
  const kim = await (await page.request.get('/api/v1/contacts?q=kim', { headers: ORIGIN })).json();
  expect(JSON.stringify(kim)).toContain('Chief Vibes Officer');
  await main.getByRole('tab', { name: /Approved/ }).click();
  await expect(main.getByTestId('pending-row').filter({ hasText: 'Chief Vibes Curator' })).toContainText(/Approved as Chief Vibes Officer/);
  const axe = await new AxeBuilder({ page }).include('main').analyze();
  expect(axe.violations).toEqual([]);

  // Industry → Department → Designation.
  await page.getByRole('navigation', { name: 'Master data lists' }).getByRole('button', { name: 'Hierarchy', exact: true }).click();
  await expect(main.getByRole('heading', { level: 2, name: 'Industry → Department → Designation' })).toBeVisible();
  const industries = main.getByRole('region', { name: 'Industries' });
  await industries.getByLabel('Filter Industries').fill('Information Technology');
  await industries.getByRole('button', { name: 'Information Technology', exact: true }).click();
  const depts = main.getByRole('region', { name: 'Departments in Information Technology' });
  await expect(depts.getByRole('listitem').first()).toBeVisible();
  await depts.getByRole('listitem').first().getByRole('button').first().click();
  await expect(main.getByRole('region', { name: /^Designations in / }).getByRole('listitem').first()).toBeVisible();
  await expectCleanLayout(page, 'main');
  await shot(page, '12-hierarchy');

  // Possible duplicates: one list at a time, nothing merged without a choice.
  await page.getByRole('navigation', { name: 'Master data lists' }).getByRole('button', { name: 'Possible duplicates', exact: true }).click();
  await expect(main.getByRole('heading', { level: 2, name: /Possible duplicates/ })).toBeVisible();
  await expectCleanLayout(page, 'main');
  await shot(page, '13-duplicates');
});
