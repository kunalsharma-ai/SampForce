import { writeFileSync } from 'node:fs';
import { type APIRequestContext, type Browser, expect, type Page, test } from '@playwright/test';
import { signUp } from './helpers';

/*
 * Certificate templates (ADR 0127), in the browser:
 *  - a certificate whose course was later taken off the person still shows in their certificates (the regression);
 *  - the design saved in the settings is the first template; the twelve designs are offered in the brand;
 *  - a template is made with its own title, type, wording, signatory and a signature drawn on the pad, for managers;
 *  - a manager passes a course and gets that template, with the signature, on screen and in the PDF;
 *  - a certificate is given by hand to an executive, then edited (type and name) by the Super Workspace.
 */

const ORIGIN = { origin: 'http://localhost:3000' };
const PREVIEW_DIR = process.env.PREVIEW_DIR;

test.use({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 }, deviceScaleFactor: PREVIEW_DIR ? 2 : 1 });

async function call<T = Record<string, unknown>>(req: APIRequestContext, method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string, data?: object): Promise<T> {
  const res = method === 'get' ? await req.get(`/api/v1${path}`) : await req[method](`/api/v1${path}`, { data: data ?? {}, headers: ORIGIN });
  expect(res.ok(), await res.text()).toBe(true);
  return (res.status() === 204 ? undefined : res.json()) as Promise<T>;
}

async function shot(page: Page, name: string, target?: string) {
  if (!PREVIEW_DIR) return;
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(700);
  if (target) await page.locator(target).first().screenshot({ path: `${PREVIEW_DIR}/${name}.png` });
  else await page.screenshot({ path: `${PREVIEW_DIR}/${name}.png` });
}

async function join(browser: Browser, inviteUrl: string, name: string): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: PREVIEW_DIR ? 2 : 1, reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  const token = inviteUrl.split('/invite/')[1]!;
  const res = await page.request.post('/api/v1/auth/invitations/accept', { data: { token, name, password: 'a-long-password-1' }, headers: ORIGIN });
  expect(res.ok(), await res.text()).toBe(true);
  await page.goto('/app');
  return page;
}

const LOGO = `<svg xmlns="http://www.w3.org/2000/svg" width="520" height="140" viewBox="0 0 520 140">
  <rect x="6" y="10" width="120" height="120" rx="28" fill="#7c3aed"/>
  <path d="M40 100 V40 H92 M40 70 H80" stroke="#ffffff" stroke-width="14" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
  <text x="150" y="78" font-family="DejaVu Sans, sans-serif" font-size="46" font-weight="700" fill="#1e1b4b">Sampledge</text>
  <text x="152" y="116" font-family="DejaVu Sans, sans-serif" font-size="27" letter-spacing="7" fill="#7c3aed">RESEARCH</text>
</svg>`;

/** A published course with one question; returns its id. */
async function course(req: APIRequestContext, title: string, extra: object = {}): Promise<string> {
  const m = await call<{ id: string }>(req, 'post', '/learning/modules', { title, ...extra });
  await call(req, 'post', `/learning/modules/${m.id}/lessons`, { title: 'Read: the essentials', kind: 'TEXT', body: 'Ask what the buyer compares the price with before you talk about a discount. '.repeat(6) });
  await call(req, 'post', `/learning/modules/${m.id}/questions/import`, {
    questions: [{ type: 'MCQ', text: 'What comes first when a buyer says it costs too much?', options: [{ id: 'a', text: 'A discount' }, { id: 'b', text: 'A question' }], correctOptionIds: ['b'], marks: 5 }],
  });
  await call(req, 'post', `/learning/modules/${m.id}/publish`);
  return m.id;
}

async function pass(req: APIRequestContext, moduleId: string) {
  const player = await call<{ lessons: { id: string }[] }>(req, 'get', `/learning/modules/${moduleId}/player`);
  for (const l of player.lessons) await call(req, 'put', `/learning/modules/${moduleId}/lessons/${l.id}/progress`, { done: true, seconds: 120 });
  const attempt = await call<{ id: string; questions: { id: string; options: { id: string; text: string }[] }[] }>(req, 'post', `/learning/modules/${moduleId}/attempts`);
  const q = attempt.questions[0]!;
  const out = await call<{ passed: boolean }>(req, 'post', `/learning/attempts/${attempt.id}/submit`, { answers: { [q.id]: { optionIds: [q.options.find((o) => o.text === 'A question')!.id] } } });
  expect(out.passed).toBe(true);
}

test('certificate templates: kept certificates, designs, a signed template for managers, giving and editing certificates', async ({ page, browser }) => {
  test.setTimeout(300_000);
  const stamp = Date.now();
  await signUp(page, 'Sampledge Research');
  await page.evaluate(() => localStorage.setItem('dealflow:preferences', JSON.stringify({ state: { theme: 'light', motion: 'off' }, version: 0 })));
  await call(page.request, 'put', '/organization/profile', { brandName: 'Sampledge Research', tagline: 'Insight that moves markets', brandColors: ['#7c3aed', '#db2777'] });
  const logo = await page.request.put('/api/v1/organization/logo', { data: Buffer.from(LOGO), headers: { ...ORIGIN, 'content-type': 'image/svg+xml' } });
  expect(logo.ok(), await logo.text()).toBe(true);
  // The certificate design saved before templates existed.
  await call(page.request, 'put', '/learning/settings', { template: 'CLASSIC', signatoryName: 'Kunal Sharma', signatoryTitle: 'Founder & CEO' });

  const mw = await call<{ id: string; inviteUrl: string }>(page.request, 'post', '/workspaces', { level: 'MANAGER', name: 'Meera team', designation: 'Sales Manager', person: { inviteEmail: `mgr.${stamp}@example.com` } });
  const manager = await join(browser, mw.inviteUrl, 'Meera Kapoor');
  const ew = await call<{ inviteUrl: string }>(page.request, 'post', '/workspaces', { level: 'EXECUTIVE', name: 'Ravi desk', designation: 'Account Executive', person: { inviteEmail: `exec.${stamp}@example.com` } });
  const exec = await join(browser, ew.inviteUrl, 'Ravi Patel');
  const people = await call<{ id: string; name: string }[]>(page.request, 'get', '/learning/assignees');
  const idOf = (name: string) => people.find((p) => p.name === name)!.id;

  // 1. Ravi earns a certificate; the course is then taken off him. The certificate stays in his certificates.
  const first = await course(page.request, 'Research ethics essentials');
  await call(page.request, 'post', `/learning/modules/${first}/assign`, { userIds: [idOf('Ravi Patel')] });
  await pass(exec.request, first);
  const rows = await call<{ id: string; user: { name: string } }[]>(page.request, 'get', `/learning/modules/${first}/assignments`);
  await call(page.request, 'delete', `/learning/assignments/${rows.find((r) => r.user.name === 'Ravi Patel')!.id}`);
  await exec.goto('/app/learning/certificates');
  const tile = exec.locator('[data-certificate]');
  await expect(tile).toHaveCount(1);
  await expect(tile).toContainText('Research ethics essentials');
  await shot(exec, '01-kept-certificate-after-course-removed');

  // 2. The templates page: the saved design is the first template; twelve designs in the brand.
  await page.goto('/app/learning/certificates');
  await page.locator('[data-templates-link]').click();
  await expect(page).toHaveURL(/\/app\/learning\/certificates\/templates/);
  const saved = page.locator('[data-template-card="Saved certificate design"]');
  await expect(saved).toBeVisible();
  await expect(saved.locator('[data-default-badge]')).toBeVisible();
  await expect(saved.locator('text', { hasText: 'Kunal Sharma' }).first()).toBeAttached();
  await expect(page.locator('[data-gallery-design]')).toHaveCount(12);
  await shot(page, '02-templates-page');
  await page.locator('[data-design-gallery]').scrollIntoViewIfNeeded();
  await shot(page, '03-design-gallery', '[data-design-gallery]');

  // 3. A template for managers from the Royal design, with its own words and a signature drawn on the pad.
  await page.locator('[data-gallery-design="ROYAL"]').click();
  const editor = page.locator('[data-template-editor]');
  await expect(editor).toBeVisible();
  await editor.getByLabel('Template name').fill('Managers: sales excellence');
  await editor.getByLabel('Certificate type', { exact: true }).fill('');
  await editor.locator('[data-type-chip="of Excellence"]').click();
  await editor.getByLabel('Line above the name').fill('Awarded with pride to');
  await editor.getByLabel('Subject line (above the course name)').fill('for leading the team through');
  await editor.getByLabel('Signed by', { exact: true }).fill('Kunal Sharma');
  await editor.getByLabel('Their title').fill('Founder & CEO');
  const pad = editor.locator('[data-signature-pad]');
  await pad.scrollIntoViewIfNeeded();
  const box = (await pad.boundingBox())!;
  await page.mouse.move(box.x + 30, box.y + box.height * 0.7);
  await page.mouse.down();
  for (let i = 1; i <= 40; i++) await page.mouse.move(box.x + 30 + i * 9, box.y + box.height * (0.5 + 0.25 * Math.sin(i / 3)), { steps: 2 });
  await page.mouse.up();
  await shot(page, '04-drawing-the-signature', '[role="dialog"]');
  await editor.locator('[data-use-signature]').click();
  await expect(editor.locator('[data-signature-preview]')).toBeVisible();
  await editor.getByLabel('For', { exact: true }).selectOption('MANAGERS');
  await editor.locator('[data-template-default]').check();
  const preview = editor.locator('[data-template-preview] [data-certificate-art]');
  await expect(preview).toHaveAttribute('data-certificate-art', 'ROYAL');
  await expect(preview.locator('text', { hasText: 'OF EXCELLENCE' })).toBeVisible();
  await expect(preview.locator('[data-signature]')).toBeAttached();
  await shot(page, '05-template-editor', '[role="dialog"]');
  await editor.locator('[data-save-template]').click();
  await expect(editor).toBeHidden();
  const card = page.locator('[data-template-card="Managers: sales excellence"]');
  await expect(card).toContainText('Managers');
  await expect(card.locator('[data-default-badge]')).toBeVisible();
  await shot(page, '06-templates-with-managers-default');

  // 4. Meera (a manager) passes a course and gets the managers' template, signature included, on screen and in the PDF.
  const second = await course(page.request, 'Coaching a research sales team');
  await call(page.request, 'post', `/learning/modules/${second}/assign`, { userIds: [idOf('Meera Kapoor'), idOf('Ravi Patel')] });
  await pass(manager.request, second);
  await manager.goto('/app/learning/certificates');
  await manager.locator('[data-certificate]').first().click();
  const art = manager.getByRole('dialog').locator('[data-certificate-art]');
  await expect(art).toHaveAttribute('data-certificate-art', 'ROYAL');
  await expect(art.locator('text', { hasText: 'Awarded with pride to' })).toBeVisible();
  await expect(art.locator('text', { hasText: 'Meera Kapoor' })).toBeVisible();
  await expect(art.locator('[data-signature]')).toBeAttached();
  await expect.poll(() => art.locator('[data-signature]').evaluate((el) => (el as SVGImageElement).getBBox().width)).toBeGreaterThan(20);
  await shot(manager, '07-manager-certificate', '[role="dialog"]');
  const certId = (await call<{ certificates: { id: string; moduleTitle: string }[] }>(manager.request, 'get', '/learning/me')).certificates.find((c) => c.moduleTitle === 'Coaching a research sales team')!.id;
  const pdf = await manager.request.get(`/api/v1/learning/certificates/${certId}/pdf`);
  expect(pdf.headers()['content-type']).toContain('application/pdf');
  const body = await pdf.body();
  // Logo, QR code and signature.
  expect((body.toString('latin1').match(/\/Subtype \/Image/g) ?? []).length).toBeGreaterThanOrEqual(3);
  if (PREVIEW_DIR) writeFileSync(`${PREVIEW_DIR}/07-manager-certificate.pdf`, body);

  // 5. A course that awards no certificate: Ravi passes it, and the Super Workspace gives him one by hand.
  const third = await course(page.request, 'Client etiquette refresher', { certificate: false });
  await call(page.request, 'post', `/learning/modules/${third}/assign`, { userIds: [idOf('Ravi Patel')] });
  await pass(exec.request, third);
  await page.goto('/app/learning/certificates');
  await page.locator('[data-give-certificate]').click();
  const award = page.locator('[data-award-dialog]');
  await award.locator('[data-candidate="Ravi Patel"]').filter({ hasText: 'Client etiquette refresher' }).click();
  await award.getByLabel('Template', { exact: true }).selectOption({ label: 'Saved certificate design · Classic' });
  await shot(page, '08-give-a-certificate', '[data-award-dialog]');
  await award.locator('[data-award]').click();
  const opened = page.getByRole('dialog').locator('[data-certificate-art]');
  await expect(opened.locator('text', { hasText: 'Ravi Patel' })).toBeVisible();
  await expect(opened.locator('text', { hasText: 'Client etiquette refresher' })).toBeVisible();

  // 6. ... and edits it: another design, certificate type and the name on it.
  await page.locator('[data-edit-certificate]').click();
  const form = page.locator('[data-edit-certificate-form]');
  await form.getByLabel('Design', { exact: true }).selectOption('PRESTIGE');
  await form.getByLabel('Certificate type', { exact: true }).fill('of Merit');
  await form.getByLabel('Name on the certificate').fill('Ravi K. Patel');
  await shot(page, '09-edit-certificate', '[role="dialog"]');
  await form.locator('[data-save-certificate]').click();
  await expect(form).toBeHidden();
  await expect(opened).toHaveAttribute('data-certificate-art', 'PRESTIGE');
  await expect(opened.locator('text', { hasText: 'OF MERIT' })).toBeVisible();
  await expect(opened.locator('text', { hasText: 'Ravi K. Patel' })).toBeVisible();
  await shot(page, '10-edited-certificate', '[role="dialog"]');

  // Ravi sees both of his certificates: the one whose course was taken off him and the edited one.
  await exec.goto('/app/learning/certificates');
  await expect(exec.locator('[data-certificate]')).toHaveCount(2);
  await shot(exec, '11-executive-certificates');

  // A course can name its own template in the builder's marking step.
  await page.goto(`/app/learning/manage/${second}?step=marking`);
  await expect(page.locator('[data-module-template] [data-template-select]')).toBeVisible();
});
