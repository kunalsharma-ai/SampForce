import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MasterMatcher, tidyMasterName } from '@dealflow/types';
import { PrismaService } from '../src/common/prisma.service';
import { MasterDataService } from '../src/master-data/master-data.service';
import { api, asTenant, inviteMember, registerUser, startApp, type TestUser } from './helpers';

/*
 * ADR 0151: Master Data as the one source of truth. Geography from the bundled data, one Designation list (job titles
 * merged in as other names), rule-based matching of incoming values, the approval queue for new industries,
 * departments and designations, merging duplicates, and campaign targeting from the Industry → Department →
 * Designation lists.
 */
describe('master data approvals, matching and geography', () => {
  let app: INestApplication;
  let owner: TestUser;
  let http: ReturnType<typeof api>;
  let member: ReturnType<typeof api>;

  const values = async (kind: string, extra = '') => (await http.get(`/master-data/values?kind=${kind}${extra}`).expect(200)).body.rows as { id: string; name: string; aliases: string[]; parentIds: string[]; usage: number; source: string }[];
  const pending = async (q = '') => (await http.get(`/master-data/pending${q}`).expect(200)).body;
  const contact = async (email: string) => {
    const page = (await http.get(`/contacts?q=${encodeURIComponent(email)}`).expect(200)).body;
    return (page.data ?? page.items ?? page)[0] as { id: string; jobTitle: string | null; department: string | null };
  };

  beforeAll(async () => {
    app = await startApp();
    owner = await registerUser(app, 'Approvals Org');
    http = api(owner);
    member = api(await inviteMember(app, owner, 'member'));
  });

  afterAll(async () => {
    await app.close();
  });

  it('tidies broken names and matches short forms, spelling slips, word order and several values in one, by rules', () => {
    expect(tidyMasterName('Shipping & Receiving ClerkÂ')).toBe('Shipping & Receiving Clerk');
    expect(tidyMasterName('Buyer â€“ Fashion - Clothing')).toBe('Buyer – Fashion - Clothing');
    expect(tidyMasterName('Ceo')).toBe('CEO');
    const m = new MasterMatcher([
      { id: '1', name: 'Chief Executive Officer', aliases: ['CEO'] },
      { id: '2', name: 'Business Development Manager' },
      { id: '3', name: 'Head of Sales' },
      { id: '4', name: 'Founder' },
      { id: '5', name: 'Senior Project Manager' },
    ]);
    expect(m.listed('ceo')).toMatchObject({ id: '1', how: 'alias' });
    expect(m.listed('Sales Head')).toMatchObject({ id: '3', how: 'word_order' });
    expect(m.listed('Sr. Project Manager')).toMatchObject({ id: '5', how: 'abbreviation' });
    expect(m.resolve('Bussiness Development Manager')).toMatchObject({ status: 'suggest', suggestions: [expect.objectContaining({ id: '2', how: 'spelling' })] });
    const both = m.resolve('Founder / CEO');
    expect(both.status).toBe('suggest');
    expect(both.parts.map((p) => p.name)).toEqual(['Founder', 'Chief Executive Officer']);
    const long = m.resolve('Senior Project Manager - APAC Region and Global Key Accounts Team');
    expect(long.long).toBe(true);
    expect(long.suggestions[0]).toMatchObject({ id: '5', how: 'contains' });
    expect(m.resolve('Underwater Basket Weaver').status).toBe('new');
  });

  it('shows every country with its codes and flag data, its states and its cities, joined with added places and usage', async () => {
    const countries = (await http.get('/master-data/geo/countries?limit=500').expect(200)).body;
    expect(countries.total).toBeGreaterThan(240);
    const india = countries.rows.find((c: { code: string }) => c.code === 'IN');
    expect(india).toMatchObject({ name: 'India', alpha3: 'IND', dialCode: '+91', currency: 'INR', custom: false });
    expect(india.states).toBeGreaterThan(30);
    expect(india.cities).toBeGreaterThan(1000);
    expect((await http.get('/master-data/geo/countries?q=ind').expect(200)).body.rows.map((c: { code: string }) => c.code)).toEqual(expect.arrayContaining(['IN', 'ID']));

    await http.post('/companies', { name: 'Geo Panels', country: 'IN', state: 'Maharashtra', city: 'Pune' }).expect(201);
    const states = (await http.get('/master-data/geo/states?country=IN&limit=100').expect(200)).body;
    const mh = states.rows.find((s: { name: string }) => s.name === 'Maharashtra');
    expect(mh).toMatchObject({ code: 'MH', usage: 1 });
    expect(mh.cities).toBeGreaterThan(50);
    // The state in use comes first.
    expect(states.rows[0].name).toBe('Maharashtra');

    await http.post('/master-data/values', { kind: 'CITY', name: 'Hinjewadi Phase 4', countryCode: 'IN', regionCode: 'MH' }).expect(201);
    const cities = (await http.get('/master-data/geo/cities?country=IN&state=MH&limit=500').expect(200)).body;
    expect(cities.rows[0]).toMatchObject({ name: 'Pune', usage: 1, regionName: 'Maharashtra' });
    expect(cities.rows.map((c: { name: string }) => c.name)).toEqual(expect.arrayContaining(['Mumbai', 'Nagpur', 'Hinjewadi Phase 4']));
    expect(cities.rows.find((c: { name: string }) => c.name === 'Hinjewadi Phase 4')).toMatchObject({ custom: true });
    expect(cities.rows.every((c: { regionName: string | null }) => c.regionName === 'Maharashtra')).toBe(true);
    const search = (await http.get('/master-data/geo/cities?country=IN&q=thane').expect(200)).body;
    expect(search.rows[0].name).toMatch(/^Th[aā]ne$/);
  });

  it('has one Designation list: job titles of an older workspace become other names of their designations, records untouched', async () => {
    const older = await registerUser(app, 'Older Org');
    const o = api(older);
    await o.get('/master-data/values?kind=INDUSTRY').expect(200); // seeds the lists
    const bdm = (await o.get('/master-data/values?kind=DESIGNATION&q=business development manager').expect(200)).body.rows.find((r: { name: string }) => r.name === 'Business Development Manager');
    expect(bdm.aliases).toContain('BDM');
    // A workspace from before: its own job title list, and a contact with a job title.
    await o.post('/contacts', { firstName: 'Old', lastName: 'Record', email: 'old.record@older.test', jobTitle: 'Biz Dev Mgr' }).expect(201);
    await asTenant(older.tenantId, async (tx) => {
      await tx.masterValue.create({ data: { tenantId: older.tenantId, kind: 'JOB_TITLE', name: 'Biz Dev Mgr', key: 'biz dev mgr', scope: '', parentIds: [bdm.id], source: 'user' } });
      await tx.masterValue.create({ data: { tenantId: older.tenantId, kind: 'JOB_TITLE', name: 'Growth Hacker', key: 'growth hacker', scope: '', parentIds: [], source: 'user' } });
      await tx.masterDataState.updateMany({ where: { tenantId: older.tenantId }, data: { seedVersion: 1 } });
    });
    // The next seeding (a new version) merges them.
    await app.get(PrismaService).run({ tenantId: older.tenantId }, (tx) => app.get(MasterDataService).ensureSeed(tx, older.tenantId), { timeoutMs: 120_000 });
    expect(await asTenant(older.tenantId, (tx) => tx.masterValue.count({ where: { tenantId: older.tenantId, kind: 'JOB_TITLE' } }))).toBe(0);
    const merged = (await o.get('/master-data/values?kind=DESIGNATION&q=business development manager').expect(200)).body.rows.find((r: { name: string }) => r.name === 'Business Development Manager');
    expect(merged.aliases).toEqual(expect.arrayContaining(['BDM', 'Biz Dev Mgr']));
    // A job title that meant no designation is a designation now.
    expect((await o.get('/master-data/values?kind=DESIGNATION&q=growth hacker').expect(200)).body.rows.map((r: { name: string }) => r.name)).toContain('Growth Hacker');
    // The contact keeps what it had, and counts as a Business Development Manager.
    const page = (await o.get('/contacts?q=old.record').expect(200)).body;
    expect((page.data ?? page.items ?? page)[0].jobTitle).toBe('Biz Dev Mgr');
    const withUsage = (await o.get('/master-data/values?kind=DESIGNATION&withUsage=true&q=business development manager').expect(200)).body.rows.find((r: { name: string }) => r.name === 'Business Development Manager');
    expect(withUsage.usage).toBe(1);
    // The Job title list is gone.
    await o.get('/master-data/values?kind=JOB_TITLE').expect(400);
  });

  it('checks an import against Master Data: listed values standardised, new ones held for approval, choices applied', async () => {
    const csv = [
      'Company name,Industry,Employee name,Employee email,Employee department,Employee designation',
      'Alpha Panels,market research industry,Asha Iyer,asha@alpha-panels.test,Business Development & Sales,CEO',
      'Beta Clinical,Clinical Research Technology,Ben Roy,ben@beta-clinical.test,Strategic Alliances Desk,Global Research Operations Head',
      'Gamma Data,Market Research,Gita Das,gita@gamma-data.test,HR,Bussiness Development Manager',
      'Delta Labs,Market Research,Dev Shah,dev@delta-labs.test,IT,Founder / CEO',
    ].join('\n');
    // The check (dry run) lists every value the lists do not have, with the closest listed ones.
    const check = (await http.post('/imports', { entity: 'companies_contacts', csv, autoMap: true, dryRun: true }).expect(200)).body;
    const by = (v: string) => check.masterChecks.find((c: { value: string }) => c.value === v);
    expect(check.masterChecks.map((c: { value: string }) => c.value).sort()).toEqual(['Bussiness Development Manager', 'Clinical Research Technology', 'Founder / CEO', 'Global Research Operations Head', 'Strategic Alliances Desk']);
    expect(by('Bussiness Development Manager').resolution.suggestions[0]).toMatchObject({ name: 'Business Development Manager', how: 'spelling' });
    expect(by('Founder / CEO').resolution.parts.map((p: { name: string }) => p.name)).toEqual(['Founder', 'Chief Executive Officer']);
    expect(by('Clinical Research Technology').resolution.suggestions[0].name).toBe('Clinical Research');
    expect(by('Clinical Research Technology').choice).toBe('hold');
    // Nothing waits for approval after a check.
    expect((await pending('?kind=INDUSTRY')).rows.map((r: { name: string }) => r.name)).not.toContain('Clinical Research Technology');

    const done = (
      await http
        .post('/imports', {
          entity: 'companies_contacts', csv, autoMap: true, fileName: 'crm-leads.xlsx',
          masterChoices: [
            { kind: 'DESIGNATION', value: 'Bussiness Development Manager', action: 'map', target: 'Business Development Manager' },
            { kind: 'DESIGNATION', value: 'Founder / CEO', action: 'map', target: 'Founder' },
          ],
        })
        .expect(200)
    ).body;
    expect(done).toMatchObject({ contactsCreated: 4, masterHeld: 3, masterAdded: 0, errors: [] });
    // Listed values were saved the way Master Data writes them.
    const asha = await contact('asha@alpha-panels.test');
    expect(asha).toMatchObject({ jobTitle: 'Chief Executive Officer', department: 'Sales & Business Development Department' });
    expect(await contact('gita@gamma-data.test')).toMatchObject({ jobTitle: 'Business Development Manager', department: 'Human Resource Department' });
    expect((await contact('dev@delta-labs.test')).jobTitle).toBe('Founder');
    // Held values are left out of the record until someone decides.
    expect(await contact('ben@beta-clinical.test')).toMatchObject({ jobTitle: null, department: null });
    const companies = (await http.get('/companies?q=Alpha Panels').expect(200)).body;
    expect((companies.data ?? companies.items ?? companies)[0].industry).toBe('Market Research');

    // The administrators are told.
    const notes = (await http.get('/notifications').expect(200)).body.items as { type: string; title: string; body: string }[];
    expect(notes.find((n) => n.type === 'master_data.pending')!.title).toMatch(/we have identified new master data entries during your import/);

    const queue = await pending();
    const names = queue.rows.map((r: { name: string }) => r.name);
    expect(names).toEqual(expect.arrayContaining(['Clinical Research Technology', 'Strategic Alliances Desk', 'Global Research Operations Head']));
    const industry = queue.rows.find((r: { name: string }) => r.name === 'Clinical Research Technology');
    expect(industry).toMatchObject({ kind: 'INDUSTRY', source: 'import', heldRecords: 1, fileName: 'crm-leads.xlsx' });
    const dept = queue.rows.find((r: { name: string }) => r.name === 'Strategic Alliances Desk');
    const title = queue.rows.find((r: { name: string }) => r.name === 'Global Research Operations Head');
    expect(queue.counts.PENDING).toBeGreaterThanOrEqual(3);

    // Approve the industry, map the department, reject the designation: one call, as bulk mapping does.
    const research = (await values('DEPARTMENT', '&q=research')).find((r) => r.name.includes('Research'))!;
    const res = (
      await http
        .post('/master-data/pending/decide', {
          decisions: [
            { id: industry.id, action: 'approve' },
            { id: dept.id, action: 'map', targetId: research.id },
            { id: title.id, action: 'reject' },
          ],
        })
        .expect(200)
    ).body;
    expect(res).toMatchObject({ decided: 3, errors: [] });
    expect((await values('INDUSTRY')).find((r) => r.name === 'Clinical Research Technology')).toMatchObject({ source: 'import' });
    const beta = (await http.get('/companies?q=Beta Clinical').expect(200)).body;
    expect((beta.data ?? beta.items ?? beta)[0]).toMatchObject({ industry: 'Clinical Research Technology' });
    expect(await contact('ben@beta-clinical.test')).toMatchObject({ department: research.name, jobTitle: null });
    // The imported spelling is now another name of the department: the next import maps it by itself.
    expect((await values('DEPARTMENT', '&q=research')).find((r) => r.id === research.id)!.aliases).toContain('Strategic Alliances Desk');
    const next = (await http.post('/imports', { entity: 'contacts', csv: 'First name,Email,Department\nNia,nia@next.test,strategic alliances desk', autoMap: true }).expect(200)).body;
    expect(next.masterHeld).toBe(0);
    expect((await contact('nia@next.test')).department).toBe(research.name);

    // Decided values show in history with who decided.
    const decidedRows = (await pending('?status=all')).rows.filter((r: { decidedBy: string | null }) => r.decidedBy);
    expect(decidedRows.map((r: { status: string }) => r.status).sort()).toEqual(expect.arrayContaining(['APPROVED', 'MAPPED', 'REJECTED']));
  });

  it('finds values typed or extracted onto records that the lists lack, and maps, approves or rejects them there too', async () => {
    await http.post('/contacts', { firstName: 'Ravi', email: 'ravi@scan.test', jobTitle: 'Chief Vibes Curator', department: 'Vibes Engineering Guild' }).expect(201);
    const queue = (await http.post('/master-data/pending/scan').expect(200)).body;
    const happy = queue.rows.find((r: { name: string }) => r.name === 'Chief Vibes Curator');
    expect(happy).toMatchObject({ kind: 'DESIGNATION', source: 'records', onRecords: 1 });
    const later = queue.rows.find((r: { name: string }) => r.name === 'Vibes Engineering Guild');
    await http.post('/master-data/pending/decide', { decisions: [{ id: later.id, action: 'later' }] }).expect(200);
    expect((await pending('?status=LATER')).rows.map((r: { name: string }) => r.name)).toContain('Vibes Engineering Guild');

    // Approving with a tidier name puts that name on the records too.
    await http.post('/master-data/pending/decide', { decisions: [{ id: happy.id, action: 'approve', name: 'Chief Vibes Curator (CVC)' }] }).expect(200);
    expect((await contact('ravi@scan.test')).jobTitle).toBe('Chief Vibes Curator (CVC)');
    // Rejecting can also take a value off the records.
    await http.post('/contacts', { firstName: 'Zed', email: 'zed@scan.test', jobTitle: 'Ninja Rockstar Guru' }).expect(201);
    const ninja = (await http.post('/master-data/pending/scan').expect(200)).body.rows.find((r: { name: string }) => r.name === 'Ninja Rockstar Guru');
    await http.post('/master-data/pending/decide', { decisions: [{ id: ninja.id, action: 'reject', clearRecords: true }] }).expect(200);
    expect((await contact('zed@scan.test')).jobTitle).toBeNull();
    // A rejected value is not asked about again.
    expect((await http.post('/master-data/pending/scan').expect(200)).body.rows.map((r: { name: string }) => r.name)).not.toContain('Ninja Rockstar Guru');
    // People who are not administrators see the queue but cannot decide.
    await member.post('/master-data/pending/decide', { decisions: [{ id: later.id, action: 'approve' }] }).expect(403);
  });

  it('finds possible duplicates and merges one into another without losing records', async () => {
    const a = (await http.post('/master-data/values', { kind: 'DESIGNATION', name: 'Panel Recruitment Executive' }).expect(201)).body;
    const b = (await http.post('/master-data/values', { kind: 'DESIGNATION', name: 'Panel Recruitmnt Executive' }).expect(201)).body;
    const pairs = (await http.get('/master-data/duplicates?kind=DESIGNATION').expect(200)).body as { a: { id: string }; b: { id: string }; how: string }[];
    expect(pairs.some((p) => [p.a.id, p.b.id].sort().join() === [a.id, b.id].sort().join())).toBe(true);
    await http.post('/contacts', { firstName: 'Mo', email: 'mo@merge.test', jobTitle: 'Panel Recruitmnt Executive' }).expect(201);
    const merged = (await http.post(`/master-data/values/${b.id}/merge`, { targetId: a.id }).expect(200)).body;
    expect(merged).toMatchObject({ recordsUpdated: 1, target: { id: a.id } });
    expect((await contact('mo@merge.test')).jobTitle).toBe('Panel Recruitment Executive');
    const kept = (await values('DESIGNATION', '&q=panel recruitment')).find((r) => r.id === a.id)!;
    expect(kept.aliases).toContain('Panel Recruitmnt Executive');
    expect((await values('DESIGNATION', '&q=recruitmnt')).find((r) => r.id === b.id)).toBeUndefined();
    await member.post(`/master-data/values/${a.id}/merge`, { targetId: a.id }).expect(403);
  });

  it('targets a campaign by Industry → Department → Designation from Master Data, other names included', async () => {
    const audience = (body: object) => http.post('/email-campaigns/audience', body).expect(200).then((r) => r.body);
    const byIndustry = await audience({ industries: ['Market Research'] });
    const emails = byIndustry.rows.map((r: { email: string }) => r.email);
    expect(emails).toEqual(expect.arrayContaining(['asha@alpha-panels.test', 'gita@gamma-data.test']));
    expect(emails).not.toContain('ben@beta-clinical.test');
    const narrowed = await audience({ industries: ['Market Research'], departments: ['Sales & Business Development Department'], designations: ['Chief Executive Officer'] });
    expect(narrowed.rows.map((r: { email: string }) => r.email)).toEqual(['asha@alpha-panels.test']);
    // A record written "CEO" is a Chief Executive Officer.
    await http.post('/contacts', { firstName: 'Cy', email: 'cy@ceo.test', jobTitle: 'CEO' }).expect(201);
    const byRole = await audience({ designations: ['Chief Executive Officer'] });
    expect(byRole.rows.map((r: { email: string }) => r.email)).toEqual(expect.arrayContaining(['asha@alpha-panels.test', 'cy@ceo.test']));
    expect(byRole.facets.designations).toEqual(['Chief Executive Officer']);
  });
});
