import AxeBuilder from '@axe-core/playwright';
import { type APIRequestContext, type Browser, expect, type Page, test } from '@playwright/test';
import { signUp } from './helpers';

/*
 * WorkPulse – Daily Work Status (ADR 0126) through the screens. An executive opens today's status from the dashboard
 * card, adds a client call and an off-site meeting, writes the notes, saves a draft, previews and submits it to the
 * manager. The manager sees it on the overview, asks for a clarification; the executive answers and sends an
 * amendment (the original stays as version 1); the manager marks it reviewed. The Super Workspace sees the whole
 * organisation, the history and its PDF, marks leave and adds a category.
 */

const ORIGIN = { origin: 'http://localhost:3000' };
/** Set PREVIEW_DIR to save screenshots of each screen. */
const PREVIEW_DIR = process.env.PREVIEW_DIR;
/** Every day a working day, the whole day open, so the test passes at any hour and on any weekday. */
const ALL_DAY = { officeStart: '00:00', officeEnd: '23:59', deadline: '23:59', reminders: [], workingDays: [1, 2, 3, 4, 5, 6, 7] };

test.use({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 }, deviceScaleFactor: PREVIEW_DIR ? 2 : 1 });

async function shot(page: Page, name: string, fullPage = false) {
  if (!PREVIEW_DIR) return;
  await page.waitForTimeout(700);
  // A tall window instead of a full-page capture: the app's fixed menu would be drawn halfway down a stitched page.
  const size = page.viewportSize();
  if (fullPage) await page.setViewportSize({ width: 1440, height: 1800 });
  await page.waitForTimeout(fullPage ? 500 : 0);
  await page.screenshot({ path: `${PREVIEW_DIR}/${name}.png` });
  if (fullPage && size) await page.setViewportSize(size);
}

async function axe(page: Page) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(r.violations.map((v) => `${v.id} ${v.nodes[0]?.target} ${v.nodes[0]?.failureSummary}`)).toEqual([]);
}

async function call(req: APIRequestContext, method: 'post' | 'put', path: string, data: object) {
  const res = await req[method](`/api/v1${path}`, { data, headers: ORIGIN });
  expect(res.ok(), await res.text()).toBe(true);
  return res.json();
}

async function join(browser: Browser, inviteUrl: string, name: string, { popups = false } = {}): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: PREVIEW_DIR ? 2 : 1, reducedMotion: popups ? 'no-preference' : 'reduce' });
  const page = await ctx.newPage();
  if (popups) await page.addInitScript(() => window.localStorage.setItem('sampforce.onscreen.test', 'on'));
  const token = inviteUrl.split('/invite/')[1]!;
  const res = await page.request.post('/api/v1/auth/invitations/accept', { data: { token, name, password: 'a-long-password-1' }, headers: ORIGIN });
  expect(res.ok(), await res.text()).toBe(true);
  return page;
}

test('WorkPulse: write, submit, review, amend and export a daily work status', async ({ page, browser }) => {
  test.setTimeout(240_000);
  const stamp = Date.now();
  await signUp(page, 'Frequent Research Fieldwork');
  const m = await call(page.request, 'post', '/workspaces', { level: 'MANAGER', name: 'North India Sales', designation: 'Regional Sales Manager', department: 'Sales', person: { inviteEmail: `rahul.${stamp}@example.com` } });
  const manager = await join(browser, m.inviteUrl, 'Rahul Sharma');
  const put = await page.request.put(`/api/v1/workspaces/${m.id}/permissions`, { data: { canCreateExecutives: true }, headers: ORIGIN });
  expect(put.ok()).toBe(true);
  const e = await call(manager.request, 'post', '/workspaces', { level: 'EXECUTIVE', name: 'Priya Sharma', designation: 'Business Development Executive', person: { inviteEmail: `priya.${stamp}@example.com` } });
  const priya = await join(browser, e.inviteUrl, 'Priya Sharma', { popups: true });
  const e2 = await call(manager.request, 'post', '/workspaces', { level: 'EXECUTIVE', name: 'Arjun Mehta', designation: 'Research Executive', person: { inviteEmail: `arjun.${stamp}@example.com` } });
  const arjun = await join(browser, e2.inviteUrl, 'Arjun Mehta');
  const settings = await (await page.request.get('/api/v1/workpulse/settings', { headers: ORIGIN })).json();
  // One reminder just after midnight, so the minute's reminder run always finds it due.
  await priya.goto('/app');
  await call(page.request, 'put', '/workpulse/settings/policy', { ...settings.policy, schedule: { ...ALL_DAY, reminders: ['00:01', '23:58'] } });

  // ── The reminder rings in on screen, the top bar shows the title card, the dashboard card leads to today's status ──
  const popup = priya.locator('[data-onscreen-card="work-status"]');
  await expect(popup).toBeVisible({ timeout: 90_000 });
  await expect(popup).toContainText('Daily Work Status Pending');
  await expect(priya.locator('[data-work-status-pill]')).toBeVisible();
  // The title card never pushes the header wider than a laptop screen.
  await priya.setViewportSize({ width: 1280, height: 800 });
  await expect(priya.locator('[data-work-status-pill]')).toBeVisible();
  expect(await priya.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  await priya.setViewportSize({ width: 1440, height: 900 });
  const card = priya.locator('[data-workpulse-card]');
  await expect(card).toBeVisible();
  await expect(card).toContainText('Daily Work Status Pending');
  await shot(priya, '01-dashboard-card');
  await popup.getByRole('button', { name: 'Close this notification' }).click();
  await expect(popup).toHaveCount(0);
  await card.locator('[data-complete-work-status]').click();
  await expect(priya).toHaveURL(/\/app\/workpulse\?tab=my/);
  const view = priya.locator('[data-report-view]');
  await expect(view.locator('[data-report-title]')).toContainText('Daily Work Status –');
  await expect(view.locator('[data-report-header]')).toContainText('Rahul Sharma');
  await expect(view.locator('[data-report-header]')).toContainText('Business Development Executive');

  // A client call, with its number and minutes.
  await view.locator('[data-add-activity]').click();
  let dialog = priya.locator('[data-activity-dialog]');
  await dialog.getByLabel('Activity Title').fill('Call with Kantar purchase team');
  await dialog.getByLabel('Activity Category').selectOption('client_calls');
  await dialog.getByLabel('Start Time').fill('10:30');
  await dialog.getByLabel('End Time').fill('11:00');
  await dialog.getByLabel('Company name (not in the CRM)').fill('Kantar Panels');
  await dialog.getByLabel('Contact name (not in the CRM)').fill('Neha Kapoor');
  await dialog.getByLabel('Contact Number').fill('+91 98100 12345');
  await dialog.getByLabel('Call duration (minutes)').fill('25');
  await dialog.getByLabel('Outcome').fill('Shared the panel book; they want a quote for 2,000 completes.');
  await dialog.locator('[data-follow-up]').check();
  await shot(priya, '02-add-call');
  await dialog.locator('[data-save-activity]').click();
  await expect(dialog).toHaveCount(0);
  await expect(view.locator('[data-activity="Call with Kantar purchase team"]')).toContainText('Kantar Panels');

  // An off-site meeting brings the place, address and purpose fields.
  await view.locator('[data-add-activity]').click();
  dialog = priya.locator('[data-activity-dialog]');
  await dialog.getByLabel('Activity Title').fill('Visit to Ipsos Gurgaon office');
  await dialog.getByLabel('Activity Category').selectOption('client_office_visits');
  await dialog.getByLabel('Start Time').fill('14:00');
  await dialog.getByLabel('End Time').fill('15:30');
  await dialog.getByLabel('Meeting location').fill('Ipsos, Cyber City');
  await dialog.getByLabel('Address').fill('DLF Cyber City, Gurugram');
  await dialog.getByLabel('Purpose of the meeting').fill('Introduce our healthcare panel');
  await dialog.locator('[data-activity-files]').setInputFiles({ name: 'visit-notes.csv', mimeType: 'text/csv', buffer: Buffer.from('topic,next step\npanel,quote\n') });
  await dialog.locator('[data-save-activity]').click();
  await expect(dialog).toHaveCount(0);
  await expect(view.locator('[data-activity="Visit to Ipsos Gurgaon office"]')).toContainText('visit-notes.csv');

  await view.locator('[data-note="workCompleted"]').fill('Sent the healthcare panel deck to two prospects.');
  await view.locator('[data-note="tomorrowsPlan"]').fill('Prepare the Kantar quote.');
  await view.locator('[data-save-draft]').click();
  await expect(view.locator('[data-report-actions]')).toContainText('Draft saved at');
  await shot(priya, '03-my-daily-status', true);
  await axe(priya);

  await view.locator('[data-preview]').click();
  await expect(priya.locator('[data-preview-dialog]')).toContainText('Sent the healthcare panel deck');
  await shot(priya, '04-preview');
  await priya.keyboard.press('Escape');

  await view.locator('[data-submit-report]').click();
  await expect(priya.locator('[data-submit-dialog]')).toContainText('Rahul Sharma');
  await priya.locator('[data-confirm-submit]').click();
  await expect(view.locator('[data-report-status="SUBMITTED"]').first()).toBeVisible();
  await expect(view.locator('[data-note="workCompleted"]')).toHaveCount(0);
  await expect(view.locator('[data-amend]')).toBeVisible();
  await priya.goto('/app');
  await expect(priya.locator('[data-workpulse-card]')).toContainText('Today’s work status is submitted');
  await expect(priya.locator('[data-work-status-pill]')).toHaveCount(0);
  await priya.goto('/app/workpulse?tab=my');

  // ── The manager sees it on the overview and asks for a clarification ──
  await manager.goto('/app');
  await expect(manager.locator('[data-workpulse-card] [data-awaiting-review]')).toContainText('1 team reports to review');
  await manager.goto('/app/workpulse');
  await expect(manager.locator('[data-person-card="Priya Sharma"]')).toHaveAttribute('data-person-state', 'SUBMITTED');
  await expect(manager.locator('[data-person-card="Arjun Mehta"]')).toHaveAttribute('data-person-state', /PENDING|IN_PROGRESS|NOT_SUBMITTED/);
  await shot(manager, '05-manager-overview', true);
  await axe(manager);
  await manager.locator('[data-person-card="Priya Sharma"]').click();
  await expect(manager).toHaveURL(/\/app\/workpulse\/people\//);
  const review = manager.locator('[data-review-box]');
  await review.locator('[data-review-body]').fill('How many completes did Ipsos ask for?');
  await review.locator('[data-review-action="CLARIFICATION_REQUEST"]').click();
  await expect(manager.locator('[data-report-status="CLARIFICATION_REQUIRED"]').first()).toBeVisible();
  await shot(manager, '06-manager-review', true);

  // ── The executive answers and sends an amendment ──
  await priya.reload();
  await expect(view.locator('[data-comment-kind="CLARIFICATION_REQUEST"]')).toContainText('How many completes');
  await priya.locator('[data-review-body]').fill('About 1,500 completes, healthcare professionals.');
  await priya.locator('[data-reply]').click();
  await expect(view.locator('[data-comment-kind="REPLY"]')).toBeVisible();
  await view.locator('[data-amend]').click();
  const amend = priya.locator('[data-amend-form]');
  await amend.locator('[data-note="clientDiscussions"]').fill('Ipsos wants about 1,500 healthcare completes.');
  await amend.locator('[data-amend-reason]').fill('Added the Ipsos numbers asked for.');
  await amend.locator('[data-send-amendment]').click();
  await expect(view.locator('[data-report-status="AMENDMENT_SUBMITTED"]').first()).toBeVisible();
  await expect(view.locator('[data-open-version="1"]')).toBeVisible();
  await expect(view.locator('[data-open-version="2"]')).toBeVisible();
  await shot(priya, '07-amended', true);

  // ── The manager marks it reviewed ──
  await manager.goto('/app/workpulse?tab=pending');
  await manager.locator('[data-inbox-row="Priya Sharma"]').click();
  await manager.locator('[data-review-action="REVIEWED"]').click();
  await expect(manager.locator('[data-report-status="REVIEWED"]').first()).toBeVisible();

  // ── The Super Workspace: the whole organisation, history, PDF, leave and categories ──
  await call(arjun.request, 'post', '/workpulse/my/activities', { title: 'Desk research on pharma panels', categoryKey: 'research_activities', startTime: '11:00', endTime: '12:30' });
  await page.goto('/app/workpulse');
  await expect(page.locator('[data-managers] [data-manager-card="Rahul Sharma"]')).toBeVisible();
  await expect(page.locator('[data-person-card="Priya Sharma"]')).toHaveAttribute('data-person-state', 'REVIEWED');
  await expect(page.locator('[data-person-card="Arjun Mehta"]')).toHaveAttribute('data-person-state', 'IN_PROGRESS');
  await shot(page, '08-super-overview', true);

  await page.getByRole('tab', { name: 'Work history' }).click();
  await expect(page.locator('[data-history-table]')).toContainText('Priya Sharma');
  await shot(page, '09-history');
  const [pdf] = await Promise.all([page.waitForEvent('download'), page.locator('[data-download-pdf]').click()]);
  expect(pdf.suggestedFilename()).toMatch(/\.pdf$/);

  await page.getByRole('tab', { name: 'Calendar' }).click();
  await expect(page.locator('[data-timeline]')).toContainText('Visit to Ipsos Gurgaon office');
  await shot(page, '10-calendar');

  await page.getByRole('tab', { name: 'Analytics' }).click();
  await expect(page.locator('[data-by-category]')).toContainText('Client Calls');
  await shot(page, '11-analytics', true);

  await page.getByRole('tab', { name: 'Settings' }).click();
  const ex = page.locator('[data-exceptions]');
  const arjunId = await ex.locator('#wp-ex-person option', { hasText: 'Arjun Mehta' }).getAttribute('value');
  await ex.getByLabel('Person').selectOption(arjunId!);
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  await ex.getByLabel('From').fill(tomorrow);
  await ex.getByLabel('To').fill(tomorrow);
  await ex.locator('[data-add-exception]').click();
  await expect(ex.locator('[data-exception="Arjun Mehta"]')).toBeVisible();
  const cats = page.locator('[data-categories]');
  await cats.locator('[data-category-name]').fill('Panel Recruitment Drives');
  await cats.locator('[data-add-category]').click();
  await expect(cats.locator('[data-category="Panel Recruitment Drives"]')).toBeVisible();
  await shot(page, '12-settings', true);
  await axe(page);
});
