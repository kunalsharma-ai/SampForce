# 0124: Remove IMAP and the Mail inbox

Date: 2026-12-07. Status: accepted. Supersedes ADR 0111 and the IMAP parts of ADR 0116.

## Context

Kunal (2026-12-07): "Please remove imap setting completely". Asked what should happen to Mail, which could only
receive email over IMAP, he chose to remove the Mail inbox too. SMTP sending, Gmail and Microsoft 365 sign-in
(Integrations), email templates (ADR 0113), Email Insights (ADR 0115) and the Email Verifier stay.

## Decision

- **Gone:** the Mail page (`/app/mail`) and Mail settings (`/app/mail/connect`), the `/mail/*` API, the IMAP sync in
  the worker, IMAP connections, the IMAP step and tab of Communication Settings, Microsoft sign-in for central
  mailboxes (`/communication-settings/microsoft/start`), the reading permissions (`view_inbox`, `read`, `view_sent`,
  `download_attachments`, `manage_folders`, `delete`), the `read_only` preset and the `manage_imap` delegation right,
  the `imapflow` and `mailparser` packages, `MICROSOFT_IMAP_SERVER` / `MICROSOFT_SMTP_SERVER`, and the
  `MailFolder` / `MailMessage` models.
- **Communication Settings is SMTP only.** An email account is an address with one SMTP connection, shared with
  workspaces and people with sending permissions (`send`, `reply`, `reply_all`, `forward`, `compose`, `edit_drafts`),
  `view_tracking` and `manage_smtp`. The wizard has 7 steps: provider, connect, SMTP, test, workspace, permissions,
  activate. Presets: Send only, Send + reply, Tracking only, Full email access, Full access + settings.
- **CRM email** (contacts, Email & Communication, sequences, automations) sends from the person's Google or
  Microsoft 365 mailbox, as before ADR 0111. Gmail and Microsoft sync now also starts the `email.received` automation
  trigger, which only the IMAP sync used to start.
- **"Write email" on Email Templates** opens the compose box in Email & Communication with the template
  (`/app/communication?template=<id>&templateName=<name>`).

## Stored data

Removing the code must not break start-up or lose history, so on every API start `CommStore.retireImap()` (idempotent)
makes what IMAP left behind harmless:

- IMAP mailbox rows (`IntegrationConnection`, provider `IMAP`) are kept, because logged CRM emails point at them, but
  are signed out and their sealed password or Microsoft token is wiped. The `IMAP` enum value stays for them; nothing
  reads, syncs or sends through them (`accessToken` and `deliver` refuse with "The account is disconnected").
- IMAP connections of Communication Settings are deleted and accounts are unlinked from them (raw `$unset` of
  `imap_id`, which is no longer in the schema).
- SMTP connections that borrowed an IMAP mailbox's sign-in (`authMethod` `mailbox` or `microsoft`) are switched to
  password sign-in with no password, made inactive and not default, with a message asking for an SMTP password.
- Accounts that were a person's own Mail mailbox, or have no SMTP connection, are made inactive.
- The `mail_messages` and `mail_folders` collections are dropped.
- Stored permission lists that still hold reading permissions are read without them.

Email Insights rows sent from Mail keep their `MAIL` source and stay in reports.

## Consequences

- People who sent CRM email through their IMAP mailbox's SMTP must connect Google or Microsoft 365 under
  Integrations. A shared Communication Settings account is used for system email (the organisation's default sender)
  only; sending CRM email from a shared SMTP account would be a follow-up.
- Microsoft 365 SMTP through Microsoft sign-in is gone; a Microsoft 365 SMTP connection now needs a password (and
  Authenticated SMTP on the tenant).
- Tests: `apps/api/test/communication-settings.e2e.test.ts` (SMTP only, no IMAP or Mail routes, the clean-up on
  start); browser tests for Communication Settings, Email Templates and Email Insights no longer use Mail. Email
  Insights' browser test records its emails through the e2e fixture; the real tracking path stays covered by
  `apps/api/test/email-insights.e2e.test.ts` with the Gmail stand-in.
