# ADR 0135: Menu sections handed down, on one screen

Date: 2026-12-09. Status: accepted.

## Context

Kunal asked for full, simple control: the Super Workspace passes to its Manager and Executive Workspaces only what the
Console Admin gave the organisation, and for each menu section and each workspace it can show, lock, hide or remove it,
and rename sections in the menu. One click must apply, and the change must show in the other workspace without
going through other screens or signing in again. The Permission Center (ADR 0071, 0096) already handed down features,
actions and fields, one workspace at a time, in a dialog, and the change was only seen on the next page load.

## Decision

- **One grid** on Settings > Workspaces, "Menu sections for every workspace": a row per menu section (from the sidebar's
  own list, so new modules appear by themselves), a column per Manager/Executive Workspace the caller manages. Each cell
  has four buttons, Show, Lock, Hide, Remove; a click saves (`PUT /workspaces/sections`). "Set all…" per column and per
  row. A manager gets the same grid for its own executives.
- **States.** Show: in the menu. Lock: in the menu, view only (view, reports, export). Hide: out of menu, search and
  shortcuts; still works where other pages use it. Remove: gone, page refused, API refused.
- **Enforcement.** A section with a plan feature (`featureForPath` of its page) is removed by taking the feature away
  (same as the Permission Center) and locked by a feature-level action narrowing, computed in `resolveOrganisation`. A
  section without a feature is enforced by its API paths (`SECTION_API`) in HierarchyGuard: `SECTION_NOT_GIVEN`,
  `SECTION_LOCKED`. Sections with neither (Meetings) cannot be locked. Dashboard and Settings are always kept.
- **Ceiling.** A feature the workspace above lacks, or the Console withholds from the level, is "Not available".
  Limits add up going down (`combineSections`): a manager's lock or hide is a floor for its executives.
- **Rename** (`PUT /workspaces/menu-labels`, Super Workspace only): `Tenant.menuLabels`, used by the sidebar, search and
  the page title for everyone in the organisation.
- **Live.** Every change sets `Tenant.accessChangedAt`. `/auth/me` and the notification summary carry it as
  `accessStamp`; `/notifications/wait` answers at once when it differs from the caller's, and the page reloads its
  session, menu and workspace tree. Without the bell (Notifications not given), the session is re-read every 30 s.

## Consequences

- Stored per workspace in `WorkspaceNode.sectionAccess`; documents from before have none (everything shown).
- A locked page still shows its create buttons; the API refuses the change and the page shows a view-only banner.
- New modules: a menu entry with a plan feature is fully covered; one without a feature needs a `SECTION_API` entry
  for Lock/Remove to reach its API (Hide and menu removal work anyway).
