import type { TenantTx } from '@dealflow/database';
import { classifyTitle, type ClassifierData, masterKey, MasterMatcher, MS_UNCLASSIFIED, type MsEligibility, type MsFilter, type MsSkipReason } from '@dealflow/types';
import { DEPARTMENT_ALIASES } from '../master-data/profile-lists';
import { canSeeDetails, contactScope, companyScope, type Visibility } from '../crm/visibility';

/*
 * The MarketSphere index (ADR 0136): every contact the caller may see, with the industry, department and job title
 * Master Data gives it. Built from the records on demand and kept while nothing changes (a cheap signature of the
 * contact, company, list and suppression collections is checked on every request), so filters, counts and paging
 * run in memory on the server without copying the CRM into another store.
 */

export interface Person {
  id: string;
  name: string;
  /** Lower-case text the directory search looks in. */
  haystack: string;
  jobTitle: string | null;
  title: string;
  /** The title and the other names it goes by, so a filter on "HR Manager" finds "Human Resource Manager". */
  titleKeys: string[];
  titleListed: boolean;
  department: string;
  departmentListed: boolean;
  industries: string[];
  companyId: string | null;
  companyName: string | null;
  website: string | null;
  email: string | null;
  emails: string[];
  phone: string | null;
  phones: string[];
  country: string | null;
  state: string | null;
  city: string | null;
  ownerId: string | null;
  statusId: string | null;
  emailStatus: string | null;
  /** Why the person cannot be emailed in a campaign, before duplicates (which depend on the audience). */
  baseSkip: Exclude<MsSkipReason, 'duplicate'> | null;
  remarks: string | null;
  /** False when the caller may see the person but not their contact details (role setting). */
  details: boolean;
  updatedAt: Date;
  createdAt: Date;
}

export interface MarketIndex {
  people: Person[];
  /** Listed values per level, in list order: the explorer shows every listed value, even unused ones, on request. */
  listed: { industries: string[]; departments: string[]; titles: number };
  companyCount: number;
}

const points = (v: unknown): string[] =>
  (Array.isArray(v) ? v : [])
    .map((p) => (typeof p === 'string' ? p : String((p as { value?: unknown })?.value ?? '')))
    .map((s) => s.trim())
    .filter(Boolean);
const uniq = (list: (string | null | undefined)[]) => [...new Map(list.filter((s): s is string => !!s && !!s.trim()).map((s) => [s.trim().toLowerCase(), s.trim()])).values()];
const notDeleted = { OR: [{ deletedAt: null }, { deletedAt: { isSet: false } }] };

/** What has to stay the same for a built index to still be right. */
export async function signature(tx: TenantTx, tenantId: string, v: Visibility): Promise<string> {
  const latest = async (model: 'contact' | 'company' | 'masterValue') => {
    const d = tx[model] as unknown as { findFirst(a: object): Promise<{ updatedAt: Date } | null>; count(a: object): Promise<number> };
    const [row, n] = await Promise.all([d.findFirst({ where: { tenantId }, orderBy: { updatedAt: 'desc' }, select: { updatedAt: true } }), d.count({ where: { tenantId } })]);
    return `${n}:${row?.updatedAt.getTime() ?? 0}`;
  };
  const [c, co, m, s] = await Promise.all([latest('contact'), latest('company'), latest('masterValue'), tx.emailSuppression.count({ where: { tenantId } })]);
  return [c, co, m, s, v.all ? 'all' : [...v.userIds].sort().join(','), v.details ? 'd' : ''].join('|');
}

export async function buildIndex(tx: TenantTx, tenantId: string, v: Visibility): Promise<MarketIndex> {
  const [masters, companies, contacts, suppressed] = await Promise.all([
    tx.masterValue.findMany({ where: { tenantId, kind: { in: ['INDUSTRY', 'DEPARTMENT', 'DESIGNATION'] } }, select: { id: true, kind: true, name: true, parentIds: true, aliases: true, active: true, position: true }, orderBy: [{ position: 'asc' }, { name: 'asc' }] }),
    tx.company.findMany({ where: { tenantId, ...notDeleted, ...companyScope(v) }, select: { id: true, name: true, industry: true, industries: true, website: true, country: true, state: true, city: true } }),
    tx.contact.findMany({
      where: { tenantId, ...notDeleted, ...contactScope(v) },
      select: {
        id: true, firstName: true, lastName: true, email: true, emails: true, phone: true, phones: true, jobTitle: true, designation: true, department: true, companyId: true,
        ownerId: true, country: true, state: true, city: true, statusId: true, emailStatus: true, marketingConsent: true, remarks: true, updatedAt: true, createdAt: true,
      },
      orderBy: { createdAt: 'asc' },
    }),
    tx.emailSuppression.findMany({ where: { tenantId }, select: { email: true } }),
  ]);
  const byId = new Map(masters.map((m) => [m.id, m]));
  const keyed = (kind: string) => new Map(masters.filter((m) => m.kind === kind).map((m) => [masterKey(m.name), m.name]));
  const industryNames = keyed('INDUSTRY');
  const departmentNames = keyed('DEPARTMENT');
  const designationNames = keyed('DESIGNATION');
  const aliasDepartments = new Map(Object.entries(DEPARTMENT_ALIASES).map(([from, to]) => [masterKey(from), departmentNames.get(masterKey(to)) ?? null]));
  const data: ClassifierData = {
    designations: masters.filter((m) => m.kind === 'DESIGNATION' && m.active).map((m) => ({ name: m.name, departments: m.parentIds.map((id) => byId.get(id)?.name).filter((n): n is string => !!n) })),
    // Designations' other names (the old job titles, ADR 0151) sort contacts the same way.
    jobTitles: masters.filter((m) => m.kind === 'DESIGNATION' && m.active).flatMap((m) => (m.aliases ?? []).map((a) => ({ name: a, designation: m.name }))),
    departments: masters.filter((m) => m.kind === 'DEPARTMENT' && m.active).map((m) => m.name),
  };
  const classified = new Map<string, ReturnType<typeof classifyTitle>>();
  // Spellings, short forms and word order of a listed designation count as it (ADR 0151).
  const designationRows = masters.filter((m) => m.kind === 'DESIGNATION');
  const titleMatcher = new MasterMatcher(designationRows.map((m) => ({ id: m.id, name: m.name, aliases: m.aliases ?? [], active: m.active })));
  const otherNames = new Map(designationRows.map((m) => [m.name, (m.aliases ?? []).map(masterKey)]));
  const classify = (title: string, dept: string | null) => {
    const k = `${masterKey(title)}|${dept ?? ''}`;
    let c = classified.get(k);
    if (!c) classified.set(k, (c = classifyTitle(titleMatcher.listed(title)?.name ?? title, data, dept)));
    return c;
  };
  const suppressedSet = new Set(suppressed.map((s) => s.email.toLowerCase()));
  const companyOf = new Map(
    companies.map((c) => {
      const raw = uniq([...(c.industries ?? []), c.industry]);
      const industries = raw.map((n) => industryNames.get(masterKey(n)) ?? n);
      return [c.id, { ...c, industries: uniq(industries) }];
    }),
  );
  const people: Person[] = contacts.map((p) => {
    const company = p.companyId ? companyOf.get(p.companyId) : undefined;
    const typedDept = p.department?.trim() || null;
    const listedDept = typedDept ? (departmentNames.get(masterKey(typedDept)) ?? aliasDepartments.get(masterKey(typedDept)) ?? null) : null;
    const title = p.designation?.trim() || p.jobTitle?.trim() || null;
    const c = title ? classify(title, listedDept ?? typedDept) : null;
    const designation = (p.designation && designationNames.get(masterKey(p.designation))) ?? c?.designation ?? null;
    const department = listedDept ?? typedDept ?? c?.department ?? null;
    const emails = uniq([p.email, ...points(p.emails)]);
    const phones = uniq([p.phone, ...points(p.phones)]);
    const email = emails[0] ?? null;
    const status = p.emailStatus?.toLowerCase() ?? null;
    const baseSkip: Person['baseSkip'] = !email
      ? 'missing'
      : status === 'invalid' || status === 'bounced'
        ? 'invalid'
        : suppressedSet.has(email.toLowerCase())
          ? 'suppressed'
          : p.marketingConsent === 'OPTED_OUT'
            ? 'opted_out'
            : null;
    const name = [p.firstName, p.lastName].filter(Boolean).join(' ').trim() || email || '—';
    const finalTitle = designation ?? p.jobTitle?.trim() ?? MS_UNCLASSIFIED;
    return {
      id: p.id,
      name,
      haystack: [name, company?.name, email, p.jobTitle, finalTitle, department, ...emails].filter(Boolean).join(' ').toLowerCase(),
      jobTitle: p.jobTitle ?? null,
      title: finalTitle,
      titleKeys: [...new Set([masterKey(finalTitle), ...(otherNames.get(finalTitle) ?? []), ...(p.jobTitle ? [masterKey(p.jobTitle)] : [])])],
      titleListed: !!designation,
      department: department ?? MS_UNCLASSIFIED,
      departmentListed: !!(listedDept ?? (department && departmentNames.has(masterKey(department)))),
      industries: company?.industries.length ? company.industries : [MS_UNCLASSIFIED],
      companyId: company?.id ?? null,
      companyName: company?.name ?? null,
      website: company?.website ?? null,
      email,
      emails,
      phone: phones[0] ?? null,
      phones,
      country: p.country ?? company?.country ?? null,
      state: p.state ?? company?.state ?? null,
      city: p.city ?? company?.city ?? null,
      ownerId: p.ownerId ?? null,
      statusId: p.statusId ?? null,
      emailStatus: p.emailStatus ?? null,
      baseSkip,
      remarks: p.remarks ?? null,
      details: canSeeDetails(v, p.ownerId),
      updatedAt: p.updatedAt,
      createdAt: p.createdAt,
    };
  });
  return {
    people,
    listed: {
      industries: masters.filter((m) => m.kind === 'INDUSTRY' && m.active).map((m) => m.name),
      departments: data.departments,
      titles: data.designations.length,
    },
    companyCount: companies.length,
  };
}

const keySet = (list?: string[]) => (list?.length ? new Set(list.map((s) => masterKey(s))) : null);
const textSet = (list?: string[]) => (list?.length ? new Set(list.map((s) => s.trim().toLowerCase())) : null);

/** The people matching a filter (OR within a level, AND across levels), in index order. */
export function applyFilter(people: Person[], f: MsFilter, extra?: { ids?: Set<string> | null; also?: MsFilter | null }): Person[] {
  const ind = keySet(f.industries);
  const dep = keySet(f.departments);
  const tit = keySet(f.titles);
  const cos = f.companyIds?.length ? new Set(f.companyIds) : null;
  const ctr = textSet(f.countries);
  const sts = textSet(f.states);
  const cts = textSet(f.cities);
  const own = f.ownerIds?.length ? new Set(f.ownerIds) : null;
  const stat = f.statusIds?.length ? new Set(f.statusIds) : null;
  const ids = f.contactIds?.length ? new Set(f.contactIds) : null;
  const q = f.q?.trim().toLowerCase() || null;
  const from = f.from ? new Date(`${f.from}T00:00:00Z`) : null;
  const to = f.to ? new Date(`${f.to}T23:59:59.999Z`) : null;
  const out = people.filter((p) => {
    if (ind && !p.industries.some((i) => ind.has(masterKey(i)))) return false;
    if (dep && !dep.has(masterKey(p.department))) return false;
    if (tit && !p.titleKeys.some((k) => tit.has(k))) return false;
    if (cos && (!p.companyId || !cos.has(p.companyId))) return false;
    if (ctr && !ctr.has((p.country ?? '').toLowerCase())) return false;
    if (sts && !sts.has((p.state ?? '').toLowerCase())) return false;
    if (cts && !cts.has((p.city ?? '').toLowerCase())) return false;
    if (own && (!p.ownerId || !own.has(p.ownerId))) return false;
    if (stat && (!p.statusId || !stat.has(p.statusId))) return false;
    if (ids && !ids.has(p.id)) return false;
    if (extra?.ids && !extra.ids.has(p.id)) return false;
    if (q && !p.haystack.includes(q)) return false;
    if (from && p.createdAt < from) return false;
    if (to && p.createdAt > to) return false;
    if (f.email === 'with' && !p.email) return false;
    if (f.email === 'missing' && p.email) return false;
    return true;
  });
  const narrowed = extra?.also ? applyFilter(out, extra.also) : out;
  if (!f.eligibility || f.eligibility === 'any') return narrowed;
  const skips = skipsOf(narrowed);
  return narrowed.filter((p) => {
    const s = skips.get(p.id) ?? null;
    if (f.eligibility === 'eligible') return s === null;
    if (f.eligibility === 'not_eligible') return s !== null;
    return s === f.eligibility;
  });
}

/** Every person's reason to be left out of a campaign made from exactly these people: a second address is a duplicate. */
export function skipsOf(people: Person[]): Map<string, MsSkipReason | null> {
  const seen = new Set<string>();
  const out = new Map<string, MsSkipReason | null>();
  for (const p of people) {
    if (p.baseSkip) {
      out.set(p.id, p.baseSkip);
      continue;
    }
    const k = p.email!.toLowerCase();
    out.set(p.id, seen.has(k) ? 'duplicate' : null);
    seen.add(k);
  }
  return out;
}

export function eligibilityOf(people: Person[], skips = skipsOf(people)): MsEligibility {
  const e: MsEligibility = { total: people.length, withEmail: 0, eligible: 0, missing: 0, invalid: 0, suppressed: 0, optedOut: 0, duplicates: 0 };
  for (const p of people) {
    if (p.email) e.withEmail++;
    const s = skips.get(p.id);
    if (s === null || s === undefined) e.eligible++;
    else if (s === 'missing') e.missing++;
    else if (s === 'invalid') e.invalid++;
    else if (s === 'suppressed') e.suppressed++;
    else if (s === 'opted_out') e.optedOut++;
    else e.duplicates++;
  }
  return e;
}
