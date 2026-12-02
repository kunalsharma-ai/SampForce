import type { INestApplication } from '@nestjs/common';
import { Workbook } from 'exceljs';
import type { Response } from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, inviteMember, ORIGIN, registerUser, startApp, type TestUser } from './helpers';

/** A company's employees in and out of Excel from its Employees / POCs section (ADR 0108). */
describe('company employee import and export', () => {
  let app: INestApplication;
  let owner: TestUser;
  let http: ReturnType<typeof api>;
  let acmeId: string;
  let zetaId: string;
  let priyaId: string;

  const binary = (req: ReturnType<ReturnType<typeof api>['get']>) =>
    req.buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
  const workbook = async (res: Response) => {
    const wb = new Workbook();
    await wb.xlsx.load(res.body as unknown as ArrayBuffer);
    return wb;
  };
  const xlsxBuffer = async (wb: Workbook) => Buffer.from(await wb.xlsx.writeBuffer());
  /** Sends a workbook through POST /imports/file, as the import window does, and returns its CSV text. */
  const toCsv = async (data: Buffer) =>
    (await owner.agent.post('/api/v1/imports/file').set('origin', ORIGIN).set('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(data).expect(200)).body.csv as string;
  const importRows = (csv: string, extra: Record<string, unknown> = {}) => http.post(`/companies/${acmeId}/employees/import`, { csv, ...extra });
  const employees = async (companyId: string) =>
    ((await http.get(`/contacts?pageSize=100`).expect(200)).body.items as Array<{ id: string; firstName: string; lastName: string | null; email: string | null; jobTitle: string | null; company: { id: string } | null; remarks: string | null; phone: string | null; country: string | null; customFields: Record<string, unknown> }>).filter(
      (c) => c.company?.id === companyId,
    );

  beforeAll(async () => {
    app = await startApp();
    owner = await registerUser(app, 'Employee Sheets Co');
    http = api(owner);
    await http.post('/custom-fields', { entity: 'CONTACT', key: 'met_at', label: 'Met at', type: 'TEXT' }).expect(201);
    acmeId = (await http.post('/companies', { name: 'Acme Panels', country: 'IN' }).expect(201)).body.id;
    zetaId = (await http.post('/companies', { name: 'Zeta Fieldwork', country: 'GB' }).expect(201)).body.id;
    priyaId = (
      await http
        .post('/contacts', { firstName: 'Priya', lastName: 'Nair', jobTitle: 'Head of Research', email: 'priya@acmepanels.example', phone: '+91 98200 12345', companyId: acmeId, remarks: 'Prefers email', customFields: { met_at: 'ESOMAR 2026' } })
        .expect(201)
    ).body.id;
    await http.post('/contacts', { firstName: 'Zoe', lastName: 'Hart', email: 'zoe@zeta.example', companyId: zetaId }).expect(201);
  });
  afterAll(async () => {
    await app.close();
  });

  it('exports only this company’s employees, as Excel or CSV', async () => {
    const res = await binary(http.get(`/companies/${acmeId}/employees/export?format=xlsx`)).expect(200);
    expect(res.headers['content-disposition']).toMatch(/sampforce-[A-Z]+\d+-acme-panels-employees-\d{4}-\d{2}-\d{2}\.xlsx/);
    const wb = await workbook(res);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Employees']);
    const ws = wb.getWorksheet('Employees')!;
    const headers = (ws.getRow(1).values as unknown[]).slice(1);
    expect(headers).toEqual(expect.arrayContaining(['Full name', 'Designation', 'Email', 'Met at', 'SampForce employee ID']));
    expect(ws.actualRowCount).toBe(2);
    const csv = (await http.get(`/companies/${acmeId}/employees/export?format=csv`).expect(200)).text;
    expect(csv).toContain('Priya');
    expect(csv).not.toContain('Zoe');
    // The CSV comes back unchanged too: the apostrophe that guards "+91…" against formulas is not part of the phone.
    expect(csv).toContain("'+91");
    expect((await importRows(csv.replace(/^\uFEFF/, ''), { dryRun: true }).expect(200)).body).toMatchObject({ unchanged: 1, updated: 0, created: 0, errors: [] });
  });

  it('gives a template with the columns the import reads', async () => {
    const wb = await workbook(await binary(http.get(`/companies/${acmeId}/employees/template?format=xlsx`)).expect(200));
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Employees', 'How to fill']);
    const headers = (wb.getWorksheet('Employees')!.getRow(1).values as unknown[]).slice(1) as string[];
    expect(headers.slice(0, 3)).toEqual(['Full name', 'First name', 'Last name']);
    expect(headers).toContain('Met at');
    expect(headers).toContain('SampForce employee ID');
    // Columns that describe the record, not the person, are left out.
    expect(headers).not.toContain('Company name');
    expect(headers).not.toContain('Created at');
    expect(wb.getWorksheet('Employees')!.actualRowCount).toBe(1);
    const csv = (await http.get(`/companies/${acmeId}/employees/template?format=csv`).expect(200)).text;
    expect(csv.split('\r\n')[0]).toContain('Full name,First name,Last name');
  });

  it('round-trips: an exported file edited in Excel updates and adds employees', async () => {
    const wb = await workbook(await binary(http.get(`/companies/${acmeId}/employees/export?format=xlsx`)).expect(200));
    const ws = wb.getWorksheet('Employees')!;
    const headers = (ws.getRow(1).values as unknown[]).slice(1) as string[];
    const col = (h: string) => headers.indexOf(h) + 1;
    // Untouched, the file changes nothing.
    const same = (await importRows(await toCsv(await xlsxBuffer(wb)), { dryRun: true }).expect(200)).body;
    expect(same).toMatchObject({ totalRows: 1, created: 0, updated: 0, unchanged: 1, errors: [] });
    expect(same.columns.find((c: { heading: string }) => c.heading === 'Company name').field).toBeNull();

    ws.getRow(2).getCell(col('Designation')).value = 'Research Director';
    ws.getRow(2).getCell(col('Met at')).value = 'Quirks London';
    ws.getRow(2).getCell(col('Remarks')).value = null; // a blank cell keeps the saved remark
    const add = ws.addRow([]);
    add.getCell(col('Full name')).value = 'Arjun Rao';
    add.getCell(col('Designation')).value = 'Procurement Lead';
    add.getCell(col('Email')).value = 'Arjun@AcmePanels.example';
    add.getCell(col('Country')).value = 'India';
    const csv = await toCsv(await xlsxBuffer(wb));

    const dry = (await importRows(csv, { dryRun: true }).expect(200)).body;
    expect(dry).toMatchObject({ dryRun: true, created: 1, updated: 1, unchanged: 0, errors: [] });
    expect(await employees(acmeId)).toHaveLength(1); // nothing saved by the check

    const done = (await importRows(csv).expect(200)).body;
    expect(done).toMatchObject({ dryRun: false, created: 1, updated: 1 });
    const list = await employees(acmeId);
    const priya = list.find((c) => c.id === priyaId)!;
    expect(priya).toMatchObject({ jobTitle: 'Research Director', remarks: 'Prefers email' });
    expect(priya.customFields.met_at).toBe('Quirks London');
    const arjun = list.find((c) => c.firstName === 'Arjun')!;
    expect(arjun).toMatchObject({ lastName: 'Rao', email: 'arjun@acmepanels.example', jobTitle: 'Procurement Lead', country: 'IN' });

    // The same file again changes nothing and adds no one twice.
    expect((await importRows(csv).expect(200)).body).toMatchObject({ created: 0, updated: 0, unchanged: 2 });
    expect(await employees(acmeId)).toHaveLength(2);
  });

  it('reads other spreadsheets by heading and handles duplicates', async () => {
    const csv = [
      'Employee Name,Job Title,Email ID,Mobile,Company,Favourite colour',
      'Meera Shah,Analyst,meera@acmepanels.example,+91 98200 55555,Acme Panels,Blue',
      'Priya Nair,Chief Research Officer,priya@acmepanels.example,,Acme Panels,Green',
      'Meera S.,Analyst,meera@acmepanels.example,,Acme Panels,',
      'Zoe Hart,Director,zoe@zeta.example,,Zeta,',
      ',No name,nobody@acmepanels.example,,,',
      'Bad Mail,Analyst,not-an-email,,,',
    ].join('\n');
    const skip = (await importRows(csv, { duplicates: 'skip', dryRun: true }).expect(200)).body;
    expect(skip.columns).toEqual([
      { heading: 'Employee Name', field: 'fullName' },
      { heading: 'Job Title', field: 'jobTitle' },
      { heading: 'Email ID', field: 'email' },
      { heading: 'Mobile', field: 'phone' },
      { heading: 'Company', field: null },
      { heading: 'Favourite colour', field: null },
    ]);
    expect(skip).toMatchObject({ created: 1, updated: 0 });
    const reasons = (list: { row: number; message: string }[]) => Object.fromEntries(list.map((s) => [s.row, s.message]));
    expect(reasons(skip.skipped)).toEqual({
      3: 'Already saved as Priya Nair; left as it is.',
      4: 'Same person as row 2.',
      5: 'Already saved as Zoe Hart at Zeta Fieldwork. Move them from their own page.',
    });
    expect(Object.keys(reasons(skip.errors)).map(Number)).toEqual([6, 7]);
    expect(reasons(skip.errors)[6]).toBe('Enter a first name or full name.');

    const update = (await importRows(csv).expect(200)).body;
    expect(update).toMatchObject({ created: 1, updated: 1 });
    const list = await employees(acmeId);
    expect(list.find((c) => c.id === priyaId)!.jobTitle).toBe('Chief Research Officer');
    expect(list.find((c) => c.firstName === 'Meera')).toMatchObject({ lastName: 'Shah', phone: expect.stringContaining('98200') });
    // Zoe stays at Zeta.
    expect((await employees(zetaId)).map((c) => c.firstName)).toEqual(['Zoe']);
  });

  it('joins a person saved without a company and reports bad values per row', async () => {
    const loose = (await http.post('/contacts', { firstName: 'Kabir', email: 'kabir@freelance.example' }).expect(201)).body.id;
    const csv = ['First name,Email,Status,Next follow-up,Marketing consent', 'Kabir,kabir@freelance.example,,,yes', 'Nina,nina@acmepanels.example,Nonsense,,', 'Omar,omar@acmepanels.example,,someday,', 'Lia,lia@acmepanels.example,,2026-12-15 10:00,maybe'].join('\n');
    const res = (await importRows(csv).expect(200)).body;
    expect(res).toMatchObject({ created: 0, updated: 1 });
    expect(res.errors.map((e: { row: number }) => e.row)).toEqual([3, 4, 5]);
    expect(res.errors[0].message).toContain('is not an employee status');
    expect((await employees(acmeId)).some((c) => c.id === loose)).toBe(true);
  });

  it('refuses files without a name column, other workspaces and people without rights', async () => {
    expect((await importRows('Email\na@b.example').expect(400)).body.error.message).toContain('First name or Full name');
    const stranger = await registerUser(app, 'Stranger Sheets');
    await api(stranger).post(`/companies/${acmeId}/employees/import`, { csv: 'First name\nX' }).expect(404);
    await api(stranger).get(`/companies/${acmeId}/employees/export?format=csv`).expect(404);
    await api(stranger).get(`/companies/${acmeId}/employees/template?format=csv`).expect(404);
    const viewer = await inviteMember(app, owner, 'member');
    await api(viewer).get(`/companies/${acmeId}/employees/export?format=csv`).expect(403);
    const free = await registerUser(app, 'Free Sheets', { plan: 'free' });
    const companyId = (await api(free).post('/companies', { name: 'Free Co' }).expect(201)).body.id;
    expect((await api(free).get(`/companies/${companyId}/employees/export?format=xlsx`).expect(403)).body.error.details[0].message).toBe('excel_export');
    await api(free).get(`/companies/${companyId}/employees/export?format=csv`).expect(200);
  });
});
