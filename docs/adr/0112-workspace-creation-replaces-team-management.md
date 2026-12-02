# ADR 0112: Workspace creation replaces Team Management; the Super Workspace is one person

## Status
Accepted (2026-12-02)

## Context
Kunal found Team Management confusing: it invited people into the Super Workspace with job roles (Owner, Sales
Representative, Viewer, custom roles) that sat beside the workspace hierarchy (ADR 0071) and the Permission Center
(W4, ADR 0096). He asked that the Super Workspace be one person only, never offered an invitation link, and that the
Super Workspace create Manager and Executive Workspaces in one simple place, entering the person's details and
handing down any of the sections, actions and fields the Console gave it.

## Decision
- **The Super Workspace is one person.** `InvitationsService.createIn` refuses an invitation with no workspace, into
  the Super Workspace, or with the `owner` role (`SUPER_WORKSPACE_ONE_PERSON`); `POST /tenants/current/invitations`
  refuses callers in a workspace (`WORKSPACE_ADMIN_FORBIDDEN`) and takes `workspaceId` for the lower ones. Nobody is
  moved into the Super Workspace (`placeMember`, `assignMember`).
- **Role follows level.** A person's role is set from the workspace level (`levelRole`: Super = owner, Manager =
  manager, Executive = member). For people in Manager and Executive Workspaces, the permissions are the role's plus
  those derived from the workspace's features and actions (`permissionsFromGrants`, in `AuthGuard`), so what the Super
  Workspace ticks is what the person can do. Tenant, billing, integrations and dashboard permissions are never derived.
- **Only two kinds below Super: Manager and Executive.** An HR Workspace kind was tried and dropped at Kunal's request
  (2026-12-02); an HR person gets a Manager Workspace with what they need ticked.
- **One creation section** on Settings > Workspaces: pick Manager or Executive (Super is never offered), then one
  page with the person, the workspace and the permission editor (every feature, action and field the parent has, plus
  "Give everything allowed"). The invitation link is shown once.
- **Lost links and leaving.** `POST /workspaces/:id/invitation` makes a new link (the old one stops working) or invites
  a new email; `POST /workspaces/:id/invitation/withdraw` withdraws it. Removing a person uses the existing removal
  with handover (PR #118), from the workspace's Actions.
- **Existing data is not moved automatically.** People who joined the Super Workspace before this rule keep working
  as today and are listed under "People still in the Super Workspace", where the Super Workspace moves each into a
  workspace (an existing one, or one created for them) or removes them. Pending Super invitations can still be
  accepted until they expire and can be withdrawn there.
- `/app/team` redirects to Settings > Workspaces; the menu entry is now "Workspaces". Sales teams moved to the Sales
  Gamification page. The roles editor and per-role record visibility UI are gone; the API routes stay for old clients.

## Consequences
- Custom roles stop mattering for new people; existing custom roles stay on the people who have them until moved.
- Single sign-on just-in-time joins still land in the Super Workspace with the configured role; SCIM and JIT should be
  pointed at a workspace in a later change.
- The Super Workspace person's own designation and department can no longer be set from a page (the old team table
  did it); the route `PATCH /tenants/current/members/:id/org` still works.
