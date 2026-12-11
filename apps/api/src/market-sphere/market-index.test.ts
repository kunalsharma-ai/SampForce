import { describe, expect, it } from 'vitest';
import { applyFilter, eligibilityOf, type Person, skipsOf } from './market-index';

const p = (id: string, over: Partial<Person> = {}): Person => ({
  id, name: id, haystack: id, jobTitle: null, title: 'HR Manager', titleKeys: [(over.title ?? 'HR Manager').toLowerCase()], titleListed: true, department: 'Human Resource Department', departmentListed: true, industries: ['Information Technology'],
  companyId: 'c1', companyName: 'C', website: null, email: `${id}@x.example`, emails: [], phone: null, phones: [], country: 'IN', state: null, city: null, ownerId: null, statusId: null,
  emailStatus: null, baseSkip: null, remarks: null, details: true, updatedAt: new Date(), createdAt: new Date(), ...over,
});

describe('MarketSphere index', () => {
  it('leaves the second person with the same address out of a campaign, only within the chosen people', () => {
    const a = p('a', { email: 'same@x.example' });
    const b = p('b', { email: 'Same@x.example', industries: ['Healthcare'] });
    expect(eligibilityOf([a, b])).toMatchObject({ total: 2, eligible: 1, duplicates: 1 });
    // Choosing only the second person: nobody else has the address, so they are eligible.
    expect(skipsOf([b]).get('b')).toBeNull();
  });

  it('ORs values within a level and ANDs the levels', () => {
    const people = [p('a'), p('b', { industries: ['Banking'] }), p('c', { industries: ['Banking'], title: 'CFO' })];
    expect(applyFilter(people, { industries: ['information technology', 'Banking'], titles: ['HR Manager'] }).map((x) => x.id)).toEqual(['a', 'b']);
    expect(applyFilter(people, { eligibility: 'eligible', titles: ['CFO'] }).map((x) => x.id)).toEqual(['c']);
  });
});
