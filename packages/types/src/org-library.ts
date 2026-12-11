import { z } from 'zod';
import { SOCIAL_PLATFORMS, type SocialPlatform } from './company-enrichment';
import { ORG_CLIENT_ACCESS, ORG_DOCUMENT_STATUSES, ORG_DOCUMENT_VISIBILITIES, type OrgDocumentVisibility } from './my-organization';

/*
 * My Organization document library and websites (ADR 0152).
 *
 * Document library: the built-in categories of ADR 0100 and the organisation's own ones become folders that can hold
 * sub-folders (to any depth up to ORG_FOLDER_MAX_DEPTH), each with a description, an icon, its own order, who in the
 * team sees it and whether clients see it. A folder can be "country-wise": its documents are grouped by country (the
 * Master Data country list and flags), with chosen countries always listed. Every document may name a country, so
 * "Panel books > B2B panel books > India" holds as many documents (and versions) as needed. Titles need not be unique.
 *
 * Websites & digital presence: any number of website or brand profiles per organisation, each with its logo,
 * descriptions, features, USPs, audience, countries, business facts and its own social links. Nothing is built in for
 * any particular company; every organisation enters its own.
 */

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();
const textList = (max: number, items: number) =>
  z
    .array(z.string().trim().max(max))
    .max(items)
    .transform((list) => [...new Map(list.filter(Boolean).map((v) => [v.toLowerCase(), v])).values()])
    .optional();

/** A country of the Master Data list: an ISO 3166 code, or the X... code of a country a workspace added (ADR 0128). */
export const ORG_COUNTRY_CODE = /^(?:[A-Z]{2}|X[A-Z]{1,3}\d{0,3})$/;
const countryCode = z
  .string()
  .trim()
  .toUpperCase()
  .transform((v) => (v === '' ? null : v))
  .pipe(z.string().regex(ORG_COUNTRY_CODE, 'Pick a country').nullable())
  .nullable()
  .optional();
const countryList = (items: number) =>
  z
    .array(z.string().trim().toUpperCase().regex(ORG_COUNTRY_CODE, 'Pick a country'))
    .max(items)
    .transform((list) => [...new Set(list)])
    .optional();

// ───────────── Folders ─────────────

/** Folders nest this deep at most: Panel books > B2B panel books > Region > ... */
export const ORG_FOLDER_MAX_DEPTH = 6;
/** Folders an organisation can have in all: far more than anyone needs, low enough to keep every page fast. */
export const ORG_FOLDER_MAX = 2000;

export const ORG_FOLDER_ICONS = ['folder', 'book', 'globe', 'briefcase', 'presentation', 'shield', 'award', 'file', 'users', 'heart', 'chart', 'image', 'video', 'scale', 'building', 'star'] as const;
export type OrgFolderIcon = (typeof ORG_FOLDER_ICONS)[number];

/** A folder key: a built-in category key (ADR 0100) or `custom:<id>`. */
export const orgFolderKeySchema = z.string().trim().min(1).max(60).regex(/^(?:[a-z_]{2,30}|custom:[0-9a-f-]{36})$/, 'Pick a folder');

const folderFields = {
  description: text(1000),
  icon: z.enum(ORG_FOLDER_ICONS).nullable().optional(),
  /** Group documents by country, with `countries` always listed (even before they have documents). */
  byCountry: z.boolean().optional(),
  countries: countryList(300),
  /** Who in the team sees the folder and everything in it. */
  visibility: z.enum(ORG_DOCUMENT_VISIBILITIES).optional(),
  /** False hides the folder and everything in it from the Client Workspace, whatever each document says. */
  clientVisible: z.boolean().optional(),
};

export const orgFolderInputSchema = z
  .object({
    label: z.string().trim().min(1, 'Name the folder').max(80),
    /** The folder this one goes in; null or missing for a top-level folder. */
    parentKey: orgFolderKeySchema.nullable().optional(),
    ...folderFields,
  })
  .strict();
export type OrgFolderInput = z.input<typeof orgFolderInputSchema>;

export const orgFolderUpdateSchema = z
  .object({
    label: z.string().trim().min(1, 'Name the folder').max(80).optional(),
    /** Move the folder (folders you created only; built-in ones stay at the top). */
    parentKey: orgFolderKeySchema.nullable().optional(),
    /** Built-in folders cannot be deleted; they can be hidden, and their documents move to Additional documents. */
    hidden: z.boolean().optional(),
    ...folderFields,
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Change at least one thing');
export type OrgFolderUpdate = z.input<typeof orgFolderUpdateSchema>;

export const orgFolderOrderSchema = z.object({ parentKey: orgFolderKeySchema.nullable().optional(), keys: z.array(orgFolderKeySchema).min(1).max(500) }).strict();
export type OrgFolderOrder = z.input<typeof orgFolderOrderSchema>;

/** A folder as every screen shows it. Built-in and custom folders look the same; `builtin` says which it is. */
export interface OrgFolder {
  key: string;
  /** The custom folder's id; null for a built-in one. */
  id: string | null;
  label: string;
  description: string | null;
  icon: OrgFolderIcon | null;
  parentKey: string | null;
  builtin: boolean;
  /** Same as !builtin, kept for the category pickers of ADR 0134. */
  custom: boolean;
  byCountry: boolean;
  countries: string[];
  visibility: OrgDocumentVisibility;
  clientVisible: boolean;
  /** A built-in folder the organisation hid (only listed for people who can edit). */
  hidden: boolean;
  sortOrder: number;
  depth: number;
  /** Labels from the top folder down to this one. */
  path: string[];
  /** Documents directly in the folder, and in it and every folder inside it. */
  documents: number;
  totalDocuments: number;
  /** Folders directly inside it. */
  children: number;
}

/** "Panel books > B2B panel books": a folder's place, for labels and search. */
export const orgFolderPathLabel = (path: string[]) => path.join(' › ');

/**
 * Ready-made folder sets anyone can start from (nothing in them is about one company). Countries are ISO codes so the
 * flags and names come from the Master Data country list.
 */
export const ORG_FOLDER_TEMPLATES = {
  panel_books: {
    label: 'Panel books',
    description: 'Panel books by audience, with one collection per country.',
    icon: 'book',
    countries: ['IN', 'US', 'GB', 'DE', 'FR', 'AE', 'SA', 'AU', 'SG', 'ID'],
    children: ['B2B panel books', 'B2C panel books', 'Healthcare panel books', 'Consumer panel books', 'Professional panel books'],
  },
  sales_kit: {
    label: 'Sales kit',
    description: 'What the team sends to prospects, kept in one place.',
    icon: 'briefcase',
    countries: [],
    children: ['Proposals', 'Rate cards', 'Capability decks', 'Client testimonials'],
  },
} as const satisfies Record<string, { label: string; description: string; icon: OrgFolderIcon; countries: readonly string[]; children: readonly string[] }>;
export type OrgFolderTemplate = keyof typeof ORG_FOLDER_TEMPLATES;
export const ORG_FOLDER_TEMPLATE_KEYS = Object.keys(ORG_FOLDER_TEMPLATES) as OrgFolderTemplate[];
export const orgFolderTemplateSchema = z.object({ template: z.enum(ORG_FOLDER_TEMPLATE_KEYS as [OrgFolderTemplate, ...OrgFolderTemplate[]]), parentKey: orgFolderKeySchema.nullable().optional() }).strict();

// ───────────── Documents in bulk ─────────────

export const ORG_BULK_MAX = 500;
/** A ZIP of several documents: at most this many files and bytes, so one download cannot tie up the server. */
export const ORG_ZIP_MAX_FILES = 200;
export const ORG_ZIP_MAX_BYTES = 500 * 1024 * 1024;

const ids = z.array(z.string().uuid()).min(1, 'Choose at least one document').max(ORG_BULK_MAX);

export const orgDocumentBulkSchema = z
  .union([
    z.object({ action: z.literal('move'), ids, category: orgFolderKeySchema }).strict(),
    z
      .object({
        action: z.literal('update'),
        ids,
        countryCode: countryCode,
        visibility: z.enum(ORG_DOCUMENT_VISIBILITIES).optional(),
        clientAccess: z.enum(ORG_CLIENT_ACCESS).optional(),
        status: z.enum(ORG_DOCUMENT_STATUSES).optional(),
        addTags: textList(40, 20),
      })
      .strict(),
  ])
  .refine((v) => v.action === 'move' || v.countryCode !== undefined || !!v.visibility || !!v.clientAccess || !!v.status || !!v.addTags?.length, 'Change at least one thing');
export type OrgDocumentBulk = z.input<typeof orgDocumentBulkSchema>;
export const orgDocumentBulkDeleteSchema = z.object({ ids }).strict();

export interface OrgBulkResult {
  /** Documents changed. */
  changed: number;
  /** Documents left as they were, with why (one line each, at most 20). */
  skipped: { id: string; title: string; reason: string }[];
}

// ───────────── Websites & digital presence ─────────────

export const ORG_WEBSITE_CATEGORIES = ['corporate', 'panel', 'community', 'product', 'platform', 'brand', 'marketplace', 'blog', 'app', 'other'] as const;
export type OrgWebsiteCategory = (typeof ORG_WEBSITE_CATEGORIES)[number];
export const ORG_WEBSITE_CATEGORY_LABELS: Record<OrgWebsiteCategory, string> = {
  corporate: 'Corporate website',
  panel: 'Panel website',
  community: 'Community',
  product: 'Product',
  platform: 'Platform',
  brand: 'Brand',
  marketplace: 'Marketplace',
  blog: 'Blog or media',
  app: 'App',
  other: 'Other',
};

export const ORG_WEBSITE_STATUSES = ['ACTIVE', 'INACTIVE'] as const;
export type OrgWebsiteStatus = (typeof ORG_WEBSITE_STATUSES)[number];

/** The platforms offered first, in this order; the rest of SOCIAL_PLATFORMS follow, then a platform of your own. */
export const ORG_WEBSITE_SOCIALS_FIRST: SocialPlatform[] = ['linkedin', 'facebook', 'instagram', 'youtube', 'x', 'whatsapp', 'pinterest'];
export const ORG_WEBSITE_SOCIALS = [...ORG_WEBSITE_SOCIALS_FIRST, ...SOCIAL_PLATFORMS.filter((p) => !ORG_WEBSITE_SOCIALS_FIRST.includes(p)), 'custom'] as const;
export type OrgWebsiteSocial = SocialPlatform | 'custom';

/** The address a platform's links must be on, so a Facebook field cannot hold an Instagram link by mistake. */
export const SOCIAL_HOSTS: Record<SocialPlatform, string[]> = {
  linkedin: ['linkedin.com', 'lnkd.in'],
  x: ['x.com', 'twitter.com'],
  facebook: ['facebook.com', 'fb.com', 'fb.me'],
  instagram: ['instagram.com', 'instagr.am'],
  youtube: ['youtube.com', 'youtu.be'],
  tiktok: ['tiktok.com'],
  github: ['github.com'],
  threads: ['threads.net', 'threads.com'],
  pinterest: ['pinterest.com', 'pin.it', 'pinterest.co.uk', 'pinterest.in'],
  xing: ['xing.com'],
  crunchbase: ['crunchbase.com'],
  glassdoor: ['glassdoor.com', 'glassdoor.co.in', 'glassdoor.co.uk'],
  whatsapp: ['wa.me', 'whatsapp.com', 'api.whatsapp.com'],
  telegram: ['t.me', 'telegram.me'],
  vimeo: ['vimeo.com'],
  medium: ['medium.com'],
};
/** Where a bare handle ("@brand" or "brand") goes on each platform. */
const HANDLE_URL: Partial<Record<SocialPlatform, (h: string) => string>> = {
  linkedin: (h) => `https://www.linkedin.com/company/${h}`,
  x: (h) => `https://x.com/${h}`,
  facebook: (h) => `https://www.facebook.com/${h}`,
  instagram: (h) => `https://www.instagram.com/${h}`,
  youtube: (h) => `https://www.youtube.com/@${h}`,
  tiktok: (h) => `https://www.tiktok.com/@${h}`,
  github: (h) => `https://github.com/${h}`,
  threads: (h) => `https://www.threads.net/@${h}`,
  pinterest: (h) => `https://www.pinterest.com/${h}`,
  telegram: (h) => `https://t.me/${h}`,
  medium: (h) => `https://medium.com/@${h}`,
  vimeo: (h) => `https://vimeo.com/${h}`,
};

/**
 * A social link from what someone typed: a full address, an address without https://, a handle (@brand) or, for
 * WhatsApp, a phone number. Returns the address, or the reason it is not one.
 */
export function normalizeSocialLink(platform: OrgWebsiteSocial, raw: string): { url: string } | { error: string } {
  const v = raw.trim();
  if (!v) return { error: 'Enter the address or handle' };
  if (platform === 'whatsapp' && /^\+?[0-9 ().-]{7,}$/.test(v)) return { url: `https://wa.me/${v.replace(/\D/g, '')}` };
  // "@brand", or "brand" with no dot (an address always has one), is a handle.
  const handle = /^@?([A-Za-z0-9._-]{2,80})$/.exec(v);
  const toUrl = platform === 'custom' ? undefined : HANDLE_URL[platform];
  if (handle && toUrl && (v.startsWith('@') || !v.includes('.'))) return { url: toUrl(handle[1]!) };
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(v) ? v : `https://${v}`;
  let u: URL;
  try {
    u = new URL(withScheme);
  } catch {
    return { error: 'Enter a valid web address or handle' };
  }
  if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.')) return { error: 'Enter a valid web address or handle' };
  if (platform !== 'custom') {
    const host = u.hostname.toLowerCase();
    const ok = SOCIAL_HOSTS[platform].some((h) => host === h || host.endsWith(`.${h}`));
    if (!ok) return { error: `This is not a ${SOCIAL_PLATFORM_NAMES[platform]} address` };
  }
  return { url: u.toString() };
}
const SOCIAL_PLATFORM_NAMES: Record<SocialPlatform, string> = {
  linkedin: 'LinkedIn',
  x: 'X (Twitter)',
  facebook: 'Facebook',
  instagram: 'Instagram',
  youtube: 'YouTube',
  tiktok: 'TikTok',
  github: 'GitHub',
  threads: 'Threads',
  pinterest: 'Pinterest',
  xing: 'XING',
  crunchbase: 'Crunchbase',
  glassdoor: 'Glassdoor',
  whatsapp: 'WhatsApp',
  telegram: 'Telegram',
  vimeo: 'Vimeo',
  medium: 'Medium',
};

export const orgWebsiteSocialSchema = z
  .object({
    platform: z.enum(ORG_WEBSITE_SOCIALS as unknown as [OrgWebsiteSocial, ...OrgWebsiteSocial[]]),
    /** The name of a platform of your own (custom only). */
    label: text(60),
    url: z.string().trim().min(1, 'Enter the address or handle').max(500),
  })
  .strict()
  .transform((s, ctx) => {
    if (s.platform === 'custom' && !s.label) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Name the platform', path: ['label'] });
    const n = normalizeSocialLink(s.platform, s.url);
    if ('error' in n) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: n.error, path: ['url'] });
      return z.NEVER;
    }
    return { platform: s.platform, label: s.platform === 'custom' ? (s.label ?? null) : null, url: n.url };
  });
export type OrgWebsiteSocialLink = { platform: OrgWebsiteSocial; label: string | null; url: string };

const webUrl = z
  .string()
  .trim()
  .min(1, 'Enter the website address')
  .max(500)
  .transform((v) => (/^[a-z][a-z0-9+.-]*:\/\//i.test(v) ? v : `https://${v}`))
  .pipe(
    z
      .string()
      .url('Enter a valid web address')
      .refine((v) => /^https?:\/\/[^/\s]+\.[^/\s]+/i.test(v), 'Enter a valid web address, for example https://example.com'),
  );

export const orgFactSchema = z.object({ label: z.string().trim().min(1, 'Name it').max(60), value: z.string().trim().min(1, 'Enter a value').max(200) }).strict();
export type OrgFact = z.infer<typeof orgFactSchema>;

const hexColor = z
  .string()
  .trim()
  .transform((v) => (v === '' ? null : v))
  .pipe(z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #1F6FEB').nullable())
  .nullable()
  .optional();

const websiteFields = {
  tagline: text(160),
  shortDescription: text(400),
  description: text(10000),
  category: z.enum(ORG_WEBSITE_CATEGORIES).optional(),
  features: textList(200, 30),
  usps: textList(200, 30),
  targetAudience: text(500),
  countries: countryList(300),
  worldwide: z.boolean().optional(),
  facts: z.array(orgFactSchema).max(20).optional(),
  socials: z.array(orgWebsiteSocialSchema).max(30).optional(),
  status: z.enum(ORG_WEBSITE_STATUSES).optional(),
  brandColor: hexColor,
  clientAccess: z.enum(['INTERNAL', 'ALL', 'SELECTED']).optional(),
  clientIds: z.array(z.string().uuid()).max(500).optional(),
};

export const orgWebsiteInputSchema = z
  .object({ name: z.string().trim().min(1, 'Enter the website or brand name').max(120), url: webUrl, ...websiteFields })
  .strict();
export type OrgWebsiteInput = z.input<typeof orgWebsiteInputSchema>;
export const orgWebsiteUpdateSchema = z
  .object({ name: z.string().trim().min(1, 'Enter the website or brand name').max(120).optional(), url: webUrl.optional(), ...websiteFields })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Change at least one thing');
export type OrgWebsiteUpdate = z.input<typeof orgWebsiteUpdateSchema>;
export const orgWebsiteOrderSchema = z.object({ ids: z.array(z.string().uuid()).min(1).max(500) }).strict();

export interface OrgWebsite {
  id: string;
  name: string;
  url: string;
  /** The address without https:// and www, for showing. */
  domain: string;
  tagline: string | null;
  shortDescription: string | null;
  description: string | null;
  category: OrgWebsiteCategory;
  features: string[];
  usps: string[];
  targetAudience: string | null;
  countries: string[];
  worldwide: boolean;
  facts: OrgFact[];
  socials: OrgWebsiteSocialLink[];
  status: OrgWebsiteStatus;
  brandColor: string | null;
  logoUrl: string | null;
  sortOrder: number;
  clientAccess: 'INTERNAL' | 'ALL' | 'SELECTED';
  clientIds: string[];
  createdAt: string;
  updatedAt: string;
  updatedBy: { id: string; name: string } | null;
}

/** At most this many profiles per organisation (5 today for most, 15 or more for some; this is a sanity limit). */
export const ORG_WEBSITE_MAX = 200;

// ───────────── Section settings ─────────────

export const ORG_WEBSITE_LAYOUTS = ['cards', 'list'] as const;
export type OrgWebsiteLayout = (typeof ORG_WEBSITE_LAYOUTS)[number];

/** How the two sections are named and shown, in My Organization and the Client Workspace. */
export const orgPresentationSettingsSchema = z
  .object({
    websitesTitle: text(80),
    websitesIntro: text(500),
    websitesLayout: z.enum(ORG_WEBSITE_LAYOUTS).optional(),
    /** The websites section in the Client Workspace. */
    websitesForClients: z.boolean().optional(),
    libraryTitle: text(80),
    libraryIntro: text(500),
    /** The document library section (folders you created) in the Client Workspace. */
    libraryForClients: z.boolean().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Change at least one thing');
export type OrgPresentationSettingsInput = z.input<typeof orgPresentationSettingsSchema>;

export interface OrgPresentationSettings {
  websitesTitle: string | null;
  websitesIntro: string | null;
  websitesLayout: OrgWebsiteLayout;
  websitesForClients: boolean;
  libraryTitle: string | null;
  libraryIntro: string | null;
  libraryForClients: boolean;
}
export const DEFAULT_PRESENTATION_SETTINGS: OrgPresentationSettings = {
  websitesTitle: null,
  websitesIntro: null,
  websitesLayout: 'cards',
  websitesForClients: true,
  libraryTitle: null,
  libraryIntro: null,
  libraryForClients: true,
};

/** The address without the scheme, www and a trailing slash. */
export function websiteDomain(url: string): string {
  return url.replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/$/, '');
}
