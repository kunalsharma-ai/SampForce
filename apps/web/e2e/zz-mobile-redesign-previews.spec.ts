import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Browser, type BrowserContext, expect, type Page, test } from '@playwright/test';
import { approveMobile, signUp } from './helpers';

/*
 * Preview pictures of the redesigned phone app and the three role dashboards (ADR 0122/0123), at phone, small phone
 * and tablet sizes in light, dark and colour themes, plus an overlap check on every screen and a short video.
 * Only runs with PREVIEW_DIR set; not part of the suite.
 */
const PREVIEW_DIR = process.env.PREVIEW_DIR;
const APP = 'http://localhost:8090';
const API = 'http://localhost:4000';
const ORIGIN = 'http://localhost:3000';
const H = { origin: ORIGIN };

type Size = { name: string; width: number; height: number; scale: number };
const PHONE: Size = { name: 'phone', width: 390, height: 844, scale: 3 };
const SMALL: Size = { name: 'small', width: 360, height: 740, scale: 3 };
const TABLET: Size = { name: 'tablet', width: 820, height: 1180, scale: 2 };

const overlaps: string[] = [];

/** Text that overlaps other text (glyph boxes, after clipping by scrolling parents), and sideways scrolling. */
async function checkOverlap(page: Page, label: string) {
  const found = await page.evaluate(() => {
    const clip = (el: Element, r: DOMRect) => {
      let box = { l: r.left, t: r.top, r: r.right, b: r.bottom };
      for (let p = el.parentElement; p; p = p.parentElement) {
        const cs = getComputedStyle(p);
        if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') {
          const q = p.getBoundingClientRect();
          box = { l: Math.max(box.l, q.left), t: Math.max(box.t, q.top), r: Math.min(box.r, q.right), b: Math.min(box.b, q.bottom) };
        }
      }
      return box;
    };
    const items: { text: string; el: Element; box: { l: number; t: number; r: number; b: number } }[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const text = n.textContent?.trim();
      const el = n.parentElement;
      if (!text || !el || el.closest('[aria-hidden="true"]')) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || Number(cs.opacity) < 0.1) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      // One box per line, so wrapped words next to other text are measured as drawn.
      for (const r of range.getClientRects()) {
        if (r.width < 1 || r.height < 1) continue;
        const box = clip(el, r);
        if (box.r - box.l < 2 || box.b - box.t < 2 || box.b < 0 || box.t > innerHeight) continue;
        items.push({ text, el, box });
      }
    }
    const out: string[] = [];
    for (let i = 0; i < items.length; i++)
      for (let j = i + 1; j < items.length; j++) {
        const a = items[i]!;
        const b = items[j]!;
        if (a.el === b.el || a.el.contains(b.el) || b.el.contains(a.el) || a.el.parentElement === b.el.parentElement) continue;
        const ix = Math.min(a.box.r, b.box.r) - Math.max(a.box.l, b.box.l);
        const iy = Math.min(a.box.b, b.box.b) - Math.max(a.box.t, b.box.t);
        if (ix > 2 && iy > 2) out.push(`"${a.text.slice(0, 30)}" x "${b.text.slice(0, 30)}"`);
      }
    if (document.documentElement.scrollWidth > innerWidth + 1) out.push(`page scrolls sideways (${document.documentElement.scrollWidth} > ${innerWidth})`);
    return out;
  });
  for (const f of found) overlaps.push(`${label}: ${f}`);
}

const shot = async (page: Page, name: string) => {
  await page.waitForTimeout(500);
  await checkOverlap(page, name);
  await page.screenshot({ path: `${PREVIEW_DIR}/${name}.png` });
};

async function person(owner: Page, browser: Browser, level: 'MANAGER' | 'EXECUTIVE', name: string, who: string, parentId?: string) {
  const email = `${who.split(' ')[0]!.toLowerCase()}.${Date.now().toString(36)}@client.test`;
  const ws = await owner.request.post('/api/v1/workspaces', { data: { level, name, ...(parentId ? { parentId } : {}), person: { inviteEmail: email } }, headers: H });
  expect(ws.status(), await ws.text()).toBe(201);
  const created = (await ws.json()) as { id: string; inviteUrl: string };
  const ctx = await browser.newContext();
  const ok = await ctx.request.post(`${API}/api/v1/auth/invitations/accept`, { data: { token: created.inviteUrl.split('/invite/')[1]!, name: who, password: 'a-long-password-1' }, headers: H });
  expect(ok.status(), await ok.text()).toBe(200);
  return { id: created.id, email, ctx };
}

async function seed(ctx: BrowserContext | Page, prefix: string, companies: number, calls: number) {
  const req = 'request' in ctx ? ctx.request : ctx;
  const ids: string[] = [];
  for (let i = 0; i < companies; i++) {
    const r = await req.post(`${prefix}/api/v1/companies`, { data: { name: `${['Harbour', 'Northwind', 'Bluepeak', 'Crescent', 'Silverline', 'Maple', 'Orbit', 'Lumen'][i % 8]} ${prefix ? 'Labs' : 'Group'} ${Math.random().toString(36).slice(2, 5)}`, country: 'IN' }, headers: H });
    expect(r.ok(), await r.text()).toBe(true);
    ids.push(((await r.json()) as { id: string }).id);
  }
  for (let i = 0; i < calls; i++) {
    const r = await req.post(`${prefix}/api/v1/activities`, { data: { type: 'CALL', subject: `Intro call ${i + 1}`, companyId: ids[i % ids.length] }, headers: H });
    expect(r.ok(), await r.text()).toBe(true);
  }
}

async function phoneFor(browser: Browser, size: Size, video = false) {
  const ctx = await browser.newContext({
    viewport: { width: size.width, height: size.height },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: video ? 1 : size.scale,
    reducedMotion: video ? 'no-preference' : 'reduce',
    locale: 'en-GB',
    ...(video ? { recordVideo: { dir: `${PREVIEW_DIR}/video-raw`, size: { width: size.width, height: size.height } } } : {}),
  });
  return { ctx, page: await ctx.newPage() };
}

async function signIn(phone: Page, email: string, password: string, name?: string) {
  await phone.goto(APP);
  await expect(phone.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  const other = phone.getByRole('button', { name: 'Use another server' });
  if (await other.isVisible()) {
    await other.click();
    await phone.getByLabel('Server address').fill(API);
  }
  await phone.getByLabel('Email').fill(email);
  await phone.getByLabel('Password').fill(password);
  if (name) await phone.waitForTimeout(400);
  await phone.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(phone.getByRole('tab', { name: /Dashboard/ })).toBeVisible({ timeout: 20_000 });
  await phone.waitForTimeout(1500);
}

async function look(phone: Page, mode: 'Light' | 'Dark', palette?: string) {
  await phone.goto(`${APP}/appearance`);
  await phone.getByRole('radiogroup', { name: 'Light or dark' }).getByRole('radio', { name: mode }).click();
  if (palette) await phone.getByRole('radiogroup', { name: 'Colour theme' }).getByRole('radio', { name: palette }).click();
  await phone.waitForTimeout(400);
}

async function home(phone: Page) {
  await phone.goto(`${APP}/dashboard`);
  await expect(phone.getByRole('tab', { name: /Dashboard/ })).toBeVisible();
  await phone.waitForTimeout(1200);
}

/** Scrolls the role dashboard into view and takes `count` pictures down it. */
async function dashboardShots(phone: Page, title: string, name: string, count: number) {
  const head = phone.getByText(title, { exact: true }).first();
  const vp = phone.viewportSize()!;
  for (let i = 0; i < 10 && !(await head.count()); i++) {
    await phone.mouse.move(vp.width / 2, vp.height / 2);
    await phone.mouse.wheel(0, vp.height * 0.7);
    await phone.waitForTimeout(900);
  }
  if (!(await head.count())) await phone.screenshot({ path: `${PREVIEW_DIR}/debug-${name}.png` });
  await expect(head).toBeVisible({ timeout: 20_000 });
  await head.scrollIntoViewIfNeeded();
  await phone.waitForTimeout(1500);
  const box = phone.viewportSize()!;
  for (let i = 0; i < count; i++) {
    await shot(phone, `${name}-${i + 1}`);
    await phone.mouse.move(box.width / 2, box.height / 2);
    await phone.mouse.wheel(0, box.height * 0.7);
    await phone.waitForTimeout(700);
  }
}

test('previews of the redesigned app and the role dashboards', async ({ page, browser }) => {
  test.skip(!PREVIEW_DIR, 'Set PREVIEW_DIR to make the previews.');
  test.setTimeout(900_000);
  mkdirSync(PREVIEW_DIR!, { recursive: true });

  const owner = await signUp(page, `Sampledge Research`);
  await approveMobile(page);
  const north = await person(page, browser, 'MANAGER', 'North Team', 'Rohan Mehta');
  const priya = await person(page, browser, 'EXECUTIVE', 'Priya Desk', 'Priya Shah', north.id);
  const arjun = await person(page, browser, 'EXECUTIVE', 'Arjun Desk', 'Arjun Rao', north.id);
  const south = await person(page, browser, 'MANAGER', 'South Team', 'Meera Iyer');
  void arjun;

  await seed(priya.ctx, API, 6, 4);
  await seed(north.ctx, API, 3, 2);
  await seed(south.ctx, API, 2, 1);
  await seed(page, '', 2, 0);
  const month = new Date().toISOString().slice(0, 8) + '01';
  for (const t of [
    { workspaceId: priya.id, metric: 'LEADS', period: 'MONTHLY', amount: 10 },
    { workspaceId: north.id, metric: 'LEADS', period: 'MONTHLY', amount: 30 },
    { workspaceId: south.id, metric: 'LEADS', period: 'MONTHLY', amount: 20 },
  ])
    expect((await page.request.post('/api/v1/targets', { data: { ...t, startsOn: month }, headers: H })).status()).toBe(201);
  for (const title of ['Send the revised quote to Harbour', 'Call back Northwind about the RFQ'])
    expect((await page.request.post('/api/v1/assigned-tasks', { data: { title, workspaceId: priya.id }, headers: H })).ok()).toBe(true);

  // Publish: a banner, and the role dashboard on every level's home screen (the default).
  const center = await (await page.request.get('/api/v1/mobile-config')).json();
  const draft = { ...center.draft, welcome: { ...center.draft.welcome, banner: { ...center.draft.welcome.banner, enabled: true, text: 'Quarter close: log every RFQ today', tone: 'info' } } };
  expect((await page.request.put('/api/v1/mobile-config/draft', { data: draft, headers: H })).status()).toBe(200);
  expect((await page.request.post('/api/v1/mobile-config/publish', { data: { note: 'Previews' }, headers: H })).status()).toBe(200);

  // The Configuration Center's Role dashboards step on the web.
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/app/settings/mobile/configure');
  await page.getByRole('button', { name: /Role dashboards$/ }).click();
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${PREVIEW_DIR}/30-web-config-role-dashboards.png`, fullPage: true });

  // Executive on a phone: sign-in, home, the personal dashboard, light then dark and colour themes.
  {
    const { ctx, page: phone } = await phoneFor(browser, PHONE);
    await phone.goto(APP);
    await phone.waitForTimeout(1500);
    await shot(phone, '01-phone-sign-in');
    await signIn(phone, priya.email, 'a-long-password-1');
    await home(phone);
    await shot(phone, '02-phone-exec-home-light');
    await dashboardShots(phone, 'My dashboard', '03-phone-exec-dashboard-light', 3);
    await look(phone, 'Light');
    await shot(phone, '04-phone-appearance');
    await look(phone, 'Dark');
    await home(phone);
    await shot(phone, '05-phone-exec-home-dark');
    await dashboardShots(phone, 'My dashboard', '06-phone-exec-dashboard-dark', 2);
    await look(phone, 'Dark', 'Ocean');
    await home(phone);
    await shot(phone, '07-phone-exec-home-ocean-dark');
    await look(phone, 'Light', 'Sunset');
    await home(phone);
    await shot(phone, '08-phone-exec-home-sunset');
    await phone.goto(`${APP}/attendance`);
    await phone.waitForTimeout(1200);
    await shot(phone, '09-phone-attendance-sunset');
    await phone.goto(`${APP}/more`);
    await phone.waitForTimeout(1000);
    await shot(phone, '10-phone-more-sunset');
    await look(phone, 'Light', 'SampForce');
    for (const [path, name] of [['companies', '21-phone-companies'], ['tasks', '22-phone-tasks'], ['follow_ups', '23-phone-follow-ups'], ['profile', '24-phone-profile'], ['notifications', '25-phone-notifications'], ['companies/form', '26-phone-add-company']] as const) {
      await phone.goto(`${APP}/${path}`);
      await phone.waitForTimeout(1500);
      await shot(phone, name);
    }
    await phone.goto(`${APP}/companies`);
    await phone.waitForTimeout(1200);
    await phone.getByRole('button', { name: /Harbour|Northwind|Bluepeak|Crescent|Silverline|Maple/ }).first().click();
    await phone.waitForTimeout(1500);
    await shot(phone, '27-phone-company-detail');
    await look(phone, 'Dark', 'SampForce');
    await phone.goto(`${APP}/companies`);
    await phone.waitForTimeout(1500);
    await shot(phone, '28-phone-companies-dark');
    await ctx.close();
  }

  // Manager: team dashboard, light on the phone, dark on a tablet.
  {
    const { ctx, page: phone } = await phoneFor(browser, PHONE);
    await signIn(phone, north.email, 'a-long-password-1');
    await look(phone, 'Light', 'Forest');
    await home(phone);
    await shot(phone, '11-phone-manager-home-forest');
    await dashboardShots(phone, 'Team dashboard', '12-phone-manager-dashboard', 3);
    await ctx.close();
  }
  {
    const { ctx, page: tab } = await phoneFor(browser, TABLET);
    await signIn(tab, north.email, 'a-long-password-1');
    await look(tab, 'Dark', 'Midnight');
    await home(tab);
    await dashboardShots(tab, 'Team dashboard', '13-tablet-manager-dashboard-dark', 2);
    await ctx.close();
  }

  // Super Workspace: organisation dashboard on a phone, a small phone and a tablet.
  {
    const { ctx, page: phone } = await phoneFor(browser, PHONE);
    await signIn(phone, owner.email, owner.password);
    await look(phone, 'Light', 'Aurora');
    await home(phone);
    await shot(phone, '14-phone-super-home-aurora');
    await dashboardShots(phone, 'Organisation dashboard', '15-phone-super-dashboard', 4);
    await ctx.close();
  }
  {
    const { ctx, page: phone } = await phoneFor(browser, SMALL);
    await signIn(phone, owner.email, owner.password);
    await look(phone, 'Dark');
    await home(phone);
    await shot(phone, '16-small-super-home-dark');
    await dashboardShots(phone, 'Organisation dashboard', '17-small-super-dashboard-dark', 2);
    await ctx.close();
  }
  {
    const { ctx, page: tab } = await phoneFor(browser, TABLET);
    await signIn(tab, owner.email, owner.password);
    await home(tab);
    await shot(tab, '18-tablet-super-home');
    await dashboardShots(tab, 'Organisation dashboard', '19-tablet-super-dashboard', 2);
    await ctx.close();
  }

  // A short video: sign in, home, the dashboard, a period change, then dark and a colour theme.
  {
    const { ctx, page: phone } = await phoneFor(browser, PHONE, true);
    await phone.goto(APP);
    await phone.waitForTimeout(2500);
    await signIn(phone, priya.email, 'a-long-password-1', 'Priya');
    await phone.waitForTimeout(2500);
    const head = phone.getByText('My dashboard', { exact: true }).first();
    await head.scrollIntoViewIfNeeded();
    await phone.waitForTimeout(2000);
    await phone.getByRole('radio', { name: '7 days' }).click();
    await phone.waitForTimeout(2000);
    for (let i = 0; i < 3; i++) {
      await phone.mouse.move(195, 420);
      await phone.mouse.wheel(0, 450);
      await phone.waitForTimeout(1300);
    }
    await look(phone, 'Dark', 'Aurora');
    await phone.waitForTimeout(1200);
    await home(phone);
    await phone.waitForTimeout(2500);
    await ctx.close();
    const raw = join(PREVIEW_DIR!, 'video-raw');
    const file = readdirSync(raw).find((f) => f.endsWith('.webm'));
    if (file) {
      renameSync(join(raw, file), join(raw, 'flow.webm'));
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', join(raw, 'flow.webm'), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', join(PREVIEW_DIR!, '20-app-walkthrough.mp4')]);
    }
  }

  // The overlap report goes next to the pictures; the run fails if any text overlaps.
  writeFileSync(join(PREVIEW_DIR!, 'overlaps.txt'), `${overlaps.length} overlaps\n${overlaps.join('\n')}\n`);
  expect(overlaps).toEqual([]);
});
