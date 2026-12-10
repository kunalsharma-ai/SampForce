# 0150. Client Workspace sign-in redesign and a simple booking calendar

Date: 2026-12-10. Status: accepted.

## Context

Kunal (2026-12-10): the Client Workspace sign-in a client reaches from a shared link looked empty and plain, and the
"Schedule a meeting" picker (a long sideways strip of day cards beside a form) was long and overlapped. He asked for an
attractive, animated sign-in with the SampForce logo, and a simple month calendar: pick a date, see the chosen date,
then a screen asking the meeting title, subject and discussion points, with the client's time zone read from their
device and every time also shown converted to India time (e.g. 10:00 GMT = 3:30 PM IST).

## Decision

- **Sign-in** (`portal/login.tsx`, `portal-login.css`): an ember night sky in the logo's red, ember and amber (ADR 0078
  palette): drifting glows, sparks, a glowing grid floor, the SampForce wordmark, a headline and the animated bolt
  (the sign-in mark, ADR 0075) with what a client can do here orbiting it. The card sits on a ring of light. On a
  phone the orbit folds into a row of chips above the card. The password-link and reset pages use the same frame.
  Every loop runs a set number of times and stops (idle CPU, PR #190); reduced motion shows the still scene.
- **Booking** (`portal/booking.tsx`), three steps with a step bar: 1. a month calendar (Monday first) where only days
  with free times are highlighted and clickable; 2. the chosen date, the free times (each showing the client's time and
  the team's time when they differ), a "your time / our team's time" pair for the picked time, then Meeting title,
  Meeting subject, Discussion points, meeting type and preferred contact; 3. a "sent" confirmation with both times.
- **Time zones**: the client's zone comes from the browser (`Intl`), with a "Change" picker in case the device is
  wrong. Free times are grouped by the client's own calendar day. The team's zone is the booking calendar's zone
  (Client Workspace > Calendar, default Asia/Kolkata), so "our team's time" is IST for Indian organisations.
  Nothing changes in how free times are worked out or in the double-booking guard.
- **Fields**: title is the meeting's `subject` (its name everywhere), the subject line is `description`, and the
  discussion points are stored in the meeting's existing `agenda` field (ADR 0146), so Meetings, the .ics invite
  and SampConnect show them. `clientMeetingRequestSchema` gains optional `agenda`; `ClientMeetingRow` gains `agenda`;
  the team's Client Workspace > Meetings card shows the discussion points; the new-request notification includes them.

## Consequences

- No database migration (agenda already existed on ClientMeeting).
- The e2e test books as a client in London (GMT ⇄ IST) on desktop and in New York on a 390 px phone, with layout
  (no overlap, no sideways scroll) and accessibility checks.
