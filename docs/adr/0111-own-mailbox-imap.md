# 0111: Your own mailbox in SampForce (IMAP + SMTP)

Date: 2026-12-02. Status: superseded by ADR 0124 (IMAP and Mail removed, 2026-12-07).

## Context

People used SampForce for the CRM but still had Outlook open for email. SMTP alone (sending) was already possible;
there was no way to see received mail, Sent items or folders. The ask: receive, read, reply, compose and send all
email in SampForce, with a clear place to see whether the mailbox is connected, and use incoming email in automations.

## Decision

- **Mail** (`/app/mail`, menu group Engage) is a three-pane mailbox: folders, list (search, unread / flagged /
  attachments filters, mark all read, load older), and a reader (reply, reply all, forward, flag, unread, move,
  delete, attachments, conversation). **Mail settings** (`/app/mail/connect`) connects and shows the state of
  receiving (IMAP) and sending (SMTP) separately, with Test connection, Change and Disconnect.
- One mailbox per person, stored as an `IntegrationConnection` with provider `IMAP` and a new `settings` JSON
  (preset, servers, user names, last OK times, last SMTP error). Passwords and tokens stay in the encrypted
  `credentials`. Other people, admins included, cannot read someone's mailbox through SampForce.
- **Presets**: Microsoft 365, Outlook.com, Gmail, Yahoo, Zoho, iCloud, Other. Microsoft switched off passwords for
  IMAP/SMTP, so the two Microsoft presets sign in with Microsoft (OAuth, XOAUTH2, scopes `IMAP.AccessAsUser.All`,
  `SMTP.Send`) using the company's Microsoft 365 app (ADR 0105) or SampForce's own. If Microsoft refuses SMTP
  (Authenticated SMTP off for the mailbox), the mailbox still connects for reading and the page says what the
  admin must switch on. Others use an app password; SampForce signs in to both servers before saving.
- **Copies**: folders and messages are copied into `MailFolder` / `MailMessage` (newest 200 per folder first,
  older in batches of 200 on request). The worker checks every connected mailbox every 5 minutes; the page checks
  on open and every 2 minutes. Flags and deletions on the server are picked up for the newest 2,000 per folder.
  Disconnecting deletes the copies. The mail server stays the source of truth: reading, flagging, moving and
  deleting in SampForce act on the server first.
- **Sending** uses SMTP from your own address, keeps reply threading (`In-Reply-To`, `References`), forwards with
  the original attachments, and files a copy in Sent when the provider does not do it itself.
- **CRM**: email to or from a known contact or inbound contact (Inbox and Sent, last 30 days) is logged on them,
  counts for follow-up cadence and sequences (reply stops a sequence), and fires the new automation trigger
  `email.received` ("An email arrives from them"). CRM sending (`/emails/send`) uses the IMAP mailbox when it is
  the connected one.
- **Safety**: HTML bodies are cleaned (no scripts, frames, event handlers or unsafe links) and shown in a sandboxed
  frame with a strict CSP. Pictures from the internet are blocked until "Show pictures". Servers are checked
  against the private-network rules; no encryption is only allowed for private servers.

## Consequences

- Not tried against real Microsoft 365, Outlook.com or Gmail from here: tests use an in-memory IMAP server and the
  SMTP stand-in (`apps/api/test/fixtures/imap-fixture.ts`, `smtp-fixture.ts`). `MICROSOFT_IMAP_SERVER` /
  `MICROSOFT_SMTP_SERVER` (host:port:security) point Microsoft sign-in at them in tests only.
- Microsoft sign-in needs the Microsoft 365 app's redirect URI and the Office 365 Exchange Online delegated
  permissions `IMAP.AccessAsUser.All` and `SMTP.Send`. The tenant admin must allow IMAP and Authenticated SMTP.
- Gmail/Google mailboxes connected through the existing Google integration keep working as before; this is an
  additional way to connect, not a replacement.
