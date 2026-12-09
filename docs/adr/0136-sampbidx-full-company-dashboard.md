# ADR 0136: Send the whole company dashboard to SampBidx, with primary and CC contacts

Date: 2026-12-09. Status: accepted.

## Context

Kunal builds a client dashboard in SampBidx that should look like the SampForce company page. "Send to SampBidx"
(ADR 0080) sent only the company name, website, industry, head office and the picked employees. One employee was
"the one who shared the RFQ" and others could be ticked, with no difference between people who send RFQs and people
who are only copied.

## Decision

- `PUT /v1/clients/{externalId}` gets `schemaVersion: 2` and a `dashboard` object with everything on the company page:
  profile, logo (inline base64 with sha256), location and office hours, every email/phone/website/LinkedIn/social link,
  business information, leadership, further offices and every branch, more details, custom fields the sender may see,
  and the page's counts. Built by `companyDashboard()` in `apps/api/src/apps/sampbidx-company.ts`; the preview shows the
  same object, so what the person reviews is what is sent.
- Each picked person is `PRIMARY` or `CC` (`role`), up to 20 of each. The first primary is the one who shared the RFQ.
  `recipients` lists them by role on the client and on the RFQ sent with it.
- Backward compatible: every version 1 field keeps its name and meaning; `offices[0]` is still the head office. The
  send API still takes `contactId` and `extraContactIds` (both primary); new callers add `primaryContactIds` and
  `ccContactIds`. Stored transfers from before this (no roles) retry with everyone as primary.
- Still never sent: internal remarks, owner ids, field sources, call history, money, unpicked employees. This reverses
  only ADR 0080's "logos are not sent".

## Consequences

The request can be up to about 1.5 MB with a large logo. SampBidx must build version 2 to use it; until then it
ignores the new fields. Contract: docs/integrations/sampbidx-api.md.
