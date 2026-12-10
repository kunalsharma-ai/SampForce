import { createHash } from 'node:crypto';
import type { Prisma } from '@dealflow/database';
import { type CompanyDashboard, type CustomFieldDef, customFieldText, type RfqRow, SAMPBIDX_CLIENT_SCHEMA_VERSION, type SampbidxClientDashboard, type SampbidxContactRole, type SampbidxOffice, type SampbidxPreviewContact, type SampbidxPreviewValue, SOCIAL_PLATFORM_LABELS, type SocialPlatform } from '@dealflow/types';

/*
 * A SampForce company as a SampBidx client (ADR 0080). The fields follow SampBidx's Clients screen: company name
 * (required), website, industry; the head office (country, city, address); and each contact with name, email,
 * country and time zone (required) plus job title, phone and the two consent ticks. Since ADR 0137 the whole company
 * dashboard goes too (profile, logo, offices and branches, business information, links, counts), and each contact is
 * a PRIMARY or CC person. Only employees the person picked go; internal notes, owners, remarks and other employees
 * never do.
 */

type CompanyModel = Prisma.CompanyGetPayload<object>;
type ContactModel = Prisma.ContactGetPayload<object>;

const text = (v: string | null | undefined) => (typeof v === 'string' && v.trim() ? v.trim() : null);

export function value(v: string | number | boolean | null | undefined, required: boolean, from: SampbidxPreviewValue['from'] = 'record'): SampbidxPreviewValue {
  const val = v === undefined || v === '' ? null : v;
  return { value: val, required, missing: required && (val === null || (typeof val === 'string' && !val.trim())), from: val === null ? null : from };
}

export function website(c: Pick<CompanyModel, 'website' | 'domain'>): string | null {
  const w = text(c.website) ?? (text(c.domain) ? `https://${text(c.domain)}` : null);
  return w;
}

/** The contact as it will be sent: its own details first, the company's country and time zone when it has none. */
export function previewContact(c: ContactModel, company: Pick<CompanyModel, 'country' | 'timezone'>, remoteId: string | null, role: SampbidxContactRole = 'PRIMARY', sharedRfq = false): SampbidxPreviewContact {
  return {
    id: c.id,
    name: value([c.firstName, c.lastName].filter(Boolean).join(' '), true),
    email: value(text(c.email), true),
    jobTitle: value(text(c.jobTitle), false),
    phone: value(text(c.phone), false),
    country: c.country ? value(c.country, true) : value(company.country, true, 'company'),
    timeZone: c.timezone ? value(c.timezone, true) : value(company.timezone, true, 'company'),
    marketingConsent: c.marketingConsent === 'OPTED_IN',
    remoteId,
    role,
    sharedRfq,
    department: text(c.department),
    linkedinUrl: text(c.linkedinUrl),
  };
}

/** A contact as the RFQ and the recipients list name them. */
export function recipient(p: SampbidxPreviewContact) {
  return { externalId: p.id, id: p.remoteId, name: p.name.value, email: p.email.value, jobTitle: p.jobTitle.value, phone: p.phone.value };
}

/** Primary and CC people, for SampBidx to address the quote to (primary) and copy (CC). ADR 0137. */
export function recipients(contacts: SampbidxPreviewContact[]) {
  return { primary: contacts.filter((p) => p.role === 'PRIMARY').map(recipient), cc: contacts.filter((p) => p.role === 'CC').map(recipient) };
}

/**
 * The body of PUT /v1/clients/{externalId}. Version 2 (ADR 0137) keeps every version 1 field as it was and adds
 * `schemaVersion`, `dashboard` (the whole company page), `recipients`, and role details on each contact.
 */
export function clientPayload(input: {
  workspace: string;
  transferId: string;
  company: CompanyModel;
  contacts: SampbidxPreviewContact[];
  mayReceiveQuotes: boolean;
  dashboard: SampbidxClientDashboard;
}) {
  const c = input.company;
  const d = input.dashboard;
  return {
    schemaVersion: SAMPBIDX_CLIENT_SCHEMA_VERSION,
    system: 'SampForce',
    workspace: input.workspace,
    transferId: input.transferId,
    externalId: c.id,
    company: {
      name: c.name,
      website: website(c),
      industry: text(c.industry),
      leadNumber: c.leadNumber,
      notes: null,
      logoUrl: null,
    },
    // Version 1 readers take offices[0] as the head office; it still is.
    offices: d.offices.map((o) => ({ ...o })),
    contacts: input.contacts.map((p) => ({
      externalId: p.id,
      id: p.remoteId,
      name: p.name.value,
      email: p.email.value,
      jobTitle: p.jobTitle.value,
      phone: p.phone.value,
      country: p.country.value,
      timeZone: p.timeZone.value,
      mayReceiveQuotes: input.mayReceiveQuotes,
      marketingConsent: p.marketingConsent,
      role: p.role,
      sharedRfq: p.sharedRfq,
      department: p.department,
      linkedinUrl: p.linkedinUrl,
    })),
    recipients: recipients(input.contacts),
    dashboard: d,
  };
}

type Point = { value?: unknown; label?: unknown; primary?: unknown };
const points = (v: unknown) =>
  (Array.isArray(v) ? (v as Point[]) : [])
    .filter((x) => typeof x?.value === 'string' && x.value.trim())
    .map((x) => ({ value: String(x.value).trim(), label: typeof x.label === 'string' && x.label.trim() ? x.label.trim() : null, primary: x.primary === true }));
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => x.trim()) : []);
const uniq = (xs: (string | null | undefined)[]) => [...new Set(xs.filter((x): x is string => !!x && !!x.trim()).map((x) => x.trim()))];

export type BranchModel = Prisma.CompanyBranchGetPayload<object>;
export type LogoModel = Pick<Prisma.CompanyLogoGetPayload<object>, 'contentType' | 'data' | 'sizeBytes' | 'width'>;

/**
 * The whole company page as SampBidx gets it (ADR 0137). Internal remarks (`notes`), where details came from, owners,
 * call history and money stay in SampForce. `withLogoData` adds the logo bytes (the request to SampBidx); the preview
 * leaves them out and shows the logo SampForce already serves.
 */
export function companyDashboard(input: {
  company: CompanyModel;
  status: { name: string; color: string } | null;
  parentName: string | null;
  branches: BranchModel[];
  logo: LogoModel | null;
  customFieldDefs: CustomFieldDef[];
  kpis: CompanyDashboard | null;
  withLogoData: boolean;
}): SampbidxClientDashboard {
  const c = input.company;
  const head: SampbidxOffice = {
    kind: 'HEAD_OFFICE', externalId: null, label: 'Head office', headOffice: true,
    country: text(c.country), state: text(c.state), city: text(c.city), address: text(c.address), postalCode: text(c.postalCode),
    email: text(c.primaryEmail), phone: text(c.primaryPhone), contactPerson: null, website: website(c),
  };
  const more = (Array.isArray(c.addresses) ? (c.addresses as Record<string, unknown>[]) : []).map<SampbidxOffice>((a, i) => ({
    kind: 'OFFICE', externalId: null, label: (typeof a.label === 'string' && a.label.trim()) || `Office ${i + 2}`, headOffice: false,
    country: typeof a.country === 'string' ? text(a.country) : null, state: typeof a.state === 'string' ? text(a.state) : null, city: typeof a.city === 'string' ? text(a.city) : null,
    address: typeof a.address === 'string' ? text(a.address) : null, postalCode: typeof a.postalCode === 'string' ? text(a.postalCode) : null,
    email: null, phone: null, contactPerson: null, website: null,
  }));
  const branches = input.branches.map<SampbidxOffice>((b) => ({
    kind: 'BRANCH', externalId: b.id, label: b.name, headOffice: false,
    country: text(b.country), state: text(b.state), city: text(b.city), address: text(b.address), postalCode: text(b.postalCode),
    email: text(b.email), phone: text(b.phone), contactPerson: text(b.contactPerson), website: text(b.website),
  }));
  const hasHead = !!(head.country || head.city || head.address || head.state || head.postalCode);
  const social = (Array.isArray(c.socialLinks) ? (c.socialLinks as { platform?: string; url?: string }[]) : [])
    .filter((l) => typeof l?.url === 'string' && l.url.trim())
    .map((l) => ({ platform: String(l.platform ?? 'other'), label: SOCIAL_PLATFORM_LABELS[l.platform as SocialPlatform] ?? String(l.platform ?? 'Other'), url: l.url!.trim() }));
  const wh = c.workingHours as { days?: unknown; start?: unknown; end?: unknown } | null;
  const custom = (c.customFields ?? {}) as Record<string, unknown>;
  const k = input.kpis;
  const logo = input.logo?.data && input.logo.contentType
    ? {
        contentType: input.logo.contentType,
        sizeBytes: input.logo.sizeBytes ?? input.logo.data.length,
        width: input.logo.width ?? null,
        sha256: createHash('sha256').update(input.logo.data).digest('hex'),
        ...(input.withLogoData ? { dataBase64: Buffer.from(input.logo.data).toString('base64') } : {}),
      }
    : null;
  return {
    profile: {
      name: c.name,
      legalName: text(c.legalName),
      leadNumber: c.leadNumber,
      status: input.status,
      operatingStatus: text(c.operatingStatus),
      overview: text(c.overview),
      aiSummary: text(c.aiSummary),
      industry: text(c.industry),
      businessCategory: text(c.businessCategory),
      specialties: text(c.specialties),
      companyType: text(c.companyType),
      companySize: text(c.companySize),
      employeeCount: c.employeeCount ?? null,
      foundedYear: c.foundedYear ?? null,
      branchCount: c.branchCount ?? (input.branches.length || null),
      parentCompany: input.parentName ?? text(c.parentCompanyName),
      ownership: text(c.ownership),
      ceo: text(c.ceo),
      founders: strings(c.founders),
      leadership: (Array.isArray(c.leadership) ? (c.leadership as { name?: unknown; title?: unknown }[]) : [])
        .filter((l) => typeof l?.name === 'string' && l.name.trim())
        .map((l) => ({ name: String(l.name).trim(), title: typeof l.title === 'string' && l.title.trim() ? l.title.trim() : null })),
      certifications: strings(c.certifications),
      wonAt: c.wonAt?.toISOString() ?? null,
      createdAt: c.createdAt.toISOString(),
    },
    logo,
    location: {
      headquarters: text(c.headquarters),
      country: text(c.country),
      state: text(c.state),
      city: text(c.city),
      address: text(c.address),
      postalCode: text(c.postalCode),
      timeZone: text(c.timezone),
      workingHours: wh && Array.isArray(wh.days) && typeof wh.start === 'string' && typeof wh.end === 'string' ? { days: wh.days.filter((x): x is number => typeof x === 'number'), start: wh.start, end: wh.end } : null,
    },
    contactDetails: {
      primaryEmail: text(c.primaryEmail),
      primaryPhone: text(c.primaryPhone),
      emails: points(c.emails),
      phones: points(c.phones),
      websites: uniq([website(c), ...points(c.websites).map((w) => w.value)]),
      domain: text(c.domain),
      contactPageUrl: text(c.contactPageUrl),
      linkedin: uniq([c.linkedinUrl, ...points(c.linkedinUrls).map((l) => l.value), ...social.filter((l) => l.platform === 'linkedin').map((l) => l.url)]),
    },
    socialLinks: social,
    business: { services: strings(c.services), products: strings(c.products), industriesServed: strings(c.industriesServed) },
    offices: [...(hasHead ? [head] : []), ...more, ...branches],
    moreDetails: (Array.isArray(c.moreDetails) ? (c.moreDetails as { label?: unknown; value?: unknown }[]) : [])
      .filter((m) => typeof m?.label === 'string' && typeof m.value === 'string' && m.label.trim() && m.value.trim())
      .map((m) => ({ label: String(m.label).trim(), value: String(m.value).trim() })),
    customFields: input.customFieldDefs
      .map((d) => ({ key: d.key, label: d.label, value: customFieldText(d.type, custom[d.key]) }))
      .filter((f) => !!f.value),
    performance: {
      employees: k?.kpis.employees ?? 0,
      employeesContacted: k?.kpis.employeesContacted ?? 0,
      emailsSent: k?.kpis.emailsSent ?? 0,
      responsesReceived: k?.kpis.responsesReceived ?? 0,
      calls: k?.kpis.calls ?? 0,
      meetings: k?.kpis.meetings ?? 0,
      rfqsReceived: k?.kpis.rfqsReceived ?? 0,
      rfqsSubmitted: k?.kpis.rfqsSubmitted ?? 0,
      rfqsWon: k?.kpis.rfqsWon ?? 0,
      rfqsLost: k?.kpis.rfqsLost ?? 0,
      opportunities: k?.business.opportunities ?? 0,
      openOpportunities: k?.business.open ?? 0,
      wonOpportunities: k?.business.won ?? 0,
      lostOpportunities: k?.business.lost ?? 0,
    },
  };
}

/** Country rows of an RFQ as sent: its own rows, or one row from the single market when it has none. */
export function rfqLinesOut(r: RfqRow) {
  if (r.lines.length) return r.lines.map((l) => ({ country: l.country, targetGroup: l.targetGroup, quota: l.quota, loiMinutes: l.loi, incidenceRatePercent: l.ir, cpi: l.cpi, description: l.description }));
  if (!r.market) return [];
  return [{ country: r.market, targetGroup: r.targetAudience, quota: r.sampleSize, loiMinutes: r.loi, incidenceRatePercent: r.ir, cpi: r.cpi, description: null }];
}

export function missingContactFields(p: SampbidxPreviewContact): ('name' | 'email' | 'country' | 'timeZone')[] {
  return (['name', 'email', 'country', 'timeZone'] as const).filter((k) => p[k].missing);
}
