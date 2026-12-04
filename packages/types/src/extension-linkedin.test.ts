import { describe, expect, it } from 'vitest';
import { cleanLinkedinName, extensionLinkedinAddSchema, linkedinCompanyUrl, linkedinProfileUrl, splitHeadline, splitPersonName } from './extension-linkedin';

describe('people from LinkedIn (ADR 0120)', () => {
  it('keeps one form of each profile and company link', () => {
    expect(linkedinProfileUrl('https://in.linkedin.com/in/Jane-Doe-1a2b/?miniProfileUrn=x')).toBe('https://www.linkedin.com/in/jane-doe-1a2b');
    expect(linkedinProfileUrl('linkedin.com/in/jos%C3%A9-p')).toBe('https://www.linkedin.com/in/jos%C3%A9-p');
    expect(linkedinProfileUrl('https://www.linkedin.com/company/acme')).toBeNull();
    expect(linkedinProfileUrl('https://example.com/in/jane')).toBeNull();
    expect(linkedinCompanyUrl('https://www.linkedin.com/company/Acme-Ltd/people/?keywords=x')).toBe('https://www.linkedin.com/company/acme-ltd');
    expect(linkedinCompanyUrl('https://www.linkedin.com/in/jane')).toBeNull();
  });

  it('cuts a display name down to the person’s name', () => {
    expect(cleanLinkedinName('Dr. Priya Sharma, MBA (She/Her) 🚀')).toBe('Priya Sharma');
    expect(cleanLinkedinName('Jane Doe PhD')).toBe('Jane Doe');
    expect(cleanLinkedinName('Raj Patel | Helping brands grow')).toBe('Raj Patel');
    expect(cleanLinkedinName('José Álvarez-Ruiz')).toBe('José Álvarez-Ruiz');
    expect(cleanLinkedinName('Madonna')).toBe('Madonna');
    expect(cleanLinkedinName('🚀')).toBe('');
    expect(splitPersonName('Mary Ann Smith')).toEqual({ firstName: 'Mary', lastName: 'Ann Smith' });
    expect(splitPersonName('Madonna')).toEqual({ firstName: 'Madonna', lastName: null });
  });

  it('reads the designation and company from a headline', () => {
    expect(splitHeadline('Head of Sales at Globex Research | ex-Initech')).toEqual({ designation: 'Head of Sales', company: 'Globex Research' });
    expect(splitHeadline('Founder @ Acme')).toEqual({ designation: 'Founder', company: 'Acme' });
    expect(splitHeadline('Helping brands grow • Speaker')).toEqual({ designation: 'Helping brands grow', company: null });
  });

  it('accepts only LinkedIn profile links when adding people', () => {
    const base = { companyId: '00000000-0000-4000-8000-000000000000', sourceUrl: 'https://www.linkedin.com/company/acme/people/' };
    const ok = extensionLinkedinAddSchema.parse({ ...base, people: [{ fullName: 'Jane Doe', linkedinUrl: 'https://uk.linkedin.com/in/jane-doe/' }] });
    expect(ok.people[0]!.linkedinUrl).toBe('https://www.linkedin.com/in/jane-doe');
    expect(extensionLinkedinAddSchema.safeParse({ ...base, people: [{ fullName: 'Jane Doe', linkedinUrl: 'https://example.com/jane' }] }).success).toBe(false);
  });
});
