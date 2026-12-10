# SampBidx build brief: receiving clients, RFQs, RFQ emails and documents from SampForce

**For:** the SampBidx team (or the AI assistant building SampBidx).
**From:** SampForce, the sales CRM of Frequent Research.
**Goal:** when a salesperson presses **Send to SampBidx** on a company in SampForce, SampBidx receives the whole
company (its dashboard), the client's primary and CC people, the RFQ, the RFQ email with its subject line and its
documents, and shows them in a clear, attractive client dashboard and RFQ view with nothing overlapping.

Sample requests are attached next to this brief:

- `sample-client-v2.json`: a company sent as a client (version 2)
- `sample-rfq-with-recipients.json`: an RFQ sent with the client
- `sample-rfq-email-with-client.json`: the RFQ email (subject, text, documents) sent with the client
- `sample-status-callback.json`: a status update SampBidx sends back
- `sampbidx-api.md`: the full API contract, field by field

---

## 1. What SampBidx must accept

All calls come from SampForce to the **API address** the SampForce admin entered (example
`https://sampbidx.sampledge.com/api`). Every call carries:

```
Authorization: Bearer <API key created in SampBidx for SampForce>
Idempotency-Key: <SampForce transfer id>
User-Agent: SampForce
```

| # | Call | Body | What SampBidx does |
| --- | --- | --- | --- |
| 1 | `GET /v1/ping` | none | Answer `200 {"ok":true,"account":{"name":"…"},"apiVersion":"v1"}`. |
| 2 | `PUT /v1/clients/{externalId}` | JSON (`sample-client-v2.json`) | Create or update the client and its dashboard, offices, logo and people. |
| 3 | `POST /v1/rfqs` | multipart: `rfq` JSON part + `files` parts | Create the RFQ, linked to the client and its people. |
| 4 | `POST /v1/rfq-emails` | multipart: `email` JSON part + `files` parts | Store the RFQ email with its subject and documents, linked to the client. |
| 5 | `PUT /v1/deals/{externalId}` | JSON | Create or update a deal for a client (already specified, unchanged). |
| back | `POST {SampForce callback URL}` | JSON, HMAC signed | Tell SampForce about status changes (already specified). |

**Order of a send from the company dialog:** 2 (client) first; only if it succeeds, 3 (RFQ, if one was picked),
then 4 (RFQ email, if one was typed). Each is its own request with its own `Idempotency-Key`.

### Answers

- Success: `200` (updated) or `201` (created) with `{"id":"…","url":"https://…","status":"created"}`. For a client
  also `"contacts":[{"externalId":"…","id":"…"}]`, one per person received.
- **Same `Idempotency-Key` again → same record, same answer.** Never create a second record for a retry.
- Errors: `{"error":{"message":"A sentence a salesperson can read"}}` with `400`/`422` (bad data), `401`/`403` (key),
  `409` (duplicate), `413` (too large), `5xx` (try later). SampForce shows the message to the person as written.
- Limits to accept: JSON bodies up to 3 MB (a client with its logo is up to about 1.5 MB), up to 20 files and 40 MB
  per multipart request, 20 MB per file.

---

## 2. Rules for processing

### Client (`PUT /v1/clients/{externalId}`)

1. `externalId` is SampForce's company id. **One client per `externalId`, forever.** Look it up; update if found,
   create if not. Never match clients by name.
2. Check `schemaVersion`. Missing = version 1 (only `company`, `offices`, `contacts`). `2` = everything below.
3. **People** (`contacts[]`): match by `id` (your id, sent back after the first time), else `externalId`, else
   email (case-insensitive). Update the match; create if none. Store `role` (`PRIMARY` or `CC`) and `sharedRfq`
   from the **latest** send. People not in the list are left untouched (not deleted).
4. **Offices** (`dashboard.offices`): the list is complete each time. Replace the client's offices with it. Branches
   have `kind: "BRANCH"` and a stable `externalId`; keep your branch rows keyed by it.
5. **Logo** (`dashboard.logo`): `dataBase64` is the image (PNG, JPEG, WebP, ICO or SVG, at most 1 MB). If `sha256`
   equals the stored one, skip. Otherwise decode, check the bytes really are an image of that type (reject other
   content), store it, and serve it from your own URL. `null` = the company has no logo: keep showing initials.
   **SVG:** sanitise it (strip scripts, event handlers, external references) or convert it to PNG before serving.
6. **Everything else in `dashboard`**: store as given (a JSON column per section is fine). Text can be `null`, lists
   can be empty. Never invent values to fill gaps.
7. `relationship` (`null` or `{status:"WON", wonAt, wonDeal}`): mark the client as a customer when present.

### RFQ (`POST /v1/rfqs`)

- Link to the client by `client.id` (or `client.externalId`). `contact` is the person who shared the RFQ.
- `recipients.primary` and `recipients.cc` are who the quote goes to (To) and who is copied (Cc).
- Keep `rfq.lines` as separate rows (one per country and target group).

### RFQ email (`POST /v1/rfq-emails`)

- `email.subject` is the **RFQ subject line**. `email.text` is the email exactly as the client wrote it (plain text,
  line breaks matter). `files` parts are the documents, each with its file name; `attachments[]` lists the same files
  with `name`, `contentType`, `sizeBytes`, `sha256`.
- Link it to the client (`client`) and the person (`contact`), and keep `recipients` for the reply.
- Check every file's size and sha256 against `attachments[]`; refuse the request (422) if they do not match.

### Documents (all files)

- Store files in object storage (S3-compatible or disk outside the web root), never in the web root.
- Keep: original file name, content type, size, sha256, which RFQ/email it belongs to, received time.
- Scan with an antivirus (ClamAV is fine) before anyone can download; show "Checking…" until then.
- Refuse executables (`.exe`, `.bat`, `.cmd`, `.sh`, `.js`, `.msi`, `.scr`, `.com`, `.ps1`, `.vbs`, `.jar`, `.apk`).
- Serve downloads with `Content-Disposition: attachment` and the original name; preview PDFs and images inline only
  from your own domain.

---

## 3. Data model (suggested)

```
clients            id, external_id (unique), name, legal_name, lead_number, status_name, status_color,
                   industry, website, overview, ai_summary, founded_year, employee_count, company_size,
                   company_type, operating_status, ceo, parent_company, ownership, won_at,
                   profile_json, location_json, contact_details_json, social_links_json, business_json,
                   more_details_json, custom_fields_json, performance_json,
                   logo_path, logo_sha256, logo_content_type, schema_version, last_synced_at
client_offices     id, client_id, kind (HEAD_OFFICE|OFFICE|BRANCH), external_id (branches), label, country,
                   state, city, address, postal_code, email, phone, contact_person, website, position
client_contacts    id, client_id, external_id, name, email, phone, job_title, department, linkedin_url,
                   country, time_zone, role (PRIMARY|CC), shared_rfq, may_receive_quotes, marketing_consent
rfqs               id, client_id, external_id, number, project_name, …, contact_id
rfq_recipients     rfq_id, client_contact_id, role (PRIMARY|CC)
rfq_emails         id, client_id, rfq_id (nullable), subject, body_text, from_text, received_at, contact_id,
                   idempotency_key (unique)
rfq_email_recipients  rfq_email_id, client_contact_id, role
documents          id, owner_type (rfq|rfq_email), owner_id, file_name, content_type, size_bytes, sha256,
                   storage_path, scan_status (pending|clean|infected), created_at
inbound_requests   idempotency_key (unique), path, record_id, status_code, response_json, received_at
```

---

## 4. Screens to build

Design language: white cards with a 1px light border and 12–16px rounded corners on a light grey page, a soft
teal-to-violet gradient band in headers, one accent colour for Primary (teal/blue) and another for CC (sky/indigo),
16px base text, 12–13px labels in muted grey. Dark mode: dark navy cards with the same structure. Every text and
badge must reach 4.5:1 contrast.

### 4.1 Clients list

- Table or cards: logo (40px, initials fallback), name, lead number, industry, country flag + city, status chip,
  number of offices/branches, Primary people count, last synced, "Customer" badge when won.
- Search by name, lead number, person email. Filter by country, status, customer.

### 4.2 Client dashboard (one page per client)

Top to bottom, max width about 1280px, 24px gaps:

1. **Header card** (full width). Gradient band 80px high behind the top. Logo 96px square on the left (sits over the
   band with a 4px white ring), then: name (20–24px bold) + lead number pill + status chip + "Client since {date}";
   legal name on the next line (muted); a line with industry icon + industry, flag + "City, Country", time zone;
   then fact pills: "Founded 2011", "320 employees", company type, operating status. Under the header, the overview
   paragraph (max 4 lines, "Show more" to expand).
2. **Counts strip** (full width, 7 equal tiles, 2 per row on phones, 4 on tablets): Employees, RFQs received,
   RFQs submitted, RFQs won, RFQs lost, Open opportunities, Won opportunities. Label 11px muted, number 20px bold in
   the tile's colour. Values from `dashboard.performance` (counts at the time SampForce sent them; show "as of
   {last synced}" under the strip).
3. **Two-column grid** (one column below 1024px wide) of cards, each with an icon chip + title:
   - **People** (put first, it matters most): a "PRIMARY" group then a "CC" group. Each person: name (bold), star
     icon if `sharedRfq`, job title (muted), then email and phone with icons, each copyable and clickable
     (`mailto:`, `tel:`). Primary badge filled in the primary colour, CC badge in the CC colour.
   - **Offices and branches ({n})**: one row per office: flag, label, a small kind pill (HEAD OFFICE / OFFICE /
     BRANCH), the address on one wrapped line, then contact person, email, phone. Head office first.
   - **Business information**: Services, Products, Industries served, Certifications, each a wrapped row of chips.
   - **Website, emails and social profiles**: label/value rows (Website, Emails with labels in brackets, Phones,
     Contact page), then social profile chips (platform name + external-link icon) opening in a new tab with
     `rel="noopener noreferrer"`.
   - **Leadership and ownership**: CEO, Founders, Leadership "Name (Title)", Parent company, Ownership.
   - **More details**: Business category, Specialties, each `moreDetails` label/value, then each custom field.
   - **RFQs and RFQ emails**: newest first, each row with subject/project name, received date, documents count,
     status; opens 4.3.
   Hide a card whose section is empty, except People and Offices, which show "None recorded".

### 4.3 RFQ view (and RFQ email view)

- Header: RFQ subject line (large), client logo + name (link to the dashboard), received date, status, "Sent from
  SampForce by {sentBy.name}" and the client POC from `clientTeam.poc`.
- **To / Cc block**: "To" chips for every Primary person, "Cc" chips for every CC person (name + email). The
  "Prepare quote" action pre-fills these.
- **The email**: shown exactly as received, in a bordered box, `white-space: pre-wrap`, readable 14–15px, max height
  about 480px with its own scroll, links made clickable but never HTML-rendered (it is plain text; escape it).
- **Documents**: a list (not tiny icons) with file-type icon, full file name (wrapped or truncated with the full name
  on hover), size, scan status, Preview (PDF/images) and Download buttons. "Download all" as a zip.
- **RFQ details** (when an RFQ was sent): service category, service, methodology, deadline, and the country lines as
  a table (Country, Target group, Quota, LOI, IR %, CPI or "to quote") that scrolls sideways on small screens.

### 4.4 Quote / reply composer

Pre-fill To = all Primary emails, Cc = all CC emails, subject "Re: {RFQ subject line}". The bid manager can change
them before sending.

---

## 5. Layout rules so nothing overlaps

- Every flex or grid child that holds text gets `min-width: 0`. Use `grid-template-columns: minmax(0,1fr) …`,
  never bare `1fr` next to long text.
- Long words, emails and URLs: `overflow-wrap: anywhere` (or `word-break: break-word`). Single-line places (chips,
  file names in rows) use `overflow: hidden; text-overflow: ellipsis; white-space: nowrap` **and** show the full
  text in a `title`/tooltip.
- Rows that hold a name and buttons use `flex-wrap: wrap` with a gap, so the buttons drop below instead of covering
  the name. Fixed-size items (logo, icons, badges, buttons) get `flex-shrink: 0`.
- No absolute positioning for content. Decorative layers only (`pointer-events: none`, behind content).
- No fixed heights on cards with text; use `min-height` if needed. Scroll long content inside its own box.
- Sticky headers: leave space (`scroll-margin-top`) so anchors and focused fields are not hidden under them.
- Breakpoints: below 640px one column and 2 count tiles per row; 640–1024px one column and 4 tiles; above 1024px
  two columns and 7 tiles.
- Test with long data: a 120-character company name, a 60-character email, 25 services, 12 branches, a 5,000-line
  email, file names of 150 characters, Arabic (right-to-left) text.
- Accessibility: contrast 4.5:1 (also for white text on coloured badges at 11px), visible focus rings, buttons at
  least 24×24px, icons that carry meaning have a label, images have `alt` (the company name).

---

## 6. Security

- Accept SampForce calls only with a valid API key; compare keys in constant time; store only a hash of the key.
- Sign status callbacks to SampForce: header `X-SampBidx-Signature: sha256=HMAC(secret, "{timestamp}.{body}")` and
  `X-SampBidx-Timestamp` (as in `sampbidx-api.md`).
- Treat every received text as untrusted: escape it in HTML, never render email text as HTML, sanitise SVG logos,
  scan documents.
- Log each request (path, idempotency key, status, time), never the API key or file contents.

---

## 7. Acceptance tests (all must pass)

1. `PUT /v1/clients/X` twice with the same body → one client; second answer has the same `id`.
2. Same `Idempotency-Key` sent again → same answer, nothing new created.
3. Version 1 body (no `schemaVersion`, no `dashboard`) still creates/updates the client.
4. Version 2 body: header shows logo, name, legal name, status, industry, location, facts; counts strip shows all
   7 numbers; offices card lists head office, other office and branches in order with their kind pills.
5. Three people (2 PRIMARY, 1 CC): People card shows two under Primary (one with a star) and one under CC, each with
   email and phone. A later send with one of them as CC moves them to CC.
6. A person sent before but missing from a later send is still there.
7. Logo with the same `sha256` is not stored again; a new `sha256` replaces it; `logo: null` shows initials.
8. `POST /v1/rfq-emails` with subject, text and 2 files → RFQ email view shows the subject, the text with line
   breaks, both documents downloadable with original names, To = primary people, Cc = CC people, linked to the
   client.
9. A file whose sha256 does not match `attachments[]` → 422 with a readable message; an `.exe` → 422.
10. Quote composer pre-fills To/Cc from the RFQ's recipients and subject "Re: {subject}".
11. Layout: at 360px, 768px, 1024px and 1440px widths, with the long-data set from section 5, no text overlaps or
    leaves its card, no horizontal page scroll (tables scroll inside their box), in light and dark mode.
12. Accessibility check (axe or Lighthouse) reports no contrast or label errors on the client dashboard and RFQ view.
13. A status change on the RFQ sends a signed callback that SampForce accepts.

When these pass, tell SampForce's admin; they press **Test connection** in SampForce → Integrations → SampBidx,
then send one real company with an RFQ email to check the whole path.
