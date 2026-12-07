# 0116: Communication Settings: central SMTP and IMAP management

Date: 2026-12-03. Status: accepted; IMAP parts superseded by ADR 0124 (IMAP and the Mail inbox removed, 2026-12-07).

## Context

Kunal (2026-12-03): SMTP and IMAP were hard to find. The workspace's own email server (SMTP, ADR 0068) sat under
Integrations, and the IMAP mailbox (ADR 0111) under Mail > Mail settings, one per person and private to them. A
global sales team needs the Super Workspace to connect many email accounts, hand them to Manager and Executive
Workspaces, and decide per person what they may do with each one (for example: read the shared inbox but never
reply). Kunal asked for this to be its own section, separate from Integrations and from email tracking (ADR 0115).

This overrides the 2026-11-29 rule "do not move already-built connections" for SMTP and IMAP only. Every other
connection stays where it is.

## Decision

**A new menu section, Communication Settings** (`/app/communication-settings`, menu group Organization) with seven
tabs: Overview (dashboard), SMTP, IMAP, Email accounts, Workspace allocation, Permissions, Health and Activity log.
An "Add email account" wizard (provider, sign-in, SMTP, IMAP, test, workspace, permissions, activate) is the one way
in. Integrations and Mail settings link here for SMTP and IMAP.

**Data model (central registry, credentials stored once):**

- `EmailConnection` is one SMTP or one IMAP connection (`kind`). SMTP and IMAP are separate records, so one
  account can send through one server and read another. Non-secret settings (host, port, security, user name,
  provider) are on the record; passwords and tokens are sealed (AES-256-GCM, the same SecretBox as every other
  secret) and never returned by any route, written to a log or shown on a screen. `hasSecret` is all the browser
  learns.
  - An IMAP connection owns a mailbox runtime row (`IntegrationConnection` provider IMAP, ADR 0111) that the
    existing sync engine reads (folders, messages, cursors, schedule). Its sealed sign-in lives there only.
  - An SMTP connection either has its own server and password (`authMethod` `password` or `none`) or borrows the
    sign-in of an IMAP mailbox (`authMethod` `mailbox`: one Microsoft sign-in or one app password serves both).
  - One SMTP connection per organisation can be the default sending account, and one can be the system sender
    (portal invitations, password resets of the client portal: what ADR 0068's "own email server" did).
- `EmailAccount` is what people are given: an address, a name, an SMTP connection for sending and/or an IMAP
  connection for receiving, a managing workspace, a sharing policy (`SHARED`: many people; `PRIVATE`: one person)
  and a status (`ACTIVE`, `INACTIVE`, `SUSPENDED`).
- `EmailAllocation` maps an account to the Manager and Executive Workspaces that may use it.
- `EmailAccess` maps an account to a person with an explicit permission list (below), a personal default flag and a
  status (`ACTIVE`, `REVOKED`). Revoking keeps the row and its history; nothing is deleted.
- `EmailDelegation` holds what the Super Workspace lets each Manager Workspace do (below).
- `EmailCommEvent` is the activity log: tests, sends, failed sends, syncs, failed syncs, configuration and
  permission changes, with actor and time. Configuration and permission changes also go to the audit log.

**Permissions per person per account** (stored as a list, checked on the server on every route, never only hidden
in the page): `view_inbox`, `read`, `send`, `reply`, `reply_all`, `forward`, `compose`, `edit_drafts`, `delete`,
`download_attachments`, `manage_folders`, `view_sent`, `view_tracking`, `manage_smtp`, `manage_imap`. Presets fill
the list (Read only = `view_inbox` + `read`; Read and reply; Send and reply; Full access = everything except the two
manage rights) and any combination can be saved. Read only therefore cannot compose, reply, forward, delete or
change settings, and the Mail page hides those buttons because the server tells it what the person may do.

**Who manages what:**

- The Super Workspace (level SUPER with `integrations:manage`) sees and changes everything, without signing in to
  other workspaces.
- A Manager Workspace gets only what its `EmailDelegation` row grants: add accounts for its own workspace
  (`connect_own`), change SMTP (`manage_smtp`) or IMAP (`manage_imap`) settings of accounts its workspace manages,
  allocate accounts to its own Executive Workspaces and give its own people access (`assign_executives`), change its
  executives' permissions (`change_permissions`) and read the activity and health of those accounts
  (`view_activity`). It never sees accounts of other Manager Workspaces, and can never grant more than it holds.
- An Executive Workspace uses accounts with the permissions given to it; `manage_smtp` / `manage_imap` on an
  account let it change that account's settings (only that one).
- A person whose workspace (or one above it) is deactivated or blacklisted is refused, as elsewhere.

**Existing data moves in without a step:** the first time an organisation's registry is read (or a mailbox is
connected), the workspace's own SMTP server (`AppConnection` provider `SMTP`) becomes the system-sender SMTP
connection (sealed password copied, not decrypted) and every person's IMAP mailbox becomes a private email account
they have full access to, with an IMAP connection and a "mailbox" SMTP connection. It runs again safely (each record
remembers what it came from). `/own-servers/email` and Mail settings keep working on top of the registry, so old
screens and API clients do not break.

**Sending and syncing go through the shared services** (ADR 0111's MailService and sync engine, and ADR 0115's
tracker): choosing a "send from" account only changes which SMTP connection and From address are used. Email tracking
keeps its hooks and stores the From address actually used. Sync frequency is per IMAP connection (5 minutes to 24
hours); manual sync, reconnect and test are on every row. Failures are classified (sign-in refused, Microsoft sign-in
expired, network, certificate, rate limit, mailbox full, server error) with what to do.

**How Mail enforces it** (`?account=<id>` on every `/mail` route; omitted = the person's own mailbox):

| Mail action | Needs |
| --- | --- |
| Folder list, message list, sync, load older | `view_inbox` (Sent: `view_sent`); folders the person may not open are left out |
| Open an email, its body | `read` |
| Download an attachment | `read` + `download_attachments` |
| Mark read/unread, flag, move, mark all read | `manage_folders` (on a shared account these change it for everyone, so opening an email does not mark it read) |
| Delete | `delete` |
| New email | `send` |
| Reply to one person / to more than one | `reply` or `reply_all` / `reply_all` (plus `read`) |
| Forward | `forward` (plus `read`) |
| Send from another account (`sendingAccountId`) | any sending permission on that account |

A refused action answers 403 `MAIL_PERMISSION` naming the missing permission; an account not given to the person
answers 404, so its existence is not revealed. `compose` and `edit_drafts` are stored and shown, but Mail has no
draft editor yet, so they do not unlock anything on their own. Sends from a shared account are written to the
activity log with who sent them; a suspended SMTP connection stops sending at once while reading continues.

## Consequences

- Shared mailboxes are read from one synced copy: no duplicate messages, folders or sync runs, whoever reads them.
  Flags and moves go to the mail server first, so every reader and Outlook see the same state.
- Not every provider supports every capability. The page says so: read receipts are never claimed, Gmail and Zoho
  file sent mail themselves (Microsoft too), Google sign-in (OAuth) for IMAP is not offered yet (app password
  instead), and SMTP acceptance is "sent", not "delivered" (ADR 0115).
- Tested with the in-memory IMAP server and the SMTP stand-in only, not against real Microsoft 365, Gmail or Zoho.
