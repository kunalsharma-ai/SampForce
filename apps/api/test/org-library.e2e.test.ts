import type { INestApplication } from '@nestjs/common';
import JSZip from 'jszip';
import type { ClientCredentials, ClientPresentation, OrgBulkResult, OrgDocumentDetail, OrgDocumentRow, OrgFolder, OrgPresentationSettings, OrgWebsite } from '@dealflow/types';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, ORIGIN, ownerClient, perWorkspaceDelete, registerUser, startApp, type TestUser, workspacePerson } from './helpers';

const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');
const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000040000000400806000000aa6971de0000000049454e44ae426082', 'hex');

function upload(user: TestUser, title: string, meta: Record<string, unknown>, fileName = `${title}.pdf`) {
  return user.agent
    .post('/api/v1/organization/documents')
    .set('origin', ORIGIN)
    .set('content-type', 'application/pdf')
    .query({ name: fileName, meta: JSON.stringify({ title, ...meta }) })
    .send(PDF);
}

function clientAgent(app: INestApplication) {
  const agent = request.agent(app.getHttpServer());
  return {
    get: (url: string) => agent.get(`/api/v1/client-workspace${url}`),
    post: (url: string, body?: object) => agent.post(`/api/v1/client-workspace${url}`).set('origin', ORIGIN).send(body ?? {}),
  };
}

const folders = async (user: TestUser, all = false) => (await api(user).get(`/organization/categories${all ? '?all=1' : ''}`).expect(200)).body as OrgFolder[];
const byPath = (list: OrgFolder[], ...path: string[]) => list.find((f) => f.path.join('/') === path.join('/'));

/**
 * My Organization document library and websites (ADR 0152): folders inside folders, country-wise collections with
 * repeated titles, bulk actions and ZIP download, folder visibility for workspaces and clients, and website profiles
 * with validated social links, all per organisation.
 */
describe('my organization library and websites', () => {
  let app: INestApplication;
  let owner: TestUser;
  let other: TestUser;
  let manager: TestUser & { userId: string; workspaceId: string };
  let executive: TestUser & { userId: string; workspaceId: string };
  let panel: OrgFolder;
  let b2b: OrgFolder;
  const db = ownerClient();

  beforeAll(async () => {
    app = await startApp();
    owner = await registerUser(app, 'Frequent Research');
    other = await registerUser(app, 'Another Research Co');
    await db.subscription.update({ where: { tenantId: owner.tenantId }, data: { maxManagerWorkspaces: 3, maxExecutiveWorkspaces: 3 } });
    await perWorkspaceDelete(owner);
    manager = await workspacePerson(app, owner, 'MANAGER', 'Neha Manager');
    executive = await workspacePerson(app, owner, 'EXECUTIVE', 'Arun Executive');
    await api(owner).put('/organization/profile', { brandName: 'Frequent Research' }).expect(200);
  });

  afterAll(async () => {
    await db.$disconnect();
    await app.close();
  });

  it('lists the built-in categories as folders, and starts a Panel books set from the ready-made template', async () => {
    const start = await folders(owner);
    expect(start.find((f) => f.key === 'legal')).toMatchObject({ builtin: true, depth: 1, documents: 0, parentKey: null });
    const after = (await api(owner).post('/organization/categories/templates', { template: 'panel_books' }).expect(201)).body as OrgFolder[];
    panel = byPath(after, 'Panel books')!;
    expect(panel).toMatchObject({ builtin: false, depth: 1, icon: 'book', children: 5 });
    b2b = byPath(after, 'Panel books', 'B2B panel books')!;
    expect(b2b).toMatchObject({ depth: 2, parentKey: panel.key, byCountry: true });
    expect(b2b.countries).toEqual(['IN', 'US', 'GB', 'DE', 'FR', 'AE', 'SA', 'AU', 'SG', 'ID']);
    expect(after.filter((f) => f.parentKey === panel.key).map((f) => f.label)).toEqual(['B2B panel books', 'B2C panel books', 'Healthcare panel books', 'Consumer panel books', 'Professional panel books']);
    // Applying it again adds nothing twice.
    const again = (await api(owner).post('/organization/categories/templates', { template: 'panel_books' }).expect(201)).body as OrgFolder[];
    expect(again.filter((f) => f.path[0] === 'Panel books')).toHaveLength(6);
  });

  it('creates, renames, describes and nests folders; names repeat in different places but not side by side', async () => {
    const regional = (await api(owner).post('/organization/categories', { label: 'Regional', parentKey: b2b.key, description: 'Regional panels' }).expect(201)).body as OrgFolder;
    expect(regional).toMatchObject({ depth: 3, path: ['Panel books', 'B2B panel books', 'Regional'], description: 'Regional panels' });
    // The same name inside another folder is fine...
    const b2c = byPath(await folders(owner), 'Panel books', 'B2C panel books')!;
    await api(owner).post('/organization/categories', { label: 'Regional', parentKey: b2c.key }).expect(201);
    // ...but not twice in the same folder, whatever the case.
    expect((await api(owner).post('/organization/categories', { label: ' regional ', parentKey: b2b.key }).expect(409)).body.error.code).toBe('DUPLICATE');
    const renamed = (await api(owner).patch(`/organization/categories/${regional.key}`, { label: 'Regional panels', icon: 'globe' }).expect(200)).body as OrgFolder;
    expect(renamed).toMatchObject({ label: 'Regional panels', icon: 'globe' });
    // A folder cannot go inside itself, and depth is limited.
    expect((await api(owner).patch(`/organization/categories/${panel.key}`, { parentKey: regional.key }).expect(400)).body.error.details[0].path).toBe('parentKey');
    let parent = regional.key;
    for (const name of ['L4', 'L5', 'L6']) parent = ((await api(owner).post('/organization/categories', { label: name, parentKey: parent }).expect(201)).body as OrgFolder).key;
    await api(owner).post('/organization/categories', { label: 'L7', parentKey: parent }).expect(400);
    // Built-in folders can be renamed and described but stay at the top.
    const legal = (await api(owner).patch('/organization/categories/legal', { label: 'Legal & compliance', description: 'Company law papers' }).expect(200)).body as OrgFolder;
    expect(legal).toMatchObject({ key: 'legal', label: 'Legal & compliance', builtin: true });
    await api(owner).patch('/organization/categories/legal', { parentKey: panel.key }).expect(400);
    // Executives view but do not change folders.
    await api(executive).post('/organization/categories', { label: 'Mine' }).expect(403);
  });

  it('keeps many documents with the same title per country, with versions, found by country, folder and keyword', async () => {
    const india1 = (await upload(owner, 'B2B panel book', { category: b2b.key, countryCode: 'in', clientAccess: 'ALL' }).expect(201)).body as OrgDocumentDetail;
    const india2 = (await upload(owner, 'B2B panel book', { category: b2b.key, countryCode: 'IN', clientAccess: 'ALL' }).expect(201)).body as OrgDocumentDetail;
    const usa = (await upload(owner, 'B2B panel book', { category: b2b.key, countryCode: 'US', clientAccess: 'ALL' }).expect(201)).body as OrgDocumentDetail;
    await upload(owner, 'Global summary', { category: b2b.key }).expect(201);
    expect(india1.id).not.toBe(india2.id);
    expect(india1).toMatchObject({ countryCode: 'IN', folderPath: ['Panel books', 'B2B panel books'], categoryLabel: 'B2B panel books' });
    await upload(owner, 'Bad', { category: b2b.key, countryCode: 'India' }).expect(400);
    // A new version of the India book.
    const v2 = await owner.agent.post(`/api/v1/organization/documents/${india1.id}/versions`).set('origin', ORIGIN).set('content-type', 'application/pdf').query({ name: 'B2B panel book 2026.pdf', note: '2026 counts' }).send(PDF).expect(201);
    expect((v2.body as OrgDocumentDetail).versions).toHaveLength(2);

    const inIndia = (await api(owner).get(`/organization/documents?category=${encodeURIComponent(b2b.key)}&country=IN`).expect(200)).body as OrgDocumentRow[];
    expect(inIndia).toHaveLength(2);
    const noCountry = (await api(owner).get(`/organization/documents?category=${encodeURIComponent(b2b.key)}&country=none`).expect(200)).body as OrgDocumentRow[];
    expect(noCountry.map((d) => d.title)).toEqual(['Global summary']);
    // The top folder alone holds nothing; with its sub-folders it holds all four.
    expect(((await api(owner).get(`/organization/documents?category=${encodeURIComponent(panel.key)}`).expect(200)).body as OrgDocumentRow[]).length).toBe(0);
    expect(((await api(owner).get(`/organization/documents?category=${encodeURIComponent(panel.key)}&deep=true`).expect(200)).body as OrgDocumentRow[]).length).toBe(4);
    // Search finds documents by country name and folder name.
    expect(((await api(owner).get('/organization/documents?q=united%20states').expect(200)).body as OrgDocumentRow[]).map((d) => d.id)).toEqual([usa.id]);
    expect(((await api(owner).get('/organization/documents?q=panel%20books').expect(200)).body as OrgDocumentRow[]).length).toBe(4);
    const sorted = (await api(owner).get(`/organization/documents?category=${encodeURIComponent(b2b.key)}&sort=country`).expect(200)).body as OrgDocumentRow[];
    expect(sorted.map((d) => d.countryCode)).toEqual(['IN', 'IN', 'US', null]);
    const counts = byPath(await folders(owner), 'Panel books')!;
    expect(counts).toMatchObject({ documents: 0, totalDocuments: 4 });
  });

  it('moves, retags and re-shares documents in bulk, and downloads them as one ZIP in their folders', async () => {
    const rows = (await api(owner).get(`/organization/documents?category=${encodeURIComponent(b2b.key)}`).expect(200)).body as OrgDocumentRow[];
    const ids = rows.map((r) => r.id);
    const b2c = byPath(await folders(owner), 'Panel books', 'B2C panel books')!;
    const moved = (await api(owner).post('/organization/documents/bulk', { action: 'move', ids: ids.slice(0, 2), category: b2c.key }).expect(200)).body as OrgBulkResult;
    expect(moved.changed).toBe(2);
    const updated = (await api(owner).post('/organization/documents/bulk', { action: 'update', ids, status: 'ACTIVE', addTags: ['2026'], clientAccess: 'ALL' }).expect(200)).body as OrgBulkResult;
    expect(updated.changed).toBe(4);
    await api(owner).post('/organization/documents/bulk', { action: 'update', ids }).expect(400);
    await api(executive).post('/organization/documents/bulk', { action: 'move', ids, category: 'other' }).expect(403);
    const zip = await owner.agent
      .post('/api/v1/organization/documents/archive')
      .set('origin', ORIGIN)
      .send({ ids })
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(zip.headers['content-type']).toContain('application/zip');
    const names = Object.keys((await JSZip.loadAsync(zip.body as Buffer)).files).filter((n) => !n.endsWith('/'));
    // Same file names in the same folder are kept apart.
    expect(names.some((n) => n.startsWith('Panel books/B2C panel books/'))).toBe(true);
    expect(names.some((n) => n.startsWith('Panel books/B2B panel books/'))).toBe(true);
    expect(new Set(names).size).toBe(4);
    // Bulk delete needs the password and Delete.
    const extra = (await upload(owner, 'Old deck', { category: 'presentation' }).expect(201)).body as OrgDocumentDetail;
    await owner.agent.post('/api/v1/organization/documents/bulk-delete').set('origin', ORIGIN).send({ ids: [extra.id] }).expect(403);
    await api(manager).postConfirmed('/organization/documents/bulk-delete', { ids: [extra.id] }).expect(403);
    const deleted = (await api(owner).postConfirmed('/organization/documents/bulk-delete', { ids: [extra.id] }).expect(200)).body as OrgBulkResult;
    expect(deleted.changed).toBe(1);
    await api(owner).get(`/organization/documents/${extra.id}`).expect(404);
  });

  it('keeps a folder for managers away from executives and clients, and a hidden-from-clients folder away from clients', async () => {
    const pricing = (await api(owner).post('/organization/categories', { label: 'Pricing', visibility: 'MANAGERS' }).expect(201)).body as OrgFolder;
    const rate = (await upload(owner, 'Rate card', { category: pricing.key, clientAccess: 'ALL' }).expect(201)).body as OrgDocumentDetail;
    const internalOnly = (await api(owner).post('/organization/categories', { label: 'Drafts for clients', clientVisible: false }).expect(201)).body as OrgFolder;
    const draft = (await upload(owner, 'Draft proposal', { category: internalOnly.key, clientAccess: 'ALL' }).expect(201)).body as OrgDocumentDetail;
    expect((await folders(manager)).some((f) => f.key === pricing.key)).toBe(true);
    expect((await folders(executive)).some((f) => f.key === pricing.key)).toBe(false);
    await api(executive).get(`/organization/documents/${rate.id}`).expect(404);
    expect(((await api(executive).get('/organization/documents').expect(200)).body as OrgDocumentRow[]).some((d) => d.id === rate.id)).toBe(false);
    // An executive cannot open a folder wider than they can see, nor a manager keep one for the Super Workspace only.
    await api(manager).post('/organization/categories', { label: 'Super only', visibility: 'SUPER' }).expect(400);

    const creds = (await api(owner).post('/client-workspace-admin/accounts', { companyName: 'Binary Research', username: `binary_lib_${Date.now().toString(36)}`, password: 'Binary-research-2026!' }).expect(201)).body as ClientCredentials;
    const client = clientAgent(app);
    await client.post('/login', { username: creds.username, password: 'Binary-research-2026!' }).expect(204);
    const p = (await client.get('/presentation').expect(200)).body as ClientPresentation;
    const titles = p.documents.map((d) => d.title);
    expect(titles).toContain('B2B panel book');
    expect(titles).not.toContain('Rate card');
    expect(titles).not.toContain('Draft proposal');
    const book = p.documents.find((d) => d.title === 'B2B panel book')!;
    expect(book).toMatchObject({ section: 'library' });
    expect(book.folderPath[0]).toBe('Panel books');
    expect(p.sections).toContain('library');
    expect(p.folders.map((f) => f.label)).toContain('Panel books');
    expect(p.folders.map((f) => f.label)).not.toContain('Pricing');
    await client.get(`/documents/${draft.id}/file`).expect(404);
    // Showing the folder to clients opens it.
    await api(owner).patch(`/organization/categories/${internalOnly.key}`, { clientVisible: true }).expect(200);
    expect(((await client.get('/presentation').expect(200)).body as ClientPresentation).documents.map((d) => d.title)).toContain('Draft proposal');
    // The whole library can be kept from clients.
    const s = (await api(owner).put('/organization/presentation', { libraryForClients: false, libraryTitle: 'Resource centre' }).expect(200)).body as OrgPresentationSettings;
    expect(s).toMatchObject({ libraryForClients: false, libraryTitle: 'Resource centre', websitesForClients: true });
    const hiddenLib = (await client.get('/presentation').expect(200)).body as ClientPresentation;
    expect(hiddenLib.sections).not.toContain('library');
    expect(hiddenLib.documents.some((d) => d.section === 'library')).toBe(false);
    await api(owner).put('/organization/presentation', { libraryForClients: true }).expect(200);
  });

  it('deletes a folder with its sub-folders and moves their documents up, and hides a built-in folder', async () => {
    const parent = (await api(owner).post('/organization/categories', { label: 'Proposals' }).expect(201)).body as OrgFolder;
    const child = (await api(owner).post('/organization/categories', { label: '2026', parentKey: parent.key }).expect(201)).body as OrgFolder;
    const doc = (await upload(owner, 'Proposal A', { category: child.key }).expect(201)).body as OrgDocumentDetail;
    await api(manager).del(`/organization/categories/${child.id}`).expect(403);
    const res = (await api(owner).del(`/organization/categories/${child.id}`).expect(200)).body as { moved: number; folders: number };
    expect(res).toEqual({ moved: 1, folders: 1 });
    expect(((await api(owner).get(`/organization/documents/${doc.id}`).expect(200)).body as OrgDocumentDetail).category).toBe(parent.key);
    // Hiding Brand assets moves its documents to Additional documents; editors still see it to show it again.
    const brand = (await upload(owner, 'Logo pack', { category: 'brand' }).expect(201)).body as OrgDocumentDetail;
    await api(owner).patch('/organization/categories/brand', { hidden: true }).expect(200);
    expect(((await api(owner).get(`/organization/documents/${brand.id}`).expect(200)).body as OrgDocumentDetail).category).toBe('other');
    expect((await folders(owner)).some((f) => f.key === 'brand')).toBe(false);
    expect((await folders(owner, true)).find((f) => f.key === 'brand')).toMatchObject({ hidden: true });
    await upload(owner, 'Into hidden', { category: 'brand' }).expect(400);
    await api(owner).patch('/organization/categories/other', { hidden: true }).expect(400);
    await api(owner).patch('/organization/categories/brand', { hidden: false }).expect(200);
    // Folders keep their order as set.
    const top = (await folders(owner)).filter((f) => !f.parentKey).map((f) => f.key);
    const reordered = (await api(owner).put('/organization/categories/order', { parentKey: null, keys: [panel.key, 'legal'] }).expect(200)).body as OrgFolder[];
    expect(reordered.filter((f) => !f.parentKey).map((f) => f.key).slice(0, 2)).toEqual([panel.key, 'legal']);
    expect(reordered.filter((f) => !f.parentKey)).toHaveLength(top.length);
  });

  it('adds website profiles with logos, USPs, countries and validated social links, in order, per organisation', async () => {
    const site = (
      await api(owner)
        .post('/organization/websites', {
          name: 'Panel site',
          url: 'panel.example',
          tagline: 'Opinions that pay',
          shortDescription: 'Our consumer panel.',
          category: 'panel',
          features: ['Rewards', 'Rewards', 'Mobile app'],
          usps: ['Verified members'],
          targetAudience: 'Adults 18+',
          countries: ['in', 'US'],
          facts: [{ label: 'Members', value: '2 million' }],
          socials: [
            { platform: 'instagram', url: '@panelsite' },
            { platform: 'whatsapp', url: '+91 98765 43210' },
            { platform: 'linkedin', url: 'https://www.linkedin.com/company/panel-site/' },
            { platform: 'custom', label: 'Discord', url: 'discord.gg/panel' },
          ],
          brandColor: '#1F6FEB',
        })
        .expect(201)
    ).body as OrgWebsite;
    expect(site).toMatchObject({ url: 'https://panel.example', domain: 'panel.example', category: 'panel', features: ['Rewards', 'Mobile app'], countries: ['IN', 'US'], status: 'ACTIVE', clientAccess: 'ALL' });
    expect(site.socials).toEqual([
      { platform: 'instagram', label: null, url: 'https://www.instagram.com/panelsite' },
      { platform: 'whatsapp', label: null, url: 'https://wa.me/919876543210' },
      { platform: 'linkedin', label: null, url: 'https://www.linkedin.com/company/panel-site/' },
      { platform: 'custom', label: 'Discord', url: 'https://discord.gg/panel' },
    ]);
    // Wrong addresses are refused, field by field.
    const bad = (await api(owner).post('/organization/websites', { name: 'X', url: 'not a url', socials: [{ platform: 'facebook', url: 'https://instagram.com/x' }] }).expect(400)).body.error.details as { path: string }[];
    expect(bad.map((d) => d.path)).toEqual(expect.arrayContaining(['url', 'socials.0.url']));
    await api(owner).post('/organization/websites', { name: 'Y', url: 'y.example', socials: [{ platform: 'custom', url: 'y.example/me' }] }).expect(400);
    await api(owner).post('/organization/websites', { name: 'Y', url: 'y.example', brandColor: 'blue' }).expect(400);

    const corp = (await api(owner).post('/organization/websites', { name: 'Corporate', url: 'https://corp.example', category: 'corporate', worldwide: true }).expect(201)).body as OrgWebsite;
    const order = (await api(owner).put('/organization/websites/order', { ids: [corp.id, site.id] }).expect(200)).body as OrgWebsite[];
    expect(order.map((w) => w.name)).toEqual(['Corporate', 'Panel site']);
    const withLogo = (await owner.agent.put(`/api/v1/organization/websites/${site.id}/logo`).set('origin', ORIGIN).set('content-type', 'image/png').send(PNG).expect(200)).body as OrgWebsite;
    expect(withLogo.logoUrl).toMatch(new RegExp(`/organization/websites/${site.id}/logo\\?v=`));
    await api(owner).get(`/organization/websites/${site.id}/logo`).expect(200).expect('content-type', 'image/png');
    // Executives see the profiles but cannot change them; another organisation never sees them.
    expect(((await api(executive).get('/organization/websites').expect(200)).body as OrgWebsite[]).length).toBe(2);
    await api(executive).patch(`/organization/websites/${site.id}`, { tagline: 'Mine' }).expect(403);
    expect((await api(other).get('/organization/websites').expect(200)).body).toEqual([]);
    await api(other).patch(`/organization/websites/${site.id}`, { tagline: 'Theirs' }).expect(404);
    await api(other).get(`/organization/websites/${site.id}/logo`).expect(404);
    // Other organisations' folders stay theirs too.
    expect((await folders(other)).some((f) => f.label === 'Panel books')).toBe(false);
    await api(other).patch(`/organization/categories/${panel.key}`, { label: 'Taken' }).expect(404);
  });

  it('shows active website profiles to clients with their logo, and hides inactive, internal and switched-off ones', async () => {
    const sites = (await api(owner).get('/organization/websites').expect(200)).body as OrgWebsite[];
    const panelSite = sites.find((s) => s.name === 'Panel site')!;
    const corp = sites.find((s) => s.name === 'Corporate')!;
    const creds = (await api(owner).post('/client-workspace-admin/accounts', { companyName: 'Acme Panels', username: `acme_web_${Date.now().toString(36)}`, password: 'Acme-panels-2026!' }).expect(201)).body as ClientCredentials;
    const client = clientAgent(app);
    await client.post('/login', { username: creds.username, password: 'Acme-panels-2026!' }).expect(204);
    let p = (await client.get('/presentation').expect(200)).body as ClientPresentation;
    expect(p.sections).toContain('websites');
    expect(p.websites.map((w) => w.name)).toEqual(['Corporate', 'Panel site']);
    expect(p.websites[1]).not.toHaveProperty('clientIds');
    expect(p.websites[1]!.logoUrl).toMatch(/^\/api\/v1\/client-workspace\/websites\//);
    await client.get(p.websites[1]!.logoUrl!.replace('/api/v1/client-workspace', '')).expect(200);
    await api(owner).patch(`/organization/websites/${corp.id}`, { status: 'INACTIVE' }).expect(200);
    await api(owner).patch(`/organization/websites/${panelSite.id}`, { clientAccess: 'INTERNAL' }).expect(200);
    p = (await client.get('/presentation').expect(200)).body as ClientPresentation;
    expect(p.websites).toEqual([]);
    expect(p.sections).not.toContain('websites');
    await api(owner).patch(`/organization/websites/${panelSite.id}`, { clientAccess: 'ALL' }).expect(200);
    await api(owner).put('/organization/presentation', { websitesForClients: false }).expect(200);
    expect(((await client.get('/presentation').expect(200)).body as ClientPresentation).websites).toEqual([]);
    await api(owner).put('/organization/presentation', { websitesForClients: true, websitesTitle: 'Our brands' }).expect(200);
    p = (await client.get('/presentation').expect(200)).body as ClientPresentation;
    expect(p.websites.map((w) => w.name)).toEqual(['Panel site']);
    expect(p.sectionText.websitesTitle).toBe('Our brands');
    // Removing a profile needs the password and Delete.
    await api(owner).delUnconfirmed(`/organization/websites/${panelSite.id}`).expect(403);
    await api(owner).del(`/organization/websites/${panelSite.id}`).expect(204);
    expect(((await api(owner).get('/organization/websites').expect(200)).body as OrgWebsite[]).map((w) => w.name)).toEqual(['Corporate']);
  });
});
