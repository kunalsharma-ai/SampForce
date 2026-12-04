import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, asTenant, inviteMember, ownerClient, registerUser, startApp, type TestUser } from './helpers';

const EXT_ORIGIN = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';

/*
 * ADR 0121: each person's target roles. Only people whose designation or headline has a wanted keyword (and no
 * unwanted one) are marked as targets on a LinkedIn page; the list is saved per person and shared by the web app and
 * the extension. Rule-based word matching, no AI, no paid service.
 */
describe('LinkedIn target roles', () => {
  let app: INestApplication;
  let owner: TestUser;
  let http: ReturnType<typeof api>;
  let token: string;
  let acmeId: string;

  const ext = (t = token) => {
    const s = request(app.getHttpServer());
    return {
      get: (url: string) => s.get(`/api/v1${url}`).set('authorization', `Bearer ${t}`).set('origin', EXT_ORIGIN),
      post: (url: string, body: object) => s.post(`/api/v1${url}`).set('authorization', `Bearer ${t}`).set('origin', EXT_ORIGIN).send(body),
      put: (url: string, body: object) => s.put(`/api/v1${url}`).set('authorization', `Bearer ${t}`).set('origin', EXT_ORIGIN).send(body),
    };
  };
  const person = (fullName: string, slug: string, jobTitle: string, headline?: string) => ({ fullName, linkedinUrl: `https://www.linkedin.com/in/${slug}`, jobTitle, ...(headline ? { headline } : {}) });

  beforeAll(async () => {
    app = await startApp();
    owner = await registerUser(app, 'Targets Org');
    await asTenant(owner.tenantId, (tx) => tx.subscription.update({ where: { tenantId: owner.tenantId }, data: { planCode: 'growth', status: 'ACTIVE', seats: 20 } }));
    http = api(owner);
    acmeId = (await http.post('/companies', { name: 'Acme Health Insights', country: 'IN', website: 'https://acmehealth.test', linkedinUrls: [{ value: 'https://www.linkedin.com/company/acme-health/', primary: true }] }).expect(201)).body.id;
    token = (await http.post('/extension/connections', { name: 'Chrome' }).expect(201)).body.token;
  });

  afterAll(async () => {
    await ownerClient().$disconnect();
    await app.close();
  });

  it('starts empty: everyone is listed until keywords are chosen', async () => {
    expect((await http.get('/linkedin-targets').expect(200)).body).toEqual({ keywords: [], excludes: [], options: [], autoAdd: false, updatedAt: null });
    const prep = (await ext().post('/extension/linkedin/prepare', { companyId: acmeId, people: [person('Asha Rao', 'asha-rao', 'Senior Accountant')] }).expect(200)).body;
    expect(prep.people[0].target).toEqual({ matched: [], excludedBy: [], isTarget: true });
    expect(prep.searches).toEqual({ peopleTab: [], all: null });
  });

  it('saves the list from the web app, keeping typed keywords as the person’s own options', async () => {
    const saved = (
      await http
        .put('/linkedin-targets', {
          keywords: ['Director', 'Founder', 'Healthcare', 'Consumer', 'Business Development', 'Sales', 'Project Management', 'Research', 'Clinical Trials', 'sales'],
          excludes: ['Accounts', 'Finance', 'IT', 'Graphic Design'],
          autoAdd: true,
        })
        .expect(200)
    ).body;
    expect(saved.keywords).toEqual(['Director', 'Founder', 'Healthcare', 'Consumer', 'Business Development', 'Sales', 'Project Management', 'Research', 'Clinical Trials']);
    expect(saved.options).toEqual(['Clinical Trials']);
    expect(saved.autoAdd).toBe(true);
    expect(saved.updatedAt).toEqual(expect.any(String));
    // The extension sees the same list.
    expect((await ext().get('/extension/linkedin/targets').expect(200)).body.keywords).toHaveLength(9);
    await http.put('/linkedin-targets', { keywords: Array.from({ length: 31 }, (_, i) => `k${i}`) }).expect(400);
  });

  it('marks only the wanted people on a LinkedIn page, and says why', async () => {
    const prep = (
      await ext()
        .post('/extension/linkedin/prepare', {
          company: { name: 'Acme Health', linkedinUrl: 'https://www.linkedin.com/company/acme-health/people/' },
          people: [
            person('Ravi Kumar', 'ravi-kumar', 'Project Manager'),
            person('Priya Sharma', 'priya-sharma', 'Co-Founder & CEO'),
            person('Asha Rao', 'asha-rao', 'Senior Accountant'),
            person('Neil Das', 'neil-das', 'Director of Finance'),
            person('Tom Bell', 'tom-bell', 'Graphic Designer'),
            person('Lena Ortiz', 'lena-ortiz', 'Helping brands grow', 'Helping brands grow | Consumer insights and market research'),
          ],
        })
        .expect(200)
    ).body;
    expect(prep.company).toMatchObject({ id: acmeId });
    const by = Object.fromEntries(prep.people.map((p: { firstName: string; target: unknown }) => [p.firstName, p.target]));
    expect(by.Ravi).toEqual({ matched: ['Project Management'], excludedBy: [], isTarget: true });
    expect(by.Priya).toEqual({ matched: ['Founder'], excludedBy: [], isTarget: true });
    expect(by.Asha).toEqual({ matched: [], excludedBy: ['Accounts'], isTarget: false });
    expect(by.Neil).toEqual({ matched: ['Director'], excludedBy: ['Finance'], isTarget: false });
    expect(by.Tom).toMatchObject({ isTarget: false });
    // The headline counts too, when the designation is a slogan.
    expect(by.Lena).toEqual({ matched: ['Consumer', 'Research'], excludedBy: [], isTarget: true });
    expect(prep.targets).toMatchObject({ autoAdd: true });
    // LinkedIn's own searches for the roles, from the company's LinkedIn page.
    expect(prep.searches.peopleTab[0]).toEqual({ keyword: 'Director', url: 'https://www.linkedin.com/company/acme-health/people/?keywords=Director' });
    expect(decodeURIComponent(prep.searches.all)).toContain('"Acme Health Insights" AND (Director OR Founder');
  });

  it('finds the company’s LinkedIn page from SampForce when the open page does not show it', async () => {
    const prep = (await ext().post('/extension/linkedin/prepare', { companyId: acmeId, people: [] }).expect(200)).body;
    expect(prep.searches.peopleTab).toHaveLength(9);
    expect(prep.searches.peopleTab[0].url).toBe('https://www.linkedin.com/company/acme-health/people/?keywords=Director');
  });

  it('keeps each person’s list to themselves, and saves from the extension too', async () => {
    const rep = await inviteMember(app, owner, 'member');
    expect((await api(rep).get('/linkedin-targets').expect(200)).body.keywords).toEqual([]);
    const t = (await api(rep).post('/extension/connections', { name: 'Rep' }).expect(201)).body.token as string;
    const saved = (await ext(t).put('/extension/linkedin/targets', { keywords: ['Procurement'], excludes: [] }).expect(200)).body;
    expect(saved).toMatchObject({ keywords: ['Procurement'], autoAdd: false });
    expect((await http.get('/linkedin-targets').expect(200)).body.keywords).toContain('Director');
  });
});
