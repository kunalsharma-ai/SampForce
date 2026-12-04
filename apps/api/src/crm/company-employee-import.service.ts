import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { contactMatchKeys, type TenantTx } from '@dealflow/database';
import {
  type CompanyEmployeeImportColumn,
  type CompanyEmployeeImportRequest,
  type CompanyEmployeeImportResult,
  type ContactInput,
  contactInputSchema,
  contactUpdateSchema,
  countryCodeFrom,
  type CustomFieldDef,
  headingKey,
  IMPORT_FIELD_ALIASES,
  type ImportTarget,
  suggestMapping,
} from '@dealflow/types';
import { AuditService } from '../audit/audit.service';
import type { AuthContext, RequestMeta } from '../common/auth-context';
import { PrismaService } from '../common/prisma.service';
import { localize, tr } from '../common/request-language';
import { notFound } from './crm-helpers';
import { ContactsService } from './contacts.service';
import { CustomFieldsService } from './custom-fields.service';
import { parseCsv } from './csv';
import { MAX_IMPORT_ROWS } from './import.service';
import { canSeeDetails, companyScope, contactScope, visibility } from './visibility';

/**
 * One company's employees from a spreadsheet (ADR 0108), from the Employees / POCs section of the company page.
 *
 * The columns of the section's own export (and of its template) are read back exactly, so a file can go out, be
 * edited in Excel and come back. Other headings ("Employee name", "Mobile", "Job title") are matched by name like the
 * smart import (ADR 0066); columns nothing matches are left out and listed, never turned into new fields.
 *
 * A row is the same person as a saved employee when its SampForce employee ID, email, phone or LinkedIn matches.
 * With `update` the filled cells change that employee and blank cells leave saved values alone; with `skip` the
 * employee is left as it is. A person saved at another company is never moved; one saved without a company joins
 * this one. Everything is checked first, and a dry run stops there.
 */

/** Employee fields a column can be read into. `countryCode` and `country` both end in the country. */
type Field =
  | 'id'
  | 'fullName'
  | 'firstName'
  | 'lastName'
  | 'jobTitle'
  | 'department'
  | 'status'
  | 'email'
  | 'emails'
  | 'phone'
  | 'phones'
  | 'linkedinUrl'
  | 'countryCode'
  | 'country'
  | 'state'
  | 'city'
  | 'timezone'
  | 'remarks'
  | 'nextFollowUpAt'
  | 'marketingConsent';

/** The employee export's headings (company-export.service.ts) and the field each one is read back into. */
const EXPORT_HEADINGS: Record<string, Field> = {
  'Full name': 'fullName',
  'First name': 'firstName',
  'Last name': 'lastName',
  Designation: 'jobTitle',
  Department: 'department',
  Status: 'status',
  Email: 'email',
  'All emails': 'emails',
  Phone: 'phone',
  'All phones': 'phones',
  LinkedIn: 'linkedinUrl',
  'Country code': 'countryCode',
  Country: 'country',
  'State or region': 'state',
  City: 'city',
  'Time zone': 'timezone',
  Remarks: 'remarks',
  'Next follow-up': 'nextFollowUpAt',
  'Marketing consent': 'marketingConsent',
  'SampForce employee ID': 'id',
};
/** Export columns that describe the record rather than the person: read-only, never imported. */
const EXPORT_ONLY = ['Company number', 'Company name', 'Email check', 'Owner', 'Created by', 'Created at', 'Updated at', 'Details hidden', 'SampForce company ID'];
/** Headings of other spreadsheets that must not be read as a field of the person ("Company" is not their name). */
const NEVER = [...EXPORT_ONLY, ...IMPORT_FIELD_ALIASES.companyName!, 'company website', 'website', 'industry', 'company email', 'company phone'];
/** Fields that other spreadsheets' headings may match by name. */
const MATCHABLE: Field[] = ['fullName', 'firstName', 'lastName', 'jobTitle', 'department', 'email', 'phone', 'linkedinUrl', 'country', 'state', 'city', 'timezone', 'remarks'];

const CONSENT: Record<string, ContactInput['marketingConsent']> = {
  opted_in: 'OPTED_IN', optedin: 'OPTED_IN', opted_out: 'OPTED_OUT', optedout: 'OPTED_OUT', unknown: 'UNKNOWN',
  yes: 'OPTED_IN', y: 'OPTED_IN', true: 'OPTED_IN', no: 'OPTED_OUT', n: 'OPTED_OUT', false: 'OPTED_OUT',
};

interface Column {
  index: number;
  heading: string;
  /** A built-in field, or `cf:<key>` for a custom field. */
  target: Field | `cf:${string}`;
}

interface Saved {
  id: string;
  companyId: string | null;
  ownerId: string | null;
  matchKeys: string[];
  firstName: string;
  lastName: string | null;
  record: Record<string, unknown>;
  customFields: Record<string, unknown>;
  visible: boolean;
}

type Plan =
  | { kind: 'create'; row: number; input: ContactInput }
  | { kind: 'update'; row: number; id: string; input: Partial<ContactInput> };

const SAVED_SELECT = {
  id: true, companyId: true, ownerId: true, matchKeys: true, firstName: true, lastName: true, email: true, phone: true, emails: true, phones: true,
  jobTitle: true, department: true, statusId: true, linkedinUrl: true, country: true, state: true, city: true, timezone: true, remarks: true,
  nextFollowUpAt: true, marketingConsent: true, customFields: true,
} as const;

@Injectable()
export class CompanyEmployeeImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly fields: CustomFieldsService,
    private readonly contacts: ContactsService,
  ) {}

  async import(auth: AuthContext, companyId: string, req: CompanyEmployeeImportRequest, meta: RequestMeta): Promise<CompanyEmployeeImportResult> {
    // Blank lines are kept while reading so row numbers match the spreadsheet's line numbers.
    const all = parseCsv(req.csv, { keepBlankRows: true });
    let skippedTop = 0;
    while (all.length && all[0]!.every((c) => c.trim() === '')) {
      all.shift();
      skippedTop++;
    }
    const header = all.shift()?.map((h) => h.trim()) ?? [];
    if (header.length === 0 || header.every((h) => !h)) throw invalid('csv', 'The file has no header row.');
    const rows = all.map((cells, i) => ({ cells, row: i + 2 + skippedTop })).filter((r) => r.cells.some((c) => c.trim() !== ''));
    if (rows.length > MAX_IMPORT_ROWS) throw invalid('csv', `Import at most ${MAX_IMPORT_ROWS.toLocaleString('en-US')} rows at a time.`);

    return this.prisma.run(
      auth,
      async (tx) => {
        const v = await visibility(tx, auth);
        const company = await tx.company.findFirst({ where: { id: companyId, tenantId: auth.tenantId, deletedAt: null, ...companyScope(v) }, select: { id: true, name: true, ownerId: true } });
        if (!company) throw notFound('Company');
        if (!canSeeDetails(v, company.ownerId)) {
          throw new ForbiddenException({ code: 'DETAILS_HIDDEN', message: 'Your role cannot see or change the details of this company.', details: [{ path: 'companyId', message: 'Your role cannot see or change the details of this company.' }] });
        }

        const access = await this.fields.accessFor(tx, auth, 'CONTACT');
        const defs = access.defs.filter((d) => d.access.view && d.access.edit && d.type !== 'FORMULA' && d.type !== 'FILE');
        const columns = resolveColumns(header, defs);
        if (!columns.some((c) => c.target === 'firstName' || c.target === 'fullName')) {
          throw invalid('csv', 'The file needs a First name or Full name column. Download the template to see the columns.');
        }
        const result: CompanyEmployeeImportResult = {
          dryRun: req.dryRun,
          totalRows: rows.length,
          created: 0,
          updated: 0,
          unchanged: 0,
          skipped: [],
          errors: [],
          columns: header.filter(Boolean).map((heading): CompanyEmployeeImportColumn => ({ heading, field: columns.find((c) => c.heading === heading)?.target ?? null })),
        };

        const statuses = await tx.crmStatus.findMany({ where: { tenantId: auth.tenantId, kind: 'EMPLOYEE', archivedAt: null }, select: { id: true, name: true } });
        const statusByName = new Map(statuses.map((s) => [s.name.trim().toLowerCase(), s.id]));

        // Read and check every row before anything is saved.
        const read = rows.map(({ cells, row }) => ({ row, ...readRow(cells, columns, statusByName, statuses.map((s) => s.name)) }));

        // Saved people the rows may be: this company's employees, and anyone else with the same email, phone or LinkedIn.
        const keyed = read.map((r) => ({ ...r, keys: rowKeys(r.input) }));
        const toSaved = (c: SavedRecord, visible: boolean): Saved => ({
          id: c.id, companyId: c.companyId, ownerId: c.ownerId, matchKeys: c.matchKeys, firstName: c.firstName, lastName: c.lastName,
          record: c as unknown as Record<string, unknown>, customFields: (c.customFields ?? {}) as Record<string, unknown>, visible,
        });
        const visibleIds = new Set(
          (await tx.contact.findMany({ where: { tenantId: auth.tenantId, deletedAt: null, companyId, ...contactScope(v) }, select: { id: true, ownerId: true } }))
            .filter((c) => canSeeDetails(v, c.ownerId))
            .map((c) => c.id),
        );
        const own = (await tx.contact.findMany({ where: { tenantId: auth.tenantId, deletedAt: null, companyId }, select: SAVED_SELECT })).map((c) => toSaved(c, visibleIds.has(c.id)));
        const ownById = new Map(own.map((c) => [c.id, c]));
        const ownByKey = new Map<string, Saved>();
        own.forEach((c) => c.matchKeys.forEach((k) => !ownByKey.has(k) && ownByKey.set(k, c)));
        const otherKeys = [...new Set(keyed.flatMap((r) => r.keys).filter((k) => !ownByKey.has(k)))];
        const elsewhere = new Map<string, Saved & { companyName: string | null }>();
        for (const part of slices(otherKeys)) {
          const found = await tx.contact.findMany({
            where: { tenantId: auth.tenantId, deletedAt: null, matchKeys: { hasSome: part }, NOT: { companyId } },
            select: { ...SAVED_SELECT, company: { select: { name: true } } },
          });
          const scoped = new Set((await tx.contact.findMany({ where: { id: { in: found.map((f) => f.id) }, ...contactScope(v) }, select: { id: true } })).map((c) => c.id));
          for (const c of found) {
            const saved = { ...toSaved(c, scoped.has(c.id) && canSeeDetails(v, c.ownerId)), companyName: c.company?.name ?? null };
            c.matchKeys.forEach((k) => !elsewhere.has(k) && elsewhere.set(k, saved));
          }
        }

        const plans: Plan[] = [];
        const seenKey = new Map<string, number>();
        const seenId = new Map<string, number>();
        for (const r of keyed) {
          if (r.problems.length) {
            result.errors.push({ row: r.row, message: r.problems.join('; ') });
            continue;
          }
          const byId = r.id ? ownById.get(r.id) : undefined;
          const target: (Saved & { companyName?: string | null }) | undefined = byId ?? r.keys.map((k) => ownByKey.get(k)).find(Boolean) ?? r.keys.map((k) => elsewhere.get(k)).find(Boolean);

          // The same person twice in the file: the first row counts.
          const earlier = (target && seenId.get(target.id)) ?? r.keys.map((k) => seenKey.get(k)).find((n) => n !== undefined);
          if (earlier !== undefined) {
            result.skipped.push({ row: r.row, message: tr('Same person as row {row}.', { row: earlier }) });
            continue;
          }
          r.keys.forEach((k) => seenKey.set(k, r.row));
          if (target) seenId.set(target.id, r.row);

          if (target && target.companyId && target.companyId !== companyId) {
            result.skipped.push({ row: r.row, message: tr('Already saved as {name} at {company}. Move them from their own page.', { name: fullName(target), company: target.companyName ?? '' }) });
            continue;
          }
          // An email, phone or LinkedIn profile belongs to one employee (ADR 0118): a row giving this person another
          // employee's detail is left out rather than saved twice.
          const clash = r.keys.map((k) => ownByKey.get(k) ?? elsewhere.get(k)).find((c) => c && c.id !== target?.id);
          if (clash) {
            const at = (clash as { companyName?: string | null }).companyName ?? null;
            result.skipped.push({
              row: r.row,
              message: at
                ? tr('This row’s email, phone or LinkedIn is already saved for {name} at {company}.', { name: fullName(clash), company: at })
                : tr('This row’s email, phone or LinkedIn is already saved for {name}.', { name: fullName(clash) }),
            });
            continue;
          }
          if (target && req.duplicates === 'skip') {
            result.skipped.push({ row: r.row, message: tr('Already saved as {name}; left as it is.', { name: fullName(target) }) });
            continue;
          }
          if (target && !target.visible) {
            result.errors.push({ row: r.row, message: tr('Your role cannot see or change the details of {name}.', { name: fullName(target) }) });
            continue;
          }

          if (target) {
            const changes = changedFields(r.input, target);
            const custom = changedCustom(r.custom, target.customFields, defs);
            if (custom) changes.customFields = custom;
            if (target.companyId !== companyId) changes.companyId = companyId;
            if (Object.keys(changes).length === 0) {
              result.unchanged++;
              continue;
            }
            const parsed = contactUpdateSchema.safeParse(changes);
            if (!parsed.success) {
              result.errors.push({ row: r.row, message: issues(parsed.error.issues) });
              continue;
            }
            if (custom) {
              const problem = await this.checkCustom(tx, auth, custom, access, target.customFields);
              if (problem) {
                result.errors.push({ row: r.row, message: problem });
                continue;
              }
            }
            plans.push({ kind: 'update', row: r.row, id: target.id, input: { ...(parsed.data as Partial<ContactInput>), ...(custom ? { customFields: custom } : {}) } });
            result.updated++;
            continue;
          }

          if (!r.input.firstName) {
            result.errors.push({ row: r.row, message: tr('Enter a first name or full name.') });
            continue;
          }
          const parsed = contactInputSchema.safeParse({ ...r.input, companyId });
          if (!parsed.success) {
            result.errors.push({ row: r.row, message: issues(parsed.error.issues) });
            continue;
          }
          const problem = await this.checkCustom(tx, auth, r.custom, access);
          if (problem) {
            result.errors.push({ row: r.row, message: problem });
            continue;
          }
          plans.push({ kind: 'create', row: r.row, input: { ...parsed.data, companyId, customFields: r.custom } as ContactInput });
          result.created++;
        }

        if (req.dryRun) return result;

        for (const p of plans) {
          if (p.kind === 'create') await this.contacts.createIn(tx, auth, p.input, meta);
          else await this.contacts.updateIn(tx, auth, v, p.id, p.input, meta);
        }
        await this.audit.record(tx, {
          tenantId: auth.tenantId, actorUserId: auth.userId, action: 'data.imported', entityType: 'company_employees', entityId: companyId,
          metadata: { totalRows: result.totalRows, created: result.created, updated: result.updated, unchanged: result.unchanged, skipped: result.skipped.length, errors: result.errors.length, duplicates: req.duplicates },
          meta,
        });
        return result;
      },
      { timeoutMs: 300_000 },
    );
  }

  /** Checks custom field values the way saving will, without saving: the problem as a sentence, or null. */
  private async checkCustom(tx: TenantTx, auth: AuthContext, values: Record<string, string>, access: Awaited<ReturnType<CustomFieldsService['accessFor']>>, existing?: Record<string, unknown>): Promise<string | null> {
    if (!Object.keys(values).length && existing) return null;
    try {
      await this.fields.validateFor(tx, auth, 'CONTACT', values, existing, access);
      return null;
    } catch (err) {
      if (err instanceof BadRequestException || err instanceof ForbiddenException) {
        const body = err.getResponse() as { details?: { path: string; message: string }[]; message?: string };
        return body.details?.map((d) => `${d.path}: ${localize(d.message)}`).join('; ') ?? localize(body.message ?? 'Invalid row');
      }
      throw err;
    }
  }
}

type SavedRecord = { id: string; companyId: string | null; ownerId: string | null; matchKeys: string[]; firstName: string; lastName: string | null; customFields: unknown } & Record<string, unknown>;

/** Which field each heading is read into: the export's own headings first, then custom fields by name, then synonyms. */
export function resolveColumns(header: string[], defs: CustomFieldDef[]): Column[] {
  const columns: Column[] = [];
  const used = new Set<string>();
  const open: string[] = [];
  const exact = new Map(Object.entries(EXPORT_HEADINGS).map(([h, f]) => [headingKey(h), f]));
  const never = new Set(NEVER.map(headingKey));
  // Custom field columns are headed with the field's name; the export adds " (2)" when a name repeats a built-in heading.
  const custom = new Map(defs.map((d) => [headingKey(d.label), d.key]));
  header.forEach((heading, index) => {
    if (!heading || header.indexOf(heading) !== index) return;
    const key = headingKey(heading);
    const field = exact.get(key);
    const cf = custom.get(key) ?? custom.get(headingKey(heading.replace(/\s*\(\d+\)$/, '')));
    const target = field && !used.has(field) ? field : cf && !used.has(`cf:${cf}`) && (!field || used.has(field)) ? (`cf:${cf}` as const) : undefined;
    if (target) {
      columns.push({ index, heading, target });
      used.add(target);
    } else if (!never.has(key)) open.push(heading);
  });
  const targets: ImportTarget[] = MATCHABLE.filter((f) => !used.has(f)).map((value) => ({ value, aliases: IMPORT_FIELD_ALIASES[value] }));
  const guessed = suggestMapping(open, targets);
  for (const [heading, target] of Object.entries(guessed)) columns.push({ index: header.indexOf(heading), heading, target: target as Field });
  return columns.sort((a, b) => a.index - b.index);
}

/** One row's cells as employee fields, with what is wrong with them. Blank cells are left out. */
function readRow(cells: string[], columns: Column[], statusByName: Map<string, string>, statusNames: string[]) {
  const input: Partial<ContactInput> = {};
  const custom: Record<string, string> = {};
  const problems: string[] = [];
  const raw: Partial<Record<Field, string>> = {};
  for (const c of columns) {
    // CSV exports put an apostrophe before values that start like a formula ("'+91…"); it is not part of the value.
    const value = (cells[c.index] ?? '').trim().replace(/^'(?=[=+\-@\t\r])/, '');
    if (!value) continue;
    if (c.target.startsWith('cf:')) custom[c.target.slice(3)] = value;
    else raw[c.target as Field] = value;
  }
  const text = (f: 'jobTitle' | 'department' | 'state' | 'city' | 'timezone' | 'remarks' | 'linkedinUrl' | 'lastName') => {
    if (raw[f] !== undefined) input[f] = raw[f];
  };
  if (raw.firstName) input.firstName = raw.firstName;
  text('lastName');
  if (raw.fullName && !input.firstName) {
    const [first, ...rest] = raw.fullName.replace(/\s+/g, ' ').split(' ');
    input.firstName = first;
    if (!input.lastName && rest.length) input.lastName = rest.join(' ');
  }
  (['jobTitle', 'department', 'state', 'city', 'timezone', 'remarks', 'linkedinUrl'] as const).forEach(text);
  if (raw.email) input.email = raw.email.toLowerCase();
  if (raw.phone) input.phone = raw.phone;
  if (raw.emails) input.emails = pointsFrom(raw.emails, input.email ?? undefined, (s) => s.toLowerCase());
  if (raw.phones) input.phones = pointsFrom(raw.phones, input.phone ?? undefined);
  const country = raw.countryCode ?? raw.country;
  if (country) {
    const code = countryCodeFrom(country) ?? (raw.countryCode && raw.country ? countryCodeFrom(raw.country) : null);
    if (code) input.country = code;
    else problems.push(tr('Country: "{value}" is not a country we recognise.', { value: country }));
  }
  if (raw.status) {
    const id = statusByName.get(raw.status.toLowerCase());
    if (id) input.statusId = id;
    else problems.push(tr('Status: "{value}" is not an employee status. Use one of: {list}.', { value: raw.status, list: statusNames.join(', ') }));
  }
  if (raw.nextFollowUpAt) {
    const when = new Date(raw.nextFollowUpAt.replace(/^(\d{4}-\d{2}-\d{2}) (\d)/, '$1T$2'));
    if (Number.isNaN(when.getTime())) problems.push(tr('Next follow-up: "{value}" is not a date.', { value: raw.nextFollowUpAt }));
    else input.nextFollowUpAt = when.toISOString();
  }
  if (raw.marketingConsent) {
    const consent = CONSENT[raw.marketingConsent.toLowerCase().replace(/[\s-]+/g, '_')];
    if (consent) input.marketingConsent = consent;
    else problems.push(tr('Marketing consent: "{value}" is not OPTED_IN, OPTED_OUT or UNKNOWN.', { value: raw.marketingConsent }));
  }
  // Check the shapes now (emails, phones, lengths), so the row's problems are reported together.
  const shape = contactUpdateSchema.safeParse(input);
  if (!shape.success) problems.push(issues(shape.error.issues));
  return { input: shape.success ? (shape.data as Partial<ContactInput>) : input, custom, problems, id: raw.id ?? null };
}

/** "sales@acme.com (Sales); priya@acme.com" → points, the main value marked primary. */
function pointsFrom(text: string, primary: string | undefined, norm: (s: string) => string = (s) => s) {
  const list = text
    .split(/[;\n]/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const m = /^(.*?)\s*\(([^()]{1,60})\)$/.exec(p);
      return { value: norm(m ? m[1]!.trim() : p), label: m ? m[2]!.trim() : null };
    });
  const unique = [...new Map(list.map((p) => [p.value.toLowerCase(), p])).values()];
  const main = primary ?? unique[0]?.value;
  if (primary && !unique.some((p) => p.value.toLowerCase() === primary.toLowerCase())) unique.unshift({ value: primary, label: null });
  return unique.map((p) => ({ ...p, primary: p.value.toLowerCase() === main?.toLowerCase() }));
}

function rowKeys(input: Partial<ContactInput>): string[] {
  return contactMatchKeys({ email: input.email ?? null, phone: input.phone ?? null, linkedinUrl: input.linkedinUrl ?? null, emails: input.emails ?? [], phones: input.phones ?? [] });
}

const fullName = (c: { firstName: string; lastName: string | null }) => [c.firstName, c.lastName].filter(Boolean).join(' ');

/** The filled cells that differ from what is saved. */
function changedFields(input: Partial<ContactInput>, saved: Saved): Partial<ContactInput> & Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const was = saved.record;
  for (const [k, value] of Object.entries(input)) {
    if (value === undefined || k === 'customFields') continue;
    const before = was[k];
    if (k === 'emails' || k === 'phones') {
      const now = (value as { value: string }[]).map((p) => p.value.toLowerCase()).sort();
      const old = (Array.isArray(before) ? (before as { value: string }[]) : []).map((p) => String(p.value).toLowerCase()).sort();
      if (JSON.stringify(now) !== JSON.stringify(old)) out[k] = value;
      continue;
    }
    if (k === 'nextFollowUpAt') {
      const old = before instanceof Date ? before.toISOString() : before ? new Date(String(before)).toISOString() : null;
      if (old !== value) out[k] = value;
      continue;
    }
    if (k === 'phone' && typeof before === 'string' && digits(before) === digits(String(value))) continue;
    if (String(before ?? '') !== String(value)) out[k] = value;
  }
  return out as Partial<ContactInput> & Record<string, unknown>;
}

const digits = (s: string) => s.replace(/\D/g, '');

/** Custom field cells whose value differs from the saved one (compared as text, as the export writes them). */
function changedCustom(values: Record<string, string>, saved: Record<string, unknown>, defs: CustomFieldDef[]): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(values)) {
    const def = defs.find((d) => d.key === key);
    const before = saved[key];
    const old = Array.isArray(before) ? before.join('; ') : before instanceof Date ? before.toISOString() : before === undefined || before === null ? '' : String(before);
    if (def && (old === value || (def.type === 'NUMBER' && Number(old) === Number(value)) || (def.type === 'CHECKBOX' && truthy(old) === truthy(value)))) continue;
    out[key] = value;
  }
  return Object.keys(out).length ? out : null;
}

const truthy = (s: string) => ['true', 'yes', '1', 'y'].includes(s.toLowerCase());

function issues(list: { path: (string | number)[]; message: string }[]): string {
  return list.map((e) => `${e.path.join('.') || 'row'}: ${localize(e.message)}`).join('; ');
}

const slices = <T>(xs: T[], n = 200): T[][] => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

function invalid(path: string, message: string): BadRequestException {
  return new BadRequestException({ code: 'VALIDATION_FAILED', message, details: [{ path, message }] });
}
