# ADR 0126: WorkPulse – Daily Work Status

Status: accepted (2026-12-09)

## Context

Kunal asked for a section where executives and managers keep a daily work status, separate from Assigned Targets.
Targets cover the measurable goals for a month. Day to day, people also do work that no target counts: off-site
meetings, calls they scheduled, training, urgent tasks. Kunal's spec has these parts:

- every executive writes a dated "Daily Work Status – DD Month YYYY" notepad with activities through the day;
- they submit it to their manager; a manager's own status goes to the Super Workspace;
- managers see one card per team member and open each person's day; the Super Workspace sees everyone;
- reminders arrive before office closing, at times the Super Workspace (and, where allowed, a manager) sets;
- history covers any day, week, month or custom range, with an attractive PDF and an Excel export;
- the people above can review a report but never change it.

The standing rules apply:

- Everything is real and kept in the database.
- Nothing depends on AI.
- No employee profile is copied.
- Company auto-fill is left alone.

## Decision

### People and reach

WorkPulse reuses the organisation directory of ADR 0102 (`recognition/people.ts`). That gives each person's
designation, department, reporting manager, employee ID (the SCIM external id) and workspace. A report goes to the
people the person reports to:

- the reporting manager, when one is set;
- otherwise the people of the workspace above;
- for a manager, or anyone directly under the Super Workspace, the Super Workspace's administrators.

Those people review it. The Super Workspace sees everyone. A Manager Workspace sees the executives under it and anyone
whose reporting manager it is. Nobody else can open a report. Someone else's unsent draft stays private: a manager
only sees that a person is "In progress".

### Reports

`WorkReport` has one row per person and day (in their time zone). It holds the notes in thirteen fixed sections,
taken from the spec, plus an open field. `WorkActivity` rows hold the individual activities: category, times,
company/contact (from the CRM or typed in), location and address, purpose, outcome, call duration and number,
follow-up, remarks, an optional linked target, and up to 5 files (`WorkActivityFile`, 10 MB each).

Statuses: Draft, Submitted, Under review, Clarification required, Amendment submitted, Reviewed.

Submitting locks the report. Every submitted version is frozen in `WorkReportRevision`, which is append-only. An
amendment sends the full new version with a reason; the original stays as version 1. Reviewers' comments,
clarification and correction requests, the writer's replies, amendments and the reviewed mark live in
`WorkReportComment`, which is also append-only. No route lets anyone but the writer change notes or activities.

### Categories

Twenty-six built-in categories come from the spec's four groups. Each has a kind: Call, Follow-up, Email, Meeting,
Off-site or General. The kind picks the extra fields in the form (call details, off-site meeting details) and decides
what the summaries count. The Super Workspace can rename, recolour or hide a built-in category and add its own
(`WorkPulseCategory`); Master Data links to that screen. "Lead Generation" is called "Prospect Generation" because
"Lead" never appears in the UI (ADR 0096).

### Schedule, reminders and exceptions

`WorkPulsePolicy` (one per organisation, Super Workspace only) holds:

- office start, office close and the submission deadline;
- up to three reminder times and the working days;
- holidays;
- whether managers may set their team's hours (`WorkPulseTeamSchedule`) and mark exceptions;
- what the Super Workspace hears;
- whether email is sent.

SampForce has no leave module, so `WorkPulseException` records approved leave, weekly offs, "not scheduled" and other
exceptions per person and date range. People are never reminded on those days, on holidays or on non-working days.

Times apply in each person's own time zone: the one from "best time to connect" (ADR 0089), or else the
organisation's.

The worker sweeps once a minute. It covers only organisations that have opened WorkPulse, because the policy row is
created on first use. The sweep:

- sends the first, second and final reminder at their times;
- after the deadline, tells the person and their managers, and sends the Super Workspace one summary.

Each notice is claimed in `WorkPulseNotice`, so it is sent only once. A worker that was down sends only the latest
reminder that is due.

### Overview, history, calendar, analytics, exports

Every figure is counted from stored reports and activities:

- summary cards, the people's cards, department rows and manager cards;
- history for Today, Yesterday, this week or the previous week, this month or the previous month, or a custom range
  of up to a year;
- the calendar and timeline of recorded activities;
- compliance: on time, late or missing, per day, department, manager and person.

Unrecorded time is never shown as inactivity. "Working now" comes from Team status check-ins (ADR 0081) and shows
only when people use them.

The PDF (pdfkit, in the reader's language, right to left for Arabic) has:

- the organisation's logo from My Organization and the person's details;
- summary tiles;
- every day's notes, activities with timings and meeting, call and follow-up details;
- the reviewers' comments and the submission, amendment and review times.

The Excel file has sheets for reports, activities and comments. It follows the plan's `excel_export` feature, like
the other Excel exports.

### Targets

Assigned Targets are unchanged. An activity may name one of the person's own targets and a quantity it produced.
That link is shown as "reported", next to the target. It is never counted as achievement, because targets keep
counting from records (ADR 0091/0096).

### Notifications

Notification types are `workpulse.*`. They have their own category, so the Super Workspace can switch them off, and
their own section in the Notification Center. Email goes to the reviewers on submission and amendment, to the writer
when a reviewer asks for something, and to managers about missed deadlines. Email is sent only when the policy allows
it and SampForce can send email (ADR 0068).

## Consequences

- WorkPulse is available to every organisation. It is not behind a plan feature.
- Calls are recorded by the person. WorkPulse never claims that a call was dialled or recorded by a calling
  integration.
- The phone app does not show WorkPulse yet.
