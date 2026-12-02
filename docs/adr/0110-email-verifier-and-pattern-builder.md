# ADR 0110: Email Verifier and email pattern builder

**Status:** accepted, 2026-12-02. **Requested by:** Kunal (Sampledge).

**Context.** Kunal often finds ten employees of a company on its website but only one email address. He wants
SampForce to (1) learn the company's address pattern from that one address and build the same kind of address for
the others, and (2) check, with one click, whether every address in the CRM is valid, showing the result as an icon
wherever an address appears. Both must be free (no paid provider) and must not use AI. The company auto-fill and
employee extraction (ADR 0076/0079) stay exactly as they are; this is built next to them.

ADR 0016 (Email finder) chose not to probe mail servers for single addresses during a lookup. That stays true for
the finder. The Email Verifier is a separate, explicit check the person starts, and it reports honestly what mail
servers answer.

**Decision.**

- **Pattern builder** (company page, Employees / POCs, "Build emails from pattern"). For each employee with an
  address at a company domain (personal mailboxes such as gmail.com are ignored), SampForce finds which of 16
  patterns the address follows (first.last, first, last, flast, firstl, firstlast, first_last, f.last, last.first,
  first-last, lastfirst, lastf, last_first, first.l, f_last, last.f) and picks the one most addresses use. The person
  can pick another pattern, another domain, or type one known address with its owner's name to learn from. The
  preview lists each employee with the address they would get: Ready, Has an email, Needs a last name (the pattern
  needs one), Already used (another record has it, or two employees share a name). Nothing is saved until the person
  approves; saving goes through the normal contact update (audit, duplicate keys, emails list), and the address is
  marked as built from a pattern (`EmailCheck.guessed`, with the pattern and the address it was learned from).
  The new addresses are checked straight away.
- **Email Verifier** (`/app/email-verifier`, in the Engage menu next to Email Finder). It lists every address on
  the contacts (main and extra addresses), companies (main, extra and branch addresses) and inbound leads the person
  can see, so new addresses appear by themselves. The rules of record visibility (ADR 0060) apply. One status is
  stored per address per workspace (`email_checks`), so every place that shows the address shows the same status,
  and the status is copied to `Contact.emailStatus` and `Lead.emailStatus`, which other features already read (first
  email pending treats invalid as a bad address). A bounce from a sequence marks the address Bounced here too.
- **Automatic checks** (Kunal, 2026-12-02: "verify automatically and give the symbols when any email enters").
  Every address that enters the CRM is queued by itself, whichever way it came in: typed or edited by a person,
  imported, found by company auto-fill or Find people, built from a pattern, or sent through the API. The worker
  watches the stored records (contacts, companies, branches, inbound leads changed since its last look, every 30
  seconds; everything once after it starts) instead of each way in, so the auto-fill and import code stay unchanged
  and ways in added later are covered too. An address shown on a page before that look is queued by the icon's own
  request, so it shows Checking and then the result. Addresses already checked keep their result; a changed address
  is a new one. An address a sequence saw bounce is not re-checked by itself. `EMAIL_VERIFIER_AUTO=false` leaves
  checks to the Verify buttons.
- **Checks, in order, all rule-based:**
  1. spelling (RFC 5321/5322 dot-atom, lengths) → Invalid;
  2. throwaway (disposable) services → Risky; shared mailboxes (info@, sales@...) and free providers are marked;
  3. DNS: the domain does not exist → Invalid; no MX and no address, or a null MX → Invalid (no mail server);
  4. SMTP, nothing sent: connect to the lowest-preference MX on port 25, `EHLO`, `MAIL FROM`, then `RCPT TO` for a
     made-up address (`sf-check-<random>@domain`) and each address, then `QUIT`. Never `DATA`. If the made-up address
     is accepted the domain accepts everything: accepted addresses are **Accept-all**, never Valid. Otherwise
     250 → **Valid**; 550/551/553 "no such user" → **Invalid**; full mailbox → **Risky**; 4xx (greylisting) →
     **Unknown**, tried once more after 10 minutes; refusals that name a block list or policy → **Unknown**; no
     answer on port 25 → **Unknown** ("could not be reached"), with a notice explaining that hosting providers often
     block port 25.
- **Throttling.** Checks run in the background worker: up to 60 addresses a pass, 4 domains at a time, one
  conversation per domain with at most 20 addresses, so a domain's server is asked once rather than once per address.
  One address can also be checked straight away (the Verify buttons, or "Check any address", 30 a minute).
  Mail-server addresses on private networks are never contacted (SSRF guard).
- **Status everywhere.** A shared icon (`EmailStatusIcon`) sits in front of addresses on the contacts and leads
  lists, the company header, Business Information, branches, the Employees / POCs section, the employee profile and
  activity cards, contact and lead pages, calls and website enquiries. Icons ask for their statuses in one batched
  request (`POST /email-verifier/lookup`) and refresh when checks finish. Each state has its own shape as well as its
  colour: Valid (badge check), Invalid (x), Bounced (crossed mail), Accept-all (mail with a question mark), Unknown
  (question mark), Risky (warning), Not checked (dashed circle), Checking (hourglass). A small dot marks addresses
  built from a pattern. Pressing the icon shows the reason, when it was checked and a Verify now button.
- **Settings** (environment, not secrets): `EMAIL_VERIFIER_AUTO` (default true; automatic checks above),
  `EMAIL_VERIFIER_SMTP` (default true; false keeps to DNS checks),
  `EMAIL_VERIFIER_HELO` (default the host of `PUBLIC_WEB_URL`), `EMAIL_VERIFIER_MAIL_FROM` (default verify@ that
  host), `EMAIL_VERIFIER_SMTP_PORT` (25; tests use a stand-in) and, for tests only, `EMAIL_VERIFIER_DNS_FIXTURE`.
- **Access.** Listing and the icons need `contacts:read`; checks and the pattern builder need `contacts:write`. It
  is part of contact management, so every plan has it.

**Consequences.** Results are only as good as what mail servers answer. Google Workspace usually answers honestly;
Microsoft 365 and many corporate gateways accept everything (Accept-all) or refuse to say (Unknown), and a valid
mailbox can still bounce later. Servers whose provider blocks outgoing port 25 (common on cloud hosts) can only give
Unknown for mailboxes until the port is opened; spelling, domain and mail-server checks still work. Many checks from
one server in a short time can lead a mail server to slow down or refuse it; the throttling above keeps the rate low.
Tested against a local stand-in mail server and DNS fixture only; a live check on Kunal's server is needed.
