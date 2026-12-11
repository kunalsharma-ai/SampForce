import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, asTenant, registerUser, startApp, type TestUser } from './helpers';

/**
 * Quick edit and bulk edit on a company's Employees / POCs (ADR 0153): one person's name, designation, email, phone
 * and remarks in the row, and the shared details of the ticked people at once.
 */
describe('employee quick edit and bulk edit', () => {
  let app: INestApplication;
  let owner: TestUser;
  let http: ReturnType<typeof api>;
  let companyId: string;

  type Row = { id: string; name: string; jobTitle: string | null; department: string | null; email: string | null; phone: string | null; remarks: string | null; status: { id: string } | null; owner: { id: string } | null; nextFollowUpAt: string | null };
  const rows = async () => (await http.get(`/companies/${companyId}/employees`).expect(200)).body as Row[];
  const row = async (id: string) => (await rows()).find((r) => r.id === id)!;
  const addEmployee = async (body: Record<string, unknown>) => (await http.post('/contacts', { companyId, ...body }).expect(201)).body.id as string;

  beforeAll(async () => {
    app = await startApp();
    owner = await registerUser(app, 'Quick Edit Co');
    http = api(owner);
    companyId = (await http.post('/companies', { name: 'BayWa Example' }).expect(201)).body.id as string;
  });
  afterAll(async () => {
    await app.close();
  });

  it('quick edit changes only the fields sent, keeping the other emails and phones', async () => {
    const id = await addEmployee({
      firstName: 'Mario Pani',
      lastName: 'Mario Pani',
      jobTitle: 'Managing Director',
      department: 'Management',
      emails: [
        { value: 'mario.panimariopani@baywa.example', primary: true },
        { value: 'mario@personal.example', primary: false },
      ],
      phones: [{ value: '+52 55 1234 5678', primary: true }],
      remarks: 'Added from LinkedIn',
    });
    expect((await row(id)).department).toBe('Management');

    // What the row sends: the split name, the new primary email and phone, a remark.
    await http
      .patch(`/contacts/${id}`, { firstName: 'Mario', lastName: 'Pani', email: 'mario.pani@baywa.example', phone: '+52 55 8765 4321', remarks: 'Added from LinkedIn\nCall after the expo' })
      .expect(200);
    const r = await row(id);
    expect(r).toMatchObject({ name: 'Mario Pani', email: 'mario.pani@baywa.example', phone: '+52 55 8765 4321', jobTitle: 'Managing Director', department: 'Management', remarks: 'Added from LinkedIn\nCall after the expo' });

    const contact = (await http.get(`/contacts/${id}`).expect(200)).body as { emails: { value: string; primary: boolean }[]; phones: { value: string }[] };
    expect(contact.emails.map((e) => [e.value, e.primary])).toEqual([
      ['mario.pani@baywa.example', true],
      ['mario@personal.example', false],
    ]);
    expect(contact.phones.map((p) => p.value)).toEqual(['+52 55 8765 4321']);

    // Clearing the designation and remarks from the row works the same way.
    await http.patch(`/contacts/${id}`, { jobTitle: '', remarks: '' }).expect(200);
    expect(await row(id)).toMatchObject({ jobTitle: null, remarks: null, department: 'Management' });

    // A bad email is refused with the field named, and nothing changes.
    const bad = await http.patch(`/contacts/${id}`, { email: 'not-an-email' }).expect(400);
    expect(JSON.stringify(bad.body)).toContain('email');
    expect((await row(id)).email).toBe('mario.pani@baywa.example');
  });

  it('bulk edit sets the shared details of the ticked employees and adds a remark under each one', async () => {
    const me = (await http.get('/auth/me').expect(200)).body as { user: { id: string } };
    const a = await addEmployee({ firstName: 'Chris', lastName: 'Gordon', jobTitle: 'Engineer', remarks: 'Met in Munich' });
    const b = await addEmployee({ firstName: 'Erion', lastName: 'Bousi', email: 'erion.bousi@baywa.example' });
    const untouched = await addEmployee({ firstName: 'Mike', lastName: 'Danielson', jobTitle: 'EVP, Commercial', remarks: 'Keep' });

    const res = await http
      .post('/records/bulk', { entity: 'contacts', ids: [a, b], action: 'edit', changes: { jobTitle: 'Sales Director', department: 'Sales', ownerId: me.user.id, nextFollowUpAt: '2027-01-05T09:00:00.000Z', remarks: 'Invite to the webinar' } })
      .expect(200);
    expect(res.body).toEqual({ updated: 2, failed: [] });

    const ra = await row(a);
    const rb = await row(b);
    expect(ra).toMatchObject({ jobTitle: 'Sales Director', department: 'Sales', remarks: 'Met in Munich\nInvite to the webinar', owner: { id: me.user.id } });
    expect(rb).toMatchObject({ jobTitle: 'Sales Director', department: 'Sales', remarks: 'Invite to the webinar', email: 'erion.bousi@baywa.example', name: 'Erion Bousi' });
    expect(new Date(ra.nextFollowUpAt!).toISOString()).toBe('2027-01-05T09:00:00.000Z');
    // Nobody who was not ticked changes.
    expect(await row(untouched)).toMatchObject({ jobTitle: 'EVP, Commercial', remarks: 'Keep' });

    // Replacing remarks, and clearing them, for everyone ticked.
    await http.post('/records/bulk', { entity: 'contacts', ids: [a, b], action: 'edit', changes: { remarks: 'Fresh start', remarksMode: 'replace' } }).expect(200);
    expect((await row(a)).remarks).toBe('Fresh start');
    await http.post('/records/bulk', { entity: 'contacts', ids: [a, b], action: 'edit', changes: { remarks: '', remarksMode: 'replace' } }).expect(200);
    expect((await row(b)).remarks).toBeNull();
    // Leaving the designation alone keeps it.
    expect((await row(a)).jobTitle).toBe('Sales Director');

    // Each person gets their own audit entry, as with any edit.
    const audits = await asTenant(owner.tenantId, (tx) => tx.auditLog.count({ where: { tenantId: owner.tenantId, entityId: a, action: 'contact.updated' } }));
    expect(audits).toBeGreaterThanOrEqual(3);
  });

  it('bulk edit refuses names, emails, phones, empty changes and other lists', async () => {
    const id = await addEmployee({ firstName: 'Matthew', lastName: 'Lloyd' });
    const statusBefore = (await row(id)).status;
    await http.post('/records/bulk', { entity: 'contacts', ids: [id], action: 'edit', changes: { email: 'x@baywa.example' } }).expect(400);
    await http.post('/records/bulk', { entity: 'contacts', ids: [id], action: 'edit', changes: { firstName: 'Matt' } }).expect(400);
    await http.post('/records/bulk', { entity: 'contacts', ids: [id], action: 'edit', changes: {} }).expect(400);
    await http.post('/records/bulk', { entity: 'contacts', ids: [id], action: 'edit' }).expect(400);
    await http.post('/records/bulk', { entity: 'companies', ids: [companyId], action: 'edit', changes: { jobTitle: 'CEO' } }).expect(400);
    // A status that is not an employee status is listed as a failure, and the person is unchanged.
    const res = await http.post('/records/bulk', { entity: 'contacts', ids: [id], action: 'edit', changes: { statusId: '6f1c1d9e-8f0b-4c55-9b8a-0a6b9f2f8e11' } }).expect(200);
    expect(res.body.updated).toBe(0);
    expect(res.body.failed).toHaveLength(1);
    expect((await row(id)).status).toEqual(statusBefore);
  });
});
