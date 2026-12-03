# ADR 0115: Email Insights: tracking and analytics for every email sent

- Status: Accepted
- Date: 2026-12-03
- Requested by: Kunal: full visibility of every email sent, by company and by employee, with exact dates and times,
  graphs, campaign comparison, filters, insights and exports, in a new menu section.

## Context

SampForce sends email in four ways: one-off CRM emails (`POST /emails/send`, ADR 0014), sequence steps (ADR 0014,
0019), Automation Studio "send email" actions, and the Mail page (own mailbox over IMAP+SMTP, ADR 0111). Only
sequences recorded what happened afterwards (`sequence_messages`, `email_events`), and only per sequence. Nothing
answered "what happened to the 200 emails I sent to Company A".

Every email goes out one-to-one from the sender's own mailbox: Gmail API, Microsoft Graph, or the sender's SMTP
server. None of these tells the sender whether an email reached the inbox or the junk folder.

## Decision

1. **One tracked email per recipient per send** (`tracked_emails`), created before sending by one service
   (`EmailTracker`) that every sending path calls: `CommunicationService.deliver` (one-off, automation, sequence and
   proposal emails) and `MailService.send` (Mail page). An email to three people is three documents with one
   `groupId`. The recipient's name, designation, company and the campaign, sequence and template are copied at send
   time, so a report keeps its meaning after records change. Test sends are not tracked.
2. **Company** is the employee's company when the address belongs to a CRM contact, else a CRM company whose domain
   matches, else the address's domain (`domain:acme.com`), so recipients outside the CRM still group sensibly. Free
   mail domains are grouped as "Personal addresses (gmail.com)", never as a company.
3. **Thirteen headline statuses** (`EMAIL_INSIGHT_STATUSES`), worked out by one shared function after every event:
   spam complaint > unsubscribed > replied > clicked > opened > the delivery state (pending, failed, rejected, hard
   bounced, soft bounced, delivered) > not opened (tracked) or sent (not tracked). Every event is also kept
   (`tracked_email_events`) for the timeline, with a certainty (`verified`, `likely`, `uncertain`) and a source.
4. **Honest delivery.** Acceptance by the sender's server or by Gmail / Microsoft is "Sent" with evidence
   `smtp_accepted` / `api_accepted`, never "Delivered". "Delivered" needs receiving-side evidence: a delivery report
   in the mailbox, a provider event, or recipient activity (a likely open, a click, a reply or an automatic reply).
   Reports show "Delivered (confirmed)" and "Accepted, no bounce yet" separately.
5. **Bounces and rejections** come from delivery status notifications in the synced mailbox (all three mailbox
   kinds share `IntegrationsService.onInbound`). The parser (`dsn.ts`) reads RFC 3464 `Action` / `Status` /
   `Diagnostic-Code` lines and common human-readable reports: 4.x.x and "mailbox full" are soft bounces, 5.7.x and
   policy/spam refusals are rejections, other 5.x.x are hard bounces, "delayed" reports go on the timeline only.
   Reports are matched by the quoted Message-ID, else by recipient within 14 days. A recipient refused by the
   sender's own SMTP server at sending time is rejected at once. A late report never undoes recorded engagement.
6. **Replies** are matched by conversation (thread key) first, then by the recipient writing back within 90 days.
   Out-of-office replies are their own event ("automatic reply"): they prove delivery but are not replies.
7. **Opens and clicks.** One-off, automation and Mail emails get an HTML part with tracked links and an open image
   (`/api/v1/t/m/o|c/<token>`, tokens as in ADR 0014 but with their own purpose key). Sequences keep their own image
   and links; their hits are mirrored here. Each hit is classified without storing the IP address or user agent:
   - Apple Mail Privacy Protection (bare `Mozilla/5.0`), security scanners and link checkers (known agents, HEAD
     requests, prefetch headers, no agent), hits within 5 s (open) or 10 s (click) of sending, and clicks on two
     different links within 2 s are **uncertain**. Gmail and Yahoo image proxies are likely opens.
   - An email to several people shares one image and one set of links, so all their opens and clicks are uncertain
     ("shared").
   - Only likely opens and clicks count as opened / clicked. Uncertain ones are counted and shown separately.
   - SampForce's own Mail page strips its own open images, so reading your Sent copy is not an open.
8. **Junk and spam.** The junk figure is only filled from a provider event that says so (field `junkAt`); with the
   mailbox kinds SampForce supports today no provider reports it, and the page says so instead of guessing. Spam
   complaints (`complainedAt`) are kept apart from junk placement. "Deleted without reading" cannot be known by any
   sender and is not shown.
9. **No double counting.** Each email sits in exactly one delivery bucket and, once it reached someone, exactly one
   open bucket (opened, uncertain, not opened, not tracked). People counts are distinct addresses. Percentages are
   of emails sent (accepted), and every figure says what it is a share of.
10. **Workspace settings** (`email_tracking_settings`): open image and tracked links on or off for one-off and Mail
    emails (default on), and leaving colleagues (same domain as the sender) out (default on). A Mail email can be
    sent without tracking (`track: false`). Sequences keep their per-sequence settings.
11. **Reports** are computed from the tracked emails of the chosen period (newest 50,000) in the API: overview with
    trend, companies, one company with its employees, campaigns, every email, one email's timeline and one person's
    history. People see their own emails; `marketing:manage` sees the whole workspace and can pick a sender.
    Insights are rules over the same numbers with minimum sample sizes (no AI).
12. **Menu:** a new section **Email Insights** (`/app/email-insights`) in the Engage group.

## Consequences

- One-off emails, automation emails and Mail emails now go out with an HTML part when tracking is on. Plain text is
  kept as the alternative part. Workspaces can switch tracking off.
- Tracking never blocks sending: if preparing or recording fails, the email is still sent and the failure is logged.
- Provider webhooks (SendGrid, Mailgun, Postmark, Amazon SES) for delivery, complaint and junk events are a later
  part; the data model already has the fields.
- Not verified here: real Gmail, Microsoft 365 and other providers' bounce formats beyond the tested samples, and the
  user agents of every scanner. Microsoft Defender Safe Links can look like a person and cannot be told apart.
