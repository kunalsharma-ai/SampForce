# 0149. Website Enquiry back in the menu for every organisation

Date: 2026-12-10. Status: accepted.

## Context

Kunal (2026-12-10): the Website Enquiry section had disappeared from the menu. He wants it back, working as before
with the Frequent Research website's Sampforce API, switched on for now, with an on/off switch in the Console and the
connection made in the Super Workspace.

Why it disappeared:

- ADR 0095 made `website_enquiries` an **opt-in** plan feature. It was in no plan; the menu item showed only where a
  feature override switched it on. ADR 0105 wrote that override when a Super Workspace connected its website.
- ADR 0142 then offered only SampBidx, SampConnect, its calendar and Email (SMTP) to every company. Website enquiries
  became "Not given to your organisation" until the Console gave it company by company, so a Super Workspace could no
  longer find it under API & Integrations, never connected it, and never got the override. With no override the menu
  item stayed hidden. Nothing deleted the page, the API, the sync or the stored enquiries.

## Decision

- `website_enquiries` is no longer opt-in. It is an `everyPlan` feature from Free (catalogue version 9): every shipped
  and Console-made plan includes it, plan lists saved before version 9 gain it, and a Manager or Executive Workspace has
  it while its Super Workspace does (the Super hides or locks it with the menu sections grid, ADR 0135).
- Website enquiries joins `OFFERED_BY_DEFAULT`: every company sees it under API & Integrations > Add a connection and
  connects its own website there (keys, Test & save, webhook address), exactly as in ADR 0105.
- The Console keeps every switch it has for any section and integration:
  - section on/off per plan (Plans), per client (feature overrides on the client page) and per workspace
    (Console workspace sections, ADR 0140);
  - connection on/off for everyone or per plan (API & Integrations permission: Enabled / Selected plans /
    Restricted / Disabled) and per company (Given / Taken away).
- Connecting no longer writes a feature override (`grantOptInFeature` removed): the section is already in the plan, and
  connecting must not switch it back on over a Console "off".
- The Website Enquiry page shows a **Connect the website** button to people who manage integrations while the website
  is not connected.

## Consequences

- Organisations whose Console switched the section off keep it off (their override stays). Overrides written by earlier
  connections (enabled = true) are harmless.
- The webhook address, sync, conversion and status write-back are unchanged; the stored enquiries are untouched.
