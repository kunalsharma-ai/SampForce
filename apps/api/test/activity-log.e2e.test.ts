import type { INestApplication } from '@nestjs/common';
import type { AuditLogPage, AuditLogRow, TimelinePage } from '@dealflow/types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, ownerClient, registerUser, startApp, type TestUser } from './helpers';

/*
 * The time log (ADR 0126): every change a signed-in person makes is recorded with who, which record and the time to
 * the second, whether or not its module wrote an entry; the log filters by person, record, action and a time frame
 * in the viewer's time zone; it downloads as a spreadsheet; and each record's timeline shows its changes.
 */
describe('time log of every change', () => {
  let app: INestApplication;
  let owner: TestUser;
  let other: TestUser;
  let companyId: string;
  const db = ownerClient();
  const log = async (user: TestUser, query = ''): Promise<AuditLogRow[]> => ((await api(user).get(`/audit-logs?limit=100${query}`).expect(200)).body as AuditLogPage).items;

  beforeAll(async () => {
    app = await startApp();
    owner = await registerUser(app, 'Time Log Org');
    other = await registerUser(app, 'Someone Else');
    companyId = (await api(owner).post('/companies', { name: 'Ledger Labs' }).expect(201)).body.id;
  });

  afterAll(async () => {
    await db.$disconnect();
    await app.close();
  });

  it('records a change whose module writes no entry, with who, which record, what was set and when', async () => {
    const before = Date.now();
    await api(owner).post('/calls/favorites', { companyId, on: true }).expect(204);
    const [row] = await log(owner, '&action=call.favorite');
    expect(row).toMatchObject({ action: 'call.favorite_added', auto: true, verb: 'created', summary: 'Call: favorite added', outcome: 'DONE', actor: { name: 'User Time Log Org' } });
    // The company the request named is the record, and lines say its name, not its id.
    expect(row!.record).toEqual({ type: 'company', id: companyId, label: 'Ledger Labs' });
    expect(row!.changes).toEqual(['Company: Ledger Labs', 'On: yes']);
    // To the millisecond, as the server saw it.
    expect(new Date(row!.createdAt).getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(row!.createdAt).toMatch(/T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    // Another organisation never sees it.
    expect(await log(other, '&action=call.favorite')).toEqual([]);
  });

  it('adds nothing when the module recorded its own entry, and shows the field-by-field change', async () => {
    await api(owner).patch(`/companies/${companyId}`, { industry: 'Market research' }).expect(200);
    const rows = await log(owner, `&entityType=company&entityId=${companyId}&action=company.`);
    expect(rows.map((r) => r.action)).toEqual(['company.updated', 'company.created']);
    expect(rows[0]!.auto).toBe(false);
    expect(rows[0]!.changes).toEqual(['Industry: none → Market research']);
    expect(rows[0]!.record).toMatchObject({ type: 'company', label: 'Ledger Labs' });
  });

  it('leaves out writes that only check something', async () => {
    const count = await db.auditLog.count({ where: { tenantId: owner.tenantId } });
    await api(owner).post('/auth/confirm-password', { password: owner.password }).expect(200);
    expect(await db.auditLog.count({ where: { tenantId: owner.tenantId } })).toBe(count);
  });

  it('filters by person, kind of action, record type and a time frame in the viewer’s time zone', async () => {
    const all = await log(owner);
    const me = all.find((r) => r.actor)!.actor!.id;
    expect((await log(owner, `&actorUserId=${me}`)).length).toBe(all.filter((r) => r.actor?.id === me).length);
    expect((await log(owner, '&verb=updated')).every((r) => r.verb === 'updated')).toBe(true);
    expect((await log(owner, '&verb=created')).map((r) => r.action)).toEqual(expect.arrayContaining(['company.created', 'call.favorite_added']));
    expect((await log(owner, '&entityType=company')).every((r) => r.entityType === 'company')).toBe(true);

    // A time frame to the second, in India time: the entry falls inside a frame around it and outside one before it.
    const at = new Date(all[0]!.createdAt);
    const ist = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 19);
    const inside = await log(owner, `&tz=Asia/Kolkata&from=${ist(new Date(at.getTime() - 1000))}&to=${ist(at)}`);
    expect(inside.map((r) => r.id)).toContain(all[0]!.id);
    const earlier = await log(owner, `&tz=Asia/Kolkata&to=${ist(new Date(at.getTime() - 60_000))}`);
    expect(earlier.map((r) => r.id)).not.toContain(all[0]!.id);

    const filters = (await api(owner).get('/audit-logs/filters').expect(200)).body as { recordTypes: { type: string; label: string }[] };
    expect(filters.recordTypes).toEqual(expect.arrayContaining([{ type: 'company', label: 'Company' }]));
    await api(owner).get('/audit-logs?tz=Mars/Olympus').expect(400);
  });

  it('downloads the log as a spreadsheet with the date and the time to the second in the viewer’s zone', async () => {
    const res = await api(owner).get(`/audit-logs/export?tz=Asia/Kolkata&entityType=company&entityId=${companyId}&action=company.`).expect(200);
    expect(res.headers['content-type']).toContain('text/csv');
    const lines = (res.text as string).replace(/^\uFEFF/, '').trim().split('\r\n');
    expect(lines[0]).toBe('Date,Time,Time zone,Person,Workspace,What,Action code,Record type,Record,Changes,Result,IP address,Recorded at (UTC)');
    expect(lines).toHaveLength(3);
    expect(lines[1]).toMatch(/^\d{2} [A-Z][a-z]{2} \d{4},\d{2}:\d{2}:\d{2},Asia\/Kolkata,User Time Log Org,/);
    expect(lines[1]).toContain('company.updated');
  });

  it('shows the record’s changes, with who made them, in its timeline', async () => {
    const page = (await api(owner).get(`/timeline/company/${companyId}?kinds=change`).expect(200)).body as TimelinePage;
    expect(page.items.map((i) => i.title)).toEqual(['Changed company', 'Call: favorite added']);
    expect(page.items[0]).toMatchObject({ kind: 'change', title: 'Changed company', detail: 'Industry: none → Market research', actor: { name: 'User Time Log Org' } });
    const everything = (await api(owner).get(`/timeline/company/${companyId}`).expect(200)).body as TimelinePage;
    expect(everything.items.map((i) => i.kind)).toEqual(['change', 'change', 'created']);
  });

  it('shows one record’s history to anyone who may read the record, and to no other organisation', async () => {
    const page = (await api(owner).get(`/audit-logs/record/company/${companyId}`).expect(200)).body as AuditLogPage;
    expect(page.items.map((r) => r.action)).toEqual(['company.updated', 'call.favorite_added', 'company.created']);
    await api(other).get(`/audit-logs/record/company/${companyId}`).expect(404);
  });
});
