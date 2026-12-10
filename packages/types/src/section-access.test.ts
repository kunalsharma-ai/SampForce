import { describe, expect, it } from 'vitest';
import {
  combineSections,
  featuresLockedBySections,
  featuresRemovedBySections,
  NO_SECTION_LIMITS,
  parseMenuLabels,
  parseSectionAccess,
  sectionFeature,
  sectionLockable,
  sectionRefusal,
  sectionStateOf,
} from './section-access';

describe('menu sections handed down (ADR 0135)', () => {
  it('finds the plan feature behind a section from its page', () => {
    expect(sectionFeature('companies')).toBe('account_management');
    expect(sectionFeature('calls')).toBe('interactions');
    expect(sectionFeature('team')).toBe('workspace_management');
    expect(sectionFeature('leads')).toBe('leads_section');
    expect(sectionFeature('approvals')).toBe('team_approvals');
    expect(sectionFeature('home')).toBeNull();
  });

  it('only locks sections that have something to refuse', () => {
    expect(sectionLockable('deals')).toBe(true);
    expect(sectionLockable('recognition')).toBe(true);
    expect(sectionLockable('meetings')).toBe(true);
    expect(sectionLockable('settings')).toBe(false);
    expect(sectionLockable('home')).toBe(false);
  });

  it('keeps well-formed stored choices only, never for the Dashboard or Settings', () => {
    expect(parseSectionAccess({ deals: 'lock', home: 'hide', 'Bad Slug': 'hide', tasks: 'show', rfqs: 'remove', x: 3 })).toEqual({ deals: 'lock', rfqs: 'remove' });
    expect(parseSectionAccess(null)).toEqual({});
    expect(parseMenuLabels({ deals: '  Opportunities   now ', rfqs: '', bad: 4 })).toEqual({ deals: 'Opportunities now' });
  });

  it('adds limits up going down and reads the state of a section', () => {
    const manager = combineSections(NO_SECTION_LIMITS, { deals: 'lock', approvals: 'hide' });
    const exec = combineSections(manager, { deals: 'hide', recognition: 'remove' });
    expect(exec).toEqual({ hidden: ['approvals', 'deals'], locked: ['deals'], removed: ['recognition'] });
    expect(sectionStateOf('recognition', [], exec)).toBe('remove');
    expect(sectionStateOf('deals', ['opportunity_management'], exec)).toBe('hide');
    expect(sectionStateOf('deals', [], exec)).toBe('remove');
    expect(sectionStateOf('deals', ['opportunity_management'], manager)).toBe('lock');
    expect(sectionStateOf('home', [], exec)).toBe('show');
  });

  it('turns locked and removed sections into feature limits, with subfeatures', () => {
    const s = { hidden: [], locked: ['deals'], removed: ['activities'] };
    expect([...featuresLockedBySections(s)]).toEqual(expect.arrayContaining(['opportunity_management', 'deal_board', 'deal_bulk_update']));
    expect([...featuresRemovedBySections(s)]).toEqual(expect.arrayContaining(['activity_tracking', 'interactions']));
  });

  it('refuses API paths of sections without a feature', () => {
    const s = { hidden: ['approvals'], locked: ['email-insights'], removed: ['recognition', 'email-verifier'] };
    expect(sectionRefusal('/recognition/me', 'GET', s)).toEqual({ slug: 'recognition', why: 'removed' });
    expect(sectionRefusal('/pips', 'POST', s)).toEqual({ slug: 'recognition', why: 'removed' });
    expect(sectionRefusal('/email-insights/settings', 'GET', s)).toBeNull();
    expect(sectionRefusal('/email-insights/settings', 'PUT', s)).toEqual({ slug: 'email-insights', why: 'locked' });
    // Other pages show the email status icons, so reads still work; checks do not.
    expect(sectionRefusal('/email-verifier/lookup', 'GET', s)).toBeNull();
    expect(sectionRefusal('/email-verifier/verify', 'POST', s)).toEqual({ slug: 'email-verifier', why: 'removed' });
    expect(sectionRefusal('/team-approvals', 'POST', s)).toBeNull();
    expect(sectionRefusal('/recognitions', 'GET', s)).toBeNull();
  });
});
