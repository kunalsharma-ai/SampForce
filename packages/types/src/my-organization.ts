import { z } from 'zod';
import { socialLinkSchema, type SocialLink } from './company-enrichment';
import type { OrgShowcaseKind } from './org-showcase';

/*
 * My Organization (ADR 0100): the organisation's own company record, its documents, credentials and the links that
 * share approved parts of it with clients. There is one record per organisation; every workspace reads the same one.
 *
 * Who does what is worked out on the server from the caller's workspace level and the actions its workspace was handed
 * down for the Administration module (the Permission Center), never from the screen:
 *  - everyone in the organisation views the profile and the documents meant for every workspace;
 *  - editing needs Edit on Administration: the Super Workspace always, Manager Workspaces by default, Executive
 *    Workspaces only when the workspace above grants it;
 *  - deleting needs Delete on Administration (off below the Super Workspace until it is turned on) and the password;
 *  - credentials are seen by the Super Workspace, and by Manager Workspaces only for credentials marked for them.
 *    Executives never see them, and they are never part of a client share.
 */

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();
const day = z
  .string()
  .trim()
  .transform((v) => (v === '' ? null : v))
  .pipe(z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').nullable())
  .nullable()
  .optional();
const country = z
  .string()
  .trim()
  .toUpperCase()
  .transform((v) => (v === '' ? null : v))
  .pipe(z.string().regex(/^[A-Z]{2}$/, 'Pick a country').nullable())
  .nullable()
  .optional();
const webUrl = z
  .string()
  .trim()
  .min(1, 'Enter a web address')
  .max(500)
  .transform((v) => (/^[a-z][a-z0-9+.-]*:\/\//i.test(v) ? v : `https://${v}`))
  .pipe(z.string().url('Enter a valid web address').refine((v) => /^https?:\/\//i.test(v), 'Use an http or https address'));
const optionalWebUrl = z
  .string()
  .trim()
  .max(500)
  .transform((v) => (v === '' ? null : /^[a-z][a-z0-9+.-]*:\/\//i.test(v) ? v : `https://${v}`))
  .pipe(z.string().url('Enter a valid web address').refine((v) => /^https?:\/\//i.test(v), 'Use an http or https address').nullable())
  .nullable()
  .optional();
const textList = (max: number, items = 60) =>
  z
    .array(z.string().trim().max(max))
    .max(items)
    .transform((list) => [...new Map(list.filter(Boolean).map((v) => [v.toLowerCase(), v])).values()])
    .optional();
const email = z.string().trim().toLowerCase().max(254).email('Enter a valid email');
const phone = z.string().trim().max(40).regex(/^\+?[0-9 ().-]{6,}$/, 'Enter a valid phone number');

// ───────────── Profile ─────────────

/** Parts of the profile a client can be shown. Everything else stays inside the organisation. */
export const ORG_SHARE_SECTIONS = ['overview', 'services', 'contact', 'addresses', 'links', 'registration', 'tax', 'key_contacts'] as const;
export type OrgShareSection = (typeof ORG_SHARE_SECTIONS)[number];
export const ORG_SHARE_SECTION_LABELS: Record<OrgShareSection, string> = {
  overview: 'Company overview',
  services: 'Services and industries',
  contact: 'Phone numbers and emails',
  addresses: 'Office addresses',
  links: 'Website and social links',
  registration: 'Registration and incorporation',
  tax: 'Tax and business IDs',
  key_contacts: 'Key contact persons',
};
/** What a new profile shares with clients until someone changes it: the public-facing parts only. */
export const DEFAULT_SHARED_SECTIONS: OrgShareSection[] = ['overview', 'services', 'contact', 'addresses', 'links'];

export const orgAddressSchema = z.object({
  label: text(60),
  country,
  state: text(120),
  city: text(120),
  address: text(500),
  postalCode: text(20),
});
export type OrgAddress = z.infer<typeof orgAddressSchema>;

export const orgLabelledValueSchema = z.object({ label: z.string().trim().min(1, 'Name it').max(80), value: z.string().trim().min(1, 'Enter a value').max(500) });
export type OrgLabelledValue = z.infer<typeof orgLabelledValueSchema>;

export const orgPhoneSchema = z.object({ value: phone, label: text(60) });
export const orgEmailSchema = z.object({ value: email, label: text(60) });
export const orgWebsiteLinkSchema = z.object({ label: z.string().trim().min(1, 'Name the link').max(80), url: webUrl });
export type OrgWebsiteLink = z.infer<typeof orgWebsiteLinkSchema>;

export const orgKeyContactSchema = z.object({
  name: z.string().trim().min(1, 'Enter a name').max(160),
  designation: text(160),
  department: text(120),
  email: email.nullable().optional().or(z.literal('').transform(() => null)),
  phone: phone.nullable().optional().or(z.literal('').transform(() => null)),
});
export type OrgKeyContact = z.infer<typeof orgKeyContactSchema>;

const year = z.number().int().min(1800, 'Enter a year from 1800').max(2100, 'Enter a year up to 2100');

/** Saving the profile: every field may be left out (kept as it is); the brand name is needed the first time. */
export const orgProfileInputSchema = z
  .object({
    brandName: z.string().trim().min(1, 'Enter your company name').max(200),
    legalName: text(200),
    tagline: text(200),
    description: text(5000),
    businessActivities: text(5000),
    services: textList(160),
    products: textList(160),
    industriesServed: textList(120),
    certifications: textList(160),
    companyType: text(80),
    companySize: text(40),
    employeeCount: z.number().int().min(1).max(10_000_000).nullable().optional(),
    foundedYear: year.nullable().optional(),
    incorporationDate: day,
    incorporationCountry: country,
    registrationNumber: text(120),
    registrationAuthority: text(200),
    taxIds: z.array(orgLabelledValueSchema).max(30).optional(),
    registeredAddress: orgAddressSchema.nullable().optional(),
    offices: z.array(orgAddressSchema).max(50).optional(),
    phones: z.array(orgPhoneSchema).max(20).optional(),
    emails: z.array(orgEmailSchema).max(20).optional(),
    website: optionalWebUrl,
    websiteLinks: z.array(orgWebsiteLinkSchema).max(60).optional(),
    socialLinks: z.array(socialLinkSchema).max(20).optional(),
    keyContacts: z.array(orgKeyContactSchema).max(50).optional(),
    moreDetails: z.array(orgLabelledValueSchema).max(60).optional(),
    // ADR 0134: the fuller company story clients read.
    overview: text(20000),
    mission: text(3000),
    vision: text(3000),
    coreValues: textList(200, 30),
    highlights: textList(300, 30),
    specialization: text(1000),
    industry: text(160),
    geographicPresence: textList(120, 100),
    gstNumber: text(40),
    cinNumber: text(40),
    brandColors: z
      .array(z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #E8590C'))
      .max(8)
      .optional(),
    sharedSections: z.array(z.enum(ORG_SHARE_SECTIONS)).max(ORG_SHARE_SECTIONS.length).optional(),
  })
  .partial({ brandName: true })
  .strict();
export type OrgProfileInput = z.infer<typeof orgProfileInputSchema>;

/** What the caller may do in My Organization, worked out on the server. */
export interface OrgAccess {
  level: 'SUPER' | 'MANAGER' | 'EXECUTIVE';
  canEdit: boolean;
  canDelete: boolean;
  /** Add, change and remove credentials. */
  canManageCredentials: boolean;
  /** See the list of credentials (each one still has its own audience). */
  canSeeCredentials: boolean;
  /** Share approved items with clients. */
  canShare: boolean;
}

export interface OrgProfile {
  /** False until someone saves the profile for the first time. */
  exists: boolean;
  brandName: string;
  legalName: string | null;
  tagline: string | null;
  description: string | null;
  businessActivities: string | null;
  services: string[];
  products: string[];
  industriesServed: string[];
  certifications: string[];
  companyType: string | null;
  companySize: string | null;
  employeeCount: number | null;
  foundedYear: number | null;
  incorporationDate: string | null;
  incorporationCountry: string | null;
  registrationNumber: string | null;
  registrationAuthority: string | null;
  taxIds: OrgLabelledValue[];
  registeredAddress: OrgAddress | null;
  offices: OrgAddress[];
  phones: { value: string; label: string | null }[];
  emails: { value: string; label: string | null }[];
  website: string | null;
  websiteLinks: OrgWebsiteLink[];
  socialLinks: SocialLink[];
  keyContacts: OrgKeyContact[];
  moreDetails: OrgLabelledValue[];
  overview: string | null;
  mission: string | null;
  vision: string | null;
  coreValues: string[];
  highlights: string[];
  specialization: string | null;
  industry: string | null;
  geographicPresence: string[];
  gstNumber: string | null;
  cinNumber: string | null;
  brandColors: string[];
  sharedSections: OrgShareSection[];
  /** Versioned image address, or null for the monogram. */
  logoUrl: string | null;
  /** How complete the profile is, 0-100, from the fields that matter most. */
  completeness: number;
  /** The fields counted as missing for `completeness`, in the order they are worth filling. */
  missing: string[];
  updatedAt: string | null;
  updatedBy: { id: string; name: string } | null;
}

export interface OrgOverview {
  profile: OrgProfile;
  access: OrgAccess;
  documents: { total: number; shareable: number; expiringSoon: number; expired: number; byCategory: Partial<Record<OrgDocumentCategory, number>> };
  /** Null when the caller may not see credentials. */
  credentials: number | null;
  shares: { active: number };
  /** Showcase cards per section (ADR 0134), active and inactive. */
  showcase: Partial<Record<OrgShowcaseKind, number>>;
  /** Bytes the document library takes, every version counted. */
  storageBytes: number;
}

/** The profile fields that count towards completeness, with the label shown for a missing one. */
type CompletenessKey = 'brandName' | 'legalName' | 'logoUrl' | 'description' | 'services' | 'website' | 'emails' | 'phones' | 'registeredAddress' | 'registrationNumber' | 'incorporationDate' | 'taxIds' | 'socialLinks' | 'keyContacts';
export const ORG_COMPLETENESS_FIELDS: [CompletenessKey, string][] = [
  ['brandName', 'Company name'],
  ['legalName', 'Legal name'],
  ['logoUrl', 'Logo'],
  ['description', 'Company description'],
  ['services', 'Services'],
  ['website', 'Website'],
  ['emails', 'Official email'],
  ['phones', 'Phone number'],
  ['registeredAddress', 'Registered office'],
  ['registrationNumber', 'Registration number'],
  ['incorporationDate', 'Incorporation date'],
  ['taxIds', 'Tax ID'],
  ['socialLinks', 'Social links'],
  ['keyContacts', 'Key contacts'],
];

export function orgCompleteness(p: Pick<OrgProfile, CompletenessKey>): { completeness: number; missing: string[] } {
  const missing: string[] = [];
  for (const [key, label] of ORG_COMPLETENESS_FIELDS) {
    const v = p[key] as unknown;
    const filled = Array.isArray(v) ? v.length > 0 : v && typeof v === 'object' ? Object.values(v as Record<string, unknown>).some((x) => x && x !== '') : !!v;
    if (!filled) missing.push(label);
  }
  return { completeness: Math.round(((ORG_COMPLETENESS_FIELDS.length - missing.length) / ORG_COMPLETENESS_FIELDS.length) * 100), missing };
}

// ───────────── Documents ─────────────

export const ORG_DOCUMENT_CATEGORIES = [
  'legal', 'registration', 'tax', 'credential', 'certification', 'membership', 'presentation', 'company_profile', 'case_study', 'research', 'service_profile',
  'project_sample', 'policy', 'media', 'financial', 'brand', 'other',
] as const;
export type OrgDocumentCategory = (typeof ORG_DOCUMENT_CATEGORIES)[number];
export const ORG_DOCUMENT_CATEGORY_LABELS: Record<OrgDocumentCategory, string> = {
  legal: 'Legal documents',
  registration: 'Registration certificates',
  tax: 'Tax documents',
  credential: 'Company credentials',
  certification: 'Certifications',
  membership: 'Memberships',
  presentation: 'Company presentations',
  company_profile: 'Company profile',
  case_study: 'Case studies',
  research: 'Research capabilities',
  service_profile: 'Service portfolio',
  project_sample: 'Project samples',
  policy: 'Company policies',
  media: 'Videos and media',
  financial: 'Financial documents',
  brand: 'Brand assets',
  other: 'Additional documents',
};
/** A document's category: a built-in one, or `custom:<id>` for one the organisation added (ADR 0134). */
export const ORG_CUSTOM_CATEGORY = /^custom:[0-9a-f-]{36}$/;
export const orgCategorySchema = z.union([z.enum(ORG_DOCUMENT_CATEGORIES), z.string().regex(ORG_CUSTOM_CATEGORY, 'Pick a category')]);
export const orgCategoryInputSchema = z.object({ label: z.string().trim().min(2, 'Name the category').max(60) }).strict();
export interface OrgCategoryRow {
  /** `custom:<id>` or a built-in key. */
  key: string;
  label: string;
  custom: boolean;
  documents: number;
}

/** Who among clients may open a document (ADR 0134). */
export const ORG_CLIENT_ACCESS = ['INTERNAL', 'ALL', 'SELECTED', 'RESTRICTED'] as const;
export type OrgClientAccess = (typeof ORG_CLIENT_ACCESS)[number];
export const ORG_CLIENT_ACCESS_LABELS: Record<OrgClientAccess, string> = {
  INTERNAL: 'Internal only',
  ALL: 'Available to all clients',
  SELECTED: 'Available to selected clients',
  RESTRICTED: 'Restricted: clients ask for access',
};
export const ORG_CLIENT_ACCESS_HELP: Record<OrgClientAccess, string> = {
  INTERNAL: 'Never shown in the Client Workspace.',
  ALL: 'Every client with a login can view and download it.',
  SELECTED: 'Only the clients you pick can see it.',
  RESTRICTED: 'Every client sees its title and can ask for access; only the clients you grant can open it.',
};
export const ORG_DOCUMENT_STATUSES = ['ACTIVE', 'DRAFT', 'ARCHIVED'] as const;
export type OrgDocumentStatus = (typeof ORG_DOCUMENT_STATUSES)[number];
export const ORG_DOCUMENT_STATUS_LABELS: Record<OrgDocumentStatus, string> = { ACTIVE: 'Active', DRAFT: 'Draft', ARCHIVED: 'Archived' };

export const ORG_DOCUMENT_VISIBILITIES = ['ALL', 'MANAGERS', 'SUPER'] as const;
export type OrgDocumentVisibility = (typeof ORG_DOCUMENT_VISIBILITIES)[number];
export const ORG_DOCUMENT_VISIBILITY_LABELS: Record<OrgDocumentVisibility, string> = {
  ALL: 'Every workspace',
  MANAGERS: 'Super and Manager Workspaces',
  SUPER: 'Super Workspace only',
};

/** Files ADR 0100 accepted; ADR 0134 accepts any file that is not a program (see orgBlockedFile). */
export const ORG_DOCUMENT_TYPES = [
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'text/plain',
  'text/csv',
  'application/msword',
  'application/vnd.ms-excel',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/zip',
] as const;
/** Files up to 100 MB (ADR 0134): the first 8 MB live in the version, the rest in chunks of 8 MB. */
export const ORG_DOCUMENT_MAX_BYTES = 100 * 1024 * 1024;
export const ORG_FILE_CHUNK_BYTES = 8 * 1024 * 1024;
/** Types the browser can show inside the page. */
export const ORG_PREVIEW_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml', 'text/plain', 'text/csv', 'video/mp4', 'video/webm', 'video/quicktime', 'audio/mpeg', 'audio/mp4', 'audio/wav', 'audio/ogg'];

/**
 * Extensions of programs and scripts, refused in My Organization and the Client Workspace (ADR 0134): they would run
 * on the computer of whoever opens them. Everything else (documents, media, archives) is accepted.
 */
export const ORG_BLOCKED_EXTENSIONS = [
  'exe', 'msi', 'msp', 'mst', 'bat', 'cmd', 'com', 'scr', 'pif', 'cpl', 'dll', 'sys', 'drv', 'ocx', 'ps1', 'psm1', 'psd1', 'vbs', 'vbe', 'js', 'jse', 'mjs', 'cjs', 'wsf', 'wsh',
  'wsc', 'hta', 'jar', 'apk', 'aab', 'app', 'dmg', 'pkg', 'deb', 'rpm', 'sh', 'bash', 'zsh', 'csh', 'ksh', 'run', 'bin', 'elf', 'lnk', 'reg', 'inf', 'gadget', 'appx', 'appxbundle',
  'msix', 'msixbundle', 'xbap', 'application', 'action', 'command', 'workflow', 'scpt', 'py', 'pyc', 'pyw', 'pl', 'rb', 'php', 'phar', 'cgi', 'asp', 'aspx', 'jsp', 'html', 'htm',
  'xhtml', 'shtml', 'svgz', 'url', 'website', 'iqy', 'slk', 'chm', 'hlp', 'vb', 'vbscript', 'ws', 'xll', 'xlam', 'ppam', 'docm', 'dotm', 'xlsm', 'xltm', 'pptm', 'potm', 'ppsm', 'sldm',
] as const;
const BLOCKED = new Set<string>(ORG_BLOCKED_EXTENSIONS);
/** The extension, lower case, without the dot ('' when there is none). */
export function fileExtension(name: string): string {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(i + 1).toLowerCase() : '';
}
/** Why a file name is refused, or null. Double extensions ("invoice.pdf.exe") are judged by the last one. */
export function orgBlockedFile(name: string): string | null {
  return BLOCKED.has(fileExtension(name)) ? 'Programs, scripts, web pages and macro-enabled Office files cannot be uploaded. Save it in another format (for example PDF) or put it in a ZIP without programs.' : null;
}
/** How a file is shown: inline player or image, inside the page, or only downloaded. */
export type OrgMediaKind = 'video' | 'audio' | 'image' | 'pdf' | 'text' | 'office' | 'archive' | 'other';
export function orgMediaKind(contentType: string): OrgMediaKind {
  if (contentType.startsWith('video/')) return 'video';
  if (contentType.startsWith('audio/')) return 'audio';
  if (contentType.startsWith('image/')) return 'image';
  if (contentType === 'application/pdf') return 'pdf';
  if (contentType.startsWith('text/')) return 'text';
  if (/zip|x-7z|x-rar|x-tar|gzip/.test(contentType)) return 'archive';
  if (/msword|ms-excel|ms-powerpoint|officedocument|opendocument|keynote|pages|numbers/.test(contentType)) return 'office';
  return 'other';
}
export const ORG_LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'] as const;
export const ORG_LOGO_MAX_BYTES = 2 * 1024 * 1024;
/** A document is "expiring soon" this many days before its expiry date. */
export const ORG_EXPIRY_WARNING_DAYS = 30;

/** A Master Data country (ISO code, or the X... code of a country a workspace added); ADR 0152. */
const docCountry = z
  .string()
  .trim()
  .toUpperCase()
  .transform((v) => (v === '' ? null : v))
  .pipe(z.string().regex(/^(?:[A-Z]{2}|X[A-Z]{1,3}\d{0,3})$/, 'Pick a country').nullable())
  .nullable()
  .optional();

const clientFields = {
  countryCode: docCountry,
  clientAccess: z.enum(ORG_CLIENT_ACCESS).optional(),
  clientIds: z.array(z.string().uuid()).max(500).optional(),
  status: z.enum(ORG_DOCUMENT_STATUSES).optional(),
  internalNotes: text(5000),
};

export const orgDocumentMetaSchema = z
  .object({
    title: z.string().trim().min(1, 'Give the document a title').max(200),
    category: orgCategorySchema,
    ...clientFields,
    description: text(2000),
    issuer: text(200),
    referenceNumber: text(120),
    issueDate: day,
    expiryDate: day,
    tags: textList(40, 20),
    visibility: z.enum(ORG_DOCUMENT_VISIBILITIES).optional(),
    clientShareable: z.boolean().optional(),
  })
  .strict()
  .refine((d) => !d.issueDate || !d.expiryDate || d.expiryDate >= d.issueDate, { message: 'The expiry date must be after the issue date', path: ['expiryDate'] });
export type OrgDocumentMeta = z.infer<typeof orgDocumentMetaSchema>;

export const orgDocumentUpdateSchema = z
  .object({
    title: z.string().trim().min(1, 'Give the document a title').max(200).optional(),
    category: orgCategorySchema.optional(),
    ...clientFields,
    externalUrl: optionalWebUrl,
    description: text(2000),
    issuer: text(200),
    referenceNumber: text(120),
    issueDate: day,
    expiryDate: day,
    tags: textList(40, 20),
    visibility: z.enum(ORG_DOCUMENT_VISIBILITIES).optional(),
    clientShareable: z.boolean().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Change at least one thing')
  .refine((d) => !d.issueDate || !d.expiryDate || d.expiryDate >= d.issueDate, { message: 'The expiry date must be after the issue date', path: ['expiryDate'] });
export type OrgDocumentUpdate = z.infer<typeof orgDocumentUpdateSchema>;

export const ORG_EXPIRY_STATUSES = ['none', 'valid', 'expiring', 'expired'] as const;
export type OrgExpiryStatus = (typeof ORG_EXPIRY_STATUSES)[number];

/** A document that is a link to a file kept elsewhere (Google Drive, a video, a web page) instead of an upload. */
export const orgDocumentLinkSchema = z
  .object({
    title: z.string().trim().min(1, 'Give the document a title').max(200),
    category: orgCategorySchema,
    url: webUrl,
    description: text(2000),
    issuer: text(200),
    referenceNumber: text(120),
    issueDate: day,
    expiryDate: day,
    tags: textList(40, 20),
    visibility: z.enum(ORG_DOCUMENT_VISIBILITIES).optional(),
    clientShareable: z.boolean().optional(),
    ...clientFields,
  })
  .strict();
export type OrgDocumentLinkInput = z.infer<typeof orgDocumentLinkSchema>;

export const orgDocumentQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  category: orgCategorySchema.optional(),
  clientAccess: z.enum(ORG_CLIENT_ACCESS).optional(),
  status: z.enum(ORG_DOCUMENT_STATUSES).optional(),
  media: z.enum(['video', 'audio', 'image', 'pdf', 'text', 'office', 'archive', 'other', 'link']).optional(),
  expiry: z.enum(ORG_EXPIRY_STATUSES).optional(),
  shareable: z.enum(['true', 'false']).optional(),
  /** ADR 0152: a country code, or `none` for documents without one. */
  country: z.string().trim().toUpperCase().regex(/^(?:NONE|[A-Z]{2}|X[A-Z]{1,3}\d{0,3})$/).optional(),
  /** ADR 0152: with a category, also the documents of every folder inside it. */
  deep: z.enum(['true', 'false']).optional(),
  sort: z.enum(['recent', 'title', 'expiry', 'created', 'size', 'country']).optional(),
});
export type OrgDocumentQuery = z.infer<typeof orgDocumentQuerySchema>;

/** How a document's expiry date stands on `today` (YYYY-MM-DD). */
export function orgExpiryStatus(expiryDate: string | null | undefined, today: string): { status: OrgExpiryStatus; daysLeft: number | null } {
  if (!expiryDate) return { status: 'none', daysLeft: null };
  const days = Math.round((Date.parse(`${expiryDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  if (days < 0) return { status: 'expired', daysLeft: days };
  if (days <= ORG_EXPIRY_WARNING_DAYS) return { status: 'expiring', daysLeft: days };
  return { status: 'valid', daysLeft: days };
}

export interface OrgDocumentVersionRow {
  id: string;
  version: number;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  note: string | null;
  uploadedBy: { id: string; name: string } | null;
  createdAt: string;
}

export interface OrgDocumentRow {
  id: string;
  title: string;
  /** A built-in category key or `custom:<id>`. */
  category: string;
  categoryLabel: string;
  /** ADR 0152: the folder's place, top folder first ("Panel books", "B2B panel books"). */
  folderPath: string[];
  /** ADR 0152: the country the document is for, or null. */
  countryCode: string | null;
  status: OrgDocumentStatus;
  internalNotes: string | null;
  /** Set when the document is a link instead of a file. */
  externalUrl: string | null;
  clientAccess: OrgClientAccess;
  clientIds: string[];
  media: OrgMediaKind | 'link';
  description: string | null;
  issuer: string | null;
  referenceNumber: string | null;
  issueDate: string | null;
  expiryDate: string | null;
  expiry: OrgExpiryStatus;
  daysLeft: number | null;
  tags: string[];
  visibility: OrgDocumentVisibility;
  clientShareable: boolean;
  approvedBy: { id: string; name: string } | null;
  approvedAt: string | null;
  /** The current file (version 0 and an empty name for a link). */
  file: { version: number; fileName: string; contentType: string; sizeBytes: number; previewable: boolean };
  versionCount: number;
  createdBy: { id: string; name: string } | null;
  updatedBy: { id: string; name: string } | null;
  createdAt: string;
  updatedAt: string;
}

export interface OrgDocumentDetail extends OrgDocumentRow {
  versions: OrgDocumentVersionRow[];
}

// ───────────── Credentials ─────────────

export const ORG_CREDENTIAL_KINDS = ['portal_login', 'tax_portal', 'government_portal', 'membership_id', 'licence', 'bank', 'software', 'other'] as const;
export type OrgCredentialKind = (typeof ORG_CREDENTIAL_KINDS)[number];
export const ORG_CREDENTIAL_KIND_LABELS: Record<OrgCredentialKind, string> = {
  portal_login: 'Portal login',
  tax_portal: 'Tax portal',
  government_portal: 'Government portal',
  membership_id: 'Membership ID',
  licence: 'Licence number',
  bank: 'Bank details',
  software: 'Software account',
  other: 'Other credential',
};
export const ORG_CREDENTIAL_ACCESS = ['SUPER', 'MANAGERS'] as const;
export type OrgCredentialAccess = (typeof ORG_CREDENTIAL_ACCESS)[number];
export const ORG_CREDENTIAL_ACCESS_LABELS: Record<OrgCredentialAccess, string> = {
  SUPER: 'Super Workspace only',
  MANAGERS: 'Super and Manager Workspaces',
};

export const orgCredentialInputSchema = z
  .object({
    label: z.string().trim().min(1, 'Name the credential').max(160),
    kind: z.enum(ORG_CREDENTIAL_KINDS),
    url: optionalWebUrl,
    username: text(200),
    /** Sealed on the server; never sent back except through "Reveal". Empty keeps the stored one on an edit. */
    secret: z.string().max(2000).optional(),
    notes: text(2000),
    access: z.enum(ORG_CREDENTIAL_ACCESS).optional(),
  })
  .strict();
export type OrgCredentialInput = z.infer<typeof orgCredentialInputSchema>;
export const orgCredentialUpdateSchema = orgCredentialInputSchema
  .partial()
  .extend({ clearSecret: z.boolean().optional() })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Change at least one thing');
export type OrgCredentialUpdate = z.infer<typeof orgCredentialUpdateSchema>;

export interface OrgCredentialRow {
  id: string;
  label: string;
  kind: OrgCredentialKind;
  url: string | null;
  username: string | null;
  hasSecret: boolean;
  hasNotes: boolean;
  access: OrgCredentialAccess;
  lastRevealedAt: string | null;
  updatedBy: { id: string; name: string } | null;
  updatedAt: string;
}

export interface OrgCredentialSecret {
  secret: string | null;
  notes: string | null;
}

// ───────────── Sharing with clients ─────────────

export const ORG_SHARE_MAX_DAYS = 30;

export const orgShareInputSchema = z
  .object({
    documentIds: z.array(z.string().uuid()).max(50).default([]),
    includeProfile: z.boolean().default(true),
    recipientName: text(160),
    recipientEmail: email.nullable().optional().or(z.literal('').transform(() => null)),
    /** The client company in the CRM this goes to, for the activity history. */
    companyId: z.string().uuid().nullable().optional(),
    message: text(1000),
    expiresInDays: z.number().int().min(1).max(ORG_SHARE_MAX_DAYS).default(7),
  })
  .strict()
  .refine((v) => v.includeProfile || v.documentIds.length > 0, 'Choose the profile or at least one document to share');
export type OrgShareInput = z.input<typeof orgShareInputSchema>;

export interface OrgShareRow {
  id: string;
  /** Only returned when the share is created: the link is not stored, only proven. */
  url?: string;
  includeProfile: boolean;
  documents: { id: string; title: string }[];
  recipientName: string | null;
  recipientEmail: string | null;
  company: { id: string; name: string } | null;
  message: string | null;
  expiresAt: string;
  revokedAt: string | null;
  status: 'active' | 'expired' | 'revoked';
  views: number;
  lastViewedAt: string | null;
  createdBy: { id: string; name: string } | null;
  createdAt: string;
}

/** What a client sees on a share link: only approved sections and approved documents. */
export interface OrgSharedView {
  organization: Partial<Omit<OrgProfile, 'exists' | 'completeness' | 'missing' | 'updatedAt' | 'updatedBy' | 'sharedSections'>> & { brandName: string; logoUrl: string | null };
  sections: OrgShareSection[];
  documents: { id: string; title: string; category: string; description: string | null; issueDate: string | null; expiryDate: string | null; fileName: string; contentType: string; sizeBytes: number }[];
  message: string | null;
  recipientName: string | null;
  sharedBy: string | null;
  expiresAt: string;
}

// ───────────── Activity history ─────────────

export const ORG_ACTIVITY_LABELS: Record<string, string> = {
  'organization.profile_created': 'Created the organization profile',
  'organization.profile_updated': 'Updated the organization profile',
  'organization.logo_uploaded': 'Uploaded a new logo',
  'organization.logo_removed': 'Removed the logo',
  'organization.document_uploaded': 'Uploaded a document',
  'organization.document_updated': 'Edited a document',
  'organization.document_replaced': 'Replaced a document with a new version',
  'organization.document_approved': 'Approved a document for clients',
  'organization.document_unapproved': 'Withdrew a document from clients',
  'organization.document_deleted': 'Deleted a document',
  'organization.document_downloaded': 'Downloaded a document',
  'organization.credential_added': 'Added a credential',
  'organization.credential_updated': 'Changed a credential',
  'organization.credential_revealed': 'Revealed a credential',
  'organization.credential_deleted': 'Deleted a credential',
  'organization.shared': 'Shared with a client',
  'organization.share_revoked': 'Stopped a client share',
  'organization.share_viewed': 'A client opened a share',
  'organization.document_linked': 'Added a document link',
  'organization.category_added': 'Added a document category',
  'organization.category_removed': 'Removed a document category',
  'organization.showcase_added': 'Added to a showcase section',
  'organization.showcase_updated': 'Changed a showcase card',
  'organization.showcase_removed': 'Removed a showcase card',
  'organization.showcase_reordered': 'Changed the order of a showcase section',
  'organization.team_imported': 'Brought in team members from Companies',
  'organization.company_imported': 'Filled the profile from a company record',
  'organization.category_updated': 'Changed a document folder',
  'organization.category_hidden': 'Hid a built-in document folder',
  'organization.categories_reordered': 'Changed the order of document folders',
  'organization.categories_template': 'Added a ready-made folder set',
  'organization.documents_moved': 'Moved documents to another folder',
  'organization.documents_updated': 'Changed several documents at once',
  'organization.documents_downloaded': 'Downloaded documents as a ZIP',
  'organization.presentation_updated': 'Changed how the library and websites are shown',
  'organization.website_added': 'Added a website profile',
  'organization.website_updated': 'Changed a website profile',
  'organization.website_status': 'Changed a website’s status',
  'organization.website_removed': 'Removed a website profile',
  'organization.websites_reordered': 'Changed the order of the websites',
};

export interface OrgActivityRow {
  id: string;
  action: string;
  label: string;
  actor: { id: string; name: string } | null;
  /** The document, credential or share it was about, by name. */
  subject: string | null;
  details: Record<string, unknown>;
  createdAt: string;
}

/** A category's name for people: the built-in label, or the custom category's own name. */
export function orgCategoryLabel(key: string, custom: { key: string; label: string }[] = []): string {
  if ((ORG_DOCUMENT_CATEGORIES as readonly string[]).includes(key)) return ORG_DOCUMENT_CATEGORY_LABELS[key as OrgDocumentCategory];
  return custom.find((c) => c.key === key)?.label ?? ORG_DOCUMENT_CATEGORY_LABELS.other;
}

/** How a stored document stands for clients: the ADR 0134 field, or the ADR 0100 approval when it is not set. */
export function orgClientAccessOf(d: { clientAccess?: string | null; clientShareable: boolean }): OrgClientAccess {
  return (ORG_CLIENT_ACCESS as readonly string[]).includes(d.clientAccess ?? '') ? (d.clientAccess as OrgClientAccess) : d.clientShareable ? 'ALL' : 'INTERNAL';
}

export * from './org-showcase';

// ───────────── Find company details (ADR 0134) ─────────────

/**
 * "Find our details" in My Organization (Kunal, 2026-12-09): the company name and website go to the company auto-fill
 * engine (ADR 0076, 0079), called as it is and not changed; what it finds is offered as profile changes, a logo and
 * team members, and the person picks what to keep. What is kept shows to clients like everything else in the profile.
 */
export const orgAutofillSchema = z
  .object({
    name: z.string().trim().min(1, 'Enter your company name').max(200),
    website: z.string().trim().max(500).nullable().optional(),
  })
  .strict();
export type OrgAutofillInput = z.infer<typeof orgAutofillSchema>;

export interface OrgAutofillSuggestion {
  /** Stable within one result, for the tick boxes. */
  id: string;
  /** The profile field it fills. */
  field: keyof OrgProfileInput;
  /** What it is, in words ("Industry"). */
  label: string;
  /** The value as shown to people. */
  display: string;
  /** The change to the profile if it is kept. */
  patch: OrgProfileInput;
  /** Where it was found. */
  source: string;
  sourceUrl: string | null;
  /** The profile already has a value here: kept unless the person ticks this one. */
  filledAlready: boolean;
}

export interface OrgAutofillPerson {
  name: string;
  title: string | null;
  email: string | null;
  linkedinUrl: string | null;
}

export interface OrgAutofillResult {
  domain: string | null;
  suggestions: OrgAutofillSuggestion[];
  people: OrgAutofillPerson[];
  /** The logo on the website, ready to upload (PNG, JPEG, WebP or SVG). */
  logo: { contentType: string; dataUrl: string } | null;
  /** The profile has a logo already. */
  hasLogo: boolean;
  sources: { url: string; kind: string }[];
  /** Why little or nothing was found, or null. */
  error: string | null;
}

export const orgAutofillApplySchema = z
  .object({
    profile: orgProfileInputSchema,
    people: z
      .array(
        z.object({
          name: z.string().trim().min(1).max(200),
          title: z.string().trim().max(200).nullable().optional(),
          email: z.string().trim().toLowerCase().max(254).email().nullable().optional().or(z.literal('').transform(() => null)),
          linkedinUrl: z.string().trim().max(500).regex(/^https?:\/\//i).nullable().optional().or(z.literal('').transform(() => null)),
        }),
      )
      .max(200)
      .default([]),
  })
  .strict();
export type OrgAutofillApply = z.infer<typeof orgAutofillApplySchema>;

export interface OrgAutofillApplyResult {
  /** Profile fields written. */
  filled: string[];
  /** New Our team cards. */
  added: number;
  /** People already in Our team, left as they are. */
  skipped: number;
}
