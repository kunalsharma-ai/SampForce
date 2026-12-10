import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { signUp } from './helpers';
import { expectCleanLayout, LAYOUT_SIZES, setMode } from './layout-check';

/** Set PREVIEW_DIR to save screenshots of the header (previews for Kunal). */
const PREVIEW_DIR = process.env.PREVIEW_DIR;
test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: PREVIEW_DIR ? 2 : 1 });

const header = (page: Page) => page.locator('header[data-header="workspace"]');

async function shot(page: Page, name: string, clip = true) {
  if (!PREVIEW_DIR) return;
  await page.waitForTimeout(500);
  const vp = page.viewportSize()!;
  await page.screenshot({ path: `${PREVIEW_DIR}/${name}.png`, ...(clip ? { clip: { x: 0, y: 0, width: vp.width, height: Math.min(vp.height, 420) } } : {}) });
}

async function axe(page: Page, include: string) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).include(include).analyze();
  expect(r.violations.map((v) => `${v.id} ${v.nodes[0]?.target} ${v.nodes[0]?.failureSummary}`)).toEqual([]);
}

/**
 * Moves the page's clock to an hour of today, keeping it ticking (page.clock freezes the animations, so the welcome
 * banner previews patch Date instead). The hour is read from localStorage so a reload keeps it.
 */
async function fakeHour(page: Page) {
  await page.addInitScript(() => {
    const h = localStorage.getItem('__fakeHour');
    if (h === null) return;
    const Real = Date;
    const target = new Real();
    target.setHours(Number(h), 10, 0, 0);
    const offset = target.getTime() - Real.now();
    class Fake extends Real {
      constructor(...args: unknown[]) {
        if (args.length === 0) super(Real.now() + offset);
        else super(...(args as [number]));
      }
      static override now() {
        return Real.now() + offset;
      }
    }
    (globalThis as unknown as { Date: DateConstructor }).Date = Fake as unknown as DateConstructor;
  });
}

/**
 * The compact header (Kunal, 2026-12-09): one short row with a daylight badge and wash for the time of day, a
 * multicolour edge in the theme's colours, the working status capsule, the colour theme picker and the light/dark
 * switch, next to the search, bell and account menu it already had.
 */
test('the compact header: daylight, colour themes, light and dark, and the working status', async ({ page }) => {
  test.setTimeout(240_000);
  await fakeHour(page);
  await signUp(page, 'Compact Header Org');
  await setMode(page, 'dark');
  await page.goto('/app');
  const bar = header(page);

  // ── One short row ──
  await expect(bar.locator('[data-header-page]')).toContainText('Dashboard');
  const box = (await bar.boundingBox())!;
  expect(box.height).toBeLessThanOrEqual(56);
  for (const name of ['Notifications', 'Account menu', /^Colour theme: /, 'Switch to light mode']) await expect(bar.getByRole('button', { name })).toBeVisible();

  // ── Daylight: the badge and the wash follow the time of day ──
  for (const [hour, part, hello] of [
    [8, 'morning', 'Good morning'],
    [14, 'afternoon', 'Good afternoon'],
    [18, 'evening', 'Good evening'],
    [23, 'night', 'Working late'],
  ] as const) {
    await page.evaluate((h) => localStorage.setItem('__fakeHour', String(h)), hour);
    await page.reload();
    await expect(bar).toHaveAttribute('data-daylight', part);
    await expect(bar.getByRole('img', { name: hello })).toHaveAttribute('data-header-daylight', part);
    await shot(page, `01-daylight-${part}-dark`);
  }
  await page.evaluate(() => localStorage.setItem('__fakeHour', '10'));
  await page.reload();
  await expect(bar).toHaveAttribute('data-daylight', 'morning');

  // ── Working status capsule: check in, the ring and the colour follow the status ──
  await bar.locator('[data-availability-action="check-in"]').click();
  await expect(bar.locator('[data-status-capsule="WORKING"]')).toBeVisible();
  await expect(bar.locator('[data-day-ring]')).toBeVisible();
  await expect(bar.locator('[data-availability-action="break"]')).toHaveAccessibleName('Break');
  await expect(bar.locator('[data-availability-action="check-out"]')).toHaveAccessibleName('Check out');
  await shot(page, '02-working-dark');
  await axe(page, 'header');
  await bar.locator('[data-availability-action="break"]').click();
  await expect(bar.locator('[data-status-capsule="ON_BREAK"]')).toBeVisible();
  await shot(page, '03-on-break-dark');
  await bar.locator('[data-availability-action="resume"]').click();
  await expect(bar.locator('[data-status-capsule="WORKING"]')).toBeVisible();

  // ── Light and dark in one click ──
  await bar.getByRole('button', { name: 'Switch to light mode' }).click();
  await expect(page.locator('html')).not.toHaveClass(/(^|\s)dark(\s|$)/);
  await expect(bar.getByRole('button', { name: 'Switch to dark mode' })).toBeVisible();
  await shot(page, '04-working-light');
  await axe(page, 'header');

  // ── Colour themes: every Theme Studio theme as a card; a choice paints the page and is saved ──
  await bar.getByRole('button', { name: /^Colour theme: / }).click();
  const picker = page.locator('[data-theme-picker]');
  await expect(picker.getByRole('radiogroup', { name: 'Colour theme' }).getByRole('radio')).toHaveCount(12);
  await expect(picker.getByRole('radio', { name: 'Light' })).toHaveAttribute('aria-checked', 'true');
  await shot(page, '05-theme-picker-light', false);
  await axe(page, '[data-theme-picker]');
  await picker.locator('[data-theme-option="emerald"]').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'emerald');
  await expect(bar.locator('[data-header-theme="emerald"]')).toBeVisible();
  await expect(picker.locator('[data-theme-option="emerald"]')).toHaveAttribute('aria-checked', 'true');
  await shot(page, '06-theme-emerald-light', false);
  // Dark from the picker's own switch.
  await picker.getByRole('radio', { name: 'Dark' }).click();
  await expect(page.locator('html')).toHaveClass(/(^|\s)dark(\s|$)/);
  await shot(page, '07-theme-emerald-dark', false);
  await page.keyboard.press('Escape');
  await expect
    .poll(async () => {
      const res = await page.request.get('/api/v1/me/preferences', { headers: { origin: 'http://localhost:3000' } });
      const body = (await res.json()) as { appearance?: { themeId?: string; mode?: string } };
      return `${body.appearance?.themeId}/${body.appearance?.mode}`;
    }, { timeout: 15_000 })
    .toBe('emerald/dark');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'emerald');
  await expect(bar.locator('[data-header-theme="emerald"]')).toBeVisible();

  // ── Decorative motion stops by itself: nothing in the header loops forever (idle CPU, PR #190) ──
  const endless = await page.evaluate(() =>
    document
      .getAnimations()
      .filter((a) => {
        const el = (a.effect as KeyframeEffect | null)?.target;
        return el instanceof Element && !!el.closest('header') && a.effect?.getTiming().iterations === Infinity;
      })
      .map((a) => (a as CSSAnimation).animationName ?? 'animation'),
  );
  expect(endless).toEqual([]);

  // ── No overlapping or cut-off text in light and dark, on desktop, tablet and phone ──
  for (const theme of ['signature', 'solar'] as const) {
    await page.evaluate(async (th) => {
      const headers = { origin: 'http://localhost:3000', 'content-type': 'application/json' };
      const got = await (await fetch('/api/v1/me/preferences', { headers })).json();
      await fetch('/api/v1/me/preferences/appearance', { method: 'PUT', headers, body: JSON.stringify({ ...(got.appearance ?? got), themeId: th }) });
    }, theme);
    for (const mode of ['light', 'dark'] as const) {
      await setMode(page, mode);
      for (const size of LAYOUT_SIZES) {
        await page.setViewportSize({ width: size.width, height: size.height });
        await page.goto('/app');
        await expect(bar.locator('[data-status-capsule]')).toBeVisible();
        await expectCleanLayout(page, 'header[data-header="workspace"]');
        await shot(page, `08-${theme}-${mode}-${size.name}`, size.name !== 'phone');
      }
    }
  }
});
