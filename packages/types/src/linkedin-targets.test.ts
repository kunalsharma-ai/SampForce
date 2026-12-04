import { describe, expect, it } from 'vitest';
import { keywordIn, linkedinRoleSearches, linkedinTargetsSchema, matchTargets } from './linkedin-targets';

const KUNAL = { keywords: ['Director', 'Founder', 'Healthcare', 'Consumer', 'Business Development', 'Sales', 'Project Management', 'Research'], excludes: ['Accounts', 'Finance', 'IT', 'Graphic Design'] };

describe('target roles for LinkedIn people (ADR 0121)', () => {
  it('picks people whose designation or headline has a wanted keyword, in any of its usual forms', () => {
    const yes = [
      'Director - Client Services',
      'Managing Director',
      'Co-Founder & CEO',
      'Cofounder at Acme',
      'Founding partner',
      'Head of Healthcare Insights',
      'Health Care Research Lead',
      'Consumer Insights Manager',
      'Business Development Manager',
      'BDM - APAC',
      'Head of Biz Dev',
      'Sales and Business Development',
      'Senior Sales Executive',
      'Project Manager',
      'Project Management Office (PMO) Lead',
      'Senior Researcher',
      'Market Research Analyst',
    ];
    for (const title of yes) expect(matchTargets([title], KUNAL).isTarget, title).toBe(true);
    expect(matchTargets(['Co-Founder & CEO'], KUNAL).matched).toEqual(['Founder']);
    expect(matchTargets(['VP Sales & Business Development'], KUNAL).matched).toEqual(['Business Development', 'Sales']);
  });

  it('skips everyone else, and unwanted words win over wanted ones', () => {
    const no = ['Senior Accountant', 'Accounts Executive', 'Finance Manager', 'IT Support Engineer', 'Graphic Designer', 'Software Engineer', 'Talent Acquisition Partner', 'Office Assistant'];
    for (const title of no) expect(matchTargets([title], KUNAL).isTarget, title).toBe(false);
    const finance = matchTargets(['Director of Finance'], KUNAL);
    expect(finance).toEqual({ matched: ['Director'], excludedBy: ['Finance'], isTarget: false });
    expect(matchTargets(['IT Director'], KUNAL).excludedBy).toEqual(['IT']);
  });

  it('does not read everyday words as abbreviations', () => {
    expect(keywordIn('IT', 'Making it happen in sales')).toBe(false);
    expect(keywordIn('IT', 'Head of IT')).toBe(true);
    expect(keywordIn('Sales', 'Salesforce administrator')).toBe(false);
    expect(keywordIn('Founder', 'Foundation trustee')).toBe(false);
    expect(keywordIn('Research', 'Researchers lead')).toBe(true);
    expect(keywordIn('Software Engineer', 'Software Engineering Manager')).toBe(true);
  });

  it('lists everyone when no wanted keyword is set, still leaving out the unwanted', () => {
    expect(matchTargets(['Anything'], { keywords: [], excludes: [] }).isTarget).toBe(true);
    expect(matchTargets(['Finance lead'], { keywords: [], excludes: ['Finance'] }).isTarget).toBe(false);
  });

  it('keeps each keyword once and refuses too many', () => {
    const parsed = linkedinTargetsSchema.parse({ keywords: ['Sales', ' sales ', 'Project   Management', 'of'], excludes: ['Finance'] });
    expect(parsed.keywords).toEqual(['Sales', 'Project Management']);
    expect(parsed.autoAdd).toBe(false);
    expect(linkedinTargetsSchema.safeParse({ keywords: Array.from({ length: 31 }, (_, i) => `k${i}`) }).success).toBe(false);
  });

  it('builds LinkedIn’s own searches for the roles, for the person to open', () => {
    const s = linkedinRoleSearches({ name: 'Acme Panels', linkedinUrl: 'https://www.linkedin.com/company/acme-panels' }, { keywords: ['Director', 'Business Development'], excludes: ['Finance'] });
    expect(s.peopleTab).toEqual([
      { keyword: 'Director', url: 'https://www.linkedin.com/company/acme-panels/people/?keywords=Director' },
      { keyword: 'Business Development', url: 'https://www.linkedin.com/company/acme-panels/people/?keywords=Business%20Development' },
    ]);
    expect(decodeURIComponent(s.all!)).toContain('keywords="Acme Panels" AND (Director OR "Business Development") NOT (Finance)');
    expect(linkedinRoleSearches({ name: 'Acme' }, { keywords: [], excludes: [] })).toEqual({ peopleTab: [], all: null });
  });
});
