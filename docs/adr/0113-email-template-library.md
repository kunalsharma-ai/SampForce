# 0113: Email template library by activity

Date: 2026-12-02. Status: accepted.

## Context

Kunal asked for ready-made emails he can use while writing, starting with two he sends every day ("Loop in Bids
Team" and "Loop in Project Management Team" with the Sampledge redirect links), and a way to add his own templates for
any activity, presented attractively. Email templates already existed (Email Sequences > Templates, ADR 0019/0050)
with a free-text `category`, and the CRM compose box could insert one from a plain drop-down. Mail (ADR 0111) had no
templates at all.

## Decision

- **Activities.** New `EmailTemplateActivity` (name, description, colour, icon, position) per workspace groups
  templates. `EmailTemplate.activityId` links a template to one; `category` keeps the activity's name so the Sequences
  filter and older screens keep working. Renaming an activity renames its templates' category; deleting it moves its
  templates to "Other" (password confirmation, as every delete). Writers (sequences:write) can add activities; only
  marketing managers can rename, reorder or delete them.
- **Ready-made content.** On a workspace's first library visit it gets the activities Bids, Project management and
  Follow-ups, and two shared templates with Kunal's wording. A unique `EmailTemplateLibrarySeed` row per workspace
  makes this happen once even when two first visits race, and deleting the ready-made content never brings it back.
  Ready-made templates carry a `starterKey`, so "Restore original text" can put the shipped wording back.
- **Name from the recipient.** `{{first_name|there}}` fills from the CRM contact (else lead) with the To address,
  matched without case; with no match, from the display name Mail knows ("Lee, Sam" works too); with nothing,
  "there". `uid=xxxx` stays as typed, because the client's survey platform replaces xxxx with its respondent id.
- **Using templates.** `POST /email-templates/:id/use` fills a template for one recipient and counts the use
  (`useCount`, `lastUsedAt`). A refill after the recipient changes passes `refresh` and is not counted. Mail's
  compose window and the CRM compose box share one template shelf: activity chips, search, and cards. Picking another
  template swaps the last one; in a reply the template goes above the quoted email and the "Re:" subject stays.
- **Library page.** `/app/email-templates` (menu: Email Templates, feature `email_templates`) shows activity tiles,
  template cards with a letter-style preview, a preview dialog for a sample recipient, an editor with field buttons
  and a live preview, and "Write email", which opens Mail with the template (`/app/mail?template=<id>`).

No AI is involved anywhere; this is plain merge-field filling.

## Consequences

- Designed (block) templates are listed and usable, but their content is still edited in Email Sequences.
- Activities are workspace-wide; personal templates can sit in any activity but only their owner sees them.
