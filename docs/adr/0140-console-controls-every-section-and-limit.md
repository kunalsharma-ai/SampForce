# ADR 0140: The Console controls every section and usage limit

Status: accepted (2026-12-09)

## Context

Kunal asked that every feature, including the modules added on 2026-12-09 (WorkPulse, certificates, Master Data,
MarketSphere, batched campaigns, time log, Client Workspace, menu sections grid, Email Verifier), be controlled by the
Console Admin per plan, per client and per workspace, with usage limits (company auto-fill, Company Discovery,
campaigns, automation, workspaces) set per plan, overridden per client and workspace, and that no future feature can
skip this. The Console already edits plans (ADR 0057, 0071), grants or withholds a feature for one client, withholds
sections per level (ADR 0092) and caps Manager and Executive workspaces (ADR 0074 W3).

Several menu sections belonged to no plan feature, so none of that reached them: Email Verifier, Email Insights,
Approvals, Recognition, My achievements, Team status, My Organization, Communication settings, Meetings, and the
modules of the open PRs.

## Decision (part 1: every section is a feature)

- 16 feature keys (catalogue version 8): `email_verifier`, `email_insights`, `team_approvals`, `recognition`,
  `achievements`, `team_status`, `my_organization`, `communication_settings`, `meetings`, `certificates` (under
  Learning), `workpulse`, `master_data`, `market_sphere`, `client_workspace`, `campaign_batches` (under Campaigns) and
  `menu_section_controls` (under Permission management).
- `everyPlan`: these sections worked for every organisation before, so every plan keeps them until the Console takes
  them out (Console-made plans too), and they pass down to Manager and Executive Workspaces without a grant. The Super
  Workspace hides or locks them with the menu sections grid; the Console withholds them per plan, client, level and
  workspace.
- `api` path prefixes: the modules' routes carry no feature, so `HierarchyGuard` refuses a request whose path belongs to
  a feature the caller's workspace lacks (`FEATURE_NOT_GRANTED`). `apiReadsElsewhere` keeps the reads other pages
  need (Master Data pickers, verifier badges). Only presence is checked; actions stay with the routes' permissions.
- The time log (ADR 0133) records every change whatever the plan; reading it is the existing `audit_log` feature.
  Outlook Sent Items sync is part of `email_sync`. Built connections are not changed (standing rule).
- Guarantee for future work: `apps/web/src/lib/console-control.test.ts` fails when a menu section maps to no
  feature. The few sections every organisation needs (dashboard, settings, billing, administration, integrations) are
  listed there with the reason.

## Decision (part 2: usage limits)

- Meters (`packages/types/src/usage-limits.ts`): company auto-fill (Find details, Enrich, the new-company look-up),
  Find people, Company Discovery searches, companies added from Discovery, email verifications, email campaign
  launches and automation runs. Only button presses count; the automatic fill of a new company does not (Kunal,
  2026-12-09).
- Limits per day, week, month and in total, in the organisation's time zone. A plan sets them
  (`plans.entitlements.usage`); the Console overrides them per client (`Subscription.usageLimits`, null = no limit)
  and adds a workspace's own limit on top (`WorkspaceNode.usageLimits`, not for the Super Workspace).
- `UsageCounter` keeps one row per scope (`org` or a workspace), meter and period key (`D2026-12-09`, `W<Monday>`,
  `M2026-12`, `T`). Periods reset by the key changing; nothing has to run at midnight.
- `UsageInterceptor` counts the routes in `usage-routes.ts` before the handler, refuses with 429
  `USAGE_LIMIT_REACHED` (details carry the numbers and the reset time), gives the count back when the action fails and
  settles bulk calls to what was really done. The auto-fill and extraction code is not changed (standing rule).
  Automation runs are counted in the executor, next to the plan's monthly runs.
- `GET /usage` tells the app what is left; buttons lock with a lock icon, say when they open again, and list the
  plans with more with a link to Billing. A workspace's own limit sends people to their administrator instead.
  `GET /usage/history` gives daily buckets for Billing's history; `ConsoleUsageService.setClientUsageLimits` lets
  Billing apply a request through the same audited path.
- Console routes: `GET/PUT operator/usage-limits/clients/:id`, `PUT …/workspaces/:nodeId`; each change goes to the
  platform audit log with before and after, and to the client's own log.

## Decision (part 3: Console plans and client limits)

- The plan editor has a usage grid (every counted action × day, week, month, total; empty = no limit). Plan cards
  show the limits in one line.
- Plans can be duplicated (`POST /operator/console-plans/:code/duplicate`; the copy is not offered until turned on),
  offered or no longer offered (`terms.available`), and Console-made plans deleted (`DELETE …/:code`) when no client is
  on them and no unpaid invoice asks for them. Other plans stop listing a deleted plan as an upgrade. Shipped plans
  cannot be deleted. Every action needs a reason and goes to the platform audit log (`plan.deleted` is new).
- The client's Subscription tab shows used / limit for every action and period, and the Console sets the client's own
  limits there (empty = plan's, a number, or "none" for no limit).

## Decision (part 4: the Console's say on one workspace)

- `WorkspaceNode.consoleAccess`: per section of a Manager or Executive Workspace, allow, hide, lock or remove, over the
  Super Workspace's choice and the level rules (`applyConsoleSectionAccess` in `resolveOrganisation`).
  - allow: given even if the workspace above did not, when the client has it;
  - remove: taken away, with its subsections, and from every workspace below;
  - lock: actions narrowed to view, reports and export; path-registered sections refuse writes with `SECTION_LOCKED`;
  - hide: kept, but out of the menu (`/auth/me` `hiddenSections`); `lockedSections` is sent too.
- The Super Workspace takes the client's features (Console feature overrides), not this.
- Console workspace page: "Sections from SampForce" card and "Usage limits for this workspace" card.
  `PUT /operator/workspaces/:id/sections` (workspaces.manage), audited with before and after in both logs.
- Known gap: on a locked section, create buttons still show; the API refuses (same as ADR 0135's lock).
