import { ClientChatLink } from './client-chat-link';
import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma, TenantTx } from '@dealflow/database';
import {
  CLIENT_SECTION_OF_KIND,
  CLIENT_SECTIONS,
  type ClientCommentReply,
  type ClientCommentRow,
  type ClientDocument,
  type ClientEvent,
  type ClientFolder,
  type ClientItem,
  type ClientWebsite,
  type ClientMe,
  type ClientMeetingRow,
  type ClientMessageRow,
  type ClientPresentation,
  type ClientReactionKind,
  type ClientSection,
  type ClientSlotDay,
  type ClientSubjectType,
  clientSectionOfCategory,
  clientSubjectKey,
  CLIENT_MEETING_TYPE_LABELS,
  type clientMeetingRequestSchema,
  type clientMessageSchema,
  isZoneName,
  ORG_PREVIEW_TYPES,
  ORG_SHARE_SECTIONS,
  type OrgShareSection,
  type OrgShowcaseDetails,
  type OrgShowcaseKind,
  orgClientAccessOf,
  orgMediaKind,
  type z,
  isOpenMeeting,
  KIND_OF_CLIENT_TYPE,
} from '@dealflow/types';
import { meetingEvent, nextReference } from '../meeting-center/meeting-shared';
import { PrismaService } from '../common/prisma.service';
import { MyOrganizationService } from '../my-organization/my-organization.service';
import { type FolderTree, loadFolders } from '../my-organization/org-folders';
import { presentationSettings } from '../my-organization/org-library.service';
import { logoOf, websiteOf, type WebsiteRow } from '../my-organization/org-websites.service';
import { readVersion, type StoredFile, type UploadedFile, checkUpload } from '../my-organization/org-files';
import { SECTION_FIELDS } from '../my-organization/org-shares.service';
import { detailsFor, imageOf } from '../my-organization/org-showcase.service';
import { type ClientContext, ClientAuthService } from './client-auth.service';
import { freeSlots, meetingIcs, meetingRows } from './client-meetings';
import { ClientNotifier } from './client-notifier.service';
import { settingsOf } from './client-shared';
import { busyTimes, isWriteConflict, lockBooking } from './client-calendar';
import { SampConnectCalendar } from './sampconnect-calendar.service';

type DocRecord = Awaited<ReturnType<TenantTx['orgDocument']['findMany']>>[number];
type ItemRecord = Awaited<ReturnType<TenantTx['orgShowcaseItem']['findMany']>>[number];

export interface ClientView {
  hidden: Set<ClientSection>;
  docs: Map<string, { row: DocRecord; locked: boolean; section: ClientSection; folder: string }>;
  items: Map<string, ItemRecord>;
  /** ADR 0152 */
  websites: Map<string, WebsiteRow>;
  tree: FolderTree;
}

const client = (ctx: ClientContext) => ({ tenantId: ctx.tenantId });

/**
 * The client's side of the Client Workspace (ADR 0134). Everything is worked out on the server, for every request,
 * from My Organization as it is now and this client's own permissions: what is not meant for the client never leaves
 * the server. View and download only; the client changes nothing but their own comments, reactions, messages and
 * meeting requests.
 */
@Injectable()
export class ClientPortalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly org: MyOrganizationService,
    private readonly auth: ClientAuthService,
    private readonly notifier: ClientNotifier,
    private readonly calendar: SampConnectCalendar,
    private readonly chatLink: ClientChatLink,
  ) {}

  /** What this client may see right now. */
  async view(tx: TenantTx, ctx: ClientContext): Promise<ClientView> {
    const a = ctx.account;
    const hidden = new Set(a.hiddenSections.filter((s): s is ClientSection => (CLIENT_SECTIONS as readonly string[]).includes(s)));
    // ADR 0152: the organisation can keep the websites or the library section from every client.
    const settings = await presentationSettings(tx, ctx.tenantId);
    if (!settings.websitesForClients) hidden.add('websites');
    if (!settings.libraryForClients) hidden.add('library');
    const tree = await loadFolders(tx, ctx.tenantId);
    const docRows = await tx.orgDocument.findMany({ where: { tenantId: ctx.tenantId, clientShareable: true }, orderBy: [{ category: 'asc' }, { title: 'asc' }], take: 5000 });
    const docs: ClientView['docs'] = new Map();
    for (const d of docRows) {
      if ((d.status ?? 'ACTIVE') !== 'ACTIVE') continue;
      const access = orgClientAccessOf(d);
      const granted = (d.clientIds ?? []).includes(a.id);
      if (access === 'INTERNAL' || (access === 'SELECTED' && !granted)) continue;
      // A folder kept from clients (or for managers only) keeps everything inside it from them.
      const folder = tree.resolve(d.category);
      if (!tree.forClients(folder)) continue;
      const section = clientSectionOfCategory(tree.path(folder)[0]?.key ?? folder);
      if (hidden.has(section)) continue;
      docs.set(d.id, { row: d, locked: access === 'RESTRICTED' && !granted, section, folder });
    }
    const websites = new Map<string, WebsiteRow>();
    if (!hidden.has('websites')) {
      const rows = await tx.orgWebsite.findMany({ where: { tenantId: ctx.tenantId, status: 'ACTIVE' }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }], take: 500 });
      for (const w of rows) if (w.clientAccess === 'ALL' || (w.clientAccess === 'SELECTED' && w.clientIds.includes(a.id))) websites.set(w.id, w);
    }
    const itemRows = await tx.orgShowcaseItem.findMany({ where: { tenantId: ctx.tenantId, active: true }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }], take: 2000 });
    const items = new Map<string, ItemRecord>();
    for (const i of itemRows) {
      if (i.clientAccess === 'INTERNAL' || (i.clientAccess === 'SELECTED' && !i.clientIds.includes(a.id))) continue;
      if (hidden.has(CLIENT_SECTION_OF_KIND[i.kind as OrgShowcaseKind] ?? 'additional')) continue;
      items.set(i.id, i);
    }
    // A product family shows only under a platform the client sees.
    for (const [id, i] of items) if (i.kind === 'product_family' && (!i.parentId || !items.has(i.parentId))) items.delete(id);
    return { hidden, docs, items, websites, tree };
  }

  me(ctx: ClientContext): Promise<ClientMe> {
    return this.prisma.run(client(ctx), async (tx) => this.meOf(tx, ctx));
  }

  private async meOf(tx: TenantTx, ctx: ClientContext): Promise<ClientMe> {
    const p = await tx.orgProfile.findUnique({ where: { tenantId: ctx.tenantId }, select: { brandName: true, logoUpdatedAt: true } });
    const t = p ? null : await tx.tenant.findUnique({ where: { id: ctx.tenantId }, select: { name: true } });
    return {
      client: { companyName: ctx.account.companyName, brandName: ctx.account.brandName, contactName: ctx.account.contactName, username: ctx.account.username },
      organization: { brandName: p?.brandName ?? t?.name ?? '', logoUrl: p?.logoUpdatedAt ? `/api/v1/client-workspace/logo?v=${p.logoUpdatedAt.getTime().toString(36)}` : null },
    };
  }

  presentation(ctx: ClientContext): Promise<ClientPresentation> {
    return this.prisma.run(client(ctx), async (tx) => {
      const v = await this.view(tx, ctx);
      const me = await this.meOf(tx, ctx);
      const profile = await this.org.profileOf(tx, ctx.tenantId);
      const organization: ClientPresentation['organization'] = { brandName: profile.brandName, logoUrl: me.organization.logoUrl };
      if (profile.exists && !v.hidden.has('overview')) {
        for (const s of profile.sharedSections.filter((x): x is OrgShareSection => (ORG_SHARE_SECTIONS as readonly string[]).includes(x))) {
          for (const f of SECTION_FIELDS[s]) (organization as Record<string, unknown>)[f] = profile[f];
        }
      }
      const docIds = [...v.docs.keys()];
      const versions = docIds.length
        ? await tx.orgDocumentVersion.findMany({ where: { tenantId: ctx.tenantId, documentId: { in: docIds } }, select: { documentId: true, version: true, fileName: true, contentType: true, sizeBytes: true } })
        : [];
      const requests = await tx.clientActivity.findMany({ where: { tenantId: ctx.tenantId, accountId: ctx.account.id, type: 'access_requested' }, select: { subjectId: true } });
      const requested = new Set(requests.map((r) => r.subjectId));
      const documents: ClientDocument[] = [...v.docs.values()].map(({ row: d, locked, section, folder }) => {
        const cur = d.currentVersion > 0 ? versions.find((x) => x.documentId === d.id && x.version === d.currentVersion) : undefined;
        const media = d.externalUrl && !cur ? 'link' : cur ? orgMediaKind(cur.contentType) : 'other';
        return {
          id: d.id,
          title: d.title,
          category: folder,
          categoryLabel: v.tree.get(folder)?.label ?? '',
          folderPath: v.tree.labels(folder),
          countryCode: d.countryCode ?? null,
          section,
          description: d.description,
          issueDate: d.issueDate,
          expiryDate: d.expiryDate,
          tags: d.tags,
          locked,
          requested: requested.has(d.id),
          access: orgClientAccessOf(d),
          // A locked document shows its title and nothing that would let it be opened.
          fileName: locked ? null : (cur?.fileName ?? null),
          contentType: locked ? null : (cur?.contentType ?? null),
          sizeBytes: locked ? 0 : (cur?.sizeBytes ?? 0),
          media: locked ? 'other' : media,
          previewable: !locked && !!cur && ORG_PREVIEW_TYPES.includes(cur.contentType),
          externalUrl: locked ? null : (d.externalUrl ?? null),
          version: d.currentVersion,
          updatedAt: d.updatedAt.toISOString(),
        };
      });
      const open = new Set(documents.filter((d) => !d.locked).map((d) => d.id));
      const items: ClientItem[] = [...v.items.values()].map((i) => {
        const kind = i.kind as OrgShowcaseKind;
        const details = { ...detailsFor(kind, i.details as OrgShowcaseDetails) };
        if (kind === 'team') {
          if (!details.showEmail) delete details.email;
          if (!details.showPhone) delete details.phone;
          delete details.showEmail;
          delete details.showPhone;
        }
        if (details.caseStudyIds) details.caseStudyIds = details.caseStudyIds.filter((id) => v.items.has(id));
        return {
          id: i.id,
          kind,
          section: CLIENT_SECTION_OF_KIND[kind],
          parentId: i.parentId,
          title: i.title,
          subtitle: i.subtitle,
          summary: i.summary,
          body: i.body,
          details,
          url: i.url,
          videoUrl: i.videoUrl,
          links: Array.isArray(i.links) ? (i.links as ClientItem['links']) : [],
          documentIds: i.documentIds.filter((id) => open.has(id)),
          imageUrl: i.imageUpdatedAt ? `/api/v1/client-workspace/items/${i.id}/image?v=${i.imageUpdatedAt.getTime().toString(36)}` : null,
        };
      });
      const sectionsWithContent = new Set<ClientSection>(['overview']);
      for (const d of documents) sectionsWithContent.add(d.section);
      // The folders that hold something this client sees, and the folders above them (ADR 0152).
      const shown = new Set<string>();
      for (const { folder } of v.docs.values()) for (const n of v.tree.path(folder)) shown.add(n.key);
      const folders: ClientFolder[] = v.tree
        .ordered()
        .filter((n) => shown.has(n.key))
        .map((n) => ({ key: n.key, label: n.label, description: n.description, icon: n.icon, parentKey: n.parentKey, byCountry: n.byCountry, countries: n.countries, section: clientSectionOfCategory(v.tree.path(n.key)[0]?.key ?? n.key) }));
      const websites: ClientWebsite[] = [...v.websites.values()].map((w) => {
        const { clientAccess: _a, clientIds: _c, updatedBy: _u, createdAt: _d, ...rest } = websiteOf(w, null, '/api/v1/client-workspace/websites');
        return rest;
      });
      if (websites.length) sectionsWithContent.add('websites');
      const text = await presentationSettings(tx, ctx.tenantId);
      for (const i of items) sectionsWithContent.add(i.section);
      const settings = await settingsOf(tx, ctx.tenantId);
      if (!v.hidden.has('meetings')) sectionsWithContent.add('meetings');
      const sections = CLIENT_SECTIONS.filter((s) => sectionsWithContent.has(s) && !v.hidden.has(s));
      // Reactions and comments on what this client can see.
      const subjects = new Set([...documents.map((d) => clientSubjectKey('document', d.id)), ...items.map((i) => clientSubjectKey('item', i.id)), ...sections.map((s) => clientSubjectKey('section', s))]);
      const allReactions = await tx.clientReaction.findMany({ where: { tenantId: ctx.tenantId }, select: { accountId: true, subjectType: true, subjectId: true, kind: true } });
      const reactions: ClientPresentation['reactions'] = {};
      const myReactions: ClientPresentation['myReactions'] = {};
      for (const r of allReactions) {
        const key = clientSubjectKey(r.subjectType as ClientSubjectType, r.subjectId);
        if (!subjects.has(key)) continue;
        const kind = r.kind as ClientReactionKind;
        (reactions[key] ??= {})[kind] = (reactions[key]![kind] ?? 0) + 1;
        if (r.accountId === ctx.account.id) (myReactions[key] ??= []).push(kind);
      }
      // A client sees their own comments only; counts are theirs too.
      const mine = await tx.clientComment.findMany({ where: { tenantId: ctx.tenantId, accountId: ctx.account.id, deletedAt: null }, select: { subjectType: true, subjectId: true } });
      const comments: Record<string, number> = {};
      for (const c of mine) {
        const key = clientSubjectKey(c.subjectType as ClientSubjectType, c.subjectId);
        comments[key] = (comments[key] ?? 0) + 1;
      }
      const unreadMessages = await tx.clientMessage.count({ where: { tenantId: ctx.tenantId, accountId: ctx.account.id, fromClient: false, readAt: null } });
      return {
        me,
        organization,
        folders,
        websites,
        sectionText: { websitesTitle: text.websitesTitle, websitesIntro: text.websitesIntro, websitesLayout: text.websitesLayout, libraryTitle: text.libraryTitle, libraryIntro: text.libraryIntro },
        sections,
        items,
        documents,
        reactions,
        myReactions,
        comments,
        welcome: settings.welcome,
        meetingTypes: settings.availability.types,
        teamContacts: items.filter((i) => i.kind === 'team').map((i) => i.title),
        unreadMessages,
      };
    });
  }

  logo(ctx: ClientContext): Promise<{ contentType: string; data: Buffer }> {
    return this.prisma.run(client(ctx), async (tx) => {
      const r = await tx.orgProfile.findUnique({ where: { tenantId: ctx.tenantId }, select: { logoData: true, logoContentType: true } });
      if (!r?.logoData || !r.logoContentType) throw new NotFoundException({ code: 'NOT_FOUND', message: 'No logo yet.' });
      return { contentType: r.logoContentType, data: Buffer.from(r.logoData) };
    });
  }

  /** A website profile's logo, for a profile this client sees (ADR 0152). */
  websiteLogo(ctx: ClientContext, id: string): Promise<{ contentType: string; data: Buffer }> {
    return this.prisma.run(client(ctx), async (tx) => {
      const v = await this.view(tx, ctx);
      const w = v.websites.get(id);
      if (!w) throw new NotFoundException({ code: 'NOT_FOUND', message: 'No logo yet.' });
      return logoOf(w);
    });
  }

  itemImage(ctx: ClientContext, id: string): Promise<{ contentType: string; data: Buffer }> {
    return this.prisma.run(client(ctx), async (tx) => {
      const v = await this.view(tx, ctx);
      const i = v.items.get(id);
      if (!i) throw new NotFoundException({ code: 'NOT_FOUND', message: 'No picture yet.' });
      return imageOf(i);
    });
  }

  /** A document's file for this client; a view or download is recorded once per opening (not per video range). */
  file(ctx: ClientContext, id: string, inline: boolean, record: boolean): Promise<StoredFile> {
    return this.prisma.run(client(ctx), async (tx) => {
      const v = await this.view(tx, ctx);
      const d = v.docs.get(id);
      if (!d || d.locked || d.row.currentVersion === 0) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Document not found.' });
      const ver = await tx.orgDocumentVersion.findFirst({ where: { tenantId: ctx.tenantId, documentId: id, version: d.row.currentVersion } });
      if (!ver) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Document not found.' });
      if (record) {
        await this.auth.record(tx, ctx, inline ? 'document_view' : 'document_download', { type: 'document', id, title: d.row.title }, { section: d.section, category: d.row.category, fileName: ver.fileName, version: ver.version });
        if (!inline) await this.notifier.notify(tx, ctx.tenantId, ctx.account, 'download', { title: `${ctx.account.companyName} downloaded ${d.row.title}`, link: `/app/client-workspace?client=${ctx.account.id}&tab=activity` });
      }
      return { name: ver.fileName, contentType: ver.contentType, size: ver.sizeBytes, read: (start, end) => this.prisma.run(client(ctx), (t2) => readVersion(t2, ver, start, end)) };
    });
  }

  /** What the page reports: a section opened, a link opened, a video started. Recorded only for things the client can see. */
  event(ctx: ClientContext, ev: ClientEvent): Promise<void> {
    return this.prisma.run(client(ctx), async (tx) => {
      if (ev.type === 'section_view') {
        // One record per section per quarter of an hour, so moving back and forth does not flood the log.
        const recent = await tx.clientActivity.findFirst({ where: { tenantId: ctx.tenantId, accountId: ctx.account.id, sessionId: ctx.sessionId, type: 'section_view', subjectId: ev.section, createdAt: { gte: new Date(Date.now() - 15 * 60_000) } }, select: { id: true } });
        await tx.clientAccount.update({ where: { id: ctx.account.id }, data: { lastSeenAt: new Date(), lastSection: ev.section } });
        if (!recent) await this.auth.record(tx, ctx, 'section_view', { type: 'section', id: ev.section, title: ev.section }, { section: ev.section });
        return;
      }
      const v = await this.view(tx, ctx);
      if (ev.type === 'link_click') {
        if (!/^(https?:|mailto:)/i.test(ev.url)) throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'The request contains invalid fields.' });
        if (ev.subjectId && ev.subjectType === 'document' && !v.docs.has(ev.subjectId)) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Document not found.' });
        if (ev.subjectId && (ev.subjectType === 'item' || ev.subjectType === 'social') && !v.items.has(ev.subjectId)) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Showcase card not found.' });
        await this.auth.record(tx, ctx, 'link_click', { type: ev.subjectType ?? 'link', id: ev.subjectId ?? null, title: ev.title ?? ev.url }, { url: ev.url.slice(0, 500) });
        return;
      }
      const ok = ev.subjectType === 'document' ? v.docs.has(ev.subjectId) : v.items.has(ev.subjectId);
      if (!ok) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Video not found.' });
      await this.auth.record(tx, ctx, 'video_play', { type: ev.subjectType, id: ev.subjectId, title: ev.title }, {});
    });
  }

  /** "Online now": the page sends this every 30 seconds while it is visible. */
  heartbeat(ctx: ClientContext, section: ClientSection | undefined): Promise<{ unreadMessages: number }> {
    return this.prisma.run(client(ctx), async (tx) => {
      await tx.clientAccount.update({ where: { id: ctx.account.id }, data: { lastSeenAt: new Date(), ...(section ? { lastSection: section } : {}) } });
      await tx.clientSession.update({ where: { id: ctx.sessionId }, data: { lastSeenAt: new Date() } });
      return { unreadMessages: await tx.clientMessage.count({ where: { tenantId: ctx.tenantId, accountId: ctx.account.id, fromClient: false, readAt: null } }) };
    });
  }

  requestAccess(ctx: ClientContext, id: string, note: string | null): Promise<{ requested: true }> {
    return this.prisma.run(client(ctx), async (tx) => {
      const v = await this.view(tx, ctx);
      const d = v.docs.get(id);
      if (!d) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Document not found.' });
      if (!d.locked) return { requested: true };
      const already = await tx.clientActivity.findFirst({ where: { tenantId: ctx.tenantId, accountId: ctx.account.id, type: 'access_requested', subjectId: id }, select: { id: true } });
      if (already) return { requested: true };
      await this.auth.record(tx, ctx, 'access_requested', { type: 'document', id, title: d.row.title }, note ? { note: note.slice(0, 500) } : {});
      await this.notifier.notify(tx, ctx.tenantId, ctx.account, 'access_request', {
        title: `${ctx.account.companyName} asked for access to ${d.row.title}`,
        body: note ?? 'Grant it from the document in My Organization (client access: restricted, pick the client).',
        link: `/app/my-organization?tab=documents&document=${id}`,
        actionRequired: true,
        priority: 'HIGH',
      });
      return { requested: true };
    });
  }

  // ─── Comments and reactions ───

  /** The title of something this client can see, or 404. */
  private subjectTitle(v: ClientView, type: ClientSubjectType, id: string): string {
    if (type === 'document') {
      const d = v.docs.get(id);
      if (!d) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Document not found.' });
      return d.row.title;
    }
    if (type === 'item') {
      const i = v.items.get(id);
      if (!i) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Showcase card not found.' });
      return i.title;
    }
    if (!(CLIENT_SECTIONS as readonly string[]).includes(id) || v.hidden.has(id as ClientSection)) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Section not found.' });
    return id;
  }

  comments(ctx: ClientContext, type: ClientSubjectType, id: string): Promise<ClientCommentRow[]> {
    return this.prisma.run(client(ctx), async (tx) => {
      this.subjectTitle(await this.view(tx, ctx), type, id);
      const rows = await tx.clientComment.findMany({ where: { tenantId: ctx.tenantId, accountId: ctx.account.id, subjectType: type, subjectId: id, deletedAt: null }, orderBy: { createdAt: 'asc' } });
      return rows.map((r) => commentRow(r, { id: ctx.account.id, companyName: ctx.account.companyName }, null, true));
    });
  }

  addComment(ctx: ClientContext, type: ClientSubjectType, id: string, body: string): Promise<ClientCommentRow> {
    return this.prisma.run(client(ctx), async (tx) => {
      const title = this.subjectTitle(await this.view(tx, ctx), type, id);
      const row = await tx.clientComment.create({ data: { tenantId: ctx.tenantId, accountId: ctx.account.id, subjectType: type, subjectId: id, subjectTitle: title, body, status: 'PENDING', replies: [] } });
      await this.auth.record(tx, ctx, 'comment', { type, id, title }, { commentId: row.id, excerpt: body.slice(0, 140) });
      await this.notifier.notify(tx, ctx.tenantId, ctx.account, 'comment', { title: `${ctx.account.companyName} commented on ${title}`, body: body.slice(0, 300), link: `/app/client-workspace?tab=feedback&comment=${row.id}`, actionRequired: true });
      return commentRow(row, { id: ctx.account.id, companyName: ctx.account.companyName }, null, true);
    });
  }

  private async ownComment(tx: TenantTx, ctx: ClientContext, id: string) {
    const row = await tx.clientComment.findFirst({ where: { tenantId: ctx.tenantId, id, accountId: ctx.account.id, deletedAt: null } });
    if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Comment not found.' });
    return row;
  }

  editComment(ctx: ClientContext, id: string, body: string): Promise<ClientCommentRow> {
    return this.prisma.run(client(ctx), async (tx) => {
      const row = await this.ownComment(tx, ctx, id);
      if ((row.replies as unknown[]).some((r) => (r as ClientCommentReply).by === 'team')) throw new ConflictException({ code: 'ALREADY_ANSWERED', message: 'The team has answered this comment. Add a new comment instead.' });
      const next = await tx.clientComment.update({ where: { id: row.id }, data: { body, editedAt: new Date() } });
      await this.auth.record(tx, ctx, 'comment_edited', { type: row.subjectType, id: row.subjectId, title: row.subjectTitle }, { commentId: row.id });
      return commentRow(next, { id: ctx.account.id, companyName: ctx.account.companyName }, null, true);
    });
  }

  deleteComment(ctx: ClientContext, id: string): Promise<void> {
    return this.prisma.run(client(ctx), async (tx) => {
      const row = await this.ownComment(tx, ctx, id);
      await tx.clientComment.update({ where: { id: row.id }, data: { deletedAt: new Date(), deletedBy: 'client' } });
      await this.auth.record(tx, ctx, 'comment_deleted', { type: row.subjectType, id: row.subjectId, title: row.subjectTitle }, { commentId: row.id });
    });
  }

  /** Adds the reaction, or takes it back when the client already gave it. */
  react(ctx: ClientContext, type: ClientSubjectType, id: string, kind: ClientReactionKind): Promise<{ on: boolean; counts: Partial<Record<ClientReactionKind, number>> }> {
    return this.prisma.run(client(ctx), async (tx) => {
      const title = this.subjectTitle(await this.view(tx, ctx), type, id);
      const existing = await tx.clientReaction.findFirst({ where: { tenantId: ctx.tenantId, accountId: ctx.account.id, subjectType: type, subjectId: id, kind } });
      if (existing) await tx.clientReaction.delete({ where: { id: existing.id } });
      else await tx.clientReaction.create({ data: { tenantId: ctx.tenantId, accountId: ctx.account.id, subjectType: type, subjectId: id, kind } });
      await this.auth.record(tx, ctx, 'reaction', { type, id, title }, { kind, removed: !!existing });
      if (!existing) await this.notifier.notify(tx, ctx.tenantId, ctx.account, 'reaction', { title: `${ctx.account.companyName} reacted to ${title}`, body: kind, link: `/app/client-workspace?tab=feedback` });
      const all = await tx.clientReaction.findMany({ where: { tenantId: ctx.tenantId, subjectType: type, subjectId: id }, select: { kind: true } });
      const counts: Partial<Record<ClientReactionKind, number>> = {};
      for (const r of all) counts[r.kind as ClientReactionKind] = (counts[r.kind as ClientReactionKind] ?? 0) + 1;
      return { on: !existing, counts };
    });
  }

  // ─── Chat ───

  messages(ctx: ClientContext, after: string | null): Promise<ClientMessageRow[]> {
    return this.prisma.run(client(ctx), async (tx) => {
      const rows = await tx.clientMessage.findMany({ where: { tenantId: ctx.tenantId, accountId: ctx.account.id, ...(after ? { createdAt: { gt: new Date(after) } } : {}) }, orderBy: { createdAt: 'asc' }, take: 500 });
      // Opening the conversation reads the team's messages.
      await tx.clientMessage.updateMany({ where: { tenantId: ctx.tenantId, accountId: ctx.account.id, fromClient: false, readAt: null }, data: { readAt: new Date() } });
      return messageRows(tx, ctx.tenantId, rows, ctx.account.companyName);
    });
  }

  async sendMessage(ctx: ClientContext, input: z.output<typeof clientMessageSchema>, file: UploadedFile | null): Promise<ClientMessageRow> {
    const f = file ? checkUpload(file, 10 * 1024 * 1024, 'Attachments can be up to 10 MB.') : null;
    const signals: Parameters<ClientChatLink['deliver']>[0] = [];
    const out = await this.prisma.run(client(ctx), async (tx) => {
      signals.length = 0;
      let documentId: string | null = null;
      if (input.documentId) {
        const v = await this.view(tx, ctx);
        if (!v.docs.has(input.documentId)) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Document not found.' });
        documentId = input.documentId;
      }
      const row = await tx.clientMessage.create({
        data: { tenantId: ctx.tenantId, accountId: ctx.account.id, fromClient: true, body: input.body, documentId, ...(f ? { fileName: f.name, fileType: f.contentType, fileSize: f.data.length, fileData: new Uint8Array(f.data) } : {}) },
      });
      // A new question opens the conversation again.
      await tx.clientAccount.update({ where: { id: ctx.account.id }, data: { chatLastAt: new Date(), chatStatus: 'OPEN' } });
      await this.auth.record(tx, ctx, 'message', { type: 'message', id: row.id, title: input.body.slice(0, 120) || f?.name || null }, { attachment: f?.name ?? null });
      // Into Team chat, as a conversation named after the client, to the person who created the login (ADR 0134).
      const to = await this.chatLink.fromClient(tx, ctx.account, { id: row.id, body: input.body, fileName: f?.name ?? null }, signals);
      await this.notifier.notify(tx, ctx.tenantId, ctx.account, 'message', { title: `New message from ${ctx.account.companyName}`, body: input.body.slice(0, 300) || f?.name || '', link: `/app/client-workspace?tab=chat&client=${ctx.account.id}`, eventId: `client-message:${row.id}` }, [], to);
      return (await messageRows(tx, ctx.tenantId, [row], ctx.account.companyName))[0]!;
    });
    this.chatLink.deliver(signals);
    return out;
  }

  messageFile(ctx: ClientContext, id: string): Promise<{ name: string; contentType: string; data: Buffer }> {
    return this.prisma.run(client(ctx), async (tx) => {
      const m = await tx.clientMessage.findFirst({ where: { tenantId: ctx.tenantId, accountId: ctx.account.id, id } });
      if (!m?.fileData || !m.fileName) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Attachment not found.' });
      return { name: m.fileName, contentType: m.fileType ?? 'application/octet-stream', data: Buffer.from(m.fileData) };
    });
  }

  // ─── Meetings ───

  /** Free slots, read fresh: SampConnect busy times are re-read when older than a minute (ADR 0134). */
  async slots(ctx: ClientContext): Promise<{ timeZone: string; slotMinutes: number; days: ClientSlotDay[] }> {
    await this.calendar.refresh(ctx.tenantId);
    return this.prisma.run(client(ctx), async (tx) => {
      const { availability } = await settingsOf(tx, ctx.tenantId);
      return { timeZone: availability.timeZone, slotMinutes: availability.slotMinutes, days: freeSlots(availability, await busyTimes(tx, ctx.tenantId)) };
    });
  }

  myMeetings(ctx: ClientContext): Promise<ClientMeetingRow[]> {
    return this.prisma.run(client(ctx), async (tx) => {
      const rows = await tx.clientMeeting.findMany({ where: { tenantId: ctx.tenantId, accountId: ctx.account.id }, orderBy: { startAt: 'desc' }, take: 100 });
      // A client sees who will meet them, never the team's own note.
      return (await meetingRows(tx, ctx.tenantId, rows)).map((m) => ({ ...m, teamNote: null, calendarSync: null }));
    });
  }

  async requestMeeting(ctx: ClientContext, input: z.output<typeof clientMeetingRequestSchema>): Promise<ClientMeetingRow> {
    // The latest SampConnect busy times first, so a time taken there a moment ago is refused.
    await this.calendar.refresh(ctx.tenantId);
    let row: ClientMeetingRow;
    try {
      row = await this.book(ctx, input);
    } catch (err) {
      if (isWriteConflict(err)) throw new ConflictException({ code: 'SLOT_TAKEN', message: 'That time is no longer free. Pick another one.' });
      throw err;
    }
    this.calendar.sendSoon(ctx.tenantId, row.id);
    return row;
  }

  private book(ctx: ClientContext, input: z.output<typeof clientMeetingRequestSchema>): Promise<ClientMeetingRow> {
    return this.prisma.run(client(ctx), async (tx) => {
      const v = await this.view(tx, ctx);
      if (v.hidden.has('meetings')) throw new ForbiddenException({ code: 'ACTION_NOT_GRANTED', message: 'Meeting requests are not open for your account. Send a message instead.' });
      const { availability } = await settingsOf(tx, ctx.tenantId);
      if (!availability.types.includes(input.type)) throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'The request contains invalid fields.', details: [{ path: 'type', message: 'Pick a meeting type' }] });
      const start = new Date(input.startAt);
      // Taken first: a second booking at the same moment conflicts here and is asked to pick again.
      await lockBooking(tx, ctx.tenantId);
      const free = freeSlots(availability, await busyTimes(tx, ctx.tenantId)).some((d) => d.slots.includes(start.toISOString()));
      if (!free) throw new ConflictException({ code: 'SLOT_TAKEN', message: 'That time is no longer free. Pick another one.' });
      const row = await tx.clientMeeting.create({
        data: {
          tenantId: ctx.tenantId,
          accountId: ctx.account.id,
          type: input.type,
          subject: input.subject,
          description: input.description ?? null,
          agenda: input.agenda ?? null,
          preferredContact: input.preferredContact ?? null,
          startAt: start,
          endAt: new Date(start.getTime() + availability.slotMinutes * 60_000),
          clientTimeZone: isZoneName(input.timeZone) ? input.timeZone : availability.timeZone,
          status: 'REQUESTED',
          assignedUserIds: ctx.account.assignedUserIds,
          reminded: [],
          // The shared meeting record (ADR 0146): filed under the client's company so it shows in Meetings too.
          origin: 'CLIENT_WORKSPACE',
          companyId: ctx.account.companyId ?? null,
          meetingType: KIND_OF_CLIENT_TYPE[input.type],
          referenceNo: await nextReference(tx, ctx.tenantId),
          participants: [{ name: ctx.account.contactName ?? ctx.account.companyName, email: ctx.account.email ?? null, designation: ctx.account.designation ?? null, company: ctx.account.companyName, phone: null, role: 'client', contactId: null }],
        },
      });
      await meetingEvent(tx, ctx.tenantId, row.id, { kind: 'created', source: 'client', summary: `Asked for by ${ctx.account.companyName} in the Client Workspace` });
      await this.calendar.markPending(tx, ctx.tenantId, row.id);
      await this.auth.record(tx, ctx, 'meeting_requested', { type: 'meeting', id: row.id, title: input.subject }, { type: input.type, startAt: row.startAt.toISOString() });
      const when = start.toLocaleString('en-GB', { timeZone: availability.timeZone, dateStyle: 'medium', timeStyle: 'short' });
      await this.notifier.notify(tx, ctx.tenantId, ctx.account, 'meeting', {
        title: `${ctx.account.companyName} asked for a meeting on ${when}`,
        body: [`${CLIENT_MEETING_TYPE_LABELS[input.type]}: ${input.subject}`, input.description ?? '', input.agenda ? `Discussion points:\n${input.agenda}` : ''].filter(Boolean).join('\n\n').slice(0, 1500),
        link: `/app/client-workspace?tab=meetings&meeting=${row.id}`,
        actionRequired: true,
        priority: 'HIGH',
        ics: meetingIcs({ ...row, status: 'REQUESTED' }, ctx.account.companyName),
      });
      return (await meetingRows(tx, ctx.tenantId, [row]))[0]!;
    });
  }

  async cancelMeeting(ctx: ClientContext, id: string): Promise<ClientMeetingRow> {
    const row = await this.prisma.run(client(ctx), async (tx) => {
      const m = await tx.clientMeeting.findFirst({ where: { tenantId: ctx.tenantId, accountId: ctx.account.id, id } });
      if (!m) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Meeting not found.' });
      if (!isOpenMeeting(m.status) || m.startAt <= new Date()) throw new ConflictException({ code: 'NOT_CANCELLABLE', message: 'This meeting can no longer be cancelled.' });
      const next = await tx.clientMeeting.update({ where: { id: m.id }, data: { status: 'CANCELLED', cancelledBy: 'client' } });
      await meetingEvent(tx, ctx.tenantId, m.id, { kind: 'status', source: 'client', summary: `Cancelled by ${ctx.account.companyName}`, detail: { from: m.status, to: 'CANCELLED' } });
      await this.calendar.markPending(tx, ctx.tenantId, m.id);
      await this.auth.record(tx, ctx, 'meeting_cancelled', { type: 'meeting', id: m.id, title: m.subject }, {});
      await this.notifier.notify(tx, ctx.tenantId, ctx.account, 'meeting', { title: `${ctx.account.companyName} cancelled the meeting: ${m.subject}`, link: `/app/client-workspace?tab=meetings&meeting=${m.id}`, ics: meetingIcs({ ...next }, ctx.account.companyName, 1) }, m.assignedUserIds);
      return (await meetingRows(tx, ctx.tenantId, [next]))[0]!;
    });
    this.calendar.sendSoon(ctx.tenantId, row.id);
    return row;
  }
}

export function commentRow(r: Awaited<ReturnType<TenantTx['clientComment']['findFirst']>> & object, account: { id: string; companyName: string }, resolvedBy: { id: string; name: string } | null, forClient = false): ClientCommentRow {
  const replies = (Array.isArray(r.replies) ? (r.replies as unknown as ClientCommentReply[]) : []).map((x) => ({ id: x.id, by: x.by, name: x.name, body: x.body, at: x.at }));
  return {
    id: r.id,
    client: account,
    subjectType: r.subjectType as ClientSubjectType,
    subjectId: r.subjectId,
    subjectTitle: r.subjectTitle,
    body: r.body,
    status: r.status === 'RESOLVED' ? 'RESOLVED' : 'PENDING',
    replies,
    ...(forClient ? { mine: !replies.some((x) => x.by === 'team') } : {}),
    editedAt: r.editedAt?.toISOString() ?? null,
    resolvedBy,
    resolvedAt: r.resolvedAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
  };
}

export function newReply(by: 'client' | 'team', name: string, body: string): ClientCommentReply & { userId?: string } {
  return { id: randomUUID(), by, name, body, at: new Date().toISOString() };
}

export async function messageRows(tx: TenantTx, tenantId: string, rows: Awaited<ReturnType<TenantTx['clientMessage']['findMany']>>, clientName: string): Promise<ClientMessageRow[]> {
  const authors = [...new Set(rows.map((r) => r.authorUserId).filter((v): v is string => !!v))];
  const users = authors.length ? await tx.user.findMany({ where: { id: { in: authors } }, select: { id: true, name: true } }) : [];
  const docIds = [...new Set(rows.map((r) => r.documentId).filter((v): v is string => !!v))];
  const docs = docIds.length ? await tx.orgDocument.findMany({ where: { tenantId, id: { in: docIds } }, select: { id: true, title: true } }) : [];
  return rows.map((r) => ({
    id: r.id,
    fromClient: r.fromClient,
    author: r.fromClient ? clientName : (users.find((u) => u.id === r.authorUserId)?.name ?? ''),
    body: r.body,
    document: r.documentId ? (docs.find((d) => d.id === r.documentId) ?? null) : null,
    file: r.fileName ? { name: r.fileName, type: r.fileType ?? 'application/octet-stream', size: r.fileSize ?? 0 } : null,
    readAt: r.readAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
  }));
}

export type { Prisma };
