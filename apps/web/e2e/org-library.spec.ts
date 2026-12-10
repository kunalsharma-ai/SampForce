import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { signUp } from './helpers';
import { expectCleanLayout } from './layout-check';

/*
 * My Organization document library and websites (ADR 0152): the Super Workspace adds the ready-made Panel books
 * folders, uploads one panel book per country (same title, several files at once), moves and zips documents in bulk,
 * makes a folder of its own, adds its websites with logos and social links, and a client sees the websites and the
 * folders it may see in the Client Workspace.
 */

const ORIGIN = { origin: 'http://localhost:3000' };
const PREVIEW_DIR = process.env.PREVIEW_DIR;

test.use({ reducedMotion: 'reduce', viewport: { width: 1440, height: 1000 }, deviceScaleFactor: PREVIEW_DIR ? 2 : 1 });

async function shot(page: Page, name: string, fullPage = false) {
  if (!PREVIEW_DIR) return;
  if (fullPage) await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: `${PREVIEW_DIR}/${name}.png`, fullPage });
}

/** The layout check from the top: the sticky header sits over content that has scrolled under it. */
async function cleanLayout(page: Page) {
  await page.evaluate(() => window.scrollTo(0, 0));
  await expectCleanLayout(page);
}

async function axe(page: Page, scope = 'main') {
  const r = await new AxeBuilder({ page }).include(scope).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(r.violations.map((v) => `${v.id} ${v.nodes[0]?.target} ${v.nodes[0]?.failureSummary}`)).toEqual([]);
}

function pdf(text: string): Buffer {
  const content = `BT /F1 28 Tf 72 700 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

const logo = (a: string, b: string, letter: string) =>
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="120" height="120" rx="28" fill="url(#g)"/><text x="60" y="80" font-family="Arial" font-size="56" font-weight="700" text-anchor="middle" fill="#fff">${letter}</text></svg>`,
  );

async function post<T = Record<string, unknown>>(page: Page, path: string, data: unknown): Promise<T> {
  const res = await page.request.post(`/api/v1${path}`, { headers: ORIGIN, data });
  expect(res.ok(), await res.text()).toBe(true);
  return res.json() as Promise<T>;
}

async function uploadDoc(page: Page, name: string, meta: Record<string, unknown>) {
  const res = await page.request.post(`/api/v1/organization/documents?${new URLSearchParams({ name, meta: JSON.stringify(meta) })}`, { data: pdf(String(meta.title)), headers: { ...ORIGIN, 'content-type': 'application/pdf' } });
  expect(res.ok(), await res.text()).toBe(true);
  return (await res.json()) as { id: string };
}

type Folder = { key: string; label: string; parentKey: string | null };

test('organises documents in folders by country, works on many at once, and shows websites to clients', async ({ page, browser }) => {
  test.setTimeout(300_000);
  await signUp(page, 'Frequent Research');
  const saved = await page.request.put('/api/v1/organization/profile', { headers: ORIGIN, data: { brandName: 'Frequent Research', tagline: 'Global market research data collection' } });
  expect(saved.ok(), await saved.text()).toBe(true);

  // ── Folders: the ready-made Panel books set, then one of our own ──
  await page.goto('/app/my-organization?tab=documents');
  const tree = page.getByRole('complementary', { name: 'Folders' });
  await expect(tree.getByRole('button', { name: /^All documents/ })).toBeVisible();
  await tree.getByRole('button', { name: 'Ready-made folders' }).click();
  await page.getByRole('menuitem', { name: /Panel books/ }).click();
  await expect(page.getByRole('heading', { name: 'Panel books' })).toBeVisible();
  const tiles = page.getByRole('region', { name: 'Folders in Panel books' });
  for (const name of ['B2B panel books', 'B2C panel books', 'Healthcare panel books', 'Consumer panel books', 'Professional panel books']) await expect(tiles.getByRole('button', { name: new RegExp(name) })).toBeVisible();
  await shot(page, '01-panel-books-folders');

  await page.getByRole('button', { name: 'New folder inside' }).click();
  const nf = page.getByRole('dialog', { name: 'New folder' });
  await nf.getByLabel('Folder name *').fill('Panel books archive');
  await nf.getByLabel('Description').fill('Older editions, kept for reference.');
  await nf.getByRole('button', { name: 'Create folder' }).click();
  await expect(nf).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Panel books archive' })).toBeVisible();

  const folders = (await (await page.request.get('/api/v1/organization/categories')).json()) as Folder[];
  const key = (label: string) => folders.find((f) => f.label === label)!.key;
  expect(folders.find((f) => f.label === 'Panel books archive')?.parentKey).toBe(key('Panel books'));

  // ── One panel book per country: several files at once, the same title ──
  await tree.getByRole('button', { name: /^Panel books \d/ }).click();
  await tiles.getByRole('button', { name: /B2B panel books/ }).click();
  await expect(page.getByRole('heading', { name: 'B2B panel books' })).toBeVisible();
  const india = page.locator('[data-country="IN"]');
  await expect(india).toBeVisible();
  await expect(page.locator('[data-country="US"]')).toBeVisible();
  await page.getByRole('button', { name: 'Upload for India' }).click();
  const up = page.getByRole('dialog', { name: 'Upload documents' });
  await up.locator('input[type=file]').setInputFiles([
    { name: 'b2b-panel-book-india-2026.pdf', mimeType: 'application/pdf', buffer: pdf('B2B panel book India 2026') },
    { name: 'b2b-panel-book-india-it-decision-makers.pdf', mimeType: 'application/pdf', buffer: pdf('B2B panel book India IT') },
  ]);
  await up.getByLabel('Title of file 1').fill('B2B panel book');
  await up.getByLabel('Title of file 2').fill('B2B panel book');
  await shot(page, '02-multi-upload');
  await up.getByRole('button', { name: 'Upload 2 files' }).click();
  await expect(page.getByRole('status').filter({ hasText: '2 documents uploaded.' })).toBeVisible();
  await expect(india.locator('[data-document="B2B panel book"]')).toHaveCount(2);

  const b2b = key('B2B panel books');
  const us = await uploadDoc(page, 'b2b-panel-book-usa.pdf', { title: 'B2B panel book', category: b2b, countryCode: 'US', clientAccess: 'ALL' });
  await uploadDoc(page, 'b2b-panel-book-uae.pdf', { title: 'B2B panel book', category: b2b, countryCode: 'AE', clientAccess: 'ALL' });
  await uploadDoc(page, 'b2b-panel-book-germany.pdf', { title: 'B2B panel book', category: b2b, countryCode: 'DE' });
  await uploadDoc(page, 'healthcare-panel-book-uk.pdf', { title: 'Healthcare panel book', category: key('Healthcare panel books'), countryCode: 'GB', clientAccess: 'ALL' });
  await page.reload();
  await expect(page.locator('[data-country="US"] [data-document="B2B panel book"]')).toHaveCount(1);
  await expect(page.locator('[data-country="AE"] [data-document="B2B panel book"]')).toHaveCount(1);
  await expect(page.locator('[data-country="SG"]')).toContainText('No documents for this country yet.');
  await shot(page, '03-country-wise-folder', true);
  await axe(page);
  await cleanLayout(page);

  // Search covers the folder and the folders inside it, by country name too.
  await tree.getByRole('button', { name: /^Panel books \d/ }).click();
  await page.getByLabel('Search documents').fill('united arab');
  await expect(page.locator('[data-document]')).toHaveCount(1);
  await page.getByLabel('Search documents').fill('panel book');
  await expect(page.locator('[data-document]')).toHaveCount(6);

  // ── Many at once: ZIP, then move and approve for clients ──
  await page.getByRole('checkbox', { name: 'Select all' }).check();
  const bar = page.getByRole('region', { name: 'Selected documents' });
  await expect(bar).toContainText('6 selected');
  const download = page.waitForEvent('download');
  await bar.getByRole('button', { name: 'Download as ZIP' }).click();
  expect((await download).suggestedFilename()).toMatch(/\.zip$/);
  await bar.getByRole('button', { name: 'Clear' }).click();

  await page.getByLabel('Search documents').fill('');
  await tiles.getByRole('button', { name: /B2B panel books/ }).click();
  for (const box of await india.getByRole('checkbox', { name: 'Select B2B panel book' }).all()) await box.check();
  await bar.getByRole('button', { name: 'Move or change' }).click();
  const bulk = page.getByRole('dialog', { name: 'Change 2 documents' });
  await bulk.getByLabel('Client access').selectOption('ALL');
  await bulk.getByLabel('Add tags').fill('2026 edition');
  await shot(page, '04-bulk-change');
  await bulk.getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByRole('status').filter({ hasText: '2 documents changed.' })).toBeVisible();

  const moved = await post<{ changed: number }>(page, '/organization/documents/bulk', { action: 'move', ids: [us.id], category: key('Panel books archive') });
  expect(moved.changed).toBe(1);
  await page.reload();
  await expect(page.locator('[data-country="US"] [data-document]')).toHaveCount(0);

  // Same title in one folder is fine; the list view shows country, folder and size.
  await page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'List' }).click();
  await expect(page.locator('tr[data-document="B2B panel book"]')).toHaveCount(4);
  await shot(page, '05-list-view');
  await page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Cards' }).click();

  // ── Websites & digital presence ──
  await page.getByRole('tab', { name: 'Websites' }).click();
  await expect(page.getByText('No websites yet')).toBeVisible();
  await page.getByRole('button', { name: 'Add new website' }).first().click();
  const ws = page.getByRole('dialog', { name: 'Add new website' });
  await ws.getByLabel('Choose a logo').setInputFiles({ name: 'mfr.svg', mimeType: 'image/svg+xml', buffer: logo('#f97316', '#db2777', 'M') });
  await ws.getByLabel('Website or brand name *').fill('MyFrequentRewards');
  await ws.getByLabel('Website address *').fill('myfrequentrewards.example');
  await ws.getByLabel('Category').selectOption('panel');
  await ws.getByLabel('Brand colour', { exact: true }).fill('#E8590C');
  await ws.getByLabel('Tagline').fill('Share your opinion. Earn rewards.');
  await ws.getByLabel('Short description').fill('Our consumer panel: paid surveys for adults in 12 countries, with quick payouts.');
  await ws.getByLabel('Detailed description').fill('Members join for free, complete a profile and receive surveys that match it.');
  for (const f of ['Paid surveys', 'PayPal and gift card payouts', 'Mobile friendly']) {
    await ws.getByLabel('Key features').fill(f);
    await ws.getByLabel('Key features').press('Enter');
  }
  await ws.getByLabel('Why choose it (USPs)').fill('Verified members, double opt-in');
  await ws.getByLabel('Why choose it (USPs)').press('Enter');
  await ws.getByLabel('Target audience').fill('Adults 18+ who like to share their opinions.');
  await ws.getByRole('button', { name: 'Add a fact' }).click();
  await ws.getByLabel('Fact 1 name').fill('Members');
  await ws.getByLabel('Fact 1 value').fill('1.2 million');
  // Social links: a handle becomes the address; a wrong address is caught before saving.
  await ws.getByRole('button', { name: 'Add a social link' }).click();
  await ws.getByLabel('Platform 1 address or handle').fill('@myfrequentrewards');
  await expect(ws.getByText('Saved as https://www.linkedin.com/company/myfrequentrewards')).toBeVisible();
  await ws.getByRole('button', { name: 'Add a social link' }).click();
  await expect(ws.getByLabel('Platform 2', { exact: true })).toHaveValue('facebook');
  await ws.getByLabel('Platform 2 address or handle').fill('instagram.com/myfrequentrewards');
  await expect(ws.getByText('This is not a Facebook address')).toBeVisible();
  await ws.getByLabel('Platform 2', { exact: true }).selectOption('instagram');
  await expect(ws.getByText('This is not a Facebook address')).toHaveCount(0);
  await ws.getByRole('button', { name: 'Add a social link' }).click();
  await ws.getByLabel('Platform 3', { exact: true }).selectOption('whatsapp');
  await ws.getByLabel('Platform 3 address or handle').fill('+91 98765 43210');
  await ws.getByRole('radio', { name: /^Available to all clients/ }).check();
  await shot(page, '06-website-editor');
  await ws.getByRole('button', { name: 'Save' }).click();
  await expect(ws).toHaveCount(0);
  const card = page.getByRole('article', { name: 'MyFrequentRewards' });
  await expect(card).toBeVisible();
  await expect(card.locator('img')).toHaveCount(1);
  await expect(card.getByRole('link', { name: 'MyFrequentRewards on LinkedIn' })).toHaveAttribute('href', 'https://www.linkedin.com/company/myfrequentrewards');
  await expect(card.getByRole('link', { name: 'MyFrequentRewards on WhatsApp' })).toHaveAttribute('href', 'https://wa.me/919876543210');
  await expect(card.getByRole('link', { name: /Visit website/ })).toHaveAttribute('href', /^https:\/\/myfrequentrewards\.example\/?$/);

  // Two more, through the same API the form uses; one stays internal, one is hidden.
  await post(page, '/organization/websites', {
    name: 'Turn2Opinion',
    url: 'https://turn2opinion.example',
    category: 'community',
    tagline: 'Your voice shapes tomorrow’s products',
    shortDescription: 'An opinion community in the USA, UK and Europe with daily surveys and polls.',
    features: ['Daily polls', 'Points for every survey', 'Referral bonus'],
    usps: ['Fast redemption', 'Trusted by global brands'],
    countries: ['US', 'GB', 'DE', 'FR', 'ES', 'IT'],
    socials: [
      { platform: 'facebook', url: 'turn2opinion' },
      { platform: 'x', url: '@turn2opinion' },
      { platform: 'youtube', url: '@turn2opinion' },
      { platform: 'custom', label: 'Discord', url: 'https://discord.gg/turn2opinion' },
    ],
    brandColor: '#2563EB',
    clientAccess: 'ALL',
  });
  await post(page, '/organization/websites', {
    name: 'Frequent Research',
    url: 'https://frequent-research.example',
    category: 'corporate',
    tagline: 'Global market research data collection',
    shortDescription: 'Online, telephone and face-to-face fieldwork in 40 countries.',
    features: ['B2B and B2C panels', 'Healthcare panels', 'Survey programming'],
    usps: ['ISO 20252 certified', '6 million panelists'],
    worldwide: true,
    countries: ['IN', 'US', 'GB', 'AE', 'SG'],
    facts: [
      { label: 'Founded', value: '2014' },
      { label: 'Head office', value: 'Mumbai, India' },
    ],
    socials: [{ platform: 'linkedin', url: 'https://www.linkedin.com/company/frequent-research' }],
    brandColor: '#0F766E',
    clientAccess: 'INTERNAL',
  });
  const hidden = await post<{ id: string }>(page, '/organization/websites', { name: 'Old brand', url: 'https://old-brand.example', clientAccess: 'ALL' });
  const off = await page.request.patch(`/api/v1/organization/websites/${hidden.id}`, { headers: ORIGIN, data: { status: 'INACTIVE' } });
  expect(off.ok()).toBe(true);
  await page.reload();
  await expect(page.getByRole('article')).toHaveCount(4);
  await page.getByRole('article', { name: 'Frequent Research' }).getByRole('button', { name: 'More details' }).click();
  await expect(page.getByRole('article', { name: 'Frequent Research' }).getByText('Mumbai, India')).toBeVisible();
  await shot(page, '07-websites', true);
  await axe(page);
  await cleanLayout(page);

  // Order: Turn2Opinion moves to the front.
  await page.getByRole('button', { name: 'Move Turn2Opinion up' }).click();
  await expect(page.getByRole('article').first()).toHaveAttribute('aria-label', 'Turn2Opinion');

  // ── The client's view ──
  const username = `binary_lib_${Date.now().toString(36)}`;
  await post(page, '/client-workspace-admin/accounts', { companyName: 'Binary Insights', username, password: 'Binary-insights-2026!' });
  const clientCtx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: PREVIEW_DIR ? 2 : 1, reducedMotion: 'reduce' });
  const client = await clientCtx.newPage();
  await client.goto('/client-workspace');
  await client.getByLabel('Username').fill(username);
  await client.getByLabel('Password', { exact: true }).fill('Binary-insights-2026!');
  await client.getByRole('button', { name: 'Sign in' }).click();
  const nav = client.getByRole('navigation', { name: 'Sections' });
  await nav.getByRole('button', { name: 'Our websites & brands' }).click();
  await expect(client.getByRole('article')).toHaveCount(2);
  await expect(client.getByRole('article', { name: 'Frequent Research' })).toHaveCount(0);
  await expect(client.getByRole('article', { name: 'Old brand' })).toHaveCount(0);
  await expect(client.getByRole('article', { name: 'Turn2Opinion' }).getByRole('link', { name: 'Turn2Opinion on Discord' })).toHaveAttribute('href', 'https://discord.gg/turn2opinion');
  await shot(client, '08-client-websites', true);
  await axe(client);

  await nav.getByRole('button', { name: 'Document library' }).click();
  await client.getByRole('button', { name: /Panel books/ }).first().click();
  await client.getByRole('button', { name: /B2B panel books/ }).click();
  await expect(client.getByRole('region', { name: 'India' })).toBeVisible();
  await expect(client.getByRole('region', { name: 'United Arab Emirates' })).toBeVisible();
  // Germany's copy is internal, and the USA one moved to the archive.
  await expect(client.getByRole('region', { name: 'Germany' })).toHaveCount(0);
  await expect(client.getByRole('region', { name: 'United States' })).toHaveCount(0);
  await expect(client.getByRole('region', { name: 'India' }).getByText('B2B panel book', { exact: true })).toHaveCount(2);
  await shot(client, '09-client-library', true);
  await axe(client);
  await cleanLayout(client);
  await clientCtx.close();

  // The changes are in the activity history.
  await page.getByRole('tab', { name: 'Activity history' }).click();
  for (const line of ['Added a ready-made folder set', 'Changed several documents at once', 'Moved documents to another folder', 'Downloaded documents as a ZIP', 'Added a website profile', 'Changed the order of the websites']) {
    await expect(page.getByText(line).first()).toBeVisible();
  }
});
