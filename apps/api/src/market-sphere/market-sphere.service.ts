import { BadRequestException, Injectable } from '@nestjs/common';
import type { TenantTx } from '@dealflow/database';
import {
  MS_AUDIENCE_MAX,
  MS_EXPORT_DEFAULT,
  MS_UNCLASSIFIED,
  type MsAudience,
  type MsContactRow,
  type MsContactsQuery,
  type MsContactsResponse,
  type MsExportColumn,
  type MsExportQuery,
  type MsFilter,
  type MsGroupBy,
  type MsGroupRow,
  type MsGroupsResponse,
  type MsOverview,
  type MsSegmentInput,
  type MsSegmentKind,
  type MsSegmentRow,
  type MsSegmentUpdate,
  type MsSkipReason,
  msSegmentFilterSchema,
} from '@dealflow/types';
import { Workbook } from 'exceljs';
import PDFDocument from 'pdfkit';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../common/auth-context';
import { PrismaService } from '../common/prisma.service';
import { latin1 } from '../commercial/pdf-text';
import { notFound } from '../crm/crm-helpers';
import { csvCell } from '../crm/csv';
import { MAX_EXPORT_ROWS } from '../crm/import-export.service';
import { personRefs, visibility } from '../crm/visibility';
import { MasterDataService } from '../master-data/master-data.service';
import { applyFilter, buildIndex, eligibilityOf, type MarketIndex, type Person, signature, skipsOf } from './market-index';

type Ctx = { tx: TenantTx; index: MarketIndex };
type Segment = { id: string; name: string; description: string | null; kind: string; filters: unknown; contactIds: string[]; contacts: number; eligible: number; refreshedAt: Date; createdById: string | null; archivedAt: Date | null; createdAt: Date; updatedAt: Date };

const CACHE_MS = 10 * 60_000;
const SORT_KEYS: Record<MsContactsQuery['sort'], (p: Person) => string | number> = {
  name: (p) => p.name.toLowerCase(),
  company: (p) => (p.companyName ?? '￿').toLowerCase(),
  industry: (p) => p.industries[0]!.toLowerCase(),
  department: (p) => p.department.toLowerCase(),
  title: (p) => p.title.toLowerCase(),
  updated: (p) => p.updatedAt.getTime(),
  created: (p) => p.createdAt.getTime(),
};

const COLUMN_LABELS: Record<MsExportColumn, string> = {
  name: 'Employee name',
  company: 'Company',
  industry: 'Industry',
  department: 'Department',
  title: 'Job title',
  jobTitle: 'Job title as typed',
  email: 'Email',
  phone: 'Phone',
  country: 'Country',
  state: 'State',
  city: 'City',
  website: 'Company website',
  owner: 'Contact owner',
  status: 'Contact status',
  emailStatus: 'Email status',
  eligibility: 'Campaign eligibility',
  remarks: 'Remarks',
  updatedAt: 'Last updated',
};
const SKIP_LABELS: Record<MsSkipReason, string> = { missing: 'No email', invalid: 'Invalid email', suppressed: 'Suppressed', opted_out: 'Opted out', duplicate: 'Duplicate' };

/**
 * MarketSphere (ADR 0136): Industry → Department → Job title → contacts over the CRM's own records, with exports,
 * saved segments and the hand-off to Campaigns. Read access follows contacts:read and the caller's record scope;
 * exports need data:export too and are audited. It never sends email.
 */
@Injectable()
export class MarketSphereService {
  private readonly cache = new Map<string, { sig: string; at: number; index: MarketIndex }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly masterData: MasterDataService,
  ) {}

  private async withIndex<T>(auth: AuthContext, fn: (ctx: Ctx) => Promise<T>): Promise<T> {
    return this.prisma.run(auth, async (tx) => {
      await this.masterData.ensureSeed(tx, auth.tenantId);
      const v = await visibility(tx, auth);
      const sig = await signature(tx, auth.tenantId, v);
      const key = `${auth.tenantId}|${auth.userId}`;
      let hit = this.cache.get(key);
      if (!hit || hit.sig !== sig || Date.now() - hit.at > CACHE_MS) {
        hit = { sig, at: Date.now(), index: await buildIndex(tx, auth.tenantId, v) };
        this.cache.set(key, hit);
        if (this.cache.size > 500) this.cache.delete(this.cache.keys().next().value!);
      }
      return fn({ tx, index: hit.index });
    });
  }

  /** The people a filter gives, with a saved segment applied (a live one adds its filter; a snapshot its people). */
  private async select(ctx: Ctx, auth: AuthContext, f: MsFilter): Promise<Person[]> {
    if (!f.segmentId) return applyFilter(ctx.index.people, f);
    const s = await ctx.tx.marketSegment.findFirst({ where: { id: f.segmentId, tenantId: auth.tenantId } });
    if (!s) throw notFound('Segment');
    if (s.kind === 'SNAPSHOT') return applyFilter(ctx.index.people, f, { ids: new Set(s.contactIds) });
    return applyFilter(ctx.index.people, f, { also: msSegmentFilterSchema.parse(s.filters ?? {}) });
  }

  overview(auth: AuthContext): Promise<MsOverview> {
    return this.withIndex(auth, async (ctx) => {
      const people = ctx.index.people;
      const skips = skipsOf(people);
      const e = eligibilityOf(people, skips);
      const groups = (by: MsGroupBy) => groupRows(people, by, skips);
      const industries = groups('industry');
      const departments = groups('department');
      const titles = groups('title');
      const now = new Date();
      const growth = Array.from({ length: 12 }, (_, i) => {
        const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11 + i, 1));
        return { month: d.toISOString().slice(0, 7), contacts: 0 };
      });
      const slot = new Map(growth.map((g, i) => [g.month, i]));
      for (const p of people) {
        const i = slot.get(p.createdAt.toISOString().slice(0, 7));
        if (i !== undefined) growth[i]!.contacts++;
      }
      const recent = [...people].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, 8);
      const segments = await ctx.tx.marketSegment.count({ where: { tenantId: auth.tenantId, archivedAt: null } });
      const valid = people.filter((p) => p.email && (p.emailStatus ?? '').toLowerCase() === 'valid').length;
      const companiesWithPeople = new Set(people.map((p) => p.companyId).filter(Boolean)).size;
      return {
        cards: {
          industries: industries.filter((r) => r.name !== MS_UNCLASSIFIED).length,
          companies: Math.max(companiesWithPeople, ctx.index.companyCount),
          departments: departments.filter((r) => r.name !== MS_UNCLASSIFIED).length,
          titles: titles.filter((r) => r.name !== MS_UNCLASSIFIED).length,
          contacts: people.length,
          validEmails: valid,
          missingEmails: e.missing,
          withEmail: e.withEmail,
          segments,
          eligible: e.eligible,
        },
        industries,
        departments: departments.slice(0, 30),
        titles: titles.slice(0, 30),
        companies: groups('company').slice(0, 30),
        growth,
        recent: await this.rows(ctx.tx, auth, recent, skips),
        unclassified: {
          industry: people.filter((p) => p.industries[0] === MS_UNCLASSIFIED).length,
          department: people.filter((p) => p.department === MS_UNCLASSIFIED).length,
          title: people.filter((p) => p.title === MS_UNCLASSIFIED).length,
        },
      };
    });
  }

  groups(auth: AuthContext, by: MsGroupBy, f: MsFilter): Promise<MsGroupsResponse> {
    return this.withIndex(auth, async (ctx) => {
      const people = await this.select(ctx, auth, f);
      const skips = skipsOf(people);
      return { by, rows: groupRows(people, by, skips), summary: { ...eligibilityOf(people, skips), companies: new Set(people.map((p) => p.companyId).filter(Boolean)).size } };
    });
  }

  contacts(auth: AuthContext, q: MsContactsQuery): Promise<MsContactsResponse> {
    return this.withIndex(auth, async (ctx) => {
      const people = await this.select(ctx, auth, q);
      const skips = skipsOf(people);
      const key = SORT_KEYS[q.sort];
      const sign = q.dir === 'desc' ? -1 : 1;
      const sorted = [...people].sort((a, b) => {
        const x = key(a);
        const y = key(b);
        return (x < y ? -1 : x > y ? 1 : a.name.localeCompare(b.name)) * sign;
      });
      const page = sorted.slice((q.page - 1) * q.pageSize, q.page * q.pageSize);
      return { rows: await this.rows(ctx.tx, auth, page, skips), total: people.length, page: q.page, pageSize: q.pageSize, summary: eligibilityOf(people, skips) };
    });
  }

  /** The people a campaign made from this filter would get: eligible ones only, each address once, checked here. */
  audience(auth: AuthContext, f: MsFilter): Promise<MsAudience> {
    return this.withIndex(auth, async (ctx) => {
      const people = await this.select(ctx, auth, f);
      const skips = skipsOf(people);
      const ids = people.filter((p) => skips.get(p.id) === null).map((p) => p.id);
      return { ...eligibilityOf(people, skips), eligibleIds: ids.slice(0, MS_AUDIENCE_MAX), capped: ids.length > MS_AUDIENCE_MAX };
    });
  }

  async export(auth: AuthContext, q: MsExportQuery, meta: RequestMeta): Promise<{ body: Buffer | string; contentType: string; fileName: string; count: number }> {
    const columns = q.columns?.length ? q.columns : MS_EXPORT_DEFAULT;
    const { rows, count } = await this.withIndex(auth, async (ctx) => {
      let people = await this.select(ctx, auth, q);
      const skips = skipsOf(people);
      if (q.eligibleOnly) people = people.filter((p) => skips.get(p.id) === null);
      if (people.length > MAX_EXPORT_ROWS) throw new BadRequestException({ code: 'EXPORT_TOO_LARGE', message: `Exports are limited to ${MAX_EXPORT_ROWS.toLocaleString('en')} rows. Narrow the filter.` });
      const sorted = [...people].sort((a, b) => a.industries[0]!.localeCompare(b.industries[0]!) || a.department.localeCompare(b.department) || a.title.localeCompare(b.title) || a.name.localeCompare(b.name));
      const rows = await this.rows(ctx.tx, auth, sorted, skips);
      await this.audit.record(ctx.tx, {
        tenantId: auth.tenantId,
        actorUserId: auth.userId,
        action: 'market_sphere.exported',
        entityType: 'market_sphere',
        entityId: q.segmentId ?? undefined,
        metadata: { format: q.format, rows: rows.length, columns, filters: describeFilter(q) },
        meta,
      });
      return { rows, count: rows.length };
    });
    const header = columns.map((c) => COLUMN_LABELS[c]);
    const cells = rows.map((r) => columns.map((c) => cellOf(r, c)));
    const stamp = new Date().toISOString().slice(0, 10);
    if (q.format === 'csv') {
      const body = '﻿' + [header, ...cells].map((line) => line.map((v) => csvCell(v)).join(',')).join('\r\n');
      return { body, contentType: 'text/csv; charset=utf-8', fileName: `marketsphere-${stamp}.csv`, count };
    }
    if (q.format === 'xlsx') {
      const wb = new Workbook();
      const ws = wb.addWorksheet('Contacts', { views: [{ state: 'frozen', ySplit: 1 }] });
      ws.addRow(header).font = { bold: true };
      for (const c of cells) ws.addRow(c);
      ws.columns.forEach((col, i) => (col.width = Math.min(48, Math.max(12, header[i]!.length + 2, ...cells.slice(0, 500).map((r) => String(r[i] ?? '').length + 2)))));
      ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: header.length } };
      const summary = wb.addWorksheet('Filter');
      summary.addRow(['Exported', new Date().toISOString()]);
      summary.addRow(['People', count]);
      for (const [k, v] of Object.entries(describeFilter(q))) summary.addRow([k, v]);
      return { body: Buffer.from(await wb.xlsx.writeBuffer()), contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', fileName: `marketsphere-${stamp}.xlsx`, count };
    }
    return { body: await tablePdf('MarketSphere contacts', describeFilter(q), header, cells), contentType: 'application/pdf', fileName: `marketsphere-${stamp}.pdf`, count };
  }

  // ─── Saved segments ───

  segments(auth: AuthContext, archived: boolean): Promise<MsSegmentRow[]> {
    return this.withIndex(auth, async (ctx) => {
      const rows = (await ctx.tx.marketSegment.findMany({ where: { tenantId: auth.tenantId, archivedAt: archived ? { not: null } : null }, orderBy: { updatedAt: 'desc' } })) as Segment[];
      const people = await personRefs(ctx.tx, auth.tenantId, rows.map((r) => r.createdById));
      return rows.map((s) => {
        // Live segments are counted now; snapshots show their people as they are now (deleted ones drop out).
        const filters = msSegmentFilterSchema.parse(s.filters ?? {});
        const members = s.kind === 'SNAPSHOT' ? applyFilter(ctx.index.people, {}, { ids: new Set(s.contactIds) }) : applyFilter(ctx.index.people, filters);
        const e = eligibilityOf(members);
        const by = s.createdById ? people.get(s.createdById) : undefined;
        return {
          id: s.id,
          name: s.name,
          description: s.description,
          kind: s.kind as MsSegmentKind,
          filters,
          contacts: e.total,
          eligible: e.eligible,
          createdBy: by ? { id: by.id, name: by.name } : null,
          createdAt: s.createdAt.toISOString(),
          updatedAt: s.updatedAt.toISOString(),
          refreshedAt: (s.kind === 'SNAPSHOT' ? s.refreshedAt : new Date()).toISOString(),
          archived: !!s.archivedAt,
        };
      });
    });
  }

  createSegment(auth: AuthContext, input: MsSegmentInput, meta: RequestMeta): Promise<{ id: string }> {
    return this.withIndex(auth, async (ctx) => {
      const members = applyFilter(ctx.index.people, input.filters);
      const e = eligibilityOf(members);
      const row = await ctx.tx.marketSegment.create({
        data: {
          tenantId: auth.tenantId,
          name: input.name,
          description: input.description ?? null,
          kind: input.kind,
          filters: input.filters as object,
          contactIds: input.kind === 'SNAPSHOT' ? members.map((p) => p.id) : [],
          contacts: e.total,
          eligible: e.eligible,
          createdById: auth.userId,
          updatedById: auth.userId,
        },
      });
      await this.audit.record(ctx.tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'market_segment.created', entityType: 'market_segment', entityId: row.id, metadata: { name: row.name, kind: row.kind, contacts: e.total }, meta });
      return { id: row.id };
    });
  }

  updateSegment(auth: AuthContext, id: string, input: MsSegmentUpdate, meta: RequestMeta): Promise<{ id: string }> {
    return this.withIndex(auth, async (ctx) => {
      const before = await ctx.tx.marketSegment.findFirst({ where: { id, tenantId: auth.tenantId } });
      if (!before) throw notFound('Segment');
      const kind = input.kind ?? before.kind;
      const filters = input.filters ?? msSegmentFilterSchema.parse(before.filters ?? {});
      const retake = kind === 'SNAPSHOT' && (input.refresh || input.filters !== undefined || before.kind !== 'SNAPSHOT');
      const members = retake || kind === 'LIVE' ? applyFilter(ctx.index.people, filters) : null;
      const e = members ? eligibilityOf(members) : null;
      await ctx.tx.marketSegment.update({
        where: { id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          kind,
          filters: filters as object,
          ...(retake ? { contactIds: members!.map((p) => p.id), refreshedAt: new Date() } : kind === 'LIVE' ? { contactIds: [] } : {}),
          ...(e ? { contacts: e.total, eligible: e.eligible } : {}),
          ...(input.archived !== undefined ? { archivedAt: input.archived ? new Date() : null } : {}),
          updatedById: auth.userId,
        },
      });
      const action = input.archived === true ? 'market_segment.archived' : input.archived === false ? 'market_segment.restored' : input.refresh ? 'market_segment.refreshed' : 'market_segment.updated';
      await this.audit.record(ctx.tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action, entityType: 'market_segment', entityId: id, metadata: { name: input.name ?? before.name }, meta });
      return { id };
    });
  }

  duplicateSegment(auth: AuthContext, id: string, meta: RequestMeta): Promise<{ id: string }> {
    return this.prisma.run(auth, async (tx) => {
      const s = await tx.marketSegment.findFirst({ where: { id, tenantId: auth.tenantId } });
      if (!s) throw notFound('Segment');
      const row = await tx.marketSegment.create({
        data: { tenantId: auth.tenantId, name: `${s.name} (copy)`.slice(0, 120), description: s.description, kind: s.kind, filters: s.filters as object, contactIds: s.contactIds, contacts: s.contacts, eligible: s.eligible, refreshedAt: s.refreshedAt, createdById: auth.userId, updatedById: auth.userId },
      });
      await this.audit.record(tx, { tenantId: auth.tenantId, actorUserId: auth.userId, action: 'market_segment.created', entityType: 'market_segment', entityId: row.id, metadata: { name: row.name, copiedFrom: id }, meta });
      return { id: row.id };
    });
  }

  private async rows(tx: TenantTx, auth: AuthContext, people: Person[], skips: Map<string, MsSkipReason | null>): Promise<MsContactRow[]> {
    const owners = await personRefs(tx, auth.tenantId, people.map((p) => p.ownerId));
    const statusIds = [...new Set(people.map((p) => p.statusId).filter((s): s is string => !!s))];
    const statuses = statusIds.length ? await tx.crmStatus.findMany({ where: { tenantId: auth.tenantId, id: { in: statusIds } }, select: { id: true, name: true, color: true } }) : [];
    const status = new Map(statuses.map((s) => [s.id, s]));
    return people.map((p) => {
      const owner = p.ownerId ? owners.get(p.ownerId) : undefined;
      const show = p.details;
      return {
        id: p.id,
        ref: p.id.slice(0, 8).toUpperCase(),
        name: p.name,
        jobTitle: p.jobTitle,
        title: p.title,
        department: p.department,
        industries: p.industries,
        company: p.companyId ? { id: p.companyId, name: p.companyName ?? '', website: p.website } : null,
        email: show ? p.email : null,
        phone: show ? p.phone : null,
        emails: show ? p.emails : [],
        phones: show ? p.phones : [],
        country: p.country,
        state: p.state,
        city: p.city,
        owner: owner ? { id: owner.id, name: owner.name } : null,
        status: p.statusId ? (status.get(p.statusId) ?? null) : null,
        emailStatus: p.emailStatus,
        skip: skips.get(p.id) ?? null,
        remarks: show ? p.remarks : null,
        updatedAt: p.updatedAt.toISOString(),
        createdAt: p.createdAt.toISOString(),
      };
    });
  }
}

/** Counts per value of one level; a person in two industries counts in both (the summary counts them once). */
export function groupRows(people: Person[], by: MsGroupBy, skips: Map<string, MsSkipReason | null>): MsGroupRow[] {
  type Acc = { name: string; listed: boolean; companyId?: string; contacts: number; companies: Set<string>; departments: Set<string>; titles: Set<string>; withEmail: number; eligible: number };
  const acc = new Map<string, Acc>();
  const add = (key: string, name: string, listed: boolean, p: Person, companyId?: string) => {
    let a = acc.get(key);
    if (!a) acc.set(key, (a = { name, listed, companyId, contacts: 0, companies: new Set(), departments: new Set(), titles: new Set(), withEmail: 0, eligible: 0 }));
    a.contacts++;
    if (p.companyId) a.companies.add(p.companyId);
    if (p.department !== MS_UNCLASSIFIED) a.departments.add(p.department);
    if (p.title !== MS_UNCLASSIFIED) a.titles.add(p.title);
    if (p.email) a.withEmail++;
    if (skips.get(p.id) === null) a.eligible++;
  };
  for (const p of people) {
    if (by === 'industry') for (const i of p.industries) add(i.toLowerCase(), i, i !== MS_UNCLASSIFIED, p);
    else if (by === 'department') add(p.department.toLowerCase(), p.department, p.departmentListed, p);
    else if (by === 'title') add(p.title.toLowerCase(), p.title, p.titleListed, p);
    else add(p.companyId ?? '', p.companyName ?? MS_UNCLASSIFIED, !!p.companyId, p, p.companyId ?? undefined);
  }
  return [...acc.values()]
    .map((a) => ({ name: a.name, listed: a.listed, ...(a.companyId ? { companyId: a.companyId } : {}), contacts: a.contacts, companies: a.companies.size, departments: a.departments.size, titles: a.titles.size, withEmail: a.withEmail, eligible: a.eligible }))
    .sort((x, y) => Number(x.name === MS_UNCLASSIFIED) - Number(y.name === MS_UNCLASSIFIED) || y.contacts - x.contacts || x.name.localeCompare(y.name));
}

function cellOf(r: MsContactRow, c: MsExportColumn): string {
  switch (c) {
    case 'name': return r.name;
    case 'company': return r.company?.name ?? '';
    case 'industry': return r.industries.join('; ');
    case 'department': return r.department;
    case 'title': return r.title;
    case 'jobTitle': return r.jobTitle ?? '';
    case 'email': return r.emails.join('; ');
    case 'phone': return r.phones.join('; ');
    case 'country': return r.country ?? '';
    case 'state': return r.state ?? '';
    case 'city': return r.city ?? '';
    case 'website': return r.company?.website ?? '';
    case 'owner': return r.owner?.name ?? '';
    case 'status': return r.status?.name ?? '';
    case 'emailStatus': return r.emailStatus ?? '';
    case 'eligibility': return r.skip ? SKIP_LABELS[r.skip] : 'Eligible';
    case 'remarks': return r.remarks ?? '';
    case 'updatedAt': return r.updatedAt.slice(0, 10);
  }
}

/** The filter in words, for the export's own record and its "Filter" sheet. */
function describeFilter(f: MsFilter): Record<string, string> {
  const out: Record<string, string> = {};
  const put = (k: string, v?: string[] | string) => {
    if (Array.isArray(v) ? v.length : v) out[k] = Array.isArray(v) ? v.join(' OR ') : v!;
  };
  put('Industries', f.industries);
  put('Departments', f.departments);
  put('Job titles', f.titles);
  put('Companies', f.companyIds?.length ? `${f.companyIds.length} chosen` : undefined);
  put('Countries', f.countries);
  put('States', f.states);
  put('Cities', f.cities);
  put('Email', f.email && f.email !== 'any' ? f.email : undefined);
  put('Eligibility', f.eligibility && f.eligibility !== 'any' ? f.eligibility : undefined);
  put('Search', f.q);
  put('Created from', f.from);
  put('Created to', f.to);
  put('Selected people', f.contactIds?.length ? String(f.contactIds.length) : undefined);
  put('Segment', f.segmentId);
  return out;
}

/** A plain landscape table, repeated header on each page; Latin text (others print as ?), as the other list PDFs. */
function tablePdf(title: string, filter: Record<string, string>, header: string[], rows: string[][]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 28 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    const width = doc.page.width - 56;
    const colW = width / header.length;
    doc.font('Helvetica-Bold').fontSize(14).text(latin1(title));
    doc.font('Helvetica').fontSize(8).fillColor('#555').text(latin1([`${rows.length} people`, ...Object.entries(filter).map(([k, v]) => `${k}: ${v}`)].join('  ·  ')));
    doc.moveDown(0.5);
    const drawRow = (cells: string[], bold: boolean) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(7).fillColor('#111');
      const heights = cells.map((c) => doc.heightOfString(latin1(c || ''), { width: colW - 4 }));
      const h = Math.min(60, Math.max(10, ...heights)) + 4;
      if (doc.y + h > doc.page.height - 28) {
        doc.addPage();
        if (!bold) drawRow(header, true);
      }
      const y = doc.y;
      if (bold) doc.rect(28, y - 1, width, h).fill('#eef2f7').fillColor('#111');
      cells.forEach((c, i) => doc.text(latin1(c || ''), 28 + i * colW + 2, y + 1, { width: colW - 4, height: h - 2, ellipsis: true }));
      doc.x = 28;
      doc.y = y + h;
      doc.moveTo(28, doc.y - 1).lineTo(28 + width, doc.y - 1).strokeColor('#dde3ea').lineWidth(0.5).stroke();
    };
    drawRow(header, true);
    for (const r of rows) drawRow(r, false);
    doc.end();
  });
}
