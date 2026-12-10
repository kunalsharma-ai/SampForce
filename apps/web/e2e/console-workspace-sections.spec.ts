import { execFileSync } from 'node:child_process';
import { expect, type Page, test } from '@playwright/test';
import { E2E_DATABASE_URL, signUp } from './helpers';

/**
 * The Console's say on one workspace (ADR 0140): allow, hide, lock or remove each section over the Super Workspace's
 * choice, and usage limits for that workspace alone, on the Console's workspace page.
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
  const email = `ops-sections-${Date.now()}@platform.test`;
  execFileSync('node', ['-r', '@swc-node/register', 'scripts/create-operator.ts'], {
    cwd: '../api',
    env: { ...process.env, DATABASE_URL: E2E_DATABASE_URL, OPERATOR_EMAIL: email, OPERATOR_PASSWORD: 'operator-password-1', OPERATOR_NAME: 'Sec Ops', OPERATOR_ROLE: 'ADMIN' },
  });
  return email;
}

test('the Console removes, hides and locks sections and sets limits for one Manager Workspace', async ({ page, browser }) => {
  test.setTimeout(150_000);
  await signUp(page, 'Sections Client Org');
  const ws = await page.request.post('/api/v1/workspaces', { headers: ORIGIN, data: { level: 'MANAGER', name: 'North Team', person: { inviteEmail: `north-${Date.now()}@client.test` } } });
  expect(ws.ok(), await ws.text()).toBe(true);
  const { id } = (await ws.json()) as { id: string };

  const ctx = await browser.newContext();
  const ops = await ctx.newPage();
  await ops.goto('/operator/login');
  await ops.getByLabel('Email').fill(operator());
  await ops.getByLabel('Password').fill('operator-password-1');
  await ops.getByRole('button', { name: 'Sign in' }).click();
  await expect(ops.getByRole('navigation', { name: 'Operator' })).toBeVisible();

  await ops.goto(`/operator/workspaces/${id}`);
  const card = ops.locator('[data-workspace-sections]');
  await expect(card.locator('[data-section-row="team_status"]')).toContainText('In use');
  await card.getByRole('button', { name: 'Change sections' }).click();
  await card.getByLabel('Team status in North Team').selectOption('remove');
  await card.getByLabel('Email verifier in North Team').selectOption('lock');
  await card.getByLabel('Recognition in North Team').selectOption('hide');
  await card.getByLabel('Reason').fill('Pilot team without these yet');
  await card.getByRole('button', { name: 'Save sections' }).click();
  await expect(card.locator('[data-section-row="team_status"]')).toContainText('Not given');
  await expect(card.locator('[data-section-row="email_verifier"]')).toContainText('View only');
  await expect(card.locator('[data-section-row="recognition"]')).toContainText('Hidden');
  await expect(card).toContainText('3 set here');
  await card.locator('[data-section-row="recognition"]').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await shot(ops, '06-workspace-sections');

  const usage = ops.locator('[data-workspace-usage]');
  await usage.getByRole('button', { name: 'Change limits' }).click();
  await usage.getByLabel('Company auto-fill, per day, this workspace').fill('5');
  await usage.getByLabel('Reason').fill('Five a day for the pilot');
  await usage.getByRole('button', { name: 'Save limits' }).click();
  await expect(usage.locator('[data-usage-row="company_autofill"]')).toContainText('0 / 5');
  await usage.scrollIntoViewIfNeeded();
  await shot(ops, '07-workspace-usage');
  await ctx.close();
});
