import { execFileSync } from 'node:child_process';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { E2E_DATABASE_URL, setUsageLimits, signUp } from './helpers';
import { expectCleanLayout } from './layout-check';

/**
 * Billing (ADR 0141): the Super Workspace sees its whole subscription, every feature and limit the Console gave it,
 * its usage and workspace slots; it asks Sampledge for more, the billing team quotes, the client accepts and reports
 * the payment, the billing team verifies it by hand, approves and applies; the change shows on the client's page.
 */
const PREVIEW_DIR = process.env.PREVIEW_DIR;

test.use({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 }, deviceScaleFactor: PREVIEW_DIR ? 2 : 1 });

async function shot(page: Page, name: string, locator?: ReturnType<Page['locator']>) {
  if (!PREVIEW_DIR) return;
  if (locator) await locator.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${PREVIEW_DIR}/${name}.png` });
}

async function axe(page: Page) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(r.violations.map((v) => `${v.id} ${v.nodes[0]?.target} ${v.nodes[0]?.failureSummary}`)).toEqual([]);
}

function operator(): string {
  const email = `ops-billing-${Date.now()}@platform.test`;
  execFileSync('node', ['-r', '@swc-node/register', 'scripts/create-operator.ts'], {
    cwd: '../api',
    env: { ...process.env, DATABASE_URL: E2E_DATABASE_URL, OPERATOR_EMAIL: email, OPERATOR_PASSWORD: 'operator-password-1', OPERATOR_NAME: 'Bea Billing', OPERATOR_ROLE: 'ADMIN' },
  });
  return email;
}

async function consoleSignIn(page: Page, email: string) {
  await page.goto('/operator/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('operator-password-1');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('navigation', { name: 'Operator' })).toBeVisible();
}

test('the billing page shows the subscription, features, limits, workspaces, policies and history', async ({ page, browser }) => {
  test.setTimeout(120_000);
  await signUp(page, 'Billing View Ltd', { plan: 'launch' });
  await setUsageLimits(page, { discovery_searches: { day: 20 } }, { discovery_searches: 16 });

  // The Console writes one policy and a payment method; nothing else is shown.
  const ops = await (await browser.newContext()).newPage();
  await consoleSignIn(ops, operator());
  await ops.goto('/operator/billing?tab=settings');
  await ops.getByLabel('Payment terms and due dates').fill('Invoices are due within 7 days of acceptance.');
  await ops.getByRole('button', { name: 'Save policies' }).click();
  await expect(ops.getByText('Saved. Clients see the new text on their next visit.')).toBeVisible();
  await ops.getByRole('button', { name: 'Add a payment method' }).click();
  await ops.getByLabel('Name').last().fill('HDFC current account');
  await ops.getByLabel('Details clients see (account, IFSC, UPI ID…)').last().fill('Account 001122334455\nIFSC HDFC0000123');
  await ops.getByRole('button', { name: 'Save payment methods' }).click();
  await expect(ops.locator('[data-methods-form]').getByText('Saved.')).toBeVisible();

  await page.goto('/app/billing');
  await expect(page.getByRole('heading', { level: 1, name: 'Billing' })).toBeVisible();
  const overview = page.locator('[data-billing-overview]');
  await expect(overview.locator('[data-plan-name]')).toHaveText('SampForce Launch');
  await expect(overview.getByText('Active', { exact: true })).toBeVisible();
  // 16 of 20 searches today is 80%: warned, with a way to ask for more.
  await expect(page.getByText(/Company Discovery searches: 80% of 20 per day used/)).toBeVisible();
  await expect(page.locator('#usage').getByRole('progressbar', { name: 'Company Discovery searches, per day' })).toBeVisible();
  await expect(page.locator('#usage').getByRole('progressbar', { name: 'People (seats), in total' })).toBeVisible();
  // Every feature, with what the plan gives.
  const features = page.locator('[data-billing-features]');
  await expect(features.locator('[data-feature="rfqs"][data-included="yes"]')).toBeVisible();
  await expect(features.locator('[data-feature="territories"][data-included="no"]')).toBeVisible();
  // Workspace slots.
  await expect(page.locator('[data-allocation="manager"]')).toContainText('Allocated');
  // Only what the Console wrote.
  const policies = page.locator('[data-billing-policies]');
  await expect(policies.locator('[data-policy]')).toHaveCount(1);
  await expect(policies.getByText('Payment terms and due dates')).toBeVisible();
  await expect(page.locator('[data-payment-methods]')).toContainText('IFSC HDFC0000123');
  // Usage history with filters.
  const history = page.locator('[data-usage-history]');
  await history.getByRole('button', { name: 'Last 7 days' }).click();
  await expect(history.locator('[data-history-meter="ai_credits"]')).toBeVisible();
  await history.getByRole('button', { name: 'Custom range' }).click();
  await expect(history.getByLabel('From')).toBeVisible();

  // The section menu sticks over content scrolled beneath it on purpose; check the layout from the top.
  await page.evaluate(() => window.scrollTo(0, 0));
  await expectCleanLayout(page, 'main');
  await axe(page);
  await shot(page, '01-overview');
  await shot(page, '02-features', page.locator('#plan-includes'));
  await shot(page, '03-usage', page.locator('#usage'));
  await shot(page, '04-workspaces-and-limits', page.locator('#workspaces'));
  await shot(page, '05-upgrade', page.locator('#upgrade'));
  await shot(page, '06-terms', page.locator('#terms'));

  // Phone width: nothing overlaps.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(overview.locator('[data-plan-name]')).toBeVisible();
  await expectCleanLayout(page, 'main');
  await shot(page, '07-phone');
});

test('a request goes from the client to a quotation, a verified payment and a change on the plan', async ({ page, browser }) => {
  test.setTimeout(150_000);
  await signUp(page, 'Billing Flow Ltd', { plan: 'launch' });
  await page.goto('/app/billing');

  // Ask for two more Manager Workspaces.
  await page.locator('[data-allocation="manager"]').scrollIntoViewIfNeeded();
  await page.getByRole('button', { name: 'Ask for more workspaces' }).click();
  const ask = page.getByRole('dialog', { name: 'Ask Sampledge for more' });
  await ask.getByLabel('More Manager Workspaces').fill('2');
  await ask.getByLabel('Anything Sampledge should know (optional)').fill('Two new regional teams');
  await shot(page, '08-request-form');
  await ask.getByRole('button', { name: 'Send to Sampledge' }).click();
  await expect(ask.getByText(/Request BR-\d{6} sent/)).toBeVisible();
  const number = (await ask.getByText(/Request BR-\d{6} sent/).textContent())!.match(/BR-\d{6}/)![0];
  await ask.getByRole('button', { name: 'Close' }).first().click();
  await expect(page.locator(`[data-request="${number}"]`)).toContainText('Submitted');

  // The billing team quotes it.
  const ops = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  await consoleSignIn(ops, operator());
  await ops.getByRole('navigation', { name: 'Operator' }).getByRole('link', { name: 'Billing requests' }).click();
  await expect(ops.getByRole('heading', { level: 1, name: 'Billing requests' })).toBeVisible();
  await ops.locator(`[data-queue-request="${number}"]`).getByRole('button', { name: number }).click();
  const desk = ops.getByRole('dialog');
  await expect(desk).toContainText('Billing Flow Ltd');
  await desk.getByRole('button', { name: 'Start review' }).click();
  await expect(desk).toContainText('Under review');
  await desk.getByRole('button', { name: 'Prepare quotation' }).click();
  const builder = desk.locator('[data-quotation-builder]');
  await builder.getByRole('textbox', { name: 'Item', exact: true }).fill('Manager Workspace');
  await builder.getByLabel('Qty', { exact: true }).fill('2');
  await builder.getByLabel('Unit price', { exact: true }).fill('50');
  await builder.getByLabel('Tax %', { exact: true }).fill('18');
  await builder.getByLabel('Tax name', { exact: true }).fill('GST');
  await expect(builder.locator('[data-quotation-totals]')).toContainText('$118.00');
  await expect(builder.getByLabel('Manager Workspaces allowed')).toHaveValue('5');
  await shot(ops, '09-console-quotation');
  await builder.getByRole('button', { name: 'Share quotation with the client' }).click();
  await expect(desk.locator('[data-desk-quotation]')).toContainText('Quotation v1');

  // The client accepts and reports the payment; it is not paid until verified.
  await page.reload();
  await page.locator(`[data-request="${number}"]`).getByRole('button', { name: number }).click();
  const req = page.getByRole('dialog');
  await expect(req.locator('[data-quotation="1"]')).toContainText('$118.00');
  await expect(req.locator('[data-quotation-changes]')).toContainText('Manager Workspaces: 5');
  await expect(req.locator('[data-request-tracker]')).toHaveAttribute('data-request-tracker', 'AWAITING_CUSTOMER_APPROVAL');
  await shot(page, '10-client-quotation');
  await req.getByRole('button', { name: 'Accept quotation' }).click();
  await expect(req.locator('[data-request-tracker]')).toHaveAttribute('data-request-tracker', 'PAYMENT_PENDING');
  await req.getByLabel('Transaction reference').fill('UTR-778899');
  await req.getByRole('button', { name: 'Submit payment details' }).click();
  await expect(req.getByText('Payment under verification').first()).toBeVisible();
  await shot(page, '11-client-payment');
  await page.keyboard.press('Escape');

  // The billing team verifies, approves and applies.
  await ops.goto('/operator/billing?tab=payments');
  const pay = ops.locator('[data-verify-payment="UTR-778899"]');
  await expect(pay).toContainText('Billing Flow Ltd');
  await shot(ops, '12-console-verify');
  await pay.getByRole('button', { name: 'Verify payment' }).click();
  await expect(pay).toHaveCount(0);
  await ops.goto('/operator/billing');
  await ops.locator(`[data-queue-request="${number}"]`).getByRole('button', { name: number }).click();
  await desk.getByRole('button', { name: 'Approve' }).click();
  await desk.getByRole('button', { name: 'Apply to the client’s plan' }).click();
  await expect(desk.locator('[data-request-tracker]')).toHaveAttribute('data-request-tracker', 'COMPLETED');

  // The client's page follows: five Manager Workspaces, the request completed, a paid receipt.
  await page.reload();
  await expect(page.locator('[data-allocation="manager"]')).toContainText('5');
  await expect(page.locator(`[data-request="${number}"]`)).toContainText('Completed');
  await page.locator(`[data-request="${number}"]`).getByRole('button', { name: number }).click();
  await expect(page.getByRole('dialog').locator('[data-applied-changes]')).toContainText('Manager Workspaces allowed: 5');
  await page.keyboard.press('Escape');
  await page.locator('[data-billing-invoices]').getByRole('link', { name: /Receipt/ }).click();
  const doc = page.locator('[data-invoice-document]');
  await expect(doc).toContainText('Billing Flow Ltd');
  await expect(doc.locator('[data-invoice-outstanding]')).toHaveText('$0.00');
  await expect(doc).toContainText('Payment successful');
  await expectCleanLayout(page, 'main');
  await shot(page, '13-receipt');
});
