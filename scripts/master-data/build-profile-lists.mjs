#!/usr/bin/env node
/**
 * Builds the Master Data lists Kunal supplied (ADR 0128) from the option files of SampLedge's own panel profile apps
 * (My Frequent Rewards profile v4.1, cross-checked with Turn2Opinion v6 and My Health Opinions v2/v3, which share the
 * same lists). Run it with the unpacked app folders; it reads data only and never runs the apps:
 *
 *   node scripts/master-data/build-profile-lists.mjs <mfr-profile/public/data/o> <mho-patient/public/data>
 *
 * Writes:
 * - apps/api/assets/master-data/profile-lists.json.gz: industries (sectors) with their departments, and departments
 *   with their job titles (designations). Loaded into each workspace's Master Data on first use.
 * - apps/api/assets/geo/extra-places.json.gz: states and cities from those lists that the shipped geo data
 *   (scripts/geo) does not have. The geo API adds them after the shipped places.
 *
 * Names are tidied (spacing, obvious typos, duplicated words) and de-duplicated ignoring case and accents.
 */
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const [optionsDir, mhoDir] = process.argv.slice(2);
if (!optionsDir) {
  console.error('usage: build-profile-lists.mjs <mfr options dir (o)> [<mho patient data dir>]');
  process.exit(1);
}
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

const fold = (s) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
const label = (x) => (Array.isArray(x) ? x[0] : x);

/** Typos and doubled words in the source lists, fixed once here. */
const FIX = {
  'Banking & Finance Department Department': 'Banking & Finance Department',
  'Banking and Finance Department': 'Banking & Finance Department',
  'Risk & Risk & Security Department': 'Risk & Security Department',
  'Food & Bevarage Department': 'Food & Beverage Department',
  'Administration & Facilities department': 'Administration & Facilities Department',
  'Store & warehousing Department': 'Store & Warehousing Department',
  'Fertilizerrs & Pesticides': 'Fertilizers & Pesticides',
  'Creative & cultural Services Sector': 'Creative & Cultural Services Sector',
  'Electric power Sector': 'Electric Power Sector',
  'Industrial robot Sector': 'Industrial Robot Sector',
  'Mass media Services': 'Mass Media Services',
  'News media Services': 'News Media Services',
  'Pulp and paper Sector': 'Pulp and Paper Sector',
  'Real estate Sector Services': 'Real Estate Sector Services',
  'Video game Sector Services': 'Video Game Sector Services',
  'Professional services': 'Professional Services',
};
const tidy = (raw) => {
  const s = String(raw).replace(/ /g, ' ').replace(/\s+/g, ' ').replace(/\s*,\s*/g, ', ').trim();
  return FIX[s] ?? s;
};

/** Statuses of a person (military service, family), not departments of a company: kept, but turned off. */
const NOT_DEPARTMENTS = new Set([
  'Active Duty', 'Considering Joining', 'Individual Ready Reserve', 'Military Enthusiast', 'National Guard', 'Other Family Member',
  'Other Military Program', 'Reservist - Active', 'Retired Military', 'Service Academy', 'Spouse - Active Duty', 'Spouse - Reserve/Guard',
  'Spouse - Retired Military', 'Spouse - Veteran', 'Veteran',
].map(fold));

function merged(dir) {
  const out = {};
  for (const f of readdirSync(dir)) if (f.endsWith('.json')) Object.assign(out, JSON.parse(readFileSync(join(dir, f), 'utf8')));
  return out;
}

// ── Industries → departments ──
const industries = new Map(); // fold → { name, departments: Map(fold → name) }
for (const [ind, depts] of Object.entries(merged(join(optionsDir, 'department')))) {
  const name = tidy(ind);
  const entry = industries.get(fold(name)) ?? { name, departments: new Map() };
  for (const d of depts) {
    const dn = tidy(label(d));
    entry.departments.set(fold(dn), dn);
  }
  industries.set(fold(name), entry);
}

// ── Departments → job titles ──
const departments = new Map(); // fold → { name, titles: Map }
const addTitles = (dept, titles) => {
  const name = tidy(dept);
  const entry = departments.get(fold(name)) ?? { name, titles: new Map() };
  for (const t of titles) {
    const tn = tidy(label(t));
    if (tn && !entry.titles.has(fold(tn))) entry.titles.set(fold(tn), tn);
  }
  departments.set(fold(name), entry);
};
for (const [dept, titles] of Object.entries(merged(join(optionsDir, 'jobrole')))) addTitles(dept, titles);
let mhoAdded = 0;
if (mhoDir) {
  // My Health Opinions names its job files by department slug; the patient questions map slug → department.
  const questions = JSON.parse(readFileSync(join(mhoDir, 'patient.json'), 'utf8')).questions;
  const bySlug = new Map(questions.department.options.map((o) => [o[1], o[0]]));
  for (const f of readdirSync(join(mhoDir, 'jobs'))) {
    const dept = bySlug.get(f.replace(/\.json$/, ''));
    if (!dept) continue;
    const before = departments.get(fold(tidy(dept)))?.titles.size ?? 0;
    addTitles(dept, JSON.parse(readFileSync(join(mhoDir, 'jobs', f), 'utf8')));
    mhoAdded += (departments.get(fold(tidy(dept)))?.titles.size ?? 0) - before;
  }
}
// Departments an industry names but no job list has.
for (const i of industries.values()) for (const d of i.departments.values()) if (!departments.has(fold(d))) departments.set(fold(d), { name: d, titles: new Map() });

const lists = {
  source: 'SampLedge panel profile apps: My Frequent Rewards v4.1 (main), Turn2Opinion v6, My Health Opinions v2/v3',
  industries: [...industries.values()].map((i) => ({ name: i.name, departments: [...i.departments.values()] })),
  departments: [...departments.values()].map((d) => ({ name: d.name, active: !NOT_DEPARTMENTS.has(fold(d.name)), designations: [...d.titles.values()] })),
};

// ── States and cities the shipped geo data lacks ──
const shippedRegions = JSON.parse(gunzipSync(readFileSync(join(root, 'apps/api/assets/geo/regions.json.gz'))).toString('utf8'));
const shippedCities = JSON.parse(gunzipSync(readFileSync(join(root, 'apps/api/assets/geo/cities.json.gz'))).toString('utf8'));
const extra = { regions: {}, cities: {} };
let stateCount = 0;
let cityCount = 0;
const regionNames = new Map(); // `${cc}|${code}` → name, for every region (shipped or extra)
for (const [cc, rows] of Object.entries(shippedRegions)) for (const [code, name] of rows) regionNames.set(`${cc}|${code}`, name);
for (const [cc, states] of Object.entries(merged(join(optionsDir, 'state')))) {
  const have = new Set((shippedRegions[cc] ?? []).flatMap(([code, name]) => [fold(name), `#${code.toUpperCase()}`]));
  for (const [rawName, iso] of states) {
    const name = tidy(rawName);
    const code = String(iso).split('-').slice(1).join('-').toUpperCase();
    if (!regionNames.has(`${cc}|${code}`)) regionNames.set(`${cc}|${code}`, name);
    if (have.has(fold(name)) || have.has(`#${code}`)) continue;
    have.add(fold(name));
    (extra.regions[cc] ??= []).push([code, name, '']);
    stateCount++;
  }
}
const cityHave = new Map();
for (const [cc, rows] of Object.entries(shippedCities)) cityHave.set(cc, new Set(rows.map(([name, region]) => `${region}|${fold(name)}`).concat(rows.map(([name]) => fold(name)))));
for (const [iso, cities] of Object.entries(merged(join(optionsDir, 'city')))) {
  const [cc, ...rest] = iso.split('-');
  const region = rest.join('-').toUpperCase();
  const have = cityHave.get(cc) ?? new Set();
  cityHave.set(cc, have);
  for (const c of cities) {
    const name = tidy(label(c));
    if (!name || have.has(`${region}|${fold(name)}`) || have.has(fold(name))) continue;
    have.add(`${region}|${fold(name)}`);
    (extra.cities[cc] ??= []).push([name, region, 0]);
    cityCount++;
  }
}

mkdirSync(join(root, 'apps/api/assets/master-data'), { recursive: true });
writeFileSync(join(root, 'apps/api/assets/master-data/profile-lists.json.gz'), gzipSync(JSON.stringify(lists), { level: 9 }));
writeFileSync(join(root, 'apps/api/assets/geo/extra-places.json.gz'), gzipSync(JSON.stringify(extra), { level: 9 }));
const titleCount = new Set(lists.departments.flatMap((d) => d.designations.map(fold))).size;
console.log(
  JSON.stringify(
    {
      industries: lists.industries.length,
      departments: lists.departments.length,
      departmentsTurnedOff: lists.departments.filter((d) => !d.active).length,
      jobTitles: titleCount,
      jobTitlesOnlyInMho: mhoAdded,
      extraStates: stateCount,
      extraCities: cityCount,
    },
    null,
    1,
  ),
);
