/**
 * Postal / ZIP code formats by country (ADR 0128). Rule-based; a country without a rule accepts any code up to 12
 * characters. `checkPostalCode` tidies spacing and case the way the country writes codes (UK "SW1A 1AA", Canada
 * "K1A 0B1") and says what a valid code looks like when it does not match. People with CRM configure rights can keep a
 * code as typed ("override") for the rare valid code a rule does not know.
 */

export interface PostalRule {
  /** Matched against the tidied code. */
  pattern: RegExp;
  /** A valid example shown in hints and errors. */
  example: string;
  /** What the country calls it. */
  label: 'PIN code' | 'ZIP code' | 'Postcode' | 'Postal code' | 'Eircode' | 'CEP';
  /** Puts a typed code into the country's usual shape before matching. */
  tidy?: (raw: string) => string;
}

const upperNoSpace = (s: string) => s.toUpperCase().replace(/\s+/g, '');
/** Inserts one space before the last `tail` characters (UK, Canada, Ireland style). */
const spaced = (tail: number) => (s: string) => {
  const c = upperNoSpace(s);
  return c.length > tail ? `${c.slice(0, -tail)} ${c.slice(-tail)}` : c;
};
const digits = (s: string) => s.replace(/\s+/g, '');

export const POSTAL_RULES: Readonly<Record<string, PostalRule>> = {
  IN: { pattern: /^[1-9]\d{5}$/, example: '110001', label: 'PIN code', tidy: digits },
  US: { pattern: /^\d{5}(-\d{4})?$/, example: '10001 or 10001-1234', label: 'ZIP code', tidy: (s) => s.replace(/\s+/g, '').replace(/^(\d{5})(\d{4})$/, '$1-$2') },
  GB: { pattern: /^(GIR 0AA|[A-Z]{1,2}\d[A-Z\d]? \d[A-Z]{2})$/, example: 'SW1A 1AA', label: 'Postcode', tidy: spaced(3) },
  CA: { pattern: /^[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z] \d[ABCEGHJ-NPRSTV-Z]\d$/, example: 'K1A 0B1', label: 'Postal code', tidy: spaced(3) },
  AU: { pattern: /^\d{4}$/, example: '2000', label: 'Postcode', tidy: digits },
  NZ: { pattern: /^\d{4}$/, example: '6011', label: 'Postcode', tidy: digits },
  IE: { pattern: /^([AC-FHKNPRTV-Y]\d{2}|D6W) [0-9AC-FHKNPRTV-Y]{4}$/, example: 'D02 X285', label: 'Eircode', tidy: spaced(4) },
  DE: { pattern: /^\d{5}$/, example: '10115', label: 'Postal code', tidy: digits },
  FR: { pattern: /^\d{5}$/, example: '75008', label: 'Postal code', tidy: digits },
  IT: { pattern: /^\d{5}$/, example: '00184', label: 'Postal code', tidy: digits },
  ES: { pattern: /^(0[1-9]|[1-4]\d|5[0-2])\d{3}$/, example: '28013', label: 'Postal code', tidy: digits },
  NL: { pattern: /^[1-9]\d{3} [A-Z]{2}$/, example: '1012 AB', label: 'Postcode', tidy: spaced(2) },
  BE: { pattern: /^[1-9]\d{3}$/, example: '1000', label: 'Postal code', tidy: digits },
  CH: { pattern: /^[1-9]\d{3}$/, example: '8001', label: 'Postal code', tidy: digits },
  AT: { pattern: /^[1-9]\d{3}$/, example: '1010', label: 'Postal code', tidy: digits },
  SE: { pattern: /^\d{3} \d{2}$/, example: '111 22', label: 'Postal code', tidy: (s) => digits(s).replace(/^(\d{3})(\d{2})$/, '$1 $2') },
  DK: { pattern: /^\d{4}$/, example: '1050', label: 'Postal code', tidy: digits },
  NO: { pattern: /^\d{4}$/, example: '0150', label: 'Postal code', tidy: digits },
  FI: { pattern: /^\d{5}$/, example: '00100', label: 'Postal code', tidy: digits },
  PL: { pattern: /^\d{2}-\d{3}$/, example: '00-950', label: 'Postal code', tidy: (s) => digits(s).replace(/^(\d{2})(\d{3})$/, '$1-$2') },
  PT: { pattern: /^\d{4}-\d{3}$/, example: '1000-001', label: 'Postal code', tidy: (s) => digits(s).replace(/^(\d{4})(\d{3})$/, '$1-$2') },
  JP: { pattern: /^\d{3}-\d{4}$/, example: '100-0001', label: 'Postal code', tidy: (s) => digits(s).replace(/^(\d{3})(\d{4})$/, '$1-$2') },
  CN: { pattern: /^\d{6}$/, example: '100000', label: 'Postal code', tidy: digits },
  SG: { pattern: /^\d{6}$/, example: '018956', label: 'Postal code', tidy: digits },
  MY: { pattern: /^\d{5}$/, example: '50088', label: 'Postal code', tidy: digits },
  PH: { pattern: /^\d{4}$/, example: '1000', label: 'Postal code', tidy: digits },
  TH: { pattern: /^\d{5}$/, example: '10200', label: 'Postal code', tidy: digits },
  ID: { pattern: /^\d{5}$/, example: '10110', label: 'Postal code', tidy: digits },
  KR: { pattern: /^\d{5}$/, example: '03187', label: 'Postal code', tidy: digits },
  BR: { pattern: /^\d{5}-\d{3}$/, example: '01310-100', label: 'CEP', tidy: (s) => digits(s).replace(/^(\d{5})(\d{3})$/, '$1-$2') },
  MX: { pattern: /^\d{5}$/, example: '06500', label: 'Postal code', tidy: digits },
  ZA: { pattern: /^\d{4}$/, example: '2001', label: 'Postal code', tidy: digits },
  RU: { pattern: /^\d{6}$/, example: '101000', label: 'Postal code', tidy: digits },
  SA: { pattern: /^\d{5}(-\d{4})?$/, example: '11564', label: 'Postal code', tidy: (s) => s.replace(/\s+/g, '') },
  IL: { pattern: /^\d{7}$/, example: '9614303', label: 'Postal code', tidy: digits },
  TR: { pattern: /^\d{5}$/, example: '34000', label: 'Postal code', tidy: digits },
  PK: { pattern: /^\d{5}$/, example: '44000', label: 'Postal code', tidy: digits },
  BD: { pattern: /^\d{4}$/, example: '1000', label: 'Postal code', tidy: digits },
  LK: { pattern: /^\d{5}$/, example: '00100', label: 'Postal code', tidy: digits },
  NP: { pattern: /^\d{5}$/, example: '44600', label: 'Postal code', tidy: digits },
};

/** Countries where addresses have no postal codes: any code is suspicious, so the field is optional and unchecked. */
export const NO_POSTAL_CODE = new Set(['AE', 'QA', 'HK', 'MO', 'AO', 'BS', 'BZ', 'BJ', 'BW', 'BF', 'BI', 'CM', 'CF', 'KM', 'CG', 'CD', 'CK', 'DJ', 'DM', 'GQ', 'ER', 'FJ', 'GA', 'GM', 'GH', 'GD', 'GY', 'KI', 'ML', 'MR', 'NR', 'NU', 'KP', 'RW', 'KN', 'ST', 'SC', 'SL', 'SB', 'SR', 'SY', 'TL', 'TG', 'TK', 'TO', 'TV', 'UG', 'VU', 'YE', 'ZW']);

export type PostalCheck =
  | { ok: true; value: string }
  | { ok: false; value: string; reason: 'FORMAT' | 'TOO_LONG'; example?: string; label?: PostalRule['label'] };

/** Tidies and checks a postal code for a country. Empty is fine (the field is optional). */
export function checkPostalCode(country: string | null | undefined, raw: string): PostalCheck {
  const typed = raw.trim();
  if (!typed) return { ok: true, value: '' };
  const rule = country ? POSTAL_RULES[country.toUpperCase()] : undefined;
  if (!rule) return typed.length <= 12 ? { ok: true, value: typed } : { ok: false, value: typed, reason: 'TOO_LONG' };
  const value = rule.tidy ? rule.tidy(typed) : typed;
  return rule.pattern.test(value) ? { ok: true, value } : { ok: false, value: typed, reason: 'FORMAT', example: rule.example, label: rule.label };
}

export function postalLabel(country: string | null | undefined): PostalRule['label'] {
  return (country && POSTAL_RULES[country.toUpperCase()]?.label) || 'Postal code';
}
