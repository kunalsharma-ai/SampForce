import { sectionSlugSchema } from '@dealflow/types';
import { describe, expect, it } from 'vitest';
import { MODULES } from './navigation';
import { moduleForPath, sectionKey } from './sections';

describe('menu sections in the grid (ADR 0135)', () => {
  it('gives every menu entry a section key the API accepts, so new modules appear in the grid by themselves', () => {
    for (const m of MODULES) expect(sectionSlugSchema.safeParse(sectionKey(m)).success, sectionKey(m)).toBe(true);
    expect(new Set(MODULES.map(sectionKey)).size).toBe(MODULES.length);
  });

  it('finds the section of a page by its longest menu entry', () => {
    expect(moduleForPath('/app/companies/123')?.slug).toBe('companies');
    expect(moduleForPath('/app/settings/workspaces')?.slug).toBe('team');
    expect(moduleForPath('/app/settings/profile')?.slug).toBe('settings');
    expect(moduleForPath('/app')).toBeNull();
  });
});
