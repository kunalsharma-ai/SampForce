import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { masterKey, SEED_DEPARTMENTS, SEED_INDUSTRIES, tidyMasterName } from '@dealflow/types';

/**
 * Kunal's master lists (ADR 0128), built by scripts/master-data/build-profile-lists.mjs from SampLedge's own panel
 * profile apps: industries (sectors) with their departments, and departments with their job titles. Merged here with
 * the ready-made lists in @dealflow/types, Kunal's names winning where both have the same department.
 */
export interface ProfileLists {
  source: string;
  industries: { name: string; departments: string[] }[];
  departments: { name: string; active: boolean; designations: string[] }[];
}

let cache: ProfileLists | null = null;
/** The lists as shipped, with names tidied (broken characters, spacing, CEO for "Ceo"; ADR 0151). */
export function profileLists(): ProfileLists {
  if (!cache) {
    const raw = JSON.parse(gunzipSync(readFileSync(join(__dirname, '..', '..', 'assets', 'master-data', 'profile-lists.json.gz'))).toString('utf8')) as ProfileLists;
    cache = {
      source: raw.source,
      industries: raw.industries.map((i) => ({ name: tidyMasterName(i.name), departments: i.departments.map(tidyMasterName) })),
      departments: raw.departments.map((d) => ({ name: tidyMasterName(d.name), active: d.active, designations: d.designations.map(tidyMasterName) })),
    };
  }
  return cache;
}

/** Our earlier ready-made departments that Kunal's list has under another name. */
export const DEPARTMENT_ALIASES: Readonly<Record<string, string>> = {
  Sales: 'Sales & Business Development Department',
  'Business Development': 'Sales & Business Development Department',
  Marketing: 'Marketing & Proposals Department',
  Operations: 'Operation Department',
  'Project Management': 'Project & Program Management',
  'Human Resources': 'Human Resource Department',
  'Finance & Accounts': 'Accounts Department',
  'Information Technology': 'Information Technology Department',
  'Quality Assurance': 'Quality & Inspection Department',
  'Quality Control': 'Quality & Inspection Department',
  'Customer Support': 'Customer Success, Service & Operations',
  'Client Servicing': 'Customer Success, Service & Operations',
  Procurement: 'Procurement Department',
  'Vendor Management': 'Procurement Department',
  Administration: 'Administration & Facilities Department',
  'Legal & Compliance': 'Legal & Regulatory',
  Design: 'UX, Design & Architecture Department',
  'Supply Chain': 'Supply/Cold Chain & Logistics',
  'Medical & Clinical': 'Medical & Health Services',
  'Manufacturing & Production': 'Production Department',
  Security: 'Risk & Security Department',
  'Management & Leadership': 'Strategic & Top Management',
};

/** Sectors that are the same industry as a ready-made one under another name. */
const INDUSTRY_ALIASES: Readonly<Record<string, string>> = { 'I.T Sector': 'Information Technology', 'Pharmaceutical Sector': 'Pharmaceuticals' };

/** Words that make a sector name differ from the same industry in the ready-made list ("Mining Sector" = "Mining"). */
const sectorKey = (name: string) => masterKey(name.replace(/\b(sector services|services sector|sector|services|industry)\b/gi, ' '));

export interface SeedDepartment {
  name: string;
  active: boolean;
  designations: string[];
  industries: string[];
}

/** One list of industries and one of departments (with designations and industries), duplicates folded together. */
export function mergedSeed(): { industries: string[]; departments: SeedDepartment[] } {
  const lists = profileLists();
  const industries: string[] = [...SEED_INDUSTRIES];
  const seen = new Map(industries.map((n) => [sectorKey(n), n]));
  const industryName = new Map<string, string>();
  for (const i of lists.industries) {
    const alias = INDUSTRY_ALIASES[i.name];
    const hit = (alias && industries.includes(alias) ? alias : undefined) ?? seen.get(sectorKey(i.name)) ?? seen.get(masterKey(i.name));
    if (hit) industryName.set(i.name, hit);
    else {
      industries.push(i.name);
      seen.set(sectorKey(i.name), i.name);
      industryName.set(i.name, i.name);
    }
  }
  const depts = new Map<string, SeedDepartment>();
  const dept = (name: string, active = true) => {
    const k = masterKey(name);
    let d = depts.get(k);
    if (!d) depts.set(k, (d = { name, active, designations: [], industries: [] }));
    return d;
  };
  for (const d of lists.departments) dept(d.name, d.active).designations.push(...d.designations);
  for (const d of SEED_DEPARTMENTS) dept(DEPARTMENT_ALIASES[d.name] ?? d.name).designations.push(...d.designations);
  for (const i of lists.industries) for (const d of i.departments) dept(d).industries.push(industryName.get(i.name)!);
  for (const d of depts.values()) {
    const keys = new Set<string>();
    d.designations = d.designations.filter((n) => !keys.has(masterKey(n)) && keys.add(masterKey(n)));
    d.industries = [...new Set(d.industries)];
  }
  return { industries, departments: [...depts.values()] };
}
