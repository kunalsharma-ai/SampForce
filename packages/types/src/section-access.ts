import { z } from 'zod';
import { FEATURE_BY_KEY, type FeatureKey, featureForPath, FEATURES, type FeatureGroup } from './features';

/*
 * Menu sections handed down (ADR 0135). The Super Workspace (and a manager, for its own executives) chooses for every
 * section of the menu and every Manager or Executive Workspace below it, with one click, one of:
 *
 *   Show    in the menu, used as its actions allow.
 *   Lock    in the menu, view only: it opens and can be read and exported, nothing in it is added, changed or deleted.
 *   Hide    out of the menu, search and shortcuts; still works where other pages use it (links from records).
 *   Remove  gone: out of the menu, the page says it was not given, and the API refuses it.
 *
 * Only what the Console Admin gave the organisation, and the workspace above has, can be shown: a section whose plan
 * feature the workspace above lacks is "Not available" in the grid. Limits only add up going down: a section a manager
 * was given locked is at least locked for its executives. The Super Workspace also renames menu sections for the whole
 * organisation (`menuLabels` on the tenant).
 *
 * A section backed by a plan feature (Companies, Deals, Tasks...) is removed by taking the feature away (the same
 * thing as unticking it in the Permission Center), and locked by narrowing the feature's actions to reading. A section
 * with no plan feature (Approvals, Recognition, Email Insights...) is enforced by its API paths below.
 */

export const SECTION_STATES = ['show', 'lock', 'hide', 'remove'] as const;
export type SectionState = (typeof SECTION_STATES)[number];
/** How strong a state is: a child never gets a weaker one than its parent. */
export const SECTION_STATE_RANK: Record<SectionState, number> = { show: 0, lock: 1, hide: 2, remove: 3 };
export const SECTION_STATE_LABEL: Record<SectionState, string> = { show: 'Show', lock: 'Lock', hide: 'Hide', remove: 'Remove' };
export const SECTION_STATE_HINT: Record<SectionState, string> = {
  show: 'In the menu, used as its actions allow.',
  lock: 'In the menu, view only: nothing in it can be added, changed or deleted.',
  hide: 'Not in the menu, search or shortcuts. Still works where other pages use it.',
  remove: 'Gone: not in the menu, the page cannot be opened and nothing in it works.',
};

/** A menu section's key: the sidebar module's slug ("home" for the Dashboard). */
export const sectionSlugSchema = z.string().regex(/^[a-z0-9-]{1,40}$/, 'Unknown section');

/** Sections every workspace keeps (the landing page and the person's own settings): they can only be renamed. */
export const ALWAYS_KEPT_SECTIONS: readonly string[] = ['home', 'settings'];

/** Where a section's menu entry leads when it is not /app/<slug>. */
const SECTION_HREF: Record<string, string> = { home: '/app', team: '/app/settings/workspaces' };
export const sectionHref = (slug: string): string => SECTION_HREF[slug] ?? `/app/${slug}`;

/** The plan feature behind a section, or null for a section that belongs to no plan feature. */
export function sectionFeature(slug: string): FeatureKey | null {
  return slug === 'home' ? null : featureForPath(sectionHref(slug));
}

/**
 * API paths (after /api/v1) of sections without a plan feature. Removed: every request under them is refused, except
 * reads when `readsElsewhere` (other pages show their data, such as the email status icons). Locked: every write is
 * refused. A section that has neither a feature nor paths here can be hidden or removed from the menu and its page, but
 * not locked: there is nothing to change in it.
 */
export const SECTION_API: Readonly<Record<string, { prefixes: readonly string[]; readsElsewhere?: true }>> = {
  approvals: { prefixes: ['/team-approvals'] },
  recognition: { prefixes: ['/recognition', '/pips'] },
  achievements: { prefixes: ['/achievements'], readsElsewhere: true },
  'team-status': { prefixes: ['/availability/team'] },
  'email-verifier': { prefixes: ['/email-verifier'], readsElsewhere: true },
  'email-insights': { prefixes: ['/email-insights'] },
  'my-organization': { prefixes: ['/organization', '/organization-shares'], readsElsewhere: true },
  integrations: { prefixes: ['/org-integrations'] },
  'communication-settings': { prefixes: ['/communication-settings'], readsElsewhere: true },
  billing: { prefixes: ['/billing'], readsElsewhere: true },
};

/** Whether a section can be locked (view only): it has a plan feature or API paths to refuse writes on. */
export const sectionLockable = (slug: string): boolean => !ALWAYS_KEPT_SECTIONS.includes(slug) && (!!sectionFeature(slug) || !!SECTION_API[slug]);

/** What a workspace above set on one workspace, per section. Shown sections have no entry. */
export type SectionAccessMap = Partial<Record<string, Exclude<SectionState, 'show'>>>;

/** What applies to a workspace in the end: its own choices and those of every workspace above it, together. */
export interface EffectiveSections {
  hidden: string[];
  locked: string[];
  removed: string[];
}
export const NO_SECTION_LIMITS: EffectiveSections = { hidden: [], locked: [], removed: [] };

/** A stored map, keeping only well-formed entries (documents from before ADR 0135 have none). */
export function parseSectionAccess(value: unknown): SectionAccessMap {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: SectionAccessMap = {};
  for (const [slug, state] of Object.entries(value as Record<string, unknown>)) {
    if (!sectionSlugSchema.safeParse(slug).success || ALWAYS_KEPT_SECTIONS.includes(slug)) continue;
    if (state === 'lock' || state === 'hide' || state === 'remove') out[slug] = state;
  }
  return out;
}

/** The parent's limits plus the workspace's own: limits only add up going down. */
export function combineSections(parent: EffectiveSections, own: SectionAccessMap): EffectiveSections {
  const hidden = new Set(parent.hidden);
  const locked = new Set(parent.locked);
  const removed = new Set(parent.removed);
  for (const [slug, state] of Object.entries(own)) {
    if (state === 'lock') locked.add(slug);
    if (state === 'hide') hidden.add(slug);
    if (state === 'remove') removed.add(slug);
  }
  return { hidden: [...hidden].sort(), locked: [...locked].sort(), removed: [...removed].sort() };
}

/** The actions a locked section keeps: reading, its reports and exporting what can be read. */
export const LOCKED_SECTION_ACTIONS = ['view', 'reports', 'export'] as const;

/** The feature and its subfeatures: what a section's lock or removal reaches. */
export function featureFamily(feature: FeatureKey): FeatureKey[] {
  return [feature, ...FEATURES.filter((f) => f.parent === feature).map((f) => f.key)];
}

/** Features taken away by removed sections (with their subfeatures). */
export function featuresRemovedBySections(sections: EffectiveSections): Set<FeatureKey> {
  const out = new Set<FeatureKey>();
  for (const slug of sections.removed) {
    const f = sectionFeature(slug);
    if (f) for (const k of featureFamily(f)) out.add(k);
  }
  return out;
}

/** Features whose actions locked sections narrow to reading (with their subfeatures). */
export function featuresLockedBySections(sections: EffectiveSections): Set<FeatureKey> {
  const out = new Set<FeatureKey>();
  for (const slug of sections.locked) {
    const f = sectionFeature(slug);
    if (f) for (const k of featureFamily(f)) out.add(k);
  }
  return out;
}

/**
 * The state a workspace has for a section, from its effective features and section limits. A feature-backed section
 * whose feature it lacks counts as removed.
 */
export function sectionStateOf(slug: string, features: readonly FeatureKey[], sections: EffectiveSections): SectionState {
  if (ALWAYS_KEPT_SECTIONS.includes(slug)) return 'show';
  const f = sectionFeature(slug);
  if (sections.removed.includes(slug) || (f && !features.includes(f))) return 'remove';
  if (sections.hidden.includes(slug)) return 'hide';
  if (sections.locked.includes(slug)) return 'lock';
  return 'show';
}

/**
 * The section whose API paths a request falls under, and whether the request is refused: removed (unless a read of
 * a section whose data other pages show) or a write to a locked one. `path` is after /api/v1, without the query.
 */
export function sectionRefusal(path: string, method: string, sections: EffectiveSections): { slug: string; why: 'removed' | 'locked' } | null {
  const read = method === 'GET' || method === 'HEAD';
  for (const [slug, api] of Object.entries(SECTION_API)) {
    if (!api.prefixes.some((p) => path === p || path.startsWith(`${p}/`))) continue;
    if (sections.removed.includes(slug) && !(read && api.readsElsewhere)) return { slug, why: 'removed' };
    if (sections.locked.includes(slug) && !read) return { slug, why: 'locked' };
  }
  return null;
}

/** One click in the grid, a row (one section for many workspaces) or a column (many sections for one workspace). */
export const putWorkspaceSectionsSchema = z
  .object({
    workspaceIds: z.array(z.string().uuid()).min(1).max(500),
    sections: z
      .record(sectionSlugSchema, z.enum(SECTION_STATES))
      .refine((s) => Object.keys(s).length > 0 && Object.keys(s).length <= 100, 'Choose between 1 and 100 sections'),
  })
  .strict();
export type PutWorkspaceSectionsInput = z.infer<typeof putWorkspaceSectionsSchema>;

/** The organisation's own names for menu sections. A null or empty name goes back to SampForce's name. */
export const MENU_LABEL_MAX = 40;
export const putMenuLabelsSchema = z
  .object({
    labels: z
      .record(sectionSlugSchema, z.string().trim().max(MENU_LABEL_MAX).nullable())
      .refine((s) => Object.keys(s).length > 0 && Object.keys(s).length <= 100, 'Rename between 1 and 100 sections'),
  })
  .strict();
export type PutMenuLabelsInput = z.infer<typeof putMenuLabelsSchema>;
export type MenuLabels = Partial<Record<string, string>>;

/** A stored set of names, keeping only well-formed ones. */
export function parseMenuLabels(value: unknown): MenuLabels {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: MenuLabels = {};
  for (const [slug, label] of Object.entries(value as Record<string, unknown>)) {
    if (!sectionSlugSchema.safeParse(slug).success || typeof label !== 'string') continue;
    const clean = label.trim().replace(/\s+/g, ' ').slice(0, MENU_LABEL_MAX);
    if (clean) out[slug] = clean;
  }
  return out;
}

/** What a sections change answers: the workspaces it changed, as the grid shows them. */
export interface WorkspaceSectionsResult {
  changed: number;
  /** When the change was made: every open SampForce of the organisation reloads what it may use. */
  accessStamp: string;
}

/** The module a section belongs to, for the grid's grouping when it has a plan feature. */
export const sectionGroup = (slug: string): FeatureGroup | null => {
  const f = sectionFeature(slug);
  return f ? FEATURE_BY_KEY[f].group : null;
};
