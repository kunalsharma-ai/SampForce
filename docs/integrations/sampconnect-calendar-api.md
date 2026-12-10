# SampConnect calendar API, version 3

SampConnect's own handover guide ("SampForce ↔ SampConnect calendar connection handover guide", 2026-12-10) is now
the contract. This page is SampForce's summary of it: what SampForce sends, what it reads, and what it does with each
answer. SampForce matches it since ADR 0148. The stand-in at `apps/api/test/fixtures/sampconnect-calendar-fixture.ts`
follows the guide and is what SampForce's tests run against. Nothing here has been run against SampConnect itself yet.

Version 1 (ADR 0134, Client Workspace bookings) and version 2 (ADR 0146, two-way sync for the Meetings section) are
both inside this version.

This is a connection of its own, **SampConnect calendar**. The SampConnect chat/CRM entry and every other connection
stay as they are.

| Direction | Call | Purpose |
| --- | --- | --- |
| SampForce → SampConnect | `GET    {base}/v1/calendar/health` | Check the address and key when connecting |
| SampForce → SampConnect | `GET    {base}/v1/calendar/busy?from=&to=&calendar=` | Busy times, so nobody is offered them |
| SampForce → SampConnect | `PUT    {base}/v1/calendar/events/{sampforceId}` | Create or update a meeting |
| SampForce → SampConnect | `DELETE {base}/v1/calendar/events/{sampforceId}?eventId=` | Cancel a meeting |
| SampForce → SampConnect | `PUT    {base}/v1/calendar/blocks/{blockId}` | Blocked time made in SampForce |
| SampForce → SampConnect | `DELETE {base}/v1/calendar/blocks/{blockId}` | Remove that blocked time |
| SampConnect → SampForce | `POST   {SampForce}/api/v1/hooks/sampconnect-calendar/{connectionId}` | Changes made in SampConnect |

## Connecting (handover guide section 3)

1. SampConnect admin: Admin → Integrations → SampForce calendar → create an API key (`sc_live_…` / `sc_test_…`).
2. SampForce Super Workspace: API & Integrations → **SampConnect calendar**. Paste the API address
   (`https://<sampconnect>/api`) and the key, press Test & save. SampForce calls `GET /v1/calendar/health`.
3. SampForce then shows **its webhook address and a signing secret it made itself** (`whsec_…`, Show / Copy). Nobody
   has to invent or type a secret. A new secret can be typed under Edit at any time.
4. SampConnect admin pastes both, presses Save, then Test connection. SampConnect sends a signed `ping`; SampForce
   answers 200.

Optional fields on the SampForce side: **Company calendar** (the email of the person whose SampConnect calendar is
the company calendar, empty = SampConnect's organisation owner) and **Who emails attendees** (see below).

## Busy times

`GET /v1/calendar/busy?from=&to=` (at most 400 days apart; SampForce asks from yesterday to the end of the booking
window). SampForce skips items with `sampforceId` (its own meetings) and `sampforceBlockId` (its own blocks), and
items that are meetings it already took in. `person` (per-person calendars) is matched to a team member by email.
Holidays (`holiday:…`, `allDay`) close those days. Read before every booking (at most once a minute), every five
minutes, on Sync now, and after `calendar.busy.changed`.

## Meetings: PUT /v1/calendar/events/{sampforceId}

```json
{
  "title": "Demo",
  "description": "Walk through the Q1 tracker\n\nAgenda:\n…",
  "start": "2026-12-14T05:30:00.000Z",
  "end": "2026-12-14T06:15:00.000Z",
  "timeZone": "Asia/Kolkata",
  "status": "confirmed",
  "attendees": [
    { "name": "Kunal Sharma", "email": "kunal@acme.com", "role": "organizer" },
    { "name": "Marco Silva", "email": "marco@acme.com", "role": "team" },
    { "name": "Neha Gupta", "email": "neha@client.com", "role": "client" }
  ],
  "link": "https://sampforce.example.com/app/meetings/…",
  "mtgRef": "MTG-01041",
  "company": { "name": "Acme Industries", "domain": "client.com" },
  "type": "Demo",
  "location": "",
  "media": "video",
  "revision": 3,
  "eventId": "6b1a…"
}
```

- `organizer` is the meeting's owner, `team` the other team members, `client` the client login and the client-side
  participants. Internal notes are never sent.
- `type`: discovery → Discovery, demo → Demo, follow-up → Follow-up, business / commercial / negotiation → Sales
  meeting; other kinds go as SampForce's label.
- `media`: `audio` when Add meeting → SampConnect room → Audio only; `video` otherwise.
- `location`: empty for a SampConnect room; another platform's name and link otherwise.
- `status`: `tentative` while a client's request waits for the team, `confirmed` otherwise.
- `revision` grows with every SampForce change; `eventId` is sent once SampForce knows SampConnect's id.
- `calendar` is sent only when the connection names a company calendar.
- Meetings are at most **12 hours** (SampForce refuses longer ones when they are made).
- The answer's `id` is kept; `joinUrl` becomes the meeting's link (for a SampConnect room it always follows
  SampConnect; a meeting on another platform keeps the team's own link).

Cancelled or declined: `DELETE /v1/calendar/events/{sampforceId}?eventId=`. 204 and 404 count as done.

## Blocked time: PUT / DELETE /v1/calendar/blocks/{blockId}

SampForce sends two kinds of blocked time, so a blocked date is visible in every calendar:

| SampForce | blockId | Body |
| --- | --- | --- |
| Busy time marked in Client Workspace → Calendar | `blk_<id>` | `start`, `end`, `title`, `allDay`, `person` = the team member's email, empty for the whole company |
| A blocked date in Client Workspace → Settings → availability | `day_<YYYY-MM-DD>` | midnight to midnight in the organisation's time zone, `allDay: true`, `title: "Blocked day"`, `person: ""` |

SampForce compares what SampConnect should hold with what it last sent, so only new, changed and removed blocks are
sent (after each change, every five minutes, and on Sync now). Blocks are at most 62 days. A removed block is
DELETEd; 404 counts as done. Blocks in the past are not sent.

## Errors, retries and limits

SampConnect answers errors as `{"error":{"code","message"}}`. SampForce puts the code and message in the sync log.

| Answer | SampForce does |
| --- | --- |
| 400 `VALIDATION_FAILED` | Stops retrying that change (the log says "Not tried again"); Sync now or the next edit tries again |
| 401 / 403 | Says the key was refused, so the admin makes a new key |
| 404 on DELETE | Done |
| 409 `CONFLICT` | Tries again after a second (twice), then the worker retries |
| 429 `RATE_LIMITED` | Waits `Retry-After` (up to 10 s, then the worker retries) |
| 5xx, timeout (8 s) | Worker retries: 30 s, 1, 2, 4 … minutes, 8 tries; then Sync now |

## Webhooks from SampConnect

Header `X-Sampforce-Signature: t=<unix>,v1=<hex HMAC-SHA256 of "t.rawBody">`, five-minute window.

| event | SampForce does |
| --- | --- |
| `ping` | 200 |
| `calendar.busy.changed` | reads busy times again |
| `calendar.event.created` | if `sampforceId` names a SampForce meeting, treats it as an update; otherwise makes a meeting (origin SampConnect, `MTG-` number, company by domain or name, team from attendees with a login, the `organizer` as owner, `media`, `joinUrl`), once per `eventId` |
| `calendar.event.updated` | moves, confirms or cancels the meeting (by `sampforceId`, else `eventId`); title for SampConnect-made meetings; `media`, `joinUrl` |
| `calendar.event.deleted` | cancels the meeting |

`status` may be `tentative`, `confirmed`, `cancelled` or `declined` (= cancelled). `category` and `location` are
accepted. Repeats (same delivery `id`), older revisions and SampForce's own changes are answered 200 and logged as
skipped. 400 only for a body that can never be accepted (no event id, no title or times on `created`). Unknown events
are answered 200.

## Who emails attendees (handover guide 6.1, decided by Kunal)

| Booked in | Who emails |
| --- | --- |
| SampForce (Meetings section) | SampForce: the invitation (.ics, `METHOD:REQUEST`) with SampConnect's `joinUrl`, sent after SampConnect answered the PUT; an update when the title, time, link or client list changes; a cancellation (`METHOD:CANCEL`). Each is in the meeting's history. |
| SampForce (Client Workspace booking) | SampForce, as before: the client login gets the request, confirmation, move and cancel emails with a calendar file |
| SampConnect, or a SampConnect booking link | SampConnect. SampForce only records the meeting. |

The connection's **Who emails attendees** setting (SampForce by default) switches SampForce's invitations off when it
is set to SampConnect; set the same choice in SampConnect (Admin → Integrations → SampForce calendar).

## Limitations (honest)

- Nothing here has been run against SampConnect itself; only against the stand-in.
- One company calendar per organisation. Per-person calendars (a list of emails in `calendar`) are in SampConnect's
  guide (5 D) but SampForce does not use them yet; blocks for one person already carry `person`.
- Invitations go through SampForce's own email (the organisation's own SMTP server, else SampForce's). Without email
  set up, the sync log says no invitation could be sent.
- Two people changing the same meeting in both places within seconds: the later change wins in each system.
