# 0146. Meetings on one meeting record

Date: 2026-12-09. Status: accepted.

## Context

Kunal asked (2026-12-09) to rebuild Meetings into a full meeting system: a calendar (year, month, week, day, agenda), an
Add Meeting form with the company and its people, a Universal Minutes of Meeting (MOM) sent to clients over SMTP, and a
three-way sync between Meetings, the Client Workspace calendar (ADR 0134) and the SampConnect calendar.

What existed:

- `Meeting`: events read from each person's Google or Outlook calendar (ADR 0023). Read-only here.
- `MeetingRecord`: notes and transcripts of a call (ADR 0034).
- `ClientMeeting` (ADR 0134): meetings booked by a client in the portal or by the team in Client Workspace, already sent
  to SampConnect through the `sampconnect_calendar` connection.
- No Minutes of Meeting existed.

## Decision

### 1. One meeting record

`ClientMeeting` is THE meeting record. Meetings, Client Workspace and SampConnect all read and write it; there is no
second meeting collection. It is widened:

- `accountId` (a client login) is optional: a meeting can be with any company, with or without a portal login.
- New: `origin` (MEETINGS, CLIENT_WORKSPACE, SAMPCONNECT), `referenceNo` (MTG-00042, counter `meetingSeq` on
  `client_workspace_settings`), `companyId`, `meetingType` (10 kinds), `ownerId`, `createdById`, `participants` (name,
  designation, email, phone, company, role, optional CRM contact), `agenda`, `internalNotes`, `platform` (SAMPCONNECT or
  EXTERNAL), `platformName`, `contactIds`.
- Statuses: REQUESTED (shown as "Pending confirmation"), SCHEDULED, CONFIRMED, RESCHEDULED, REJECTED, CANCELLED,
  COMPLETED. Open = REQUESTED, SCHEDULED, CONFIRMED, RESCHEDULED; open meetings are busy time for client booking slots.
- Existing rows keep working: their origin defaults to CLIENT_WORKSPACE and their old statuses are unchanged.
- `client_meeting_events` keeps the history of every meeting (created, edited, rescheduled from/to with the reason,
  confirmed, completed, cancelled, changed in SampConnect) with who did it and from where (team, client, SampConnect).

`Meeting` and `MeetingRecord` are not changed. Personal calendar events show read-only in the calendar, and the old list
stays under the "Calendar sync & notes" tab.

### 2. Rules

- Visibility follows ADR 0060/0071: people who see everything see every meeting; others see meetings they own, created
  or are on the team of. Writing needs `activities:write`.
- A time that clashes with the owner's or team's open meetings, a SampConnect busy block or their own calendar is a
  warning, never a refusal (people double-book on purpose). Client booking keeps refusing taken slots (SLOT_TAKEN).
- A new participant with an email is linked to an existing contact, or saved as an employee of the company when the
  person can write contacts and leaves "Save new people" on.
- Moving a meeting goes through reschedule so the old time stays in the history; a linked client gets an email with a
  calendar invite.
- Internal notes never leave the team: not in the client portal, SampConnect or any email.

### 3. SampConnect

The existing `sampconnect_calendar` sender (ADR 0134) also sends Meetings: attendees are the participants, the source
type is `meeting` and links back to `/app/meetings/{id}`. Two-way sync (events created in SampConnect, revisions against
loops, a sync log) follows in the next PR together with version 2 of `docs/integrations/sampconnect-calendar-api.md`.
The existing SampConnect connection is not changed.

## Later parts

2. SampConnect two-way sync v2. 3. Universal MOM (rule-based organiser, optional AI that never invents). 4. Send the
MOM over SMTP from Communication Settings with Email Insights tracking. 5. Reminders (24 h, 1 h, 30 min, 10 min),
follow-up meetings, Console/plan registration (`meetings` feature, API prefix `meeting-center`).
