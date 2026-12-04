import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { API_ENV } from '../src/common/env';
import { type MxFixture, startMxFixture } from './fixtures/mx-fixture';
import { api, asTenant, inviteMember, ownerClient, registerUser, startApp, type TestUser } from './helpers';

const EXT_ORIGIN = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';

/*
 * ADR 0120: people ticked on a LinkedIn page are added as employees of a company from the browser extension. Emails
 * are built from the company's pattern and checked against a stand-in mail server (no real DNS or mail).
 */
describe('browser extension: people from LinkedIn', () => {
  let app: INestApplication;
  let mx: MxFixture;
  let owner: TestUser;
  let http: ReturnType<typeof api>;
  let token: string;
  let acmeId: string;
  let otherId: string;

  const ext = (t = token) => {
    const s = request(app.getHttpServer());
    return {
      get: (url: string) => s.get(`/api/v1${url}`).set('authorization', `Bearer ${t}`).set('origin', EXT_ORIGIN),
      post: (url: string, body: object) => s.post(`/api/v1${url}`).set('authorization', `Bearer ${t}`).set('origin', EXT_ORIGIN).send(body),
    };
  };

  const PAGE = 'https://www.linkedin.com/company/acme-panels/people/';
  const person = (fullName: string, slug: string, jobTitle?: string) => ({ fullName, linkedinUrl: `https://www.linkedin.com/in/${slug}/?miniProfileUrn=urn%3Ali%3Afs`, ...(jobTitle ? { jobTitle } : {}) });

  beforeAll(async () => {
    mx = await startMxFixture();
    app = await startApp();
    Object.assign(app.get(API_ENV), {
      EMAIL_VERIFIER_SMTP: true,
      EMAIL_VERIFIER_SMTP_PORT: mx.port,
      EMAIL_VERIFIER_HELO: 'crm.sampforce.test',
      EMAIL_VERIFIER_DNS_FIXTURE: JSON.stringify({ 'acme.test': ['127.0.0.1'], 'globex.test': ['127.0.0.1'] }),
    });
    mx.mailboxes.add('ravi.kumar@acme.test');
    owner = await registerUser(app, 'LinkedIn Org');
    await asTenant(owner.tenantId, (tx) => tx.subscription.update({ where: { tenantId: owner.tenantId }, data: { planCode: 'growth', status: 'ACTIVE', seats: 20 } }));
    http = api(owner);
    acmeId = (await http.post('/companies', { name: 'Acme Panels Pvt. Ltd.', country: 'IN', website: 'https://www.acme.test', linkedinUrls: [{ value: 'https://www.linkedin.com/company/acme-panels/', primary: true }] }).expect(201)).body.id;
    otherId = (await http.post('/companies', { name: 'Globex Research', country: 'IN', website: 'https://globex.test' }).expect(201)).body.id;
    // One known address teaches SampForce the company's pattern (first.last).
    await http.post('/contacts', { firstName: 'Jane', lastName: 'Doe', email: 'jane.doe@acme.test', companyId: acmeId }).expect(201);
    // Someone already saved, at another company, with the LinkedIn profile that will be on the page.
    await http.post('/contacts', { firstName: 'Meera', lastName: 'Iyer', linkedinUrl: 'https://in.linkedin.com/in/Meera-Iyer-7/', companyId: otherId }).expect(201);
    // An inbound lead already has the address the pattern would give Sam Lee.
    await http.post('/leads', { fullName: 'Sam Lee', email: 'sam.lee@acme.test' }).expect(201);
    token = (await http.post('/extension/connections', { name: 'Chrome' }).expect(201)).body.token;
  });

  afterAll(async () => {
    const db = ownerClient();
    await db.emailCheck.updateMany({ where: { queuedAt: { not: null } }, data: { queuedAt: null, nextRunAt: null } });
    await db.$disconnect();
    await app.close();
    await mx.close();
  });

  it('says what the person may do, and still keeps the token to the extension routes', async () => {
    const me = (await ext().get('/extension/me').expect(200)).body;
    expect(me.linkedin).toEqual({ canAdd: true, canCreateCompany: true });
    expect((await ext().post('/contacts', { firstName: 'X' }).expect(403)).body.error.code).toBe('EXTENSION_NOT_ALLOWED');
    expect((await ext().post('/companies', { name: 'X' }).expect(403)).body.error.code).toBe('EXTENSION_NOT_ALLOWED');
  });

  it('finds the company from its LinkedIn page and builds each person’s email from its pattern', async () => {
    const prep = (
      await ext()
        .post('/extension/linkedin/prepare', {
          company: { name: 'Acme Panels', linkedinUrl: PAGE },
          people: [
            person('Ravi Kumar', 'ravi-kumar-12ab', 'Project Manager'),
            person('Dr. Priya Sharma, MBA (She/Her) 🚀', 'priya-sharma', 'VP Marketing'),
            person('Madonna', 'madonna'),
            person('Meera Iyer', 'meera-iyer-7', 'Analyst'),
            person('Sam Lee', 'sam-lee-9'),
          ],
        })
        .expect(200)
    ).body;
    expect(prep.company).toMatchObject({ id: acmeId, name: 'Acme Panels Pvt. Ltd.', domain: 'acme.test' });
    expect(prep.company.reasons).toContain('linkedin');
    expect(prep.email).toEqual({ domain: 'acme.test', domainSource: 'emails', pattern: '{first}.{last}', patternSource: 'detected', basedOn: 'jane.doe@acme.test' });
    expect(prep).toMatchObject({ canAdd: true, canCreateCompany: true });
    const by = Object.fromEntries(prep.people.map((p: { firstName: string }) => [p.firstName, p]));
    expect(by.Ravi).toMatchObject({ linkedinUrl: 'https://www.linkedin.com/in/ravi-kumar-12ab', lastName: 'Kumar', jobTitle: 'Project Manager', email: 'ravi.kumar@acme.test', emailState: 'ok', existing: null, emailStatus: { status: null } });
    // Titles, letters after the name, pronouns and emoji are not part of the name or the address.
    expect(by.Priya).toMatchObject({ lastName: 'Sharma', email: 'priya.sharma@acme.test', emailState: 'ok' });
    expect(by.Madonna).toMatchObject({ email: null, emailState: 'missing_name' });
    // Saved before (at another company): matched by the LinkedIn profile, however the link was written.
    expect(by.Meera.existing).toMatchObject({ name: 'Meera Iyer', company: { id: otherId, name: 'Globex Research' }, visible: true });
    // The built address belongs to an inbound lead already, so it is left out.
    expect(by.Sam).toMatchObject({ email: null, emailState: 'taken' });
  });

  it('builds emails with a chosen pattern and domain when the company has none', async () => {
    const prep = (await ext().post('/extension/linkedin/prepare', { companyId: otherId, people: [person('Lee Wong', 'lee-wong')] }).expect(200)).body;
    expect(prep.company).toMatchObject({ id: otherId, domain: 'globex.test' });
    expect(prep.email).toMatchObject({ domain: 'globex.test', pattern: null });
    expect(prep.people[0]).toMatchObject({ email: null, emailState: 'no_pattern' });
    const chosen = (await ext().post('/extension/linkedin/prepare', { companyId: otherId, pattern: '{f}{last}', people: [person('Lee Wong', 'lee-wong')] }).expect(200)).body;
    expect(chosen.email).toMatchObject({ domain: 'globex.test', pattern: '{f}{last}', patternSource: 'chosen' });
    expect(chosen.people[0]).toMatchObject({ email: 'lwong@globex.test', emailState: 'ok' });
  });

  it('checks the built emails now: Verified when the mail server knows the mailbox', async () => {
    const res = (await ext().post('/extension/linkedin/check-emails', { emails: ['ravi.kumar@acme.test', 'priya.sharma@acme.test'] }).expect(200)).body;
    expect(res['ravi.kumar@acme.test']).toMatchObject({ status: 'valid' });
    expect(res['priya.sharma@acme.test']).toMatchObject({ status: 'invalid' });
    // Nothing was sent: the conversation stops before DATA.
    expect(mx.commands.some((c) => c.toUpperCase().startsWith('DATA'))).toBe(false);
  });

  it('adds only the ticked people as employees of the company, who show in Contacts too', async () => {
    const res = (
      await ext()
        .post('/extension/linkedin/add', {
          companyId: acmeId,
          people: [
            { ...person('Ravi Kumar', 'ravi-kumar-12ab', 'Project Manager'), email: 'ravi.kumar@acme.test' },
            { ...person('Dr. Priya Sharma, MBA (She/Her)', 'priya-sharma', 'VP Marketing') },
            { ...person('Meera Iyer', 'meera-iyer-7') },
          ],
          pattern: '{first}.{last}',
          basedOn: 'jane.doe@acme.test',
          sourceUrl: PAGE,
        })
        .expect(200)
    ).body;
    expect(res.company).toEqual({ id: acmeId, name: 'Acme Panels Pvt. Ltd.' });
    // Ravi's address was checked a moment ago: the result is kept on the new employee instead of a second check.
    expect(res).toMatchObject({ queued: 0, checked: 1 });
    const [ravi, priya, meera] = res.results;
    expect(ravi).toMatchObject({ name: 'Ravi Kumar', outcome: 'added', email: 'ravi.kumar@acme.test' });
    expect(priya).toMatchObject({ name: 'Priya Sharma', outcome: 'added', email: null });
    // The organisation's duplicate rule (ADR 0118): blocked outright, with the record named.
    expect(meera).toMatchObject({ outcome: 'duplicate', duplicate: { name: 'Meera Iyer', company: { name: 'Globex Research' } } });
    expect(meera.message).toContain('Meera Iyer at Globex Research');

    const saved = (await http.get(`/contacts/${ravi.contactId}`).expect(200)).body;
    expect(saved.emailStatus).toBe('valid');
    expect(saved).toMatchObject({ firstName: 'Ravi', lastName: 'Kumar', jobTitle: 'Project Manager', email: 'ravi.kumar@acme.test', linkedinUrl: 'https://www.linkedin.com/in/ravi-kumar-12ab', company: { id: acmeId } });
    expect(saved.remarks).toContain('Added from LinkedIn with the SampForce browser extension');
    expect(saved.remarks).toContain(PAGE);
    // Employees are contacts: the same people are in Contacts, and under the company.
    const contacts = (await http.get('/contacts?q=Sharma').expect(200)).body.items;
    expect(contacts.map((c: { firstName: string; company: { id: string } | null }) => [c.firstName, c.company?.id])).toEqual([['Priya', acmeId]]);
    const ofCompany = (await http.get(`/contacts?companyId=${acmeId}&pageSize=50`).expect(200)).body.items.map((c: { firstName: string }) => c.firstName).sort();
    expect(ofCompany).toEqual(expect.arrayContaining(['Jane', 'Priya', 'Ravi']));

    // The built address is in the Email Verifier, marked as built from the pattern, with its Verified result kept.
    const status = (await ext().post('/extension/linkedin/email-status', { emails: ['ravi.kumar@acme.test'] }).expect(200)).body['ravi.kumar@acme.test'];
    expect(status).toMatchObject({ status: 'valid', guessed: true, guessPattern: '{first}.{last}', guessFrom: 'jane.doe@acme.test' });

    // Added twice: refused, and the page now shows them as already in SampForce.
    const again = (await ext().post('/extension/linkedin/add', { companyId: acmeId, people: [person('Ravi Kumar', 'ravi-kumar-12ab')], sourceUrl: PAGE }).expect(200)).body;
    expect(again.results[0]).toMatchObject({ outcome: 'duplicate', duplicate: { name: 'Ravi Kumar' } });
    const prep = (await ext().post('/extension/linkedin/prepare', { companyId: acmeId, people: [person('Ravi Kumar', 'ravi-kumar-12ab')] }).expect(200)).body;
    expect(prep.people[0].existing).toMatchObject({ id: ravi.contactId });
  });

  it('refuses links that are not LinkedIn profiles, and too many people at once', async () => {
    const bad = (await ext().post('/extension/linkedin/add', { companyId: acmeId, people: [{ fullName: 'X Y', linkedinUrl: 'https://example.com/in/x' }], sourceUrl: PAGE }).expect(400)).body;
    expect(bad.error.code).toBe('VALIDATION_FAILED');
    const many = Array.from({ length: 26 }, (_, i) => person(`P ${i}`, `p-${i}`));
    await ext().post('/extension/linkedin/add', { companyId: acmeId, people: many, sourceUrl: PAGE }).expect(400);
    await ext().post('/extension/linkedin/add', { companyId: '00000000-0000-4000-8000-000000000000', people: [person('A B', 'a-b')], sourceUrl: PAGE }).expect(404);
  });

  it('finds companies by name and creates a missing one, never a second copy', async () => {
    const found = (await ext().get('/extension/linkedin/companies?q=globex').expect(200)).body;
    expect(found.map((c: { name: string }) => c.name)).toEqual(['Globex Research']);
    const dup = (await ext().post('/extension/linkedin/companies', { name: 'Globex Research Ltd', linkedinUrl: 'https://www.linkedin.com/company/globex/' }).expect(409)).body;
    expect(dup.error.code).toBe('DUPLICATE_COMPANY');
    const created = (await ext().post('/extension/linkedin/companies', { name: 'Initech Labs', linkedinUrl: 'https://www.linkedin.com/company/initech-labs/people/' }).expect(201)).body;
    expect(created).toMatchObject({ name: 'Initech Labs' });
    const prep = (await ext().post('/extension/linkedin/prepare', { company: { name: 'Initech', linkedinUrl: 'https://www.linkedin.com/company/initech-labs/' }, people: [] }).expect(200)).body;
    expect(prep.company).toMatchObject({ id: created.id, reasons: ['linkedin'] });
  });

  it('lets a viewer look but not add', async () => {
    const viewer = await inviteMember(app, owner, 'viewer');
    const t = (await api(viewer).post('/extension/connections', { name: 'Viewer' }).expect(201)).body.token as string;
    expect((await ext(t).get('/extension/me').expect(200)).body.linkedin).toEqual({ canAdd: false, canCreateCompany: false });
    await ext(t).post('/extension/linkedin/add', { companyId: acmeId, people: [person('A B', 'a-b')], sourceUrl: PAGE }).expect(403);
    await ext(t).post('/extension/linkedin/companies', { name: 'Nope Inc' }).expect(403);
    await ext(t).post('/extension/linkedin/check-emails', { emails: ['a@acme.test'] }).expect(403);
  });
});
