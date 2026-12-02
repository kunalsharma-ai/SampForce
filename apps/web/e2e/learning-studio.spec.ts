import { type APIRequestContext, type Browser, expect, type Page, test } from '@playwright/test';
import { signUp } from './helpers';

/*
 * The learning studio (ADR 0106) in the browser. The Super Workspace builds a module step by step: title, subject,
 * about and source; a video with timestamps, key notes and a comment; an assignment pasted as ChatGPT writes it
 * (closed and open-ended questions, no AI needed); 5 marks a question and a pass mark of 40 of 50; then sends it to
 * a manager and an executive by name. The executive watches, jumps to a timestamp, scores below 40 and is told what
 * is needed, tries again, passes and gets the animated celebration with the branded certificate.
 */

const ORIGIN = { origin: 'http://localhost:3000' };
const PREVIEW_DIR = process.env.PREVIEW_DIR;
const VIDEO = 'https://www.youtube.com/watch?v=aqz-KE-bpKQ';

test.use({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 }, deviceScaleFactor: PREVIEW_DIR ? 2 : 1 });

async function call<T = Record<string, unknown>>(req: APIRequestContext, method: 'get' | 'post' | 'put' | 'patch', path: string, data?: object): Promise<T> {
  const res = method === 'get' ? await req.get(`/api/v1${path}`) : await req[method](`/api/v1${path}`, { data: data ?? {}, headers: ORIGIN });
  expect(res.ok(), await res.text()).toBe(true);
  return res.json() as Promise<T>;
}

async function shot(page: Page, name: string, target?: string) {
  if (!PREVIEW_DIR) return;
  await page.waitForTimeout(500);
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
  await page.evaluate(() => localStorage.setItem('dealflow:preferences', JSON.stringify({ state: { theme: 'light', motion: 'off' }, version: 0 })));
  return page;
}

/** An assignment as ChatGPT writes it: eight closed questions and two open-ended ones, five marks each. */
const PASTED = `**Assignment: Handling price objections**

### Section A: Multiple choice

**Q1.** What should you do first when a buyer says "your price is too high"? (5 marks)
A) Offer a discount straight away
B) Ask what they are comparing it with
C) Defend every line of the quote
D) End the call politely
**Answer:** B

**Q2.** Which of these turns a price objection into a value conversation? (5 marks)
A) Restating the buyer's own goals and numbers
B) Reading out the feature list
C) Sending the price list again
Answer: A

**Q3.** A buyer asks for 20% off. What is the strongest reply? (5 marks)
A) "OK, let me check with my manager"
B) "What would need to be true for this price to work?"
C) "Everyone pays this price"
Answer: B

**Q4.** Which number best supports the value of a research project? (5 marks)
A) The number of slides in the report
B) The cost of a wrong launch decision
C) The size of our panel in other countries
Answer: B

### Section B: True or false

**Q5.** A discount given without asking for anything in return teaches the buyer to ask again. (5 marks)
Answer: True

**Q6.** Silence after you state the price is always a sign the buyer will say no. (5 marks)
Answer: False

### Section C: Fill in the blank

**Q7.** Before talking about price, confirm the buyer's ___ . (5 marks)
Answer: budget

**Q8.** Trading a concession for a ___ keeps the price firm. (5 marks)
Answer: commitment

### Section D: Open-ended

**Q9.** Explain, step by step, how you would answer "we can get this cheaper elsewhere". (5 marks)
Model answer: Acknowledge it, ask what is being compared, restate the buyer's goals, show the cost of the cheaper option failing.

**Q10.** Describe a time a buyer pushed back on price and what you would do differently now. (5 marks)
Model answer: A real example, what happened, what was learned and one specific change.`;

interface KeyQuestion {
  id: string;
  type: string;
  options: { id: string; text: string }[];
  correctOptionIds: string[];
  correctBoolean: boolean | null;
  blanks: string[][];
}
interface Attempt {
  id: string;
  questions: { id: string; type: string }[];
}

/** Answers from the answer key: right on every closed question, or wrong on the first `wrong` of them. */
function answersFor(key: KeyQuestion[], attempt: Attempt, wrong: number): Record<string, object> {
  const out: Record<string, object> = {};
  let misses = 0;
  for (const q of attempt.questions) {
    const k = key.find((x) => x.id === q.id)!;
    const right = k.type === 'LONG' || misses >= wrong ? true : (misses++, false);
    if (k.type === 'MCQ' || k.type === 'MULTI') out[q.id] = { optionIds: right ? k.correctOptionIds : [k.options.find((o) => !k.correctOptionIds.includes(o.id))!.id] };
    else if (k.type === 'TRUE_FALSE') out[q.id] = { value: right ? k.correctBoolean : !k.correctBoolean };
    else if (k.type === 'FILL_BLANK') out[q.id] = { blanks: k.blanks.map((b) => (right ? b[0]! : 'no idea')) };
    else out[q.id] = { text: 'I would acknowledge the concern, ask what they are comparing with, and bring it back to their goals.' };
  }
  return out;
}

test('a module is built step by step, pasted from ChatGPT, marked 40 of 50, sent by name and celebrated on a pass', async ({ page, browser }) => {
  test.setTimeout(300_000);
  const stamp = Date.now();
  await signUp(page, 'Frequent Research Studio');
  await page.evaluate(() => localStorage.setItem('dealflow:preferences', JSON.stringify({ state: { theme: 'light', motion: 'off' }, version: 0 })));
  await call(page.request, 'put', '/organization/profile', { brandName: 'Frequent Research', tagline: 'Fieldwork you can trust, worldwide', brandColors: ['#0f766e', '#f59e0b'] });
  const mw = await call<{ id: string; inviteUrl: string }>(page.request, 'post', '/workspaces', { level: 'MANAGER', name: 'UK Sales', designation: 'Sales Manager', person: { inviteEmail: `meera.${stamp}@example.com` } });
  await call(page.request, 'put', `/workspaces/${mw.id}/permissions`, { canCreateExecutives: true });
  const manager = await join(browser, mw.inviteUrl, 'Meera Kapoor');
  const ew = await call<{ inviteUrl: string }>(manager.request, 'post', '/workspaces', { level: 'EXECUTIVE', name: 'London Desk', designation: 'Sales Executive', person: { inviteEmail: `ravi.${stamp}@example.com` } });
  const exec = await join(browser, ew.inviteUrl, 'Ravi Patel');

  // ── Step 1: title, subject and about ──
  await page.goto('/app/learning/manage');
  await page.locator('[data-new-module]').first().click();
  await page.getByLabel('Title').fill('Handling price objections');
  await page.getByLabel('Subject').fill('Negotiation');
  await page.getByLabel('About').fill('How to keep the price firm by talking about the buyer’s goals, not discounts.');
  await page.getByRole('button', { name: 'Create module' }).click();
  await expect(page).toHaveURL(/\/app\/learning\/manage\/[a-z0-9]+/);
  const moduleId = page.url().split('/').pop()!.split('?')[0]!;
  await expect(page.locator('[data-module-subject]')).toHaveText('Negotiation');
  await expect(page.locator('[data-step="details"]')).toHaveAttribute('data-done', 'true');
  await page.locator('[data-step="details"]').click();
  await page.locator('#d-source').fill('Sales playbook 2026, internal training team');
  await page.locator('[data-save-details]').click();
  await expect.poll(async () => (await call<{ sourceNote: string | null }>(page.request, 'get', `/learning/modules/${moduleId}`)).sourceNote).toBe('Sales playbook 2026, internal training team');
  await shot(page, '01-step-1-details');

  // ── Step 2: a video with timestamps, key notes and a comment ──
  await page.locator('[data-next-step="lessons"]').click();
  // With no lessons yet, the video link panel is already open.
  await expect(page.locator('[data-add-lesson="video"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#lrn-video-url').fill(VIDEO);
  await page.locator('[data-inspect-video]').click();
  await expect(page.locator('[data-video-preview]')).toBeVisible();
  await page.locator('#lrn-video-title').fill('Watch: the price objection playbook');
  await page.locator('#lx-subject').fill('Price objections');
  await page.locator('#lx-source').fill('Internal training channel');
  for (const [time, title, note] of [['0:45', 'Why buyers push on price', ''], ['3:10', 'Ask what they compare with', 'The question to use'], ['1:02:05', 'Role play: the 20% ask', '']]) {
    await page.locator('[data-add-chapter]').click();
    const row = page.locator('[data-chapter-row]').last();
    await row.getByPlaceholder('0:00').fill(time!);
    await row.getByPlaceholder('What happens here').fill(title!);
    if (note) await row.getByPlaceholder('Note (optional)').fill(note);
  }
  await page.locator('#lx-notes').fill('Never discount before you ask a question\nTalk about the cost of a wrong decision\nTrade, do not give');
  await page.locator('#lx-comment').fill('Watch up to 12:00 before Thursday’s call workshop.');
  await page.locator('[data-lesson-extras]').scrollIntoViewIfNeeded();
  await shot(page, '02-step-2-video-timestamps');
  // A badly written time is caught before saving.
  await page.locator('[data-chapter-row]').first().getByPlaceholder('0:00').fill('ninety');
  await page.locator('[data-add-video]').click();
  await expect(page.getByRole('alert').filter({ hasText: 'Timestamp 1' })).toBeVisible();
  await page.locator('[data-chapter-row]').first().getByPlaceholder('0:00').fill('0:45');
  await page.locator('[data-add-video]').click();
  await expect(page.locator('[data-lesson-row="Watch: the price objection playbook"]')).toBeVisible();
  const saved = await call<{ lessonList: { subject: string; chapters: { seconds: number; title: string }[]; keyNotes: string[]; comment: string; source: string }[] }>(page.request, 'get', `/learning/modules/${moduleId}`);
  expect(saved.lessonList[0]!.chapters.map((c) => c.seconds)).toEqual([45, 190, 3725]);
  expect(saved.lessonList[0]!.keyNotes).toHaveLength(3);
  expect(saved.lessonList[0]!).toMatchObject({ subject: 'Price objections', source: 'Internal training channel' });
  await shot(page, '03-step-2-lesson-row');

  // ── Step 3: paste the assignment from ChatGPT ──
  await page.locator('[data-next-step="questions"]').click();
  await expect(page.locator('[data-paste-assignment]')).toBeVisible();
  await page.locator('[data-paste-text]').fill(PASTED);
  await expect(page.locator('[data-paste-row][data-ok="true"]')).toHaveCount(10);
  await expect(page.locator('[data-paste-summary]')).toContainText('Total: 50 marks');
  await expect(page.locator('[data-paste-summary]')).toContainText('2 open-ended');
  // AI is optional: with no AI set up, it says so and pasting keeps working.
  await page.locator('[data-ai-tidy]').click();
  await expect(page.locator('[data-ai-unavailable]')).toBeVisible();
  await shot(page, '04-step-3-paste-from-chatgpt');
  await page.locator('[data-paste-add]').click();
  await expect(page.getByRole('status').filter({ hasText: '10 questions added' })).toBeVisible();
  await expect(page.locator('[data-step="questions"]')).toHaveAttribute('data-done', 'true');

  // ── Step 4: marking, 5 marks each and a pass mark of 40 of 50 ──
  await page.locator('[data-step="marking"]').click();
  await page.locator('#mk-all').fill('5');
  await page.locator('[data-marks-all]').click();
  await expect(page.locator('[data-total-marks="50"]')).toBeVisible();
  await page.locator('[data-pass-mode="marks"]').check();
  await page.locator('[data-pass-marks]').fill('60');
  await page.locator('[data-save-marking]').click();
  await expect(page.getByRole('alert').filter({ hasText: 'between 0.5 and the total marks (50)' })).toBeVisible();
  await page.locator('[data-pass-marks]').fill('40');
  await page.locator('#mk-att').fill('3');
  await expect(page.locator('[data-scheme]')).toContainText('40 or more: passes and gets the branded certificate.');
  await expect(page.locator('[data-scheme]')).toContainText('Below 40: not passed, no certificate');
  await page.locator('[data-save-marking]').click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();
  await shot(page, '05-step-4-marking');
  const marked = await call<{ passMarks: number; totalMarks: number; maxAttempts: number }>(page.request, 'get', `/learning/modules/${moduleId}`);
  expect(marked).toMatchObject({ passMarks: 40, totalMarks: 50, maxAttempts: 3 });

  // ── Step 5: send to a manager and an executive by name; the draft is published as it is sent ──
  await page.locator('[data-next-step="assign"]').click();
  await page.locator('[data-role-filter="MANAGER"]').click();
  await expect(page.locator('[data-assignee="Ravi Patel"]')).toHaveCount(0);
  await page.locator('[data-assignee="Meera Kapoor"]').check();
  await page.locator('[data-role-filter="EXECUTIVE"]').click();
  await page.locator('[data-assignee="Ravi Patel"]').check();
  await page.locator('[data-role-filter="ALL"]').click();
  await expect(page.locator('[data-chosen]')).toContainText('Meera Kapoor');
  await expect(page.locator('[data-chosen]')).toContainText('Ravi Patel');
  await expect(page.locator('[data-assign]')).toHaveText(/Publish and send/);
  await shot(page, '06-step-5-send-to');
  await page.locator('[data-assign]').click();
  await expect(page.locator('[data-assignment-row="Ravi Patel"]')).toBeVisible();
  await expect(page.locator('[data-assignment-row="Meera Kapoor"]')).toBeVisible();
  await expect(page.locator('[data-module-status="PUBLISHED"]')).toBeVisible();

  // ── The executive learns: subject, comment, timestamps and key notes; a timestamp jumps the video ──
  await exec.goto(`/app/learning/${moduleId}`);
  await expect(exec.locator('[data-learning-player]')).toBeVisible();
  await expect(exec.locator('[data-lesson-comment]')).toContainText('Watch up to 12:00');
  await expect(exec.locator('[data-lesson-keynotes] li')).toHaveCount(3);
  await exec.locator('[data-chapter="3:10"]').click();
  await expect(exec.locator('[data-lesson-pane] iframe')).toHaveAttribute('src', /start=190/);
  await shot(exec, '07-learner-timestamps-and-notes');

  const player = await call<{ lessons: { id: string }[]; module: { passMarks: number } }>(exec.request, 'get', `/learning/modules/${moduleId}/player`);
  expect(player.module.passMarks).toBe(40);
  for (const l of player.lessons) await call(exec.request, 'put', `/learning/modules/${moduleId}/lessons/${l.id}/progress`, { done: true, seconds: 600 });
  const key = (await call<{ questionList: KeyQuestion[] }>(page.request, 'get', `/learning/modules/${moduleId}`)).questionList;

  // Attempt 1: three closed questions wrong (25 of 40), then 5 + 5 for the written ones: 35 of 50, below the pass mark.
  const a1 = await call<Attempt>(exec.request, 'post', `/learning/modules/${moduleId}/attempts`);
  await call(exec.request, 'post', `/learning/attempts/${a1.id}/submit`, { answers: answersFor(key, a1, 3) });
  const open1 = a1.questions.filter((q) => q.type === 'LONG');
  await call(page.request, 'post', `/learning/marking/${a1.id}`, { marks: open1.map((q) => ({ questionId: q.id, marks: 5 })) });
  await exec.goto(`/app/learning/${moduleId}/attempts/${a1.id}`);
  await expect(exec.locator('[data-result="failed"]')).toBeVisible();
  await expect(exec.locator('[data-pass-needed]')).toHaveText('You need 40 of 50 marks to pass and get the certificate.');
  await expect(exec.locator('[data-celebration]')).toHaveCount(0);
  await shot(exec, '08-below-pass-mark-retry');

  // Attempt 2: every closed question right (40), the written ones 4 + 3: 47 of 50. A pass, the celebration and the certificate.
  const a2 = await call<Attempt>(exec.request, 'post', `/learning/modules/${moduleId}/attempts`);
  await call(exec.request, 'post', `/learning/attempts/${a2.id}/submit`, { answers: answersFor(key, a2, 0) });
  const open2 = a2.questions.filter((q) => q.type === 'LONG');
  await call(page.request, 'post', `/learning/marking/${a2.id}`, { marks: open2.map((q, i) => ({ questionId: q.id, marks: i === 0 ? 4 : 3 })) });
  await exec.goto(`/app/learning/${moduleId}/attempts/${a2.id}`);
  const party = exec.locator('[data-celebration]');
  await expect(party).toBeVisible();
  await expect(party).toHaveAttribute('data-stage', '2');
  await expect(party.locator('[data-celebration-score]')).toContainText('47');
  await expect(party.locator('[data-certificate-art]')).toBeVisible();
  await exec.evaluate(() => document.fonts.ready);
  await shot(exec, '09-passed-celebration-certificate');
  await exec.keyboard.press('Escape');
  await expect(exec.locator('[data-result="passed"]')).toBeVisible();
  const cert = (await call<{ certificate: { id: string; score: number } | null }>(exec.request, 'get', `/learning/modules/${moduleId}/player`)).certificate;
  expect(cert?.score).toBe(94);
});
