import type { TrackedEmail } from '@dealflow/database';
import {
  FOLLOW_UP_AFTER_DAYS,
  pct,
  type EmailInsightsFilter,
  type InsightCampaignRow,
  type InsightCompanyRow,
  type InsightInterval,
  type InsightNote,
  type InsightPersonRow,
  type InsightRates,
  type InsightSubjectRow,
  type InsightTotals,
  type InsightTrendPoint,
  type EmailInsightStatus,
} from '@dealflow/types';

/*
 * Pure counting for Email Insights (ADR 0115). Every email lands in exactly one delivery bucket and, once it reached
 * someone, exactly one open bucket, so the parts always add up to the whole and nothing is counted twice.
 */

type Row = TrackedEmail;

const BOUNCED = new Set(['SOFT_BOUNCED', 'HARD_BOUNCED', 'REJECTED']);
const REACHED = new Set(['SENT', 'DELIVERED']);

export const isOpened = (r: Row) => r.openCount > 0 || r.clickCount > 0 || !!r.repliedAt;
export const isUncertainOnly = (r: Row) => !isOpened(r) && (r.uncertainOpenCount > 0 || r.uncertainClickCount > 0);
export const isBounced = (r: Row) => BOUNCED.has(r.delivery);
export const isReached = (r: Row) => REACHED.has(r.delivery);

export function emptyTotals(): InsightTotals {
  return {
    total: 0, sent: 0, pending: 0, failed: 0, suppressed: 0, delivered: 0, acceptedNoEvidence: 0, softBounced: 0, hardBounced: 0, rejected: 0,
    opened: 0, openedUncertain: 0, notOpened: 0, openUnknown: 0, clicked: 0, replied: 0, unsubscribed: 0, spamComplaints: 0, junk: 0,
    people: 0, peopleOpened: 0, peopleClicked: 0, peopleReplied: 0, peopleBounced: 0, companies: 0,
  };
}

export function totalsOf(rows: Row[]): InsightTotals {
  const t = emptyTotals();
  const people = new Map<string, { o: boolean; c: boolean; r: boolean; b: boolean }>();
  const companies = new Set<string>();
  for (const r of rows) {
    t.total++;
    switch (r.delivery) {
      case 'PENDING': t.pending++; break;
      case 'FAILED': t.failed++; break;
      case 'SUPPRESSED': t.suppressed++; break;
      case 'DELIVERED': t.delivered++; break;
      case 'SENT': t.acceptedNoEvidence++; break;
      case 'SOFT_BOUNCED': t.softBounced++; break;
      case 'HARD_BOUNCED': t.hardBounced++; break;
      case 'REJECTED': t.rejected++; break;
    }
    const opened = isOpened(r);
    if (opened) t.opened++;
    else if (isReached(r)) {
      if (isUncertainOnly(r)) t.openedUncertain++;
      else if (r.trackOpens) t.notOpened++;
      else t.openUnknown++;
    }
    const clicked = r.clickCount > 0;
    if (clicked) t.clicked++;
    if (r.repliedAt) t.replied++;
    if (r.unsubscribedAt) t.unsubscribed++;
    if (r.complainedAt) t.spamComplaints++;
    if (r.junkAt) t.junk++;
    const p = people.get(r.toAddress) ?? { o: false, c: false, r: false, b: false };
    p.o ||= opened;
    p.c ||= clicked;
    p.r ||= !!r.repliedAt;
    p.b ||= isBounced(r);
    people.set(r.toAddress, p);
    companies.add(r.companyKey);
  }
  t.sent = t.total - t.pending - t.failed - t.suppressed;
  t.people = people.size;
  for (const p of people.values()) {
    if (p.o) t.peopleOpened++;
    if (p.c) t.peopleClicked++;
    if (p.r) t.peopleReplied++;
    if (p.b) t.peopleBounced++;
  }
  t.companies = companies.size;
  return t;
}

export function ratesOf(t: InsightTotals): InsightRates {
  const s = t.sent;
  return {
    deliveredConfirmed: pct(t.delivered, s),
    notBounced: pct(s - t.softBounced - t.hardBounced - t.rejected, s),
    bounce: pct(t.softBounced + t.hardBounced, s),
    rejected: pct(t.rejected, s),
    open: pct(t.opened, s),
    click: pct(t.clicked, s),
    reply: pct(t.replied, s),
    unsubscribe: pct(t.unsubscribed, s),
    spamComplaint: pct(t.spamComplaints, s),
  };
}

// ───────────── Filters ─────────────

/** The filters that are applied after loading (the database narrows by workspace, sender and dates). */
export function matchesFilter(r: Row, f: EmailInsightsFilter, now = new Date()): boolean {
  if (f.company && r.companyKey !== f.company) return false;
  if (f.source && r.source !== f.source) return false;
  if (f.campaign && campaignKeyOf(r) !== f.campaign && !(f.campaign.startsWith('template:') && r.templateId === f.campaign.slice(9))) return false;
  if (f.status && r.status !== f.status) return false;
  if (f.open) {
    const state = isOpened(r) ? 'opened' : !isReached(r) ? 'none' : isUncertainOnly(r) ? 'uncertain' : r.trackOpens ? 'not_opened' : 'not_tracked';
    if (state !== f.open) return false;
  }
  if (f.clicked && (r.clickCount > 0) !== (f.clicked === 'yes')) return false;
  if (f.replied && !!r.repliedAt !== (f.replied === 'yes')) return false;
  if (f.bounce) {
    const ok =
      f.bounce === 'any' ? isBounced(r)
      : f.bounce === 'hard' ? r.delivery === 'HARD_BOUNCED'
      : f.bounce === 'soft' ? r.delivery === 'SOFT_BOUNCED'
      : f.bounce === 'rejected' ? r.delivery === 'REJECTED'
      : f.bounce === 'failed' ? r.delivery === 'FAILED'
      : f.bounce === 'suppressed' ? r.delivery === 'SUPPRESSED'
      : isBounced(r) || r.delivery === 'FAILED' || r.delivery === 'SUPPRESSED';
    if (!ok) return false;
  }
  if (f.delivery && r.delivery !== f.delivery) return false;
  if (f.unsubscribed && !!r.unsubscribedAt !== (f.unsubscribed === 'yes')) return false;
  if (f.spam && !!r.complainedAt !== (f.spam === 'yes')) return false;
  if (f.reply) {
    const state = replyStateOf(r, now);
    if (f.reply === 'not_replied' ? state !== 'awaiting' && state !== 'follow_up' : state !== f.reply) return false;
  }
  if (f.subject && !r.subject.toLowerCase().includes(f.subject.toLowerCase())) return false;
  if (f.q) {
    const q = f.q.toLowerCase();
    if (!(r.toAddress.includes(q) || (r.toName ?? '').toLowerCase().includes(q) || r.companyName.toLowerCase().includes(q))) return false;
  }
  return true;
}

/**
 * Reply state of one email: replied; awaiting (sent less than FOLLOW_UP_AFTER_DAYS ago); follow_up (older, reached the
 * recipient, no reply). Null for emails that never left or did not arrive (nobody can reply to those).
 */
export function replyStateOf(r: Row, now = new Date()): 'replied' | 'awaiting' | 'follow_up' | null {
  if (r.repliedAt) return 'replied';
  if (!isReached(r)) return null;
  const at = (r.sentAt ?? r.queuedAt).getTime();
  return now.getTime() - at < FOLLOW_UP_AFTER_DAYS * 86_400_000 ? 'awaiting' : 'follow_up';
}

export function campaignKeyOf(r: Pick<Row, 'campaignId' | 'emailCampaignId' | 'sequenceId' | 'templateId'>): string {
  // An email campaign in batches first: several of them can share one marketing campaign.
  if (r.emailCampaignId) return `campaign:${r.emailCampaignId}`;
  if (r.campaignId) return `campaign:${r.campaignId}`;
  if (r.sequenceId) return `sequence:${r.sequenceId}`;
  if (r.templateId) return `template:${r.templateId}`;
  return 'single';
}

// ───────────── Groupings ─────────────

/** Start of the bucket holding `at`, as YYYY-MM-DD in the viewer's time zone (tz = minutes east of UTC). */
export function bucketOf(at: Date, interval: InsightInterval, tz: number): string {
  const local = new Date(at.getTime() + tz * 60_000);
  if (interval === 'month') return `${local.getUTCFullYear()}-${String(local.getUTCMonth() + 1).padStart(2, '0')}-01`;
  if (interval === 'week') {
    const dow = (local.getUTCDay() + 6) % 7; // Monday first
    local.setUTCDate(local.getUTCDate() - dow);
  }
  return local.toISOString().slice(0, 10);
}

export function trendOf(rows: Row[], interval: InsightInterval, tz: number, range: { from: Date; to: Date }): InsightTrendPoint[] {
  const points = new Map<string, InsightTrendPoint>();
  // Every bucket in the range, so quiet days show as zero rather than disappearing.
  const step = interval === 'day' ? 1 : interval === 'week' ? 7 : 28;
  for (let d = range.from.getTime(); d < range.to.getTime() && points.size < 400; d += step * 86_400_000) {
    const key = bucketOf(new Date(d), interval, tz);
    if (!points.has(key)) points.set(key, emptyPoint(key));
  }
  for (const r of rows) {
    if (r.delivery === 'PENDING' || r.delivery === 'SUPPRESSED') continue;
    const key = bucketOf(r.sentAt ?? r.queuedAt, interval, tz);
    const p = points.get(key) ?? emptyPoint(key);
    points.set(key, p);
    // Failures never left, so they are counted on their own line and not as sent.
    if (r.delivery === 'FAILED') {
      p.failed++;
      continue;
    }
    p.sent++;
    if (r.delivery === 'DELIVERED') p.delivered++;
    if (isBounced(r)) p.bounced++;
    if (r.delivery === 'HARD_BOUNCED') p.hardBounced++;
    if (r.delivery === 'SOFT_BOUNCED') p.softBounced++;
    if (r.delivery === 'REJECTED') p.rejected++;
    if (isOpened(r)) p.opened++;
    if (r.clickCount > 0) p.clicked++;
    if (r.repliedAt) p.replied++;
    points.set(key, p);
  }
  return [...points.values()].sort((a, b) => a.date.localeCompare(b.date));
}

const emptyPoint = (date: string): InsightTrendPoint => ({ date, sent: 0, delivered: 0, bounced: 0, hardBounced: 0, softBounced: 0, rejected: 0, failed: 0, opened: 0, clicked: 0, replied: 0 });

function groupBy<K>(rows: Row[], key: (r: Row) => K): Map<K, Row[]> {
  const m = new Map<K, Row[]>();
  for (const r of rows) {
    const k = key(r);
    const list = m.get(k);
    if (list) list.push(r);
    else m.set(k, [r]);
  }
  return m;
}

const latest = (rows: Row[]) => rows.reduce((a, b) => ((b.sentAt ?? b.queuedAt) > (a.sentAt ?? a.queuedAt) ? b : a));
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

export function companiesOf(rows: Row[]): InsightCompanyRow[] {
  return [...groupBy(rows, (r) => r.companyKey).entries()].map(([key, list]) => {
    const last = latest(list);
    const totals = totalsOf(list);
    return {
      key,
      companyId: last.companyId,
      name: last.companyName,
      domain: key.startsWith('domain:') ? key.slice(7) : mostCommon(list.map((r) => r.toDomain)),
      inCrm: !!last.companyId,
      totals,
      rates: ratesOf(totals),
      lastSentAt: iso(last.sentAt ?? last.queuedAt),
    };
  });
}

export function campaignsOf(rows: Row[]): InsightCampaignRow[] {
  return [...groupBy(rows, campaignKeyOf).entries()].map(([key, list]) => {
    const last = latest(list);
    const first = list.reduce((a, b) => ((b.sentAt ?? b.queuedAt) < (a.sentAt ?? a.queuedAt) ? b : a));
    const kind = key.split(':')[0] as InsightCampaignRow['kind'];
    const name = kind === 'campaign' ? (last.campaignName ?? 'Campaign') : kind === 'sequence' ? (last.sequenceName ?? 'Sequence') : kind === 'template' ? (last.templateName ?? 'Template') : 'One-off emails';
    const totals = totalsOf(list);
    return { key, kind, name, firstSentAt: iso(first.sentAt ?? first.queuedAt), lastSentAt: iso(last.sentAt ?? last.queuedAt), totals, rates: ratesOf(totals) };
  });
}

export function subjectsOf(rows: Row[]): InsightSubjectRow[] {
  return [...groupBy(rows, (r) => normaliseSubject(r.subject)).entries()].map(([, list]) => {
    const t = totalsOf(list);
    return { subject: latest(list).subject, sent: t.sent, openRate: pct(t.opened, t.sent), replyRate: pct(t.replied, t.sent) };
  });
}

export function peopleOf(rows: Row[], status: (r: Row) => EmailInsightStatus): InsightPersonRow[] {
  return [...groupBy(rows, (r) => r.toAddress).entries()].map(([address, list]) => {
    const last = latest(list);
    const opens = list.filter((r) => r.lastOpenedAt).map((r) => r.lastOpenedAt!.getTime());
    return {
      address,
      name: last.toName,
      designation: last.designation,
      contactId: last.contactId,
      leadId: last.leadId,
      emails: list.length,
      opened: list.filter(isOpened).length,
      clicked: list.filter((r) => r.clickCount > 0).length,
      replied: list.filter((r) => r.repliedAt).length,
      bounced: list.filter(isBounced).length,
      totalOpens: list.reduce((n, r) => n + r.openCount, 0),
      lastSentAt: iso(last.sentAt ?? last.queuedAt),
      lastOpenedAt: opens.length ? new Date(Math.max(...opens)).toISOString() : null,
      latestStatus: status(last),
    };
  });
}

const normaliseSubject = (s: string) => s.replace(/^((re|fwd?|aw|wg)\s*:\s*)+/i, '').trim().toLowerCase();

function mostCommon(values: string[]): string | null {
  const m = new Map<string, number>();
  for (const v of values) m.set(v, (m.get(v) ?? 0) + 1);
  let best: string | null = null;
  let n = 0;
  for (const [v, c] of m) if (c > n) [best, n] = [v, c];
  return best;
}

// ───────────── Rule-based notes (no AI) ─────────────

const MIN_COMPANY = 5;
const MIN_SUBJECT = 10;
const MIN_CAMPAIGN = 20;

export function notesOf(rows: Row[], companies: InsightCompanyRow[], campaigns: InsightCampaignRow[], subjects: InsightSubjectRow[]): InsightNote[] {
  const notes: InsightNote[] = [];
  const all = totalsOf(rows);
  if (all.sent === 0) return notes;
  const enc = encodeURIComponent;

  const sized = companies.filter((c) => c.totals.sent >= MIN_COMPANY);
  const bestOpen = [...sized].sort((a, b) => b.rates.open - a.rates.open)[0];
  if (bestOpen && bestOpen.rates.open > 0) {
    notes.push({ key: 'best_company', tone: 'good', title: `${bestOpen.name} opens the most`, detail: `${bestOpen.rates.open}% of ${bestOpen.totals.sent} emails opened, against ${ratesOf(all).open}% overall.`, link: `?tab=companies&company=${enc(bestOpen.key)}` });
  }
  const cold = sized.filter((c) => c.totals.opened === 0 && c.totals.replied === 0 && c.totals.sent >= 10).sort((a, b) => b.totals.sent - a.totals.sent)[0];
  if (cold) {
    notes.push({ key: 'cold_company', tone: 'warning', title: `No engagement from ${cold.name}`, detail: `${cold.totals.sent} emails, no opens or replies recorded. Try a different contact, subject or channel.`, link: `?tab=companies&company=${enc(cold.key)}` });
  }
  const bouncy = sized.filter((c) => c.rates.bounce + c.rates.rejected >= 20).sort((a, b) => b.rates.bounce + b.rates.rejected - (a.rates.bounce + a.rates.rejected))[0];
  if (bouncy) {
    notes.push({ key: 'bouncy_company', tone: 'bad', title: `High bounce rate at ${bouncy.name}`, detail: `${Math.round(bouncy.rates.bounce + bouncy.rates.rejected)}% bounced or were rejected. Check these addresses in the Email Verifier before sending again.`, link: `?tab=emails&company=${enc(bouncy.key)}&bounce=any` });
  }

  const subj = subjects.filter((s) => s.sent >= MIN_SUBJECT).sort((a, b) => b.openRate - a.openRate);
  if (subj.length >= 2 && subj[0]!.openRate > subj[subj.length - 1]!.openRate) {
    const top = subj[0]!;
    const low = subj[subj.length - 1]!;
    notes.push({ key: 'subjects', tone: 'info', title: 'Subject lines compared', detail: `“${top.subject}” is opened ${top.openRate}% of the time; “${low.subject}” only ${low.openRate}%.`, link: `?tab=emails&subject=${enc(top.subject)}` });
  }

  const camp = campaigns.filter((c) => c.totals.sent >= MIN_CAMPAIGN);
  const bestReply = [...camp].sort((a, b) => b.rates.reply - a.rates.reply)[0];
  if (bestReply && bestReply.rates.reply > 0) {
    notes.push({ key: 'best_campaign', tone: 'good', title: `${bestReply.name} gets the most replies`, detail: `${bestReply.rates.reply}% reply rate over ${bestReply.totals.sent} emails.`, link: `?tab=campaigns&campaign=${enc(bestReply.key)}` });
  }
  const avgReply = ratesOf(all).reply;
  const weak = camp.filter((c) => c !== bestReply && avgReply > 0 && c.rates.reply < avgReply / 2).sort((a, b) => a.rates.reply - b.rates.reply)[0];
  if (weak) {
    notes.push({ key: 'weak_campaign', tone: 'warning', title: `${weak.name} needs work`, detail: `${weak.rates.reply}% reply rate, under half the ${avgReply}% average. Test a new subject or opening line.`, link: `?tab=campaigns&campaign=${enc(weak.key)}` });
  }

  const byPerson = new Map<string, Row[]>();
  for (const r of rows) byPerson.set(r.toAddress, [...(byPerson.get(r.toAddress) ?? []), r]);
  let warm = 0;
  let neverOpened = 0;
  for (const list of byPerson.values()) {
    const opens = list.reduce((n, r) => n + r.openCount, 0);
    if (opens >= 3 && !list.some((r) => r.repliedAt)) warm++;
    if (list.length >= 2 && list.every((r) => r.trackOpens && isReached(r) && !isOpened(r) && !isUncertainOnly(r))) neverOpened++;
  }
  if (warm) notes.push({ key: 'warm', tone: 'good', title: `${warm} ${warm === 1 ? 'person has' : 'people have'} opened 3+ times without replying`, detail: 'They are reading. A short personal follow-up or a call may land well.', link: '?tab=emails&open=opened&replied=no&sort=opens_desc' });
  if (neverOpened) notes.push({ key: 'never_opened', tone: 'warning', title: `${neverOpened} ${neverOpened === 1 ? 'person has' : 'people have'} not opened any of 2+ emails`, detail: 'Images may be blocked, but it is worth trying another address, subject or channel.', link: '?tab=emails&open=not_opened' });

  const uncertain = rows.filter(isUncertainOnly).length;
  if (uncertain >= 5 && uncertain / Math.max(1, all.sent) >= 0.15) {
    notes.push({ key: 'uncertain', tone: 'info', title: `${uncertain} opens are uncertain`, detail: 'Apple Mail Privacy Protection and company security scanners open emails automatically. They are shown apart and not counted as opened.', link: '?tab=emails&open=uncertain' });
  }
  if (all.openUnknown / Math.max(1, all.sent) >= 0.3) {
    notes.push({ key: 'untracked', tone: 'info', title: 'Opens are not tracked for many emails', detail: `${all.openUnknown} emails went without the open image (tracking switched off), so their opens cannot be known.`, link: '?tab=emails&open=not_tracked' });
  }
  return notes;
}
