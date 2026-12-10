import type { INestApplication } from '@nestjs/common';
import type { OrgAutofillApplyResult, OrgAutofillResult, OrgProfileInput, OrgShowcaseItem } from '@dealflow/types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CompanyEnrichmentService } from '../src/crm/company-enrichment.service';
import { CompanyLogosService } from '../src/crm/company-logos.service';
import { type LogoFixture, startLogoFixture } from './fixtures/logo-fixture';
import { api, registerUser, startApp, type TestUser } from './helpers';

/**
 * "Find our details" in My Organization (ADR 0134): the company auto-fill engine, called as it is, fills the
 * organisation's own profile, logo and team from its name and website, and the person keeps what they tick.
 */
describe('my organization: find our details', () => {
  let app: INestApplication;
  let fixture: LogoFixture;
  let owner: TestUser;
  let saved: string | undefined;

  beforeAll(async () => {
    fixture = await startLogoFixture();
    saved = process.env.LOGO_FIXTURE_URL;
    process.env.LOGO_FIXTURE_URL = fixture.url;
    app = await startApp();
    owner = await registerUser(app, 'Northwind Insights');
  });

  afterAll(async () => {
    await app.get(CompanyEnrichmentService).settle();
    await app.get(CompanyLogosService).settle();
    await app.close();
    await fixture.close();
    if (saved === undefined) delete process.env.LOGO_FIXTURE_URL;
    else process.env.LOGO_FIXTURE_URL = saved;
  });

  it('finds the details on the website, the logo and the people, without storing anything', async () => {
    const r = (await api(owner).post('/organization/autofill', { name: 'Northwind Insights', website: 'https://northwind-insights.example' }).expect(200)).body as OrgAutofillResult;
    const by = Object.fromEntries(r.suggestions.map((s) => [s.field, s]));
    expect(by.foundedYear?.patch).toEqual({ foundedYear: 2009 });
    expect(by.industry?.patch).toEqual({ industry: 'Market research' });
    expect(by.emails?.patch.emails?.[0]?.value).toBe('info@northwind-insights.example');
    expect(by.registeredAddress?.patch.registeredAddress).toMatchObject({ city: 'Pune', country: 'IN' });
    expect(by.foundedYear).toMatchObject({ source: 'WEBSITE', sourceUrl: 'https://www.northwind-insights.example/about-us', filledAlready: false });
    expect(r.logo?.dataUrl).toMatch(/^data:image\/png;base64,/);
    expect(r.hasLogo).toBe(false);
    const profile = (await api(owner).get('/organization').expect(200)).body as { profile: { exists: boolean } };
    expect(profile.profile.exists).toBe(false);
  }, 60_000);

  it('keeps what was ticked: profile fields, social cards and Our team', async () => {
    const r = (await api(owner).post('/organization/autofill', { name: 'Northwind Insights', website: 'https://northwind-insights.example' }).expect(200)).body as OrgAutofillResult;
    const patch: OrgProfileInput = { brandName: 'Northwind Insights' };
    for (const s of r.suggestions.filter((x) => ['foundedYear', 'industry', 'emails', 'registeredAddress'].includes(x.field))) Object.assign(patch, s.patch);
    patch.socialLinks = [{ platform: 'linkedin', url: 'https://www.linkedin.com/company/northwind-insights' }];
    const people = [{ name: 'Asha Rao', title: 'Founder', email: 'asha@northwind-insights.example', linkedinUrl: null }];
    const out = (await api(owner).post('/organization/autofill/apply', { profile: patch, people }).expect(200)).body as OrgAutofillApplyResult;
    expect(out).toMatchObject({ added: 1, skipped: 0 });
    expect(out.filled).toEqual(expect.arrayContaining(['brandName', 'foundedYear', 'industry', 'emails', 'registeredAddress', 'socialLinks']));
    const org = (await api(owner).get('/organization').expect(200)).body as { profile: { foundedYear: number; industry: string; brandName: string } };
    expect(org.profile).toMatchObject({ brandName: 'Northwind Insights', foundedYear: 2009, industry: 'Market research' });
    const cards = (await api(owner).get('/organization/showcase').expect(200)).body as OrgShowcaseItem[];
    expect(cards.filter((c) => c.kind === 'social').map((c) => c.url)).toEqual(['https://www.linkedin.com/company/northwind-insights']);
    expect(cards.filter((c) => c.kind === 'team').map((c) => c.title)).toEqual(['Asha Rao']);
    // The same person again is left alone.
    const again = (await api(owner).post('/organization/autofill/apply', { profile: {}, people }).expect(200)).body as OrgAutofillApplyResult;
    expect(again).toMatchObject({ added: 0, skipped: 1 });
    // Once filled, the next look-up says so.
    const next = (await api(owner).post('/organization/autofill', { name: 'Northwind Insights', website: 'https://northwind-insights.example' }).expect(200)).body as OrgAutofillResult;
    expect(next.suggestions.find((s) => s.field === 'foundedYear')?.filledAlready).toBe(true);
  }, 60_000);
});
