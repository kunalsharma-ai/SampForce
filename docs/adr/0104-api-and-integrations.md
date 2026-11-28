# 0104. API & Integrations belong to each organisation's Super Workspace

Date: 2026-11-28. Status: accepted.

## Context

Until now every integration key was entered in the Console (Providers, ADR 0051/0053/0059). The Console belongs to
SampForce staff, so a client could not connect its own HubSpot, Jira, Slack or survey platform, and SampForce staff
would have had to handle client keys. Kunal asked (2026-11-28) for each organisation's Super Workspace to connect,
test, edit, reconnect and disconnect its own integrations, with tenant isolation, while the Console controls only the
catalogue, which clients may use what, plans, paid add-ons and limits. Two decisions followed:

- **"Console prepares, Super activates."** The Console may add new connection types and prepare a connection for a
  chosen client (a name and non-secret values). It never enters keys, never tests and never switches one on.
- **"Leave them exactly as they are."** Everything already built stays unchanged: Website enquiries, the other Console
  Providers, SampBidx, SMS, WhatsApp, card payments, DocuSign, own AI and email servers, mailboxes, API keys and
  webhooks. The new catalogue lists them as **Built in** with a link to their existing screen. The new model applies
  to new connections only (including SampConnect when it arrives).

## Decision

**One catalogue** (`packages/types/src/integration-catalogue.ts`): 100+ entries in 20 categories, each with an honest
status. *Built in* links to the existing feature; *Connect & test* has the provider's fields, how keys are sent and a
real test call; *Custom API* (REST and GraphQL) connects anything else; *Coming soon* is labelled as such and cannot be
connected. Console-made types (`console_<slug>`) are stored in `PlatformIntegration.definition` and join the catalogue.

**Availability** (`integrationAvailability`) is decided in one place, in this order: coming soon, switched off by
SampForce, blocked for the client, always allowed for the client, paid add-on (bought or not), the plan feature, then
the plans list or the entry's tier. The Console sets per-entry settings (`PlatformIntegration`: on/off, plans, add-on and
its note, connections per client, calls per month, may be shared down) and per-client access (`TenantIntegrationAccess`:
follow the plan / allow / block, add-on bought, own limits, note). Buying or removing an add-on is written to the
subscription history.

**Connections** (`OrgIntegration`, tenant-scoped) are made only by the Super Workspace (`integrations:manage` and
`inSuperWorkspace`). The wizard is three steps: pick, enter details, test & save. Keys are sealed with the secret box and
only their last four characters are ever returned. A failed test saves nothing; an entry without a test saves as
"Saved, not tested". Test again moves a connection between Connected and Needs attention; Disconnect (password
confirmed) wipes the keys and keeps the history. Every change and test is an `OrgIntegrationEvent` (append-only) and
each call counts in `OrgIntegrationUsage` by month. Outbound calls go through `workspaceFetch` (SSRF guard, https only
unless the host is approved) with a 15-second timeout.

**Prepared connections**: the Console creates a `PREPARED` row with its label and non-secret values; any secret value is
refused. The client sees "Prepared by SampForce (name)", adds its keys, tests and switches it on. Once switched on, the
Console can no longer edit or withdraw it and sees only its state. There is no Console route that adds keys, tests or
activates a client's connection; the e2e test checks this.

**What stays in the Console**: platform-level secrets (email delivery, payments provider, AI providers, SMS/WhatsApp
platform accounts, Website enquiries, SampBidx, signing secrets) remain on Providers, because they belong to SampForce's
own installation rather than to one client.

## Screens

- `/app/integrations` (API & Integrations): the hub (connected, needs attention, all connections, Add integration),
  then the built-in apps and settings, unchanged, under anchors used by the catalogue's Built in links.
- `/app/integrations/catalogue`, `/app/integrations/connect/[key]` (also `?id=` to edit, reconnect or switch on), and
  `/app/integrations/connections/[id]` (state, last test, calls against the limit, settings as hints, activity, usage).
- Console: `/operator/integrations` (Integration catalogue) and the client's **Integrations** tab.

## Later parts

I2 sharing grants for Manager and Executive workspaces (view / use / manage, never the keys) with a server-side proxy
and monthly call limits; I3 incoming webhooks, developer tab and OAuth 2; I4 SampConnect as a new connection; I5 using
connections from workflows and records.
