# 0153. Quick edit and bulk edit on a company's Employees / POCs

Date: 2026-12-11. Status: accepted.

## Context

Kunal (2026-12-11) asked for a fast way to edit the people in a company's Employees / POCs table: change one
person's contact number, email, designation or name, or add a remark, without opening the full form each time, and
also edit details of many people at once. Until now the only way was the pencil (the full "Edit employee / POC"
window, ADR 0065), one person at a time.

## Decision

**Quick edit in the row.** A new "Quick edit" button on each row (or double-clicking the row) turns that row's cells
into fields: name, designation (the one Master Data Designation picker, ADR 0151, the same control as the full form),
primary email, primary phone and remarks. Enter or Save saves, Escape or Cancel closes. Only changed fields are sent
to the existing `PATCH /contacts/:id`, so every rule the full form has still applies: validation, duplicate check
(ADR 0118), visibility of other people's details, audit and time log. Changing the primary email or phone keeps the
person's other addresses and numbers (the API already moves only the primary entry). The full form stays on the
pencil, labelled "Edit all details".

**Every row at once.** "Quick edit all shown" (or "Quick edit selected (n)" when rows are ticked) opens all those
rows together with one "Save all changes" button. Rows save a few at a time; a row that fails stays open with its
message and the others close. Unchanged rows send nothing.

**Bulk edit of ticked rows.** Ticking rows is now available to anyone who may edit employees, not only to those who
may delete them. "Edit details of selected (n)" opens a window with the details that people share: designation
(with department), employee status, assigned sales executive, next follow-up date and remarks. Only ticked details
change. Remarks are added on a new line under each person's own remarks by default, or replace them. Names, emails
and phones belong to one person, so they are not in bulk edit (the schema refuses them).

The API side is a new `edit` action on the existing `POST /records/bulk` (contacts only) with a `changes` object
(`contactBulkChangesSchema`). Each person still goes through `ContactsService.update`, so rules, audit entries and
failures per person work like the existing bulk assign and delete; the hierarchy "Edit" action and team approvals
already cover this route.

`CompanyEmployeeRow` gains `department`, so quick edit narrows the designation list by the person's department.

## Not changed

Company auto-fill and employee extraction (ADR 0076, 0079, 0120) are untouched (standing rule). The duplicated
name and email that the LinkedIn extension saved for one person ("Mario Pani Mario Pani") can now be fixed in the
row in a few seconds; the extraction itself was not changed.
