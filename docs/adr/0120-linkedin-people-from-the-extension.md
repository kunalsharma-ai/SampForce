# ADR 0120: Adding people from LinkedIn pages with the browser extension

Status: accepted (2026-12-04)

## Context

Kunal asked for a free, AI-free way to add selected employees from LinkedIn to companies in SampForce: their
LinkedIn URL, name, designation and email, so that they become employees of the company and show in Contacts. He was
explicit that he wants only the people he picks, never everyone on a page.

## Decision

- **The extension reads only the LinkedIn page the person has open**, when they open the SampForce panel on it: a
  company's People tab, people search results, or one profile (`apps/extension/src/lib/linkedin.js`). For each
  person shown it takes the name, the headline and the profile link. It does not open other pages, scroll, page
  through results or run in the background. Automatic capture is switched off on linkedin.com.
- **Nobody is ticked to start with.** The person ticks the people they want (at most 25 per save). There is no
  "save all".
- **Name and designation** come from the card: emoji, pronouns, letters after a comma ("MBA") and titles ("Dr.") are
  dropped from the name; the headline gives the designation ("Head of Sales at Acme | ..." → "Head of Sales"). On
  search results a "Current: ... at ..." line wins over a slogan headline. Both stay editable in the panel.
- **The company** is suggested by its LinkedIn page link, then its website, then its name (only companies the person
  can open). They can search for another, or create it (companies:write; the duplicate rule applies).
- **Email** is not taken from LinkedIn (it rarely shows one). It is built from the company's email pattern, learned by
  the pattern builder (ADR 0110) from employees whose address is known. When the pattern or domain is unknown, the
  person chooses one. An address another employee or inbound lead already has is left out.
- **Checking**: "Check emails" asks the company's mail server now (Email Verifier, ADR 0110); every saved address also
  goes to the verifier, marked as built from the pattern. The panel shows **Verified**, **Unverified** (accept-all
  domain, risky, or the server could not be asked) or **Invalid**. Mailbox checks need outgoing port 25.
- **Saving** goes through `ContactsService.createIn`, one person at a time: employees are contacts, so they appear
  under the company's Employees / POCs and in Contacts at once, with the audit trail and follow-up cadence. The
  organisation's duplicate rule (ADR 0118) blocks a person whose LinkedIn profile or email is already saved anywhere
  in the organisation; the panel names the existing record. Remarks record the source page and date.
- Extension tokens may now carry `contacts:write` and `companies:write`; they still reach only `/extension` routes.

## Routes

`POST /extension/linkedin/prepare`, `GET|POST /extension/linkedin/companies`, `POST /extension/linkedin/add`,
`POST /extension/linkedin/check-emails`, `POST /extension/linkedin/email-status`.

## Consequences

- Free and rule-based; no AI and no paid provider.
- LinkedIn changes its markup often. The reader prefers known classes and falls back to reading each card's lines,
  but a LinkedIn redesign can still break it; the fixtures in `apps/web/e2e/fixtures/linkedin` are stand-ins, not
  live pages.
- LinkedIn's User Agreement restricts automated collection. The extension only reads what the person is already
  looking at, on their click, and only saves who they tick; the person remains responsible for how they use it.
- The company auto-fill and employee extraction (ADR 0076/0079) are unchanged.
