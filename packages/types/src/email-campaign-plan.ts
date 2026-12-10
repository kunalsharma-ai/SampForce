/**
 * Email campaign delivery planner (ADR 0132). Pure: the API uses it to schedule every email before launch and the
 * browser uses the same code for the live preview, so what the person sees is what gets sent.
 *
 * Rules, applied to each email in order:
 *  1. The first email goes at the start time. Within a batch, each next email goes `emailIntervalMin` after the one
 *     before it. The first email of the next batch goes `batchIntervalMin` after the LAST email of the batch before, so
 *     batches never overlap (the "no overlap" rule shown to the person).
 *  2. A time outside the sending window or on a day that is not a sending day moves to the window's opening on the
 *     next sending day.
 *  3. When the day's limit is reached, the next email moves to the next sending day's opening; when the hour's limit is
 *     reached (any 60 minutes), it waits until the oldest email of that hour is 60 minutes old.
 * The plan keeps going from wherever an email lands, so later gaps are never shorter than the settings.
 */

export interface PlanWindow {
  /** "HH:MM", local to the campaign's time zone. */
  start: string;
  end: string;
}

export interface PlanInput {
  /** How many emails (eligible recipients). */
  count: number;
  /** size: fixed emails per batch; count: a number of batches shared out evenly; manual: the sizes given. */
  mode: 'size' | 'count' | 'manual';
  batchSize?: number;
  batchCount?: number;
  sizes?: number[];
  /** Minutes between two emails of the same batch. */
  emailIntervalMin: number;
  /** Minutes between the last email of a batch and the first of the next. */
  batchIntervalMin: number;
  /** ISO time of the first email. */
  startAt: string;
  timezone: string;
  /** Null: any time of day. */
  window: PlanWindow | null;
  /** Sending days, 0 = Sunday … 6 = Saturday. At least one. */
  days: number[];
  /** Days (YYYY-MM-DD in the campaign's zone) when nothing is sent, such as holidays. */
  skipDates?: string[];
  dailyLimit: number;
  hourlyLimit: number;
  /** YYYY-MM-DD: emails planned after this day are flagged. */
  endDate?: string | null;
}

export interface ProviderLimits {
  /** Shown in messages, e.g. "Microsoft 365". */
  name: string;
  perDay: number;
  perHour: number;
  perMinute: number;
}

/** Published sending limits of the usual providers (per mailbox). Limits are ceilings, not a promise of inbox placement. */
export const PROVIDER_LIMITS: Record<'microsoft365' | 'outlook' | 'gmail' | 'google_workspace' | 'zoho' | 'other', ProviderLimits> = {
  microsoft365: { name: 'Microsoft 365', perDay: 10_000, perHour: 1_800, perMinute: 30 },
  outlook: { name: 'Outlook.com', perDay: 300, perHour: 100, perMinute: 30 },
  gmail: { name: 'Gmail', perDay: 500, perHour: 100, perMinute: 20 },
  google_workspace: { name: 'Google Workspace', perDay: 2_000, perHour: 500, perMinute: 20 },
  zoho: { name: 'Zoho Mail', perDay: 500, perHour: 150, perMinute: 20 },
  other: { name: 'your mail server', perDay: 10_000, perHour: 2_000, perMinute: 60 },
};

export function providerLimits(provider: string | null | undefined): ProviderLimits {
  return (PROVIDER_LIMITS as Record<string, ProviderLimits>)[provider ?? 'other'] ?? PROVIDER_LIMITS.other;
}

export interface PlannedEmail {
  index: number;
  /** 1-based. */
  batch: number;
  at: string;
}

export interface PlannedBatch {
  no: number;
  size: number;
  firstAt: string | null;
  lastAt: string | null;
}

export type PlanIssueCode =
  | 'NO_RECIPIENTS'
  | 'TOO_MANY'
  | 'BAD_BATCHES'
  | 'BAD_TIMEZONE'
  | 'BAD_WINDOW'
  | 'NO_DAYS'
  | 'DAILY_OVER_PROVIDER'
  | 'HOURLY_OVER_PROVIDER'
  | 'INTERVAL_TOO_SHORT'
  | 'PAST_END_DATE'
  | 'START_IN_PAST'
  | 'SPANS_DAYS'
  | 'MOVED_INTO_WINDOW';

export interface PlanIssue {
  code: PlanIssueCode;
  /** errors stop the launch; warnings are shown. */
  level: 'error' | 'warning';
  message: string;
}

export interface Plan {
  emails: PlannedEmail[];
  batches: PlannedBatch[];
  firstAt: string | null;
  completesAt: string | null;
  /** Emails per local day, in order. */
  perDay: { date: string; count: number }[];
  issues: PlanIssue[];
  /** The rule used to keep batches apart, for the preview. */
  rule: string;
}

export const MAX_CAMPAIGN_EMAILS = 5_000;
const MIN = 60_000;
const DAY = 86_400_000;
export const BATCH_RULE =
  'Each batch starts only after the previous batch has finished: its first email goes the batch gap after the last email of the batch before. Emails outside the sending hours or days, or over the daily or hourly limit, move to the next allowed time, and everything after them moves with them.';

/** Splits `count` emails into batch sizes. */
export function batchSizes(input: Pick<PlanInput, 'count' | 'mode' | 'batchSize' | 'batchCount' | 'sizes'>): number[] | null {
  const n = input.count;
  if (n <= 0) return [];
  if (input.mode === 'manual') {
    const sizes = (input.sizes ?? []).filter((s) => Number.isInteger(s) && s > 0);
    return sizes.reduce((a, b) => a + b, 0) === n ? sizes : null;
  }
  if (input.mode === 'count') {
    const k = Math.min(Math.max(1, Math.floor(input.batchCount ?? 1)), n);
    const base = Math.floor(n / k);
    const extra = n % k;
    return Array.from({ length: k }, (_, i) => base + (i < extra ? 1 : 0));
  }
  const size = Math.max(1, Math.floor(input.batchSize ?? n));
  const out: number[] = [];
  for (let left = n; left > 0; left -= size) out.push(Math.min(size, left));
  return out;
}

/** Wall-clock parts of `at` in `tz`. */
export function zonedParts(at: Date, tz: string): { y: number; m: number; d: number; h: number; mi: number; weekday: number; date: string } {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short' }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const y = Number(get('year'));
  const m = Number(get('month'));
  const d = Number(get('day'));
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'));
  return { y, m, d, h: Number(get('hour')), mi: Number(get('minute')), weekday, date: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` };
}

/** The instant when the wall clock in `tz` shows y-m-d h:mi (the earlier one in a daylight-saving overlap; a time in the gap moves forward). */
export function zonedTime(y: number, m: number, d: number, h: number, mi: number, tz: string): Date {
  const want = Date.UTC(y, m - 1, d, h, mi);
  let guess = want;
  for (let i = 0; i < 3; i++) {
    const p = zonedParts(new Date(guess), tz);
    const shown = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi);
    if (shown === want) return new Date(guess);
    guess += want - shown;
  }
  return new Date(guess);
}

const hm = (s: string): [number, number] | null => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  return h <= 24 && mi < 60 && h * 60 + mi <= 24 * 60 ? [h, mi] : null;
};

function validZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/**
 * Works out when every email goes. `limits` are the sending account's provider ceilings; `minIntervalMin` is the
 * organisation's shortest allowed gap (Campaign Settings); `now` is for the start-in-the-past warning.
 */
export function planCampaign(input: PlanInput, limits: ProviderLimits = PROVIDER_LIMITS.other, opts: { minIntervalMin?: number; maxEmails?: number; now?: Date } = {}): Plan {
  const issues: PlanIssue[] = [];
  const err = (code: PlanIssueCode, message: string) => issues.push({ code, level: 'error', message });
  const warn = (code: PlanIssueCode, message: string) => issues.push({ code, level: 'warning', message });
  const empty = (): Plan => ({ emails: [], batches: [], firstAt: null, completesAt: null, perDay: [], issues, rule: BATCH_RULE });

  const maxEmails = opts.maxEmails ?? MAX_CAMPAIGN_EMAILS;
  if (input.count <= 0) err('NO_RECIPIENTS', 'Choose at least one person who can be emailed.');
  if (input.count > maxEmails) err('TOO_MANY', `A campaign can send to at most ${maxEmails} people. Split it into smaller campaigns.`);
  if (!validZone(input.timezone)) err('BAD_TIMEZONE', `"${input.timezone}" is not a time zone.`);
  const sizes = batchSizes(input);
  if (!sizes) err('BAD_BATCHES', `The batch sizes must add up to ${input.count}.`);
  const start = new Date(input.startAt);
  if (Number.isNaN(start.getTime())) err('BAD_BATCHES', 'Choose a start date and time.');
  const win = input.window ? { open: hm(input.window.start), close: hm(input.window.end) } : null;
  if (win && (!win.open || !win.close || win.open[0] * 60 + win.open[1] >= win.close[0] * 60 + win.close[1])) {
    err('BAD_WINDOW', 'The sending hours must start before they end, like 09:00 to 18:00.');
  }
  const days = new Set(input.days.filter((d) => d >= 0 && d <= 6));
  if (!days.size) err('NO_DAYS', 'Choose at least one sending day.');
  const minInterval = opts.minIntervalMin ?? 1;
  if (input.emailIntervalMin < minInterval) err('INTERVAL_TOO_SHORT', `Leave at least ${minInterval} minutes between emails (Campaign Settings).`);
  if (input.dailyLimit > limits.perDay) err('DAILY_OVER_PROVIDER', `${limits.name} accepts about ${limits.perDay.toLocaleString('en')} emails a day from one mailbox. Lower the daily limit to ${limits.perDay.toLocaleString('en')} or less.`);
  if (input.hourlyLimit > limits.perHour) err('HOURLY_OVER_PROVIDER', `${limits.name} accepts about ${limits.perHour.toLocaleString('en')} emails an hour from one mailbox. Lower the hourly limit.`);
  if (issues.some((i) => i.level === 'error') || !sizes) return empty();

  const skip = new Set(input.skipDates ?? []);
  const sent: number[] = [];
  const perDay = new Map<string, number>();
  const daily = Math.max(1, input.dailyLimit);
  const hourly = Math.max(1, input.hourlyLimit);
  let movedIntoWindow = false;

  /** The first allowed moment at or after t. */
  const fit = (t: number): number => {
    for (let guard = 0; guard < 2_000; guard++) {
      const p = zonedParts(new Date(t), input.timezone);
      const dayOk = days.has(p.weekday) && !skip.has(p.date) && (perDay.get(p.date) ?? 0) < daily;
      const open = win ? zonedTime(p.y, p.m, p.d, win.open![0], win.open![1], input.timezone).getTime() : null;
      const close = win ? zonedTime(p.y, p.m, p.d, win.close![0], win.close![1], input.timezone).getTime() : null;
      if (!dayOk || (close !== null && t >= close)) {
        // Next calendar day at its opening (or midnight).
        const next = zonedTime(p.y, p.m, p.d, 12, 0, input.timezone).getTime() + DAY;
        const q = zonedParts(new Date(next), input.timezone);
        t = win ? zonedTime(q.y, q.m, q.d, win.open![0], win.open![1], input.timezone).getTime() : zonedTime(q.y, q.m, q.d, 0, 0, input.timezone).getTime();
        movedIntoWindow = true;
        continue;
      }
      if (open !== null && t < open) {
        t = open;
        movedIntoWindow = true;
        continue;
      }
      // Any 60 minutes: at most `hourly` emails.
      if (sent.length >= hourly) {
        const oldest = sent[sent.length - hourly]!;
        if (t - oldest < 60 * MIN) {
          t = oldest + 60 * MIN;
          continue;
        }
      }
      return t;
    }
    return t;
  };

  const emails: PlannedEmail[] = [];
  const batches: PlannedBatch[] = [];
  let prev: number | null = null;
  let index = 0;
  sizes.forEach((size, b) => {
    const batch: PlannedBatch = { no: b + 1, size, firstAt: null, lastAt: null };
    for (let j = 0; j < size; j++) {
      const want: number = prev === null ? start.getTime() : prev + (j === 0 ? input.batchIntervalMin : input.emailIntervalMin) * MIN;
      const at = fit(want);
      sent.push(at);
      const date = zonedParts(new Date(at), input.timezone).date;
      perDay.set(date, (perDay.get(date) ?? 0) + 1);
      const iso = new Date(at).toISOString();
      emails.push({ index: index++, batch: b + 1, at: iso });
      batch.firstAt ??= iso;
      batch.lastAt = iso;
      prev = at;
    }
    batches.push(batch);
  });

  const firstAt = emails[0]?.at ?? null;
  const completesAt = emails.at(-1)?.at ?? null;
  if (opts.now && start.getTime() < opts.now.getTime() - MIN) warn('START_IN_PAST', 'The start time has passed: the first email goes as soon as the campaign is launched.');
  if (movedIntoWindow) warn('MOVED_INTO_WINDOW', 'Some emails fall outside the sending hours, days or daily limit, so they move to the next allowed time.');
  if (perDay.size > 1) warn('SPANS_DAYS', `Sending takes ${perDay.size} days.`);
  if (input.endDate && completesAt && zonedParts(new Date(completesAt), input.timezone).date > input.endDate) {
    warn('PAST_END_DATE', `The last email would go after the end date (${input.endDate}). Shorten the gaps, raise the daily limit or move the end date.`);
  }
  return { emails, batches, firstAt, completesAt, perDay: [...perDay.entries()].map(([date, count]) => ({ date, count })), issues, rule: BATCH_RULE };
}

/**
 * Whether an email may go at `at` under the plan's sending hours, days and skipped dates (the worker checks this again
 * at send time, so a campaign that fell behind never sends outside its hours).
 */
export function sendingAllowed(plan: Pick<PlanInput, 'timezone' | 'window' | 'days' | 'skipDates'>, at: Date, holidays: string[] = []): boolean {
  const p = zonedParts(at, plan.timezone);
  if (!plan.days.includes(p.weekday)) return false;
  if ((plan.skipDates ?? []).includes(p.date) || holidays.includes(p.date)) return false;
  if (!plan.window) return true;
  const open = hm(plan.window.start);
  const close = hm(plan.window.end);
  if (!open || !close) return true;
  const now = p.h * 60 + p.mi;
  return now >= open[0] * 60 + open[1] && now < close[0] * 60 + close[1];
}

/** The local calendar day (YYYY-MM-DD) of `at` in `tz`. */
export function localDay(at: Date, tz: string): string {
  return zonedParts(at, tz).date;
}
