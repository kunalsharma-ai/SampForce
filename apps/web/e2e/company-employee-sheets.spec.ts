import { readFile } from 'node:fs/promises';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { signUp } from './helpers';

/** Import and Export on a company's Employees / POCs section (ADR 0108). */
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

test('exports a company’s employees and imports them back from a spreadsheet', async ({ page }) => {
  test.setTimeout(120_000);
  await signUp(page, 'Frequent Research');
  const acme = await post(page, '/companies', { name: 'Acme Panels', industry: 'Market research', country: 'IN', city: 'Mumbai' });
  await post(page, '/contacts', { firstName: 'Priya', lastName: 'Nair', jobTitle: 'Head of Research', email: 'priya@acmepanels.example', phone: '+91 98200 12345', companyId: acme.id });

  await page.goto(`/app/companies/${acme.id}`);
  const section = page.locator('#company-employees');
  await section.scrollIntoViewIfNeeded();
  await expect(section.getByText('Priya Nair')).toBeVisible();
  await expect(section.getByTestId('employees-import')).toBeVisible();
  await expect(section.getByTestId('employees-export')).toBeVisible();
  await page.evaluate(() => document.getElementById('company-employees')?.scrollIntoView({ block: 'center' }));
  await shot(page, '01-employees-section-buttons');

  // Export: only this company's employees.
  await section.getByTestId('employees-export').click();
  const menu = page.getByRole('menu');
  await expect(menu.getByText('Export the 1 employees of Acme Panels')).toBeVisible();
  await shot(page, '02-employees-export-menu');
  let download = page.waitForEvent('download');
  await menu.getByRole('menuitem', { name: 'CSV file (.csv)' }).click();
  let file = await download;
  expect(file.suggestedFilename()).toMatch(/^sampforce-[A-Z]+\d+-acme-panels-employees-\d{4}-\d{2}-\d{2}\.csv$/);
  const exported = await readFile((await file.path())!, 'utf8');
  expect(exported).toContain('Priya');
  expect(exported).toContain('SampForce employee ID');

  // Import window: template, then a file with one changed and one new person.
  await section.getByTestId('employees-import').click();
  const dialog = page.getByRole('dialog', { name: 'Import employees into Acme Panels' });
  await expect(dialog).toBeVisible();
  download = page.waitForEvent('download');
  await dialog.getByTestId('employees-template').click();
  file = await download;
  expect(file.suggestedFilename()).toMatch(/employees-template\.xlsx$/);
  expect((await readFile((await file.path())!)).subarray(0, 2).toString()).toBe('PK');
  await shot(page, '03-employees-import-window');

  const lines = exported.replace(/^\uFEFF/, '').trim().split(/\r\n/);
  const header = lines[0]!.split(',');
  const blank = header.map(() => '');
  const row = (values: Record<string, string>) => header.map((h, i) => values[h] ?? blank[i]).join(',');
  const edited = [lines[0], lines[1]!.replace('Head of Research', 'Research Director'), row({ 'Full name': 'Arjun Rao', Designation: 'Procurement Lead', Email: 'arjun@acmepanels.example', Country: 'India' }), row({ 'Full name': '', Email: 'nobody@acmepanels.example' })].join('\n');
  await dialog.locator('input[type=file]').setInputFiles({ name: 'acme-employees.csv', mimeType: 'text/csv', buffer: Buffer.from(edited) });
  const preview = dialog.getByTestId('employees-import-preview');
  await expect(preview.getByText('3 rows checked. Nothing is saved until you import.')).toBeVisible();
  await expect(preview.getByText('Enter a first name or full name.')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Import 2 employees' })).toBeEnabled();
  const axe = await new AxeBuilder({ page }).include('[role="dialog"]').withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(axe.violations.map((v) => `${v.id} ${v.nodes[0]?.target}`)).toEqual([]);
  await shot(page, '04-employees-import-preview');

  await dialog.getByRole('button', { name: 'Import 2 employees' }).click();
  await expect(dialog.getByText('Imported: 1 added, 1 updated, 0 unchanged.')).toBeVisible();
  await shot(page, '05-employees-imported');
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(section.getByText('Arjun Rao')).toBeVisible();
  await expect(section.getByText('Research Director')).toBeVisible();
  await page.evaluate(() => document.getElementById('company-employees')?.scrollIntoView({ block: 'center' }));
  await shot(page, '06-employees-after-import');
});
