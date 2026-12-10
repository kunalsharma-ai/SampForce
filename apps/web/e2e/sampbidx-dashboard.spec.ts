import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { deflateSync } from 'node:zlib';
import { signUp } from './helpers';

/*
 * "Send to SampBidx" with the whole company dashboard and several primary and CC contacts (ADR 0137), in the
 * browser. SampBidx is the stand-in started by playwright.config.ts (apps/api/test/fixtures/sampbidx-fixture.ts).
 */

const ORIGIN = { origin: 'http://localhost:3000' };
const SBX_URL = 'http://127.0.0.1:4970';
const SBX_KEY = 'sbx_test_key_0123456789';
const PREVIEW_DIR = process.env.PREVIEW_DIR;

test.use({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 }, deviceScaleFactor: PREVIEW_DIR ? 2 : 1 });

async function axe(page: Page) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(r.violations.map((v) => `${v.id} ${v.nodes[0]?.target} ${v.nodes[0]?.failureSummary}`)).toEqual([]);
}

async function post(page: Page, path: string, data: object) {
  const res = await page.request.post(`/api/v1${path}`, { data, headers: ORIGIN });
  expect(res.ok(), await res.text()).toBe(true);
  return res.json();
}

/** A plain orange square PNG, so the company has a logo of its own. */
function logoPng(size = 96): Buffer {
  const crc = (buf: Buffer) => {
    let c = ~0;
    for (const b of buf) {
      c ^= b;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return ~c >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const rows = Buffer.concat(Array.from({ length: size }, () => Buffer.concat([Buffer.from([0]), Buffer.alloc(size * 3, Buffer.from([234, 88, 12]))])));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

async function shotDialog(page: Page, dialog: Locator, name: string, width = 1440) {
  if (!PREVIEW_DIR) return;
  const height = await dialog.locator('.overflow-y-auto').first().evaluate((el) => el.scrollHeight);
  await page.setViewportSize({ width, height: Math.min(Math.max(height + 260, 900), 4000) });
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${PREVIEW_DIR}/${name}.png` });
  await page.setViewportSize({ width: 1440, height: 900 });
}

/** Nothing inside the dialog spills out of its box, and no two siblings in a row sit on top of each other. */
async function expectNoOverlap(dialog: Locator) {
  const problems = await dialog.evaluate((root) => {
    const out: string[] = [];
    const tag = (el: Element) => `${el.tagName.toLowerCase()}${el.getAttribute('data-testid') ? `[${el.getAttribute('data-testid')}]` : ''} "${(el.textContent ?? '').trim().slice(0, 40)}"`;
    for (const el of root.querySelectorAll<HTMLElement>('[data-testid^="dashboard-"], [data-testid="role-summary"], li, dd, p, h3, h4')) {
      if (el.closest('.overflow-x-auto')) continue;
      const cs = getComputedStyle(el);
      if (cs.overflowX === 'hidden' || cs.textOverflow === 'ellipsis') continue;
      if (el.scrollWidth > el.clientWidth + 1) out.push(`spills: ${tag(el)} ${el.scrollWidth}>${el.clientWidth}`);
    }
    for (const parent of root.querySelectorAll<HTMLElement>('li[data-employee] > div, [data-testid="role-summary"]')) {
      const kids = [...parent.children].map((c) => c.getBoundingClientRect()).filter((r) => r.width && r.height);
      for (let i = 0; i < kids.length; i++)
        for (let j = i + 1; j < kids.length; j++) {
          const [a, b] = [kids[i]!, kids[j]!];
          if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) out.push(`overlap in ${tag(parent)}`);
        }
    }
    return out;
  });
  expect(problems).toEqual([]);
}

test('a company goes to SampBidx as its whole dashboard, with several primary and CC contacts', async ({ page }) => {
  test.setTimeout(180_000);
  await signUp(page, 'Frequent Research Fieldwork Solutions');
  await post(page, '/apps/sampbidx/keys', { baseUrl: `${SBX_URL}/api`, apiKey: SBX_KEY });
  await page.evaluate(() => localStorage.setItem('dealflow:preferences', JSON.stringify({ state: { theme: 'light', motion: 'off' }, version: 0 })));

  const lead = await post(page, '/company-leads', {
    company: {
      name: 'Helix Health Panels',
      legalName: 'Helix Health Panels Private Limited',
      website: 'https://helixpanels.example',
      industry: 'Healthcare market research',
      country: 'IN',
      state: 'KA',
      city: 'Bengaluru',
      address: '4th Floor, 80 Feet Road, Indiranagar',
      postalCode: '560038',
      timezone: 'Asia/Kolkata',
      overview: 'Physician and patient panels across India, the Gulf and South-East Asia, with in-house CATI and online fieldwork for pharma and medtech studies.',
      foundedYear: 2011,
      employeeCount: 320,
      companyType: 'Private company',
      ceo: 'Meera Iyer',
      founders: ['Meera Iyer', 'Rohan Das'],
      leadership: [{ name: 'Rohan Das', title: 'Chief Operating Officer' }, { name: 'Aisha Khan', title: 'Head of Panels' }],
      services: ['Physician panels', 'Patient panels', 'CATI', 'Online surveys', 'Qualitative recruitment'],
      products: ['HelixMD panel', 'CarePulse tracker'],
      industriesServed: ['Pharmaceuticals', 'Medical devices', 'Insurance'],
      certifications: ['ISO 20252', 'ESOMAR member'],
      emails: [{ value: 'hello@helixpanels.example', primary: true }, { value: 'rfq@helixpanels.example', label: 'RFQs' }],
      phones: [{ value: '+91 80 4000 1234', primary: true }],
      socialLinks: [
        { platform: 'linkedin', url: 'https://www.linkedin.com/company/helix-health-panels' },
        { platform: 'x', url: 'https://x.com/helixpanels' },
        { platform: 'youtube', url: 'https://www.youtube.com/@helixpanels' },
      ],
      addresses: [{ label: 'Fieldwork centre', country: 'IN', city: 'Pune', address: 'Baner Road' }],
      moreDetails: [{ label: 'GSTIN', value: '29AAACH1234F1Z5' }, { label: 'Slogan', value: 'Real doctors, real answers' }],
      notes: 'INTERNAL: slow payer',
    },
    branches: [
      { name: 'Dubai branch', country: 'AE', city: 'Dubai', email: 'dubai@helixpanels.example', phone: '+971 4 000 0000', contactPerson: 'Omar Haddad' },
      { name: 'Singapore branch', country: 'SG', city: 'Singapore', email: 'sg@helixpanels.example' },
    ],
    employees: [
      { firstName: 'Priya', lastName: 'Nair', jobTitle: 'Procurement Lead', timezone: 'Asia/Kolkata', emails: [{ value: 'priya@helixpanels.example' }], phones: [{ value: '+91 98450 11111' }] },
      { firstName: 'Omar', lastName: 'Haddad', jobTitle: 'Project Director, Gulf', timezone: 'Asia/Dubai', country: 'AE', emails: [{ value: 'omar@helixpanels.example' }], phones: [{ value: '+971 50 123 4567' }] },
      { firstName: 'Lena', lastName: 'Fischer', jobTitle: 'Finance Manager', timezone: 'Asia/Kolkata', emails: [{ value: 'lena@helixpanels.example' }], phones: [{ value: '+91 98450 22222' }] },
      { firstName: 'Tom', lastName: 'Baker', jobTitle: 'Research Executive', timezone: 'Asia/Kolkata', emails: [{ value: 'tom@helixpanels.example' }] },
      { firstName: 'Sara', lastName: 'Lopez', jobTitle: 'Office Manager', timezone: 'Asia/Kolkata', emails: [{ value: 'sara@helixpanels.example' }] },
    ],
  });
  const companyId = lead.company.id as string;
  const [priya, omar] = lead.employeeIds as string[];
  const up = await page.request.put(`/api/v1/companies/${companyId}/logo`, { data: logoPng(), headers: { ...ORIGIN, 'content-type': 'image/png' } });
  expect(up.ok(), await up.text()).toBe(true);
  await post(page, '/rfqs', { companyId, contactId: priya, projectName: 'Oncologist tracker wave 3', methodology: 'Online survey', market: 'IN', sampleSize: 150, deadlineAt: new Date(Date.now() + 4 * 86_400_000).toISOString() });
  await post(page, '/rfqs', { companyId, contactId: priya, projectName: 'Cardiologist KOL interviews', methodology: 'IDI', market: 'IN', sampleSize: 20, deadlineAt: new Date(Date.now() + 9 * 86_400_000).toISOString() });
  await post(page, '/rfqs', { companyId, contactId: omar, projectName: 'GCC diabetes patients', methodology: 'CATI', market: 'AE', sampleSize: 200, deadlineAt: new Date(Date.now() + 6 * 86_400_000).toISOString() });

  await page.goto(`/app/companies/${companyId}`);
  await page.getByRole('button', { name: 'Send to SampBidx' }).first().click();
  const dialog = page.getByRole('dialog');
  const role = (name: string) => dialog.getByRole('group', { name: `Role of ${name}` });
  // The busiest RFQ sender starts as primary and as the one who shared the RFQ.
  await expect(role('Priya Nair').getByRole('button', { name: 'Primary' })).toHaveAttribute('aria-pressed', 'true');
  // Omar sends RFQs too: a second primary. Lena is copied.
  await role('Omar Haddad').getByRole('button', { name: 'Primary' }).click();
  await role('Lena Fischer').getByRole('button', { name: 'CC' }).click();
  const summary = dialog.getByTestId('role-summary');
  await expect(summary).toContainText('Send RFQs, get the quote (2)');
  await expect(summary).toContainText('Copied on RFQs and quotes (1)');
  await expect(dialog.locator('li[data-employee="Omar Haddad"]')).toContainText('+971 50 123 4567');
  await dialog.getByRole('radio', { name: /Oncologist tracker wave 3/ }).click();
  // The client's RFQ email: subject line, the email, and two documents.
  const box = dialog.getByTestId('rfq-email-box');
  await box.getByLabel('RFQ subject line').fill('RFQ: Oncologists, India, n=150, 20 min online');
  await box.getByLabel('RFQ email', { exact: true }).fill('Hi team,\n\nPlease quote 150 oncologists across India, 20 minute online survey, field in January. The brief and quota sheet are attached.\n\nRegards,\nPriya Nair\nProcurement Lead, Helix Health Panels');
  await box.getByLabel('Add RFQ documents').setInputFiles([
    { name: 'Oncology study brief.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 brief') },
    { name: 'Quota sheet by city and specialty.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from('xlsx bytes') },
  ]);
  await expect(box.getByRole('list', { name: 'RFQ documents' }).getByRole('listitem')).toHaveCount(2);
  await expectNoOverlap(dialog);
  await axe(page);
  await shotDialog(page, dialog, '01-choose-primary-and-cc');

  // Changing your mind: Lena to primary and back to CC, Tom to CC and off again.
  await role('Lena Fischer').getByRole('button', { name: 'Primary' }).click();
  await expect(summary).toContainText('Send RFQs, get the quote (3)');
  await role('Lena Fischer').getByRole('button', { name: 'CC' }).click();
  await role('Tom Baker').getByRole('button', { name: 'CC' }).click();
  await role('Tom Baker').getByRole('button', { name: 'Not sent' }).click();
  await expect(summary).toContainText('Send RFQs, get the quote (2)');
  await expect(summary).toContainText('Copied on RFQs and quotes (1)');

  await dialog.getByRole('button', { name: 'Review what SampBidx gets' }).click();
  const preview = dialog.getByTestId('dashboard-preview');
  await expect(preview).toContainText('Helix Health Panels Private Limited');
  await expect(preview).toContainText('Founded 2011');
  await expect(dialog.getByTestId('dashboard-offices')).toContainText('Offices and branches (4)');
  await expect(dialog.getByTestId('dashboard-offices')).toContainText('Dubai branch');
  await expect(dialog.getByTestId('dashboard-offices')).toContainText('Omar Haddad');
  await expect(dialog.getByTestId('dashboard-business')).toContainText('Physician panels');
  await expect(dialog.getByTestId('dashboard-links')).toContainText('YouTube');
  await expect(dialog.getByTestId('dashboard-more')).toContainText('29AAACH1234F1Z5');
  await expect(dialog.getByTestId('dashboard-people')).toContainText('People SampBidx gets (3)');
  await expect(preview.locator('img')).toBeVisible();
  await expect(dialog).not.toContainText('INTERNAL');
  await expect(dialog).toContainText('Everything SampBidx requires is filled in.');
  await expect(dialog.getByTestId('rfq-email-review')).toContainText('RFQ: Oncologists, India, n=150, 20 min online');
  await expect(dialog.getByTestId('rfq-email-review')).toContainText('Quota sheet by city and specialty.xlsx');
  await expectNoOverlap(dialog);
  await axe(page);
  await shotDialog(page, dialog, '02-review-full-dashboard');

  await dialog.getByRole('button', { name: 'Send client and RFQ' }).click();
  await expect(dialog).toContainText('SampBidx created or updated the client');
  await expect(dialog).toContainText('SampBidx accepted the RFQ');
  await expect(dialog.locator('[data-result="PASTED_EMAIL"]')).toContainText('RFQ: Oncologists, India, n=150, 20 min online');
  await shotDialog(page, dialog, '03-result');

  // What SampBidx got.
  const clients = (await (await page.request.get(`${SBX_URL}/__clients`)).json()) as { externalId: string; json: Record<string, unknown> }[];
  const body = clients.find((c) => c.externalId === companyId)!.json as {
    schemaVersion: number;
    contacts: { name: string; role: string; sharedRfq: boolean; phone: string }[];
    dashboard: { offices: { kind: string; label: string }[]; logo: { dataBase64: string } | null; business: { services: string[] } };
  };
  expect(body.schemaVersion).toBe(2);
  expect(body.contacts.map((c) => [c.name, c.role, c.sharedRfq])).toEqual([
    ['Priya Nair', 'PRIMARY', true],
    ['Omar Haddad', 'PRIMARY', false],
    ['Lena Fischer', 'CC', false],
  ]);
  expect(body.dashboard.offices.map((o) => o.kind)).toEqual(['HEAD_OFFICE', 'OFFICE', 'BRANCH', 'BRANCH']);
  expect(body.dashboard.logo?.dataBase64.length).toBeGreaterThan(50);
  expect(JSON.stringify(body)).not.toMatch(/INTERNAL|tom@|sara@/);
  const received = (await (await page.request.get(`${SBX_URL}/__received`)).json()) as { path: string; json: { email?: { subject: string }; recipients?: { cc: { name: string }[] } }; parts: { name: string; filename: string | null }[] }[];
  const mail = received.filter((r) => r.path === '/v1/rfq-emails' && r.json.email?.subject === 'RFQ: Oncologists, India, n=150, 20 min online').at(-1)!;
  expect(mail.parts.filter((p) => p.name === 'files').map((p) => p.filename)).toEqual(['Oncology study brief.pdf', 'Quota sheet by city and specialty.xlsx']);
  expect(mail.json.recipients?.cc.map((c) => c.name)).toEqual(['Lena Fischer']);
  await dialog.getByRole('button', { name: 'Done' }).click();

  // A narrower window (a laptop with the side panel open) and the dark theme stay tidy.
  await page.evaluate(() => localStorage.setItem('dealflow:preferences', JSON.stringify({ state: { theme: 'dark', motion: 'off' }, version: 0 })));
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.reload();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await page.getByRole('button', { name: 'Send to SampBidx' }).first().click();
  await role('Omar Haddad').getByRole('button', { name: 'Primary' }).click();
  await role('Lena Fischer').getByRole('button', { name: 'CC' }).click();
  await expectNoOverlap(dialog);
  await axe(page);
  await shotDialog(page, dialog, '04-choose-dark-1024', 1024);
  await dialog.getByRole('button', { name: 'Review what SampBidx gets' }).click();
  await expect(dialog.getByTestId('dashboard-preview')).toBeVisible();
  await expectNoOverlap(dialog);
  await axe(page);
  await shotDialog(page, dialog, '05-review-dark-1024', 1024);
});
