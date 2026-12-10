import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { signUp } from './helpers';

/*
 * Email campaigns in batches (ADR 0132) in the browser: build a campaign from a company in the wizard, see the batch
 * plan and timeline before launch, launch it, watch the worker send through the SMTP stand-in at the planned pace
 * with the "SMTP sent" badge (never "delivered"), pause a batch, and see the campaign in the Campaign section menus.
 */

const ORIGIN = { origin: 'http://localhost:3000' };
const PREVIEW_DIR = process.env.PREVIEW_DIR;

test.use({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 }, deviceScaleFactor: PREVIEW_DIR ? 2 : 1 });

async function axe(page: Page) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(r.violations.map((v) => `${v.id} ${v.nodes[0]?.target} ${v.nodes[0]?.failureSummary}`)).toEqual([]);
}

async function call(page: Page, method: 'get' | 'post' | 'put', path: string, data?: object) {
  const res = method === 'get' ? await page.request.get(`/api/v1${path}`) : await page.request[method](`/api/v1${path}`, { data: data ?? {}, headers: ORIGIN });
  expect(res.ok(), await res.text()).toBe(true);
  return res.json();
}

async function shot(page: Page, name: string, el?: Locator) {
  if (!PREVIEW_DIR) return;
  await page.waitForTimeout(400);
  if (el) await el.screenshot({ path: `${PREVIEW_DIR}/${name}.png` });
  else await page.screenshot({ path: `${PREVIEW_DIR}/${name}.png`, fullPage: true });
}

test('build a batched campaign from a company, preview it, launch it, and watch it send through SMTP', async ({ page }) => {
  test.setTimeout(180_000);
  await signUp(page, 'Campaign Org');
  const tag = Date.now().toString(36);

  // A shared SMTP account (the local SMTP stand-in) that this person may send from.
  const conn = await call(page, 'post', '/communication-settings/smtp', { name: 'Outreach', address: `outreach-${tag}@seller.test`, provider: 'custom', host: '127.0.0.1', port: 4400, security: 'none', username: `outreach-${tag}@seller.test`, password: 'any-password' });
  const account = await call(page, 'post', '/communication-settings/accounts', { name: 'Outreach desk', address: `outreach-${tag}@seller.test`, smtpId: conn.id });
  const me = await call(page, 'get', '/auth/me');
  await call(page, 'put', `/communication-settings/accounts/${account.id}/access`, { userId: me.user.id, permissions: ['send'] });

  // Campaign Settings: send any time, every day, with gaps as short as 30 seconds, so the test sees sends quickly.
  const defaults = await call(page, 'get', '/email-campaigns/settings');
  await call(page, 'put', '/email-campaigns/settings', { ...defaults, timezone: 'UTC', window: null, days: [0, 1, 2, 3, 4, 5, 6], minIntervalMin: 0.5, emailIntervalMin: 0.5, batchIntervalMin: 1, batchSize: 2, emailAccountId: account.id });

  const company = await call(page, 'post', '/companies', { name: `Binary Labs ${tag}`, industry: 'Market research' });
  for (const [first, title, dept] of [
    ['Asha', 'Research Manager', 'Research'],
    ['Ben', 'Research Director', 'Research'],
    ['Chen', 'Insights Lead', 'Research'],
    ['Dina', 'Sales Director', 'Sales'],
    ['Eli', 'Analyst', 'Research'],
  ] as const) {
    await call(page, 'post', '/contacts', { firstName: first, lastName: 'Buyer', email: `${first.toLowerCase()}-${tag}@binary.example`, companyId: company.id, jobTitle: title, department: dept });
  }
  await call(page, 'post', '/contacts', { firstName: 'Nomail', lastName: 'Buyer', companyId: company.id });

  await page.goto('/app/campaigns');
  await expect(page.getByRole('heading', { name: 'Send your first campaign' })).toBeVisible();
  await shot(page, '02-campaigns-empty');
  await page.getByRole('link', { name: 'Create campaign' }).first().click();

  const wizard = page.getByTestId('campaign-wizard');
  await expect(wizard).toBeVisible();
  // 1. Details
  await page.getByLabel('Campaign name').fill(`December intro ${tag}`);
  await page.getByLabel('Objective').fill('Book discovery calls');
  await page.getByTestId('wizard-next').click();

  // 2. Audience: the whole company, people who cannot be emailed shown with why.
  await page.getByLabel('Add companies').fill(`Binary Labs ${tag}`);
  await page.getByRole('button', { name: new RegExp(`Binary Labs ${tag}`) }).click();
  await expect(page.getByTestId('audience-eligible')).toHaveText('5 people will get this email');
  await expect(page.getByTestId('audience-skip')).toHaveText(/No email address/);
  // Leave the sales director out with the department filter.
  await page.getByRole('button', { name: 'Research', exact: true }).click();
  await expect(page.getByTestId('audience-eligible')).toHaveText('4 people will get this email');
  await shot(page, '03-wizard-audience');
  await axe(page);
  await page.getByTestId('wizard-next').click();

  // 3. Message
  await expect(page.getByLabel('Send from')).toHaveValue(account.id);
  await page.getByLabel('Subject').fill('Quick introduction, {{first_name}}');
  await page.getByLabel('Message').fill('Hi {{first_name}},\n\nWe help research teams find respondents faster.\n\nBest regards,\n{{sender_name}}');
  await page.getByTestId('wizard-next').click();

  // 4. Batches and schedule: 4 people as 2 batches of 2, starting now; the preview shows every batch and its times.
  await page.getByLabel('Start').fill(new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16));
  const preview = page.getByTestId('plan-preview');
  await expect(preview.getByTestId('plan-summary')).toHaveText('4 emails in 2 batches');
  await expect(preview.getByTestId('plan-batch')).toHaveCount(2);
  // A manual split: 3 then 1.
  await page.getByRole('radio', { name: 'By hand' }).click();
  await page.getByLabel('Batch sizes, in order').fill('3, 1');
  await expect(preview.getByTestId('plan-summary')).toHaveText('4 emails in 2 batches');
  await expect(preview.getByTestId('plan-batch').first()).toContainText('3 emails');
  // Sizes that do not add up block launch.
  await page.getByLabel('Batch sizes, in order').fill('3, 3');
  await expect(preview.getByTestId('plan-error')).toBeVisible();
  await expect(page.getByTestId('wizard-next')).toBeDisabled();
  await page.getByRole('radio', { name: 'By batch size' }).click();
  await page.getByLabel('People per batch').fill('2');
  await expect(preview.getByTestId('plan-error')).toHaveCount(0);
  await shot(page, '04-wizard-batches-and-schedule');
  await axe(page);
  await page.getByTestId('wizard-next').click();

  // 5. Review, then launch.
  await expect(page.getByText('4 will get it, 0 left out')).toBeVisible();
  await shot(page, '05-wizard-review');
  await page.getByTestId('wizard-launch').click();

  // The control panel: the worker sends the first email at once, the next ones 30 seconds apart.
  await expect(page.getByTestId('campaign-detail')).toBeVisible();
  await expect(page.getByTestId('badge-smtp-sent').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('batch-card')).toHaveCount(2);
  // Sent is never shown as delivered: there is no delivery evidence from the stand-in.
  await expect(page.getByText('Delivered', { exact: true })).toHaveCount(0);
  await shot(page, '06-campaign-control-panel');
  await axe(page);

  // Pause batch 2; its emails wait.
  await page.getByTestId('batch-card').nth(1).getByTestId('batch-pause').click();
  await expect(page.getByTestId('batch-card').nth(1)).toContainText('Paused');

  // The person's timeline.
  await page.getByTestId('campaign-email-row').filter({ has: page.getByTestId('badge-smtp-sent') }).first().getByRole('button').first().click();
  const tl = page.getByTestId('email-timeline');
  await expect(tl).toContainText('SMTP server accepted it');
  await shot(page, '07-email-timeline', page.getByRole('dialog'));
  await page.keyboard.press('Escape');

  // Pause and resume the whole campaign.
  await page.getByTestId('pause').click();
  await expect(page.getByTestId('campaign-status-paused')).toBeVisible();
  await page.getByTestId('resume').click();
  await expect(page.getByTestId('campaign-status-running')).toBeVisible();

  // The Campaign section menus.
  await page.goto('/app/campaigns');
  await expect(page.getByTestId('active-campaign')).toContainText(`December intro ${tag}`);
  await shot(page, '01-campaigns-dashboard');
  await page.getByRole('button', { name: 'Sent', exact: true }).click();
  await expect(page.getByTestId('campaign-email-row').first()).toBeVisible();
  await expect(page.getByTestId('export-xlsx')).toHaveAttribute('href', /format=xlsx/);
  await shot(page, '08-sent-emails');
  await page.getByRole('button', { name: 'Email batches' }).click();
  await expect(page.getByTestId('batch-card')).toHaveCount(2);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByTestId('campaign-settings')).toBeVisible();
  await shot(page, '09-campaign-settings');
  await axe(page);
  await page.getByRole('button', { name: 'SMTP & Outlook' }).click();
  await expect(page.getByTestId('sender-row').first()).toContainText(`outreach-${tag}@seller.test`);
  await shot(page, '10-smtp-and-outlook');

  // Contacts emailed by the campaign left First Email Pending as "Sent in a campaign".
  await page.getByRole('button', { name: 'Fresh pending' }).click();
  await expect(page.getByText('Nomail Buyer')).toBeVisible();
});
