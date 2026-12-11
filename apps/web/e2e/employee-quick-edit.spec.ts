import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { signUp } from './helpers';

/** Quick edit in the rows of a company's Employees / POCs, and bulk edit of the ticked rows (ADR 0153). */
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

type Row = { id: string; name: string; jobTitle: string | null; email: string | null; phone: string | null; remarks: string | null };

test('edits employees in the row, all rows at once, and the ticked rows together', async ({ page }) => {
  test.setTimeout(120_000);
  await signUp(page, 'Frequent Research');
  const company = await post(page, '/companies', { name: 'BayWa Example', country: 'DE' });
  const add = (body: object) => post(page, '/contacts', { companyId: company.id, ...body });
  const mario = await add({ firstName: 'Mario Pani', lastName: 'Mario Pani', jobTitle: 'Managing Director, BayWa r.e. Mexico LLC', email: 'mario.panimariopani@baywa.example', remarks: 'Added from LinkedIn' });
  await add({ firstName: 'Chris', lastName: 'Gordon', jobTitle: 'Renewable Energy Project Development', email: 'chris.gordon@baywa.example', remarks: 'Added from LinkedIn' });
  await add({ firstName: 'Erion', lastName: 'Bousi', jobTitle: 'Concepts and Solutions Engineer', email: 'erion.bousi@baywa.example' });
  const employees = async () => (await (await page.request.get(`/api/v1/companies/${company.id}/employees`)).json()) as Row[];

  await page.goto(`/app/companies/${company.id}`);
  const section = page.locator('#company-employees');
  await section.scrollIntoViewIfNeeded();
  await expect(section.getByText('Mario Pani Mario Pani')).toBeVisible();
  await page.evaluate(() => document.getElementById('company-employees')?.scrollIntoView({ block: 'start' }));
  await shot(page, '01-employees-with-quick-edit');

  // One row: name, designation, email, phone and remarks right in the table.
  await section.getByRole('button', { name: 'Mario Pani Mario Pani: quick edit' }).click();
  const name = section.getByLabel('Name of Mario Pani Mario Pani');
  await expect(name).toBeFocused();
  await name.fill('Mario Pani');
  await section.getByLabel('Designation of Mario Pani Mario Pani').fill('Managing Director');
  await section.getByLabel('Email of Mario Pani Mario Pani').fill('mario.pani@baywa.example');
  await section.getByLabel('Phone of Mario Pani Mario Pani').fill('+52 55 1234 5678');
  await section.getByLabel('Remarks for Mario Pani Mario Pani').fill('Added from LinkedIn\nCall after the expo');
  const axe = await new AxeBuilder({ page }).include('#company-employees table').withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(axe.violations.map((v) => `${v.id} ${v.nodes[0]?.target}`)).toEqual([]);
  await shot(page, '02-quick-edit-one-row');
  await section.getByRole('button', { name: 'Save Mario Pani Mario Pani' }).click();
  await expect(section.getByRole('link', { name: 'Mario Pani', exact: true })).toBeVisible();
  await expect(section.getByText('mario.pani@baywa.example')).toBeVisible();
  expect((await employees()).find((r) => r.id === mario.id)).toMatchObject({ name: 'Mario Pani', jobTitle: 'Managing Director', email: 'mario.pani@baywa.example', phone: '+52 55 1234 5678', remarks: 'Added from LinkedIn\nCall after the expo' });

  // A bad email stays in the row with its message; Escape closes without saving.
  await section.getByRole('row', { name: /Chris Gordon/ }).getByText('Renewable Energy Project Development').dblclick();
  await section.getByLabel('Email of Chris Gordon').fill('not an email');
  await section.getByRole('button', { name: 'Save Chris Gordon' }).click();
  await expect(section.getByRole('alert').filter({ hasText: 'valid email' })).toBeVisible();
  await section.getByLabel('Email of Chris Gordon').press('Escape');
  await expect(section.getByLabel('Email of Chris Gordon')).toHaveCount(0);
  expect((await employees()).find((r) => r.name === 'Chris Gordon')?.email).toBe('chris.gordon@baywa.example');

  // Every row at once, one Save for all.
  await section.getByRole('button', { name: 'Quick edit all shown' }).click();
  await expect(section.locator('tr[data-quick-edit="open"]')).toHaveCount(3);
  await section.getByLabel('Phone of Chris Gordon').fill('+49 89 1234 5678');
  await section.getByLabel('Phone of Erion Bousi').fill('+49 89 8765 4321');
  await shot(page, '03-quick-edit-all-rows');
  await section.getByRole('button', { name: 'Save all changes (3)' }).click();
  await expect(section.getByRole('status').filter({ hasText: 'Saved changes for 2 employees.' })).toBeVisible();
  await expect(section.locator('tr[data-quick-edit="open"]')).toHaveCount(0);
  const after = await employees();
  expect(after.find((r) => r.name === 'Chris Gordon')?.phone).toBe('+49 89 1234 5678');
  expect(after.find((r) => r.name === 'Erion Bousi')?.phone).toBe('+49 89 8765 4321');

  // The ticked rows together: one remark under each person's own remarks.
  await section.getByLabel('Select Chris Gordon').check();
  await section.getByLabel('Select Erion Bousi').check();
  await section.getByRole('button', { name: 'Edit details of selected (2)' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit 2 employees' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Remark', { exact: true }).fill('Invite to the Munich webinar');
  await expect(dialog.getByRole('checkbox', { name: 'Remarks' })).toBeChecked();
  const dialogAxe = await new AxeBuilder({ page }).include('[role="dialog"]').withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(dialogAxe.violations.map((v) => `${v.id} ${v.nodes[0]?.target}`)).toEqual([]);
  await shot(page, '04-bulk-edit-selected');
  await dialog.getByRole('button', { name: 'Update 2 employees' }).click();
  await expect(section.getByRole('status').filter({ hasText: 'Updated 2 employees.' })).toBeVisible();
  const bulk = await employees();
  expect(bulk.find((r) => r.name === 'Chris Gordon')?.remarks).toBe('Added from LinkedIn\nInvite to the Munich webinar');
  expect(bulk.find((r) => r.name === 'Erion Bousi')?.remarks).toBe('Invite to the Munich webinar');
  expect(bulk.find((r) => r.name === 'Mario Pani')?.remarks).toBe('Added from LinkedIn\nCall after the expo');
  await page.evaluate(() => document.getElementById('company-employees')?.scrollIntoView({ block: 'start' }));
  await shot(page, '05-after-bulk-edit');
});
