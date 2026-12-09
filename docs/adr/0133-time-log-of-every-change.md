# ADR 0133: A time log of every change, to the second

Status: accepted (2026-12-09)

## Context

Kunal asked that every create, edit, delete or other action anywhere in the CRM is recorded with who did it and the
full date and time to the second, and that he can read it back: a time log filtered by person, record, action and time
frame, and each record's own history.

The organisation audit log (ADR 0071, part 7) already existed, but each module had to call `AuditService.record` itself.
A run of the full API suite with a recorder that noted every successful signed-in write without an entry found about 90
routes that wrote none: chat, Learning & Development, calls (favourites), apps (SampBidx set-up), Company Discovery,
achievements, availability check-in/out, meeting records, help feedback, custom field files, instruction saves and
more. New modules being built in parallel (WorkPulse, Master Data, Client Workspace, certificates) would add more.

## Decision

- `ActivityLogInterceptor` (global) counts the organisation audit entries each request writes (`tenantWrites` in the
  request's audit context, incremented by `AuditService.record`). When a signed-in person's write succeeds with none, it
  writes one: the actor, the action named from the route (`company.created`, `learning.lesson_added`, `deal.won`,
  `company.employee_updated`; a plain edit is `x.saved`, so it never claims a change a module chose not to record), the
  record (the first record in the path, or the record a create returned, or a CRM record the body names, such as a
  `companyId`), the deeper record as `sub`, the fields set (short values only; never secrets; never the text of chat
  messages, comments, notes, answers or portal messages), the request's IP and browser, and the time the request arrived.
  These entries publish no domain events, so they cannot start workflows.
- New modules are covered with nothing to add. A write route that only reads or checks is listed in one place
  (`QUIET` in `audit/activity-route.ts`) or marked `@NoActivityLog()`.
- Modules still record their own, richer entries where they matter; the automatic one is only a floor.
- The time log (`/app/administration`, `GET /audit-logs`) filters by person, workspace, record type and one record,
  action (added / changed / deleted / other), kind of change, result and a time frame given to the second in the
  viewer's time zone (`tz`). `GET /audit-logs/export` downloads it as CSV with the date, the time to the second and the
  zone. `GET /audit-logs/record/:type/:id` gives one record's history to anyone who may read that record.
- Company pages show a Change history card; contact, deal and lead timelines get a "Changes and edits" kind.
- Activity and history views show the exact time to the second in the viewer's time zone (`exactTime`, `<ExactTime>`),
  with the relative time beside it.

## Consequences

- The log grows faster; entries stay append-only and are indexed by tenant and time.
- Field values of the CRM services' own diffs are now shown (they were stored as an object, which the view skipped).
- Company auto-fill is unchanged: its routes are only recorded, never altered.
