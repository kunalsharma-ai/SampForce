import { describe, expect, it } from 'vitest';
import { checkPostalCode, postalLabel } from './postal-codes';

describe('checkPostalCode', () => {
  it('checks the formats Kunal named', () => {
    expect(checkPostalCode('IN', '110 001')).toEqual({ ok: true, value: '110001' });
    expect(checkPostalCode('IN', '011001')).toMatchObject({ ok: false, reason: 'FORMAT', example: '110001', label: 'PIN code' });
    expect(checkPostalCode('IN', '11001')).toMatchObject({ ok: false });
    expect(checkPostalCode('US', '10001')).toEqual({ ok: true, value: '10001' });
    expect(checkPostalCode('US', '100011234')).toEqual({ ok: true, value: '10001-1234' });
    expect(checkPostalCode('US', '1000')).toMatchObject({ ok: false, label: 'ZIP code' });
    expect(checkPostalCode('GB', 'sw1a1aa')).toEqual({ ok: true, value: 'SW1A 1AA' });
    expect(checkPostalCode('GB', 'M1 1AE')).toEqual({ ok: true, value: 'M1 1AE' });
    expect(checkPostalCode('GB', '12345')).toMatchObject({ ok: false, label: 'Postcode' });
    expect(checkPostalCode('CA', 'k1a0b1')).toEqual({ ok: true, value: 'K1A 0B1' });
    expect(checkPostalCode('CA', 'D1A 0B1')).toMatchObject({ ok: false });
    expect(checkPostalCode('AU', '2000')).toEqual({ ok: true, value: '2000' });
    expect(checkPostalCode('AU', '20000')).toMatchObject({ ok: false });
  });
  it('tidies other countries and leaves unknown ones free', () => {
    expect(checkPostalCode('IE', 'd02x285')).toEqual({ ok: true, value: 'D02 X285' });
    expect(checkPostalCode('NL', '1012ab')).toEqual({ ok: true, value: '1012 AB' });
    expect(checkPostalCode('BR', '01310100')).toEqual({ ok: true, value: '01310-100' });
    expect(checkPostalCode('JP', '1000001')).toEqual({ ok: true, value: '100-0001' });
    expect(checkPostalCode('KE', '00100')).toEqual({ ok: true, value: '00100' });
    expect(checkPostalCode('KE', 'x'.repeat(13))).toMatchObject({ ok: false, reason: 'TOO_LONG' });
    expect(checkPostalCode('IN', '')).toEqual({ ok: true, value: '' });
    expect(postalLabel('in')).toBe('PIN code');
    expect(postalLabel('KE')).toBe('Postal code');
  });
});
