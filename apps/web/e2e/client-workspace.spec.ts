import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { signUp } from './helpers';
import { expectCleanLayout } from './layout-check';

/*
 * Client Workspace (ADR 0134): the Super Workspace fills My Organization's showcase, creates a client sign-in, marks a
 * busy time on the company calendar, and the client signs in to the read-only page: reacts, comments, asks for a
 * restricted document, books a free slot and chats. The team then sees it all and answers.
 */

const ORIGIN = { origin: 'http://localhost:3000' };
const PREVIEW_DIR = process.env.PREVIEW_DIR;
const TZ = 'Asia/Kolkata';

test.use({ reducedMotion: 'reduce', viewport: { width: 1440, height: 1000 }, deviceScaleFactor: PREVIEW_DIR ? 2 : 1, timezoneId: TZ });

async function shot(page: Page, name: string, fullPage = false) {
  if (!PREVIEW_DIR) return;
  // From the top, so the sticky header is drawn once in a full-page picture.
  if (fullPage) await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: `${PREVIEW_DIR}/${name}.png`, fullPage });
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

async function post(page: Page, path: string, data: unknown) {
  const res = await page.request.post(`/api/v1${path}`, { headers: ORIGIN, data });
  expect(res.ok(), await res.text()).toBe(true);
  return res.json();
}

async function uploadDoc(page: Page, name: string, meta: Record<string, unknown>) {
  const res = await page.request.post(`/api/v1/organization/documents?${new URLSearchParams({ name, meta: JSON.stringify(meta) })}`, { data: pdf(String(meta.title)), headers: { ...ORIGIN, 'content-type': 'application/pdf' } });
  expect(res.ok(), await res.text()).toBe(true);
  return res.json();
}

/** The next Monday to Friday at least two days ahead, as YYYY-MM-DD in India time. */
function nextWorkingDay(): string {
  const d = new Date(Date.now() + 2 * 86_400_000);
  for (;;) {
    const local = new Date(d.toLocaleString('en-US', { timeZone: TZ }));
    if (local.getDay() >= 1 && local.getDay() <= 5) return `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, '0')}-${String(local.getDate()).padStart(2, '0')}`;
    d.setTime(d.getTime() + 86_400_000);
  }
}

test('a client signs in to the Client Workspace, reacts, comments, books a free slot and chats; the team answers', async ({ page, browser }) => {
  test.setTimeout(300_000);
  await signUp(page, 'Frequent Research');
  // Usernames are unique across SampForce, so each run picks its own.
  const username = `binary_${Date.now().toString(36)}`;

  // My Organization: profile, showcase cards and documents, through the same API the forms use.
  const saved = await page.request.put('/api/v1/organization/profile', {
    headers: ORIGIN,
    data: {
      brandName: 'Frequent Research',
      tagline: 'Global market research data collection',
      overview: 'Frequent Research runs online, telephone and face-to-face fieldwork in 40 countries, with our own panels and a team of 200 researchers.',
      mission: 'Give every researcher fast, honest data from real people.',
      vision: 'The most trusted fieldwork partner in Asia and beyond.',
      coreValues: ['Honesty', 'Speed', 'Quality'],
      highlights: ['ISO 20252 certified', '6 million panelists', '40 countries'],
      industry: 'Market research',
      specialization: 'Online panels and fieldwork',
      geographicPresence: ['India', 'United Kingdom', 'United States'],
      foundedYear: 2014,
      gstNumber: '27AABCF1234A1Z5',
      cinNumber: 'U74999MH2014PTC255001',
      website: 'https://frequent-research.example',
      emails: [{ value: 'hello@frequent-research.example', label: 'Sales' }],
      registeredAddress: { country: 'IN', state: 'Maharashtra', city: 'Mumbai', address: 'Andheri East', postalCode: '400069' },
      socialLinks: [{ platform: 'linkedin', url: 'https://www.linkedin.com/company/frequent-research' }],
    },
  });
  expect(saved.ok(), await saved.text()).toBe(true);
  await post(page, '/organization/showcase', { kind: 'service', title: 'Online surveys', subtitle: 'Fast, quality-checked responses', summary: 'Programming, hosting and sample from our own panels in 40 countries.', clientAccess: 'ALL' });
  await post(page, '/organization/showcase', {
    kind: 'case_study',
    title: 'Healthcare tracker in 12 markets',
    subtitle: '18,000 completes in 3 weeks',
    details: { client: 'Confidential', industry: 'Healthcare', challenge: 'Hard-to-reach physicians in 12 markets.', approach: 'Verified physician panels with phone recruitment.', outcomes: 'Delivered on time with 98% quality pass rate.' },
    clientAccess: 'ALL',
  });
  const platform = await post(page, '/organization/showcase', { kind: 'platform', title: 'Sample Page', summary: 'Sample products for every research need.', url: 'https://samplepage.example', clientAccess: 'ALL' });
  await post(page, '/organization/showcase/bulk', { kind: 'product_family', parentId: platform.id, titles: ['B2B panels', 'Healthcare panels', 'Consumer panels'] });
  await post(page, '/organization/showcase', { kind: 'team', title: 'Anita Rao', subtitle: 'Head of Bids', details: { email: 'anita@frequent-research.example', showEmail: true, phone: '+91 98200 11111', showPhone: false }, clientAccess: 'ALL' });
  await post(page, '/organization/showcase', { kind: 'media', title: 'Company introduction', videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', details: { mediaType: 'introduction' }, clientAccess: 'ALL' });
  await uploadDoc(page, 'incorporation.pdf', { title: 'Certificate of incorporation', category: 'registration', clientAccess: 'ALL' });
  await uploadDoc(page, 'iso-20252.pdf', { title: 'ISO 20252 certificate', category: 'certification', clientAccess: 'ALL' });
  await uploadDoc(page, 'audited-accounts.pdf', { title: 'Audited accounts 2025', category: 'financial', clientAccess: 'RESTRICTED' });
  await uploadDoc(page, 'bank-letter.pdf', { title: 'Bank reference letter', category: 'financial', clientAccess: 'INTERNAL' });

  // The Showcase tab of My Organization.
  await page.goto('/app/my-organization?tab=showcase');
  await expect(page.getByRole('heading', { name: 'Case studies & portfolio' })).toBeVisible();
  await expect(page.getByText('Healthcare tracker in 12 markets')).toBeVisible();
  await shot(page, '01-my-organization-showcase', true);

  // Client Workspace sits in the Organization menu.
  await page.getByRole('link', { name: 'Client Workspace' }).first().click();
  await expect(page).toHaveURL(/\/app\/client-workspace$/);
  await expect(page.getByRole('heading', { name: 'Client Workspace', level: 1 })).toBeVisible();
  await axe(page);

  // Add a client: SampForce makes the username and a strong password, shown once.
  await page.getByRole('button', { name: 'Add a client' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Company name *').fill('Binary Insights');
  await dialog.getByLabel('Contact person').fill('Rahul Mehta');
  await dialog.getByLabel('Designation').fill('Research Director');
  await dialog.getByLabel('Email').fill('rahul@binary-insights.example');
  await dialog.getByLabel('Username').fill(username);
  await expect(dialog.getByText(`${username} is free.`)).toBeVisible();
  await shot(page, '02-add-client');
  await dialog.getByRole('button', { name: 'Create sign-in' }).click();
  await expect(dialog.getByText('Copy the password now. It is stored hashed and cannot be shown again.')).toBeVisible();
  const password = (await dialog.locator('div', { has: page.locator('dt', { hasText: /^Password$/ }) }).last().locator('dd').textContent())!.trim();
  expect(password.length).toBeGreaterThanOrEqual(10);
  await shot(page, '03-credentials-shown-once');
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText(username, { exact: true })).toBeVisible();
  await shot(page, '04-clients');

  // The calendar: mark 3 PM to 4 PM busy on the next working day.
  const day = nextWorkingDay();
  await page.getByRole('tab', { name: 'Calendar' }).click();
  await expect(page.getByText('SampConnect calendar')).toBeVisible();
  await page.getByRole('button', { name: 'Mark busy' }).first().click();
  const busy = page.getByRole('dialog');
  await busy.getByLabel('What is it? (only your team sees this)').fill('Board meeting');
  await busy.getByLabel('Day', { exact: true }).fill(day);
  await busy.getByLabel('From').fill('15:00');
  await busy.getByLabel('To').fill('16:00');
  await busy.getByRole('button', { name: 'Mark busy' }).click();
  await expect(busy).toBeHidden();
  await expect(page.getByText('Board meeting').first()).toBeVisible({ timeout: 10_000 }).catch(async () => {
    // The busy time may be in a later week than the one shown.
    await page.getByRole('button', { name: 'Next week' }).click();
    await expect(page.getByText('Board meeting').first()).toBeVisible();
  });
  await shot(page, '05-calendar-busy', true);

  // The client signs in, in their own browser.
  // The client is in London: the booking reads their zone from the browser and shows India time beside it.
  const clientCtx = await browser.newContext({ timezoneId: 'Europe/London', viewport: { width: 1440, height: 1000 }, deviceScaleFactor: PREVIEW_DIR ? 2 : 1, reducedMotion: 'reduce' });
  const client = await clientCtx.newPage();
  await client.goto('/client-workspace');
  await expect(client.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await expect(client.getByText(/are recorded and visible to the team that invited you/)).toBeVisible();
  await expect(client.getByText('Your private window')).toBeVisible();
  await expect(client.getByTestId('cwl-stage')).toBeVisible();
  await axe(client, 'body');
  await expectCleanLayout(client);
  await shot(client, '06-client-sign-in');
  await client.getByLabel('Username').fill(username);
  await client.getByLabel('Password', { exact: true }).fill('wrong-password-1');
  await client.getByRole('button', { name: 'Sign in' }).click();
  await expect(client.getByRole('alert')).toBeVisible();
  await client.getByLabel('Password', { exact: true }).fill(password);
  await client.getByRole('button', { name: 'Sign in' }).click();
  await expect(client.getByText('Prepared for Binary Insights')).toBeVisible();
  await expect(client.getByRole('heading', { name: 'Frequent Research', level: 1 })).toBeVisible();
  await shot(client, '07-client-overview', true);
  await axe(client);

  // Services: react and comment.
  await client.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: 'Capabilities & services' }).click();
  await expect(client.getByRole('heading', { name: 'Online surveys' })).toBeVisible();
  const card = client.locator('li', { has: client.getByRole('heading', { name: 'Online surveys' }) });
  await card.getByRole('button', { name: /Helpful/ }).click();
  await expect(card.getByRole('button', { name: /Helpful/ })).toHaveAttribute('aria-pressed', 'true');
  await card.getByRole('button', { name: 'Comment' }).click();
  await client.getByRole('dialog').getByLabel('Your comment').fill('Can you share response rates for B2B in India?');
  await client.getByRole('dialog').getByRole('button', { name: 'Post comment' }).click();
  await expect(client.getByRole('dialog').getByText('Waiting for an answer')).toBeVisible();
  await client.keyboard.press('Escape');

  // Platforms with their product families; case studies with the full story.
  await client.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: 'Digital platforms' }).click();
  await expect(client.getByText('Healthcare panels')).toBeVisible();
  await client.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: 'Case studies' }).click();
  await client.getByRole('button', { name: 'Read more' }).click();
  await expect(client.getByText('Hard-to-reach physicians in 12 markets.')).toBeVisible();
  await shot(client, '08-client-case-study', true);

  // Documents: the internal one never shows, the restricted one shows its title with "Ask for access".
  await client.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: 'Additional resources' }).click();
  await expect(client.getByText('Audited accounts 2025')).toBeVisible();
  await expect(client.getByText('Bank reference letter')).toHaveCount(0);
  await client.getByRole('button', { name: 'Ask for access' }).click();
  await expect(client.getByText('Access asked for. The team will answer.')).toBeVisible();
  await client.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: 'Legal & corporate documents' }).click();
  await expect(client.getByText('Certificate of incorporation')).toBeVisible();
  await shot(client, '09-client-documents');

  // The busy 3 PM hour is not offered; book another free slot that day or the first one free.
  const slots = (await (await client.request.get('/api/v1/client-workspace/meetings/slots')).json()) as { days: { day: string; slots: string[] }[]; slotMinutes: number };
  const blockStart = new Date(`${day}T15:00:00+05:30`).getTime();
  const blockEnd = new Date(`${day}T16:00:00+05:30`).getTime();
  for (const d of slots.days) for (const s of d.slots) {
    const start = new Date(s).getTime();
    expect(start < blockEnd && start + slots.slotMinutes * 60_000 > blockStart, `slot ${s} overlaps the busy time`).toBe(false);
  }
  await client.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: 'Schedule a meeting' }).click();
  // Step 1: a month calendar; only days with free times can be picked.
  const calendar = client.getByTestId('booking-calendar');
  await expect(calendar).toBeVisible();
  await expect(client.getByText(/Your time zone: London/)).toBeVisible();
  await expect(calendar.getByRole('button', { name: /not available/ }).first()).toBeDisabled();
  await expectCleanLayout(client, 'main');
  await axe(client);
  await shot(client, '10a-client-booking-calendar', true);
  await calendar.getByRole('button', { name: /free times$/ }).first().click();
  // Step 2: the chosen date, the free times in London and India time, then what the meeting is about.
  await expect(client.getByTestId('chosen-date')).toBeVisible();
  await client.getByRole('listbox', { name: 'Free times', exact: true }).getByRole('option').first().click();
  await expect(client.getByTestId('time-pair')).toContainText('IST');
  await expect(client.getByTestId('time-pair')).toContainText('GMT');
  await client.getByLabel('Meeting title *').fill('B2B panel feasibility for India');
  await client.getByLabel('Meeting subject *').fill('IT decision makers survey');
  await client.getByLabel('Discussion points').fill('Feasibility for 1,500 IT decision makers.\nCost per complete.');
  await expectCleanLayout(client, 'main');
  await axe(client);
  await shot(client, '10b-client-booking-details', true);
  await client.getByRole('button', { name: 'Request this meeting' }).click();
  // Step 3: sent, with both times.
  await expect(client.getByText('Meeting request sent')).toBeVisible();
  await expect(client.getByText(/The team confirms it here and by email/)).toBeVisible();
  await expect(client.getByText('B2B panel feasibility for India')).toBeVisible();
  await shot(client, '10c-client-booking-sent', true);

  // The same pages on a phone: nothing overlaps and nothing scrolls sideways.
  const phoneCtx = await browser.newContext({ timezoneId: 'America/New_York', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: PREVIEW_DIR ? 2 : 1, reducedMotion: 'reduce' });
  const phone = await phoneCtx.newPage();
  await phone.goto('/client-workspace');
  await expect(phone.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await expect(phone.getByRole('list', { name: 'What you can do here' })).toBeVisible();
  await expectCleanLayout(phone);
  await shot(phone, '06b-client-sign-in-phone', true);
  await phone.getByLabel('Username').fill(username);
  await phone.getByLabel('Password', { exact: true }).fill(password);
  await phone.getByRole('button', { name: 'Sign in' }).click();
  await expect(phone.getByText('Prepared for Binary Insights')).toBeVisible();
  await phone.getByRole('button', { name: 'Sections' }).click();
  await phone.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: 'Schedule a meeting' }).click();
  await expect(phone.getByTestId('booking-calendar')).toBeVisible();
  await expectCleanLayout(phone, 'main');
  await shot(phone, '10d-client-booking-calendar-phone', true);
  await phone.getByTestId('booking-calendar').getByRole('button', { name: /free times$/ }).first().click();
  await phone.getByRole('listbox', { name: 'Free times', exact: true }).getByRole('option').first().click();
  await expect(phone.getByTestId('time-pair')).toContainText('IST');
  await expectCleanLayout(phone, 'main');
  await shot(phone, '10e-client-booking-details-phone', true);
  await phoneCtx.close();

  // Chat with the team.
  await client.getByRole('banner').getByRole('button', { name: 'Chat with us' }).click();
  await client.getByRole('dialog', { name: 'Chat with us' }).getByLabel('Message').fill('Hello! Looking forward to working together.');
  await client.getByRole('dialog', { name: 'Chat with us' }).getByRole('button', { name: 'Send' }).click();
  await expect(client.getByText('Hello! Looking forward to working together.')).toBeVisible();
  await client.getByRole('button', { name: 'Close' }).click();

  // The team sees the client online, their activity, comment, meeting request and message.
  await page.getByRole('tab', { name: 'Overview' }).click();
  await expect(page.getByRole('heading', { name: 'Online now' })).toBeVisible();
  await expect(page.locator('section', { has: page.getByRole('heading', { name: 'Online now' }) }).getByText('Binary Insights')).toBeVisible({ timeout: 40_000 });
  await shot(page, '11-team-overview', true);

  await page.getByRole('tab', { name: 'Activity' }).click();
  await expect(page.getByRole('cell', { name: 'Signed in' }).first()).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Wrong password' }).first()).toBeVisible();
  await shot(page, '12-team-activity');

  await page.getByRole('tab', { name: /Comments and reactions/ }).click();
  await expect(page.getByText('Can you share response rates for B2B in India?')).toBeVisible();
  await page.getByLabel('Reply').fill('Yes: about 18% on our B2B panel. Details in the chat.');
  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await expect(page.getByText('No comments waiting for an answer')).toBeVisible();
  await shot(page, '13-team-feedback');

  await page.getByRole('tab', { name: /Meetings/ }).click();
  await expect(page.getByText('B2B panel feasibility for India')).toBeVisible();
  await expect(page.getByText('IT decision makers survey')).toBeVisible();
  await expect(page.getByText(/Cost per complete\./)).toBeVisible();
  await page.getByRole('button', { name: 'Confirm' }).first().click();
  await page.getByRole('dialog').getByLabel('Meeting link').fill('https://teams.example/meet/binary');
  await page.getByRole('dialog').getByRole('button', { name: 'Confirm the meeting' }).click();
  await expect(page.getByRole('main').locator('li span', { hasText: /^Confirmed$/ }).first()).toBeVisible();
  await shot(page, '14-team-meetings');

  await page.getByRole('tab', { name: /Chat/ }).click();
  await expect(page.getByText('Hello! Looking forward to working together.')).toBeVisible();
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Welcome, Rahul! Anita will join our call.');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('Welcome, Rahul! Anita will join our call.')).toBeVisible();
  await shot(page, '15-team-chat');

  await page.getByRole('tab', { name: 'Calendar' }).click();
  await expect(page.getByRole('main').getByText('SampConnect calendar').first()).toBeVisible();
  await page.getByRole('tab', { name: 'Settings' }).click();
  await expect(page.getByRole('heading', { name: 'Notifications' })).toBeVisible();
  await shot(page, '16-team-settings');

  // The client's chat is in Team chat too, named after the client, for the person who created the login.
  await page.goto('/app/chat');
  await page.locator('[data-conversation="Binary Insights"]').first().click();
  await expect(page.getByText('Hello! Looking forward to working together.')).toBeVisible();
  await expect(page.getByText('Client', { exact: true }).first()).toBeVisible();
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill('Sending the deck from Team chat.');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Sending the deck from Team chat.')).toBeVisible();
  await shot(page, '18-team-chat-client');

  // The client sees the answer, the confirmed meeting with its link, and the reply in the chat.
  await client.reload();
  await client.getByRole('navigation', { name: 'Sections' }).getByRole('button', { name: 'Schedule a meeting' }).click();
  await expect(client.getByRole('link', { name: /Join the meeting/ })).toBeVisible();
  await client.getByRole('banner').getByRole('button', { name: 'Chat with us' }).click();
  await expect(client.getByText('Welcome, Rahul! Anita will join our call.')).toBeVisible();
  await expect(client.getByText('Sending the deck from Team chat.')).toBeVisible();
  await shot(client, '17-client-chat');
  await clientCtx.close();
});
