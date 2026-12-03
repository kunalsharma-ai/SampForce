import { describe, expect, it } from 'vitest';
import { countFirstOfTheirKind } from './detector';

type Row = { id: string; name: string; domain: string | null; createdAt: Date };
const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();
const earlier = (a: Row, b: Row) => a.createdAt < b.createdAt || (a.createdAt.getTime() === b.createdAt.getTime() && a.id < b.id);
/** The comparison the detector made before: every lead against every other company. */
const slow = (leads: Row[], others: Row[]) => leads.filter((c) => !others.some((o) => o.id !== c.id && earlier(o, c) && ((!!c.domain && norm(o.domain) === norm(c.domain)) || norm(o.name) === norm(c.name)))).length;

function rows(n: number, seed: number): Row[] {
  let x = seed;
  const rnd = (k: number) => ((x = (x * 1103515245 + 12345) % 2 ** 31) % k);
  const names = ['Acme', 'acme ', 'Globex', 'Initech', 'Umbrella', 'Hooli'];
  const domains = [null, 'acme.com', 'ACME.com', 'globex.io', ' ', 'hooli.xyz'];
  return Array.from({ length: n }, (_, i) => ({ id: `id-${rnd(50)}-${i}`, name: names[rnd(names.length)]!, domain: domains[rnd(domains.length)]!, createdAt: new Date(1_700_000_000_000 + rnd(5) * 1000) }));
}

describe('countFirstOfTheirKind', () => {
  it('counts the same leads as comparing every pair', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const others = rows(40, seed);
      const leads = others.filter((_, i) => i % 3 === 0).concat(rows(5, seed + 1000));
      expect(countFirstOfTheirKind(leads, others)).toBe(slow(leads, others));
    }
  });

  it('handles a large month quickly', () => {
    const others = Array.from({ length: 20_000 }, (_, i) => ({ id: `c${i}`, name: `Company ${i % 15_000}`, domain: i % 2 ? `site${i % 9_000}.com` : null, createdAt: new Date(1_700_000_000_000 + i) }));
    const started = performance.now();
    const counted = countFirstOfTheirKind(others, others);
    expect(performance.now() - started).toBeLessThan(500);
    // 15,000 different names: at most the first 15,000 companies can count.
    expect(counted).toBeGreaterThan(0);
    expect(counted).toBeLessThanOrEqual(15_000);
  });
});
