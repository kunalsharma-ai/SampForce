# 0147. Email Insights: tracking fixes, dashboard, suppression and deliverability

Date: 2026-12-09
Status: accepted

## Context

Kunal reported that Email Insights (ADR 0115) "is not working": no dashboard or graphs, and no way to see, for the 100
emails he sends today, how many arrived, opened, replied, bounced or were rejected. His brief (19 sections) asks to
find why tracking misses emails before adding charts, and never to show a number without event data behind it.

Why emails were missing:

1. Only emails sent **inside** SampForce were tracked. Emails written by hand in Outlook or Gmail never became rows.
2. Bounce reports and replies were matched only to emails sent by the person whose Gmail/Microsoft mailbox was synced,
   by `senderId`. Since IMAP was removed (ADR 0124), mail sent from an **SMTP** account had no mailbox read at all, so
   its bounces and replies were never seen.
3. Campaign sending through SMTP (ADR 0132, PR #228) is not on main yet; until it merges, the CRM sends only through a
   connected Gmail or Microsoft 365 mailbox.

## Decision

- **Hand-sent mail**: messages found in Gmail's sent mail or Outlook's Sent Items (ADR 0131) become tracked emails with
  source `GMAIL` / `OUTLOOK`, delivery `SENT` with evidence `mailbox_sent`, and no open or click tracking. The page says
  "Not trackable" for their opens instead of "Not opened". Messages SampForce sent itself are skipped (the
  `X-SampForce-Ref` header, a known provider message id, or the same recipient and subject within 15 minutes).
- **Matching**: delivery reports match on the sending address as well as the person, so a bounce to an SMTP sender
  that arrives in a connected mailbox is found. Replies that look like replies but match no email with confidence go
  to an **unmatched replies** queue (`EmailUnmatchedReply`), where a person matches or dismisses them.
- **Suppression**: hard bounces, ARF spam complaints and "unsubscribe" replies add the address to the do-not-email list
  (`EmailSuppression`, new reason `COMPLAINED`, with the email that caused it). Soft bounces never do. Sends to a
  suppressed address are not made: the email is recorded as `SUPPRESSED` (not part of "sent"), the CRM send answers
  409 `SUPPRESSED`, and campaign recipients fail with the reason. Removing an unsubscribe or complaint needs a reason,
  kept in the audit log.
- **Alerts** (in-app notifications; settings per workspace): a reply (not for campaign emails), a failed send (once a
  day per sender), a bounce rate over the limit (default 5%, at least 10 sent in 24 hours), a spam complaint (urgent,
  also to marketing managers), and optionally a click. Never one per open.
- **Problems explained by rules**: each email that did not arrive carries who stopped it (sending provider, receiving
  server, SampForce checks, do-not-email list), the SMTP code, the reason and a fixed recommendation (RFC 3463 codes).
- **Deliverability**: SPF, DKIM (common selectors), DMARC and MX checked in public DNS for each sending domain
  (cached 30 minutes), sending accounts with whether their bounces and replies can be read, rates against Gmail/Yahoo
  limits, alerts and recommendations. Inbox or spam-folder placement is never claimed (`placementKnown: false`).
- **Reports**: CSV, Excel (summary + table) and PDF for every email, bounces, campaigns, companies or the summary,
  with the page's filters; needs `reports:write`; each download is audited.
- **Page**: tabs Overview, Campaigns, Every email, Bounces, Opens and clicks, Replies, Companies, Deliverability,
  Suppression, Reports, Settings; periods Today, Yesterday, 7/30 days, this/previous month, 90 days, custom. Overview:
  14 headline cards (count, share of sent, change against the same length of time before, a status dot, click to the
  records), four donuts, daily/weekly/monthly activity, bounce trends and campaign comparison; every slice, point,
  bar and card opens the records behind it. Each campaign has its own report. The company page gains "Email
  Communication & Engagement History" (last 12 months).
- Valid/invalid counts come from the Email Verifier's stored checks of the recipients; unchecked recipients are
  counted as such, never guessed.

## Consequences

- To count bounces and replies for an SMTP sending address, its mailbox must be connected as Gmail or Microsoft 365 in
  Integrations. The Deliverability tab flags every account where this is missing.
- Spam complaints arrive only through feedback-loop (ARF) reports in a read mailbox; provider webhooks (SES, SendGrid,
  Postmark, Mailgun) are not built yet.
- Untested against real Microsoft 365 / Gmail tenants; covered by API tests with stand-in mailboxes and fake DNS.
