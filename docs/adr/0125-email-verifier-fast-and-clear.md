# ADR 0125: Email Verifier, fast and clear

**Status:** accepted, 2026-12-09. **Requested by:** Kunal (Sampledge). Builds on ADR 0110.

**Context.** Kunal reported that the Email Verifier (ADR 0110) "takes two tries", shows Unknown for almost every
address, uses icons that look alike, has no way to correct an address, and is slow on big lists. Looking at the code:

- A new address waited for the worker's look every 30 seconds, then for the worker's next pass, and the icon re-read
  its status every 8 seconds: a new address took up to a minute to show a result, so people pressed Verify again.
- Mailbox checks need outgoing port 25. Most cloud hosts block it. Every mail server then timed out (12 s, two
  servers per domain) and every address ended as a grey Unknown, with the cause hidden in a tooltip.
- An address waiting to be asked again after greylisting showed Checking for ten minutes.
- Addresses of one domain were checked in one conversation after another, four domains at a time, and each domain's
  mail servers were looked up again for every batch.

**Decision.**

- **Instant checks.** Queued addresses are checked straight away by the API process that queued them
  (`EmailVerifierService.kick`, on by default, `EMAIL_VERIFIER_INSTANT`), using the same leased claims as the worker,
  so the worker and every API instance can run at once without checking an address twice. The worker's look for
  new addresses runs every 10 s (was 30 s); badges re-read a queued address every 1.5 s (was 8 s). A new or edited
  address shown on any page has its answer within seconds.
- **Port 25 test.** `EmailChecker.smtpReach` asks the mail servers of gmail.com, outlook.com and yahoo.com
  (or `EMAIL_VERIFIER_PORT_TEST_HOSTS`) about a made-up mailbox, all at once, with a 6 s connection limit. Nothing is
  sent. Open is remembered for 30 minutes, blocked for 5. When blocked, checks stop before the mail-server step and
  say so at once: status Unknown with the new reason `smtp_blocked`. A fresh test that finds the port open again
  re-queues those addresses. `GET /email-verifier/server-check[?fresh=true]` reports the result, the EHLO name and
  sender, and whether the EHLO name looks like a placeholder; the Email Verifier page shows it as a panel with what to
  do (ask the host to open port 25, set a reverse DNS name and `EMAIL_VERIFIER_HELO`).
- **Domain OK.** Unknown because this server could not ask (`smtp_blocked`, `smtp_unreachable`, `smtp_off`) is
  shown as its own state, "Domain OK": the domain is real and receives email, the mailbox was not checked. It has its
  own tile and filter (`status=domain_ok`); the Unknown tile no longer counts it. This is honest: SampForce never says
  Valid without a mail server's yes, and there is no free relay that would answer for us.
- **Badges.** Each state has its own icon on a solid coloured circle and a pill with its name: Valid (green check),
  Invalid (red cross), Bounced (solid red pill), Accepts all (blue inbox), Domain OK (globe), Risky (amber triangle),
  Unknown (grey question), Checking (spinning, violet), Not checked (dashed). The details say in one line what the
  state means for sending ("Safe to email", "Do not email", "Email with care").
- **Correcting an address.** `POST /email-verifier/change {from, to}` changes the address on every contact, company
  (main, extra and branch addresses) and inbound lead the person can see, through each record's own service (so
  permissions, duplicate checks and the audit log apply), then checks the new address at once and returns it.
  The badge's details everywhere and each row of the Email Verifier have Edit address.
- **Speed.** Domains checked at once 4 → 12, addresses claimed per pass 60 → 300, up to 3 conversations at once per
  domain (20 addresses each; the accept-all test address is asked once), mail servers remembered per domain for
  10 minutes, connection limit 6 s and reply limit 10 s (was 12 s for both). Greylisted addresses are asked again
  after 4 minutes (was 10) and keep showing their answer meanwhile instead of Checking.
- **App speed.** The API compresses its responses (gzip), so JSON lists are a fraction of their size behind a
  gateway that does not compress, such as a plain nginx in front of the API.

**Consequences.** On a server whose host blocks port 25, addresses show Domain OK within a second instead of a slow
Unknown, and the page says exactly why and how to fix it. Valid and Invalid need port 25 open; that cannot be
worked around for free. Company auto-fill and employee extraction (ADR 0076/0079) are unchanged.
