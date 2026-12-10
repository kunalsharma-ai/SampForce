import { expect, type Page } from '@playwright/test';

/**
 * Signs up a new workspace. The owner opens on the Super Workspace's organisation overview (ADR 0071 part 6); the
 * senior management dashboard is at /app?view=senior and the analytics layout at /app?view=analytics. It starts on Free like any real sign-up; unless `plan` says otherwise it is then moved to
 * Enterprise Plus, so specs can reach every feature (ADR 0057). Pass `{ plan: 'free' }` to test the Free plan itself.
 */
/**
 * Deleting asks for the password (workspace redesign W1). Suites that test something else answer the Confirm deletion
 * dialog whenever it opens with this person's password; password-confirmation.spec.ts tests the dialog itself.
 */
export async function autoConfirmDeletion(page: Page, password: string) {
  const dialog = page.getByRole('dialog', { name: 'Confirm deletion' });
  await page.addLocatorHandler(dialog, async () => {
    await dialog.getByLabel('Password', { exact: true }).fill(password);
    await dialog.getByRole('button', { name: 'Confirm delete' }).click();
    await expect(dialog).toBeHidden();
  });
}

/**
 * The separate Leads and Accounts pages are off for a new organisation until the Console Admin switches them on
 * (ADR 0082). Specs written for those pages get them switched on by default; pass `{ sections: false }` to start as a
 * real new organisation does.
 */
export async function signUp(page: Page, org = 'E2E Org', { plan = 'enterprise_plus', autoConfirm = true, sections = true }: { plan?: string; autoConfirm?: boolean; sections?: boolean } = {}) {
  const id = Math.random().toString(36).slice(2, 10);
  const email = `e2e-${id}@example.com`;
  await page.goto('/signup');
  await page.getByLabel('Your name').fill('Test Person');
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill('correcthorse1');
  await page.getByLabel('Organization name').fill(org);
  await page.getByRole('button', { name: 'Start free' }).click();
  await expect(page).toHaveURL(/\/app/);
  await expect(page.getByRole('heading', { name: 'What is happening across the organisation?', level: 1 })).toBeVisible();
  if (plan !== 'free' || sections) {
    if (plan !== 'free') await setPlan(page, plan);
    if (sections) await setFeatures(page, { leads_section: true, accounts_section: true });
    await page.reload();
    await expect(page.getByRole('heading', { name: 'What is happening across the organisation?', level: 1 })).toBeVisible();
  }
  // Suites that work with the company page's lower panels find them open; company-page.spec.ts tests it closed.
  await page.evaluate(() => localStorage.setItem('sf.companyMore', 'open'));
  if (autoConfirm) await autoConfirmDeletion(page, 'correcthorse1');
  return { email, password: 'correcthorse1' };
}

/** Default database of the end-to-end stack (see playwright.config.ts). */
export const E2E_DATABASE_URL = process.env.E2E_DATABASE_URL ?? 'mongodb://localhost:27017/sampforce?replicaSet=rs0&directConnection=true';

/** Writes test data through the API's own database client, inside the workspace (apps/api/scripts/e2e-fixture.ts). */
async function fixture(input: Record<string, unknown>): Promise<string> {
  const { execFileSync } = await import('node:child_process');
  return execFileSync('node', ['-r', '@swc-node/register', 'scripts/e2e-fixture.ts', JSON.stringify(input)], {
    cwd: '../api',
    env: { ...process.env, DATABASE_URL: E2E_DATABASE_URL },
    stdio: 'pipe',
  }).toString();
}

/**
 * A teammate's invitation into the Super Workspace, as companies had them before ADR 0112 made it one person's. The
 * app no longer makes these, but such people still work; suites that need a second person at Super level (for chat,
 * birthdays, reporting lines) arrange one this way. Returns the link like the old invitation response did.
 */
export async function legacyInvite(page: Page | { request: Page['request'] }, email: string, roleKey = 'member'): Promise<{ inviteUrl: string }> {
  const me = await (await page.request.get('/api/v1/auth/me')).json();
  const out = await fixture({ action: 'legacyInvite', tenantId: me.tenant.id, invitedById: me.user.id, email, roleKey });
  const { token } = JSON.parse(out.trim().split('\n').pop()!) as { token: string };
  return { inviteUrl: `http://localhost:3000/invite/${token}` };
}

/** Moves the signed-in workspace to a plan (active, 10 seats), as a paid subscription or an operator would. */
export async function setPlan(page: Page, planCode: string) {
  const me = await (await page.request.get('/api/v1/auth/me')).json();
  await fixture({ action: 'setPlan', tenantId: me.tenant.id, planCode });
}

/**
 * Stores a received email for the signed-in workspace, as mailbox sync would, so screens that read inbound mail can
 * be tested without a real Gmail account. It joins its inbox conversation like synced mail.
 */
export async function seedInboundEmail(page: Page, email: { from: string; subject: string; body: string; contactId?: string }) {
  const me = await (await page.request.get('/api/v1/auth/me')).json();
  await fixture({ action: 'inboundEmail', tenantId: me.tenant.id, userId: me.user.id, ...email });
}

/** Grants (or withholds) one feature for the signed-in organisation, as the Console Admin does on its client page. */
export async function setFeature(page: Page, feature: string, enabled: boolean) {
  const me = await (await page.request.get('/api/v1/auth/me')).json();
  await fixture({ action: 'featureOverride', tenantId: me.tenant.id, feature, enabled });
}

/** Gives integrations to the signed-in organisation, as the Console's "Give to companies" does (ADR 0142). */
export async function giveIntegrations(page: Page, ...keys: string[]) {
  const me = await (await page.request.get('/api/v1/auth/me')).json();
  await fixture({ action: 'giveIntegrations', tenantId: me.tenant.id, keys });
}

/** Grants (true) or withholds (false) several features at once for the signed-in organisation. */
export async function setFeatures(page: Page, features: Record<string, boolean>) {
  const me = await (await page.request.get('/api/v1/auth/me')).json();
  await fixture({ action: 'featureOverrides', tenantId: me.tenant.id, features });
}

/** Sets the Console's workspace rules for the signed-in client (W3, R8), as a Console Admin would; null = the plan's. */
export async function setWorkspaceRules(page: Page, override: Record<string, unknown> | null) {
  const me = await (await page.request.get('/api/v1/auth/me')).json();
  await fixture({ action: 'workspaceRules', tenantId: me.tenant.id, override });
}

/** Sets the Console's usage limits for the signed-in client (ADR 0140) and, optionally, what it used today already. */
export async function setUsageLimits(page: Page, override: Record<string, Record<string, number | null>> | null, used?: Record<string, number>) {
  const me = await (await page.request.get('/api/v1/auth/me')).json();
  await fixture({ action: 'usageLimits', tenantId: me.tenant.id, override, ...(used ? { used } : {}) });
}

/** Console-made plans with usage limits (ADR 0140), and the signed-in client moved onto `current`. */
export async function setUsagePlans(page: Page, plans: { code: string; name: string; usage: Record<string, Record<string, number>> }[], current: string) {
  const me = await (await page.request.get('/api/v1/auth/me')).json();
  await fixture({ action: 'usagePlans', tenantId: me.tenant.id, plans, current });
}

/** Approves the signed-in workspace for the mobile app and switches it on (ADR 0072). */
export async function approveMobile(page: Page) {
  const me = await (await page.request.get('/api/v1/auth/me')).json();
  await fixture({ action: 'mobileApproved', tenantId: me.tenant.id });
}

/**
 * Records one-off emails as Email Insights does once Gmail accepted them, with what each recipient did next (ADR 0115).
 * The real tracking path (pixel, link, reply and bounce read from the synced mailbox) is tested in the API suite.
 */
export async function seedTrackedEmails(page: Page, subject: string, emails: { to: string; opened?: boolean; clicked?: string; replied?: boolean; bounce?: { code: string; reason: string } }[]) {
  const me = await (await page.request.get('/api/v1/auth/me')).json();
  await fixture({ action: 'trackedEmails', tenantId: me.tenant.id, userId: me.user.id, subject, emails });
}

/**
 * An email the signed-in person sent by hand from Outlook, as the Outlook Sent Items sync records it (first email "Sent
 * via Outlook"). The real Microsoft Graph path is tested in the API suite.
 */
export async function seedOutlookSent(page: Page, e: { contactId: string; to: string; subject: string; minutesAgo?: number }) {
  const me = await (await page.request.get('/api/v1/auth/me')).json();
  await fixture({ action: 'outlookSent', tenantId: me.tenant.id, userId: me.user.id, minutesAgo: 5, ...e });
}

/** Inserts a calendar meeting as if it had been synced from Google Calendar. */
export async function seedMeeting(page: Page, m: { title: string; hoursFromNow: number; contactId: string; attendee: string; joinUrl?: string }) {
  const me = await (await page.request.get('/api/v1/auth/me')).json();
  await fixture({ action: 'meeting', tenantId: me.tenant.id, userId: me.user.id, ...m });
}

/**
 * Creates a workspace in Settings > Workspaces' one creation section (ADR 0112): picks the type, fills the person and
 * the workspace, leaves the permissions as they start (or ticks everything), creates it, and returns the invitation
 * token (null when nobody was invited). The page must already be on /app/settings/workspaces.
 */
export async function createWorkspaceInPage(
  page: Page,
  opts: { type: 'MANAGER' | 'EXECUTIVE'; name?: string; person?: { name: string; email: string }; designation?: string; everything?: boolean },
): Promise<string | null> {
  const section = page.locator('[data-create-workspace]');
  await section.locator(`[data-create-type="${opts.type}"]`).click();
  const form = section.locator('[data-create-form]');
  if (opts.person) {
    await form.getByLabel('Full name').fill(opts.person.name);
    await form.getByLabel('Work email').fill(opts.person.email);
    await expect(form.getByText('This email is free to use.')).toBeVisible();
  }
  if (opts.designation) await form.getByRole('textbox', { name: 'Designation' }).fill(opts.designation);
  if (opts.name) await form.getByLabel('Workspace name').fill(opts.name);
  if (opts.everything) await form.getByRole('button', { name: 'Give everything allowed' }).click();
  await form.getByRole('button', { name: 'Create workspace' }).click();
  const done = section.locator('[data-workspace-created]');
  await expect(done).toBeVisible();
  const link = done.getByLabel('Invitation link');
  const token = (await link.count()) ? (await link.inputValue()).split('/invite/')[1]! : null;
  await done.getByRole('button', { name: 'Done' }).click();
  return token;
}

/** Opens a workspace's Actions menu on the hierarchy page and picks one (Edit, Permissions, Deactivate, Reactivate, Delete). */
export async function workspaceAction(page: Page, workspace: string, action: 'Edit' | 'Permissions' | 'Deactivate' | 'Blacklist for a while' | 'Reactivate' | 'Delete' | 'New invitation link' | 'Withdraw invitation' | `Remove ${string}`) {
  await page.getByRole('button', { name: `Actions for ${workspace}`, exact: true }).click();
  await page.getByRole('menuitem', { name: action, exact: true }).click();
}

/** Opens the header's account menu (redesign R1: Copilot, favourites, theme, help and Quick create live there). */
export async function openAccountMenu(page: Page) {
  await page.getByRole('button', { name: 'Account menu' }).click();
  await expect(page.getByRole('menu')).toBeVisible();
}

/** Opens Copilot from the account menu. */
export async function openCopilot(page: Page) {
  await openAccountMenu(page);
  await page.getByRole('menuitem', { name: 'Copilot' }).click();
}

/**
 * Turns off "Manager and Executive Workspaces can delete" (Approvals > Rules, ADR 0098, on by default), so Delete is
 * given workspace by workspace in the Permission Center (workspace redesign W2). For specs that test that.
 */
export async function perWorkspaceDelete(page: Page) {
  const overview = await (await page.request.get('/api/v1/team-approvals/overview')).json();
  const res = await page.request.put('/api/v1/team-approvals/settings', { data: { ...overview.settings, lowerLevelsDelete: false }, headers: { origin: 'http://localhost:3000' } });
  expect(res.ok(), await res.text()).toBe(true);
}
