import { createHmac } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { signUp } from './helpers';

/** Set PREVIEW_DIR to save screenshots of the new screens (used for previews). */
const PREVIEW_DIR = process.env.PREVIEW_DIR;
test.use({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 }, deviceScaleFactor: PREVIEW_DIR ? 2 : 1 });

async function expectNoA11yViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
}

const shot = async (page: Page, name: string, fullPage = false) => {
  if (PREVIEW_DIR) await page.screenshot({ path: `${PREVIEW_DIR}/${name}.png`, fullPage });
};

/** The stand-in website (apps/api/test/fixtures/website-fixture.ts, started by playwright.config.ts). Not real values. */
const SITE = 'http://127.0.0.1:4980/api/v1/sampforce';
const KEY = 'sfk_test_Pu5oq3xxxxxxxxxxxxxxxxxxxxxxxxxxxx';
const SECRET = 'e2e-website-webhook-secret-0123456789';

/** A delivery signed the way the website signs it: HMAC-SHA256 of "t.body" with the shared secret. */
function signed(event: string, data: unknown) {
  const raw = JSON.stringify({ id: `evt_${Date.now().toString(16)}`, event, createdAt: new Date().toISOString(), attempt: 1, data });
  const t = Math.floor(Date.now() / 1000);
  const v1 = createHmac('sha256', SECRET).update(`${t}.${raw}`).digest('hex');
  return { data: raw, headers: { 'content-type': 'application/json', 'x-sampforce-event': event, 'x-sampforce-delivery': `d_${t}`, 'x-sampforce-signature': `t=${t},v1=${v1}` } };
}

/**
 * Website Enquiry (ADR 0095, 0105), end to end: the Super Workspace connects its website under API & Integrations, the first pull brings
 * in its history, a new enquiry arrives by signed webhook and is highlighted, and a salesperson follows it up (the
 * status goes back to the website) and converts it into a company and employee. Website Visitors is gone.
 */
test('the website is connected by the Super Workspace, enquiries arrive, and one is followed up and converted', async ({ page }) => {
  test.setTimeout(120_000);
  await signUp(page, 'Frequent Research');
  // Website Visitors is gone.
  expect((await page.request.get('/api/v1/visitors/settings')).status()).toBe(404);
  await page.goto('/app/website-visitors');
  await expect(page.getByRole('heading', { level: 1, name: 'Website Visitors' })).toBeHidden();

  // Website Enquiry is in the menu for every organisation (ADR 0149), before anything is connected.
  await page.goto('/app');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Website Enquiry' }).first().click();
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 1, name: 'Website Enquiry' })).toBeVisible();
  await expect(main.getByText('Not connected to the website yet')).toBeVisible();
  await shot(page, 'website-enquiry-not-connected', true);

  // Website enquiries is offered to every company under API & Integrations (ADR 0149): no Console grant needed.
  await page.goto('/app/integrations');
  // Add a connection opens the list of what the plan includes (ADR 0110); Website enquiries opens its own page.
  await main.locator('[data-integrations-hub]').getByRole('button', { name: 'Add a connection' }).first().click();
  await expect(page.getByRole('dialog').locator('[data-add-connection] [data-integration="website_enquiries"]').getByRole('link', { name: 'Connect Website enquiries' })).toBeVisible();
  // The section's own Connect the website button opens the same form.
  await page.goto('/app/website-enquiries');
  await main.getByRole('link', { name: 'Connect the website' }).click();
  await expect(main.getByRole('heading', { level: 1, name: 'Connect Website enquiries' })).toBeVisible();
  await main.getByLabel('Website API address').fill(SITE);
  await main.getByLabel(/^API key/).fill(KEY);
  await main.getByLabel(/Webhook signing secret/).fill(SECRET);
  await main.getByRole('button', { name: 'Test & save' }).click();
  // The saved connection opens in the panel on the Integrations page (ADR 0110).
  await expect(page).toHaveURL(/\/app\/integrations\?open=org:.+&saved=1$/);
  const saved = page.getByRole('dialog');
  await expect(saved.locator('[data-connection-state="connected"]')).toBeVisible();
  await expect(page.locator('body')).not.toContainText(KEY);
  const hookUrl = (await saved.locator('[data-webhook-url] code').textContent())!.trim();
  expect(hookUrl).toMatch(/\/api\/v1\/hooks\/website-enquiries\/[0-9a-f-]{36}$/);
  await shot(page, 'website-enquiry-connected', true);

  // Connecting switched the section on for the organisation; the first pull brings in the website's history.
  await saved.locator('[data-after-connect]').getByRole('link', { name: 'Open Website Enquiry' }).click();
  await expect(main.getByRole('heading', { level: 1, name: 'Website Enquiry' })).toBeVisible();
  await expect(main.getByText('Live from your website')).toBeVisible();
  await main.getByRole('button', { name: 'Sync now' }).click();
  await expect(main.getByRole('status').filter({ hasText: /new from the website|Up to date|already running/ })).toBeVisible();
  await expect(main.getByRole('list', { name: 'Website enquiries' }).getByRole('listitem')).toHaveCount(10, { timeout: 30_000 });

  // A new RFQ arrives by webhook within seconds, signed with the shared secret.
  const lead = {
    id: `l_e2e_${Date.now().toString(16)}`,
    object: 'lead',
    type: 'enquiry',
    category: 'rfq',
    status: 'new',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    form: { key: 'lets-talk', name: "Let's Talk" },
    contact: { name: 'Asha Rao', email: 'asha.rao@acme-pharma.test', phone: '9810000000', countryCode: '+91', country: 'India', company: 'Acme Pharma', designation: 'Insights Manager' },
    enquiry: { service: 'Market research: Online surveys', timeline: 'Within 1 month', message: 'We need 500 completes with doctors in India. Can you share a quote this week?' },
    page: 'https://www.frequentresearch.test/contact',
    consent: true,
    extraFields: { Budget: 'USD 5,000 - 10,000' },
  };
  // The website keeps the lead (so it can take the status later) and sends it to SampForce.
  await page.request.post('http://127.0.0.1:4980/__leads', { data: lead });
  const hook = signed('lead.created', lead);
  const hookPath = `http://localhost:4000${new URL(hookUrl).pathname}`;
  const res = await page.request.post(hookPath, hook);
  expect(res.status()).toBe(200);
  expect(await res.json()).toEqual({ ok: true, received: true });
  // A delivery with the wrong signature is refused.
  expect((await page.request.post(hookPath, { ...hook, headers: { ...hook.headers, 'x-sampforce-signature': 't=1,v1=00' } })).status()).toBe(401);

  await page.reload();
  const justIn = main.getByRole('heading', { name: 'Just in' }).locator('..');
  await expect(justIn.getByRole('button', { name: /Asha Rao/ })).toBeVisible();
  await expect(main.getByRole('list', { name: 'Website enquiries' }).getByRole('listitem')).toHaveCount(11);
  await expectNoA11yViolations(page);
  await shot(page, 'website-enquiry-overview', true);

  // Filter by type: the chat enquiry only.
  const chatTile = main.getByRole('button', { name: /^\d+ Live chat enquiries/ });
  await chatTile.click();
  await expect(chatTile).toHaveAttribute('aria-pressed', 'true');
  await expect(main.getByRole('list', { name: 'Website enquiries' }).getByRole('listitem')).toHaveCount(1);
  await expect(main.getByRole('list', { name: 'Website enquiries' })).toContainText('Lina Haddad');
  await main.getByRole('button', { name: 'Remove filter Live chat enquiries' }).click();
  await expect(main.getByRole('list', { name: 'Website enquiries' }).getByRole('listitem')).toHaveCount(11);

  // Open the new RFQ: every field the form asked, then follow it up.
  await justIn.getByRole('button', { name: /Asha Rao/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Asha Rao' });
  await expect(sheet.getByText('We need 500 completes with doctors in India.', { exact: false })).toBeVisible();
  await expect(sheet.getByText('USD 5,000 - 10,000')).toBeVisible();
  await expect(sheet.getByText('+91 9810000000')).toBeVisible();
  await expect(page).toHaveURL(/open=/);
  await expectNoA11yViolations(page);
  await shot(page, 'website-enquiry-detail');

  await sheet.getByRole('radio', { name: 'Contacted' }).click();
  await expect(sheet.getByRole('radio', { name: 'Contacted' })).toHaveAttribute('aria-checked', 'true');
  await sheet.getByLabel('Stage').fill('Quote being prepared');
  await sheet.getByLabel('Note').fill('Call booked for Monday');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();
  // The website gets the new status, stage, note and a link back.
  await expect
    .poll(async () => {
      const sent = (await (await page.request.get('http://127.0.0.1:4980/__patches')).json()) as { id: string; body: Record<string, unknown> }[];
      return sent.filter((p) => p.id === lead.id).at(-1)?.body ?? null;
    })
    .toMatchObject({ status: 'contacted', stage: 'Quote being prepared', note: 'Call booked for Monday' });

  // Convert: a new company and employee.
  await expect(sheet.getByText('Creates the company Acme Pharma.')).toBeVisible();
  await sheet.getByRole('button', { name: 'Convert', exact: true }).click();
  await expect(sheet.getByRole('status').filter({ hasText: 'Converted. New records are in Companies and Employees.' })).toBeVisible();
  await expect(sheet.getByRole('link', { name: /Acme Pharma/ })).toBeVisible();
  await expect(sheet.getByRole('link', { name: /Asha Rao/ })).toBeVisible();
  await expectNoA11yViolations(page);
  await shot(page, 'website-enquiry-converted');
  await sheet.getByRole('link', { name: /Acme Pharma/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: /Acme Pharma/ })).toBeVisible();
});
