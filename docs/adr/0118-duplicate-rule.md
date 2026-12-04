# ADR 0118: Companies and employees are saved once in the organisation

## Status
Accepted (2026-12-04)

## Context
Kunal asked for a duplicate detection system that stops the same company and the same employee details being entered
again, in every workspace and on every platform. A company's name, website and other identifying details must not
repeat; an employee's email, phone and other personal details must be different from every other employee's, at any
company. Only an employee's name and designation may repeat. He chose to block duplicates outright, with no
"save anyway".

Before this, records already carried duplicate keys (`companies.name_key`, `companies.match_keys`,
`contacts.match_keys`, ADR 0060), but only the new company wizard warned, and nothing was refused. The smart import
reused companies only among those the importer could see, so a company owned by someone else was imported again.

## Decision
- **One rule, on the server.** `apps/api/src/crm/duplicate-guard.ts` holds it. `CompaniesService.createIn`/`update`
  and `ContactsService.createIn`/`updateIn` call it, so every way in follows it: the company and employee forms, the
  lead form, quick create, edit dialogs, the mobile app, automations, Zapier and the public API, Website Enquiry
  conversion, the company employee import (ADR 0108) and the email pattern builder.
- **What counts.** Companies: the name key (case, accents, punctuation and legal suffixes ignored), website or domain,
  the domain of a work email (free mail never), each email, each phone (last 10 digits) and the LinkedIn page.
  Employees: each email, each phone and the LinkedIn profile. Names and designations of employees are not compared.
- **Where.** The whole organisation (tenant): the Super Workspace and every Manager and Executive Workspace under it,
  whoever owns the record and whether or not the person saving can open it. Deleted records do not count. Other
  client organisations on the platform never count.
- **The refusal.** `409 DUPLICATE_COMPANY` or `DUPLICATE_EMPLOYEE`, with a message naming the saved record and its
  owner ("This company is already in SampForce as FRFS12 Acme Ltd, owned by Priya. Open it instead of adding it
  again."), a `details` entry per field that repeats (list entries as `emails.1.value`), and `duplicates`: the matches
  in the existing `DuplicateMatch` shape (names only for records the caller cannot open). The error filter passes
  `duplicates` through.
- **Edits** are checked only for what they add: a changed name and new keys. Records saved twice before this rule can
  still be edited; a status or owner change is never checked.
- **At the same moment.** The check takes a per-organisation lock (`transactionLock`, one for companies and one for
  employees), so of two identical saves at once the second is retried after the first and then refused.
- **Imports.** Companies and employees are never imported twice, whatever `duplicateStrategy` says (it still applies
  to inbound contacts). The combined import matches companies across the whole organisation by name and every company
  key, and joins rows of one file that share a website, email domain, email, phone or LinkedIn page. A matched company
  the importer cannot open is left alone and its rows are listed with its owner. Filling a matched company's blanks
  never copies a detail another company holds.
- **Conversions.** Converting an inbound contact reuses the company with the same name or website and the employee with
  the same email or phone. Website Enquiry conversion leaves a phone number another employee already has on the
  enquiry instead of failing.
- **Screens.** Company and employee forms (new company wizard, quick create, company Business information, employee
  add and edit, lead form employees) check as people type with `/companies/check-duplicates` and
  `/contacts/check-duplicates`, and show the saved record, its owner and what matched, with a link when it can be
  opened. A refused save shows the same notice. The import wizard explains that known companies and employees are
  skipped instead of offering "Import it anyway" for them.
- **Not changed.** Company auto-fill and employee extraction (ADR 0076, ADR 0079) are left as they are; saving what
  they find goes through the same rule. Inbound contacts (leads) keep their existing duplicate flag and merge.
- **No database unique index.** Keys live in arrays and older data may already hold duplicates, so a unique index would
  fail to build; the rule is enforced in the services with the lock above.

## Consequences
- Duplicates already saved stay until someone merges or deletes them. A Duplicates report with a merge tool is the
  follow-up.
- Companies that genuinely share a phone number or email domain (group companies on one switchboard) cannot both hold
  it; the second keeps its other details.
