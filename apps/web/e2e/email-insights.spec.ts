import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { signUp } from './helpers';

/*
 * Email Insights (ADR 0115), end to end: emails sent from Mail are tracked per recipient, a person's open and click
 * come back through the tracking image and link, a reply and a bounce are read from the synced mailbox, and the new
 * menu section shows it all by company, by employee, as every email and as one person's timeline.
 */
const ORIGIN = { origin: 'http://localhost:3000' };
const IMAP_CONTROL = 'http://127.0.0.1:4421';
const MAILBOX = 'http://127.0.0.1:4401/messages';
const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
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

/** The tracking image and link in the email the SMTP stand-in caught for this recipient and subject. */
async function trackingOf(page: Page, to: string, subject: string) {
  const all = (await (await page.request.get(MAILBOX)).json()) as { to: string[]; subject: string; raw: string }[];
  const mail = all.reverse().find((m) => m.subject === subject && m.to.includes(to));
  expect(mail, `no email to ${to}`).toBeTruthy();
  // Quoted-printable or base64 parts: undo both, then read the URLs.
  const qp = mail!.raw.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
  const b64 = [...mail!.raw.matchAll(/\r\n\r\n([A-Za-z0-9+/=\r\n]{40,})/g)].map((m) => Buffer.from(m[1]!.replace(/\r\n/g, ''), 'base64').toString()).join('\n');
  const text = `${qp}\n${b64}`.replace(/&amp;/g, '&');
  const pixel = /src="([^"]+\/t\/m\/o\/[^"]+)"/.exec(text)?.[1];
  const link = /href="([^"]+\/t\/m\/c\/[^"]+)"/.exec(text)?.[1];
  expect(pixel, 'tracking image').toBeTruthy();
  expect(link, 'tracked link').toBeTruthy();
  return { pixel: pixel!, link: link! };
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

  await post(page, '/mail/connect', {
    preset: 'other',
    email: 'rep@mail.test',
    password: 'app-password',
    imap: { host: '127.0.0.1', port: 4420, security: 'none' },
    smtp: { host: '127.0.0.1', port: 4400, security: 'none' },
  });

  // Three one-off emails from Mail, one per person, each with a link.
  const subject = `Panel costs for Q1 ${tag}`;
  for (const who of ['anna', 'bob', 'gina']) {
    await post(page, '/mail/send', { to: [`${who}@${domain}`], subject, body: `Hello,\n\nOur panel book: https://example.com/panel-book\n\nRep` });
  }

  // Anna opens and clicks a little later (within seconds of sending it is a mail server checking the email).
  const anna = await trackingOf(page, `anna@${domain}`, subject);
  await page.waitForTimeout(11_000);
  expect((await page.request.get(anna.pixel, { headers: { 'user-agent': CHROME } })).ok()).toBe(true);
  const click = await page.request.get(anna.link, { headers: { 'user-agent': CHROME }, maxRedirects: 0 });
  expect(click.status()).toBe(302);
  expect(click.headers().location).toBe('https://example.com/panel-book');

  // Anna replies and Gina's address bounces; both arrive in the synced mailbox.
  for (const mail of [
    { from: `Anna Analyst <anna@${domain}>`, to: 'rep@mail.test', subject: `Re: ${subject}`, text: 'Thanks, can we talk on Friday?' },
    { from: 'Mail Delivery System <MAILER-DAEMON@mail.test>', to: 'rep@mail.test', subject: 'Undelivered Mail Returned to Sender', text: `Final-Recipient: rfc822; gina@${domain}\nAction: failed\nStatus: 5.1.1\nDiagnostic-Code: smtp; 550 5.1.1 <gina@${domain}>: Recipient address rejected: User unknown` },
  ]) {
    expect((await page.request.post(`${IMAP_CONTROL}/deliver`, { data: mail })).ok()).toBe(true);
  }
  await post(page, '/mail/sync', {});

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
