# ADR 0122: The Super Workspace controls the whole phone app, live

Status: accepted (2026-12-04)

## Context

The phone app (ADR 0072) already took its modules, fields, record rules, dashboard cards and tabs from the Super
Workspace's Mobile Configuration Center, and the API applied the same rules to every phone request. Kunal asked for
the Super Workspace to control everything else as well: the look (light, dark and colour themes), notification sounds,
the greeting, a banner, first-time slides, sign-in rules (Remember me, session length, fingerprint or face unlock),
quick actions, and more modules (Attendance first). Changes must reach open apps within seconds, without a new release.

## Decision

1. **One configuration, more sections.** `MobileAppConfig` gains `appearance`, `sounds`, `welcome`, `security` and
   `quickActions`. They are optional in the stored JSON and `normalizeMobileConfig` fills defaults, so versions saved
   before this ADR still read. Drafts, publishing, history and rollback work exactly as before.
2. **Three more modules:** `attendance` (the existing check-in / break / check-out routes, ADR 0081), `approvals`
   (ADR 0098) and `help` (ADR 0073). Their web controllers now carry `@MobileModuleAccess(key)`: a phone gets
   `403 MOBILE_MODULE_OFF` once the module is off for the person; the web is untouched. The availability routes were
   not reachable from phones before; they are now, behind the module.
3. **Live sync by long poll.** `GET /mobile/config/live?fingerprint=…&wait=25` holds the request until the
   configuration *resolved for this person* changes, checking every `MOBILE_LIVE_POLL_MS` (2 s). It compares a
   fingerprint (FNV-1a of the resolved JSON, shared in `@dealflow/types`), not the version number, so changes to the
   person's workspace permissions or plan reach the phone too. A plain HTTP request passes every proxy and works with
   several API instances because each instance reads the database. A block (Console, plan, Super switch-off) ends the
   wait with the usual `MOBILE_ACCESS_BLOCKED`. The app keeps the last configuration for offline use.
   A WebSocket was considered (team chat has one, ADR 0069) but would need a ticket, a relay between instances and
   reconnection logic for one small message every few minutes; the long poll is enough here.
4. **Remember me is enforced by the server.** `POST /mobile/auth/login` and `/mfa/verify` take `remember`. The session's
   end date is set at sign-in: `rememberDays` when remembered and allowed, else `sessionHours`; never past the platform
   refresh lifetime. Refreshes already keep the end date, and a workspace switch keeps it too. Older apps that send
   nothing are remembered, as before.
5. **Sounds are ours.** `apps/mobile/scripts/make-sounds.mjs` synthesises ten short WAVs (no samples, nothing to
   license) into the app and into `apps/web/public/sounds/effects` for previews (since ADR 0143, which also plays them in the browser). Notification types map to ten sound
   categories with `soundCategoryOf`.

### The redesigned app (part 2)

- Theme = mode (system/light/dark) + palette. Personal choices live in `LookStore` on the phone and are always narrowed
  to what the configuration allows (`effectiveLook`); a palette withdrawn by the Super Workspace falls back at once.
- Motion: React Native `Animated` on the native driver only (transforms, opacity). The configuration's motion setting
  and the phone's reduce-motion setting both stop loops.
- Sign-in reads a small "sign-in look" (`sampforce.signin`: name, colours, logo, sign-in message, Remember me and
  biometrics allowed, onboarding) saved at each sync and kept after sign-out; it holds nothing private.
- Remember me off: tokens stay in memory only (`RememberingTokens`), the email is forgotten, and the server gives the
  short session. Forgot password posts to `/auth/password-reset/request` from the app.
- Biometric lock is the person's choice where the configuration allows it; "Sign out" is always offered on the lock.
- Notification sounds play through the phone's notification system (an Android channel per category, sound and
  vibration; the file name on iOS), so silent mode and Do Not Disturb always win.
- A configuration saved before this ADR gets the greeting, quick actions, attendance, newest notifications and special
  days cards on home, so nothing people saw disappears; once saved again the Super Workspace's own list stands.
- iPad is supported (`supportsTablet`); layouts keep one column of at most ~520–560 pt in the middle.

## Consequences

- Phones that do not know a new module simply ignore it; the More screen lists only modules it can open.
- Each live request costs a few small reads every two seconds per open app. With hundreds of phones this is fine; if
  it is not, the poll can move to an in-process event bus with the same API.

## Push sounds (part 4)

Pushes that arrive while the app is closed now carry their category's sound too: `pushSoundFor` (shared by the API and
the phone) gives the bundled file for iOS and the Android channel `sf-<category>-<sound>-<v|q>`. The phone makes every
category's channel whenever its configuration loads or changes. A silenced category gets a silent channel and no sound
file. Pushes follow the organisation's choice; a person's own sound choice applies while the app is open, because the
server does not know it.

## The Ember design (Kunal, 2026-12-04)

Kunal found the first redesign "too bad" and asked for the whole app again, with the real SampForce logo everywhere,
leaving the choice of direction to us. The app now uses one design, "Ember":

- Colours from the logo: the default branding is SampForce red #E02424 with orange #F97316. Configurations still on
  the old default (#0EA5E9 / #7C3AED, never chosen by anyone) are shown in Ember.
- Calm surfaces: plain backgrounds the same colour as the header (no moving blobs or dot pattern, no seam), white
  cards with soft depth and no borders in light mode, bold left-aligned titles, the bell in a round button.
- One bold hero gradient (`theme.hero`), always readable with white text (tested), on home, sign-in and the role
  dashboards. The home hero holds the greeting, level, live clock and the day's line, with the logo as a watermark.
- The real logo: bundled from apps/web/public/brand (header mark, sign-in wordmark, pulsing loader, app lock).
- Lists: search with an icon, pill filters, coloured initials tiles per record.
- With reduced motion, content appears without fading.
