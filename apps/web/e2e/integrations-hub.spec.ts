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
 * API & Integrations (ADR 0104, simplified by ADR 0105), end to end. The Super Workspace sees Connected, Available and
 * Not in your plan; adds a custom integration (a wrong key is refused and nothing is saved, the right key passes), tests
 * it again and disconnects it. The Console only grants: it disables an integration, enables it for one company, sees
 * the plan matrix, limits, every company's connections and the audit log, and adds a connection type the company then
 * connects itself. Run with PREVIEW_DIR set to save the screenshots used in the step-by-step guide.
 */
test('the Console grants, the Super Workspace connects', async ({ browser, page }) => {
  test.setTimeout(180_000);
  await signUp(page, 'Frequent Research');
  const me = (await (await page.request.get('/api/v1/auth/me')).json()) as { tenant: { id: string } };

  // The Integrations tab: Connected, Available (Microsoft 365, Google Workspace, Dialer, Website enquiries first), and
  // what is not in the plan, folded away.
  await page.goto('/app/integrations');
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 1, name: 'API & Integrations' })).toBeVisible();
  await expect(main.getByRole('tab', { name: 'Integrations' })).toHaveAttribute('aria-selected', 'true');
  const hub = main.locator('[data-integrations-hub]');
  await expect(hub.getByText('Nothing connected yet. Start with one of the integrations below.')).toBeVisible();
  const available = hub.getByRole('list', { name: 'Available integrations' });
  await expect(available.locator('[data-integration]').first()).toHaveAttribute('data-integration', 'microsoft_365');
  for (const key of ['microsoft_365', 'google_workspace', 'cloud_dialer', 'website_enquiries']) await expect(available.locator(`[data-integration="${key}"]`)).toBeVisible();
  await expectNoA11yViolations(page);
  await shot(page, '01-super-integrations-tab', true);

  // Microsoft 365: one Connect button that opens Microsoft's sign-in; the company's own Entra app is optional.
  await available.getByRole('link', { name: 'Connect Microsoft 365' }).click();
  await expect(main.getByRole('heading', { level: 1, name: 'Connect Microsoft 365' })).toBeVisible();
  await expect(main.getByRole('button', { name: 'Connect Microsoft 365' })).toBeVisible();
  await shot(page, '02-super-connect-microsoft-365');
  await main.getByText('Use your own Microsoft Entra app (optional)').click();
  await expect(main.locator('[data-redirect-uri]')).toContainText('/api/v1/integrations/microsoft/callback');
  await shot(page, '03-super-microsoft-own-app', true);

  // Add integration: only what the plan includes, grouped by category, with search.
  await page.goto('/app/integrations/catalogue');
  await expect(main.getByRole('heading', { level: 1, name: 'Add an integration' })).toBeVisible();
  await expect(main.getByRole('heading', { name: 'Lead sources' })).toBeVisible();
  await expect(main.locator('[data-integration="quickbooks"]')).toHaveCount(0);
  await shot(page, '04-super-add-integration');

  // A custom integration: a wrong key is refused and nothing is saved.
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
  await shot(page, '05-super-custom-integration', true);
  await main.getByRole('button', { name: 'Test & save' }).click();
  await expect(page).toHaveURL(/\/app\/integrations\/connections\/.+\?saved=1/);
  await expect(main.getByRole('heading', { level: 1, name: 'Ops API' })).toBeVisible();
  await expect(main.locator('[data-connection-state="connected"]')).toBeVisible();
  await expect(page.locator('body')).not.toContainText(TOKEN);
  await expect(main.getByText('••••1234')).toBeVisible();
  await main.getByRole('button', { name: 'Test again' }).click();
  await expect(main.locator('[data-test-result="ok"]')).toBeVisible();
  await expectNoA11yViolations(page);
  await shot(page, '06-super-connection-page', true);

  // Connected table on the Integrations tab.
  await page.goto('/app/integrations');
  const table = hub.getByRole('table', { name: 'Connected integrations' });
  await expect(table.locator('[data-connection="custom_rest"]')).toContainText('Connected');
  await shot(page, '07-super-connected-table', true);

  // The Console: permission only.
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
  await shot(ops, '10-console-catalogue');

  // Disable HubSpot: only on/off and plans are asked; no connections, no calls per month.
  await ops.getByRole('searchbox', { name: 'Search integrations' }).fill('HubSpot');
  const hubspot = ops.locator('[data-console-integration="hubspot"]');
  await hubspot.getByRole('button', { name: 'Permission' }).click();
  const editor = hubspot.locator('[data-permission-editor="hubspot"]');
  await expect(editor.getByText('Calls per month')).toHaveCount(0);
  await expect(editor.getByText('Connections per client')).toHaveCount(0);
  await editor.getByLabel(/Available for selected plans/).check();
  await shot(ops, '11-console-permission-editor', true);
  await editor.getByLabel(/^Disabled/).check();
  await editor.getByRole('button', { name: 'Save permission' }).click();
  await expect(hubspot.locator('[data-permission="disabled"]')).toBeVisible();
  await page.goto('/app/integrations');
  await hub.locator('[data-unavailable] summary').click();
  await expect(hub.getByRole('list', { name: 'Integrations not in your plan' }).locator('[data-integration="hubspot"]')).toBeVisible();
  await expect(hub.getByText('This integration is not included in your current plan. Contact your administrator.')).toBeVisible();
  await shot(page, '08-super-not-in-plan', true);

  // Enabled for this one company, on the client's page.
  await ops.goto(`/operator/clients/${me.tenant.id}?tab=integrations`);
  const card = ops.locator('[data-client-integrations]');
  await card.getByRole('searchbox', { name: 'Search integrations' }).fill('HubSpot');
  const entry = card.locator('[data-client-integration="hubspot"]');
  await expect(entry.getByText('Switched off by SampForce')).toBeVisible();
  await card.getByRole('searchbox', { name: 'Search integrations' }).fill('');
  await expect(card.locator('[data-client-integration="custom_rest"] [data-client-connection="connected"]')).toContainText('Ops API');
  await shot(ops, '12-console-client-integrations', true);

  // Plan matrix, limits, every company's connections and the audit log.
  await ops.goto('/operator/integrations');
  await ops.getByRole('tab', { name: 'Plan matrix' }).click();
  await expect(ops.getByRole('table', { name: 'Plan matrix' })).toBeVisible();
  await shot(ops, '13-console-plan-matrix');
  await ops.getByRole('tab', { name: 'Limits' }).click();
  await ops.getByRole('searchbox', { name: 'Search integrations' }).fill('Dialer');
  await ops.locator('[data-limits-row="cloud_dialer"]').getByRole('button', { name: 'Limits' }).click();
  await shot(ops, '14-console-limits', true);
  await ops.getByRole('tab', { name: 'Company connections' }).click();
  const conns = ops.getByRole('table', { name: 'Company connections' });
  await expect(conns.locator('[data-console-connection="custom_rest"]').first()).toContainText('Frequent Research');
  await expect(ops.locator('body')).not.toContainText(TOKEN);
  await shot(ops, '15-console-company-connections');
  await ops.getByRole('tab', { name: 'Audit log' }).click();
  await expect(ops.getByLabel('Integration audit log').locator('[data-activity="console"]').first()).toContainText('HubSpot');
  await shot(ops, '16-console-audit-log');

  // A connection type made in the Console; the company connects it itself.
  await ops.getByRole('tab', { name: 'Catalogue' }).click();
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
  await form.getByRole('button', { name: 'Add to the catalogue' }).click();
  await expect(form).toBeHidden();
  await ops.getByRole('searchbox', { name: 'Search integrations' }).fill(name);
  await expect(ops.locator('[data-console-integration]').filter({ hasText: name }).getByText('Made in the Console')).toBeVisible();

  await page.goto('/app/integrations/catalogue');
  await main.getByRole('searchbox', { name: 'Search integrations' }).fill(name);
  await main.getByRole('link', { name: `Connect ${name}` }).click();
  await main.getByLabel('API key').fill(TOKEN);
  await main.getByRole('button', { name: 'Test & save' }).click();
  await expect(main.locator('[data-connection-state="connected"]')).toBeVisible();
  await expect(main.getByText('Acme Ops', { exact: true })).toBeVisible();

  // Disconnecting wipes the keys and keeps the history.
  await main.getByRole('button', { name: 'Disconnect' }).click();
  await expect(main.locator('[data-connection-state="disconnected"]')).toBeVisible();
  await expect(main.getByRole('link', { name: 'Reconnect' })).toBeVisible();
  await expect(main.locator('[data-event="disconnected"]')).toBeVisible();

  // The company dialer: connected once in Calls > Dialer settings, for everyone.
  await page.goto('/app/calls?tab=settings&dialer=company');
  await expect(page.getByRole('dialog')).toBeVisible();
  await shot(page, '09-super-company-dialer-providers');
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-company-dialers]')).toBeVisible();
});
