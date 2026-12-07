import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { seedTrackedEmails, signUp } from './helpers';

/*
 * Email Insights (ADR 0115), end to end in the browser: emails to a company's people, with an open and click, a reply
 * and a bounce, shown by company, by employee, as every email and as one person's timeline. The emails are recorded as
 * the tracker records them after Gmail accepted them; the tracking itself (image, link, reply and bounce read from the
 * synced mailbox) is tested in apps/api/test/email-insights.e2e.test.ts.
 */
const ORIGIN = { origin: 'http://localhost:3000' };
const PREVIEW_DIR = process.env.PREVIEW_DIR;

test.use({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 }, deviceScaleFactor: PREVIEW_DIR ? 2 : 1 });

async function post(page: Page, path: string, data: object) {
  const res = await page.request.post(`/api/v1${path}`, { data, headers: ORIGIN });
  expect(res.ok(), await res.text()).toBe(true);
  return res.json();
}

async function shot(page: Page, name: string) {
  if (PREVIEW_DIR) await page.screenshot({ path: `${PREVIEW_DIR}/${name}.png`, fullPage: true });
}

test('tracks emails per company and employee, with opens, clicks, replies and bounces on a timeline', async ({ page }) => {
  test.setTimeout(150_000);
  await signUp(page, 'Insights Co');
  const tag = Math.random().toString(36).slice(2, 7);
  const domain = `acme-${tag}.test`;
  const acme = await post(page, '/companies', { name: 'Acme Panels', website: `https://www.${domain}` });
  await post(page, '/contacts', { firstName: 'Anna', lastName: 'Analyst', jobTitle: 'Head of Research', email: `anna@${domain}`, companyId: acme.id });
  await post(page, '/contacts', { firstName: 'Bob', lastName: 'Buyer', jobTitle: 'Procurement Manager', email: `bob@${domain}`, companyId: acme.id });
  await post(page, '/contacts', { firstName: 'Gina', lastName: 'Ghost', jobTitle: 'Analyst', email: `gina@${domain}`, companyId: acme.id });

  // Three one-off emails, one per person: Anna opens, clicks and replies, Bob does nothing, Gina's address bounces.
  const subject = `Panel costs for Q1 ${tag}`;
  await seedTrackedEmails(page, subject, [
    { to: `anna@${domain}`, opened: true, clicked: 'https://example.com/panel-book', replied: true },
    { to: `bob@${domain}` },
    { to: `gina@${domain}`, bounce: { code: '5.1.1', reason: `<gina@${domain}>: Recipient address rejected: User unknown` } },
  ]);

  // The new menu section.
  await page.goto('/app');
  await page.getByRole('link', { name: 'Email Insights' }).first().click();
  await expect(page).toHaveURL(/\/app\/email-insights/);
  await expect(page.getByRole('heading', { name: 'Email Insights', level: 1 })).toBeVisible();
  await expect(page.getByText('How to read these numbers')).toBeVisible();
  await shot(page, '01-overview');
  expect((await new AxeBuilder({ page }).include('main').analyze()).violations).toEqual([]);

  // Companies: Acme Panels with its three employees, then the company's own page.
  await page.getByRole('tab', { name: 'Companies' }).click();
  const companies = page.getByTestId('insight-companies');
  const row = companies.getByRole('row', { name: /Acme Panels/ });
  await expect(row).toBeVisible();
  await shot(page, '02-companies');
  await row.getByRole('button', { name: /Acme Panels/ }).click();
  const company = page.getByTestId('insight-company');
  await expect(company.getByRole('heading', { name: 'Acme Panels' })).toBeVisible();
  const people = company.getByTestId('insight-people');
  await expect(people.getByRole('row', { name: /Anna Analyst/ })).toContainText('Head of Research');
  await expect(people.getByRole('row', { name: /Anna Analyst/ })).toContainText('Replied', { timeout: 30_000 });
  await expect(people.getByRole('row', { name: /Bob Buyer/ })).toContainText('Not opened');
  await expect(people.getByRole('row', { name: /Gina Ghost/ })).toContainText('Hard bounced', { timeout: 30_000 });
  await shot(page, '03-company-employees');
  expect((await new AxeBuilder({ page }).include('main').analyze()).violations).toEqual([]);

  // One person's timeline: sent, a verified open and click, and the reply, with exact times.
  await people.getByRole('button', { name: /Anna Analyst/ }).click();
  const sheet = page.getByTestId('insight-person');
  await expect(sheet.getByRole('heading', { name: 'Anna Analyst', exact: true })).toBeVisible();
  const timeline = sheet.getByTestId('insight-timeline');
  await expect(timeline.getByText('Sent from your mailbox')).toBeVisible();
  await expect(timeline.getByText('Opened', { exact: true })).toBeVisible();
  await expect(timeline.getByText('Link clicked')).toBeVisible();
  await expect(timeline.getByText('Replied', { exact: true })).toBeVisible();
  await expect(timeline.locator('time').first()).toHaveAttribute('datetime', /\d{4}-\d{2}-\d{2}T/);
  await shot(page, '04-person-timeline');
  expect((await new AxeBuilder({ page }).include('[role="dialog"]').analyze()).violations).toEqual([]);
  await page.keyboard.press('Escape');

  // Every email, filtered to bounces: only Gina, with the reason from the bounce report.
  await page.getByRole('tab', { name: 'Every email' }).click();
  const emails = page.getByTestId('insight-emails');
  await expect(emails.getByRole('row')).toHaveCount(4);
  await page.getByLabel('Bounces').selectOption('any');
  await expect(emails.getByRole('row')).toHaveCount(2);
  await expect(emails.getByRole('row', { name: /Gina Ghost/ })).toContainText('User unknown');
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(emails.getByRole('row')).toHaveCount(4);
  await shot(page, '05-every-email');

  // Campaigns: the one-off emails as one group.
  await page.getByRole('tab', { name: 'Campaigns' }).click();
  await expect(page.getByTestId('insight-campaigns').getByRole('button', { name: 'One-off emails' })).toBeVisible();
  await shot(page, '06-campaigns');
});
