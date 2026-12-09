import type { INestApplication } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { classifyTitle, SEED_DEPARTMENTS, SEED_INDUSTRIES } from '@dealflow/types';
import { api, inviteMember, registerUser, startApp, type TestUser } from './helpers';

/*
 * ADR 0126: Master Data lists. Ready-made values, adding from the forms, administration (rename, turn off, delete),
 * usage counts from real companies and contacts, import with preview and export.
 */
describe('master data lists', () => {
  let app: INestApplication;
  let owner: TestUser;
  let http: ReturnType<typeof api>;
  let member: ReturnType<typeof api>;
  let viewer: ReturnType<typeof api>;

  const list = async (kind: string, extra = '') => (await http.get(`/master-data/values?kind=${kind}&withUsage=true${extra}`).expect(200)).body;

  beforeAll(async () => {
    app = await startApp();
    owner = await registerUser(app, 'Master Data Org');
    http = api(owner);
    member = api(await inviteMember(app, owner, 'member'));
    viewer = api(await inviteMember(app, owner, 'viewer'));
  });

  afterAll(async () => {
    await app.close();
  });

  it('starts every workspace with the ready-made lists, departments linked to their designations', async () => {
    const industries = await list('INDUSTRY');
    expect(industries.rows).toHaveLength(new Set(SEED_INDUSTRIES).size);
    expect(industries.rows.map((r: { name: string }) => r.name)).toEqual(expect.arrayContaining(['Market Research', 'BPO & KPO', 'Other Industries']));
    expect(industries.canManage).toBe(true);

    const departments = await list('DEPARTMENT');
    expect(departments.rows).toHaveLength(SEED_DEPARTMENTS.length);
    const bd = departments.rows.find((r: { name: string }) => r.name === 'Business Development');
    const bdDesignations = (await http.get(`/master-data/values?kind=DESIGNATION&parentId=${bd.id}`).expect(200)).body.rows.map((r: { name: string }) => r.name);
    expect(bdDesignations).toEqual(expect.arrayContaining(['Business Development Executive', 'Business Development Manager', 'Head of Business Development']));
    expect(bdDesignations).not.toContain('Project Manager');

    // A designation in two departments is one value with two parents.
    const designations = await list('DESIGNATION');
    const headOfSales = designations.rows.find((r: { name: string }) => r.name === 'Head of Sales');
    expect(headOfSales.parentIds).toHaveLength(2);

    const sizes = await list('COMPANY_SIZE');
    expect(sizes.rows[0]).toMatchObject({ name: '1 Employee', minValue: 1, maxValue: 1 });
    expect(sizes.rows.at(-1)).toMatchObject({ name: '100,000+ Employees', maxValue: null });

    const patterns = await list('EMAIL_PATTERN');
    expect(patterns.rows.find((r: { name: string }) => r.name === 'first.last').pattern).toBe('{first}.{last}');

    // Seeding happens once: reading again adds nothing.
    expect((await list('INDUSTRY')).rows).toHaveLength(industries.rows.length);
  });

  it('lets people who create records add values for everyone, but only administrators change them', async () => {
    const created = (await member.post('/master-data/values', { kind: 'DEPARTMENT', name: 'Strategic Partnerships' }).expect(201)).body;
    expect(created).toMatchObject({ name: 'Strategic Partnerships', source: 'user', active: true, builtIn: false });
    // Everyone sees it at once.
    expect((await viewer.get('/master-data/values?kind=DEPARTMENT&active=true').expect(200)).body.rows.map((r: { name: string }) => r.name)).toContain('Strategic Partnerships');

    // Same name in other case or with "and" for "&": refused as a duplicate.
    await member.post('/master-data/values', { kind: 'DEPARTMENT', name: 'strategic  partnerships' }).expect(409);
    await member.post('/master-data/values', { kind: 'DEPARTMENT', name: 'Finance and Accounts' }).expect(409);

    // A designation added inline with a department that does not exist yet makes the department too.
    const d = (await member.post('/master-data/values', { kind: 'DESIGNATION', name: 'Alliances Lead', parentNames: ['Ecosystem Alliances'] }).expect(201)).body;
    const eco = (await list('DEPARTMENT')).rows.find((r: { name: string }) => r.name === 'Ecosystem Alliances');
    expect(d.parentIds).toEqual([eco.id]);

    await viewer.post('/master-data/values', { kind: 'INDUSTRY', name: 'Quantum Computing' }).expect(403);
    await member.post('/master-data/values', { kind: 'COUNTRY', name: 'Atlantis', code: 'XAT' }).expect(403);
    await member.put(`/master-data/values/${created.id}`, { name: 'Partnerships' }).expect(403);
    await member.del(`/master-data/values/${created.id}`).expect(403);

    // Countries: a code of its own, never one the shipped list has.
    await http.post('/master-data/values', { kind: 'COUNTRY', name: 'India again', code: 'IN' }).expect(409);
    const atl = (await http.post('/master-data/values', { kind: 'COUNTRY', name: 'Atlantis', code: 'xat' }).expect(201)).body;
    expect(atl.code).toBe('XAT');
    // States and cities hang off a country, shipped or own.
    await http.post('/master-data/values', { kind: 'STATE', name: 'Poseidonia', countryCode: 'XAT' }).expect(201);
    await member.post('/master-data/values', { kind: 'CITY', name: 'Navi Mumbai East', countryCode: 'IN', regionCode: 'MH' }).expect(201);
    expect((await http.get('/master-data/values?kind=CITY&countryCode=IN').expect(200)).body.rows.map((r: { name: string }) => r.name)).toEqual(['Navi Mumbai East']);
    await member.post('/master-data/values', { kind: 'CITY', name: 'Nowhere', countryCode: 'QQ' }).expect(400);
  });

  it('accepts custom email patterns with placeholders and refuses ones that cannot make an address', async () => {
    const p = (await member.post('/master-data/values', { kind: 'EMAIL_PATTERN', name: 'Initials and last', pattern: '{FirstInitial}{MiddleInitial}{LastName}@company.com' }).expect(201)).body;
    expect(p.pattern).toBe('{f}{m}{last}');
    // The same pattern written another way is the ready-made one.
    await member.post('/master-data/values', { kind: 'EMAIL_PATTERN', name: 'Initial dot last', pattern: '{firstinitial}.{last}' }).expect(409);
    await member.post('/master-data/values', { kind: 'EMAIL_PATTERN', name: 'Broken', pattern: '{boss}@x' }).expect(400);
    await member.post('/master-data/values', { kind: 'EMAIL_PATTERN', name: 'No names', pattern: 'info' }).expect(400);
  });

  it('counts the companies and contacts that use each value, and lists values on records that no list has', async () => {
    const co = (await http.post('/companies', { name: 'Usage Panels', country: 'IN', industry: 'Market Research', companyType: 'Startup' }).expect(201)).body;
    await http.post('/companies', { name: 'Usage Two', country: 'IN', industry: 'Seaweed Farming' }).expect(201);
    await http.post('/contacts', { firstName: 'Asha', lastName: 'Rao', companyId: co.id, department: 'Strategic Partnerships', jobTitle: 'Partnerships Lead' }).expect(201);
    const industries = (await http.get('/master-data/values?kind=INDUSTRY&withUnlisted=true').expect(200)).body;
    expect(industries.rows.find((r: { name: string }) => r.name === 'Market Research').usage).toBe(1);
    expect(industries.unlisted).toEqual([{ name: 'Seaweed Farming', usage: 1 }]);
    expect((await list('DEPARTMENT')).rows.find((r: { name: string }) => r.name === 'Strategic Partnerships').usage).toBe(1);
    expect((await list('COUNTRY')).rows.find((r: { code: string }) => r.code === 'XAT').usage).toBe(0);
  });

  it('renames a value on the records that use it, refuses to delete one in use, and turns values off instead', async () => {
    const dept = (await list('DEPARTMENT')).rows.find((r: { name: string }) => r.name === 'Strategic Partnerships');
    await http.del(`/master-data/values/${dept.id}`).expect(409);
    const renamed = (await http.put(`/master-data/values/${dept.id}`, { name: 'Strategic Alliances' }).expect(200)).body;
    expect(renamed).toMatchObject({ name: 'Strategic Alliances', usage: 1, recordsUpdated: 1 });
    const contacts = (await http.get('/contacts?q=Asha').expect(200)).body;
    expect((contacts.data ?? contacts.items ?? contacts)[0].department).toBe('Strategic Alliances');

    const off = (await http.put(`/master-data/values/${dept.id}`, { active: false }).expect(200)).body;
    expect(off.active).toBe(false);
    expect((await http.get('/master-data/values?kind=DEPARTMENT&active=true').expect(200)).body.rows.map((r: { name: string }) => r.name)).not.toContain('Strategic Alliances');
    // Adding the same name again points at the turned-off value.
    const again = await member.post('/master-data/values', { kind: 'DEPARTMENT', name: 'Strategic Alliances' }).expect(409);
    expect(JSON.stringify(again.body)).toContain('turned off');

    const unused = (await http.post('/master-data/values', { kind: 'INDUSTRY', name: 'Quantum Computing' }).expect(201)).body;
    await http.del(`/master-data/values/${unused.id}`).expect(204);

    const history = (await http.get(`/master-data/history?id=${dept.id}`).expect(200)).body;
    expect(history.map((h: { action: string }) => h.action)).toEqual(['master_value.deactivated', 'master_value.updated', 'master_value.created']);
    expect(history[2].actor).toBeTruthy();
  });

  it('imports a file: preview first, duplicates and errors reported, new departments made, nothing overwritten unasked', async () => {
    const rows = [
      { name: 'Growth Marketing Lead', parent: 'Marketing; Growth' },
      { name: 'growth marketing lead', parent: 'Marketing' },
      { name: '', parent: 'Marketing' },
      { name: 'Project Manager', parent: 'Project Management; Operations' },
      { name: 'Research Analyst', parent: 'Market Research' },
    ];
    const preview = (await http.post('/master-data/import', { kind: 'DESIGNATION', rows, fileName: 'designations.xlsx' }).expect(200)).body;
    expect(preview.committed).toBe(false);
    expect(preview.counts).toEqual({ new: 1, update: 0, same: 2, duplicate: 1, error: 1 });
    expect(preview.newParents).toEqual(['Growth']);
    expect(preview.rows[1]).toMatchObject({ line: 2, outcome: 'duplicate', message: 'Same as row 1.' });
    expect(preview.rows[3].message).toContain('Update existing values');
    // Nothing written yet.
    expect((await list('DEPARTMENT')).rows.map((r: { name: string }) => r.name)).not.toContain('Growth');

    const done = (await http.post('/master-data/import', { kind: 'DESIGNATION', rows, commit: true, overwrite: true }).expect(200)).body;
    expect(done.counts).toMatchObject({ new: 1, update: 1, error: 1 });
    const depts = (await list('DEPARTMENT')).rows;
    const growth = depts.find((r: { name: string }) => r.name === 'Growth');
    expect(growth.source).toBe('import');
    const designations = (await list('DESIGNATION')).rows;
    expect(designations.find((r: { name: string }) => r.name === 'Growth Marketing Lead').parentIds).toContain(growth.id);
    const pm = designations.find((r: { name: string }) => r.name === 'Project Manager');
    expect(pm.parentIds).toContain(depts.find((r: { name: string }) => r.name === 'Operations').id);

    // Cities by country name; unknown countries refused.
    const cities = (await http.post('/master-data/import', { kind: 'CITY', commit: true, rows: [{ name: 'Gurugram Sector 99', country: 'India', state: 'Haryana' }, { name: 'X', country: 'Narnia' }] }).expect(200)).body;
    expect(cities.counts).toMatchObject({ new: 1, error: 1 });
    expect(cities.rows[1].message).toBe('Unknown country.');

    await member.post('/master-data/import', { kind: 'INDUSTRY', rows: [{ name: 'A' }] }).expect(403);
  });

  it('exports a list to Excel and CSV in the columns the import reads', async () => {
    const res = await http.get('/master-data/export?kind=DESIGNATION&format=xlsx').buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    }).expect(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body as never);
    const ws = wb.worksheets[0]!;
    expect(ws.getRow(1).values).toEqual(expect.arrayContaining(['Name', 'Parent', 'Used by']));
    const csv = (await http.get('/master-data/export?kind=DEPARTMENT&format=csv').expect(200)).text;
    expect(csv.split('\n')[0]).toContain('Name');
    expect(csv).toContain('Strategic Alliances');
  });

  it('sorts job titles into designations and departments by rules', async () => {
    const departments = (await list('DEPARTMENT')).rows as { id: string; name: string }[];
    const designations = (await list('DESIGNATION')).rows as { id: string; name: string; parentIds: string[] }[];
    const jobTitles = (await list('JOB_TITLE')).rows as { name: string; parentIds: string[] }[];
    const dn = new Map(departments.map((d) => [d.id, d.name]));
    const dsById = new Map(designations.map((d) => [d.id, d.name]));
    const data = {
      departments: departments.map((d) => d.name),
      designations: designations.map((d) => ({ name: d.name, departments: d.parentIds.map((id) => dn.get(id)!).filter(Boolean) })),
      jobTitles: jobTitles.map((j) => ({ name: j.name, designation: dsById.get(j.parentIds[0]!) ?? '' })),
    };
    expect(classifyTitle('Senior Project Manager - APAC', data)).toMatchObject({ designation: 'Senior Project Manager', department: 'Project Management', how: 'contains' });
    expect(classifyTitle('business development manager', data)).toMatchObject({ designation: 'Business Development Manager', department: 'Business Development', how: 'exact' });
    expect(classifyTitle('Head of Sales', data, 'Sales')).toMatchObject({ department: 'Sales' });
    expect(classifyTitle('Marketing Wizard', data)).toMatchObject({ designation: null, department: 'Marketing', how: 'words' });
    expect(classifyTitle('', data).how).toBeNull();
  });
});
