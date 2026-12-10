# 0148. SampConnect calendar: match SampConnect's handover guide

Date: 2026-12-10. Status: accepted.

## Context

SampConnect's team wrote a handover guide for the calendar connection ("SampForce ↔ SampConnect calendar connection
handover guide", 2026-12-10). Kunal asked SampForce to follow it and to make the set-up as easy as possible. Compared
with SampForce's side after ADR 0134 and 0146, the guide differed in:

- set-up: SampForce should show its webhook address and signing secret after connecting (the secret was typed in);
- the PUT body: roles `organizer` / `team` / `client`, `link`, `mtgRef`, `company`, `type`, `media`, `location`,
  meetings at most 12 hours (SampForce allowed 24);
- a new blocks API, so time blocked in SampForce shows in SampConnect (SampForce sent no blocks);
- error bodies `{"error":{"code","message"}}`, 409 and 429 handling;
- webhook details: `changedBy`, `category`, `media`, `declined`, any string as `sampforceId`;
- who emails attendees (decided by Kunal): SampForce for meetings booked in SampForce, with SampConnect's join link;
  SampConnect for meetings made there.

## Decision

1. **Generated signing secret.** Catalogue fields can be `generated`: a secret left empty is made by SampForce
   (`whsec_` + 24 random bytes). `OrgIntegrationDetail.sharedSecret` returns it to the Super Workspace only (detail, not
   lists), shown under the webhook address with Show / Copy. Used by `sampconnect_calendar`.
2. **PUT body in the guide's shape**, `MAX_MEETING_HOURS = 12` in the meeting schemas, a longer old meeting is not
   sent and says why. New `ClientMeeting.media` (`audio`, null = video), chosen in Add meeting.
3. **Blocks.** New `CalendarBlockPush` (one row per block SampForce holds in SampConnect: `blk_<id>` for marked busy
   time, `day_<date>` for blocked dates). `syncBlocks` compares what SampConnect should hold with the rows and PUTs or
   DELETEs only the differences; it runs after a block or the settings change, in the worker every five minutes and
   on Sync now, one run per organisation at a time. Retries like meetings; every send is in the sync log.
4. **Calls.** `call()` parses SampConnect's error body into the message, retries 409 after a second and 429 after
   `Retry-After` (up to 10 s, twice). A 400 is not retried by the worker (attempts set to the maximum); Sync now and
   the next edit still send it.
5. **Webhooks.** `sampforceId` is any string; unknown ids fall back to `eventId`; `declined` = cancelled; the
   `organizer` with a login owns a meeting taken in; `media` is kept.
6. **Invitations.** A new connection field **Who emails attendees** (SampForce default / SampConnect). For meetings
   with origin MEETINGS, after SampConnect took the change, SampForce emails the client attendees an invitation (.ics
   with the join link), an update when title, time, link or recipients change (hash in `inviteHash`, SEQUENCE in
   `inviteSequence`), and a cancellation. Only addresses the mail server accepted are recorded (meeting history);
   failures go to the sync log. Client Workspace bookings keep their own emails; SampConnect-made meetings get none
   from SampForce.

## Consequences

- The contract page `docs/integrations/sampconnect-calendar-api.md` is now a summary of SampConnect's guide (v3).
- Per-person calendars (guide 5 D) are still not used; blocks for one person already carry `person`.
- Not run against SampConnect itself: only the stand-in, which follows the guide.
