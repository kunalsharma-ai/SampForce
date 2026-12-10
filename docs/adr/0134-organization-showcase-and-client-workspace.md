# 0134. Organization showcase and the Client Workspace

Date: 2026-12-09. Status: accepted.

## Context

My Organization (ADR 0100) keeps the organisation's own profile, a document library, sealed credentials and short-lived
share links. Kunal asked (2026-12-09) for much more room to present the company, and for a separate **Client Workspace**:
named client logins (for example "Binary") that open a read-only, attractive presentation of the organisation, with a
full record of what each client does there, comments and reactions on documents, a chat with the team and a meeting
booking calendar.

## Decision

### 1. My Organization stays the single source

The client presentation reads the same records as My Organization; nothing is uploaded twice. Changes show to clients on
their next load (the client pages refetch every 60 seconds and on focus).

- **Profile.** New fields on `org_profiles`: introduction (the existing description), detailed overview, mission, vision,
  core values, key business highlights, specialization, industry, geographical presence, GST number, CIN number,
  corporate office (an office labelled "Corporate office"). Company auto-fill (ADR 0076, 0079) is not changed.
- **Showcase items** (`org_showcase_items`, one collection, a `kind` per section): capabilities and services, case
  studies, digital platforms (Turntopinion, My Health Opinions, My Frequent Reward, Sample Page are offered as starters,
  not created silently), sample product families (children of a platform), social channels ("Connect with us"), team
  members ("Our team"), media (videos by link) and custom sections ("Additional information"). Each item has a title,
  short and long text, an image (logo, photo or picture, 2 MB, checked from its bytes), links, a video link, supporting
  documents from the library, an order, active/inactive, and who among clients sees it. Kind-specific fields live in
  `details` (a case study's challenge, approach, methodology, execution, deliverables and outcomes; a person's
  department, email, phone, LinkedIn and whether email and phone may be shown to clients; a platform's category,
  features, services and call to action).
- **Social links.** Social channels replace the profile's `socialLinks` editor; saving them writes the profile's
  `socialLinks` too, so ADR 0100 share links keep working. Existing links are brought in once, the first time the
  section is opened.
- **Team from Companies.** "Bring in from Companies" copies the employees (name, designation, department, email, phone,
  LinkedIn) of a company record the person picks (for example the organisation's own company in the CRM) into Our team.
  It reads the stored employees; it does not run or change auto-fill.
- **Documents.** Any file type except programs and scripts: executables are refused by extension and by their first
  bytes (Windows, Linux and Mac programs, `#!` scripts), and a ZIP is refused when a file inside it has a blocked
  extension. Files over 8 MB are stored in 8 MB chunks (`org_file_chunks`), so a file can be up to 100 MB (videos);
  MongoDB's 16 MB document limit no longer caps a file. Video and audio stream with HTTP range requests. A document
  can also be an external link with no file. New fields: status (active, draft, archived), internal notes (never sent to
  clients), and **client access**: internal only, all clients, selected clients, or restricted (every client sees the
  title and can ask for access; only clients granted it can open it). The ADR 0100 "approved for clients" flag stays and
  means "client access is not internal".
- **Categories.** The ADR 0100 categories, relabelled where the spec names them, plus company profile, case studies,
  research capabilities, project samples, company policies and media; and custom categories (`org_document_categories`).

### 2. The Client Workspace (new main menu entry)

- **Who manages it.** The Super Workspace always. A Manager Workspace with **manage** on Administration is a
  client workspace manager. Every other member sees only the clients they are assigned to, and can answer their
  comments, chat and meetings. Organisation content follows ADR 0100's rules (edit on Administration).
- **Client accounts** (`client_accounts`): company and brand name, contact person, designation, email, phone, website,
  industry, address, internal notes (never sent to the client), assigned team members, sections the client may not see,
  expiry date, enabled or disabled. Usernames are unique across all SampForce organisations (the login page has one
  address), generated from the brand (`binary_client`) or typed. Passwords are generated (16 characters from an
  unambiguous alphabet), hashed with argon2 like every other password, shown once, and can be reset or regenerated.
  Credentials can be sent through a **one-time password link** (sealed with the secret box, opens once, 72 hours).
- **Login** at `/client-workspace`: its own session (`sf_client` cookie, HttpOnly, scoped to
  `/api/v1/client-workspace`, 12 hours idle, 7 days at most), five wrong passwords lock the account for 15 minutes,
  disabling or expiring an account or resetting its password ends its sessions at once. No CRM route accepts a client
  session and no client route accepts a member session. "Forgot password" emails a reset link when the client has an
  email and SampForce's mail is set up; otherwise it tells the team.
- **What a client sees** is computed on the server for every request: active profile sections and items whose client
  access lets this client in, minus the sections hidden for this client; only active documents. Internal notes,
  internal documents, other clients and admin settings never leave the server. View and download only.
- **Activity** (`client_activity`): sign-ins, failed sign-ins, sign-outs, section opens, document views and downloads,
  link clicks (recorded by the page before it opens the link in a new tab), video plays, comments, reactions, messages,
  meeting requests and access requests, with time, IP and browser. "Online now" means a heartbeat in the last 90 seconds
  (the page sends one every 30 seconds while it is visible) and shows the section open. Scrolling is **not** recorded,
  and the login page tells clients that their activity is recorded. Previously downloaded files cannot be recalled.
- **Comments and reactions** on every document and showcase item: comments with status (pending, resolved), replies
  from the team, client edits and deletes of their own; reactions like, love, helpful and interested, one of each per
  client per item.
- **Chat**: one private conversation per client, with status, priority and an assigned team member, text and
  attachments (any safe type, 10 MB) and document references. Near real time: both sides poll every 5 seconds while
  open. The team chat (ADR 0069) is for members of one workspace only, so clients do not join it.
- **Meetings on one company booking calendar.** Client Workspace > Calendar holds the organisation's booking hours
  (time zone, working days, hours, slot length, gap between meetings, minimum notice, how far ahead, days off, meeting
  types) and busy times. A busy time can be marked by hand (optionally naming a person) or read from SampConnect, and
  any busy time or meeting closes the slots it touches: if there is a meeting at 3 p.m. for one client, 3 p.m. is not
  offered to another. Clients see only free slots, in their own time zone, and pick a type, subject and preferred
  contact. Double booking is refused inside the booking transaction (`SLOT_TAKEN`, the page reloads the free times).
  The team confirms (with a meeting link), declines, moves, cancels, assigns or marks a meeting held. Emails carry an
  `.ics` file when SampForce's mail is set up. Per-person calendars can be added later if wanted.
- **SampConnect calendar** (Kunal, 2026-12-09: no Google Calendar). A new integration card, `sampconnect_calendar`,
  separate from the existing SampConnect connection, which is not changed. SampForce writes the contract
  (`docs/integrations/sampconnect-calendar-api.md`): SampForce reads busy times from SampConnect, pushes confirmed,
  moved and cancelled meetings to it (retried when SampConnect is down), and SampConnect can post busy-time changes to
  the connection's own webhook. The SampConnect team builds their side; SampForce is tested against a stand-in.
- **Notifications** (bell, and email when mail is set up) for sign-ins, downloads, comments, reactions, messages,
  meeting requests and changes, access and password-reset requests, each switchable in Client Workspace settings. A
  worker sweep reminds the assigned people 24 hours and 1 hour before a confirmed meeting.
- **Reports**: activity and comments export as CSV; engagement totals per client; storage used by the library.

### 3. Follow-up (2026-12-09): dashboard, team chat, every workspace, Find our details

- **Every workspace creates clients.** Anyone with Client Workspace access can add a client login. The person who
  created a login owns it: only they (or a manager with Administration rights) edit, reset, end sessions or delete
  it. Non-managers see only the clients they created or are assigned to. Settings stay with managers.
- **Client chat lives in Team chat.** Each client account gets one conversation of the new chat kind `CLIENT`
  (direct key `client:<accountId>`), named after the client's brand or company (for example "Binary Insights").
  Its members are the login's creator (falling back to the assigned people, then managers), so a client's
  message reaches only them. Client messages are mirrored into team chat with a "Client" badge and are locked
  (no edit or reactions); a reply from Team chat or from the Client Workspace page is saved once, shown in both
  places, and emailed to the client. Links and attachments are refused in the team-chat composer for clients.
- **Find our details.** My Organization > Company profile has a finder: type the company name and website and
  SampForce calls the existing company auto-fill engine (`enrichment.preview`, unchanged, ADR 0076/0079) and the
  logo look-up. Found values are shown as suggestions to tick; ticked ones fill the profile, social cards and
  Our team, which clients then see. Legal documents, attachments and capabilities stay manual.
- **Client dashboard.** The portal overview is a dashboard: HUD hero, 3D logo with flag, social icons, counters,
  a globe, section tiles and flags. Animations run a fixed number of times (idle CPU rule) and stop under
  prefers-reduced-motion.

## Build order (built in stages, delivered as one pull request)

1. Organization content: profile fields, showcase items, social channels, team (with Bring in from Companies),
   documents (any safe type, chunks, links, status, notes, client access, custom categories), the redesigned page.
2. Client Workspace: client accounts and credentials, the login, the client presentation, activity and online now.
3. Comments, reactions, chat, meetings, notifications, reports.

## Consequences

- Videos up to 100 MB live in MongoDB chunks; the nginx gateway in `deploy/` allows 110 MB request bodies. A server's own
  gateway needs the same `client_max_body_size`.
- Usernames are unique across organisations, so a popular brand name gets a number (`binary_client2`).
- Until SampConnect ships its side of the calendar contract, busy times are marked by hand and meetings go out by `.ics`.
- Polling, not WebSockets, carries client chat and presence: simpler and enough for a handful of clients at a time.
