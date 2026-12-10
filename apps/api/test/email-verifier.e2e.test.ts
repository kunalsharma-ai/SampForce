import type { INestApplication } from '@nestjs/common';
import { Workbook } from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { API_ENV, type ApiEnv } from '../src/common/env';
import { EmailChecker } from '../src/email-verifier/email-checker';
import { EmailVerifierService } from '../src/email-verifier/email-verifier.service';
import { isRoleAddress, refusalIsPolicy, validSyntax } from '../src/email-verifier/rules';
import { type MxFixture, startMxFixture } from './fixtures/mx-fixture';
import { api, ownerClient, registerUser, startApp, type TestUser } from './helpers';

/*
 * ADR 0110: the Email Verifier and the email pattern builder. Mail servers are a local stand-in (fixtures/mx-fixture)
 * and DNS answers come from EMAIL_VERIFIER_DNS_FIXTURE, so nothing leaves the machine.
 */
describe('email verifier and pattern builder', () => {
  let app: INestApplication;
  let mx: MxFixture;
  let owner: TestUser;
  let http: ReturnType<typeof api>;
  let verifier: EmailVerifierService;
  let env: ApiEnv;
  let acmeId: string;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    mx = await startMxFixture();
    app = await startApp();
    env = app.get(API_ENV);
    Object.assign(env, {
      EMAIL_VERIFIER_SMTP: true,
      EMAIL_VERIFIER_SMTP_PORT: mx.port,
      EMAIL_VERIFIER_HELO: 'crm.sampforce.test',
      EMAIL_VERIFIER_DNS_FIXTURE: JSON.stringify({
        'acme.test': ['127.0.0.1'],
        'catchall.test': ['127.0.0.1'],
        'greylist.test': ['127.0.0.1'],
        'blocked.test': ['127.0.0.1'],
        'full.test': ['127.0.0.1'],
        'nomail.test': [],
        // A domain whose mail server is behind a closed port.
        'closed.test': ['127.0.0.2'],
      }),
    });
    verifier = app.get(EmailVerifierService);
    owner = await registerUser(app, 'Verifier Org');
    http = api(owner);
    acmeId = (await http.post('/companies', { name: 'Acme Panels', country: 'IN', website: 'https://www.acme.test' }).expect(201)).body.id;
    const people: [string, string | null, string | null, string | null][] = [
      ['Jane', 'Doe', 'jane.doe@acme.test', 'Head of Research'],
      ['Ravi', 'Kumar', null, 'Project Manager'],
      ['Tomás', 'Herrera', null, null],
      ['Madonna', null, null, null],
      ['Ana', 'Lima', 'ana.lima@gmail.com', null],
    ];
    for (const [firstName, lastName, email, jobTitle] of people) {
      const body = { firstName, companyId: acmeId, ...(lastName ? { lastName } : {}), ...(email ? { email } : {}), ...(jobTitle ? { jobTitle } : {}) };
      ids[firstName] = (await http.post('/contacts', body).expect(201)).body.id;
    }
    mx.mailboxes.add('jane.doe@acme.test');
    mx.mailboxes.add('ravi.kumar@acme.test');
  });

  afterAll(async () => {
    // Nothing stays queued for later test files: their workers have no stand-in mail server and would ask real DNS.
    const db = ownerClient();
    await db.emailCheck.updateMany({ where: { queuedAt: { not: null } }, data: { queuedAt: null, nextRunAt: null } });
    await db.$disconnect();
    await app.close();
    await mx.close();
  });

  it('knows spelling, shared mailboxes and policy refusals without the network', () => {
    expect(validSyntax('jane.doe@acme.test')).toBe(true);
    expect(validSyntax('jane..doe@acme.test')).toBe(false);
    expect(validSyntax('jane@acme')).toBe(false);
    expect(validSyntax('jane doe@acme.test')).toBe(false);
    expect(isRoleAddress('info')).toBe(true);
    expect(isRoleAddress('jane.doe')).toBe(false);
    expect(refusalIsPolicy('5.7.1 Client host blocked using Spamhaus')).toBe(true);
    expect(refusalIsPolicy('5.1.1 User unknown')).toBe(false);
  });

  it('learns the company’s pattern from the one known address and proposes the rest', async () => {
    const plan = (await http.post(`/companies/${acmeId}/email-pattern/preview`, {}).expect(200)).body;
    expect(plan).toMatchObject({ domain: 'acme.test', domainSource: 'emails', pattern: '{first}.{last}', patternSource: 'detected' });
    expect(plan.examples).toEqual([{ email: 'jane.doe@acme.test', name: 'Jane Doe', patterns: ['{first}.{last}'] }]);
    const byName = Object.fromEntries(plan.employees.map((e: { name: string }) => [e.name, e]));
    expect(byName['Ravi Kumar']).toMatchObject({ proposed: 'ravi.kumar@acme.test', state: 'ok' });
    // Accents are dropped; a person without a last name cannot follow first.last.
    expect(byName['Tomás Herrera']).toMatchObject({ proposed: 'tomas.herrera@acme.test', state: 'ok' });
    expect(byName['Madonna']).toMatchObject({ proposed: null, state: 'missing_name' });
    expect(byName['Jane Doe']).toMatchObject({ email: 'jane.doe@acme.test', state: 'has_email' });
    // A personal mailbox says nothing about the company's pattern.
    expect(byName['Ana Lima']).toMatchObject({ email: 'ana.lima@gmail.com', state: 'has_email' });

    // Another pattern can be chosen; first-only works without a last name.
    const flast = (await http.post(`/companies/${acmeId}/email-pattern/preview`, { pattern: '{f}{last}' }).expect(200)).body;
    expect(flast.employees.find((e: { name: string }) => e.name === 'Ravi Kumar').proposed).toBe('rkumar@acme.test');
    const first = (await http.post(`/companies/${acmeId}/email-pattern/preview`, { pattern: '{first}' }).expect(200)).body;
    expect(first.employees.find((e: { name: string }) => e.name === 'Madonna')).toMatchObject({ proposed: 'madonna@acme.test', state: 'ok' });

    // One address typed by hand teaches the pattern too.
    const typed = (await http.post(`/companies/${acmeId}/email-pattern/preview`, { example: { email: 'jdoe@acme-group.test', firstName: 'Jane', lastName: 'Doe' } }).expect(200)).body;
    expect(typed).toMatchObject({ domain: 'acme-group.test', domainSource: 'given', pattern: '{f}{last}' });
    expect(typed.employees.find((e: { name: string }) => e.name === 'Ravi Kumar').proposed).toBe('rkumar@acme-group.test');
  });

  it('saves approved addresses on the employees, marked as guessed, and queues them', async () => {
    const r = (await http.post(`/companies/${acmeId}/email-pattern/apply`, { pattern: '{first}.{last}', domain: 'acme.test', contactIds: [ids.Ravi, ids['Tomás'], ids.Madonna, ids.Jane], verify: true }).expect(200)).body;
    expect(r.saved).toEqual([
      { contactId: ids.Ravi, email: 'ravi.kumar@acme.test' },
      { contactId: ids['Tomás'], email: 'tomas.herrera@acme.test' },
    ]);
    expect(r.skipped).toEqual([
      { contactId: ids.Madonna, reason: 'missing_name' },
      { contactId: ids.Jane, reason: 'has_email' },
    ]);
    expect(r.queued).toBe(2);
    const ravi = (await http.get(`/contacts/${ids.Ravi}`).expect(200)).body;
    expect(ravi.email).toBe('ravi.kumar@acme.test');
    const look = (await http.post('/email-verifier/lookup', { emails: ['ravi.kumar@acme.test', 'jane.doe@acme.test'] }).expect(200)).body;
    expect(look['ravi.kumar@acme.test']).toMatchObject({ status: null, queued: true, guessed: true, guessPattern: '{first}.{last}', guessFrom: 'jane.doe@acme.test' });
    expect(look['jane.doe@acme.test']).toMatchObject({ status: null, queued: false, guessed: false });
  });

  it('lists every address in the CRM, from employees, companies and leads', async () => {
    await http.patch(`/companies/${acmeId}`, { primaryEmail: 'info@acme.test' }).expect(200);
    await http.post('/leads', { fullName: 'Owen Price', email: 'owen@catchall.test' }).expect(201);
    for (const [firstName, email] of [['Grey', 'grey@greylist.test'], ['Block', 'b@blocked.test'], ['Full', 'f@full.test'], ['No', 'no@nomail.test'], ['Gone', 'x@missing-domain.test'], ['Closed', 'c@closed.test'], ['Ghost', 'ghost@acme.test'], ['Temp', 'temp@mailinator.com']]) {
      await http.post('/contacts', { firstName, lastName: 'Test', email }).expect(201);
    }
    const page = (await http.get('/email-verifier?pageSize=50').expect(200)).body;
    const emails = page.rows.map((r: { email: string }) => r.email);
    expect(emails).toEqual(expect.arrayContaining(['jane.doe@acme.test', 'ravi.kumar@acme.test', 'info@acme.test', 'owen@catchall.test', 'ana.lima@gmail.com', 'temp@mailinator.com']));
    expect(page.counts).toMatchObject({ all: emails.length, queued: 2, guessed: 2 });
    const info = page.rows.find((r: { email: string }) => r.email === 'info@acme.test');
    expect(info).toMatchObject({ role: true, holders: [{ type: 'company', id: acmeId, name: 'Acme Panels' }] });
    expect(page.rows.find((r: { email: string }) => r.email === 'owen@catchall.test').holders[0]).toMatchObject({ type: 'lead', name: 'Owen Price' });
    expect(page.rows.find((r: { email: string }) => r.email === 'ravi.kumar@acme.test').holders[0]).toMatchObject({ type: 'contact', name: 'Ravi Kumar', companyName: 'Acme Panels' });
  });

  it('checks everything in the background and copies each status to the records', async () => {
    const before = mx.commands.length;
    expect((await http.post('/email-verifier/verify', { scope: 'all' }).expect(200)).body.queued).toBeGreaterThanOrEqual(14);
    while ((await verifier.runDue(new Date(), true)) > 0);
    const page = (await http.get('/email-verifier?pageSize=50').expect(200)).body;
    const status = Object.fromEntries(page.rows.map((r: { email: string; status: string; reason: string }) => [r.email, [r.status, r.reason]]));
    expect(status).toMatchObject({
      'jane.doe@acme.test': ['valid', 'mailbox_ok'],
      'ravi.kumar@acme.test': ['valid', 'mailbox_ok'],
      'tomas.herrera@acme.test': ['invalid', 'mailbox_missing'],
      'ghost@acme.test': ['invalid', 'mailbox_missing'],
      'info@acme.test': ['invalid', 'mailbox_missing'],
      'owen@catchall.test': ['catch_all', 'accept_all'],
      'grey@greylist.test': ['unknown', 'smtp_temporary'],
      'b@blocked.test': ['unknown', 'smtp_refused'],
      'f@full.test': ['risky', 'mailbox_full'],
      'no@nomail.test': ['invalid', 'no_mail_server'],
      'x@missing-domain.test': ['invalid', 'no_domain'],
      'c@closed.test': ['unknown', 'smtp_unreachable'],
      'temp@mailinator.com': ['risky', 'disposable'],
    });
    expect(page.smtp).toEqual({ enabled: true, unreachable: 1 });
    // Greylisting is tried once more a few minutes later; meanwhile the address shows its answer, not Checking.
    expect(page.rows.find((r: { email: string }) => r.email === 'grey@greylist.test').queued).toBe(false);
    expect(page.counts.queued).toBe(0);
    const db0 = ownerClient();
    const grey = await db0.emailCheck.findFirst({ where: { tenantId: owner.tenantId, email: 'grey@greylist.test' } });
    await db0.$disconnect();
    expect(grey?.queuedAt).not.toBeNull();
    expect(grey!.nextRunAt!.getTime()).toBeGreaterThan(Date.now() + 2 * 60_000);
    // Mailbox questions only: nothing was ever sent, and one conversation covered all of acme.test.
    const used = mx.commands.slice(before);
    expect(used.some((c) => /^DATA/i.test(c))).toBe(false);
    expect(used.filter((c) => /^MAIL FROM:<verify@crm\.sampforce\.test>$/.test(c)).length).toBeGreaterThan(0);
    expect(used.filter((c) => /^RCPT TO:<sf-check-[0-9a-f]+@acme\.test>$/.test(c))).toHaveLength(1);

    // The contacts and leads carry the same status, which the rest of the CRM reads.
    expect((await http.get(`/contacts/${ids['Tomás']}`).expect(200)).body.emailStatus).toBe('invalid');
    expect((await http.get(`/contacts/${ids.Ravi}`).expect(200)).body.emailStatus).toBe('valid');
    const db = ownerClient();
    const lead = await db.lead.findFirst({ where: { tenantId: owner.tenantId, email: 'owen@catchall.test' } });
    await db.$disconnect();
    expect(lead?.emailStatus).toBe('catch_all');

    // Filters by status and source.
    const invalid = (await http.get('/email-verifier?status=invalid').expect(200)).body;
    expect(invalid.rows.every((r: { status: string }) => r.status === 'invalid')).toBe(true);
    expect(invalid.total).toBe(page.counts.invalid);
    const leads = (await http.get('/email-verifier?source=lead').expect(200)).body;
    expect(leads.rows.map((r: { email: string }) => r.email)).toEqual(['owen@catchall.test']);
    const guessed = (await http.get('/email-verifier?guessed=true').expect(200)).body;
    expect(guessed.rows.map((r: { email: string }) => r.email).sort()).toEqual(['ravi.kumar@acme.test', 'tomas.herrera@acme.test']);
  });

  it('checks one address straight away, and says Unknown when mailbox checks are off', async () => {
    mx.mailboxes.add('ghost@acme.test');
    const r = (await http.post('/email-verifier/check', { email: 'Ghost@Acme.test' }).expect(200)).body;
    expect(r).toMatchObject({ email: 'ghost@acme.test', status: 'valid', reason: 'mailbox_ok', queued: false, smtpCode: 250 });
    expect(r.holders[0]).toMatchObject({ type: 'contact', name: 'Ghost Test' });

    env.EMAIL_VERIFIER_SMTP = false;
    try {
      const off = (await http.post('/email-verifier/check', { email: 'jane.doe@acme.test' }).expect(200)).body;
      expect(off).toMatchObject({ status: 'unknown', reason: 'smtp_off', mx: '127.0.0.1' });
      const page = (await http.get('/email-verifier?status=valid').expect(200)).body;
      expect(page.smtp.enabled).toBe(false);
    } finally {
      env.EMAIL_VERIFIER_SMTP = true;
    }
    const bad = (await http.post('/email-verifier/check', { email: 'not an address' }).expect(200)).body;
    expect(bad).toMatchObject({ status: 'invalid', reason: 'syntax' });
  });

  it('queues only unchecked addresses when asked, and never addresses outside the CRM', async () => {
    await http.post('/contacts', { firstName: 'New', lastName: 'Person', email: 'new.person@acme.test' }).expect(201);
    expect((await http.post('/email-verifier/verify', { scope: 'unchecked' }).expect(200)).body.queued).toBe(1);
    expect((await http.post('/email-verifier/verify', { emails: ['stranger@acme.test'] }).expect(200)).body.queued).toBe(0);
    await http.post('/email-verifier/verify', {}).expect(400);
  });

  it('keeps each workspace’s statuses to itself', async () => {
    const other = api(await registerUser(app, 'Other Org'));
    const look = (await other.post('/email-verifier/lookup', { emails: ['jane.doe@acme.test'] }).expect(200)).body;
    expect(look['jane.doe@acme.test'].status).toBeNull();
    expect((await other.get('/email-verifier').expect(200)).body.counts.all).toBe(0);
    await other.post(`/companies/${acmeId}/email-pattern/preview`, {}).expect(404);
  });

  it('checks every address that enters the CRM by itself, whichever way it came in', async () => {
    env.EMAIL_VERIFIER_AUTO = true;
    try {
      const user = await registerUser(app, 'Auto Org');
      const auto = api(user);
      mx.mailboxes.add('mia.lopez@acme.test');
      // Typed in by a person, and a company's main address.
      const mia = (await auto.post('/contacts', { firstName: 'Mia', lastName: 'Lopez', email: 'Mia.Lopez@acme.test' }).expect(201)).body.id;
      const company = (await auto.post('/companies', { name: 'Auto Panels', country: 'IN', primaryEmail: 'hello@catchall.test' }).expect(201)).body.id;
      // Written straight to the database, as an import, company auto-fill or Find people would.
      const db = ownerClient();
      await db.contact.create({ data: { tenantId: user.tenantId, firstName: 'Imported', lastName: 'Person', email: 'imported@nomail.test', companyId: company } });
      await db.$disconnect();

      // The worker's look finds all three and checks them, without anyone pressing Verify.
      await verifier.discover(new Date(), true);
      const queued = async () => (await auto.get('/email-verifier?pageSize=50').expect(200)).body.counts.queued;
      expect(await queued()).toBe(3);
      await verifier.discover(new Date(), true);
      expect(await queued()).toBe(3);
      while ((await verifier.runDue(new Date(), true)) > 0);
      const look = (await auto.post('/email-verifier/lookup', { emails: ['mia.lopez@acme.test', 'hello@catchall.test', 'imported@nomail.test'] }).expect(200)).body;
      expect(look['mia.lopez@acme.test']).toMatchObject({ status: 'valid', queued: false });
      expect(look['hello@catchall.test']).toMatchObject({ status: 'catch_all' });
      expect(look['imported@nomail.test']).toMatchObject({ status: 'invalid', reason: 'no_mail_server' });
      expect((await auto.get(`/contacts/${mia}`).expect(200)).body.emailStatus).toBe('valid');

      // A changed address is new, so it is checked too; one already checked keeps its result.
      await auto.patch(`/contacts/${mia}`, { email: 'mia@acme.test' }).expect(200);
      await verifier.discover(new Date(), true);
      expect(await queued()).toBe(1);
      while ((await verifier.runDue(new Date(), true)) > 0);
      expect((await auto.post('/email-verifier/lookup', { emails: ['mia@acme.test'] }).expect(200)).body['mia@acme.test']).toMatchObject({ status: 'invalid', reason: 'mailbox_missing' });

      // An address shown on a page before the worker's next look is queued by the icon's own request.
      await auto.post('/leads', { fullName: 'Lee Shown', email: 'lee@acme.test' }).expect(201);
      expect((await auto.post('/email-verifier/lookup', { emails: ['lee@acme.test', 'nobody@elsewhere.test'] }).expect(200)).body).toMatchObject({
        'lee@acme.test': { status: null, queued: true },
        // Not in the CRM: left alone.
        'nobody@elsewhere.test': { status: null, queued: false },
      });
    } finally {
      env.EMAIL_VERIFIER_AUTO = false;
    }
  });

  it('downloads each status as an Excel file with the person’s name, designation, company and phone', async () => {
    const res = await http.get('/email-verifier/export?status=valid').buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    }).expect(200);
    expect(res.headers['content-type']).toContain('spreadsheetml');
    expect(res.headers['content-disposition']).toMatch(/sampforce-emails-valid-\d{4}-\d{2}-\d{2}\.xlsx/);
    const wb = new Workbook();
    await wb.xlsx.load(res.body as unknown as ArrayBuffer);
    const sheet = wb.getWorksheet('Valid emails')!;
    const header = (sheet.getRow(1).values as unknown[]).slice(1);
    expect(header.slice(0, 8)).toEqual(['Email', 'Status', 'What it means', 'Name', 'Kept on', 'Designation', 'Company', 'Phone']);
    const rows = sheet.getSheetValues().slice(2).map((r) => (r as unknown[]).slice(1));
    expect(rows.every((r) => r[1] === 'Valid')).toBe(true);
    expect(rows).toContainEqual(expect.arrayContaining(['ravi.kumar@acme.test', 'Valid', 'Ravi Kumar', 'Employee', 'Acme Panels']));
    const summary = wb.getWorksheet('Summary')!;
    const valid = summary.getSheetValues().find((r) => (r as unknown[] | undefined)?.[1] === 'Valid') as unknown[];
    expect(valid[2]).toBe(rows.length);
    // Every status can be downloaded; a filter nobody matches gives an empty sheet, not an error.
    await http.get('/email-verifier/export?status=bounced').expect(200);
    await http.get('/email-verifier/export?status=nonsense').expect(400);
  });

  it('checks a big list of one domain in parallel conversations, asking the made-up address once', async () => {
    const checker = app.get(EmailChecker);
    const emails = Array.from({ length: 45 }, (_, i) => `person${i}@acme.test`);
    mx.mailboxes.add('person7@acme.test');
    const before = mx.commands.length;
    const out = await checker.checkDomain('acme.test', emails);
    expect(out.size).toBe(45);
    expect(out.get('person7@acme.test')).toMatchObject({ status: 'valid', reason: 'mailbox_ok' });
    expect(out.get('person8@acme.test')).toMatchObject({ status: 'invalid', reason: 'mailbox_missing' });
    const used = mx.commands.slice(before);
    // 45 addresses = three conversations of up to 20; the accept-all test address is asked in the first only.
    expect(used.filter((c) => /^MAIL FROM/.test(c))).toHaveLength(3);
    expect(used.filter((c) => /^RCPT TO:<sf-check-/.test(c))).toHaveLength(1);
  });

  it('says Domain OK at once when this server cannot reach port 25, and checks again once it can', async () => {
    const checker = app.get(EmailChecker);
    // Nothing listens on 127.0.0.2: the same as a hosting provider dropping outgoing port 25.
    env.EMAIL_VERIFIER_PORT_TEST_HOSTS = '127.0.0.2';
    checker.forgetCaches();
    try {
      const test = (await http.get('/email-verifier/server-check?fresh=true').expect(200)).body;
      expect(test).toMatchObject({ state: 'blocked', host: '127.0.0.2', helo: 'crm.sampforce.test', mailFrom: 'verify@crm.sampforce.test', heloLooksWrong: true });
      const started = Date.now();
      const r = (await http.post('/email-verifier/check', { email: 'ravi.kumar@acme.test' }).expect(200)).body;
      expect(Date.now() - started).toBeLessThan(3000);
      expect(r).toMatchObject({ status: 'unknown', reason: 'smtp_blocked', mx: '127.0.0.1' });
      const page = (await http.get('/email-verifier?status=domain_ok').expect(200)).body;
      expect(page.rows.map((x: { email: string }) => x.email)).toContain('ravi.kumar@acme.test');
      expect(page.counts.domain_ok).toBe(page.total);
      expect((await http.get('/email-verifier?status=unknown').expect(200)).body.rows.map((x: { email: string }) => x.email)).not.toContain('ravi.kumar@acme.test');
    } finally {
      // The mail server is reachable again: a fresh test re-queues what could not be checked.
      env.EMAIL_VERIFIER_PORT_TEST_HOSTS = '127.0.0.1';
    }
    try {
      expect((await http.get('/email-verifier/server-check?fresh=true').expect(200)).body).toMatchObject({ state: 'open', host: '127.0.0.1' });
      expect((await http.post('/email-verifier/lookup', { emails: ['ravi.kumar@acme.test'] }).expect(200)).body['ravi.kumar@acme.test']).toMatchObject({ queued: true });
      while ((await verifier.runDue(new Date(), true)) > 0);
      expect((await http.post('/email-verifier/lookup', { emails: ['ravi.kumar@acme.test'] }).expect(200)).body['ravi.kumar@acme.test']).toMatchObject({ status: 'valid', queued: false });
    } finally {
      env.EMAIL_VERIFIER_PORT_TEST_HOSTS = undefined;
      checker.forgetCaches();
    }
  });

  it('corrects an address on every record that has it, and checks the new one at once', async () => {
    mx.mailboxes.add('j.doe@acme.test');
    const r = (await http.post('/email-verifier/change', { from: 'jane.doe@acme.test', to: 'J.Doe@Acme.test' }).expect(200)).body;
    expect(r.row).toMatchObject({ email: 'j.doe@acme.test', status: 'valid', reason: 'mailbox_ok', queued: false });
    expect(r.changed).toEqual([expect.objectContaining({ type: 'contact', id: ids.Jane })]);
    expect(r.skipped).toEqual([]);
    const jane = (await http.get(`/contacts/${ids.Jane}`).expect(200)).body;
    expect(jane.email).toBe('j.doe@acme.test');
    expect(jane.emailStatus).toBe('valid');
    expect(jane.emails.map((p: { value: string }) => p.value)).toEqual(['j.doe@acme.test']);

    // A company's main address changes on the company.
    const c = (await http.post('/email-verifier/change', { from: 'info@acme.test', to: 'sales@acme.test' }).expect(200)).body;
    expect(c.row).toMatchObject({ email: 'sales@acme.test', status: 'invalid' });
    expect((await http.get(`/companies/${acmeId}`).expect(200)).body.primaryEmail).toBe('sales@acme.test');

    await http.post('/email-verifier/change', { from: 'j.doe@acme.test', to: 'not an address' }).expect(400);
    await http.post('/email-verifier/change', { from: 'j.doe@acme.test', to: 'j.doe@acme.test' }).expect(400);
    await http.post('/email-verifier/change', { from: 'nobody@acme.test', to: 'some@acme.test' }).expect(404);
    // Someone else's workspace cannot touch the address.
    const other = api(await registerUser(app, 'Edit Other Org'));
    await other.post('/email-verifier/change', { from: 'j.doe@acme.test', to: 'x@acme.test' }).expect(404);
  });

  it('checks a new address within seconds, without waiting for the worker', async () => {
    env.EMAIL_VERIFIER_AUTO = true;
    env.EMAIL_VERIFIER_INSTANT = true;
    try {
      mx.mailboxes.add('fast.one@acme.test');
      await http.post('/contacts', { firstName: 'Fast', lastName: 'One', email: 'fast.one@acme.test' }).expect(201);
      const started = Date.now();
      // The page's badge asks for the address; that queues it and the API checks it straight away.
      let info = (await http.post('/email-verifier/lookup', { emails: ['fast.one@acme.test'] }).expect(200)).body['fast.one@acme.test'];
      expect(info.queued).toBe(true);
      while (info.queued && Date.now() - started < 5000) {
        await new Promise((res) => setTimeout(res, 100));
        info = (await http.post('/email-verifier/lookup', { emails: ['fast.one@acme.test'] }).expect(200)).body['fast.one@acme.test'];
      }
      expect(info).toMatchObject({ status: 'valid', reason: 'mailbox_ok', queued: false });
      expect(Date.now() - started).toBeLessThan(5000);
    } finally {
      env.EMAIL_VERIFIER_AUTO = false;
      env.EMAIL_VERIFIER_INSTANT = false;
    }
  });
});
