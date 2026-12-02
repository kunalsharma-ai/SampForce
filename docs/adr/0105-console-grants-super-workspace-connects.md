# 0105. The Console grants; each company's Super Workspace connects

Date: 2026-11-30. Status: accepted. Simplifies ADR 0104.

## Context

Kunal enabled Microsoft 365 for Frequent Research in the Console, but its Super Workspace could not connect it. The
catalogue entry was *Built in* and only linked to each person's mailbox section, which needs a SampForce-wide Microsoft
app (`MICROSOFT_CLIENT_ID`/`SECRET` in Console Providers). With no such app there was nothing a company could connect.
The Console's integration settings also asked for "connections per client" and "calls per month" every time, the
Console could "prepare" a connection for a client, Website Enquiry was one website per server set up in Console
Providers, and the dialer had no company-wide connection. Kunal asked (2026-11-30) for one simple model:

- **Console Admin grants permission, nothing else:** which integrations exist, enabled or disabled, which plans include
  them, a company override, and plan limits kept apart from the permission. It sees what each company has connected
  (metadata and an audit log) but never handles OAuth tokens, API keys or secrets.
- **The Super Workspace connects:** sign in or enter keys, test, configure, disconnect, reconnect, and add custom
  integrations.
- Website Enquiry becomes each company's own connection (overriding the 2026-11-29 "leave connections as they are" rule
  for Website Enquiry only). Console Providers keeps only the keys SampForce itself needs.

## Decision

**Permission** (`PUT /operator/integrations/:key/permission`) asks two things: on or off, and which plans. One click in
the plan matrix (`PUT …/plans/:plan`) adds or removes one plan. Console statuses: *Enabled* (every plan), *Available for
selected plans*, *Restricted* (no plan; only companies with an override), *Disabled*. **Limits** have their own route
(`PUT …/limits`): connections per company and calls a month, for every plan and per plan
(`PlatformIntegration.planLimits`); a company override's own limit still wins. **Company override**
(`PUT /operator/clients/:id/integrations/:key`): Follow plan, Enabled or Disabled; limits and add-on fields are optional.
The prepare/withdraw routes and the per-client prompts are gone. The Console reads every company's connections
(`GET /operator/integrations/connections`: company, plan, integration, permission, state, account, who connected it and
when) and one audit log (`GET /operator/integrations/activity`) that merges its own permission changes with each
company's connection events. Neither ever includes credentials.

**Microsoft 365 and Google Workspace are company sign-in connections** (`auth: { type: 'oauth2' }`). The Super
Workspace admin presses *Connect Microsoft 365*, signs in on Microsoft's page and SampForce stores the tokens sealed,
shows the account as "Organisation (admin@company.com)" and the state as Connected. By default SampForce's own app is
used; a company may enter its own Entra / Google Cloud app (client ID, secret, directory), and people's mailboxes in that
company then sign in through it too, so a server without SampForce's Microsoft app still works. The existing redirect
URI is reused (the signed state says it is a company sign-in). A refused refresh token sets *Reauthorization required*.

**Statuses.** Super Workspace: Available, Connection required, Connecting, Connected, Connection failed, Disconnected,
Reauthorization required (`OrgIntegrationStatus` gains `CONNECTING` and `REAUTH`). Anything the plan does not include
says "This integration is not included in your current plan. Contact your administrator."

**Dialer.** The Console grants *Dialer* (`cloud_dialer`) per plan. The Super Workspace adds a *company dialer*
(`Dialer.company`) that everyone can call with; calls ring each caller's own work phone. Phone-system dialers (API,
Twilio) are refused with `INTEGRATION_NOT_AVAILABLE` when the Dialer is not granted; phone links still work.

**Website Enquiry** is a `connect` entry (`website_enquiries`, category *Lead sources*): API address, key and optional
signing secret, tested with `GET /ping`. Each connection has its own webhook address
`/api/v1/hooks/website-enquiries/:connectionId` and its own sync state. The old one-per-server setup (Console Providers
values and the receiving workspace) is moved into that company's connections the first time it is needed, with its
sync position, and the old address without an id keeps working for it. Website enquiries left Console Providers.

**The Super Workspace page** has four tabs: *Integrations* (Connected table: Integration, Account, Status, Last sync,
Manage; Available, with Microsoft 365, Google Workspace, Dialer and Website enquiries first; Not in your plan, folded),
*My mailbox & calendar*, *Apps & servers*, *Developer*. *Add integration* lists only what the plan includes, grouped by
category, with search. *Add custom integration* asks name, provider, API type (REST or GraphQL), sign-in method,
credentials, optional webhook URL and a test.

## Consequences

- A company can connect Microsoft 365 the moment the Console grants it; SampForce staff never touch its account.
- The Console's integration screens are permission, plan matrix, limits, company connections and audit log; nothing on
  them can add keys or switch a company's connection on (tests check that no such route exists).
- Already-built apps (SampBidx, WhatsApp, SMS, card payments, DocuSign, own servers) stay where they are, now under the
  *Apps & servers* tab.
- Not tested live: a real Microsoft or Google sign-in (the tests use the provider stand-in), and a real website.
