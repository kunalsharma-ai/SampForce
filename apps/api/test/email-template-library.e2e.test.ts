import type { INestApplication } from '@nestjs/common';
import { STARTER_TEMPLATES, type EmailActivityRow, type EmailTemplateLibrary, type EmailTemplateRow, type TemplatePreview } from '@dealflow/types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, asTenant, inviteMember, registerUser, startApp, type TestUser } from './helpers';

/** ADR 0113: the email template library, grouped by activity, with ready-made templates filled for the recipient. */
describe('email template library', () => {
  let app: INestApplication;
  let owner: TestUser;
  let http: ReturnType<typeof api>;

  beforeAll(async () => {
    app = await startApp();
    owner = await registerUser(app, 'Library');
    await asTenant(owner.tenantId, (tx) => tx.subscription.update({ where: { tenantId: owner.tenantId }, data: { planCode: 'growth', status: 'ACTIVE', seats: 20 } }));
    http = api(owner);
  });

  afterAll(async () => {
    await app.close();
  });

  const library = async (h = http) => (await h.get('/email-templates/library').expect(200)).body as EmailTemplateLibrary;

  it('starts every workspace with Bids, Project management and Follow-ups, and the two ready-made templates, once', async () => {
    const [a, b] = await Promise.all([library(), library()]);
    expect(a.activities.map((x) => x.name)).toEqual(['Bids', 'Project management', 'Follow-ups']);
    expect(b.activities).toHaveLength(3);
    const lib = await library();
    expect(lib.templates).toHaveLength(2);
    const bids = lib.templates.find((t) => t.name === 'Loop in Bids Team')!;
    const pm = lib.templates.find((t) => t.name === 'Loop in Project Management Team')!;
    expect(bids).toMatchObject({ shared: true, category: 'Bids', activityId: lib.activities[0]!.id, starterKey: 'bids.loop_in_bids_team' });
    expect(bids.body).toContain('I’m looping in our Bids Team, who will assist you with the costing and estimated turnaround time.');
    expect(pm).toMatchObject({ category: 'Project management', activityId: lib.activities[1]!.id });
    for (const status of ['complete', 'terminate', 'overquota', 'security']) {
      expect(pm.body).toContain(`https://platform.sampledge.com/response/status?status=${status}&uid=xxxx`);
    }
    expect(pm.body).toContain('4. How many Open end in the survey?');
    expect(lib.activities.map((x) => x.templates)).toEqual([1, 1, 0]);
    expect(lib.can).toEqual({ write: true, manageActivities: true, share: true });

    // Deleting a ready-made template does not bring it back.
    await http.del(`/email-templates/${bids.id}`).expect(204);
    expect((await library()).templates.map((t) => t.name)).toEqual(['Loop in Project Management Team']);
  });

  it('fills the recipient’s name from the CRM, from the name typed in Mail, or says “there”, and counts the use', async () => {
    const pm = (await library()).templates.find((t) => t.starterKey === 'project_management.loop_in_pm_team')!;
    await http.post('/contacts', { firstName: 'Priya', lastName: 'Shah', email: 'Priya.Shah@client.test' }).expect(201);

    const crm = (await http.post(`/email-templates/${pm.id}/use`, { to: 'priya.shah@client.test' }).expect(200)).body as TemplatePreview;
    expect(crm.body.startsWith('Hi Priya,\n\nThanks for the new project.')).toBe(true);
    expect(crm.body).toContain('status=complete&uid=xxxx');
    expect(crm.recipient).toEqual({ name: 'Priya Shah', email: 'priya.shah@client.test' });
    expect(crm.missing).toEqual([]);

    const typed = (await http.post(`/email-templates/${pm.id}/use`, { to: 'sam@unknown.test', toName: '"Lee, Sam"' }).expect(200)).body as TemplatePreview;
    expect(typed.body.startsWith('Hi Sam,')).toBe(true);
    expect(typed.recipient).toEqual({ name: 'Sam Lee', email: 'sam@unknown.test' });

    const nobody = (await http.post(`/email-templates/${pm.id}/use`, {}).expect(200)).body as TemplatePreview;
    expect(nobody.body.startsWith('Hi there,')).toBe(true);
    expect(nobody.subject).toBe('Redirects for your new project');

    const after = (await library()).templates.find((t) => t.id === pm.id)!;
    expect(after.useCount).toBe(3);
    expect(after.lastUsedAt).not.toBeNull();
  });

  it('adds, renames, reorders and deletes activities; templates follow the rename and move to Other on delete', async () => {
    const created = (await http.post('/email-templates/activities', { name: 'Invoicing', description: 'Invoices and payment reminders', color: 'emerald', icon: 'receipt' }).expect(201)).body as EmailActivityRow;
    expect(created).toMatchObject({ name: 'Invoicing', color: 'emerald', icon: 'receipt', position: 3, templates: 0 });
    expect((await http.post('/email-templates/activities', { name: 'invoicing' }).expect(409)).body.error.code).toBe('ACTIVITY_EXISTS');
    await http.post('/email-templates/activities', { name: 'Bad', color: 'neon' }).expect(400);

    const tpl = (await http.post('/email-templates', { name: 'Payment reminder', subject: 'Invoice due', body: 'Hi {{first_name|there}}, a friendly reminder.', activityId: created.id }).expect(201)).body as EmailTemplateRow;
    expect(tpl).toMatchObject({ activityId: created.id, category: 'Invoicing', starterKey: null, useCount: 0 });

    // The Sequences page sends a category only; one matching an activity links to it.
    const viaCategory = (await http.post('/email-templates', { name: 'Chaser', subject: 'Chasing', body: 'Hello', category: 'invoicing' }).expect(201)).body as EmailTemplateRow;
    expect(viaCategory).toMatchObject({ activityId: created.id, category: 'Invoicing' });

    const renamed = (await http.put(`/email-templates/activities/${created.id}`, { name: 'Billing', description: 'Invoices', color: 'rose', icon: 'receipt' }).expect(200)).body as EmailActivityRow;
    expect(renamed).toMatchObject({ name: 'Billing', templates: 2 });
    expect((await http.get(`/email-templates/${tpl.id}`).expect(200)).body.category).toBe('Billing');

    const ids = (await library()).activities.map((a) => a.id);
    await http.put('/email-templates/activities/order', { ids: [ids[3], ids[0], ids[1], ids[2]] }).expect(204);
    expect((await library()).activities.map((a) => a.name)).toEqual(['Billing', 'Bids', 'Project management', 'Follow-ups']);
    await http.put('/email-templates/activities/order', { ids: [ids[0]] }).expect(400);

    await http.del(`/email-templates/activities/${created.id}`).expect(204);
    const moved = (await http.get(`/email-templates/${tpl.id}`).expect(200)).body as EmailTemplateRow;
    expect(moved).toMatchObject({ activityId: null, category: null });
    await http.post('/email-templates', { name: 'Ghost', subject: 'x', body: 'y', activityId: created.id }).expect(404);
  });

  it('restores a ready-made template to its original wording', async () => {
    const pm = (await library()).templates.find((t) => t.starterKey === 'project_management.loop_in_pm_team')!;
    await http.put(`/email-templates/${pm.id}`, { name: pm.name, subject: 'Changed', body: 'Changed text', shared: true, activityId: pm.activityId }).expect(200);
    const restored = (await http.post(`/email-templates/${pm.id}/restore`).expect(201)).body as EmailTemplateRow;
    const original = STARTER_TEMPLATES.find((s) => s.key === pm.starterKey)!;
    expect(restored).toMatchObject({ subject: original.subject, body: original.body });
    const own = (await http.post('/email-templates', { name: 'Mine', subject: 's', body: 'b' }).expect(201)).body as EmailTemplateRow;
    expect((await http.post(`/email-templates/${own.id}/restore`).expect(409)).body.error.code).toBe('NOT_READY_MADE');
  });

  it('lets members add activities and personal templates, but not change shared activities; other workspaces see nothing', async () => {
    const member = await inviteMember(app, owner, 'member');
    const m = api(member);
    const lib = await library(m);
    expect(lib.can).toEqual({ write: true, manageActivities: false, share: false });
    const mine = (await m.post('/email-templates/activities', { name: 'Introductions', color: 'cyan', icon: 'handshake' }).expect(201)).body as EmailActivityRow;
    await m.put(`/email-templates/activities/${mine.id}`, { name: 'Intros' }).expect(403);
    await m.del(`/email-templates/activities/${mine.id}`).expect(403);
    const personal = (await m.post('/email-templates', { name: 'My intro', subject: 'Hello', body: 'Hi {{first_name}}', activityId: mine.id }).expect(201)).body as EmailTemplateRow;
    expect((await library()).templates.some((t) => t.id === personal.id)).toBe(false);
    expect((await library(m)).activities.find((a) => a.id === mine.id)!.templates).toBe(1);

    const other = await registerUser(app, 'Elsewhere');
    await asTenant(other.tenantId, (tx) => tx.subscription.update({ where: { tenantId: other.tenantId }, data: { planCode: 'growth', status: 'ACTIVE', seats: 5 } }));
    const theirs = await library(api(other));
    expect(theirs.activities.map((a) => a.name)).toEqual(['Bids', 'Project management', 'Follow-ups']);
    expect(theirs.templates.some((t) => t.id === personal.id)).toBe(false);
    await api(other).post(`/email-templates/${personal.id}/use`, {}).expect(404);
    await api(other).put(`/email-templates/activities/${mine.id}`, { name: 'Taken' }).expect(404);
  });
});
