import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, asTenant, registerUser, startApp, workspacePerson, type TestUser } from './helpers';

/**
 * The duplicate rule (ADR 0118): a company's name, website, email domain, emails, phones and LinkedIn page, and an
 * employee's emails, phones and LinkedIn profile, are saved once in the organisation, across all its workspaces and
 * every way in. Names and designations of employees may repeat. Other organisations never count.
 */
describe('duplicate rule', () => {
  let app: INestApplication;
  let owner: TestUser;
  let http: ReturnType<typeof api>;
  let exec: TestUser & { userId: string; workspaceId: string };
  let acme: { id: string; leadNumber: string; name: string };

  beforeAll(async () => {
    app = await startApp();
    owner = await registerUser(app, 'Duplicate Rule Research');
    http = api(owner);
    exec = await workspacePerson(app, owner, 'EXECUTIVE', 'Esha Executive');
    acme = (
      await http
        .post('/companies', {
          name: 'Acme Analytics Pvt. Ltd.',
          websites: [{ value: 'https://www.acme-analytics.test' }],
          emails: [{ value: 'hello@acme-analytics.test' }, { value: 'acme.desk@gmail.com' }],
          phones: [{ value: '+91 98765 43210' }],
          linkedinUrls: [{ value: 'https://www.linkedin.com/company/acme-analytics/' }],
        })
        .expect(201)
    ).body;
  });
  afterAll(async () => {
    await app.close();
  });

  describe('companies', () => {
    it('refuses the same company by name, website, email domain, email, phone or LinkedIn, naming the saved one', async () => {
      const byName = (await http.post('/companies', { name: 'ACME ANALYTICS' }).expect(409)).body.error;
      expect(byName).toMatchObject({ code: 'DUPLICATE_COMPANY', details: [{ path: 'name' }] });
      expect(byName.message).toContain(acme.leadNumber);
      expect(byName.message).toContain('owned by User Duplicate Rule Research');
      expect(byName.duplicates).toEqual([expect.objectContaining({ id: acme.id, reasons: ['name'], visible: true })]);

      const site = (await http.post('/companies', { name: 'Other One', websites: [{ value: 'acme-analytics.test/about' }] }).expect(409)).body.error;
      expect(site.details).toEqual(expect.arrayContaining([{ path: 'websites.0.value', message: `This website or email domain already belongs to ${acme.leadNumber} Acme Analytics Pvt. Ltd.` }]));
      // A work email on the company's domain means the same company; a free-mail domain does not, but the address does.
      const domain = (await http.post('/companies', { name: 'Other Two', emails: [{ value: 'sales@acme-analytics.test' }] }).expect(409)).body.error;
      expect(domain.details[0]).toMatchObject({ path: 'emails.0.value' });
      await http.post('/companies', { name: 'Other Three', emails: [{ value: 'someone@gmail.com' }] }).expect(201);
      await http.post('/companies', { name: 'Other Four', emails: [{ value: 'x@y.test' }, { value: 'ACME.desk@gmail.com' }] }).expect(409);
      const phone = (await http.post('/companies', { name: 'Other Five', phones: [{ value: '098765 43210' }] }).expect(409)).body.error;
      expect(phone.details[0]).toMatchObject({ path: 'phones.0.value' });
      await http.post('/companies', { name: 'Other Six', linkedinUrl: 'https://linkedin.com/company/acme-analytics' }).expect(409);
    });

    it('applies across every workspace, even to companies the person cannot open, and never across organisations', async () => {
      // The executive cannot see the Super Workspace's company, but cannot add it again either.
      await api(exec).get(`/companies/${acme.id}`).expect(404);
      const refused = (await api(exec).post('/companies', { name: 'Acme Analytics Limited' }).expect(409)).body.error;
      expect(refused.code).toBe('DUPLICATE_COMPANY');
      expect(refused.duplicates[0]).toMatchObject({ id: acme.id, visible: false, name: 'Acme Analytics Pvt. Ltd.' });
      expect(refused.duplicates[0]).not.toHaveProperty('primaryEmail');
      // The lead form refuses it too, and saves nothing of it.
      const lead = (await api(exec).post('/company-leads', { company: { name: 'Acme Analytics' }, employees: [{ firstName: 'New', email: 'new.person@elsewhere.test' }] }).expect(409)).body.error;
      expect(lead.details[0].path).toBe('name');
      expect((await http.post('/contacts/check-duplicates', { emails: ['new.person@elsewhere.test'] }).expect(200)).body).toEqual([]);

      // Another client organisation keeps its own data.
      const other = await registerUser(app, 'Another Client Org');
      await api(other).post('/companies', { name: 'Acme Analytics', websites: [{ value: 'https://acme-analytics.test' }] }).expect(201);
    });

    it('checks only what an edit adds, so old duplicates can still be edited', async () => {
      const beta = (await http.post('/companies', { name: 'Beta Panels', websites: [{ value: 'https://beta-panels.test' }] }).expect(201)).body;
      const taken = (await http.patch(`/companies/${beta.id}`, { websites: [{ value: 'https://beta-panels.test' }, { value: 'https://acme-analytics.test' }] }).expect(409)).body.error;
      expect(taken.details).toEqual([{ path: 'websites.1.value', message: expect.any(String) }]);
      await http.patch(`/companies/${beta.id}`, { name: 'Acme Analytics' }).expect(409);
      await http.patch(`/companies/${beta.id}`, { name: 'Beta Panels India', industry: 'Market research' }).expect(200);

      // Two companies saved alike before the rule: each can still change its other details.
      await asTenant(owner.tenantId, (tx) => tx.company.update({ where: { id: beta.id }, data: { name: 'Acme Analytics', nameKey: 'acme analytics' } }));
      await http.patch(`/companies/${beta.id}`, { industry: 'Panels', notes: 'Old copy' }).expect(200);
      await http.patch(`/companies/${beta.id}`, { name: 'Acme Analytics (old copy)' }).expect(200);
    });

    it('lets only one of several identical saves at the same moment through', async () => {
      const results = await Promise.all(Array.from({ length: 5 }, () => http.post('/companies', { name: 'Gamma Fieldwork Solutions' })));
      expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409]);
    });
  });

  describe('employees', () => {
    it('refuses an email, phone or LinkedIn already saved for an employee at any company; names may repeat', async () => {
      const delta = (await http.post('/companies', { name: 'Delta Insights' }).expect(201)).body;
      const priya = (await http.post('/contacts', { firstName: 'Priya', lastName: 'Nair', jobTitle: 'Procurement Manager', companyId: acme.id, email: 'priya.nair@acme-analytics.test', phone: '+91 99887 76655', linkedinUrl: 'https://www.linkedin.com/in/priya-nair' }).expect(201)).body;

      const email = (await http.post('/contacts', { firstName: 'Someone', companyId: delta.id, email: 'PRIYA.NAIR@acme-analytics.test' }).expect(409)).body.error;
      expect(email).toMatchObject({ code: 'DUPLICATE_EMPLOYEE', duplicates: [expect.objectContaining({ id: priya.id, company: { id: acme.id, name: 'Acme Analytics Pvt. Ltd.' } })] });
      expect(email.message).toContain('Priya Nair at Acme Analytics Pvt. Ltd.');
      expect(email.details).toEqual(expect.arrayContaining([expect.objectContaining({ path: 'email' })]));
      await http.post('/contacts', { firstName: 'Someone', companyId: delta.id, phones: [{ value: '09988776655' }] }).expect(409);
      await http.post('/contacts', { firstName: 'Someone', companyId: delta.id, linkedinUrl: 'https://linkedin.com/in/priya-nair/' }).expect(409);
      // Without a company, and from another workspace, it is the same.
      await api(exec).post('/contacts', { firstName: 'Priya', email: 'priya.nair@acme-analytics.test' }).expect(409);

      // The same name and designation at another company, with their own details, is fine.
      await http.post('/contacts', { firstName: 'Priya', lastName: 'Nair', jobTitle: 'Procurement Manager', companyId: delta.id, email: 'priya.nair@delta.test' }).expect(201);
    });

    it('checks only what an employee edit adds, and refuses an email moved onto a second employee', async () => {
      const a = (await http.post('/contacts', { firstName: 'Ankit', email: 'ankit@edit.test' }).expect(201)).body;
      const b = (await http.post('/contacts', { firstName: 'Bina', email: 'bina@edit.test' }).expect(201)).body;
      const moved = (await http.patch(`/contacts/${b.id}`, { emails: [{ value: 'bina@edit.test' }, { value: 'ankit@edit.test' }] }).expect(409)).body.error;
      expect(moved.details).toEqual(expect.arrayContaining([{ path: 'emails.1.value', message: expect.stringContaining('Ankit') }]));
      await http.patch(`/contacts/${a.id}`, { jobTitle: 'Research Lead', email: 'ankit@edit.test' }).expect(200);
      await http.patch(`/contacts/${b.id}`, { phone: '+44 20 7946 0101' }).expect(200);
    });

    it('refuses two employees with the same email in one lead form, saving nothing', async () => {
      const res = (await http
        .post('/company-leads', {
          company: { name: 'Epsilon Data' },
          employees: [
            { firstName: 'One', emails: [{ value: 'same@epsilon.test' }] },
            { firstName: 'Two', emails: [{ value: 'same@epsilon.test' }] },
          ],
        })
        .expect(409)).body.error;
      expect(res.details[0].path).toBe('employees.1.emails.0.value');
      expect((await http.post('/companies/check-duplicates', { name: 'Epsilon Data' }).expect(200)).body).toEqual([]);
    });
  });

  describe('imports and conversions', () => {
    it('reuses the organisation’s companies, joins rows that share a website and never imports a known employee', async () => {
      const csv = [
        'Company name,Website,Employee name,Employee email,Employee phone',
        'Acme Analytics,,Ravi Kumar,ravi@acme-analytics.test,',
        'Zeta Surveys,https://zeta-surveys.test,Zoe,zoe@zeta-surveys.test,',
        'Zeta Surveys Private Limited Co,https://www.zeta-surveys.test,Zack,zack@zeta-surveys.test,',
        'Delta Insights,,Copy of Priya,priya.nair@acme-analytics.test,',
      ].join('\n');
      const res = (await http.post('/imports', { entity: 'companies_contacts', csv, autoMap: true, duplicateStrategy: 'create' }).expect(200)).body;
      expect(res).toMatchObject({ companiesCreated: 1, companiesMatched: 2, contactsCreated: 3, skippedDuplicates: 1, errors: [] });
      const zeta = (await http.post('/companies/check-duplicates', { website: 'https://zeta-surveys.test' }).expect(200)).body;
      expect(zeta).toHaveLength(1);

      // A company the importer cannot open is left alone, and its rows are listed.
      const mine = (await api(exec).post('/imports', { entity: 'companies_contacts', csv: 'Company name,Employee name,Employee email\nAcme Analytics,Esha Contact,esha.contact@acme-analytics.test\nEta Mobile,Eta,eta@eta-mobile.test', autoMap: true }).expect(200)).body;
      expect(mine.companiesCreated).toBe(1);
      expect(mine.errors).toEqual([{ row: 2, message: expect.stringContaining('is already in SampForce, owned by User Duplicate Rule Research') }]);
      expect((await http.post('/contacts/check-duplicates', { emails: ['esha.contact@acme-analytics.test'] }).expect(200)).body).toEqual([]);
    });

    it('skips known companies and employees in single-type imports whatever strategy is asked for', async () => {
      const companies = (await http.post('/imports', { entity: 'companies', csv: 'Name,Company phone\nTheta Research,\nNew Name Same Phone,+91 98765 43210', autoMap: true, duplicateStrategy: 'create' }).expect(200)).body;
      expect(companies).toMatchObject({ created: 1, skippedDuplicates: 1 });
      const people = (await http.post('/imports', { entity: 'contacts', csv: 'First name,Email\nRepeat,ankit@edit.test\nFresh,fresh@iota.test', autoMap: true, duplicateStrategy: 'create' }).expect(200)).body;
      expect(people).toMatchObject({ created: 1, skippedDuplicates: 1 });
    });

    it('converts an inbound contact into the employee already saved, not a second one', async () => {
      const lead = (await http.post('/leads', { fullName: 'Priya N', companyName: 'Acme Analytics', email: 'priya.nair@acme-analytics.test' }).expect(201)).body.lead;
      const done = (await http.post(`/leads/${lead.id}/convert`, {}).expect(200)).body;
      expect(done.companyId).toBe(acme.id);
      const priya = (await http.post('/contacts/check-duplicates', { emails: ['priya.nair@acme-analytics.test'] }).expect(200)).body;
      expect(priya).toEqual([expect.objectContaining({ id: done.contactId })]);
    });
  });
});
