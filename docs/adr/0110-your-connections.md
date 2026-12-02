# 0110. Your connections: one list of everything an organisation has connected

Date: 2026-12-02. Status: accepted. Builds on ADR 0104 and ADR 0105.

## Context

Kunal (2026-12-02) found the Integrations page confusing. He had connected the company website (Website Enquiry) and
an email server (SMTP), but only the website showed. Clicking something often jumped to another tab or page (for
example `?tab=apps#own-servers`), so it was hard to tell what was connected and where to change it. He asked for one
simple, attractive page that shows how many connections there are, what was entered for each, whether each is active
and working, and an easy way to add more.

The cause of the missing SMTP: the Connected table listed only catalogue connections (`OrgIntegration`) and company
dialers. The email server, own AI keys, WhatsApp, SMS (Twilio), card payments, DocuSign and SampBidx are saved as
`AppConnection` rows, and people's mailboxes, API keys and outgoing webhooks in their own models, so none of them were
listed.

## Decision

- **One read endpoint**, `GET /org-integrations/overview` (Super Workspace, `integrations:manage`), returns every
  connection in one shape (`ConnectionSummary`): source, name, the organisation's label, state, what was entered as
  label/value pairs, a note on anything still to do, last check, last error, who added it, and where to manage it.
  Sources: catalogue connections, `AppConnection` (email server, AI keys, WhatsApp, SMS, payments, DocuSign, SampBidx),
  company dialers, everyone's mailboxes (Google, Microsoft and the IMAP inbox, shown as a personal mailbox; the mail
  itself stays private), live API keys and webhooks. Mapping is pure functions in
  `apps/api/src/org-integrations/connections-overview.ts`.
- **Secrets never leave the server.** Nothing is unsealed: a secret shows as "Saved" or the hint its own screen already
  shows (`••••1234`, an API key prefix).
- **The Integrations tab is the list.** Counts (connections, working, not tested yet, needs attention) double as
  filters; a map shows SampForce in the middle with each group (Email, Phone & messages, Leads & website, Sampledge
  apps, AI, Payments & documents, Developer access, Other apps) and each connection coloured by state; then the list by
  group. A row opens to show what was entered, Test now, and Manage.
- **No jumps.** Manage and Add a connection open a side panel on the same page, kept in the address as `?open=`
  (`add`, `smtp`, `ai`, `whatsapp`, `twilio`, `payments`, `docusign`, `sampbidx`, `api_keys`, `webhooks`, `mailbox`,
  `extension`, `org:<id>`), so Back closes it and links can open it. The panel shows the same existing setup screens;
  their forms and rules are unchanged. Catalogue connections still use the step-by-step connect page, which now returns
  to the list with the new connection open in the panel; company sign-ins (Microsoft 365, Google Workspace) return there
  too. The company dialer and the IMAP inbox open their own modules (Calls, Mail), labelled as such.
- The Apps & servers tab is hidden in the Super Workspace (everything there is in the list); old `?tab=apps` links
  still open it, and other workspaces still see it.

## Consequences

- Already-built connections are not moved or changed (standing rule, 2026-11-29); this only reads and links them.
- The IMAP inbox thread agreed (2026-12-02) to store IMAP mailboxes as `IntegrationConnection` with provider `IMAP` and
  a non-secret `settings` Json; this list reads those fields when they exist.
- `GET /org-integrations/built-in` stays for compatibility but the page no longer uses it.
