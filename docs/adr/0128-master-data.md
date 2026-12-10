# 0128: Master Data: shared lists for every company and contact picker

Date: 2026-12-09. Status: accepted. Part 1 of the Create New Company redesign + Master Data programme.

## Context

Kunal (2026-12-09) asked for a redesigned Create New Company form whose every dropdown (industries, business
categories, company types and sizes, departments, designations, job titles, email patterns, countries, states, cities)
can grow with "+ Add", and for a new Master Data menu that manages those lists and segments the CRM's companies and
contacts by them. Every list, count and filter must come from the database; Company and Contact stay the single
source of truth (no copies of records). The company auto-fill / extraction ("Find details", ADR 0076/0079) is not
changed.

## Decision

- **One model for every list:** `MasterValue` (`master_values`), keyed by workspace, `kind`, `scope` and a folded name
  `key` (case, accents and `&`/`and` ignored), so "Health Care" and "health care" are one value. `scope` is empty for
  flat lists, the country code for states, and `CC:regionKey` for cities. Values carry `parentIds` (designation →
  departments, job title → designation), optional code, pattern, min/max (company sizes), description, colour, order,
  on/off, `builtIn` and `source`.
- **Seeds:** each workspace gets the shipped lists on first use (`MasterDataState.seedVersion`): 130 industries
  (Kunal's 40 plus more), 26 business categories, company types, Kunal's 12 size ranges, 37 departments with their
  designations, job-title aliases (BDM → Business Development Manager) and 18 email patterns. Countries, states and
  cities keep using the shipped geo data (248 countries); the lists hold only places a workspace adds itself.
- **Kunal's lists (2026-12-09):** the industries, departments, job titles, states and cities of SampLedge's panel
  profile apps are built into assets by `scripts/master-data/build-profile-lists.mjs` (see its README): 62 sectors,
  58 departments (15 personal statuses kept but off), 8,158 job titles as designations under their departments, and
  1,518 states / 25,104 cities added to the geo data. Our earlier departments that his list names differently are
  folded into his names ("Sales" → "Sales & Business Development Department"). Departments now belong to industries
  (`parentIds`), which the drill-down and the department picker use. Long lists show 100 rows at a time.
- **Records keep names, not ids.** Companies store `industries[]` / `businessCategories[]` (the first mirrored in the
  old `industry` / `businessCategory` fields), `companyType`, `size`, `emailPattern`; contacts store `department`,
  `designation` (new) and `jobTitle` as typed. Usage counts are computed live from the records with `aggregateRaw`
  (one query per list), and values on records that the list does not know are shown so they can be added.
- **Rules:** anyone who can write companies or contacts can add a value from a picker; `crm:configure` edits, turns
  on/off, reorders, deletes, imports and reads history. A value in use cannot be deleted, only turned off (records keep
  it; pickers stop offering it). A rename can rename the records that use it. Every change is in the audit log.
- **Custom email patterns** accept `{first} {last} {middle} {f} {l} {m} {fullname}` and the long forms
  (`{firstinitial}`, `{FirstName}`...), drop any `@domain`, and are previewed with sample names. Generated addresses are
  never marked verified.
- **Import** (xlsx/CSV, up to 20,000 rows) always previews first: new, change, same, duplicate in the file, problem,
  with a downloadable problem report; existing values change only when "Update existing values" is ticked.
- **Department and designation from a job title** is rule-based (`classifyTitle`: exact designation, alias, longest
  whole-word match, department words); no AI.

## Consequences

- Master Data → Manage lists (`/app/master-data/manage`) is the admin panel. Company statuses, owners and custom
  fields keep their existing screens (CRM configuration, Workspaces) and are linked from it.
- Later parts: country/state/city/postal/phone/time zone pickers with flags and a dual clock; the 7-step Create New
  Company; department → designation on employees; the Master Data dashboard with drill-down, saved segments and
  export.
- The old internal `Department` / `Designation` models (a workspace's own staff) are unrelated and unchanged.

## Part 3: Create New Company in seven steps

- Steps: Company information, Company location, Business details, Employees / POCs, Ownership & status (status
  moved in, with "+ Add status" for `crm:configure`), Email pattern & more (pattern, remarks, custom fields,
  attachments), Review & save. `LEAD_FORM_STEPS` changed; drafts from the eight-step form carry no `v: 2` and their
  step is mapped with `LEGACY_LEAD_STEP`, so old drafts open at the right place.
- Step 1 asks "Find details automatically" (the auto-fill panel, unchanged, the default) or "Enter details manually"
  (the panel is not shown). AutofillFinder's code is untouched; the wizard only puts a found industry / category first
  in the new lists.
- Companies keep several industries and business categories (`industries[]`, `businessCategories[]`); the first is
  mirrored to `industry` / `businessCategory`, which older screens, reports and auto-fill read. Changing only the single
  field replaces the main value and keeps the others. Rows read a company saved before as a one-item list.
- Company type and size come from Master Data with "+ Add"; founded year is a year picker; branches a stepper (min 0).
- `Company.emailPattern` holds the normalised pattern (`{f}{last}`); a custom one can be saved to the EMAIL_PATTERN
  list. The step can fill addresses for employees who have none; those are not verified until the Email Verifier
  checks them.
