import { problemOf } from '@dealflow/types';
import { describe, expect, it } from 'vitest';
import { isUnsubscribeRequest, looksLikeReply, parseArf } from './dsn';
import { checkDmarc, checkSpf } from './sender-domain';

describe('Email Insights upgrade rules (2026-12-09)', () => {
  it('reads SPF and DMARC records honestly', () => {
    expect(checkSpf(['v=spf1 include:spf.protection.outlook.com -all']).state).toBe('pass');
    expect(checkSpf([]).state).toBe('fail');
    expect(checkSpf(['v=spf1 a', 'v=spf1 mx ~all']).state).toBe('fail');
    expect(checkSpf(['v=spf1 +all']).state).toBe('fail');
    expect(checkSpf(['v=spf1 include:x.test']).state).toBe('warn');
    expect(checkSpf(null).state).toBe('unknown');
    expect(checkDmarc(['v=DMARC1; p=reject; rua=mailto:d@x.test']).state).toBe('pass');
    expect(checkDmarc(['v=DMARC1; p=none']).state).toBe('warn');
    expect(checkDmarc([]).state).toBe('fail');
  });

  it('only counts a complaint from a real abuse report', () => {
    expect(parseArf('Please stop sending me spam!')).toBeNull();
    expect(parseArf('Feedback-Type: abuse\nOriginal-Rcpt-To: <x@y.test>\n\nMessage-ID: <abc@seller.test>')).toEqual({ recipients: ['x@y.test'], originalMessageId: 'abc@seller.test' });
    expect(parseArf('Feedback-Type: abuse\n\nFrom: rep@seller.test\nTo: "Pat" <pat@y.test>\n')?.recipients).toEqual(['pat@y.test']);
  });

  it('tells replies and unsubscribe requests apart', () => {
    expect(isUnsubscribeRequest('unsubscribe')).toBe(true);
    expect(isUnsubscribeRequest('Re: Unsubscribe')).toBe(true);
    expect(isUnsubscribeRequest('How do I unsubscribe from this?')).toBe(false);
    expect(looksLikeReply('RE: Panel costs')).toBe(true);
    expect(looksLikeReply('AW: Angebot')).toBe(true);
    expect(looksLikeReply('Panel costs')).toBe(false);
  });

  it('explains every way an email can fail to arrive', () => {
    expect(problemOf({ delivery: 'SENT' })).toBeNull();
    expect(problemOf({ delivery: 'HARD_BOUNCED', bounceCode: '5.1.1' })).toMatchObject({ kind: 'hard_bounce', stoppedBy: 'receiving_server' });
    expect(problemOf({ delivery: 'SOFT_BOUNCED', bounceCode: '4.2.2', bounceReason: 'Mailbox full' })!.recommendation).toMatch(/full/);
    expect(problemOf({ delivery: 'REJECTED', bounceReason: '550 5.7.1 blocked by spam policy' })!.recommendation).toMatch(/SPF, DKIM and DMARC/);
    expect(problemOf({ delivery: 'FAILED', failureReason: 'The mailbox sign-in expired' })).toMatchObject({ kind: 'failed', stoppedBy: 'sending_provider' });
    expect(problemOf({ delivery: 'SUPPRESSED' })).toMatchObject({ kind: 'suppressed', stoppedBy: 'suppression_rules' });
  });
});
