import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma, TenantTx } from '@dealflow/database';
import {
  DEFAULT_PRESENTATION_SETTINGS,
  ORG_FOLDER_MAX,
  ORG_FOLDER_MAX_DEPTH,
  ORG_FOLDER_TEMPLATES,
  ORG_ZIP_MAX_BYTES,
  ORG_ZIP_MAX_FILES,
  type OrgAccess,
  type OrgBulkResult,
  type OrgClientAccess,
  type OrgDocumentVisibility,
  type OrgFolder,
  type OrgFolderTemplate,
  type OrgPresentationSettings,
  orgClientAccessOf,
  type orgDocumentBulkSchema,
  type orgFolderInputSchema,
  type orgFolderOrderSchema,
  type orgFolderUpdateSchema,
  type orgPresentationSettingsSchema,
  type z,
} from '@dealflow/types';
import JSZip from 'jszip';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../common/auth-context';
import { PrismaService } from '../common/prisma.service';
import { MyOrganizationService, ORG_ENTITY } from './my-organization.service';
import { assertDelete, assertEdit, orgAccessOf, visibleAudiences } from './org-access';
import { deleteChunks, readVersion } from './org-files';
import { type FolderTree, folderLabelKey, isBuiltinKey, loadFolders } from './org-folders';

const invalid = (path: string, message: string) => new BadRequestException({ code: 'VALIDATION_FAILED', message: 'The request contains invalid fields.', details: [{ path, message }] });
const notFound = () => new NotFoundException({ code: 'NOT_FOUND', message: 'Folder not found.' });

/**
 * The document library of My Organization (ADR 0152): folders inside folders, country-wise collections, ready-made
 * folder sets, documents changed, moved, deleted and downloaded in bulk, and how the library and websites sections
 * are presented. The rules of ADR 0100 apply throughout: every workspace reads, Edit on Administration changes,
 * Delete on Administration (and the password) deletes, and nobody acts on what their workspace cannot see.
 */
@Injectable()
export class OrgLibraryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly org: MyOrganizationService,
  ) {}

  private log(tx: TenantTx, auth: AuthContext, action: string, metadata: Record<string, unknown>, meta?: RequestMeta) {
    return this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action, entityType: ORG_ENTITY, entityId: auth.tenantId, metadata, meta });
  }

  // ─── Folders ───

  private async counts(tx: TenantTx, tenantId: string, tree: FolderTree, audiences: OrgDocumentVisibility[]): Promise<Map<string, number>> {
    const docs = await tx.orgDocument.findMany({ where: { tenantId, visibility: { in: audiences } }, select: { category: true } });
    const out = new Map<string, number>();
    for (const d of docs) {
      const k = tree.resolve(d.category);
      out.set(k, (out.get(k) ?? 0) + 1);
    }
    return out;
  }

  private async rowsOf(tx: TenantTx, auth: AuthContext, access: OrgAccess, includeHidden: boolean): Promise<OrgFolder[]> {
    const tree = await loadFolders(tx, auth.tenantId);
    const audiences = visibleAudiences(access);
    return tree.toRows(await this.counts(tx, auth.tenantId, tree, audiences), { includeHidden: includeHidden && access.canEdit, audiences });
  }

  folders(auth: AuthContext, includeHidden: boolean): Promise<OrgFolder[]> {
    return this.prisma.run(auth, async (tx) => this.rowsOf(tx, auth, await orgAccessOf(tx, auth), includeHidden));
  }

  private async rowOf(tx: TenantTx, auth: AuthContext, access: OrgAccess, key: string): Promise<OrgFolder> {
    const row = (await this.rowsOf(tx, auth, access, true)).find((f) => f.key === key);
    if (!row) throw notFound();
    return row;
  }

  /** The folder must exist and be one the caller sees. */
  private folder(tree: FolderTree, access: OrgAccess, key: string) {
    const n = tree.get(key);
    if (!n || !tree.visibleTo(key, visibleAudiences(access))) throw notFound();
    return n;
  }

  private checkVisibility(access: OrgAccess, v: OrgDocumentVisibility | undefined) {
    if (v && !visibleAudiences(access).includes(v)) throw new BadRequestException({ code: 'INVALID_SETTING', message: 'You can only keep a folder for workspaces you are part of.' });
  }

  /** A sibling of the same name (case and spacing ignored) is refused; the same name elsewhere is fine. */
  private checkName(tree: FolderTree, parentKey: string | null, label: string, except?: string) {
    const name = label.trim().toLowerCase().replace(/\s+/g, ' ');
    if (tree.children(parentKey).some((c) => c.key !== except && c.label.trim().toLowerCase().replace(/\s+/g, ' ') === name)) {
      throw new ConflictException({ code: 'DUPLICATE', message: 'A folder with this name is already there. Choose another name or another place.' });
    }
  }

  private checkParent(tree: FolderTree, access: OrgAccess, parentKey: string | null, height = 1) {
    if (!parentKey) return;
    const p = this.folder(tree, access, parentKey);
    if (p.hidden) throw invalid('parentKey', 'This folder is hidden. Show it first or choose another one.');
    if (tree.depth(parentKey) + height > ORG_FOLDER_MAX_DEPTH) throw invalid('parentKey', `Folders go up to ${ORG_FOLDER_MAX_DEPTH} levels deep.`);
  }

  private async create(tx: TenantTx, auth: AuthContext, tree: FolderTree, input: z.output<typeof orgFolderInputSchema>, sortOrder: number): Promise<string> {
    const parentKey = input.parentKey ?? null;
    const row = await tx.orgDocumentCategory.create({
      data: {
        tenantId: auth.tenantId,
        label: input.label.trim(),
        labelKey: folderLabelKey(input.label, parentKey),
        parentKey,
        description: input.description ?? null,
        icon: input.icon ?? null,
        sortOrder,
        byCountry: input.byCountry ?? false,
        countries: input.countries ?? [],
        visibility: input.visibility ?? 'ALL',
        clientVisible: input.clientVisible ?? true,
        createdById: auth.userId,
        updatedById: auth.userId,
      },
    });
    tree.nodes.set(`custom:${row.id}`, { key: `custom:${row.id}`, id: row.id, label: row.label, description: null, icon: null, parentKey, builtin: false, byCountry: false, countries: [], visibility: 'ALL', clientVisible: true, hidden: false, sortOrder });
    return `custom:${row.id}`;
  }

  private nextOrder(tree: FolderTree, parentKey: string | null): number {
    const kids = tree.children(parentKey);
    return kids.length ? Math.max(...kids.map((k) => k.sortOrder)) + 1 : 0;
  }

  addFolder(auth: AuthContext, input: z.output<typeof orgFolderInputSchema>, meta: RequestMeta): Promise<OrgFolder> {
    return this.prisma.run(auth, async (tx) => {
      const access = await orgAccessOf(tx, auth);
      assertEdit(access);
      const tree = await loadFolders(tx, auth.tenantId);
      const parentKey = input.parentKey ?? null;
      if ([...tree.nodes.values()].filter((n) => !n.builtin).length >= ORG_FOLDER_MAX) throw new BadRequestException({ code: 'LIMIT_REACHED', message: `An organization can have up to ${ORG_FOLDER_MAX} folders.` });
      this.checkParent(tree, access, parentKey);
      this.checkName(tree, parentKey, input.label);
      this.checkVisibility(access, input.visibility);
      const key = await this.create(tx, auth, tree, input, this.nextOrder(tree, parentKey));
      await this.log(tx, auth, 'organization.category_added', { title: input.label, folder: key, parentKey }, meta);
      return this.rowOf(tx, auth, access, key);
    });
  }

  updateFolder(auth: AuthContext, key: string, input: z.output<typeof orgFolderUpdateSchema>, meta: RequestMeta): Promise<OrgFolder> {
    return this.prisma.run(auth, async (tx) => {
      const access = await orgAccessOf(tx, auth);
      assertEdit(access);
      const tree = await loadFolders(tx, auth.tenantId);
      const n = this.folder(tree, access, key);
      this.checkVisibility(access, input.visibility);
      const data: Prisma.OrgDocumentCategoryUncheckedUpdateInput = { updatedById: auth.userId };
      if (input.description !== undefined) data.description = input.description;
      if (input.icon !== undefined) data.icon = input.icon;
      if (input.byCountry !== undefined) data.byCountry = input.byCountry;
      if (input.countries !== undefined) data.countries = input.countries;
      if (input.visibility !== undefined) data.visibility = input.visibility;
      if (input.clientVisible !== undefined) data.clientVisible = input.clientVisible;
      let parentKey = n.parentKey;
      if (input.parentKey !== undefined && input.parentKey !== n.parentKey) {
        if (n.builtin) throw invalid('parentKey', 'Built-in folders stay at the top. Create a folder of your own to put inside another one.');
        parentKey = input.parentKey;
        if (parentKey && tree.subtree(key).includes(parentKey)) throw invalid('parentKey', 'A folder cannot go inside itself or one of its own folders.');
        this.checkParent(tree, access, parentKey, tree.height(key));
        data.parentKey = parentKey;
        data.sortOrder = this.nextOrder(tree, parentKey);
      }
      const label = input.label?.trim();
      if (label || data.parentKey !== undefined) this.checkName(tree, parentKey, label ?? n.label, key);
      if (input.hidden !== undefined) {
        if (!n.builtin) throw invalid('hidden', 'Delete a folder of your own instead of hiding it.');
        if (key === 'other') throw invalid('hidden', 'Additional documents is where documents without a folder go; it cannot be hidden.');
      }
      let moved = 0;
      if (n.builtin) {
        const settings = await tx.orgDocumentCategory.findFirst({ where: { tenantId: auth.tenantId, builtinKey: key } });
        const write = { ...data, ...(label ? { label } : {}), ...(input.hidden !== undefined ? { hidden: input.hidden } : {}) } as Prisma.OrgDocumentCategoryUncheckedUpdateInput;
        if (settings) await tx.orgDocumentCategory.update({ where: { id: settings.id }, data: write });
        else
          await tx.orgDocumentCategory.create({
            data: { ...(write as Prisma.OrgDocumentCategoryUncheckedCreateInput), tenantId: auth.tenantId, builtinKey: key, label: label ?? n.label, labelKey: `builtin:${key}`, sortOrder: n.sortOrder, createdById: auth.userId },
          });
        // Hiding a built-in folder moves its documents to Additional documents.
        if (input.hidden) {
          moved = (await tx.orgDocument.updateMany({ where: { tenantId: auth.tenantId, category: key }, data: { category: 'other', updatedById: auth.userId } })).count;
          // Its own folders move up to the top so nothing is lost (renamed if a top folder already has the name).
          for (const c of tree.children(key)) {
            const clash = tree.children(null).some((t) => t.label.trim().toLowerCase() === c.label.trim().toLowerCase());
            const name = clash ? `${c.label} (${n.label})` : c.label;
            await tx.orgDocumentCategory.update({ where: { id: c.id! }, data: { parentKey: null, label: name, labelKey: folderLabelKey(name, null), sortOrder: this.nextOrder(tree, null) } });
          }
        }
      } else {
        if (label) {
          data.label = label;
          data.labelKey = folderLabelKey(label, parentKey);
        } else if (data.parentKey !== undefined) data.labelKey = folderLabelKey(n.label, parentKey);
        await tx.orgDocumentCategory.update({ where: { id: n.id! }, data });
      }
      const fields = Object.keys(input);
      await this.log(tx, auth, input.hidden === true ? 'organization.category_hidden' : 'organization.category_updated', { title: label ?? n.label, folder: key, fields, moved }, meta);
      return this.rowOf(tx, auth, access, key);
    });
  }

  /** Deletes a folder of your own and every folder inside it. Their documents move to the folder above (or Additional documents). */
  removeFolder(auth: AuthContext, id: string, meta: RequestMeta): Promise<{ moved: number; folders: number }> {
    return this.prisma.run(auth, async (tx) => {
      const access = await orgAccessOf(tx, auth);
      assertDelete(access);
      const tree = await loadFolders(tx, auth.tenantId);
      const key = `custom:${id}`;
      const n = this.folder(tree, access, key);
      const inside = tree.subtree(key);
      const target = n.parentKey && tree.resolve(n.parentKey) === n.parentKey ? n.parentKey : 'other';
      const moved = await tx.orgDocument.updateMany({ where: { tenantId: auth.tenantId, category: { in: inside } }, data: { category: target, updatedById: auth.userId } });
      await tx.orgDocumentCategory.deleteMany({ where: { tenantId: auth.tenantId, id: { in: inside.map((k) => k.slice(7)) } } });
      await this.log(tx, auth, 'organization.category_removed', { title: n.label, moved: moved.count, folders: inside.length, movedTo: target }, meta);
      return { moved: moved.count, folders: inside.length };
    });
  }

  reorderFolders(auth: AuthContext, input: z.output<typeof orgFolderOrderSchema>, meta: RequestMeta): Promise<OrgFolder[]> {
    return this.prisma.run(auth, async (tx) => {
      const access = await orgAccessOf(tx, auth);
      assertEdit(access);
      const tree = await loadFolders(tx, auth.tenantId);
      const parentKey = input.parentKey ?? null;
      const siblings = tree.children(parentKey);
      const mine = new Set(siblings.map((s) => s.key));
      if (input.keys.some((k) => !mine.has(k))) throw notFound();
      // Folders left out of the list keep their place after the ones sent.
      const order = [...input.keys, ...siblings.map((s) => s.key).filter((k) => !input.keys.includes(k))];
      const settings = await tx.orgDocumentCategory.findMany({ where: { tenantId: auth.tenantId, builtinKey: { in: order.filter(isBuiltinKey) } }, select: { id: true, builtinKey: true } });
      for (let i = 0; i < order.length; i++) {
        const n = tree.get(order[i]!)!;
        if (n.id) await tx.orgDocumentCategory.update({ where: { id: n.id }, data: { sortOrder: i } });
        else {
          const s = settings.find((x) => x.builtinKey === n.key);
          if (s) await tx.orgDocumentCategory.update({ where: { id: s.id }, data: { sortOrder: i } });
          else await tx.orgDocumentCategory.create({ data: { tenantId: auth.tenantId, builtinKey: n.key, label: n.label, labelKey: `builtin:${n.key}`, sortOrder: i, countries: [], createdById: auth.userId } });
        }
      }
      await this.log(tx, auth, 'organization.categories_reordered', { parentKey, count: order.length }, meta);
      return this.rowsOf(tx, auth, access, true);
    });
  }

  /** Creates a ready-made folder set (for example Panel books with B2B, B2C...), skipping names already there. */
  applyTemplate(auth: AuthContext, template: OrgFolderTemplate, parentKey: string | null, meta: RequestMeta): Promise<OrgFolder[]> {
    return this.prisma.run(auth, async (tx) => {
      const access = await orgAccessOf(tx, auth);
      assertEdit(access);
      const tree = await loadFolders(tx, auth.tenantId);
      const tpl = ORG_FOLDER_TEMPLATES[template];
      this.checkParent(tree, access, parentKey, 2);
      const find = (parent: string | null, label: string) => tree.children(parent).find((c) => c.label.trim().toLowerCase() === label.toLowerCase());
      const top = find(parentKey, tpl.label)?.key ?? (await this.create(tx, auth, tree, { label: tpl.label, parentKey, description: tpl.description, icon: tpl.icon }, this.nextOrder(tree, parentKey)));
      const created: string[] = [];
      for (let i = 0; i < tpl.children.length; i++) {
        const label = tpl.children[i]!;
        if (find(top, label)) continue;
        created.push(await this.create(tx, auth, tree, { label, parentKey: top, byCountry: tpl.countries.length > 0, countries: [...tpl.countries] }, i));
      }
      await this.log(tx, auth, 'organization.categories_template', { template, title: tpl.label, created: created.length }, meta);
      return this.rowsOf(tx, auth, access, true);
    });
  }

  // ─── Documents in bulk ───

  /** Documents the caller may see among `ids`, in the order asked; unknown ones are left out. */
  private async visibleDocs(tx: TenantTx, auth: AuthContext, access: OrgAccess, tree: FolderTree, ids: string[]) {
    const audiences = visibleAudiences(access);
    const rows = await tx.orgDocument.findMany({ where: { tenantId: auth.tenantId, id: { in: [...new Set(ids)] }, visibility: { in: audiences } } });
    return rows.filter((r) => tree.visibleTo(tree.resolve(r.category), audiences));
  }

  bulk(auth: AuthContext, input: z.output<typeof orgDocumentBulkSchema>, meta: RequestMeta): Promise<OrgBulkResult> {
    return this.prisma.run(auth, async (tx) => {
      const access = await orgAccessOf(tx, auth);
      assertEdit(access);
      const tree = await loadFolders(tx, auth.tenantId);
      const docs = await this.visibleDocs(tx, auth, access, tree, input.ids);
      const skipped: OrgBulkResult['skipped'] = [];
      const missing = input.ids.length - docs.length;
      let changed = 0;
      if (input.action === 'move') {
        await this.org.checkCategory(tx, auth.tenantId, input.category, access);
        const target = tree.get(input.category)!;
        for (const d of docs) {
          if (tree.resolve(d.category) === input.category) continue;
          await tx.orgDocument.update({ where: { id: d.id }, data: { category: input.category, updatedById: auth.userId } });
          changed++;
        }
        await this.log(tx, auth, 'organization.documents_moved', { count: changed, folder: input.category, title: target.label }, meta);
        return { changed, skipped: this.withMissing(skipped, missing) };
      }
      if (input.visibility && !visibleAudiences(access).includes(input.visibility)) throw new BadRequestException({ code: 'INVALID_SETTING', message: 'You can only keep a document for workspaces you are part of.' });
      for (const d of docs) {
        const data: Prisma.OrgDocumentUncheckedUpdateInput = { updatedById: auth.userId };
        if (input.countryCode !== undefined) data.countryCode = input.countryCode;
        if (input.status) data.status = input.status;
        if (input.addTags?.length) data.tags = [...new Map([...d.tags, ...input.addTags].map((v) => [v.toLowerCase(), v])).values()].slice(0, 20);
        const visibility = input.visibility ?? (d.visibility as OrgDocumentVisibility);
        if (input.visibility) data.visibility = input.visibility;
        let access2: OrgClientAccess | undefined = input.clientAccess;
        // Only documents every workspace sees can reach clients (ADR 0100): a narrower one becomes internal.
        if (visibility !== 'ALL' && orgClientAccessOf(d) !== 'INTERNAL') access2 = 'INTERNAL';
        if (access2 && visibility !== 'ALL' && access2 !== 'INTERNAL') {
          skipped.push({ id: d.id, title: d.title, reason: 'Only documents every workspace can see can be shared with clients.' });
          continue;
        }
        if (access2) {
          const shareable = access2 !== 'INTERNAL';
          Object.assign(data, { clientAccess: access2, clientShareable: shareable });
          if (shareable !== d.clientShareable) Object.assign(data, shareable ? { approvedById: auth.userId, approvedAt: new Date() } : { approvedById: null, approvedAt: null });
        }
        await tx.orgDocument.update({ where: { id: d.id }, data });
        changed++;
      }
      const { ids: _ids, action: _a, ...fields } = input;
      await this.log(tx, auth, 'organization.documents_updated', { count: changed, fields: Object.keys(fields).filter((k) => (fields as Record<string, unknown>)[k] !== undefined) }, meta);
      return { changed, skipped: this.withMissing(skipped, missing) };
    });
  }

  private withMissing(skipped: OrgBulkResult['skipped'], missing: number): OrgBulkResult['skipped'] {
    if (missing > 0) skipped.push({ id: '', title: '', reason: `${missing} document(s) were not found or are kept for other workspaces.` });
    return skipped.slice(0, 20);
  }

  bulkDelete(auth: AuthContext, ids: string[], meta: RequestMeta): Promise<OrgBulkResult> {
    return this.prisma.run(auth, async (tx) => {
      const access = await orgAccessOf(tx, auth);
      assertDelete(access);
      const tree = await loadFolders(tx, auth.tenantId);
      const docs = await this.visibleDocs(tx, auth, access, tree, ids);
      const docIds = docs.map((d) => d.id);
      const versions = await tx.orgDocumentVersion.findMany({ where: { tenantId: auth.tenantId, documentId: { in: docIds } }, select: { id: true } });
      await deleteChunks(tx, auth.tenantId, versions.map((v) => v.id));
      await tx.orgDocumentVersion.deleteMany({ where: { tenantId: auth.tenantId, documentId: { in: docIds } } });
      await tx.orgDocument.deleteMany({ where: { tenantId: auth.tenantId, id: { in: docIds } } });
      for (const d of docs) await this.log(tx, auth, 'organization.document_deleted', { documentId: d.id, title: d.title, category: d.category, bulk: true }, meta);
      return { changed: docs.length, skipped: this.withMissing([], ids.length - docs.length) };
    });
  }

  /**
   * One ZIP of the current file of each document, in folders named after the library's folders (and countries), so
   * the download keeps the library's order. Link documents are listed in a text file instead.
   */
  zip(auth: AuthContext, ids: string[], meta: RequestMeta): Promise<{ name: string; data: Buffer }> {
    return this.prisma.run(auth, async (tx) => {
      const access = await orgAccessOf(tx, auth);
      const tree = await loadFolders(tx, auth.tenantId);
      const docs = await this.visibleDocs(tx, auth, access, tree, ids);
      if (!docs.length) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Document not found.' });
      const files = docs.filter((d) => d.currentVersion > 0);
      if (files.length > ORG_ZIP_MAX_FILES) throw new BadRequestException({ code: 'TOO_MANY', message: `Download up to ${ORG_ZIP_MAX_FILES} files at a time.` });
      const versions = await tx.orgDocumentVersion.findMany({ where: { tenantId: auth.tenantId, OR: files.map((d) => ({ documentId: d.id, version: d.currentVersion })) } });
      const total = versions.reduce((s, v) => s + v.sizeBytes, 0);
      if (total > ORG_ZIP_MAX_BYTES) throw new BadRequestException({ code: 'TOO_LARGE', message: 'Together these files are more than 500 MB. Download fewer at a time.' });
      const zip = new JSZip();
      const used = new Set<string>();
      // Control characters are stripped from ZIP entry names on purpose.
      // eslint-disable-next-line no-control-regex
      const safe = (s: string) => s.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/^\.+/, '_').trim().slice(0, 120) || '_';
      const links: string[] = [];
      for (const d of docs) {
        const folder = tree.labels(tree.resolve(d.category)).map(safe).join('/');
        const dir = d.countryCode ? `${folder}/${safe(d.countryCode)}` : folder;
        if (!d.currentVersion) {
          if (d.externalUrl) links.push(`${dir}/${d.title}: ${d.externalUrl}`);
          continue;
        }
        const v = versions.find((x) => x.documentId === d.id && x.version === d.currentVersion);
        if (!v) continue;
        // Documents may share a title or file name: the second one gets (2), and so on.
        let name = `${dir}/${safe(v.fileName)}`;
        for (let i = 2; used.has(name.toLowerCase()); i++) name = `${dir}/${safe(v.fileName).replace(/(\.[^.]+)?$/, ` (${i})$1`)}`;
        used.add(name.toLowerCase());
        zip.file(name, await readVersion(tx, v), { binary: true, date: v.createdAt });
      }
      if (links.length) zip.file('Links.txt', links.join('\n'));
      const data = await zip.generateAsync({ type: 'nodebuffer', compression: 'STORE' });
      await this.log(tx, auth, 'organization.documents_downloaded', { count: docs.length, size: total }, meta);
      return { name: `documents-${new Date().toISOString().slice(0, 10)}.zip`, data };
    });
  }

  // ─── Section settings ───

  settings(auth: AuthContext): Promise<OrgPresentationSettings> {
    return this.prisma.run(auth, (tx) => presentationSettings(tx, auth.tenantId));
  }

  saveSettings(auth: AuthContext, input: z.output<typeof orgPresentationSettingsSchema>, meta: RequestMeta): Promise<OrgPresentationSettings> {
    return this.prisma.run(auth, async (tx) => {
      assertEdit(await orgAccessOf(tx, auth));
      const data = { ...input, updatedById: auth.userId };
      await tx.orgPresentationSettings.upsert({ where: { tenantId: auth.tenantId }, create: { tenantId: auth.tenantId, ...data }, update: data });
      await this.log(tx, auth, 'organization.presentation_updated', { fields: Object.keys(input) }, meta);
      return presentationSettings(tx, auth.tenantId);
    });
  }
}

export async function presentationSettings(tx: TenantTx, tenantId: string): Promise<OrgPresentationSettings> {
  const r = await tx.orgPresentationSettings.findUnique({ where: { tenantId } });
  const d = DEFAULT_PRESENTATION_SETTINGS;
  return {
    websitesTitle: r?.websitesTitle ?? d.websitesTitle,
    websitesIntro: r?.websitesIntro ?? d.websitesIntro,
    websitesLayout: r?.websitesLayout === 'list' ? 'list' : 'cards',
    websitesForClients: r?.websitesForClients ?? d.websitesForClients,
    libraryTitle: r?.libraryTitle ?? d.libraryTitle,
    libraryIntro: r?.libraryIntro ?? d.libraryIntro,
    libraryForClients: r?.libraryForClients ?? d.libraryForClients,
  };
}

