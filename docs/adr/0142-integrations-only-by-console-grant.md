# ADR 0142: Integrations reach a company only when the Console gives them

Date: 2026-12-09. Status: accepted. Builds on ADR 0104, 0105 and 0110.

## Context

Kunal (2026-12-09): the Super Workspace's Integrations page listed a long catalogue of third-party tools that nobody
uses. Integrations must be passed down by the Console Admin; a Super Workspace should only see the ones it was given.
For now every company needs SampBidx, SampConnect and SMTP email ("Sam email" = SMTP, chosen on a card). The Console
needs a way to add a new tool and pass it to a Super Workspace.

## Decision

- `OFFERED_BY_DEFAULT` (packages/types): `sampbidx`, `sampconnect`, `sampconnect_calendar` (ADR 0134), `smtp`. These
  follow the plan tier as before. The company dialer (`cloud_dialer`) also stays offered because it is part of Calls
  and is set up there; it is not listed on the Integrations page.
- Every other catalogue entry, shipped or added in the Console, is in no plan until the Console chooses. New
  availability state `not_offered` ("Not given to your organisation"); new Console permission `chosen_companies`.
  A company gets it when the Console presses Give (TenantIntegrationAccess mode `allow`) or ticks it for a plan.
- Nothing already built breaks: an entry the company already has live (catalogue connection, company dialer, built-in
  app) is `available` with `via: 'kept'`, so it keeps working and stays in Your connections. An explicit Disabled or
  Taken away still wins. Kept entries are not offered again under Add a connection.
- SampConnect is now a real Connect & test entry: Bearer module key, test `GET /v1/integration/me` on the
  Sampledge-Connect module API (answers the tenant name). No data sync yet.
- Email (SMTP) opens Communication Settings (ADR 0116). The old `?open=smtp` panel still works for old links.
- Custom REST/GraphQL APIs are also only offered when given; the "Add custom integration" button hides otherwise.
- Console: "Add a new tool" (was New connection type) opens Give to companies right after saving; every row has
  Give to companies (`GET /operator/integrations/:key/clients`), and the client's Integrations tab has
  Not given / Given / Taken away per tool.

## Consequences

Existing clients lose Microsoft 365, Google Workspace, Website enquiries and other tools from Add a connection unless
the Console gives them; anything they already connected is untouched. Tests give integrations with
`giveIntegrations` (API and e2e helpers).
