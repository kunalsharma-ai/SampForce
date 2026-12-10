import type { INestApplication } from '@nestjs/common';
import sharp from 'sharp';
import type { AttemptView, CertificateCandidate, CertificateRow, CertificateTemplatesView, CertificateTemplateView, LearningModuleDetail, MyLearningView, SignatureView } from '@dealflow/types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, ownerClient, registerUser, startApp, type TestUser, workspacePerson } from './helpers';

type Person = TestUser & { userId: string; workspaceId: string };

async function download(u: TestUser, url: string, expectStatus = 200) {
  const res = await u.agent
    .get(`/api/v1${url}`)
    .buffer(true)
    .parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    })
    .expect(expectStatus);
  return res;
}

const images = (pdf: Buffer) => (pdf.toString('latin1').match(/\/Subtype \/Image/g) ?? []).length;

/** A signature as someone would draw it: a dark scribble on white paper, as a PNG data URL. */
async function drawnSignature(): Promise<string> {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="200"><rect width="600" height="200" fill="#fafafa"/><path d="M20 140 C 80 20, 120 180, 180 100 S 280 40, 320 120 S 440 160, 580 60" stroke="#1e3a8a" stroke-width="7" fill="none"/></svg>';
  return `data:image/png;base64,${(await sharp(Buffer.from(svg)).png().toBuffer()).toString('base64')}`;
}

/** A published course with one multiple-choice question; `certificate` false = it awards none by itself. */
async function course(u: TestUser, title: string, extra: Record<string, unknown> = {}): Promise<string> {
  const m = (await api(u).post('/learning/modules', { title, ...extra }).expect(201)).body as LearningModuleDetail;
  const withLesson = (await api(u).post(`/learning/modules/${m.id}/lessons`, { title: 'Read: the essentials', kind: 'TEXT', body: 'Ask what the buyer compares the price with before you talk about a discount. '.repeat(6) }).expect(201)).body as LearningModuleDetail;
  lessonOf.set(m.id, withLesson.lessonList[0]!.id);
  await api(u)
    .post(`/learning/modules/${m.id}/questions/import`, { questions: [{ type: 'MCQ', text: 'Which comes first when a buyer says it costs too much?', options: [{ id: 'a', text: 'A discount' }, { id: 'b', text: 'A question' }], correctOptionIds: ['b'], marks: 5 }] })
    .expect(200);
  await api(u).post(`/learning/modules/${m.id}/publish`, {}).expect(200);
  return m.id;
}

const lessonOf = new Map<string, string>();

async function pass(u: TestUser, moduleId: string): Promise<AttemptView> {
  await api(u).put(`/learning/modules/${moduleId}/lessons/${lessonOf.get(moduleId)}/progress`, { done: true, seconds: 60 }).expect(200);
  const attempt = (await api(u).post(`/learning/modules/${moduleId}/attempts`, {}).expect(201)).body as AttemptView;
  const q = attempt.questions[0]!;
  const right = q.options.find((o) => o.text === 'A question')!;
  const out = (await api(u).post(`/learning/attempts/${attempt.id}/submit`, { answers: { [q.id]: { optionIds: [right.id] } } }).expect(200)).body as AttemptView;
  expect(out.passed).toBe(true);
  return out;
}

const certOf = async (u: TestUser, moduleId: string) => ((await api(u).get('/learning/me').expect(200)).body as MyLearningView).certificates.find((c) => c.moduleId === moduleId);

const baseTemplate = {
  title: 'Certificate',
  certificateType: 'of Completion',
  presentedLine: 'This certificate is proudly presented to',
  bodyLine: 'for successfully completing the learning module',
};

/*
 * Certificate templates (ADR 0127): the saved certificate design becomes the first template; administrators make more
 * from twelve designs with their own title, type, wording, issuer, signatory and drawn or uploaded signature; defaults
 * for managers and for executives; a module's own template; certificates given by hand and edited afterwards.
 */
describe('learning certificate templates', () => {
  let app: INestApplication;
  let owner: TestUser;
  let manager: Person;
  let exec: Person;
  const db = ownerClient();
  let signature: SignatureView;
  let forManagers: CertificateTemplateView;
  let forExecutives: CertificateTemplateView;
  let leadership: CertificateTemplateView;

  beforeAll(async () => {
    app = await startApp();
    owner = await registerUser(app, 'Templates Org');
    manager = await workspacePerson(app, owner, 'MANAGER', 'Meera Manager');
    await api(owner).put(`/workspaces/${manager.workspaceId}/permissions`, { canCreateExecutives: true }).expect(200);
    exec = await workspacePerson(app, manager, 'EXECUTIVE', 'Ravi Executive');
  });

  afterAll(async () => {
    await db.$disconnect();
    await app.close();
  });

  it('turns the certificate design saved in the settings into the first template, the default for everyone', async () => {
    await api(owner).put('/learning/settings', { issuerName: 'Templates Academy', signatoryName: 'Kunal Sharma', signatoryTitle: 'Founder', template: 'EXECUTIVE' }).expect(200);
    const v = (await api(owner).get('/learning/certificate-templates').expect(200)).body as CertificateTemplatesView;
    expect(v.canEdit).toBe(true);
    expect(v.templates).toEqual([expect.objectContaining({ name: 'Saved certificate design', design: 'EXECUTIVE', issuerName: 'Templates Academy', signatoryName: 'Kunal Sharma', signatoryTitle: 'Founder', awardTo: 'EVERYONE', isDefault: true, ...baseTemplate })]);
    // Once only, however often it is opened.
    await api(owner).get('/learning/certificate-templates').expect(200);
    expect(await db.learningCertificateTemplate.count({ where: { tenantId: owner.tenantId } })).toBe(1);
    // Managers who build courses see the templates to choose one; executives do not.
    const seen = (await api(manager).get('/learning/certificate-templates').expect(200)).body as CertificateTemplatesView;
    expect(seen.canEdit).toBe(false);
    await api(exec).get('/learning/certificate-templates').expect(404);
  });

  it('keeps a drawn or uploaded signature as see-through ink, and refuses an image with no signature on it', async () => {
    signature = (await api(owner).post('/learning/signatures', { dataUrl: await drawnSignature(), source: 'DRAWN' }).expect(201)).body as SignatureView;
    expect(signature.width).toBeGreaterThan(signature.height);
    const png = (await download(owner, `/learning/signatures/${signature.id}`)).body as Buffer;
    const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    // The corner (paper) is see-through; there is ink somewhere.
    expect(data[3]).toBe(0);
    let ink = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i]! > 200) ink++;
    expect(ink).toBeGreaterThan(100);
    expect(info.width).toBe(signature.width);

    const blank = `data:image/png;base64,${(await sharp({ create: { width: 300, height: 100, channels: 3, background: '#ffffff' } }).png().toBuffer()).toString('base64')}`;
    expect((await api(owner).post('/learning/signatures', { dataUrl: blank, source: 'UPLOADED' }).expect(400)).body.error.code).toBe('LEARNING_SIGNATURE_UNREADABLE');
    expect((await api(owner).post('/learning/signatures', { dataUrl: 'data:image/png;base64,bm90IGFuIGltYWdl', source: 'UPLOADED' }).expect(400)).body.error.code).toBe('LEARNING_SIGNATURE_UNREADABLE');
    expect((await api(owner).post('/learning/signatures', { dataUrl: 'data:text/html;base64,PGI+', source: 'UPLOADED' }).expect(400)).body.error.code).toBe('VALIDATION_FAILED');
    // Only the Super Workspace's learning administrators add signatures and templates.
    await api(manager).post('/learning/signatures', { dataUrl: await drawnSignature(), source: 'DRAWN' }).expect(403);
    await api(manager).post('/learning/certificate-templates', { name: 'Mine', design: 'MODERN', ...baseTemplate }).expect(403);
  });

  it('makes templates from the designs, with their own words, signatory, signature, colours and audience', async () => {
    forManagers = (
      await api(owner)
        .post('/learning/certificate-templates', { name: 'Managers: excellence', design: 'ROYAL', ...baseTemplate, certificateType: 'of Excellence', signatoryName: 'Kunal Sharma', signatoryTitle: 'CEO', signatureId: signature.id, awardTo: 'MANAGERS', isDefault: true })
        .expect(201)
    ).body as CertificateTemplateView;
    forExecutives = (
      await api(owner)
        .post('/learning/certificate-templates', { name: 'Executives: achievement', design: 'PRESTIGE', ...baseTemplate, certificateType: 'of Achievement', presentedLine: 'Awarded with pride to', primaryColor: '#0f766e', awardTo: 'EXECUTIVES', isDefault: true })
        .expect(201)
    ).body as CertificateTemplateView;
    leadership = (
      await api(owner).post('/learning/certificate-templates', { name: 'Leadership programme', design: 'ACADEMIC', title: 'Diploma', certificateType: 'in Leadership', presentedLine: 'Presented to', bodyLine: 'who completed with distinction', issuerName: 'Sampledge Leadership School', signatureId: signature.id }).expect(201)
    ).body as CertificateTemplateView;
    expect(forManagers).toMatchObject({ design: 'ROYAL', awardTo: 'MANAGERS', isDefault: true, signatureId: signature.id });
    expect(forExecutives).toMatchObject({ primaryColor: '#0f766e', secondaryColor: null });
    expect(leadership).toMatchObject({ isDefault: false, awardTo: 'EVERYONE', issuerName: 'Sampledge Leadership School' });

    // One default per audience: another default for executives takes it off the first.
    const second = (await api(owner).post('/learning/certificate-templates', { name: 'Executives two', design: 'WAVE', ...baseTemplate, awardTo: 'EXECUTIVES', isDefault: true }).expect(201)).body as CertificateTemplateView;
    let list = ((await api(owner).get('/learning/certificate-templates').expect(200)).body as CertificateTemplatesView).templates;
    expect(list.find((t) => t.id === forExecutives.id)!.isDefault).toBe(false);
    await api(owner).patch(`/learning/certificate-templates/${forExecutives.id}`, { isDefault: true }).expect(200);
    list = ((await api(owner).get('/learning/certificate-templates').expect(200)).body as CertificateTemplatesView).templates;
    expect(list.find((t) => t.id === second.id)!.isDefault).toBe(false);
    await api(owner).del(`/learning/certificate-templates/${second.id}`).expect(204);

    await api(owner).post('/learning/certificate-templates', { name: 'Bad', design: 'NEON', ...baseTemplate }).expect(400);
    await api(owner).post('/learning/certificate-templates', { name: 'Bad', design: 'MODERN', ...baseTemplate, signatureId: '00000000-0000-4000-8000-000000000000' }).expect(400);

    // A sample PDF of a template, with its signature drawn in.
    const sample = (await download(owner, `/learning/certificate-templates/${forManagers.id}/sample.pdf`)).body as Buffer;
    expect(sample.subarray(0, 5).toString()).toBe('%PDF-');
    const plain = (await download(owner, `/learning/certificate-templates/${forExecutives.id}/sample.pdf`)).body as Buffer;
    expect(images(sample)).toBeGreaterThan(images(plain));
  });

  it('issues certificates with the module’s template, else the default for the person’s level', async () => {
    const withOwn = await course(owner, 'Leading a research team', { certificateTemplateId: leadership.id });
    const plain = await course(owner, 'Pricing a tracker study');
    await api(owner).post('/learning/modules', { title: 'Unknown template', certificateTemplateId: '00000000-0000-4000-8000-000000000000' }).expect(400);
    await api(owner).post(`/learning/modules/${withOwn}/assign`, { userIds: [exec.userId, manager.userId] }).expect(200);
    await api(owner).post(`/learning/modules/${plain}/assign`, { userIds: [exec.userId, manager.userId] }).expect(200);

    await pass(exec, withOwn);
    await pass(exec, plain);
    await pass(manager, plain);
    const own = (await certOf(exec, withOwn))!;
    expect(own).toMatchObject({ templateId: leadership.id, template: 'ACADEMIC', title: 'Diploma', certificateType: 'in Leadership', presentedLine: 'Presented to', bodyLine: 'who completed with distinction', issuerName: 'Sampledge Leadership School', signatureId: signature.id, awarded: false });
    expect(await certOf(exec, plain)).toMatchObject({ templateId: forExecutives.id, template: 'PRESTIGE', certificateType: 'of Achievement', presentedLine: 'Awarded with pride to', primaryColor: '#0f766e', issuerName: 'Templates Academy' });
    expect(await certOf(manager, plain)).toMatchObject({ templateId: forManagers.id, template: 'ROYAL', certificateType: 'of Excellence', signatoryName: 'Kunal Sharma', signatoryTitle: 'CEO', signatureId: signature.id });

    // The PDF carries the signature.
    const signed = (await download(exec, `/learning/certificates/${own.id}/pdf`)).body as Buffer;
    const unsigned = (await download(exec, `/learning/certificates/${(await certOf(exec, plain))!.id}/pdf`)).body as Buffer;
    expect(images(signed)).toBeGreaterThan(images(unsigned));

    // Changing a template later never rewrites certificates already issued.
    await api(owner).patch(`/learning/certificate-templates/${leadership.id}`, { title: 'Award', certificateType: 'of Honour' }).expect(200);
    expect(await certOf(exec, withOwn)).toMatchObject({ title: 'Diploma', certificateType: 'in Leadership' });
    const counts = ((await api(owner).get('/learning/certificate-templates').expect(200)).body as CertificateTemplatesView).templates.find((t) => t.id === leadership.id)!;
    expect(counts).toMatchObject({ modules: 1, issued: 1 });

    // Deleting a template keeps its certificates and puts its modules back on the default.
    await api(owner).del(`/learning/certificate-templates/${leadership.id}`).expect(204);
    expect(((await api(owner).get(`/learning/modules/${withOwn}`).expect(200)).body as LearningModuleDetail).certificateTemplateId).toBeNull();
    expect(await certOf(exec, withOwn)).toMatchObject({ title: 'Diploma', templateId: leadership.id });
    await download(exec, `/learning/certificates/${own.id}/pdf`);
  });

  it('gives a certificate by hand to someone who passed a course that awards none, and lets the administrator edit it', async () => {
    const noCert = await course(owner, 'Client etiquette refresher', { certificate: false });
    await api(owner).post(`/learning/modules/${noCert}/assign`, { userIds: [exec.userId] }).expect(200);
    await pass(exec, noCert);
    expect(await certOf(exec, noCert)).toBeUndefined();

    const candidates = (await api(manager).get('/learning/certificates/candidates').expect(200)).body as CertificateCandidate[];
    const row = candidates.find((x) => x.moduleId === noCert && x.userId === exec.userId)!;
    expect(row).toMatchObject({ name: 'Ravi Executive', level: 'EXECUTIVE', moduleTitle: 'Client etiquette refresher', score: 100 });
    await api(exec).get('/learning/certificates/candidates').expect(403);

    const awarded = (await api(manager).post('/learning/certificates/award', { assignmentId: row.assignmentId, templateId: forManagers.id }).expect(201)).body as CertificateRow;
    expect(awarded).toMatchObject({ awarded: true, templateId: forManagers.id, template: 'ROYAL', recipientName: 'Ravi Executive', score: 100 });
    expect((await api(manager).post('/learning/certificates/award', { assignmentId: row.assignmentId }).expect(400)).body.error.code).toBe('LEARNING_CERTIFICATE_EXISTS');
    expect(((await api(manager).get('/learning/certificates/candidates').expect(200)).body as CertificateCandidate[]).some((x) => x.assignmentId === row.assignmentId)).toBe(false);
    expect((await certOf(exec, noCert))!.id).toBe(awarded.id);

    // Edited afterwards by the Super Workspace: words, design, signatory and the name on it; number and code stay.
    const edited = (
      await api(owner)
        .patch(`/learning/certificates/${awarded.id}`, { design: 'AURORA', title: 'Certificate', certificateType: 'of Merit', bodyLine: 'for outstanding client care in', recipientName: 'Ravi K. Executive', signatoryName: 'Kunal Sharma', signatureId: null })
        .expect(200)
    ).body as CertificateRow;
    expect(edited).toMatchObject({ number: awarded.number, code: awarded.code, template: 'AURORA', certificateType: 'of Merit', bodyLine: 'for outstanding client care in', recipientName: 'Ravi K. Executive', signatureId: null });
    const reapplied = (await api(owner).patch(`/learning/certificates/${awarded.id}`, { templateId: forExecutives.id }).expect(200)).body as CertificateRow;
    expect(reapplied).toMatchObject({ template: 'PRESTIGE', certificateType: 'of Achievement', templateId: forExecutives.id, recipientName: 'Ravi K. Executive' });
    await api(manager).patch(`/learning/certificates/${awarded.id}`, { title: 'Mine' }).expect(403);
    await api(exec).patch(`/learning/certificates/${awarded.id}`, { title: 'Mine' }).expect(403);
    await download(exec, `/learning/certificates/${awarded.id}/pdf`);
  });
});
