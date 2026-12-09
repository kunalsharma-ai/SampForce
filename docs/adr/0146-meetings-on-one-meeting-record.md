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

### 3. SampConnect, two ways (contract v2)

The existing `sampconnect_calendar` sender (ADR 0134) also sends Meetings: attendees are the participants, the source
type is `meeting` and links back to `/app/meetings/{id}`. The existing SampConnect connection is not changed.

Version 2 of `docs/integrations/sampconnect-calendar-api.md` adds the way back:

- `calendar.event.created`: a meeting made in SampConnect becomes a meeting here (origin SAMPCONNECT), once per
  SampConnect event id, under the CRM company matched by domain, with attendees who have a login as the team.
- Changes and deletes can name the meeting by SampConnect's `eventId`; SampForce's PUT carries `eventId` and its own
  `revision` (`syncRevision`, raised on every change to send).
- Loops and repeats: a delivery id already applied is ignored; a SampConnect `revision` not above the last applied
  (`externalRevision`) is ignored; a change marked `changedBy: sampforce` or carrying the current `sampforceRevision`
  is SampForce's own coming back and is ignored. SampForce never sends back what it applied from a webhook.
- `calendar_sync_logs` records every send and webhook (OK, FAILED with the try number, SKIPPED with why), shown in the
  Meetings sync dialog (with "Sync now") and on each meeting page; kept 90 days by the worker.

### 4. Universal MOM

`meeting_moms` keeps one MOM per meeting (unique per tenant and meeting): DRAFT or FINAL, a `version` that rises with
every save (a save based on an older version is refused with VERSION_CONFLICT, so two people cannot overwrite each
other), and the 11 sections in `content` (`momContentSchema` in packages/types/src/meeting-mom.ts). Sections 1 and 2
(overview, participants) are read from the meeting itself, so they never drift.

- **Organiser without AI** (standing rule): `organiseNotes` places each line of the call notes by its label
  (`Decision:`, `Action:`, `Question:` …) or by keywords, keeps the wording, fills an action's owner and deadline only
  when the line states them (no weekday guessing), and marks what is missing for review. Lines it cannot place stay in
  the discussion points word for word.
- **AI is optional** (agent `meeting_notes`, ADR 0067 providers). Its answer is only used where it quotes the notes
  (`quotedFrom`); anything else is dropped, so it can find lines the rules missed but cannot invent decisions,
  commitments, deadlines or requirements. Without AI the rules answer stands.
- **Client and internal versions**: the client version (PDF, preview, later the email) leaves out the call notes, the
  internal notes and the review marks. Rendered by `mom-render.ts` as email-safe HTML and an A4 PDF (Inter, Arabic
  text through the existing shaping path).
- Making final, reopening and starting a MOM are recorded in the meeting history and the audit log.
- Rich text: sections are plain text with line breaks (no rich-text editor exists in the app yet); the PDF and email
  keep the line breaks.

## Later parts

4. Send the
MOM over SMTP from Communication Settings with Email Insights tracking. 5. Reminders (24 h, 1 h, 30 min, 10 min),
follow-up meetings, Console/plan registration (`meetings` feature, API prefix `meeting-center`).
