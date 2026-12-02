# ADR 0108: A company's employees in and out of Excel

## Status
Accepted (2026-12-01)

## Context
Kunal asked for Import and Export on the Employees / POCs section of a company page, so one company's employee
details can be taken out to Excel, edited there, and put back in. The smart import (ADR 0066) works on the whole
workspace and creates companies; the company export (ADR 0079) exports every part of a company.

## Decision
- `GET /companies/:id/employees/export?format=xlsx|csv`: only the Employees sheet of the company export, for that
  company. Same rights as the company export plus `contacts:read`; Excel needs `excel_export`.
- `GET /companies/:id/employees/template?format=xlsx|csv`: the export's columns that the import reads back (record
  columns such as Created at are left out) and a "How to fill" sheet.
- `POST /companies/:id/employees/import` (`data_import`, `contacts:write`): CSV text (Excel goes through
  `POST /imports/file` first), `duplicates: update|skip`, `dryRun`. The export's headings are read exactly; other
  headings are matched by name with the smart import's synonyms; unmatched columns are listed and left out (no new
  custom fields). Rows are saved through `ContactsService.createIn` / `updateIn`, so match keys, stages, audit and
  custom field checks are the same as the forms.
- A row is a saved person when its SampForce employee ID, email, phone or LinkedIn matches. Update changes only the
  filled cells that differ; blank cells never clear a value (no accidental deletes). People at another company are
  never moved (skipped with a reason); people with no company join this one. Repeats within a file are skipped.
- The CSV export's formula guard apostrophe (`'+91…`) is stripped on import so CSV files round-trip.
- Company auto-fill / Find people is not touched.
