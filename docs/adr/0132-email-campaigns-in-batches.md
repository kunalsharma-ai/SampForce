# 0132. Email campaigns in batches, paced by the sender's own settings

Date: 2026-12-09
Status: accepted

## Context

Kunal wants the Campaign section to send first emails automatically: pick one company's people (or several companies,
or chosen people, or filters), split them into batches (by size, by count or by hand, for example 100 people as 5×20 or
4×25), wait a gap of his choosing between two emails and another between batches, only inside sending hours and working
days, under daily and hourly limits. Sending goes through the company's SMTP accounts (Communication Settings,
ADR 0116), or with one click through his own Outlook (Microsoft 365) connection. No paid tool, no AI. Nothing may be
sent twice, and "sent" must never be reported as "delivered" (Email Insights honesty rules, ADR 0115).

The older `/campaigns` feature is first-touch attribution only and stays as it is.

## Decision

- **Planner** (`packages/types/src/email-campaign-plan.ts`, pure): turns the batch rule, gaps, start, time zone, window,
  days, skip dates and limits into one time per email and a list of batches, plus issues (errors block launch:
  gap below the organisation minimum, more emails than allowed, the provider's daily limit exceeded; warnings: past
  the end date, long run). The web preview and the API use the same function, so what is shown is what is sent.
  Provider ceilings (`PROVIDER_LIMITS`): Microsoft 365 10,000/day, 30/min; Outlook.com 300/day; Gmail 500/day;
  Google Workspace 2,000/day; Zoho 500/day.
- **Model**: `EmailCampaign` (draft → scheduled → running → completed / paused / cancelled), `EmailCampaignRecipient`
  (one row per person, unique per campaign; status DRAFT, SCHEDULED, PROCESSING, SENT, RETRY, FAILED, PAUSED,
  CANCELLED, SKIPPED with a reason, REVIEW), `EmailCampaignEvent` (timeline), `EmailCampaignSettings` (Campaign
  Settings: default sender, gaps, hours, days, holidays, limits, minimum gap, maximum per campaign, safety, notifications).
- **Audience**: people who cannot be emailed are kept but SKIPPED with why: no address, invalid or bounced address
  (Email Verifier), unsubscribed (suppression list), opted out, the same address twice, or already in another launched
  campaign (unless "allow repeat" is on).
- **Sending** (`CampaignSender`, in the worker loop): each pass sends at most one email per campaign, and only when
  the email's planned time has come, the sending window and day allow it, the gap since the campaign's last email has
  passed, and the campaign's and the sending account's hourly and daily counts are under their limits. So a pause, a
  restart or a slow worker never causes a burst. An email is claimed with a conditional update and a lease
  (PROCESSING); a claim that lapses mid-send goes to REVIEW for a person, never back to the queue, so nobody gets it twice.
- **SMTP**: through the account's SMTP connection, with a stable `Message-ID <campaign-<row id>@domain>`,
  `X-SampForce-Ref` and `List-Unsubscribe`, tracked by Email Insights (source CAMPAIGN). **Outlook / Gmail**: through
  `CommunicationService.deliver`, so the Sent Items copy is linked, not stored twice (ADR 0131).
  Either way the contact leaves First Email Pending as "Sent in a campaign".
- **Status honesty**: SENT means the server accepted it. Delivered, bounced, opened and replied come from Email Insights
  (`TrackedEmail`) and are shown as outcomes next to it.
- **Safety**: temporary failures (timeouts, 4xx) retry after the set delay up to the set number of times; then FAILED.
  Account-level failures (sign-in refused, disconnected mailbox, owner gone) pause the whole campaign. The campaign
  pauses itself when failures or bounces pass their thresholds (after at least 5 sent). Replies and bounces notify the owner.
- **Controls**: launch (checks the plan and that every merge field fills in for every person), pause, resume (the rest
  re-planned from now with the same gaps), cancel, reschedule the future, pause / resume / cancel one batch, send one
  failed email again, a test email to oneself, and export to Excel or CSV.
- **Access**: reading needs `marketing:read`; building and sending `sequences:write`; Campaign Settings
  `marketing:manage`. People see their own campaigns; `marketing:manage` sees all. Sending from a shared SMTP account
  needs the send permission on it (ADR 0116). Feature flag `campaigns`.

## Consequences

- Up to 5,000 people per campaign (setting, default 1,000). One email per campaign per worker pass (the worker ticks
  every few seconds), which is far above any gap people choose (minimum 30 seconds).
- Real Microsoft 365, Gmail and company SMTP servers were not tried; tests use the local SMTP and Graph stand-ins.
