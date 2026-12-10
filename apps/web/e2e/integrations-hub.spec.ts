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
 * API & Integrations (ADR 0104, 0105, 0142), end to end. Every company is offered only SampBidx, SampConnect and Email
 * (SMTP); nothing else shows on its Integrations page until the Console gives it. The Console gives Microsoft 365 and
 * custom APIs to this one company, adds a new tool and gives it too; the company's Super Workspace connects each with
 * its own keys (a wrong key is refused and nothing is saved), tests and disconnects. The Console also disables an
 * integration, sees the plan matrix, limits, every company's connections and the audit log. Run with PREVIEW_DIR set to
 * save the screenshots used in the step-by-step guide.
 */
test('the Console gives integrations, the Super Workspace connects only those', async ({ browser, page }) => {
  test.setTimeout(240_000);
  await signUp(page, 'Frequent Research');
  const me = (await (await page.request.get('/api/v1/auth/me')).json()) as { tenant: { id: string } };

  // The Integrations tab: empty at first, and Add a connection offers only the short list.
  await page.goto('/app/integrations');
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 1, name: 'API & Integrations' })).toBeVisible();
  await expect(main.getByRole('tab', { name: 'Integrations' })).toHaveAttribute('aria-selected', 'true');
  const hub = main.locator('[data-integrations-hub]');
  await expect(hub.getByRole('heading', { name: 'Nothing connected yet' })).toBeVisible();
  await expectNoA11yViolations(page);
  await hub.getByRole('button', { name: 'Add a connection' }).first().click();
  const panel = page.getByRole('dialog');
  await expect(page).toHaveURL(/\/app\/integrations\?open=add$/);
  const available = panel.locator('[data-add-connection]');
  for (const key of ['sampbidx', 'sampconnect', 'sampconnect_calendar', 'smtp', 'website_enquiries']) await expect(available.locator(`[data-integration="${key}"]`)).toBeVisible();
  await expect(available.locator('[data-integration]')).toHaveCount(5);
  for (const key of ['microsoft_365', 'hubspot', 'cloud_dialer']) await expect(available.locator(`[data-integration="${key}"]`)).toHaveCount(0);
  await expect(available.getByRole('link', { name: 'Add custom integration' })).toHaveCount(0);
  await expect(available.locator('[data-ask-sampforce]')).toContainText('SampForce adds it for your organisation');
  await expectNoA11yViolations(page);
  await shot(page, '01-super-only-given-integrations', true);
  await page.goto('/app/integrations/catalogue');
  await expect(main.getByRole('heading', { level: 1, name: 'Add an integration' })).toBeVisible();
  await expect(main.locator('[data-integration]')).toHaveCount(5);
  await expect(main.getByRole('link', { name: 'Add custom integration' })).toHaveCount(0);
  expect((await page.request.post('/api/v1/org-integrations/oauth/start', { data: { key: 'microsoft_365', label: 'Microsoft 365' }, headers: { origin: 'http://localhost:3000' } })).status()).toBe(403);

  // The Console.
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
  await ops.getByRole('navigation', { name: 'Operator' }).getByRole('link', { name: 'API & Integrations' }).click();
  await expect(ops.getByRole('heading', { level: 1, name: 'API & Integrations' })).toBeVisible();
  // The few offered to every company come first; the rest are for chosen companies only.
  await expect(ops.locator('[data-console-integration]').first()).toContainText('Every company');
  await expect(ops.locator('[data-console-integration="hubspot"] [data-permission="chosen_companies"]')).toBeVisible();
  await shot(ops, '10-console-catalogue');

  // Give Microsoft 365 to Frequent Research from the integration's own row.
  await ops.getByRole('searchbox', { name: 'Search integrations' }).fill('Microsoft 365');
  const ms = ops.locator('[data-console-integration="microsoft_365"]');
  await ms.getByRole('button', { name: 'Give to companies' }).click();
  const give = ms.locator('[data-give-to-companies="microsoft_365"]');
  await give.getByRole('searchbox', { name: 'Search companies' }).fill('Frequent Research');
  await shot(ops, '11-console-give-to-companies', true);
  await give.locator(`[data-give-tenant="${me.tenant.id}"]`).getByRole('button', { name: 'Give Microsoft 365 to Frequent Research' }).click();
  await expect(give.locator(`[data-give-tenant="${me.tenant.id}"][data-give-state="available"]`)).toBeVisible();

  // Give custom APIs on the client's own page.
  await ops.goto(`/operator/clients/${me.tenant.id}?tab=integrations`);
  const card = ops.locator('[data-client-integrations]');
  await expect(card.locator('[data-client-integration="microsoft_365"]')).toContainText('given to this company');
  await card.getByRole('searchbox', { name: 'Search integrations' }).fill('Custom REST');
  const customRow = card.locator('[data-client-integration="custom_rest"]');
  await expect(customRow.getByText('Not given to your organisation')).toBeVisible();
  await customRow.getByRole('radio', { name: 'Given', exact: true }).click();
  await expect(customRow.getByText('Has it')).toBeVisible();
  await card.getByRole('searchbox', { name: 'Search integrations' }).fill('');
  await shot(ops, '12-console-client-integrations', true);

  // The Super Workspace now sees exactly what it was given.
  await page.goto('/app/integrations?open=add');
  for (const key of ['sampbidx', 'sampconnect', 'sampconnect_calendar', 'smtp', 'website_enquiries', 'microsoft_365']) await expect(available.locator(`[data-integration="${key}"]`)).toBeVisible();
  await expect(available.locator('[data-integration]')).toHaveCount(6);
  await expect(available.getByRole('link', { name: 'Add custom integration' })).toBeVisible();
  await shot(page, '02-super-after-console-gave', true);

  // Microsoft 365: one Connect button that opens Microsoft's sign-in; the company's own Entra app is optional.
  await available.getByRole('link', { name: 'Connect Microsoft 365' }).click();
  await expect(main.getByRole('heading', { level: 1, name: 'Connect Microsoft 365' })).toBeVisible();
  await expect(main.getByRole('button', { name: 'Connect Microsoft 365' })).toBeVisible();
  await main.getByText('Use your own Microsoft Entra app (optional)').click();
  await expect(main.locator('[data-redirect-uri]')).toContainText('/api/v1/integrations/microsoft/callback');
  await shot(page, '03-super-microsoft-own-app', true);

  // A custom integration: a wrong key is refused and nothing is saved.
  await page.goto('/app/integrations/catalogue');
  await main.getByRole('link', { name: 'Add custom integration' }).click();
  await expect(main.getByRole('heading', { level: 1, name: 'Add custom integration' })).toBeVisible();
  await main.getByLabel('Name for this connection').fill('Ops API');
  await main.getByLabel('Provider').fill('Acme Inc.');
  await main.getByLabel('API address', { exact: true }).fill(`http://127.0.0.1:${PORT}`);
  await main.getByLabel('Sign-in method').selectOption('header');
  await main.getByLabel('Header or parameter name').fill('X-Token');
  await main.getByLabel('Key, token or password').fill('wrong-token');
  await main.getByLabel('Test path').fill('/v1/me');
  await main.getByRole('button', { name: 'Test', exact: true }).click();
  await expect(main.locator('[data-test-result="failed"]')).toContainText('It did not work');
  expect(((await (await page.request.get('/api/v1/org-integrations')).json()) as unknown[]).length).toBe(0);

  // The right key passes, is saved, and is never shown again.
  await main.getByLabel('Key, token or password').fill(TOKEN);
  await main.getByRole('button', { name: 'Test', exact: true }).click();
  await expect(main.locator('[data-test-result="ok"]')).toContainText('It works');
  await main.getByRole('button', { name: 'Test & save' }).click();
  await expect(page).toHaveURL(/\/app\/integrations\?open=org:.+&saved=1/);
  await expect(panel.getByRole('heading', { level: 2, name: 'Ops API' })).toBeVisible();
  await expect(panel.locator('[data-connection-state="connected"]')).toBeVisible();
  await expect(page.locator('body')).not.toContainText(TOKEN);
  await expect(panel.getByText('••••1234')).toBeVisible();
  await panel.getByRole('button', { name: 'Test again' }).click();
  await expect(panel.locator('[data-test-result="ok"]')).toBeVisible();
  await expectNoA11yViolations(page);

  // Closing the panel shows the list: the connection, whether it works, and what was entered.
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/\/app\/integrations$/);
  const row = hub.locator('[data-connection="custom_rest"]');
  await expect(row).toHaveAttribute('data-connection-state', 'connected');
  await row.getByRole('button', { name: /Ops API/ }).click();
  await expect(row.getByText('••••1234')).toBeVisible();
  await shot(page, '04-super-connected-table', true);

  // Taking custom APIs back to "Not given": the connection made before keeps working and stays listed, but custom
  // APIs are not offered again.
  await card.getByRole('searchbox', { name: 'Search integrations' }).fill('Custom REST');
  await customRow.getByRole('radio', { name: 'Not given', exact: true }).click();
  await expect(customRow.getByText('connected before; keeps working')).toBeVisible();
  await page.goto('/app/integrations');
  await expect(hub.locator('[data-connection="custom_rest"]')).toHaveAttribute('data-connection-state', 'connected');
  await page.goto('/app/integrations?open=add');
  await expect(available.locator('[data-integration]')).toHaveCount(6);
  await expect(available.getByRole('link', { name: 'Add custom integration' })).toHaveCount(0);

  // Disable HubSpot for everyone: only on/off and plans are asked.
  await ops.goto('/operator/integrations');
  await ops.getByRole('searchbox', { name: 'Search integrations' }).fill('HubSpot');
  const hubspot = ops.locator('[data-console-integration="hubspot"]');
  await hubspot.getByRole('button', { name: 'Permission' }).click();
  const editor = hubspot.locator('[data-permission-editor="hubspot"]');
  await expect(editor.getByText('Calls per month')).toHaveCount(0);
  await expect(editor.getByLabel(/^Chosen companies only/)).toBeChecked();
  await editor.getByLabel(/^Disabled/).check();
  await editor.getByRole('button', { name: 'Save permission' }).click();
  await expect(hubspot.locator('[data-permission="disabled"]')).toBeVisible();

  // Plan matrix, limits, every company's connections and the audit log.
  await ops.getByRole('tab', { name: 'Plan matrix' }).click();
  await expect(ops.getByRole('table', { name: 'Plan matrix' })).toBeVisible();
  await ops.getByRole('tab', { name: 'Limits' }).click();
  await ops.getByRole('searchbox', { name: 'Search integrations' }).fill('Dialer');
  await ops.locator('[data-limits-row="cloud_dialer"]').getByRole('button', { name: 'Limits' }).click();
  await ops.getByRole('tab', { name: 'Company connections' }).click();
  const conns = ops.getByRole('table', { name: 'Company connections' });
  await expect(conns.locator('[data-console-connection="custom_rest"]').first()).toContainText('Frequent Research');
  await expect(ops.locator('body')).not.toContainText(TOKEN);
  await ops.getByRole('tab', { name: 'Audit log' }).click();
  await expect(ops.getByLabel('Integration audit log').locator('[data-activity="console"]').first()).toContainText(/HubSpot|Custom/);
  await shot(ops, '16-console-audit-log');

  // Add a new tool in the Console; it goes straight to Give to companies, and only then the company sees it.
  await ops.getByRole('tab', { name: 'Catalogue' }).click();
  await ops.getByRole('searchbox', { name: 'Search integrations' }).fill('');
  const name = `Acme Ops ${Date.now().toString(36)}`;
  await ops.getByRole('button', { name: 'Add a new tool' }).click();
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
  await shot(ops, '13-console-add-a-new-tool', true);
  await form.getByRole('button', { name: 'Add the tool' }).click();
  await expect(form).toBeHidden();
  const tool = ops.locator('[data-console-integration]').filter({ hasText: name });
  await expect(tool.getByText('Made in the Console')).toBeVisible();
  const giveTool = tool.locator('[data-give-to-companies]');
  await expect(giveTool).toBeVisible();
  await page.goto('/app/integrations/catalogue');
  await expect(main.locator('[data-integration]').filter({ hasText: name })).toHaveCount(0);
  await giveTool.getByRole('searchbox', { name: 'Search companies' }).fill('Frequent Research');
  await giveTool.locator(`[data-give-tenant="${me.tenant.id}"]`).getByRole('button', { name: `Give ${name} to Frequent Research` }).click();
  await expect(giveTool.locator(`[data-give-tenant="${me.tenant.id}"][data-give-state="available"]`)).toBeVisible();
  await shot(ops, '14-console-new-tool-given', true);

  await page.goto('/app/integrations/catalogue');
  await main.getByRole('link', { name: `Connect ${name}` }).click();
  await main.getByLabel('API key').fill(TOKEN);
  await main.getByRole('button', { name: 'Test & save' }).click();
  await expect(panel.locator('[data-connection-state="connected"]')).toBeVisible();
  await expect(panel.getByText('Acme Ops', { exact: true })).toBeVisible();
  await shot(page, '05-super-connected-new-tool', true);

  // Disconnecting wipes the keys and keeps the history.
  await panel.getByRole('button', { name: 'Disconnect' }).click();
  await expect(panel.locator('[data-connection-state="disconnected"]')).toBeVisible();
  await expect(panel.locator('[data-event="disconnected"]')).toBeVisible();

  // The company dialer is still set up in Calls > Dialer settings, for everyone.
  await page.goto('/app/calls?tab=settings&dialer=company');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-company-dialers]')).toBeVisible();
});
