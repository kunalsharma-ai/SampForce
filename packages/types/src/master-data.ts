import { z } from 'zod';
import { foldName } from './client-time';

/*
 * Master Data (ADR 0128): the shared lists behind every dropdown of the company and employee forms, and the
 * segmentation of the CRM's own companies and contacts by industry, department and designation.
 *
 * Companies and contacts stay the single source of truth: they keep the value's name (as they always did), and the
 * lists say which names are offered, how they relate (designation → department, state → country) and how often each
 * is used. Renaming a value can update the records that use it; deactivating hides it from the pickers only.
 */

export const MASTER_KINDS = [
  'INDUSTRY',
  'BUSINESS_CATEGORY',
  'COMPANY_TYPE',
  'COMPANY_SIZE',
  'DEPARTMENT',
  'DESIGNATION',
  'EMAIL_PATTERN',
  'COUNTRY',
  'STATE',
  'CITY',
] as const;
export type MasterKind = (typeof MASTER_KINDS)[number];

export const MASTER_KIND_LABELS: Record<MasterKind, string> = {
  INDUSTRY: 'Industries',
  BUSINESS_CATEGORY: 'Business categories',
  COMPANY_TYPE: 'Company types',
  COMPANY_SIZE: 'Company sizes',
  DEPARTMENT: 'Departments',
  DESIGNATION: 'Designations',
  EMAIL_PATTERN: 'Email patterns',
  COUNTRY: 'Countries',
  STATE: 'States & provinces',
  CITY: 'Cities',
};

/** One value, singular, for buttons ("Add industry"). */
export const MASTER_KIND_ONE: Record<MasterKind, string> = {
  INDUSTRY: 'industry',
  BUSINESS_CATEGORY: 'business category',
  COMPANY_TYPE: 'company type',
  COMPANY_SIZE: 'company size',
  DEPARTMENT: 'department',
  DESIGNATION: 'designation',
  EMAIL_PATTERN: 'email pattern',
  COUNTRY: 'country',
  STATE: 'state or province',
  CITY: 'city',
};

/** The places (states, cities) and countries here are the workspace's own additions to the shipped geographic data. */
export const GEO_MASTER_KINDS = ['COUNTRY', 'STATE', 'CITY'] as const satisfies readonly MasterKind[];
export const isGeoKind = (k: MasterKind): k is (typeof GEO_MASTER_KINDS)[number] => (GEO_MASTER_KINDS as readonly string[]).includes(k);

/** The key duplicate checks and record matching use: accents, case and punctuation folded ("R&D" = "r d"). */
export const masterKey = (name: string): string => foldName(name.replace(/&/g, ' and '));

/** Where a value belongs, part of its identity: '' for most lists, the country for a state, country:state for a city. */
export function masterScope(kind: MasterKind, countryCode?: string | null, regionCode?: string | null): string {
  if (kind === 'STATE') return (countryCode ?? '').toUpperCase();
  if (kind === 'CITY') return `${(countryCode ?? '').toUpperCase()}:${masterKey(regionCode ?? '')}`;
  return '';
}

export interface MasterValueRow {
  id: string;
  kind: MasterKind;
  name: string;
  code: string | null;
  countryCode: string | null;
  /** States: their own code. Cities: the state (code or name) they are in. */
  regionCode: string | null;
  /** Designations: their departments. Departments: their industries. */
  parentIds: string[];
  /**
   * Other ways the same value is written ("CEO" for Chief Executive Officer, "Sales Head" for Head of Sales). Imports
   * and matching treat them as this value. Job titles were merged into designations this way (ADR 0151).
   */
  aliases: string[];
  pattern: string | null;
  minValue: number | null;
  maxValue: number | null;
  description: string | null;
  color: string | null;
  position: number;
  active: boolean;
  builtIn: boolean;
  /** seed (ready-made), user (added by someone), import (from a file), record (taken from existing records). */
  source: 'seed' | 'user' | 'import' | 'record';
  /** Records that use the value: companies for company lists, contacts for department and designation. */
  usage: number;
  createdBy: string | null;
  updatedBy: string | null;
  updatedAt: string;
}

/** A value used on records that no list has: shown so it can be added (or the records corrected). */
export interface MasterUnlisted {
  name: string;
  usage: number;
}

export interface MasterListResponse {
  kind: MasterKind;
  rows: MasterValueRow[];
  /** Only when `withUnlisted` was asked: values on records that are not in the list. */
  unlisted?: MasterUnlisted[];
  canManage: boolean;
  canAdd: boolean;
}

const name = z.string().trim().min(1, 'Enter a name').max(160, 'Use 160 characters or fewer');
const countryCode = z.string().trim().regex(/^[A-Za-z]{2}$|^X[A-Z0-9-]{1,8}$/, 'Choose a country').transform((s) => s.toUpperCase());

/** The placeholders an email pattern may use; {firstinitial} and {lastinitial} are aliases of {f} and {l}. */
export const EMAIL_PATTERN_PLACEHOLDERS = ['first', 'last', 'middle', 'f', 'l', 'm', 'firstinitial', 'lastinitial', 'fullname'] as const;

/**
 * Normalises a typed pattern: strips an "@domain" part, maps the aliases ({firstname}, {firstinitial}...), and checks
 * it has at least one name placeholder and only characters an address may have. Null when it is not usable.
 */
export function normaliseEmailPattern(input: string): string | null {
  let p = input.trim().toLowerCase().replace(/\s+/g, '');
  p = p.replace(/@.*$/, '');
  p = p
    .replace(/\{firstname\}/g, '{first}')
    .replace(/\{lastname\}/g, '{last}')
    .replace(/\{middlename\}/g, '{middle}')
    .replace(/\{firstinitial\}/g, '{f}')
    .replace(/\{lastinitial\}/g, '{l}')
    .replace(/\{middleinitial\}/g, '{m}')
    .replace(/\{full\}/g, '{fullname}');
  if (!p || p.length > 80) return null;
  const tokens = [...p.matchAll(/\{([a-z]+)\}/g)].map((m) => m[1]!);
  if (!tokens.length || tokens.some((t) => !['first', 'last', 'middle', 'f', 'l', 'm', 'fullname'].includes(t))) return null;
  const rest = p.replace(/\{[a-z]+\}/g, '');
  if (!/^[a-z0-9._+-]*$/.test(rest)) return null;
  if (/^[.]|[.]$|\.\./.test(p.replace(/\{[a-z]+\}/g, 'x'))) return null;
  return p;
}

const plainName = (s: string | null | undefined) =>
  (s ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z]/g, '');

/**
 * The part before @ that a pattern gives a person, or null when a name part it needs is missing. Works for any
 * normalised pattern, ready-made or custom.
 */
export function applyEmailPattern(pattern: string, first: string | null | undefined, last: string | null | undefined, middle?: string | null): string | null {
  const f = plainName(first);
  const l = plainName(last);
  const m = plainName(middle);
  const needs = (t: string) => pattern.includes(`{${t}}`);
  if ((needs('first') || needs('f') || needs('fullname')) && !f) return null;
  if ((needs('last') || needs('l') || needs('fullname')) && !l) return null;
  if ((needs('middle') || needs('m')) && !m) return null;
  const out = pattern
    .replace(/\{fullname\}/g, `${f}${l}`)
    .replace(/\{first\}/g, f)
    .replace(/\{last\}/g, l)
    .replace(/\{middle\}/g, m)
    .replace(/\{f\}/g, f.slice(0, 1))
    .replace(/\{l\}/g, l.slice(0, 1))
    .replace(/\{m\}/g, m.slice(0, 1));
  return out || null;
}

export const masterValueInputSchema = z
  .object({
    kind: z.enum(MASTER_KINDS),
    name,
    code: z.string().trim().max(20).nullish(),
    countryCode: countryCode.nullish(),
    regionCode: z.string().trim().max(120).nullish(),
    parentIds: z.array(z.string().uuid()).max(20).default([]),
    /** Departments by name, for a designation added inline from the employee form (created when missing). */
    parentNames: z.array(name).max(20).optional(),
    aliases: z.array(name).max(50).optional(),
    pattern: z.string().trim().max(120).nullish(),
    minValue: z.number().int().min(0).max(100_000_000).nullish(),
    maxValue: z.number().int().min(0).max(100_000_000).nullish(),
    description: z.string().trim().max(500).nullish(),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #2563eb').nullish(),
    active: z.boolean().default(true),
  })
  .superRefine((v, ctx) => {
    if (v.kind === 'EMAIL_PATTERN' && !normaliseEmailPattern(v.pattern ?? v.name)) {
      ctx.addIssue({ code: 'custom', path: ['pattern'], message: 'Use placeholders like {first}.{last}, with letters, digits, dots, dashes or underscores between them.' });
    }
    if ((v.kind === 'STATE' || v.kind === 'CITY') && !v.countryCode) ctx.addIssue({ code: 'custom', path: ['countryCode'], message: 'Choose a country' });
    if (v.kind === 'COUNTRY' && !v.code) ctx.addIssue({ code: 'custom', path: ['code'], message: 'Enter a country code' });
    if (v.minValue != null && v.maxValue != null && v.maxValue < v.minValue) ctx.addIssue({ code: 'custom', path: ['maxValue'], message: 'The largest size must be at least the smallest.' });
  });
export type MasterValueInput = z.input<typeof masterValueInputSchema>;

export const masterValueUpdateSchema = z.object({
  name: name.optional(),
  code: z.string().trim().max(20).nullish(),
  regionCode: z.string().trim().max(120).nullish(),
  parentIds: z.array(z.string().uuid()).max(20).optional(),
  aliases: z.array(name).max(50).optional(),
  pattern: z.string().trim().max(120).nullish(),
  minValue: z.number().int().min(0).max(100_000_000).nullish(),
  maxValue: z.number().int().min(0).max(100_000_000).nullish(),
  description: z.string().trim().max(500).nullish(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #2563eb').nullish(),
  active: z.boolean().optional(),
  /** When renaming: also change the companies or contacts that use the old name (default yes). */
  updateRecords: z.boolean().default(true),
});
export type MasterValueUpdate = z.input<typeof masterValueUpdateSchema>;

export const masterListQuerySchema = z.object({
  kind: z.enum(MASTER_KINDS),
  q: z.string().trim().max(80).optional(),
  /** Only active values (pickers); the admin panel asks for all. */
  active: z.enum(['true', 'false', 'all']).default('all'),
  countryCode: z.string().trim().max(10).optional(),
  regionCode: z.string().trim().max(120).optional(),
  parentId: z.string().uuid().optional(),
  withUsage: z.enum(['true', 'false']).default('false'),
  withUnlisted: z.enum(['true', 'false']).default('false'),
});
export type MasterListQuery = z.infer<typeof masterListQuerySchema>;

export const masterReorderSchema = z.object({ kind: z.enum(MASTER_KINDS), ids: z.array(z.string().uuid()).min(1).max(2000) });

// ───────────── Import ─────────────

/** One row of an import file after column mapping. Unknown columns are dropped by the page before sending. */
export const masterImportRowSchema = z.object({
  name: z.string().max(400).default(''),
  /** Department(s) of a designation, industries of a department: names, separated by ; or | in the file. */
  parent: z.string().max(800).optional(),
  /** Other names of the value (CEO for Chief Executive Officer), separated by ; or |. */
  aliases: z.string().max(800).optional(),
  country: z.string().max(120).optional(),
  state: z.string().max(160).optional(),
  code: z.string().max(40).optional(),
  pattern: z.string().max(160).optional(),
  description: z.string().max(800).optional(),
  minValue: z.string().max(20).optional(),
  maxValue: z.string().max(20).optional(),
  active: z.string().max(10).optional(),
});
export type MasterImportRow = z.input<typeof masterImportRowSchema>;

export const masterImportSchema = z.object({
  kind: z.enum(MASTER_KINDS),
  rows: z.array(masterImportRowSchema).min(1, 'The file has no rows').max(20_000, 'Import up to 20,000 rows at a time'),
  /** Commit: write the rows. Without it the import is only checked (the preview). */
  commit: z.boolean().default(false),
  /** Change existing values that the file describes differently (relations, codes, descriptions). Off by default. */
  overwrite: z.boolean().default(false),
  /** For a file of designations with their departments: create the departments that are missing. */
  createParents: z.boolean().default(true),
  fileName: z.string().max(200).optional(),
});
export type MasterImportInput = z.input<typeof masterImportSchema>;

export type MasterImportOutcome = 'new' | 'update' | 'same' | 'duplicate' | 'error';
export type MasterImportCode =
  | 'EMPTY'
  | 'TOO_LONG'
  | 'UNKNOWN_COUNTRY'
  | 'BAD_CODE'
  | 'SHIPPED_COUNTRY'
  | 'BAD_PATTERN'
  | 'UNKNOWN_DEPARTMENT'
  | 'UNKNOWN_INDUSTRY'
  | 'DUPLICATE'
  | 'DIFFERS'
  | 'CHANGES';
export interface MasterImportResultRow {
  /** 1-based row number in the file (after the heading row). */
  line: number;
  name: string;
  outcome: MasterImportOutcome;
  /** Why it was refused, what will change, or which earlier row it repeats (English, for the error file). */
  message: string | null;
  /** The same as a code and values, for the page to say in the reader's language. */
  code: MasterImportCode | null;
  params: Record<string, string | number>;
  /** The parents (departments, designation, country) found or to be created. */
  parents: string[];
}
export interface MasterImportResult {
  committed: boolean;
  counts: Record<MasterImportOutcome, number>;
  /** New parents the import creates (departments for designations). */
  newParents: string[];
  rows: MasterImportResultRow[];
}

// ───────────── Classification ─────────────

/** What the classifier knows: designations with their departments, and the other names of designations. */
export interface ClassifierData {
  designations: { name: string; departments: string[] }[];
  /** A designation's other names ("BDM" for Business Development Manager): the merged job titles (ADR 0151). */
  jobTitles: { name: string; designation: string }[];
  departments: string[];
}

export interface Classification {
  designation: string | null;
  department: string | null;
  /** exact: the title is a designation or a known job title; words: department words in the title only. */
  how: 'exact' | 'alias' | 'contains' | 'words' | null;
}

/**
 * Sorts a typed job title into a designation and department, by rules only (no AI):
 * 1. the title is a designation (or another name of one);
 * 2. the title contains a designation as whole words ("Senior Project Manager – APAC" → Senior Project Manager),
 *    the longest match winning;
 * 3. otherwise only the department, from department words in the title ("Marketing Lead" → Marketing).
 * A designation in several departments gives the department only when the title names one of them, or the
 * contact already has one of them; else the first.
 */
const DEPARTMENT_FILLER = new Set(['department', 'departments', 'services', 'service', 'sector', 'other', 'and']);

export function classifyTitle(title: string | null | undefined, data: ClassifierData, currentDepartment?: string | null): Classification {
  const t = masterKey(title ?? '');
  if (!t) return { designation: null, department: null, how: null };
  // Departments named in the title by their own words ("Marketing Wizard" → Marketing & Proposals Department);
  // generic words (department, services, and) and short ones do not count. Most shared words wins, then the shorter name.
  const closestDepartment = (names: readonly string[], text: string = t): string | null => {
    const exactWords = new Set(text.split(' '));
    const titleWords = new Set(text.split(' ').flatMap((w) => [w, w.replace(/(ing|er|s)$/, '')]));
    let best: { name: string; score: number } | null = null;
    for (const name of names) {
      const words = masterKey(name).split(' ').filter((w) => w.length > 3 && !DEPARTMENT_FILLER.has(w));
      // A whole word counts twice a shared stem, so "Marketing" prefers Marketing over Market Research.
      const score = words.reduce((n, w) => n + (exactWords.has(w) ? 2 : titleWords.has(w) || titleWords.has(w.replace(/(ing|er|ment|s)$/, '')) ? 1 : 0), 0);
      if (score > 0 && (!best || score > best.score || (score === best.score && name.length < best.name.length))) best = { name, score };
    }
    return best?.name ?? null;
  };
  const deptOf = (name: string): string | null => {
    const d = data.designations.find((x) => x.name === name);
    if (!d || !d.departments.length) return null;
    if (currentDepartment) {
      const cur = d.departments.find((x) => masterKey(x) === masterKey(currentDepartment));
      if (cur) return cur;
    }
    const named = d.departments.find((x) => ` ${t} `.includes(` ${masterKey(x)} `));
    // A short form ("HR Manager") names its department through the designation it means ("Human Resource Manager").
    return named ?? closestDepartment(d.departments) ?? closestDepartment(d.departments, masterKey(name)) ?? d.departments[0]!;
  };
  const exact = data.designations.find((d) => masterKey(d.name) === t);
  if (exact) return { designation: exact.name, department: deptOf(exact.name), how: 'exact' };
  const alias = data.jobTitles.find((j) => masterKey(j.name) === t);
  if (alias && data.designations.some((d) => d.name === alias.designation)) return { designation: alias.designation, department: deptOf(alias.designation), how: 'alias' };
  const padded = ` ${t} `;
  let best: { name: string; len: number } | null = null;
  for (const d of data.designations) {
    const k = masterKey(d.name);
    if (k.length > 3 && padded.includes(` ${k} `) && (!best || k.length > best.len)) best = { name: d.name, len: k.length };
  }
  for (const j of data.jobTitles) {
    const k = masterKey(j.name);
    if (k.length > 3 && padded.includes(` ${k} `) && (!best || k.length > best.len) && data.designations.some((d) => d.name === j.designation)) best = { name: j.designation, len: k.length };
  }
  if (best) return { designation: best.name, department: deptOf(best.name), how: 'contains' };
  const dept =
    [...data.departments].sort((a, b) => b.length - a.length).find((d) => {
      const k = masterKey(d);
      return k.length > 1 && k !== 'other' && padded.includes(` ${k} `);
    }) ?? closestDepartment(data.departments);
  return { designation: null, department: dept ?? null, how: dept ? 'words' : null };
}
