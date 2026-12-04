import { ConflictException } from '@nestjs/common';
import { points, type Prisma, transactionLock, type TenantTx } from '@dealflow/database';
import { type DuplicateMatch, matchKeys } from '@dealflow/types';
import type { AuthContext } from '../common/auth-context';
import { tr } from '../common/request-language';
import { companyScope, contactScope, personRefs, visibility } from './visibility';

/**
 * One duplicate rule for the whole organisation (ADR 0118). A company's name (compared by its name key), website or
 * domain, work-email domain, emails, phones and LinkedIn page, and an employee's emails, phones and LinkedIn profile,
 * may each be saved once across every workspace of the organisation (Super, Manager and Executive), whoever owns the
 * record. A save that would repeat one is refused with DUPLICATE_COMPANY or DUPLICATE_EMPLOYEE, naming the record that
 * already has it; there is no "save anyway". Employee names and designations may repeat. Other organisations on the
 * platform never count.
 *
 * Edits are checked only for what they add, so records saved twice before this rule can still be edited.
 */

export const DUPLICATE_COMPANY = 'DUPLICATE_COMPANY';
export const DUPLICATE_EMPLOYEE = 'DUPLICATE_EMPLOYEE';

type Reason = DuplicateMatch['reasons'][number];
const KINDS = { d: 'domain', e: 'email', p: 'phone', l: 'linkedin' } as const;

export function reasons(nameMatch: boolean, have: string[], wanted: string[]): Reason[] {
  const out = new Set<Reason>();
  if (nameMatch) out.add('name');
  for (const k of have) if (wanted.includes(k)) out.add(KINDS[k[0] as keyof typeof KINDS]);
  return [...out];
}

/** The keys in `next` that `before` does not already hold: what an edit adds. */
export function addedKeys(next: string[], before: string[] | null | undefined): string[] {
  const had = new Set(before ?? []);
  return next.filter((k) => !had.has(k));
}

/**
 * Checks of one kind wait for each other until the transaction ends, so two people saving the same company at the same
 * moment cannot both get through: the second one's transaction is retried and then sees the first.
 */
function lockFor(tx: TenantTx, tenantId: string, kind: 'company' | 'contact'): Promise<void> {
  return transactionLock(tx, `duplicates:${kind}:${tenantId}`);
}

/** Companies of the organisation holding this name key or one of these keys. Names only for ones the caller cannot open. */
export async function companyMatches(tx: TenantTx, auth: AuthContext, want: { nameKey?: string | null; keys: string[]; excludeId?: string | null }, take = 10): Promise<DuplicateMatch[]> {
  const or: Prisma.CompanyWhereInput[] = [];
  if (want.nameKey) or.push({ nameKey: want.nameKey });
  if (want.keys.length) or.push({ matchKeys: { hasSome: want.keys } });
  if (!or.length) return [];
  const rows = await tx.company.findMany({
    where: { tenantId: auth.tenantId, deletedAt: null, OR: or, ...(want.excludeId ? { id: { not: want.excludeId } } : {}) },
    select: { id: true, name: true, leadNumber: true, ownerId: true, nameKey: true, matchKeys: true },
    orderBy: { createdAt: 'asc' },
    take,
  });
  if (!rows.length) return [];
  const v = await visibility(tx, auth);
  const visible = new Set(v.all ? rows.map((r) => r.id) : (await tx.company.findMany({ where: { id: { in: rows.map((r) => r.id) }, ...companyScope(v) }, select: { id: true } })).map((r) => r.id));
  const people = await personRefs(tx, auth.tenantId, rows.map((r) => r.ownerId));
  return rows.map((r) => ({
    id: r.id,
    entity: 'company' as const,
    name: r.name,
    leadNumber: r.leadNumber,
    company: null,
    owner: r.ownerId ? { id: r.ownerId, name: people.get(r.ownerId)?.name ?? '' } : null,
    reasons: reasons(!!want.nameKey && r.nameKey === want.nameKey, r.matchKeys, want.keys),
    visible: visible.has(r.id),
  }));
}

/** Employees of the organisation, at any company, holding one of these keys. */
export async function contactMatches(tx: TenantTx, auth: AuthContext, want: { keys: string[]; excludeId?: string | null }, take = 10): Promise<DuplicateMatch[]> {
  if (!want.keys.length) return [];
  const rows = await tx.contact.findMany({
    where: { tenantId: auth.tenantId, deletedAt: null, matchKeys: { hasSome: want.keys }, ...(want.excludeId ? { id: { not: want.excludeId } } : {}) },
    select: { id: true, firstName: true, lastName: true, ownerId: true, matchKeys: true, company: { select: { id: true, name: true } } },
    orderBy: { createdAt: 'asc' },
    take,
  });
  if (!rows.length) return [];
  const v = await visibility(tx, auth);
  const visible = new Set(v.all ? rows.map((r) => r.id) : (await tx.contact.findMany({ where: { id: { in: rows.map((r) => r.id) }, ...contactScope(v) }, select: { id: true } })).map((r) => r.id));
  const people = await personRefs(tx, auth.tenantId, rows.map((r) => r.ownerId));
  return rows.map((r) => ({
    id: r.id,
    entity: 'contact' as const,
    name: [r.firstName, r.lastName].filter(Boolean).join(' '),
    leadNumber: null,
    company: r.company,
    owner: r.ownerId ? { id: r.ownerId, name: people.get(r.ownerId)?.name ?? '' } : null,
    reasons: reasons(false, r.matchKeys, want.keys),
    visible: visible.has(r.id),
  }));
}

/** "FRFS12 Acme Ltd" */
export function recordLabel(m: Pick<DuplicateMatch, 'leadNumber' | 'name'>): string {
  return m.leadNumber ? `${m.leadNumber} ${m.name}` : m.name;
}

/** Field message for one reason: the same text on every screen, in the reader's language. */
function fieldMessage(reason: Reason, m: DuplicateMatch): string {
  if (m.entity === 'company') {
    // "Acme Pvt. Ltd." ends the sentence once.
    const record = recordLabel(m).replace(/\.+$/, '');
    if (reason === 'name') return tr('A company with this name is already saved: {record}.', { record });
    if (reason === 'domain') return tr('This website or email domain already belongs to {record}.', { record });
    if (reason === 'email') return tr('This email already belongs to {record}.', { record });
    if (reason === 'phone') return tr('This phone number already belongs to {record}.', { record });
    return tr('This LinkedIn page already belongs to {record}.', { record });
  }
  const person = m.company ? tr('{name} at {company}', { name: m.name, company: m.company.name }) : m.name;
  if (reason === 'phone') return tr('This phone number is already saved for {person}.', { person });
  if (reason === 'linkedin') return tr('This LinkedIn profile is already saved for {person}.', { person });
  return tr('This email is already saved for {person}.', { person });
}

/** A field of the saved record and the keys its value gives, for pointing each refusal at the field that caused it. */
export interface KeyedField {
  path: string;
  keys: string[];
}

/** The fields of a company (as normalised for saving) with their keys: list entries are "emails.1.value". */
export function companyFields(data: Record<string, unknown>): KeyedField[] {
  const out: KeyedField[] = [];
  const list = (name: string, keysOf: (v: string) => string[]) => points(data[name]).forEach((p, i) => out.push({ path: `${name}.${i}.value`, keys: keysOf(p.value) }));
  list('websites', (v) => matchKeys({ websites: [v] }));
  list('emails', (v) => matchKeys({ emails: [v], emailDomains: true }));
  list('phones', (v) => matchKeys({ phones: [v] }));
  list('linkedinUrls', (v) => matchKeys({ linkedin: [v] }));
  const scalar = (name: string, keys: string[]) => typeof data[name] === 'string' && out.push({ path: name, keys });
  scalar('website', matchKeys({ websites: [data.website as string] }));
  scalar('domain', matchKeys({ websites: [data.domain as string] }));
  scalar('primaryEmail', matchKeys({ emails: [data.primaryEmail as string], emailDomains: true }));
  scalar('primaryPhone', matchKeys({ phones: [data.primaryPhone as string] }));
  scalar('linkedinUrl', matchKeys({ linkedin: [data.linkedinUrl as string] }));
  return out;
}

/** The fields of an employee (as normalised for saving) with their keys. */
export function contactFields(data: Record<string, unknown>): KeyedField[] {
  const out: KeyedField[] = [];
  points(data.emails).forEach((p, i) => out.push({ path: `emails.${i}.value`, keys: matchKeys({ emails: [p.value] }) }));
  points(data.phones).forEach((p, i) => out.push({ path: `phones.${i}.value`, keys: matchKeys({ phones: [p.value] }) }));
  if (typeof data.email === 'string') out.push({ path: 'email', keys: matchKeys({ emails: [data.email] }) });
  if (typeof data.phone === 'string') out.push({ path: 'phone', keys: matchKeys({ phones: [data.phone] }) });
  if (typeof data.linkedinUrl === 'string') out.push({ path: 'linkedinUrl', keys: matchKeys({ linkedin: [data.linkedinUrl] }) });
  return out;
}

/** The refusal for a duplicate: a message naming the saved record, a message per field, and the matches themselves. */
export function duplicateError(entity: DuplicateMatch['entity'], matches: DuplicateMatch[], fields: KeyedField[] = [], held: Map<string, string[]> = new Map(), pathPrefix = ''): ConflictException {
  const first = matches[0]!;
  const details: { path: string; message: string }[] = [];
  const add = (path: string, message: string) => !details.some((d) => d.path === `${pathPrefix}${path}`) && details.push({ path: `${pathPrefix}${path}`, message });
  for (const m of matches) {
    if (m.reasons.includes('name')) add(entity === 'company' ? 'name' : 'firstName', fieldMessage('name', m));
    const theirs = held.get(m.id) ?? [];
    for (const f of fields) {
      const hit = f.keys.find((k) => theirs.includes(k));
      if (!hit) continue;
      add(f.path, fieldMessage(KINDS[hit[0] as keyof typeof KINDS], m));
    }
  }
  const owner = first.owner?.name;
  const message =
    entity === 'company'
      ? owner
        ? tr('This company is already in SampForce as {record}, owned by {owner}. Open it instead of adding it again.', { record: recordLabel(first), owner })
        : tr('This company is already in SampForce as {record}. Open it instead of adding it again.', { record: recordLabel(first) })
      : first.company
        ? tr('This employee is already in SampForce as {name} at {company}. An email, phone or LinkedIn profile can belong to one employee only.', { name: first.name, company: first.company.name })
        : tr('This employee is already in SampForce as {name}. An email, phone or LinkedIn profile can belong to one employee only.', { name: first.name });
  return new ConflictException({ code: entity === 'company' ? DUPLICATE_COMPANY : DUPLICATE_EMPLOYEE, message, details, duplicates: matches });
}

/**
 * Refuses a company save that repeats another company's name or details. `data` is the company as normalised for
 * saving (its name key and match keys set). `before` is the saved company when editing: only a changed name and
 * newly added details are checked then.
 */
export async function assertCompanyUnique(
  tx: TenantTx,
  auth: AuthContext,
  data: Record<string, unknown> & { matchKeys?: unknown; nameKey?: unknown },
  before?: { id: string; nameKey: string | null; matchKeys: string[] } | null,
  pathPrefix = '',
): Promise<void> {
  const next = (data.nameKey as string | null | undefined) ?? before?.nameKey ?? null;
  const nameKey = next && next !== before?.nameKey ? next : null;
  const all = (data.matchKeys as string[] | undefined) ?? [];
  const keys = before ? addedKeys(all, before.matchKeys) : all;
  if (!nameKey && !keys.length) return;
  await lockFor(tx, auth.tenantId, 'company');
  const matches = (await companyMatches(tx, auth, { nameKey, keys, excludeId: before?.id }, 5)).filter((m) => m.reasons.length);
  if (!matches.length) return;
  const held = new Map((await tx.company.findMany({ where: { id: { in: matches.map((m) => m.id) } }, select: { id: true, matchKeys: true } })).map((r) => [r.id, r.matchKeys.filter((k) => keys.includes(k))]));
  throw duplicateError('company', matches, companyFields(data), held, pathPrefix);
}

/** Refuses an employee save whose email, phone or LinkedIn belongs to another employee, at any company. */
export async function assertContactUnique(
  tx: TenantTx,
  auth: AuthContext,
  data: Record<string, unknown> & { matchKeys?: unknown },
  before?: { id: string; matchKeys: string[] } | null,
  pathPrefix = '',
): Promise<void> {
  const all = (data.matchKeys as string[] | undefined) ?? [];
  const keys = before ? addedKeys(all, before.matchKeys) : all;
  if (!keys.length) return;
  await lockFor(tx, auth.tenantId, 'contact');
  const matches = (await contactMatches(tx, auth, { keys, excludeId: before?.id }, 5)).filter((m) => m.reasons.length);
  if (!matches.length) return;
  const held = new Map((await tx.contact.findMany({ where: { id: { in: matches.map((m) => m.id) } }, select: { id: true, matchKeys: true } })).map((r) => [r.id, r.matchKeys.filter((k) => keys.includes(k))]));
  throw duplicateError('contact', matches, contactFields(data), held, pathPrefix);
}

/** Takes the duplicate locks for a bulk save (imports) that checks its rows itself. */
export async function lockDuplicates(tx: TenantTx, tenantId: string, kinds: Array<'company' | 'contact'>): Promise<void> {
  for (const kind of kinds) await lockFor(tx, tenantId, kind);
}
