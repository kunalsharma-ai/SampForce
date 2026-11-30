import { execFileSync } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { E2E_DATABASE_URL, signUp } from './helpers';

/** Set PREVIEW_DIR to save screenshots of the new screens (used for previews). */
const PREVIEW_DIR = process.env.PREVIEW_DIR;
test.use({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 }, deviceScaleFactor: PREVIEW_DIR ? 2 : 1 });

const shot = async (page: Page, name: string, fullPage = false) => {
  if (PREVIEW_DIR) await page.screenshot({ path: `${PREVIEW_DIR}/${name}.png`, fullPage });
};

async function expectNoA11yViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
}

/** A stand-in provider: GET /v1/me answers with the account when X-Token is right, 401 otherwise. Not a real service. */
const PORT = 4991;
const TOKEN = 'e2e-provider-token-1234';
let provider: Server;
test.beforeAll(async () => {
  provider = createServer((req, res) => {
    if (req.url === '/v1/me' && req.headers['x-token'] === TOKEN) {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ name: 'Acme Ops' }));
      return;
    }
    res.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'Invalid token' }));
  });
  await new Promise<void>((resolve) => provider.listen(PORT, '127.0.0.1', resolve));
});
test.afterAll(() => new Promise<void>((resolve) => provider.close(() => resolve())));

/**
 * API & Integrations (ADR 0104), end to end: the Super Workspace picks an app from the catalogue, a wrong key is
 * refused and nothing is saved, the right key passes and is saved, the connection is tested again and disconnected.
 * The Console adds a connection type and prepares it for the client without keys; only the client switches it on.
 */
test('the Super Workspace connects, tests and disconnects; the Console prepares and the client switches on', async ({ browser, page }) => {
  test.setTimeout(150_000);
  await signUp(page, 'Integrations Org');
  const me = (await (await page.request.get('/api/v1/auth/me')).json()) as { tenant: { id: string } };

  // The hub on API & Integrations, with the built-in apps kept below it.
  await page.goto('/app/integrations');
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 1, name: 'API & Integrations' })).toBeVisible();
  const hub = main.locator('[data-integrations-hub]');
  await expect(hub.getByText('Nothing connected yet')).toBeVisible();
  await expect(main.getByRole('heading', { name: 'Built-in apps and settings' })).toBeVisible();
  await shot(page, '01-hub-empty');

  // The catalogue: categories, statuses and what the plan includes.
  await hub.getByRole('link', { name: 'Add integration' }).first().click();
  await expect(main.getByRole('heading', { level: 1, name: 'Add an integration' })).toBeVisible();
  await expect(main.locator('[data-integration="hubspot"]')).toBeVisible();
  expect(await main.locator('[data-integration]').count()).toBeGreaterThan(100);
  await expect(main.locator('[data-integration="website_enquiries"]').getByText('Built in')).toBeVisible();
  await shot(page, '02-catalogue');
  await main.getByRole('searchbox', { name: 'Search integrations' }).fill('custom rest');
  await expect(main.locator('[data-integration]')).toHaveCount(1);
  await main.getByRole('link', { name: 'Connect Custom REST API' }).click();

  // The wizard: a wrong key is refused and nothing is saved.
  await expect(main.getByRole('heading', { level: 1, name: 'Connect Custom REST API' })).toBeVisible();
  await main.getByLabel('Name for this connection').fill('Ops API');
  await main.getByLabel('API address', { exact: true }).fill(`http://127.0.0.1:${PORT}`);
  await main.getByLabel('Sign-in method').selectOption('header');
  await main.getByLabel('Header or parameter name').fill('X-Token');
  await main.getByLabel('Key, token or password').fill('wrong-token');
  await main.getByLabel('Test path').fill('/v1/me');
  await main.getByRole('button', { name: 'Test', exact: true }).click();
  await expect(main.locator('[data-test-result="failed"]')).toContainText('It did not work');
  await shot(page, '03-connect-test-failed');
  expect(((await (await page.request.get('/api/v1/org-integrations')).json()) as unknown[]).length).toBe(0);

  // The right key passes, is saved, and is never shown again.
  await main.getByLabel('Key, token or password').fill(TOKEN);
  await main.getByRole('button', { name: 'Test', exact: true }).click();
  await expect(main.locator('[data-test-result="ok"]')).toContainText('It works');
  await shot(page, '04-connect-test-passed');
  await main.getByRole('button', { name: 'Test & save' }).click();
  await expect(page).toHaveURL(/\/app\/integrations\/connections\/.+\?saved=1/);
  await expect(main.getByRole('heading', { level: 1, name: 'Ops API' })).toBeVisible();
  await expect(main.locator('[data-connection-state="connected"]')).toBeVisible();
  await expect(page.locator('body')).not.toContainText(TOKEN);
  await expect(main.getByText('••••1234')).toBeVisible();
  await main.getByRole('button', { name: 'Test again' }).click();
  await expect(main.locator('[data-test-result="ok"]')).toBeVisible();
  await expectNoA11yViolations(page);
  await shot(page, '05-connection-detail', true);

  // Disconnecting wipes the keys and keeps the history.
  await main.getByRole('button', { name: 'Disconnect' }).click();
  await expect(main.locator('[data-connection-state="disconnected"]')).toBeVisible();
  await expect(main.getByRole('link', { name: 'Reconnect' })).toBeVisible();
  await expect(main.locator('[data-event="disconnected"]')).toBeVisible();

  // The Console: the catalogue, a new connection type, and a connection prepared for this client without keys.
  const email = `ops-int-${Date.now()}@platform.test`;
  execFileSync('node', ['-r', '@swc-node/register', 'scripts/create-operator.ts'], {
    cwd: '../api',
    env: { ...process.env, DATABASE_URL: E2E_DATABASE_URL, OPERATOR_EMAIL: email, OPERATOR_PASSWORD: 'operator-password-1', OPERATOR_NAME: 'E2E Integrations', OPERATOR_ROLE: 'ADMIN' },
  });
  const ops = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: PREVIEW_DIR ? 2 : 1, reducedMotion: 'reduce' })).newPage();
  await ops.goto('/operator/login');
  await ops.getByLabel('Email').fill(email);
  await ops.getByLabel('Password').fill('operator-password-1');
  await ops.getByRole('button', { name: 'Sign in' }).click();
  await ops.getByRole('navigation', { name: 'Operator' }).getByRole('link', { name: 'Integration catalogue' }).click();
  await expect(ops.getByRole('heading', { level: 1, name: 'Integration catalogue' })).toBeVisible();
  await shot(ops, '06-console-catalogue');
  const name = `Acme Ops ${Date.now().toString(36)}`;
  await ops.getByRole('button', { name: 'New connection type' }).click();
  const form = ops.locator('[data-type-form]');
  await form.getByLabel('Name', { exact: true }).fill(name);
  await form.getByLabel('What it does (shown to clients)').fill('Reads the Acme Ops account.');
  await form.getByLabel('Address', { exact: true }).fill(`http://127.0.0.1:${PORT}`);
  await form.getByLabel('How keys are sent').selectOption('header');
  await form.getByLabel('Header name', { exact: true }).fill('X-Token');
  await form.getByLabel('Value', { exact: true }).fill('{api_key}');
  await form.getByLabel('Test path', { exact: true }).fill('/v1/me');
  await form.getByLabel('Account name field (optional)').fill('name');
  await form.getByLabel('Field key').first().fill('api_key');
  await form.getByRole('button', { name: 'Add field' }).click();
  await form.getByLabel('Field key').nth(1).fill('team');
  await form.getByLabel('Field label').nth(1).fill('Team name');
  await shot(ops, '07-console-new-type', true);
  await form.getByRole('button', { name: 'Add to the catalogue' }).click();
  await expect(form).toBeHidden();
  const row = ops.locator('[data-console-integration]').filter({ hasText: name });
  await expect(row.getByText('Made in the Console')).toBeVisible();

  await ops.goto(`/operator/clients/${me.tenant.id}?tab=integrations`);
  const card = ops.locator('[data-client-integrations]');
  await card.getByRole('searchbox', { name: 'Search integrations' }).fill(name);
  const entry = card.locator('[data-client-integration]').filter({ hasText: name });
  await entry.getByRole('button', { name: 'Prepare' }).click();
  await entry.getByLabel('Name for the connection').fill('Acme for sales');
  await entry.getByLabel('Team name').fill('Sales EMEA');
  await entry.getByRole('button', { name: 'Prepare for the client' }).click();
  await expect(entry.locator('[data-client-connection="prepared"]')).toContainText('Acme for sales');
  await shot(ops, '08-console-client-integrations', true);

  // The client sees "Prepared by SampForce", adds its key, tests and switches it on.
  await page.goto('/app/integrations');
  const prepared = main.locator('[data-integrations-hub] a').filter({ hasText: 'Acme for sales' });
  await expect(prepared.getByText('Prepared by SampForce')).toBeVisible();
  await shot(page, '09-hub-with-connections');
  await prepared.click();
  await main.getByRole('link', { name: 'Add keys and switch on' }).click();
  await expect(main.getByText('SampForce (E2E Integrations) prepared this connection.')).toBeVisible();
  await expect(main.getByLabel('Team name')).toHaveValue('Sales EMEA');
  await main.getByLabel('API key').fill(TOKEN);
  await shot(page, '10-switch-on-prepared');
  await main.getByRole('button', { name: 'Test & save' }).click();
  await expect(main.locator('[data-connection-state="connected"]')).toBeVisible();
  await expect(main.getByText('Acme Ops', { exact: true })).toBeVisible();

  // Once switched on, the Console sees only its state and can no longer change it.
  await ops.reload();
  await card.getByRole('searchbox', { name: 'Search integrations' }).fill(name);
  await expect(entry.locator('[data-client-connection="connected"]')).toBeVisible();
  await expect(entry.getByRole('button', { name: 'Withdraw' })).toHaveCount(0);
});
