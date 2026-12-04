# ADR 0121: Target roles for people added from LinkedIn

Status: accepted (2026-12-04)

## Context

ADR 0120 lets the browser extension list the people on the LinkedIn page the person has open, and add the ones they
tick. Kunal sells to a specific group (directors, founders, healthcare, consumer, business development, sales,
project management, research); people in accounts, finance, IT or graphic design are not his market. He asked for a
multi-select list of designations and keywords, so that only people matching them are picked from a company's
LinkedIn employees and added to the company and to Contacts, with their email found from free sources. Everything
must be free and work without AI.

## Decision

- **Target roles are saved per person, per workspace** (`LinkedinTargets`, collection `linkedin_targets`): wanted
  keywords, never-add keywords, the person's own dropdown options and an "add matching people automatically" switch.
  Edited on the company page (Employees / POCs, **Add from LinkedIn**) and in the extension panel; both use the same
  record (`GET|PUT /linkedin-targets` with a session, `GET|PUT /extension/linkedin/targets` with the extension token).
- **Ready-made options** (`LINKEDIN_ROLE_OPTIONS`, `LINKEDIN_EXCLUDE_OPTIONS`) fill the dropdowns; anything else can be
  typed and is kept as the person's own option. Up to 30 keywords per list.
- **Matching is plain word matching** (`matchTargets` in `packages/types/src/linkedin-targets.ts`), on the person's
  designation and full LinkedIn headline: case and accents ignored, word families joined ("Manager" and
  "Management", "Researcher" and "Research", "Co-Founder" and "Founder"), multi-word keywords found in order with at
  most one other word between ("Sales and Business Development"), a short list of usual variants (BD/BDM for
  Business Development, VP for Vice President, Accountant for Accounts, CFO for Finance...). Abbreviations that are
  also everyday words (IT, PM) only match in capitals. **A never-add keyword wins** ("Director of Finance" is skipped
  when Finance is listed). With no wanted keywords, everyone is listed as before (ADR 0120).
- **The panel lists and ticks only the matching people**, with the keywords each one matched; the skipped ones are
  hidden behind "Show the N people who do not match", each with its reason. The person can still untick anyone, and
  one button adds every ticked match (in turns of 25).
- **Automatic adding** (off by default): when switched on and SampForce knows the company of the open page, the panel
  adds the matching people as soon as it has read the page, once per reading.
- **LinkedIn's own searches**: buttons open the company's People tab searched for one role
  (`/company/<slug>/people/?keywords=<role>`) and one LinkedIn people search with every role (LinkedIn's documented
  Boolean search: `"Company" AND (role OR role) NOT (unwanted)`). They open in the person's own tab; SampForce never
  requests them.
- Emails, checks, saving, duplicates and remarks are unchanged from ADR 0120 (company email pattern, Email Verifier,
  `ContactsService.createIn`, duplicate rule ADR 0118).

## Why not fetch everyone in the background

LinkedIn's User Agreement forbids automated collection and LinkedIn restricts accounts that page through profiles
automatically. SampForce therefore never reads LinkedIn on its own: it only works on the page the person opened, and
the person scrolls or moves to the next page of results themselves (the panel re-reads it). Paid data providers and
AI are not used.

## Consequences

- Free and deterministic; the same headline always gives the same answer, and the panel shows why.
- Word matching cannot read meaning: a slogan headline without any role word is not matched. The person can show
  the skipped people and tick them by hand.
- The company auto-fill and employee extraction (ADR 0076/0079) are unchanged.
