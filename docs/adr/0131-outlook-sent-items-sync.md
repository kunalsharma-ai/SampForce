# 0131. Read Outlook's Sent Items so emails sent by hand are detected

Date: 2026-12-09
Status: accepted

## Context

Kunal sends many first emails by hand from Outlook. Those contacts stayed in **First Email Pending** (ADR 0096) because
the Microsoft 365 mailbox sync (`microsoftAdapter.listMessages`) read only `mailFolders/inbox`. Gmail's sync lists all
mail, sent included, so it already worked there. IMAP was removed (ADR 0124) and must not come back; the Microsoft 365
connection already has the `Mail.Read` permission, which covers Sent Items.

## Decision

- The provider adapter gains an optional `listSent(token, since, account)`. Microsoft implements it over
  `mailFolders/sentitems/messages`, filtered and ordered by `sentDateTime`. Gmail has none (its list already has sent mail).
- `IntegrationConnection.sentCursor` keeps how far Sent Items were read, apart from the inbox `mailCursor`, so an
  existing connection still reads the last 30 days of sent mail the first time (emails sent before this change count).
- A sent email to a known contact is stored as an OUTBOUND `EmailMessage` and starts the follow-up cadence with
  `initialEmailSource = OUTLOOK` (`GMAIL` for Gmail). The contact leaves First Email Pending and shows a green
  **Sent via Outlook** badge. Matching is by exact email address only, so an email cannot be put down to the wrong contact.
- SampForce's own sends through Graph come back from Sent Items too. Graph's `sendMail` returns no id, so every send
  now carries an `X-SampForce-Ref` header and is stored as `dealflow:<ref>`. The sync links the Sent Items copy to that
  record (by the header, or else by the same recipients and subject within 10 minutes) and stores nothing new.
- Mailbox sync runs every 5 minutes (was 15). Follow-ups has a **Check Outlook now** button (`POST
  /integrations/MICROSOFT/sync`), or a link to connect Outlook when it is not connected.

## Consequences

- No double records: `storeEmail` skips a provider id it has, and own sends are linked, not re-imported.
- Emails sent before the 30-day first read are not picked up; they can still be marked "Sent outside SampForce?".
- Tested against the local Graph stand-in (`apps/api/test/outlook-sent-sync.e2e.test.ts`), not a real Microsoft 365 tenant.
