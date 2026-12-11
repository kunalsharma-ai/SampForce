import type { INestApplication } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, inviteMember, registerUser, startApp, type TestUser } from './helpers';

/*
 * ADR 0136: MarketSphere over real companies and contacts. Industry from the company (several allowed), department
 * and job title from Master Data, counts that count a person once, the directory with filters and paging, the
 * campaign audience check, exports that hold only the filtered people, saved live and snapshot segments, and access.
 */
describe('MarketSphere', () => {
  let app: INestApplication;
  let owner: TestUser;
  let http: ReturnType<typeof api>;
  let viewer: ReturnType<typeof api>;
  const ids: Record<string, string> = {};

  // Collects a binary response body (xlsx, pdf) instead of parsing it as text.
  const binary = ((res: NodeJS.ReadableStream, cb: (err: Error | null, body: Buffer) => void) => {
    const chunks: Buffer[] = [];
    res.on('data', (c: Buffer) => chunks.push(c));
    res.on('end', () => cb(null, Buffer.concat(chunks)));
  }) as unknown as Parameters<ReturnType<ReturnType<typeof api>['get']>['parse']>[0];

  beforeAll(async () => {
    app = await startApp();
    owner = await registerUser(app, 'Sphere Org');
    http = api(owner);
    viewer = api(await inviteMember(app, owner, 'viewer'));
    const co = async (name: string, industries: string[]) => (await http.post('/companies', { name, country: 'IN', industries }).expect(201)).body.id as string;
    ids.binary = await co('Binary Labs', ['Information Technology']);
    ids.medi = await co('MediCore', ['Healthcare', 'Information Technology']);
    ids.bank = await co('Rupee Bank', ['Banking']);
    const person = async (key: string, body: object) => (ids[key] = (await http.post('/contacts', body).expect(201)).body.id);
    await person('asha', { firstName: 'Asha', lastName: 'Rao', companyId: ids.binary, email: 'asha@binary.example', phone: '+91 98200 11111', jobTitle: 'HR Manager', department: 'Human Resources' });
    await person('ravi', { firstName: 'Ravi', lastName: 'Iyer', companyId: ids.medi, email: 'ravi@medicore.example', jobTitle: 'HR Manager' });
    await person('nomail', { firstName: 'Neha', lastName: 'Shah', companyId: ids.binary, jobTitle: 'HR Manager' });
    await person('optout', { firstName: 'Omar', lastName: 'Ali', companyId: ids.binary, email: 'omar@binary.example', jobTitle: 'HR Manager', marketingConsent: 'OPTED_OUT' });
    await person('supp', { firstName: 'Sara', lastName: 'Khan', companyId: ids.binary, email: 'sara@binary.example', jobTitle: 'Human Resources Manager' });
    await person('cfo', { firstName: 'Vikram', lastName: 'Das', companyId: ids.bank, email: 'vikram@rupee.example', jobTitle: 'Chief Financial Officer' });
    await person('loose', { firstName: 'Lone', lastName: 'Wolf', email: 'lone@nowhere.example' });
    await http.post('/sequences/suppressions', { emails: ['SARA@binary.example'] }).expect((r) => expect(r.status).toBeLessThan(300));
  });

  afterAll(async () => {
    await app.close();
  });

  it('sorts people into industry, department and job title from Master Data, counting each person once', async () => {
    const o = (await http.get('/market-sphere/overview').expect(200)).body;
    expect(o.cards.contacts).toBe(7);
    expect(o.cards.companies).toBe(3);
    const it = o.industries.find((r: { name: string }) => r.name === 'Information Technology');
    // Binary's four and MediCore's one (MediCore is in two industries, so its person counts in both).
    expect(it.contacts).toBe(5);
    expect(o.industries.find((r: { name: string }) => r.name === 'Healthcare').contacts).toBe(1);
    expect(o.industries.find((r: { name: string }) => r.name === 'Unclassified').contacts).toBe(1);
    expect(o.unclassified.industry).toBe(1);
    expect(o.growth).toHaveLength(12);
    expect(o.growth.at(-1).contacts).toBe(7);

    const depts = (await http.get('/market-sphere/groups?by=department&industries=Information Technology').expect(200)).body;
    const hr = depts.rows.find((r: { name: string }) => /human resource/i.test(r.name));
    expect(hr, JSON.stringify(depts.rows)).toBeTruthy();
    expect(hr.listed).toBe(true);
    expect(depts.summary.total).toBe(5);
    const titles = (await http.get(`/market-sphere/groups?by=title&industries=Information Technology&departments=${encodeURIComponent(hr.name)}`).expect(200)).body;
    // "HR Manager" is another name of the designation Human Resource Manager (one Designation list, ADR 0151).
    const mgr = titles.rows.find((r: { name: string }) => r.name === 'Human Resource Manager');
    expect(mgr, JSON.stringify(titles.rows)).toBeTruthy();
    expect(mgr.companies).toBe(2);
  });

  it('lists the people of a job title across companies with search, sort and paging, and their phone numbers', async () => {
    const q = '/market-sphere/contacts?titles=HR Manager&sort=name&pageSize=10';
    const all = (await http.get(q).expect(200)).body;
    expect(all.total).toBeGreaterThanOrEqual(4);
    const asha = all.rows.find((r: { id: string }) => r.id === ids.asha);
    expect(asha).toMatchObject({ name: 'Asha Rao', company: { name: 'Binary Labs' }, industries: ['Information Technology'], skip: null });
    expect(asha.phone).toContain('98200');
    const names = all.rows.map((r: { name: string }) => r.name);
    expect(names).toEqual([...names].sort((a: string, b: string) => a.localeCompare(b)));
    const page2 = (await http.get('/market-sphere/contacts?sort=name&pageSize=10&page=1').expect(200)).body;
    expect(page2.rows).toHaveLength(7);
    const search = (await http.get('/market-sphere/contacts?q=medicore').expect(200)).body;
    expect(search.total).toBe(1);
    // Combined: (IT OR Banking) AND (CFO title).
    const combo = (await http.get('/market-sphere/contacts?industries=Information Technology|Banking&titles=Chief Financial Officer').expect(200)).body;
    expect(combo.rows.map((r: { id: string }) => r.id)).toEqual([ids.cfo]);
  });

  it('checks a campaign audience: no email, opted out and suppressed people are left out, and nobody twice', async () => {
    const a = (await http.post('/market-sphere/audience', { industries: ['Information Technology'] }).expect(201)).body;
    expect(a.total).toBe(5);
    expect(a).toMatchObject({ missing: 1, optedOut: 1, suppressed: 1, duplicates: 0, eligible: 2 });
    expect(a.eligibleIds.sort()).toEqual([ids.asha, ids.ravi].sort());
    const chosen = (await http.post('/market-sphere/audience', { contactIds: [ids.asha, ids.nomail] }).expect(201)).body;
    expect(chosen).toMatchObject({ total: 2, eligible: 1, missing: 1 });
    const eligibleOnly = (await http.get('/market-sphere/contacts?eligibility=eligible').expect(200)).body;
    expect(eligibleOnly.rows.every((r: { skip: string | null }) => r.skip === null)).toBe(true);
  });

  it('exports only the filtered people to Excel, CSV and PDF, with chosen columns, and records it', async () => {
    const xlsx = await http.get('/market-sphere/export?format=xlsx&titles=Chief Financial Officer&columns=name|company|email|phone').buffer(true).parse(binary).expect(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsx.body as unknown as ArrayBuffer);
    const ws = wb.getWorksheet('Contacts')!;
    expect(ws.getRow(1).values).toEqual([undefined, 'Employee name', 'Company', 'Email', 'Phone']);
    expect(ws.rowCount).toBe(2);
    expect(ws.getRow(2).getCell(1).value).toBe('Vikram Das');
    const csv = (await http.get('/market-sphere/export?format=csv&industries=Healthcare').expect(200)).text;
    expect(csv.split('\r\n')).toHaveLength(2);
    const pdf = await http.get('/market-sphere/export?format=pdf').buffer(true).parse(binary).expect(200);
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    const audit = (await http.get('/audit-logs?action=market_sphere.exported').expect(200)).body;
    expect(JSON.stringify(audit)).toContain('market_sphere.exported');
    // A viewer reads but may not export.
    await viewer.get('/market-sphere/contacts').expect(200);
    await viewer.get('/market-sphere/export?format=csv').expect(403);
  });

  it('keeps live segments up to date and snapshot segments as saved, and can duplicate and archive them', async () => {
    const live = (await http.post('/market-sphere/segments', { name: 'IT – HR Managers', kind: 'LIVE', filters: { industries: ['Information Technology'], titles: ['HR Manager'] } }).expect(201)).body.id;
    const snap = (await http.post('/market-sphere/segments', { name: 'IT – HR snapshot', kind: 'SNAPSHOT', filters: { industries: ['Information Technology'], titles: ['HR Manager'] } }).expect(201)).body.id;
    const count = async (id: string) => (await http.get('/market-sphere/segments').expect(200)).body.find((s: { id: string }) => s.id === id).contacts;
    const before = await count(live);
    expect(await count(snap)).toBe(before);
    await http.post('/contacts', { firstName: 'New', lastName: 'Hire', companyId: ids.binary, email: 'new@binary.example', jobTitle: 'HR Manager' }).expect(201);
    expect(await count(live)).toBe(before + 1);
    expect(await count(snap)).toBe(before);
    // Contacts read through a segment follow it.
    expect((await http.get(`/market-sphere/contacts?segmentId=${snap}`).expect(200)).body.total).toBe(before);
    await http.put(`/market-sphere/segments/${snap}`, { refresh: true }).expect(200);
    expect(await count(snap)).toBe(before + 1);
    const copy = (await http.post(`/market-sphere/segments/${live}/duplicate`).expect(201)).body.id;
    await http.put(`/market-sphere/segments/${copy}`, { archived: true }).expect(200);
    expect((await http.get('/market-sphere/segments').expect(200)).body.map((s: { id: string }) => s.id)).not.toContain(copy);
    expect((await http.get('/market-sphere/segments?archived=true').expect(200)).body.map((s: { id: string }) => s.id)).toContain(copy);
    expect((await http.get('/market-sphere/overview').expect(200)).body.cards.segments).toBe(2);
  });

  it('shows another workspace nothing of this one', async () => {
    const other = api(await registerUser(app, 'Other Sphere Org'));
    const o = (await other.get('/market-sphere/overview').expect(200)).body;
    expect(o.cards.contacts).toBe(0);
    await other.get(`/market-sphere/contacts?contactIds=${ids.asha}`).expect(200).expect((r) => expect(r.body.total).toBe(0));
  });
});
