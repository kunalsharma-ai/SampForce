import type { INestApplication } from '@nestjs/common';
import { SAMPBIDX_CLIENT_SCHEMA_VERSION, type SampbidxClientDashboard, type SampbidxCompanyPreview, type SampbidxCompanySendResult } from '@dealflow/types';
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { png } from './fixtures/logo-fixture';
import { SBX, startSampbidxFixture, type SampbidxFixture } from './fixtures/sampbidx-fixture';
import { api, inviteMember, ORIGIN, registerUser, startApp, type TestUser } from './helpers';

/*
 * The whole company dashboard goes to SampBidx with primary and CC contacts (ADR 0137). A realistic client: head
 * office, a second office, two branches, a logo, business information and links, six employees of whom three are
 * picked (two primary, one CC). SampBidx is the local stand-in that follows docs/integrations/sampbidx-api.md.
 */
describe('Send the full company dashboard to SampBidx with primary and CC contacts', () => {
  let app: INestApplication;
  let sbx: SampbidxFixture;
  let owner: TestUser;
  let rep: TestUser & { userId: string };
  let companyId: string;
  let ids: string[] = [];
  let rfqId: string;
  const logo = png(128, [234, 88, 12]);
  const people = ['Priya Nair', 'Omar Haddad', 'Lena Fischer', 'Tom Baker', 'Sara Lopez', 'Kenji Mori'];

  beforeAll(async () => {
    sbx = await startSampbidxFixture();
    app = await startApp();
    owner = await registerUser(app, 'Frequent Research Fieldwork Solutions');
    rep = await inviteMember(app, owner, 'member');
    const res = (
      await api(owner)
        .post('/company-leads', {
          company: {
            name: 'Northwind Insights',
            legalName: 'Northwind Insights Private Limited',
            website: 'https://northwind.example',
            industry: 'Market Research',
            country: 'IN',
            state: 'MH',
            city: 'Mumbai',
            address: '12 Marine Drive',
            postalCode: '400002',
            timezone: 'Asia/Kolkata',
            headquarters: 'Mumbai, India',
            overview: 'Panel and fieldwork company for B2B and healthcare studies.',
            foundedYear: 2009,
            employeeCount: 240,
            companySize: '201-500',
            companyType: 'Private company',
            ceo: 'Rhea Kapoor',
            founders: ['Rhea Kapoor', 'Arjun Mehta'],
            leadership: [{ name: 'Arjun Mehta', title: 'COO' }],
            services: ['Online panels', 'CATI'],
            products: ['B2B panel'],
            industriesServed: ['Healthcare', 'Technology'],
            certifications: ['ISO 20252'],
            emails: [{ value: 'hello@northwind.example', primary: true }, { value: 'rfq@northwind.example', label: 'RFQs' }],
            phones: [{ value: '+91 22 4000 0000', primary: true }],
            socialLinks: [
              { platform: 'linkedin', url: 'https://www.linkedin.com/company/northwind-insights' },
              { platform: 'x', url: 'https://x.com/northwind' },
            ],
            addresses: [{ label: 'Delivery centre', country: 'IN', city: 'Pune', address: 'Hinjewadi Phase 2' }],
            moreDetails: [{ label: 'GSTIN', value: '27AAACN1234F1Z5' }],
            notes: 'INTERNAL: owner thinks they pay late.',
            ownerId: rep.userId,
          },
          branches: [
            { name: 'London branch', country: 'GB', city: 'London', email: 'london@northwind.example', phone: '+44 20 7000 0000', contactPerson: 'Tom Baker' },
            { name: 'Singapore branch', country: 'SG', city: 'Singapore' },
          ],
          employees: people.map((n, i) => {
            const [firstName, lastName] = n.split(' ');
            return { firstName, lastName, jobTitle: 'Research Manager', emails: [{ value: `${firstName!.toLowerCase()}@northwind.example` }], phones: [{ value: `+91 98000 0000${i}` }], timezone: 'Asia/Kolkata', remarks: 'INTERNAL remark' };
          }),
        })
        .expect(201)
    ).body;
    companyId = res.company.id;
    ids = res.employeeIds;
    await owner.agent.put(`/api/v1/companies/${companyId}/logo`).set('origin', ORIGIN).set('content-type', 'image/png').send(logo).expect(200);
    await api(owner).post('/apps/sampbidx/keys', { baseUrl: `${sbx.url}/api`, apiKey: SBX.key }).set('origin', ORIGIN).expect(200);
    rfqId = (
      await api(rep)
        .post('/rfqs', { companyId, contactId: ids[0], projectName: 'Doctors tracker', methodology: 'Online survey', market: 'IN', sampleSize: 300, deadlineAt: new Date(Date.now() + 4 * 86_400_000).toISOString() })
        .expect(201)
    ).body.id;
  });
  afterAll(async () => {
    await app.close();
    await sbx.close();
  });

  const priya = () => ids[0]!;
  const omar = () => ids[1]!;
  const lena = () => ids[2]!;

  it('previews the whole dashboard and the primary and CC people as they will be sent', async () => {
    const p = (await api(rep).get(`/apps/sampbidx/companies/${companyId}/preview?contactId=${priya()}&contactIds=${omar()}&ccContactIds=${lena()},${omar()}`).expect(200)).body as SampbidxCompanyPreview;
    // Omar asked for both: primary wins.
    expect(p.contacts.map((c) => [c.id, c.role, c.sharedRfq])).toEqual([
      [priya(), 'PRIMARY', true],
      [omar(), 'PRIMARY', false],
      [lena(), 'CC', false],
    ]);
    const d = p.dashboard;
    expect(d.profile).toMatchObject({ name: 'Northwind Insights', legalName: 'Northwind Insights Private Limited', foundedYear: 2009, employeeCount: 240, ceo: 'Rhea Kapoor', founders: ['Rhea Kapoor', 'Arjun Mehta'], leadership: [{ name: 'Arjun Mehta', title: 'COO' }] });
    expect(d.offices.map((o) => [o.kind, o.label, o.country, o.city])).toEqual([
      ['HEAD_OFFICE', 'Head office', 'IN', 'Mumbai'],
      ['OFFICE', 'Delivery centre', 'IN', 'Pune'],
      ['BRANCH', 'London branch', 'GB', 'London'],
      ['BRANCH', 'Singapore branch', 'SG', 'Singapore'],
    ]);
    expect(d.business).toEqual({ services: ['Online panels', 'CATI'], products: ['B2B panel'], industriesServed: ['Healthcare', 'Technology'] });
    expect(d.socialLinks).toEqual([
      { platform: 'linkedin', label: 'LinkedIn', url: 'https://www.linkedin.com/company/northwind-insights' },
      { platform: 'x', label: expect.any(String), url: 'https://x.com/northwind' },
    ]);
    expect(d.contactDetails).toMatchObject({ primaryEmail: 'hello@northwind.example', linkedin: ['https://www.linkedin.com/company/northwind-insights'] });
    expect(d.moreDetails).toEqual([{ label: 'GSTIN', value: '27AAACN1234F1Z5' }]);
    expect(d.performance).toMatchObject({ employees: 6, rfqsReceived: 1 });
    // The preview names the logo but does not carry its bytes.
    expect(d.logo).toMatchObject({ contentType: 'image/png', sizeBytes: logo.length });
    expect(d.logo!.dataBase64).toBeUndefined();
  });

  it('needs at least one primary contact', async () => {
    const p = (await api(rep).get(`/apps/sampbidx/companies/${companyId}/preview`).expect(200)).body as SampbidxCompanyPreview;
    expect(p.blockers.join(' ')).toContain('at least one primary contact');
  });

  it('sends version 2: the whole dashboard, logo, branches, and only the picked people with their roles', async () => {
    const r = (
      await api(rep)
        .post('/apps/sampbidx/transfers/company', { companyId, contactId: priya(), primaryContactIds: [omar()], ccContactIds: [lena()], rfqId })
        .expect(200)
    ).body as SampbidxCompanySendResult;
    expect(r.client).toMatchObject({ delivery: 'SENT' });
    expect(r.rfq).toMatchObject({ delivery: 'SENT' });
    const body = sbx.clients.get(companyId)!.json as Record<string, unknown> & { dashboard: SampbidxClientDashboard; contacts: Record<string, unknown>[]; recipients: { primary: { externalId: string }[]; cc: { externalId: string }[] } };
    expect(body.schemaVersion).toBe(SAMPBIDX_CLIENT_SCHEMA_VERSION);
    // Version 1 fields are unchanged, so a SampBidx that reads only those keeps working.
    expect(body).toMatchObject({ externalId: companyId, company: { name: 'Northwind Insights', website: 'https://northwind.example', industry: 'Market Research', logoUrl: null } });
    expect((body.offices as { headOffice: boolean; label: string }[])[0]).toMatchObject({ headOffice: true, label: 'Head office' });
    expect(body.contacts.map((c) => [c.externalId, c.role, c.sharedRfq, c.email])).toEqual([
      [priya(), 'PRIMARY', true, 'priya@northwind.example'],
      [omar(), 'PRIMARY', false, 'omar@northwind.example'],
      [lena(), 'CC', false, 'lena@northwind.example'],
    ]);
    expect(body.recipients.primary.map((x) => x.externalId)).toEqual([priya(), omar()]);
    expect(body.recipients.cc.map((x) => x.externalId)).toEqual([lena()]);
    // The logo travels inline with its checksum.
    const l = body.dashboard.logo!;
    expect(Buffer.from(l.dataBase64!, 'base64').equals(logo)).toBe(true);
    expect(l.sha256).toBe(createHash('sha256').update(logo).digest('hex'));
    expect(body.dashboard.offices.filter((o) => o.kind === 'BRANCH')).toEqual([
      expect.objectContaining({ label: 'London branch', email: 'london@northwind.example', phone: '+44 20 7000 0000', contactPerson: 'Tom Baker' }),
      expect.objectContaining({ label: 'Singapore branch', country: 'SG' }),
    ]);
    // Nothing internal, and nobody who was not picked.
    const text = JSON.stringify(body);
    expect(text).not.toMatch(/INTERNAL|sara@|kenji@|tom@|ownerId/);
    // The RFQ names the sharer as its contact and carries the same primary and CC people.
    const rfq = sbx.received.at(-1)!.json as { contact: { externalId: string }; recipients: { primary: { externalId: string }[]; cc: { externalId: string }[] } };
    expect(rfq.contact.externalId).toBe(priya());
    expect(rfq.recipients.primary.map((x) => x.externalId)).toEqual([priya(), omar()]);
    expect(rfq.recipients.cc.map((x) => x.externalId)).toEqual([lena()]);
  });

  it('keeps the roles on a retry, and treats older sends (no roles) as primary', async () => {
    sbx.failNext(1);
    const r = (await api(rep).post('/apps/sampbidx/transfers/company', { companyId, contactId: omar(), ccContactIds: [priya()] }).expect(200)).body as SampbidxCompanySendResult;
    expect(r.client.delivery).toBe('FAILED');
    await api(rep).post(`/apps/sampbidx/transfers/${r.client.id}/retry`).expect(200);
    let body = sbx.clients.get(companyId)!.json as { contacts: { externalId: string; role: string }[] };
    expect(body.contacts.map((c) => [c.externalId, c.role])).toEqual([
      [omar(), 'PRIMARY'],
      [priya(), 'CC'],
    ]);
    // An older caller's extraContactIds are primary contacts, as before.
    await api(rep).post('/apps/sampbidx/transfers/company', { companyId, contactId: lena(), extraContactIds: [priya()] }).expect(200);
    body = sbx.clients.get(companyId)!.json as { contacts: { externalId: string; role: string }[] };
    expect(body.contacts.map((c) => [c.externalId, c.role])).toEqual([
      [lena(), 'PRIMARY'],
      [priya(), 'PRIMARY'],
    ]);
    expect(sbx.clients.size).toBe(1);
  });

  it('sends the RFQ subject, the RFQ email and its documents with the company, to the primary and CC people', async () => {
    const upload = async (name: string, type: string, body: Buffer) => (await rep.agent.post(`/api/v1/apps/sampbidx/attachments?name=${encodeURIComponent(name)}`).set('origin', ORIGIN).set('content-type', type).send(body).expect(200)).body.id as string;
    const brief = await upload('Oncology brief.pdf', 'application/pdf', Buffer.from('%PDF-1.4 brief'));
    const quota = await upload('Quota sheet.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', Buffer.from('xlsx bytes'));
    const text = 'Hi team,\n\nPlease quote 150 oncologists in India, 20 min online. Brief and quotas attached.\n\nThanks,\nPriya';
    // Subject is required with an email, and nothing goes when it is missing.
    const puts = sbx.clients.get(companyId)!.puts;
    await api(rep).post('/apps/sampbidx/transfers/company', { companyId, contactId: priya(), ccContactIds: [lena()], rfqEmail: { subject: '', text, attachmentIds: [brief] } }).expect(400);
    expect(sbx.clients.get(companyId)!.puts).toBe(puts);

    const r = (
      await api(rep)
        .post('/apps/sampbidx/transfers/company', { companyId, contactId: priya(), primaryContactIds: [omar()], ccContactIds: [lena()], rfqEmail: { subject: 'RFQ: Oncologists India n=150', text, attachmentIds: [brief, quota] } })
        .expect(200)
    ).body as SampbidxCompanySendResult;
    expect(r.client.delivery).toBe('SENT');
    expect(r.email).toMatchObject({ kind: 'PASTED_EMAIL', delivery: 'SENT', title: 'RFQ: Oncologists India n=150' });
    const got = sbx.received.at(-1)!;
    expect(got.path).toBe('/v1/rfq-emails');
    const json = got.json as { client: { id: string; externalId: string }; recipients: { primary: { externalId: string }[]; cc: { externalId: string }[] }; contact: { id: string }; email: { subject: string; text: string; attachmentsIncluded: boolean }; attachments: { name: string }[]; sourceReference: unknown };
    expect(json.client).toEqual({ id: sbx.clients.get(companyId)!.id, externalId: companyId });
    expect(json.recipients.primary.map((x) => x.externalId)).toEqual([priya(), omar()]);
    expect(json.recipients.cc.map((x) => x.externalId)).toEqual([lena()]);
    expect(json.contact.id).toBe(priya());
    expect(json.email).toMatchObject({ subject: 'RFQ: Oncologists India n=150', text, attachmentsIncluded: true });
    expect(json.attachments.map((a) => a.name)).toEqual(['Oncology brief.pdf', 'Quota sheet.xlsx']);
    expect(got.parts.filter((p) => p.name === 'files').map((p) => p.filename)).toEqual(['Oncology brief.pdf', 'Quota sheet.xlsx']);
    // The same email again is refused before anything is sent, client included.
    const before = sbx.clients.get(companyId)!.puts;
    const dup = await api(rep).post('/apps/sampbidx/transfers/company', { companyId, contactId: priya(), rfqEmail: { subject: 'RFQ: Oncologists India n=150', text, attachmentIds: [] } }).expect(409);
    expect(dup.body.error.code).toBe('ALREADY_SENT');
    expect(sbx.clients.get(companyId)!.puts).toBe(before);
    // Documents already sent cannot be reused by accident.
    await api(rep).post('/apps/sampbidx/transfers/company', { companyId, contactId: priya(), rfqEmail: { subject: 'Another', text: `${text} (second wave)`, attachmentIds: [brief] } }).expect(400);
  });
});
