import AxeBuilder from '@axe-core/playwright';
import { type BrowserContext, chromium, expect, type Page, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { signUp } from './helpers';

/**
 * ADR 0120: the browser extension on LinkedIn pages. Stand-in LinkedIn pages (e2e/fixtures/linkedin, made-up people,
 * markup modelled on linkedin.com) are served as www.linkedin.com through a host rule, so nothing reaches LinkedIn.
 * The person ticks people, SampForce builds their emails from the company's pattern, checks them against the
 * stand-in mail server, and adds them as employees of the company. Set PREVIEW_DIR for screenshots.
 */
const EXT_DIR = join(__dirname, '../../extension/dist-test');
const FIXTURES = join(__dirname, 'fixtures/linkedin');
const PREVIEW_DIR = process.env.PREVIEW_DIR;
const PAGES: Record<string, string> = {
  '/company/acme-panels/people/': 'company-people.html',
  '/company/acme-health/people/': 'company-people-roles.html',
  '/search/results/people/': 'search-people.html',
  '/in/kavya-nair-99/': 'profile.html',
};

let site: Server;
let port: number;
let context: BrowserContext;
let extensionId: string;

test.beforeAll(async () => {
  execFileSync('node', [join(__dirname, '../../extension/build.mjs'), '--test']);
  site = createServer((req, res) => {
    const file = PAGES[new URL(req.url ?? '/', 'http://x').pathname];
    res.writeHead(file ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' });
    res.end(file ? readFileSync(join(FIXTURES, file)) : 'Not found');
  });
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
  port = (site.address() as AddressInfo).port;
  context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    baseURL: 'http://localhost:3000',
    viewport: { width: 420, height: 1400 },
    deviceScaleFactor: PREVIEW_DIR ? 2 : 1,
    args: [`--disable-extensions-except=${EXT_DIR}`, `--load-extension=${EXT_DIR}`, '--host-resolver-rules=MAP www.linkedin.com 127.0.0.1'],
  });
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  extensionId = new URL(worker.url()).host;
});

test.afterAll(async () => {
  await context?.close();
  await new Promise((r) => site?.close(r));
});

async function tabIdFor(url: string): Promise<number> {
  const worker = context.serviceWorkers()[0]!;
  type Tabs = { tabs: { query(q: object): Promise<{ id?: number; url?: string }[]> } };
  return worker.evaluate(async (u) => {
    const { chrome } = globalThis as unknown as { chrome: Tabs };
    return (await chrome.tabs.query({})).find((t) => t.url === u)!.id!;
  }, url);
}

const ORIGIN = { origin: 'http://localhost:3000' };

async function post(app: Page, path: string, data: object): Promise<{ id: string }> {
  const res = await app.request.post(`/api/v1${path}`, { data, headers: ORIGIN });
  expect(res.ok(), await res.text()).toBe(true);
  return res.json();
}

/** Opens the panel for a LinkedIn page, connecting it the first time. */
async function panelFor(path: string, code: string, fresh = false): Promise<Page> {
  const url = `http://www.linkedin.com:${port}${path}`;
  const tab = await context.newPage();
  await tab.goto(url);
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extensionId}/panel.html?tab=${await tabIdFor(url)}`);
  // The extension keeps its connection between tests: connect it to this test's workspace.
  await expect(panel.getByRole('heading', { name: 'Connect to SampForce' }).or(panel.getByRole('button', { name: 'Disconnect' }))).toBeVisible();
  if (fresh && (await panel.getByRole('button', { name: 'Disconnect' }).isVisible())) {
    await panel.getByRole('button', { name: 'Disconnect' }).click();
    await expect(panel.getByRole('heading', { name: 'Connect to SampForce' })).toBeVisible();
  }
  if (await panel.getByLabel('Connection code').isVisible().catch(() => false)) {
    await panel.getByLabel('Your SampForce address').fill('http://localhost:3000');
    await panel.getByLabel('Connection code').fill(code);
    await panel.getByRole('button', { name: 'Connect' }).click();
  }
  return panel;
}

async function shot(page: Page, name: string) {
  if (PREVIEW_DIR) await page.screenshot({ path: `${PREVIEW_DIR}/${name}.png`, fullPage: true });
}

test('adds only the people ticked on LinkedIn as employees, with emails built and checked', async () => {
  test.setTimeout(90_000);
  const app = await context.newPage();
  await signUp(app, 'LinkedIn Flow');
  const acme = await post(app, '/companies', { name: 'Acme Panels', country: 'IN', website: 'https://www.acme.test', linkedinUrls: [{ value: 'https://www.linkedin.com/company/acme-panels/', primary: true }] });
  const globex = await post(app, '/companies', { name: 'Globex Research', country: 'IN', website: 'https://globex.test' });
  // One known address teaches SampForce the pattern; Meera is already saved at another company.
  await post(app, '/contacts', { firstName: 'Jane', lastName: 'Doe', email: 'jane.doe@acme.test', companyId: acme.id });
  await post(app, '/contacts', { firstName: 'Meera', lastName: 'Iyer', linkedinUrl: 'https://www.linkedin.com/in/meera-iyer-7/', companyId: globex.id });
  await app.goto('/app/integrations?tab=developer');
  await app.getByLabel('Name this connection').fill('Chrome LinkedIn');
  await app.getByRole('button', { name: 'Create connection code' }).click();
  const code = (await app.getByTestId('extension-code').textContent())!.trim();

  // ─ The company's People tab ─
  const panel = await panelFor('/company/acme-panels/people/', code, true);
  const section = panel.getByRole('region', { name: 'People on this LinkedIn page' });
  await expect(section.getByText('4 people on this page. Tick the ones you want.')).toBeVisible();
  await expect(section.getByLabel('Add them to company')).toHaveValue(acme.id);
  await expect(section.getByText('Matched by its LinkedIn page')).toBeVisible();
  await expect(section.getByText(/Emails are built as first\.last@acme\.test, learned from jane\.doe@acme\.test/)).toBeVisible();
  const people = section.getByRole('list', { name: 'People on this page' }).getByRole('listitem');
  await expect(people).toHaveCount(4);
  // Nobody is ticked until the person ticks them; "LinkedIn Member" cards have no profile and are left out.
  for (const box of await section.getByRole('checkbox').all()) await expect(box).not.toBeChecked();
  await expect(section.getByLabel('Designation for Ravi Kumar')).toHaveValue('Project Manager');
  await expect(section.getByLabel('Email for Ravi Kumar')).toHaveValue('ravi.kumar@acme.test');
  await expect(section.getByLabel('Email for Priya Sharma')).toHaveValue('priya.sharma@acme.test');
  await expect(section.getByRole('checkbox', { name: /Meera Iyer.*Already in SampForce/ })).toBeDisabled();
  await expect(section.getByText('Open Meera Iyer at Globex Research in SampForce')).toBeVisible();
  await expect(section.getByRole('button', { name: 'Tick people to add' })).toBeDisabled();
  const axe = await new AxeBuilder({ page: panel }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);
  await shot(panel, '01-company-people-page');

  await section.getByRole('checkbox', { name: /Ravi Kumar/ }).check();
  await section.getByRole('checkbox', { name: /Priya Sharma/ }).check();
  await section.getByLabel('Designation for Priya Sharma').fill('VP Marketing & Insights');
  await section.getByRole('button', { name: 'Check 2 emails' }).click();
  await expect(section.getByRole('checkbox', { name: /Ravi Kumar.*Verified/ })).toBeVisible();
  await expect(section.getByRole('checkbox', { name: /Priya Sharma.*Invalid/ })).toBeVisible();
  await shot(panel, '02-ticked-and-checked');
  // The person can clear an address the check refused; Priya is still added, without it.
  await section.getByLabel('Email for Priya Sharma').fill('');
  await section.getByRole('button', { name: 'Add 2 to Acme Panels' }).click();
  await expect(section.getByRole('status').filter({ hasText: 'Added 2 people to Acme Panels. They are in its Employees / POCs and in Contacts. 1 checked email kept with its result.' })).toBeVisible();
  await expect(section.getByRole('checkbox', { name: /Ravi Kumar.*Already in SampForce/ })).toBeDisabled();
  await shot(panel, '03-added');

  const contacts = await (await app.request.get(`/api/v1/contacts?companyId=${acme.id}&pageSize=50`)).json();
  const byName = Object.fromEntries(contacts.items.map((c: { firstName: string }) => [c.firstName, c]));
  expect(Object.keys(byName).sort()).toEqual(['Jane', 'Priya', 'Ravi']);
  expect(byName.Ravi).toMatchObject({ emailStatus: 'valid', lastName: 'Kumar', jobTitle: 'Project Manager', email: 'ravi.kumar@acme.test', linkedinUrl: 'https://www.linkedin.com/in/ravi-kumar-12ab' });
  expect(byName.Priya).toMatchObject({ lastName: 'Sharma', jobTitle: 'VP Marketing & Insights', email: null });

  // The same people in SampForce: under the company, and in Contacts.
  await app.goto(`/app/contacts/${byName.Ravi.id}`);
  await expect(app.getByText('ravi.kumar@acme.test').first()).toBeVisible();
  await shot(app, '04-ravi-in-sampforce');

  // On the company page: Add from LinkedIn opens its People tab, and the added people are under Employees / POCs.
  await app.setViewportSize({ width: 1440, height: 1000 });
  await app.emulateMedia({ reducedMotion: 'reduce' });
  await app.goto(`/app/companies/${acme.id}`);
  const employees = app.locator('#company-employees');
  await expect(employees.getByRole('table', { name: 'Employees / POCs' })).toContainText('Ravi Kumar');
  await expect(employees.getByRole('table', { name: 'Employees / POCs' })).toContainText('Priya Sharma');
  await employees.scrollIntoViewIfNeeded();
  if (PREVIEW_DIR) await employees.screenshot({ path: `${PREVIEW_DIR}/08-company-employees.png` });
  await employees.getByRole('button', { name: 'Add from LinkedIn' }).click();
  const how = app.getByRole('dialog', { name: 'Add people from LinkedIn to Acme Panels' });
  await expect(how.getByRole('link', { name: 'Open People on LinkedIn' })).toHaveAttribute('href', 'https://www.linkedin.com/company/acme-panels/people/');
  await expect(how).toContainText('click the SampForce icon');
  if (PREVIEW_DIR) {
    // Let the dialog's opening animation finish before the picture.
    await app.waitForTimeout(1500);
    await app.screenshot({ path: `${PREVIEW_DIR}/09-add-from-linkedin-on-company.png` });
  }
  await how.getByRole('button', { name: 'Done' }).click();
  await app.goto('/app/contacts?q=Sharma');
  await expect(app.getByText('Priya Sharma').first()).toBeVisible();
  if (PREVIEW_DIR) await app.screenshot({ path: `${PREVIEW_DIR}/10-in-contacts.png` });

  // ─ One profile ─
  const profile = await panelFor('/in/kavya-nair-99/', code);
  const one = profile.getByRole('region', { name: 'People on this LinkedIn page' });
  await expect(one.getByText('1 person on this page. Tick the ones you want.')).toBeVisible();
  await expect(one.getByLabel('Add them to company')).toHaveValue(acme.id);
  await expect(one.getByLabel('Designation for Kavya Nair')).toHaveValue('Senior Project Manager');
  await expect(one.getByLabel('Email for Kavya Nair')).toHaveValue('kavya.nair@acme.test');
  await one.getByRole('checkbox', { name: /Kavya Nair/ }).check();
  await shot(profile, '05-one-profile');
  await one.getByRole('button', { name: 'Add 1 to Acme Panels' }).click();
  await expect(one.getByRole('status').filter({ hasText: 'Added 1 person to Acme Panels.' })).toBeVisible();

  // ─ People search: the job comes from "Current:" when the headline is a slogan ─
  const search = await panelFor('/search/results/people/?keywords=acme%20panels', code);
  const results = search.getByRole('region', { name: 'People on this LinkedIn page' });
  await expect(results.getByText('2 people on this page. Tick the ones you want.')).toBeVisible();
  await expect(results.getByLabel('Designation for Neha Gupta')).toHaveValue('Client Services Lead');
  await expect(results.getByLabel('Email for Tomás Herrera')).toHaveValue('tomas.herrera@acme.test');
  await shot(search, '06-search-results');
});

test('picks a pattern for a company SampForce has no emails for, and creates a missing company', async () => {
  const app = await context.newPage();
  await signUp(app, 'LinkedIn New Company');
  await app.goto('/app/integrations?tab=developer');
  await app.getByLabel('Name this connection').fill('Chrome LinkedIn 2');
  await app.getByRole('button', { name: 'Create connection code' }).click();
  const code = (await app.getByTestId('extension-code').textContent())!.trim();

  const panel = await panelFor('/company/acme-panels/people/', code, true);
  const section = panel.getByRole('region', { name: 'People on this LinkedIn page' });
  await expect(section.getByLabel('Add them to company')).toHaveValue('');
  await section.getByRole('checkbox', { name: /Arjun Mehta/ }).check();
  await expect(section.getByRole('button', { name: 'Choose a company first' })).toBeDisabled();
  await section.getByRole('button', { name: 'Create Acme Panels in SampForce' }).click();
  await expect(section.getByLabel('Add them to company')).not.toHaveValue('');
  await expect(section.getByText(/This company has no website or email domain in SampForce/)).toBeVisible();
  await section.getByLabel('Email pattern').selectOption('{f}{last}');
  await section.getByLabel('Email domain').fill('acmepanels.test');
  await section.getByRole('button', { name: 'Build emails' }).click();
  await expect(section.getByLabel('Email for Arjun Mehta')).toHaveValue('amehta@acmepanels.test');
  await expect(section.getByText(/Emails are built as flast@acmepanels\.test \(your choice\)/)).toBeVisible();
  await shot(panel, '07-new-company-chosen-pattern');
  await section.getByRole('checkbox', { name: /Arjun Mehta/ }).check();
  await section.getByRole('button', { name: 'Add 1 to Acme Panels' }).click();
  await expect(section.getByRole('status').filter({ hasText: 'Added 1 person to Acme Panels.' })).toBeVisible();

  const contacts = await (await app.request.get('/api/v1/contacts?q=Mehta')).json();
  expect(contacts.items.map((c: { firstName: string; email: string; company: { name: string } }) => [c.firstName, c.email, c.company.name])).toEqual([['Arjun', 'amehta@acmepanels.test', 'Acme Panels']]);
});

/** The tab the panel reads: its address, as the browser has it. */
async function tabUrl(id: number): Promise<string> {
  const worker = context.serviceWorkers()[0]!;
  type Tabs = { tabs: { get(id: number): Promise<{ url?: string; pendingUrl?: string }> } };
  return worker.evaluate(async (tabId) => {
    const { chrome } = globalThis as unknown as { chrome: Tabs };
    const t = await chrome.tabs.get(tabId);
    return t.pendingUrl ?? t.url ?? '';
  }, id);
}

test('target roles: only the wanted kinds of people are picked and added, the rest are skipped (ADR 0121)', async () => {
  test.setTimeout(120_000);
  const app = await context.newPage();
  await signUp(app, 'LinkedIn Targets');
  const acme = await post(app, '/companies', { name: 'Acme Health', country: 'IN', website: 'https://acmehealth.test', linkedinUrls: [{ value: 'https://www.linkedin.com/company/acme-health/', primary: true }] });
  await post(app, '/contacts', { firstName: 'Jane', lastName: 'Doe', email: 'jane.doe@acmehealth.test', companyId: acme.id });
  await app.goto('/app/integrations?tab=developer');
  await app.getByLabel('Name this connection').fill('Chrome targets');
  await app.getByRole('button', { name: 'Create connection code' }).click();
  const code = (await app.getByTestId('extension-code').textContent())!.trim();

  const panel = await panelFor('/company/acme-health/people/', code, true);
  const section = panel.getByRole('region', { name: 'People on this LinkedIn page' });
  // No target roles yet: everyone is listed, nobody ticked, as before.
  await expect(section.getByText('10 people on this page. Tick the ones you want.')).toBeVisible();
  await section.getByRole('button', { name: 'Choose target roles' }).click();
  const want = section.getByLabel('People I want');
  for (const k of ['Director', 'Founder', 'Healthcare', 'Consumer', 'Business Development', 'Sales', 'Project Management', 'Research']) {
    await want.fill(k);
    await want.press('Enter');
  }
  const never = section.getByLabel('Never add (wins over the wanted words)');
  for (const k of ['Accounts', 'Finance', 'IT', 'Graphic Design']) {
    await never.fill(k);
    await never.press('Enter');
  }
  await expect(section.getByRole('button', { name: 'Remove Business Development' })).toBeVisible();
  await shot(panel, '11-target-roles-editor');
  await section.getByRole('button', { name: 'Save target roles' }).click();

  // Only the five matching people are listed, and they are ticked.
  await expect(section.getByText('5 of 10 people on this page match your target roles and are ticked. 5 people skipped.')).toBeVisible();
  const matches = section.getByRole('list', { name: 'People matching your target roles' }).getByRole('listitem');
  await expect(matches).toHaveCount(5);
  for (const name of ['Ravi Kumar', 'Priya Sharma', 'Lena Ortiz', 'Fatima Khan', 'Kiran Joshi']) await expect(section.getByRole('checkbox', { name: new RegExp(name) })).toBeChecked();
  await expect(matches.filter({ hasText: 'Kiran Joshi' })).toContainText('Matches Healthcare, Project Management');
  await expect(matches.filter({ hasText: 'Lena Ortiz' })).toContainText('Matches Consumer, Research');
  await expect(section.getByLabel('Email for Fatima Khan')).toHaveValue('fatima.khan@acmehealth.test');
  await expect(section.getByRole('button', { name: 'Add 5 matches to Acme Health' })).toBeEnabled();
  // LinkedIn's own searches for each role on the company's People tab.
  await expect(section.getByRole('button', { name: 'Business Development' })).toBeVisible();
  await expect(section.getByRole('button', { name: 'All roles in one search' })).toBeVisible();
  const axe = await new AxeBuilder({ page: panel }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);
  await shot(panel, '12-only-matching-people');

  // The skipped people can be shown, with the reason.
  await section.getByRole('button', { name: 'Show the 5 people who do not match' }).click();
  const all = section.getByRole('list', { name: 'People matching your target roles' }).getByRole('listitem');
  await expect(all).toHaveCount(10);
  await expect(all.filter({ hasText: 'Neil Das' })).toContainText('Skipped: Finance');
  await expect(all.filter({ hasText: 'Asha Rao' })).toContainText('Skipped: Accounts');
  await expect(all.filter({ hasText: 'Arjun Mehta' })).toContainText('Skipped: IT');
  await expect(all.filter({ hasText: 'Sara Lim' })).toContainText('No target role');
  await expect(section.getByRole('checkbox', { name: /Neil Das/ })).not.toBeChecked();
  await shot(panel, '13-skipped-people-shown');
  await section.getByRole('button', { name: 'Hide the people who do not match' }).click();

  // The person can still leave one out; the rest are added in one click.
  await section.getByRole('checkbox', { name: /Lena Ortiz/ }).uncheck();
  await section.getByRole('button', { name: 'Add 4 matches to Acme Health' }).click();
  await expect(section.getByRole('status').filter({ hasText: 'Added 4 people to Acme Health. They are in its Employees / POCs and in Contacts.' })).toBeVisible();
  await shot(panel, '14-matches-added');
  const saved = await (await app.request.get(`/api/v1/contacts?companyId=${acme.id}&pageSize=50`)).json();
  expect(saved.items.map((c: { firstName: string }) => c.firstName).sort()).toEqual(['Fatima', 'Jane', 'Kiran', 'Priya', 'Ravi']);
  const fatima = saved.items.find((c: { firstName: string }) => c.firstName === 'Fatima');
  expect(fatima).toMatchObject({ jobTitle: 'Business Development Manager', email: 'fatima.khan@acmehealth.test', linkedinUrl: 'https://www.linkedin.com/in/fatima-khan-21' });

  // A role button opens the company's People tab searched for that role, in the same tab.
  const tabId = Number(new URL(panel.url()).searchParams.get('tab'));
  await section.getByRole('button', { name: 'Business Development' }).click();
  await expect.poll(() => tabUrl(tabId)).toBe('https://www.linkedin.com/company/acme-health/people/?keywords=Business%20Development');
  // (The stand-in only answers plain http, so that tab cannot load here; close it and the panel that followed it.)
  for (const p of context.pages()) if (p !== app && (p.url().includes('linkedin.com') || p === panel)) await p.close();

  // Adding automatically: with the option on, opening the page adds the matching people straight away.
  const put = await app.request.put('/api/v1/linkedin-targets', { data: { keywords: ['Director', 'Founder', 'Healthcare', 'Consumer', 'Business Development', 'Sales', 'Project Management', 'Research'], excludes: ['Accounts', 'Finance', 'IT', 'Graphic Design'], autoAdd: true }, headers: ORIGIN });
  expect(put.ok()).toBe(true);
  const again = await panelFor('/company/acme-health/people/', code);
  const second = again.getByRole('region', { name: 'People on this LinkedIn page' });
  await expect(second.getByRole('status').filter({ hasText: 'Added automatically: 1 person to Acme Health.' })).toBeVisible();
  await expect(second.getByRole('checkbox', { name: /Lena Ortiz.*Already in SampForce/ })).toBeDisabled();
  const after = await (await app.request.get(`/api/v1/contacts?companyId=${acme.id}&pageSize=50`)).json();
  expect(after.items.map((c: { firstName: string }) => c.firstName).sort()).toEqual(['Fatima', 'Jane', 'Kiran', 'Lena', 'Priya', 'Ravi']);

  // On the company page: the same target roles, editable, with LinkedIn searches for each.
  await app.setViewportSize({ width: 1440, height: 1000 });
  await app.emulateMedia({ reducedMotion: 'reduce' });
  await app.goto(`/app/companies/${acme.id}`);
  const employees = app.locator('#company-employees');
  await expect(employees.getByRole('table', { name: 'Employees / POCs' })).toContainText('Fatima Khan');
  await employees.getByRole('button', { name: 'Add from LinkedIn' }).click();
  const dialog = app.getByRole('dialog', { name: 'Add people from LinkedIn to Acme Health' });
  await expect(dialog.getByRole('button', { name: 'Remove keyword Project Management' })).toBeVisible();
  const searches = dialog.getByRole('list', { name: 'LinkedIn searches for your target roles' });
  await expect(searches.getByRole('link', { name: 'Director' })).toHaveAttribute('href', 'https://www.linkedin.com/company/acme-health/people/?keywords=Director');
  await expect(searches.getByRole('link', { name: 'All roles in one search' })).toHaveAttribute('href', /search\/results\/people\/\?keywords=/);
  await expect(dialog.getByRole('checkbox', { name: /Add matching people automatically/ })).toBeChecked();
  await dialog.getByRole('button', { name: 'Remove keyword Consumer' }).click();
  await dialog.getByRole('combobox', { name: 'People I want' }).fill('Clinical Trials');
  await dialog.getByRole('combobox', { name: 'People I want' }).press('Enter');
  // Escape closes the suggestions, not the dialog.
  await dialog.getByRole('combobox', { name: 'People I want' }).press('Escape');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Save target roles' }).click();
  await expect(dialog.getByRole('status')).toHaveText('Target roles saved.');
  await expect(searches.getByRole('link', { name: 'Clinical Trials' })).toBeVisible();
  const dialogAxe = await new AxeBuilder({ page: app }).include('[role="dialog"]').withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(dialogAxe.violations.map((v) => v.id)).toEqual([]);
  const now = await (await app.request.get('/api/v1/linkedin-targets')).json();
  expect(now.keywords).toEqual(['Director', 'Founder', 'Healthcare', 'Business Development', 'Sales', 'Project Management', 'Research', 'Clinical Trials']);
  expect(now.options).toEqual(['Clinical Trials']);
  if (PREVIEW_DIR) {
    await app.waitForTimeout(1500);
    await app.screenshot({ path: `${PREVIEW_DIR}/15-company-target-roles-desktop.png` });
    await app.setViewportSize({ width: 390, height: 844 });
    await app.waitForTimeout(500);
    await app.screenshot({ path: `${PREVIEW_DIR}/16-company-target-roles-phone.png` });
    await dialog.getByRole('heading', { name: '2. Open LinkedIn for these people' }).scrollIntoViewIfNeeded();
    await app.screenshot({ path: `${PREVIEW_DIR}/17-company-target-roles-phone-searches.png` });
  }
});
