import { describe, expect, it } from 'vitest';
import { emailInsightStatus } from '@dealflow/types';
import { classifyHit } from './classify';
import { isAutoReply, looksLikeDsn, parseDsn } from './dsn';

const sentAt = new Date('2026-12-01T10:00:00Z');
const later = new Date('2026-12-01T10:05:00Z');

describe('open and click classification (ADR 0115)', () => {
  it('takes a desktop or phone mail app as a person, and Gmail’s image proxy as a real open', () => {
    expect(classifyHit({ kind: 'open', userAgent: 'Microsoft Office/16.0 (Windows NT 10.0; Microsoft Outlook 16.0.17928)', sentAt, now: later })).toMatchObject({ certainty: 'likely' });
    expect(classifyHit({ kind: 'open', userAgent: 'Mozilla/5.0 (Windows NT 5.1; rv:11.0) Gecko Firefox/11.0 (via ggpht.com GoogleImageProxy)', sentAt, now: later })).toMatchObject({ certainty: 'likely', proxy: 'gmail' });
  });

  it('marks Apple Mail Privacy Protection, scanners, empty agents, HEAD and prefetch requests uncertain', () => {
    expect(classifyHit({ kind: 'open', userAgent: 'Mozilla/5.0', sentAt, now: later }).reason).toBe('apple_privacy');
    expect(classifyHit({ kind: 'click', userAgent: 'Barracuda Sentinel (EE)', sentAt, now: later }).reason).toBe('scanner');
    expect(classifyHit({ kind: 'open', userAgent: '', sentAt, now: later }).reason).toBe('no_agent');
    expect(classifyHit({ kind: 'click', userAgent: 'Mozilla/5.0 (X11) Chrome/120', method: 'HEAD', sentAt, now: later }).reason).toBe('scanner');
    expect(classifyHit({ kind: 'open', userAgent: 'Mozilla/5.0 (X11) Chrome/120', purpose: 'prefetch', sentAt, now: later }).reason).toBe('prefetch');
  });

  it('marks hits seconds after sending, and two links clicked at once, uncertain', () => {
    expect(classifyHit({ kind: 'open', userAgent: 'Mozilla/5.0 (X11) Chrome/120', sentAt, now: new Date(sentAt.getTime() + 2000) }).reason).toBe('too_soon');
    expect(classifyHit({ kind: 'click', userAgent: 'Mozilla/5.0 (X11) Chrome/120', sentAt, now: later, lastClickAt: new Date(later.getTime() - 500), lastClickUrl: 'https://a.test', url: 'https://b.test' }).reason).toBe('burst');
    // The same link twice is a person clicking again.
    expect(classifyHit({ kind: 'click', userAgent: 'Mozilla/5.0 (X11) Chrome/120', sentAt, now: later, lastClickAt: new Date(later.getTime() - 500), lastClickUrl: 'https://a.test', url: 'https://a.test' }).certainty).toBe('likely');
  });
});

describe('delivery reports (ADR 0115)', () => {
  it('reads RFC 3464 reports: hard bounce, soft bounce, rejection, delay and success', () => {
    const hard = parseDsn('Final-Recipient: rfc822; gone@x.test\nAction: failed\nStatus: 5.1.1\nDiagnostic-Code: smtp; 550 5.1.1 <gone@x.test>: Recipient address rejected: User unknown\nMessage-ID: <abc@seller.test>');
    expect(hard).toMatchObject({ kind: 'hard_bounce', recipients: ['gone@x.test'], code: '5.1.1', originalMessageId: 'abc@seller.test' });
    expect(parseDsn('Final-Recipient: rfc822; full@x.test\nAction: failed\nStatus: 5.2.2\nDiagnostic-Code: smtp; 552 Mailbox full').kind).toBe('soft_bounce');
    expect(parseDsn('Final-Recipient: rfc822; a@x.test\nAction: failed\nStatus: 5.7.1\nDiagnostic-Code: smtp; 550 5.7.1 Message rejected as spam').kind).toBe('rejected');
    expect(parseDsn('Final-Recipient: rfc822; a@x.test\nAction: delayed\nStatus: 4.4.7', 'Delivery Status Notification (Delay)').kind).toBe('delayed');
    expect(parseDsn('Final-Recipient: rfc822; a@x.test\nAction: delivered\nStatus: 2.0.0', 'Delivered: Hello').kind).toBe('delivered');
  });

  it('reads human-readable reports from Gmail and Microsoft 365', () => {
    expect(parseDsn("Your message wasn't delivered to ben@gone.test because the address couldn't be found, or is unable to receive mail.")).toMatchObject({ kind: 'hard_bounce', recipients: ['ben@gone.test'] });
    const ms = parseDsn("Your message to sam@corp.test couldn't be delivered.\nsam wasn't found at corp.test.\nRemote Server returned '550 5.1.10 RESOLVER.ADR.RecipientNotFound; Recipient not found by SMTP address lookup'");
    expect(ms).toMatchObject({ kind: 'hard_bounce', recipients: ['sam@corp.test'] });
    expect(looksLikeDsn('postmaster@corp.test', 'Undeliverable: Hello')).toBe(true);
    expect(looksLikeDsn('anna@acme.test', 'Re: Hello')).toBe(false);
  });

  it('tells out-of-office replies from real ones', () => {
    expect(isAutoReply('Automatic reply: Panel costs')).toBe(true);
    expect(isAutoReply('Out of Office: back Monday')).toBe(true);
    expect(isAutoReply('Re: Panel costs')).toBe(false);
  });
});

describe('headline status (ADR 0115)', () => {
  const base = { delivery: 'SENT' as const, trackOpens: true, openCount: 0, clickCount: 0, repliedAt: null, unsubscribedAt: null, complainedAt: null };
  it('never calls an accepted email delivered, and puts the furthest step on top', () => {
    expect(emailInsightStatus(base)).toBe('not_opened');
    expect(emailInsightStatus({ ...base, trackOpens: false })).toBe('sent');
    expect(emailInsightStatus({ ...base, delivery: 'DELIVERED' })).toBe('delivered');
    expect(emailInsightStatus({ ...base, openCount: 1 })).toBe('opened');
    expect(emailInsightStatus({ ...base, openCount: 1, clickCount: 1 })).toBe('clicked');
    expect(emailInsightStatus({ ...base, clickCount: 1, repliedAt: new Date() })).toBe('replied');
    expect(emailInsightStatus({ ...base, repliedAt: new Date(), complainedAt: new Date() })).toBe('spam_complaint');
    expect(emailInsightStatus({ ...base, delivery: 'HARD_BOUNCED' })).toBe('hard_bounced');
  });
});
