# SampConnect calendar API, version 2

This is what SampConnect has to offer so SampForce's Client Workspace can use SampConnect as the company booking
calendar (ADR 0134). Kunal, 2026-12-09: client meetings go to SampConnect, never to Google Calendar. SampForce
already sends and reads exactly this. The stand-in at `apps/api/test/fixtures/sampconnect-calendar-fixture.ts`
implements this document and is what SampForce's tests run against. Nothing here has been tried against SampConnect
itself yet.

**Version 2 (ADR 0146, 2026-12-09)** makes the sync two-way for the new Meetings section, which shares one meeting
record with the Client Workspace. Everything in version 1 still works unchanged; the additions are marked **v2** and
listed in "What SampConnect must add for v2" at the end.

This is a connection of its own, **SampConnect calendar**. The planned SampConnect chat/CRM link and every other
connection stay as they are.

| Direction | Call | Purpose |
| --- | --- | --- |
| SampForce → SampConnect | `GET    {base}/v1/calendar/health` | Check the address and key when the Super Workspace connects |
| SampForce → SampConnect | `GET    {base}/v1/calendar/busy?from=&to=` | Busy times, so clients are never offered them |
| SampForce → SampConnect | `PUT    {base}/v1/calendar/events/{sampforceId}` | Create or update a meeting (client meeting or Meetings) |
| SampForce → SampConnect | `DELETE {base}/v1/calendar/events/{sampforceId}` | Remove a declined or cancelled meeting |
| SampConnect → SampForce | `POST   {SampForce API}/api/v1/hooks/sampconnect-calendar/{connectionId}` | Changes made in SampConnect (optional, makes it instant) |

`{base}` is the address typed into **API & Integrations → SampConnect calendar → SampConnect calendar API address**,
for example `https://connect.example.com/api`. When the connection names a **Calendar to use**, every call carries it
as `?calendar=<value>` (and in the body of PUT). Without it SampConnect uses the organisation's company calendar.

## Authentication

Every call from SampForce has `Authorization: Bearer <API key>`, the key SampConnect created for SampForce. Answer
401 or 403 for a wrong key. SampForce gives up after 8 seconds per call.

## GET /v1/calendar/health

`200` with `{ "calendar": { "id": "cal_1", "name": "Frequent Research meetings", "timeZone": "Asia/Kolkata" } }`.
`calendar.name` is shown as "Connected as ...".

## GET /v1/calendar/busy

Query: `from`, `to` (ISO 8601 instants), optional `calendar`. SampForce asks for yesterday up to the end of the
booking window (Client Workspace settings, "days ahead", plus two days).

```json
{ "busy": [
  { "id": "evt_91", "start": "2026-12-10T09:30:00Z", "end": "2026-12-10T10:30:00Z", "title": "Board call" },
  { "id": "evt_92", "start": "2026-12-12T00:00:00+05:30", "end": "2026-12-13T00:00:00+05:30", "allDay": true },
  { "id": "evt_93", "start": "2026-12-11T05:00:00Z", "end": "2026-12-11T05:30:00Z", "sampforceId": "6f0c…" }
] }
```

- Every event, meeting or out-of-office time that makes the calendar busy, at most 5,000.
- `title` is optional and only ever shown to the organisation's team, never to clients.
- Events SampForce created itself carry `sampforceId` (the id SampForce used in PUT). SampForce skips those, because
  it already knows its own meetings.

SampForce reads this when a client opens the booking page or books (at most once a minute per organisation), every
five minutes in the background, on "Sync now", and right after a webhook. When SampConnect cannot be reached the
last busy times read are used, and the team sees the error on the calendar page.

## PUT /v1/calendar/events/{sampforceId}

Create the event, or update it when one with this `sampforceId` exists (idempotent: SampForce may send the same
body twice).

```json
{
  "calendar": null,
  "title": "Capability discussion (Binary Research)",
  "description": "Capability discussion\nWe would like to understand your panel reach",
  "start": "2026-12-10T05:00:00.000Z",
  "end": "2026-12-10T05:30:00.000Z",
  "timeZone": "Europe/London",
  "status": "tentative",
  "location": "https://meet.example.com/abc",
  "url": "https://app.example.com/app/client-workspace?tab=meetings&meeting=6f0c…",
  "attendees": [
    { "name": "Priya Shah", "email": "priya@binary.example", "role": "client" },
    { "name": "Neha Manager", "email": "neha@frequentresearch.example", "role": "team" }
  ],
  "source": { "app": "sampforce", "type": "client_meeting", "id": "6f0c…" }
}
```

- **v2** `eventId`: SampConnect's own id when the meeting was made in SampConnect (see `calendar.event.created`) or
  SampConnect answered one earlier; `null` otherwise. When set, update THAT event (and remember `sampforceId` on it)
  instead of creating a new one.
- **v2** `revision`: SampForce's change counter for this meeting, higher on every change. Keep it on the event and send
  it back as `sampforceRevision` in a webhook about a change that came from this PUT (see "Loops" below).
- **v2** `source.type` is `meeting` for meetings made in the Meetings section (`url` then points to
  `/app/meetings/{id}`) and `client_meeting` for Client Workspace bookings. `attendees` also lists the meeting's
  participants (role `client`) and team (role `team`). Optional `agenda` and `reference` (`MTG-00042`) may be shown.
  Internal notes are never sent.
- `status`: `tentative` while the client's request waits for the team, `confirmed` once the team confirms.
- `timeZone` is the client's own time zone (for display); `start` and `end` are exact instants.
- Answer `200` or `201` with `{ "id": "<SampConnect's event id>", "joinUrl": "https://..." }`. `joinUrl` is
  optional: when SampConnect makes a meeting room, SampForce uses that link for the meeting if the team has not set
  one.
- Whether SampConnect emails the attendees is SampConnect's choice. SampForce already emails the client a calendar
  file (.ics) on request, confirm, move and cancel.

## DELETE /v1/calendar/events/{sampforceId}

Sent when the meeting is declined or cancelled (by the client or the team). `200`, `204` or `404` all count as done.
**v2**: when the meeting has a SampConnect id, the call carries it as `?eventId=<id>`.

## Webhook: SampConnect → SampForce (optional)

After connecting, SampForce shows the webhook address on the connection
(`{SampForce API}/api/v1/hooks/sampconnect-calendar/{connectionId}`). Set the same signing secret in both places.

Header `X-Sampforce-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">`, within five minutes,
the same scheme as every other Sampledge webhook. Body:

```json
{ "id": "dlv_1", "event": "calendar.event.updated", "createdAt": "2026-12-09T10:00:00Z",
  "data": { "sampforceId": "6f0c…", "start": "2026-12-10T06:00:00Z", "end": "2026-12-10T06:30:00Z", "status": "confirmed", "joinUrl": "https://..." } }
```

| event | data | SampForce does |
| --- | --- | --- |
| `ping` | — | nothing (answers 200) |
| `calendar.busy.changed` | optional `{ from, to }` | reads `/v1/calendar/busy` again at once |
| `calendar.event.updated` | `sampforceId`, optional `start`, `end`, `status` (`tentative` / `confirmed` / `cancelled`), `joinUrl` | moves, confirms or cancels that meeting; the team is told in the bell and the client by email with a calendar file |
| `calendar.event.deleted` | `sampforceId` | cancels that meeting (as cancelled by the team) |
| **v2** `calendar.event.created` | see below | takes the meeting in as a SampForce meeting (once per `eventId`) |

**v2: naming the meeting.** In `calendar.event.updated` and `calendar.event.deleted`, send `sampforceId`, SampConnect's
own `eventId`, or both. Meetings made in SampConnect have no `sampforceId` until SampForce sends a change back, so use
`eventId` for them. `calendar.event.updated` may also carry `title` (applied to meetings made in SampConnect only).

**v2: `calendar.event.created`.** Send it when someone makes a meeting in SampConnect itself:

```json
{ "id": "dlv_7", "event": "calendar.event.created", "createdAt": "2026-12-09T10:00:00Z",
  "data": { "eventId": "evt_501", "title": "Panel review", "description": "optional",
            "start": "2026-12-12T09:30:00Z", "end": "2026-12-12T10:15:00Z", "timeZone": "Asia/Kolkata",
            "status": "confirmed", "joinUrl": "https://connect.example.com/room/xyz",
            "attendees": [ { "name": "Priya Shah", "email": "priya@binary.example" },
                           { "name": "Neha", "email": "neha@frequentresearch.example" } ],
            "company": { "name": "Binary Research", "domain": "binary.example" },
            "revision": 1 } }
```

`eventId`, `title`, `start` and `end` are required (`400` otherwise). SampForce makes a meeting with origin
SampConnect and an `MTG-` number. Its company is the CRM company whose domain matches `company.domain` or an
attendee's email domain (else the exact company name). Attendees with a SampForce login join the meeting's team,
and the first of them becomes the organiser. The team is told in the bell. A `tentative` event becomes "Pending
confirmation"; a `cancelled` one is ignored. The same `eventId` again (another delivery) is not taken in twice, and
the event is no longer counted as a busy time, since it is now a meeting.

**v2: repeats and loops.**

- Every delivery has a unique `id`. A delivery SampForce has already applied is answered `200` and ignored, so retry
  freely.
- Send `revision` (a number that grows with every change of the event in SampConnect). SampForce ignores a change
  whose `revision` is not higher than the last one it applied (a late or out-of-order delivery).
- Do not send webhooks for changes that SampForce itself made with PUT or DELETE. If SampConnect cannot avoid that,
  mark them with `"changedBy": "sampforce"` or `"sampforceRevision": <the revision from the PUT>`; SampForce then
  ignores them. Changes made by people in SampConnect should carry `"changedBy": "sampconnect"` (or no marker).
- SampForce never sends a change back for something it applied from a webhook, so a webhook cannot echo forever.

**v2: sync log.** Every send (create, update, delete, with failures and the try number) and every webhook (applied or
ignored, and why) is listed in SampForce under Meetings → SampConnect chip → Sync log, and on each meeting's page. Kept
90 days. Failed sends are retried automatically 8 times with a growing wait (30 s, 1, 2, 4 … minutes), then with
"Sync now".

Answers: `200` when done, `401` for a bad signature, `503` while the connection is missing or has no secret (retry
later), `400` for a body SampForce cannot read. Unknown events are answered `200` so they are not retried.

Without the webhook nothing is lost: SampForce reads busy times every five minutes and before every booking.

## Double booking

SampForce checks the slot inside the booking's own database transaction after reading the latest busy times, and
two bookings at the same moment are serialised (one wins, the other is asked to pick another time). Something added
in SampConnect in the few seconds between SampForce's last read and a booking can still overlap: the webhook
(`calendar.busy.changed`) keeps that window small.

## What SampConnect must add for v2

Version 1 keeps working without these. To get the two-way sync for the Meetings section, the SampConnect team adds:

1. **Webhook `calendar.event.created`** for meetings made in SampConnect, with the body above.
2. **`eventId` in `calendar.event.updated` / `calendar.event.deleted`** for events SampForce did not make.
3. **Accept `eventId` and `revision` in PUT** (update that event instead of making a new one; keep `sampforceId`), and
   `?eventId=` in DELETE.
4. **A unique delivery `id` and a growing `revision`** on every webhook.
5. **No webhooks for SampForce's own changes**, or mark them with `changedBy: "sampforce"` / `sampforceRevision`.
6. Optional: show `agenda`, `reference` and the `meeting` source link on the event.

## Limitations (honest)

- Nothing here has been run against SampConnect itself; SampForce is tested against the stand-in
  (`apps/api/test/fixtures/sampconnect-calendar-fixture.ts`).
- Without the webhook, meetings made in SampConnect are only seen as busy times, not as meetings: `/v1/calendar/busy`
  does not carry enough to make a meeting.
- Two people changing the same meeting in both places within seconds: the later change wins in each system, and the
  sync log shows both. SampForce does not merge field by field.
- A meeting made in SampConnect whose attendees match no CRM company is kept without a company; the team can set one.
