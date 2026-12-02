import { expect, request as playwrightRequest, test, type Page } from '@playwright/test';
import { legacyInvite, signUp, workspaceAction } from './helpers';

/*
 * Settings > Workspaces (ADR 0112, replacing Team Management): an owner removes a person completely (records handed
 * over, password asked, sign-in stopped) and withdraws an invitation that was never accepted.
 */

const ORIGIN = 'http://localhost:3000';

/** Accepts an invitation in a separate session and gives a lead to the new person. */
async function joinWithLead(token: string, name: string, lead?: string) {
  const ctx = await playwrightRequest.newContext({ baseURL: ORIGIN, extraHTTPHeaders: { origin: ORIGIN } });
  expect((await ctx.post('/api/v1/auth/invitations/accept', { data: { token, name, password: 'a-long-password-1' } })).status()).toBe(200);
  if (lead) expect((await ctx.post('/api/v1/leads', { data: { fullName: lead } })).status()).toBe(201);
  return ctx;
}

async function confirmPassword(page: Page, button: string) {
  const dialog = page.getByRole('dialog', { name: 'Confirm deletion' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Password', { exact: true }).fill('correcthorse1');
  await dialog.getByRole('button', { name: button }).click();
  await expect(dialog).toBeHidden();
}

test('an owner removes people completely and withdraws invitations', async ({ page }) => {
  await signUp(page, 'Removal E2E', { autoConfirm: false });
  const id = Math.random().toString(36).slice(2, 8);
  const simranA = `simran.a.${id}@removal.test`;
  const simranB = `simran.b.${id}@removal.test`;
  const manish = `manish.${id}@removal.test`;

  // Simran A works in an Executive Workspace; Simran B is still in the Super Workspace from before it was one person's;
  // Manish was invited to an Executive Workspace and has not joined.
  const desk = await page.request.post('/api/v1/workspaces', { data: { level: 'EXECUTIVE', name: 'Simran Desk', person: { inviteEmail: simranA, name: 'Simran A' } }, headers: { origin: ORIGIN } });
  expect(desk.status()).toBe(201);
  const a = await joinWithLead(((await desk.json()) as { inviteUrl: string }).inviteUrl.split('/invite/')[1]!, 'Simran A', 'Lead of Simran A');
  await joinWithLead((await legacyInvite(page, simranB, 'viewer')).inviteUrl.split('/invite/')[1]!, 'Simran B');
  expect((await page.request.post('/api/v1/workspaces', { data: { level: 'EXECUTIVE', name: 'Manish Desk', person: { inviteEmail: manish } }, headers: { origin: ORIGIN } })).status()).toBe(201);

  await page.goto('/app/team');
  // Team Management is gone: its address lands on Workspaces.
  await expect(page).toHaveURL(/\/app\/settings\/workspaces$/);
  if (process.env.PREVIEW_DIR) {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.screenshot({ path: `${process.env.PREVIEW_DIR}/01-workspaces-people.png`, fullPage: true });
  }
  await expect(page.locator('[data-workspace="Simran Desk"]')).toContainText('Simran A');

  // Remove Simran A: shows what moves, hands it to the owner, asks for the password.
  await workspaceAction(page, 'Simran Desk', 'Remove Simran A');
  const removeDialog = page.getByRole('dialog', { name: 'Remove Simran A' });
  await expect(removeDialog.locator('[data-impact-records]')).toContainText('1 inbound contacts');
  await expect(removeDialog.getByLabel('Who receives their records')).toContainText('Test Person');
  if (process.env.PREVIEW_DIR) await page.screenshot({ path: `${process.env.PREVIEW_DIR}/02-remove-person-dialog.png` });
  await removeDialog.getByRole('button', { name: 'Continue' }).click();
  await confirmPassword(page, 'Remove person');
  await expect(page.locator('[data-member-removed]')).toContainText('Simran A was removed. 1 records and tasks now belong to Test Person.');
  await expect(page.locator('[data-workspace="Simran Desk"]')).toContainText('Nobody in it yet');
  // Their sign-in here stopped.
  expect((await a.get('/api/v1/leads')).status()).toBe(401);

  // The lead stayed and is now the owner's.
  await page.goto('/app/leads');
  await expect(page.getByText('Lead of Simran A').first()).toBeVisible();

  // Manish's invitation is withdrawn from his workspace: its link stops working.
  await page.goto('/app/settings/workspaces');
  await expect(page.locator('[data-workspace="Manish Desk"]')).toContainText(`Invited: ${manish}`);
  await workspaceAction(page, 'Manish Desk', 'Withdraw invitation');
  await expect(page.locator('[data-workspace="Manish Desk"]')).toContainText('Nobody in it yet');

  // Simran B (no records) is removed from the Super Workspace's list without choosing anyone.
  const left = page.locator('[data-super-people]');
  await left.getByRole('button', { name: 'Remove Simran B' }).click();
  const second = page.getByRole('dialog', { name: 'Remove Simran B' });
  await expect(second.locator('[data-impact-records]')).toHaveText('None');
  await expect(second.getByLabel('Who receives their records')).toHaveCount(0);
  await second.getByRole('button', { name: 'Continue' }).click();
  await confirmPassword(page, 'Remove person');
  await expect(page.locator('[data-super-people] [data-member-removed]')).toContainText('Simran B was removed.');
  await expect(left.locator('[data-super-person]')).toHaveCount(0);
});
