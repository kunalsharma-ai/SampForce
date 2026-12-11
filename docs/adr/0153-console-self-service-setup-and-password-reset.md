# 0153. Console self-service: first-time setup and password reset on the sign-in page

Date: 2026-12-11. Status: accepted.

## Context

Kunal (2026-12-11) asked for a complete process to create Console (super admin) passwords without a developer: create
the password directly on the Console sign-in page, and a Forgot password option.

What already existed (ADR 0074): Super Admins invite operators from the Operators page, and the invitee chooses a
password from a one-time link; "Forgot your password?" emails a 60-minute link. Two gaps remained:

1. The **first** Super Admin could only be made with `deploy/scripts/create-operator.sh` on the server.
2. Forgot password did nothing when email (SMTP, kept in the database since ADR 0059) was not set up yet, and an
   invited person who lost their invitation got nothing either.

A sign-in page that lets anyone create the first Super Admin would let whoever finds a new server first take over the
Console. Something has to prove the person runs the server, without email.

## Decision

**Server keys.** `deploy/scripts/console-key.sh` (CLI `node dist/cli/console-key.js`, dev
`pnpm --filter @dealflow/api console:key`) runs inside the api container and prints a one-time key such as
`ABCD-EFGH-JKMN-PQRS`: 16 characters from a 31-letter alphabet without look-alikes (about 79 bits). Only its SHA-256
is stored (`ConsoleServerKey`, collection `console_server_keys`). A key works once, for 30 minutes; a new key cancels
older unused ones. Whoever can run the script can already read the database, so the key adds no new way in. Keys are
not written to logs. Each key issued is audited (`console.server_key_issued`).

**First-time setup** (`GET/POST /operator/setup`, signed out). Setup is open while no active operator with role ADMIN
has a password (an invited Super Admin who never chose one does not count, so a lost invitation cannot lock the
Console). The sign-in page then shows "Set up the Console": name, email, password. It creates the Super Admin (or turns
an existing account with that email into one) and signs them in; two-step verification is asked for when the security
policy requires it. Once a Super Admin exists the endpoint answers 409 `SETUP_CLOSED` and the page shows the normal
sign-in. Audited as `console.setup_completed` (with `withKey`).

*Open setup, like WordPress or Nextcloud* (Kunal, 2026-12-11: "websetup type, jaise NextCloud ya Wordpress"). For
`CONSOLE_OPEN_SETUP_HOURS` (default 24) after the Console is first seen without a Super Admin, no key is needed. The
time is stored (`PlatformSetting console_setup_opened_at`) when the API first starts with no Super Admin (or at the
first visit), so restarts do not reopen it. After that, or with `CONSOLE_OPEN_SETUP_HOURS=0`, setup needs a server
key (`400 SERVER_KEY_REQUIRED` without one). Trade-off: during those hours whoever opens the page first becomes Super
Admin, as with WordPress; the owner should finish setup right after installing. The window does not reopen when a
later Console loses all its Super Admins: then a server key is needed.

**Forgot password** now has two ways on `/operator/forgot-password`:

- *Email me a link* (unchanged, ADR 0074): works once, for 60 minutes; the answer is the same whether or not the
  account exists. An invited operator who never joined gets a fresh invitation instead of a reset.
- *Use a server key* (`POST /operator/password/server-key`): key, account email and new password. The key is checked
  before the email, so without a key nothing reveals whether an email has an account. A switched-off account is
  refused. Like a link reset: the old password cannot be reused, every open session ends, earlier links stop working,
  failed-sign-in lockout clears, and two-step verification is still asked for at the next sign-in. Audited as
  `operator.password_reset` (or `operator.joined` for an invited operator) with `via: server_key`. The page picks
  this way by itself when email is not set up.

Unchanged: the last active Super Admin still cannot be disabled or demoted; `create-operator.sh` keeps working;
sign-in, setup and reset routes share the per-address sign-in rate limit (10 a minute unless configured).

## Consequences

- A new server needs no developer and no command: open the sign-in page within 24 hours of installing.
- Losing the only Super Admin's password no longer needs a developer either, with or without email.
- Server keys trust whoever has shell access to the server, which is already full access. Two-step verification is
  not bypassed by a server key; a lost authenticator still uses the recovery codes (ADR 0074).
