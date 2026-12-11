# ADR 0151: Master Data in full: geography, one Designation list, approvals of new values

Date: 2026-12-10. Status: accepted. Extends ADR 0128 (Master Data) and ADR 0136 (MarketSphere).

## Context

Kunal found Countries, States and Cities empty in Master Data, a separate Job Title list next to Designation, and
imports that put any typed industry, department or designation straight onto records. He asked for:

- every country, state and city, with ISO codes, flags and dialling codes, filtered country → state → city;
- one Designation list everywhere, with no separate Job Title;
- new industries, departments and designations from imports never added on their own: "Kunal, we have identified new
  master data entries during your import", with Approve & Add, Map to Existing, Reject, Review Later;
- the Industry → Department → Designation hierarchy, reused by forms, imports and campaign targeting;
- duplicates merged without losing records, and every decision recorded.

The geography data was already shipped (`apps/api/assets/geo`, ADR 0128) and used by the place pickers; the manage
screen only listed what a workspace had added, so it looked empty.

## Decision

**Geography.** `GET /master-data/geo/countries|states|cities` join the shipped data with workspace additions and usage
counts, paged and searchable. The screen shows flag, ISO 2, ISO 3, dialling code, state and city counts; built-in
rows are read-only, added ones can be edited and turned off. No remote service at runtime.

**One Designation list.** `JOB_TITLE` is gone from `MASTER_KINDS`. `MasterValue.aliases` ("other names") holds short
forms and other spellings. Seed version 2 migrates each workspace once: every Job Title becomes another name of its
designation (a parentless one becomes a designation), short-form designations ("HR Manager") fold into the long one
("Human Resource Manager") as other names, and broken characters in Kunal's source lists (`â€“`, `Ceo`) are tidied.
Records are not touched. The contact field stays `jobTitle` in the database; the screens call it Designation.

**Rule-based matching** (`packages/types/src/master-matching.ts`, no AI): exact, other name, short form (CEO, Sr.,
Mgr, VP, HR, IT...), same words in another order, spelling (bounded edit distance), similar (word overlap) and
contains. A cell holding several values ("CEO / Founder") is split into parts; very long ones are flagged.

**Approvals.** Industry, department and designation are guarded lists. An import standardises listed values (any
spelling or short form becomes the list's name) and holds new ones: the record imports without that value, a
`MasterPending` row remembers the records waiting for it, and administrators (`crm:configure`) get the notification.
The import wizard shows a "Check against Master Data" step where each new value can use a listed one, be added now
(administrators) or wait. Values typed or extracted onto records outside imports (auto-fill is not changed) are
found by a scan every few minutes and queued too. A non-administrator's "+ Add" in a picker becomes a request (202).
Decisions: approve (optionally renamed, with parents), map (records renamed, the name kept as another name), reject
(optionally cleared from records), later. Each is audited with who decided.

**Hierarchy and duplicates.** A three-column screen links and unlinks departments to industries and designations to
departments. Possible duplicates (same words, short form, spelling) are listed per list; merging moves records,
links and other names to the value kept and keeps the merged name as another name.

**Campaigns and MarketSphere** read the same lists: the campaign audience can be chosen by Industry → Department →
Designation alone, other names included; MarketSphere sorts and filters by designation through the same matcher.

## Consequences

- No value reaches a guarded list without an administrator, but records keep what people typed until a decision.
- Old `section=job-titles` links open Designations; `JOB_TITLE` import or API input is refused (400).
- Tests: `apps/api/test/master-data-approvals.e2e.test.ts`, `apps/api/test/master-data.e2e.test.ts`,
  `apps/web/e2e/master-data.spec.ts`.
