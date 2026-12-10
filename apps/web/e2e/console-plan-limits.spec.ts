import { execFileSync } from 'node:child_process';
import { expect, type Page, test } from '@playwright/test';
import { E2E_DATABASE_URL } from './helpers';

/**
 * Console plans and client limits (ADR 0140): usage limits per plan in a grid, duplicate, stop offering and delete a
 * Console-made plan, and a client's own usage limits on its Subscription tab.
 */
const PREVIEW_DIR = process.env.PREVIEW_DIR;
const ORIGIN = { origin: 'http://localhost:3000' };

test.use({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 }, deviceScaleFactor: PREVIEW_DIR ? 2 : 1 });

async function shot(page: Page, name: string) {
  if (!PREVIEW_DIR) return;
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${PREVIEW_DIR}/${name}.png` });
}

function operator(): string {
  const email = `ops-limits-${Date.now()}@platform.test`;
  execFileSync('node', ['-r', '@swc-node/register', 'scripts/create-operator.ts'], {
    cwd: '../api',
    env: { ...process.env, DATABASE_URL: E2E_DATABASE_URL, OPERATOR_EMAIL: email, OPERATOR_PASSWORD: 'operator-password-1', OPERATOR_NAME: 'Lim Ops', OPERATOR_ROLE: 'ADMIN' },
  });
  return email;
}

async function signIn(page: Page, email: string) {
  await page.goto('/operator/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('operator-password-1');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('navigation', { name: 'Operator' })).toBeVisible();
}

test('the Console sets usage limits on a plan, duplicates, stops offering and deletes it, and sets a client’s own limits', async ({ page: ops }) => {
  test.setTimeout(150_000);
  await signIn(ops, operator());
  const stamp = Date.now().toString().slice(-5);
  const name = `Research Basic ${stamp}`;
  const made = await ops.request.post('/api/v1/operator/console-plans', {
    headers: ORIGIN,
    data: {
      name, features: ['company_enrichment', 'company_discovery'], reason: 'Small research teams',
      limits: { maxUsers: null, maxPipelines: null, monthlyAiCredits: 100, automationRunsPerMonth: 1000, maxManagerWorkspaces: 2, maxExecutiveWorkspaces: 8 },
      terms: { description: 'Small research teams', priceCents: 4900, currency: 'USD', billingFrequency: 'MONTH', supportLevel: 'STANDARD', durationMonths: 12, autoRenew: true, upgradeTo: [], available: true },
    },
  });
  expect(made.ok(), await made.text()).toBe(true);

  // Usage limits in the plan editor's grid.
  await ops.getByRole('navigation', { name: 'Operator' }).getByRole('link', { name: 'Plans' }).click();
  const card = ops.locator('[data-console-plans] [data-plan-card]').filter({ hasText: name });
  await expect(card).toContainText('No usage limits');
  await card.getByRole('button', { name: `Edit ${name}` }).click();
  const dialog = ops.getByRole('dialog', { name: `Edit ${name}` });
  await dialog.getByLabel('Company auto-fill, per day').fill('10');
  await dialog.getByLabel('Company Discovery searches, per month').fill('200');
  await dialog.locator('[data-usage-grid]').scrollIntoViewIfNeeded();
  await shot(ops, '03-plan-usage-grid');
  await dialog.getByLabel('Reason').fill('Ten auto-fills a day');
  await dialog.getByRole('button', { name: 'Save plan' }).click();
  await expect(dialog).toBeHidden();
  await expect(card).toContainText('Company auto-fill 10 a day · Company Discovery searches 200 a month');

  // Duplicate: same limits, not offered yet.
  await card.getByRole('button', { name: `Duplicate ${name}` }).click();
  const dup = ops.getByRole('dialog', { name: `Duplicate ${name}` });
  await dup.getByLabel('Name of the new plan').fill(`Research Pro ${stamp}`);
  await dup.getByLabel('Reason').fill('Bigger variant');
  await dup.getByRole('button', { name: 'Duplicate plan' }).click();
  const copy = ops.locator('[data-console-plans] [data-plan-card]').filter({ hasText: `Research Pro ${stamp}` });
  await expect(copy).toContainText('Not offered');
  await expect(copy).toContainText('Company auto-fill 10 a day');
  await copy.getByRole('button', { name: `Offer Research Pro ${stamp}` }).click();
  const offer = ops.getByRole('dialog', { name: `Offer Research Pro ${stamp}` });
  await offer.getByLabel('Reason').fill('Ready to sell');
  await offer.getByRole('button', { name: 'Offer plan' }).click();
  await expect(copy).not.toContainText('Not offered');
  await copy.scrollIntoViewIfNeeded();
  await shot(ops, '04-plan-cards');

  // Delete the copy.
  await copy.getByRole('button', { name: `Delete Research Pro ${stamp}` }).click();
  const del = ops.getByRole('dialog', { name: `Delete Research Pro ${stamp}` });
  await del.getByLabel('Reason').fill('Not needed after all');
  await del.getByRole('button', { name: 'Delete plan' }).click();
  await expect(copy).toHaveCount(0);

  // A client on the plan, with its own limit over the plan's.
  const client = await ops.request.post('/api/v1/operator/clients', {
    headers: ORIGIN,
    data: { organisation: { name: `Limits Client ${stamp}` }, administrator: { name: 'Lu Limits', email: `lu-${stamp}@client.test` }, planCode: 'growth', seats: 4, reason: 'New client' },
  });
  expect(client.status()).toBe(201);
  const id = ((await client.json()) as { client: { id: string } }).client.id;
  await ops.goto(`/operator/clients/${id}?tab=subscription`);
  const usage = ops.locator('[data-client-usage]');
  await expect(usage.locator('[data-usage-row="company_autofill"]')).toContainText('0 / ∞');
  await usage.getByRole('button', { name: 'Change limits' }).click();
  await usage.getByLabel('Company auto-fill, per day').fill('25');
  await usage.getByLabel('Find people, per month').fill('none');
  await usage.getByLabel('Reason').fill('Agreed in the contract');
  await usage.getByRole('button', { name: 'Save limits' }).click();
  await expect(usage.locator('[data-usage-row="company_autofill"]')).toContainText('0 / 25');
  await expect(usage.locator('[data-usage-row="company_autofill"]')).toContainText('Client’s own');
  await usage.scrollIntoViewIfNeeded();
  await shot(ops, '05-client-usage-limits');
});
