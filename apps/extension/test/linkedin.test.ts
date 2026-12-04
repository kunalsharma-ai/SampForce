import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

type Reader = {
  profileUrl(h: string): string | null;
  companyUrl(h: string): string | null;
  cleanName(n: string): string;
  splitHeadline(h: string): { designation: string; company: string | null };
  isNoise(l: string): boolean;
  isLinkedin(l: { hostname: string }): boolean;
  pageKind(l: { pathname: string }): string;
};

// The LinkedIn reader is a plain script injected into the tab; load it the same way, without a page. The page
// fixtures themselves are read in a real browser by apps/web/e2e/extension-linkedin.spec.ts.
const ctx: { SampForceLinkedin?: Reader } = {};
createContext(ctx);
const ret = runInContext(readFileSync(join(import.meta.dirname, '../src/lib/linkedin.js'), 'utf8'), ctx);
const R = ctx.SampForceLinkedin!;

describe('LinkedIn reader', () => {
  it('returns nothing without a page', () => {
    expect(ret).toBeNull();
  });

  it('knows LinkedIn pages and which kind they are', () => {
    expect(R.isLinkedin({ hostname: 'www.linkedin.com' })).toBe(true);
    expect(R.isLinkedin({ hostname: 'in.linkedin.com' })).toBe(true);
    expect(R.isLinkedin({ hostname: 'notlinkedin.com' })).toBe(false);
    expect(R.pageKind({ pathname: '/company/acme/people/' })).toBe('company');
    expect(R.pageKind({ pathname: '/search/results/people/' })).toBe('search');
    expect(R.pageKind({ pathname: '/in/jane-doe/' })).toBe('profile');
    expect(R.pageKind({ pathname: '/feed/' })).toBe('other');
  });

  it('keeps one form of each link', () => {
    expect(R.profileUrl('/in/Jane-Doe-1a2b?miniProfileUrn=x')).toBe('https://www.linkedin.com/in/jane-doe-1a2b');
    expect(R.profileUrl('https://www.linkedin.com:4443/in/raj/')).toBe('https://www.linkedin.com/in/raj');
    expect(R.profileUrl('https://www.linkedin.com/company/acme/')).toBeNull();
    expect(R.companyUrl('https://www.linkedin.com/company/Acme/people/')).toBe('https://www.linkedin.com/company/acme');
  });

  it('cleans names and headlines the same way SampForce does', () => {
    expect(R.cleanName('Dr. Priya Sharma, MBA (She/Her) 🚀')).toBe('Priya Sharma');
    expect(R.splitHeadline('Head of Sales at Globex | B2B')).toEqual({ designation: 'Head of Sales', company: 'Globex' });
    expect(R.isNoise('• 2nd')).toBe(true);
    expect(R.isNoise('7 mutual connections')).toBe(true);
    expect(R.isNoise('Head of Sales')).toBe(false);
  });
});
