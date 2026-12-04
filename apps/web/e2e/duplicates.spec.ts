import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { openAccountMenu, signUp } from './helpers';

/**
 * The duplicate rule (ADR 0118): forms show a company or employee that is already saved as people type, and a save
 * that repeats one is refused with the saved record named. Set PREVIEW_DIR to save screenshots.
 */
const ORIGIN = { origin: 'http://localhost:3000' };
const PREVIEW_DIR = process.env.PREVIEW_DIR;

test.use({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 }, deviceScaleFactor: PREVIEW_DIR ? 2 : 1 });

async function axe(page: Page) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(r.violations.map((v) => `${v.id} ${v.nodes[0]?.target} ${v.nodes[0]?.failureSummary}`)).toEqual([]);
}

async function post(page: Page, path: string, data: object) {
  const res = await page.request.post(`/api/v1${path}`, { data, headers: ORIGIN });
  expect(res.ok(), await res.text()).toBe(true);
  return res.json();
}

async function shot(page: Page, name: string) {
  if (!PREVIEW_DIR) return;
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${PREVIEW_DIR}/${name}.png` });
}

test('company and employee forms show what is already saved and refuse the copy', async ({ page }) => {
  await signUp(page, 'Duplicate Check');
  const acme = await post(page, '/companies', { name: 'Acme Panels Pvt. Ltd.', websites: [{ value: 'https://acmepanels.example' }] });
  await post(page, '/contacts', { firstName: 'Priya', lastName: 'Nair', jobTitle: 'Procurement Manager', companyId: acme.id, email: 'priya@acmepanels.example' });
  const main = page.getByRole('main');

  // The new company form names the saved company while the name is typed.
  await page.goto('/app/companies/new');
  await main.getByLabel('Company name *').fill('ACME Panels');
  const notice = main.locator('[data-duplicate-notice="company"]');
  await expect(notice).toContainText('This company is already in SampForce. It cannot be added again.');
  await expect(notice.getByRole('link', { name: `${acme.leadNumber} Acme Panels Pvt. Ltd.` })).toHaveAttribute('href', `/app/companies/${acme.id}`);
  await expect(notice).toContainText('same name');
  await axe(page);
  await shot(page, '01-new-company-already-saved');

  // Quick create: the save is refused and the field says why.
  await page.goto('/app/companies');
  await openAccountMenu(page);
  await page.getByRole('menuitem', { name: 'Company' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Company name *').fill('Brand New Research');
  await dialog.getByLabel('Domain').fill('www.acmepanels.example');
  await expect(dialog.locator('[data-duplicate-notice="company"]')).toContainText('same website or email domain');
  await dialog.getByRole('button', { name: 'Create company' }).click();
  await expect(dialog.getByText(/This company is already in SampForce as .*Acme Panels Pvt\. Ltd\., owned by Test Person\./)).toBeVisible();
  await shot(page, '02-quick-create-refused');
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  // An employee's email cannot be given to a second employee, at any company.
  const other = await post(page, '/companies', { name: 'Kestrel Analytics' });
  await page.goto(`/app/companies/${other.id}`);
  await main.getByRole('button', { name: 'Add employee / POC' }).first().click();
  const add = page.getByRole('dialog').last();
  await add.getByLabel('Employee name *').fill('Priya Nair');
  await add.getByLabel('Designation').fill('Procurement Manager');
  await add.getByLabel('Email IDs 1', { exact: true }).fill('PRIYA@acmepanels.example');
  const person = add.locator('[data-duplicate-notice="contact"]');
  await expect(person).toContainText('These details already belong to another employee.');
  await expect(person).toContainText('Priya Nair · Acme Panels Pvt. Ltd.');
  await axe(page);
  await shot(page, '03-employee-email-already-saved');
  await add.getByRole('button', { name: 'Add employee' }).click();
  await expect(add.getByText('This employee is already in SampForce as Priya Nair at Acme Panels Pvt. Ltd.', { exact: false }).first()).toBeVisible();

  // The same name and designation with their own email is fine.
  await add.getByLabel('Email IDs 1', { exact: true }).fill('priya@kestrel.example');
  await expect(person).toHaveCount(0);
  await add.getByRole('button', { name: 'Add employee' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(main.getByRole('table', { name: 'Employees / POCs' })).toContainText('Priya Nair');
});

test('the import says known companies and employees are skipped', async ({ page }) => {
  await signUp(page, 'Duplicate Import');
  await page.goto('/app/settings/import');
  const main = page.getByRole('main');
  await main.getByLabel('Choose a CSV or Excel file').setInputFiles({ name: 'sheet.csv', mimeType: 'text/csv', buffer: Buffer.from('Company name,Employee name,Employee email\nAcme,Ravi,ravi@acme.example\n') });
  await expect(main.locator('[data-import-duplicates]')).toContainText('Employees already in SampForce are skipped.');
  await expect(main.getByLabel(/When an employee is already in SampForce/)).toHaveCount(0);
});
