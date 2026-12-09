import { z } from 'zod';
import { SOCIAL_PLATFORMS } from './company-enrichment';

/*
 * My Organization showcase sections (ADR 0134): cards that present the organisation to its own people and, through the
 * Client Workspace, to its clients. One collection, a kind per section.
 */

export const ORG_SHOWCASE_KINDS = ['service', 'case_study', 'platform', 'product_family', 'social', 'team', 'media', 'custom'] as const;
export type OrgShowcaseKind = (typeof ORG_SHOWCASE_KINDS)[number];
export const ORG_SHOWCASE_KIND_LABELS: Record<OrgShowcaseKind, string> = {
  service: 'Capabilities & services',
  case_study: 'Case studies & portfolio',
  platform: 'Digital platforms & ecosystem',
  product_family: 'Sample product families',
  social: 'Connect with us',
  team: 'Our team',
  media: 'Media gallery',
  custom: 'Additional information',
};
/** The name of one card of each kind, for buttons ("Add a service"). */
export const ORG_SHOWCASE_ITEM_LABELS: Record<OrgShowcaseKind, string> = {
  service: 'Service',
  case_study: 'Case study',
  platform: 'Platform',
  product_family: 'Product family',
  social: 'Social channel',
  team: 'Team member',
  media: 'Video or media',
  custom: 'Custom section',
};

/** Who among clients sees a card. Cards have no "restricted" level: that is for documents. */
export const ORG_ITEM_CLIENT_ACCESS = ['INTERNAL', 'ALL', 'SELECTED'] as const;
export type OrgItemClientAccess = (typeof ORG_ITEM_CLIENT_ACCESS)[number];

export const ORG_SOCIAL_PLATFORMS = [...SOCIAL_PLATFORMS, 'website', 'email', 'other'] as const;
export type OrgSocialPlatform = (typeof ORG_SOCIAL_PLATFORMS)[number];

export const ORG_MEDIA_TYPES = ['introduction', 'corporate', 'promotional', 'presentation', 'brochure', 'photos', 'portfolio', 'other'] as const;
export type OrgMediaType = (typeof ORG_MEDIA_TYPES)[number];
export const ORG_MEDIA_TYPE_LABELS: Record<OrgMediaType, string> = {
  introduction: 'Company introduction video',
  corporate: 'Corporate presentation video',
  promotional: 'Promotional video',
  presentation: 'Company profile presentation',
  brochure: 'PDF brochure',
  photos: 'Office and team photos',
  portfolio: 'Company portfolio',
  other: 'Other media',
};

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();
const webUrl = z
  .string()
  .trim()
  .min(1, 'Enter a web address')
  .max(1000)
  .transform((v) => (/^[a-z][a-z0-9+.-]*:\/\//i.test(v) || /^mailto:/i.test(v) ? v : `https://${v}`))
  .pipe(z.string().url('Enter a valid web address').refine((v) => /^(https?:\/\/|mailto:)/i.test(v), 'Use an http or https address'));
const optionalUrl = z
  .string()
  .trim()
  .max(1000)
  .transform((v) => (v === '' ? null : v))
  .pipe(webUrl.nullable())
  .nullable()
  .optional();
const textList = (max: number, items: number) =>
  z
    .array(z.string().trim().max(max))
    .max(items)
    .transform((list) => [...new Map(list.filter(Boolean).map((v) => [v.toLowerCase(), v])).values()])
    .optional();
const phone = z.string().trim().max(40).regex(/^\+?[0-9 ().-]{6,}$/, 'Enter a valid phone number');

export const orgLinkSchema = z.object({ label: z.string().trim().min(1, 'Name the link').max(80), url: webUrl });
export type OrgLink = z.infer<typeof orgLinkSchema>;

/** Every kind's own fields; the server keeps only those of the card's kind (ORG_DETAIL_KEYS). */
export const orgShowcaseDetailsSchema = z
  .object({
    // Case study
    industry: text(120),
    client: text(160),
    challenge: text(5000),
    approach: text(5000),
    methodology: text(5000),
    execution: text(5000),
    deliverables: text(5000),
    outcomes: text(5000),
    // Service
    caseStudyIds: z.array(z.string().uuid()).max(30).optional(),
    // Platform
    category: text(120),
    features: textList(200, 30),
    services: textList(200, 30),
    ctaLabel: text(60),
    // Product family
    additionalInfo: text(3000),
    // Social channel
    platform: z.enum(ORG_SOCIAL_PLATFORMS).optional(),
    // Team member
    department: text(120),
    email: z.string().trim().toLowerCase().max(254).email('Enter a valid email').nullable().optional().or(z.literal('').transform(() => null)),
    phone: phone.nullable().optional().or(z.literal('').transform(() => null)),
    linkedinUrl: optionalUrl,
    showEmail: z.boolean().optional(),
    showPhone: z.boolean().optional(),
    // Media
    mediaType: z.enum(ORG_MEDIA_TYPES).optional(),
  })
  .strict();
export type OrgShowcaseDetails = z.infer<typeof orgShowcaseDetailsSchema>;

export const ORG_DETAIL_KEYS: Record<OrgShowcaseKind, (keyof OrgShowcaseDetails)[]> = {
  service: ['caseStudyIds', 'category'],
  case_study: ['industry', 'client', 'challenge', 'approach', 'methodology', 'execution', 'deliverables', 'outcomes'],
  platform: ['category', 'features', 'services', 'ctaLabel'],
  product_family: ['additionalInfo'],
  social: ['platform'],
  team: ['department', 'email', 'phone', 'linkedinUrl', 'showEmail', 'showPhone'],
  media: ['mediaType'],
  custom: [],
};

const itemFields = {
  title: z.string().trim().min(1, 'Give it a name').max(200),
  subtitle: text(200),
  summary: text(1500),
  body: text(20000),
  details: orgShowcaseDetailsSchema.optional(),
  url: optionalUrl,
  videoUrl: optionalUrl,
  links: z.array(orgLinkSchema).max(20).optional(),
  documentIds: z.array(z.string().uuid()).max(40).optional(),
  active: z.boolean().optional(),
  clientAccess: z.enum(ORG_ITEM_CLIENT_ACCESS).optional(),
  clientIds: z.array(z.string().uuid()).max(500).optional(),
};

export const orgShowcaseInputSchema = z
  .object({ kind: z.enum(ORG_SHOWCASE_KINDS), parentId: z.string().uuid().nullable().optional(), ...itemFields })
  .strict()
  .refine((v) => v.kind !== 'product_family' || !!v.parentId, { message: 'Pick the platform this product family belongs to', path: ['parentId'] })
  .refine((v) => v.kind !== 'social' || !!v.url, { message: 'Enter the profile address', path: ['url'] });
export type OrgShowcaseInput = z.input<typeof orgShowcaseInputSchema>;

export const orgShowcaseUpdateSchema = z
  .object({ parentId: z.string().uuid().nullable().optional(), ...itemFields, title: itemFields.title.optional() })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Change at least one thing');
export type OrgShowcaseUpdate = z.input<typeof orgShowcaseUpdateSchema>;

export const orgShowcaseOrderSchema = z.object({ kind: z.enum(ORG_SHOWCASE_KINDS), parentId: z.string().uuid().nullable().optional(), ids: z.array(z.string().uuid()).min(1).max(500) }).strict();

/** Several cards at once, by name only (for example the organisation's platforms). */
export const orgShowcaseBulkSchema = z
  .object({ kind: z.enum(ORG_SHOWCASE_KINDS), parentId: z.string().uuid().nullable().optional(), titles: z.array(z.string().trim().min(1).max(200)).min(1, 'Enter at least one name').max(30) })
  .strict()
  .refine((v) => v.kind !== 'product_family' || !!v.parentId, { message: 'Pick the platform this product family belongs to', path: ['parentId'] })
  .refine((v) => v.kind !== 'social', { message: 'Add social channels one at a time with their address', path: ['kind'] });

/** Copy a company record of the CRM into My Organization: empty profile fields and/or its employees as Our team. */
export const orgImportCompanySchema = z
  .object({ companyId: z.string().uuid(), profile: z.boolean().default(true), team: z.boolean().default(true) })
  .strict()
  .refine((v) => v.profile || v.team, 'Choose the profile, the team or both');
export interface OrgImportCompanyResult {
  /** Profile fields that were empty and are now filled. */
  filled: string[];
  /** New team cards. */
  added: number;
  /** People already in Our team (same email, LinkedIn or name), left as they are. */
  skipped: number;
}

export interface OrgShowcaseDocRef {
  id: string;
  title: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  externalUrl: string | null;
}

export interface OrgShowcaseItem {
  id: string;
  kind: OrgShowcaseKind;
  parentId: string | null;
  title: string;
  subtitle: string | null;
  summary: string | null;
  body: string | null;
  details: OrgShowcaseDetails;
  url: string | null;
  videoUrl: string | null;
  links: OrgLink[];
  documentIds: string[];
  /** The supporting documents the caller may see. */
  documents: OrgShowcaseDocRef[];
  /** Versioned image address, or null. */
  imageUrl: string | null;
  active: boolean;
  sortOrder: number;
  clientAccess: OrgItemClientAccess;
  clientIds: string[];
  updatedAt: string;
  updatedBy: { id: string; name: string } | null;
}

export const ORG_SHOWCASE_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml', 'image/gif'] as const;
export const ORG_SHOWCASE_IMAGE_MAX_BYTES = 2 * 1024 * 1024;

/** Names offered as quick starters for the platform section when the organisation is Frequent Research. */
export const FREQUENT_RESEARCH_PLATFORMS = ['Turntopinion', 'My Health Opinions', 'My Frequent Reward', 'Sample Page'];
