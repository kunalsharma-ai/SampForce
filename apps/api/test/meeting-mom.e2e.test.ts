import type { INestApplication } from '@nestjs/common';
import type { MeetingDetail, MomOrganiseResult, MomRow } from '@dealflow/types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AiGateway } from '../src/ai/gateway.service';
import { api, ownerClient, registerUser, startApp, type TestUser, workspacePerson } from './helpers';

const DAY = 86_400_000;
const at = (days: number, hour: number) => {
  const d = new Date(Date.now() + days * DAY);
  d.setUTCHours(hour, 0, 0, 0);
  return d.toISOString();
};

const NOTES = `Objective: understand Binary's panel needs for India
Panel reach:
- They need 2,000 doctors across 5 cities
- Client feedback: happy with our healthcare panel size
Commercials:
- Budget is around 12 lakh for the first wave
- Decision: we start with a pilot in Mumbai
- Rahul will share the proposal by 15 Dec
- We will schedule a demo
- Is the incentive paid by Binary?
Mumbai has the most urgent need for oncologists
Next step: Binary to confirm the city list`;

/**
 * Universal MOM (ADR 0146): organise call notes by rules (AI optional, quotes only), save drafts with version checks,
 * make final and reopen, client and internal versions (internal notes never in the client one), PDF, and who may edit.
 */
describe('meetings: universal MOM', () => {
  let app: INestApplication;
  let owner: TestUser & { userId: string };
  let executive: TestUser;
  let meeting: MeetingDetail;
  const db = ownerClient();

  beforeAll(async () => {
    app = await startApp();
    const o = await registerUser(app, 'Frequent Research');
    owner = { ...o, userId: (await o.agent.get('/api/v1/auth/me').expect(200)).body.user.id };
    await db.subscription.update({ where: { tenantId: owner.tenantId }, data: { maxManagerWorkspaces: 3, maxExecutiveWorkspaces: 3 } });
    executive = await workspacePerson(app, owner, 'EXECUTIVE', 'Arun Executive');
    const binary = (await api(owner).post('/companies', { name: 'Binary Research', domain: 'binary.example' }).expect(201)).body.id as string;
    meeting = (await api(owner)
      .post('/meeting-center', {
        title: 'Discovery call',
        meetingType: 'discovery',
        companyId: binary,
        startAt: at(-1, 5),
        endAt: at(-1, 6),
        timeZone: 'Asia/Kolkata',
        platform: 'EXTERNAL',
        platformName: 'Zoom',
        participants: [{ name: 'Priya Shah', email: 'priya@binary.example', designation: 'Director', role: 'decision_maker' }],
      })
      .expect(201)).body;
  });

  afterAll(async () => {
    await db.$disconnect();
    await app.close();
  });

  it('organises notes by rules alone, keeps the wording and marks what is missing', async () => {
    const r = (await api(owner).post(`/meeting-center/${meeting.id}/mom/organise`, { notes: NOTES }).expect(200)).body as MomOrganiseResult;
    expect(r.method).toBe('rules');
    expect(r.content.decisions).toEqual(['we start with a pilot in Mumbai']);
    expect(r.content.actions[0]).toMatchObject({ item: 'Rahul will share the proposal by 15 Dec', owner: 'Rahul', deadline: expect.stringMatching(/-12-15$/) });
    expect(r.content.actions[1]).toMatchObject({ owner: 'Our team', deadline: null });
    expect(r.content.review.some((x) => x.note.startsWith('No deadline stated'))).toBe(true);
    // Nothing is saved until the person saves.
    expect(((await api(owner).get(`/meeting-center/${meeting.id}/mom`).expect(200)).body as MomRow).id).toBeNull();
  });

  it('keeps only AI findings that quote the notes, and works without AI', async () => {
    // No AI provider in tests: the rules answer stands and the reason is given.
    const plain = (await api(owner).post(`/meeting-center/${meeting.id}/mom/organise`, { notes: NOTES, useAi: true }).expect(200)).body as MomOrganiseResult;
    expect(plain.method).toBe('rules');
    expect(plain.aiError).toBeTruthy();

    // A model that invents a decision and a deadline next to a real quote.
    const gateway = app.get(AiGateway);
    const original = gateway.call.bind(gateway);
    gateway.call = (async () => ({
      content: [{ type: 'text', text: JSON.stringify({ objective: [], decisions: ['Binary signed a 50 lakh contract', 'Mumbai has the most urgent need for oncologists'], actions: ['Send the contract by Friday'], requirements: [], questions: [], nextSteps: [] }) }],
      stopReason: 'end_turn',
      inputTokens: 10,
      outputTokens: 10,
      provider: 'test',
      model: 'test',
    })) as unknown as typeof gateway.call;
    try {
      const r = (await api(owner).post(`/meeting-center/${meeting.id}/mom/organise`, { notes: NOTES, useAi: true }).expect(200)).body as MomOrganiseResult;
      expect(r.method).toBe('rules+ai');
      expect(r.content.decisions).toEqual(['we start with a pilot in Mumbai', 'Mumbai has the most urgent need for oncologists']);
      expect(JSON.stringify(r.content)).not.toContain('50 lakh contract');
      expect(JSON.stringify(r.content)).not.toContain('Send the contract by Friday');
    } finally {
      gateway.call = original;
    }
  });

  it('saves drafts with a version check, then makes it final and reopens it', async () => {
    const r = (await api(owner).post(`/meeting-center/${meeting.id}/mom/organise`, { notes: NOTES }).expect(200)).body as MomOrganiseResult;
    const content = { ...r.content, closing: 'Thank you for your time.', internalNotes: 'They are price sensitive' };
    const first = (await api(owner).put(`/meeting-center/${meeting.id}/mom`, { ...content, version: 0 }).expect(200)).body as MomRow;
    expect(first).toMatchObject({ status: 'DRAFT', version: 1 });
    const second = (await api(owner).put(`/meeting-center/${meeting.id}/mom`, { ...content, objective: 'Panel needs for India', version: 1 }).expect(200)).body as MomRow;
    expect(second.version).toBe(2);
    // A save based on an older version is refused instead of overwriting.
    const stale = await api(owner).put(`/meeting-center/${meeting.id}/mom`, { ...content, version: 1 }).expect(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');

    const final = (await api(owner).post(`/meeting-center/${meeting.id}/mom/final`, {}).expect(200)).body as MomRow;
    expect(final).toMatchObject({ status: 'FINAL', finalizedBy: { id: owner.userId } });
    expect((await api(owner).put(`/meeting-center/${meeting.id}/mom`, { ...content, version: final.version }).expect(409)).body.error.code).toBe('MOM_FINAL');
    const reopened = (await api(owner).post(`/meeting-center/${meeting.id}/mom/reopen`, {}).expect(200)).body as MomRow;
    expect(reopened.status).toBe('DRAFT');
    await api(owner).post(`/meeting-center/${meeting.id}/mom/final`, {}).expect(200);

    const history = ((await api(owner).get(`/meeting-center/${meeting.id}`).expect(200)).body as MeetingDetail).history.map((h) => h.kind);
    expect(history).toEqual(expect.arrayContaining(['mom_saved', 'mom_final', 'mom_reopened']));
  });

  it('gives a client version without internal notes, an internal version with them, and a PDF', async () => {
    const client = (await api(owner).get(`/meeting-center/${meeting.id}/mom/preview?version=client`).expect(200)).body.html as string;
    expect(client).toContain('Minutes of Meeting');
    expect(client).toContain('Binary Research');
    expect(client).toContain('Priya Shah');
    expect(client).toContain('we start with a pilot in Mumbai');
    expect(client).toContain('11. Closing remarks');
    expect(client).not.toContain('price sensitive');
    expect(client).not.toContain('Call notes as written');
    const internal = (await api(owner).get(`/meeting-center/${meeting.id}/mom/preview?version=internal`).expect(200)).body.html as string;
    expect(internal).toContain('They are price sensitive');

    const pdf = await owner.agent.get(`/api/v1/meeting-center/${meeting.id}/mom/pdf?version=client`).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.headers['content-disposition']).toMatch(/MOM-MTG-\d{5}-Binary-Research\.pdf/);
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('lets only people who may edit the meeting change its MOM', async () => {
    await api(executive).get(`/meeting-center/${meeting.id}/mom`).expect(404);
    const theirs = (await api(executive).post('/meeting-center', { title: 'Own call', meetingType: 'other', startAt: at(-2, 5), endAt: at(-2, 6), timeZone: 'UTC', platform: 'EXTERNAL' }).expect(201)).body as MeetingDetail;
    await api(executive).put(`/meeting-center/${theirs.id}/mom`, { objective: 'Mine' }).expect(200);
    const empty = await api(executive).post(`/meeting-center/${theirs.id}/mom/final`, {}).expect(200);
    expect(empty.body.status).toBe('FINAL');
  });
});
