# 0143: Sound effects for every kind of event

Date: 2026-12-09. Status: accepted. Builds on ADR 0075 (Notification Center chime), ADR 0122 (the phone's sounds) and
the team chat chime (redesign R9). Replaces the two-note web chime (`apps/web/src/lib/notification-sound.ts`).

## Context

Kunal (2026-12-09): "I want a proper sound effect system of my each completion task. Like if I receive any chat from my
client, if I created a particular, if somebody blocked my calendar or whatever information I received and what other
things I have done, I want a proper notification I receive with proper sound effect."

Before this, the browser played one soft chime for every notification (a brighter one for urgent ones), team chat had
its own chime, and nothing played for the person's own work. The phone app already had ten synthesised sounds and a
category map (ADR 0122), controlled by the Super Workspace.

## Decision

- **One sound library.** 14 short sounds synthesised by `apps/mobile/scripts/make-sounds.mjs` (no third-party audio,
  nothing to license): the phone's ten plus four browser-only ones, `knock` (calendar), `tick` (completed), `launch`
  (campaigns) and `stamp` (work status). All 14 are served from `apps/web/public/sounds/effects/`; the phone app's
  bundled list is unchanged (adding a sound there needs a new native build).
- **One kind of event per sound** (`packages/types/src/sound-effects.ts`): Messages, Calendar and meetings, New work,
  Completed, Wins, Approvals, Rejections and losses, Reminders, Warnings, Campaigns, Work status, Check-in and breaks,
  Announcements, Everything else. Each has its own default sound.
- **Notifications**: `soundEventOf(type)` maps a notification type to its kind by ordered patterns (exact types, then
  `*` patterns, then keyword fallbacks such as `*fail*` or `*remind*`). When several arrive together, one sound plays:
  the most important kind (`SOUND_EVENT_PRIORITY`). An urgent or action-required notification no rule knows sounds as
  a Warning. The existing main switch, main volume and muted categories still apply first.
- **The person's own finished actions**: `OWN_ACTION_SOUNDS` lists API routes (and, where one route does several
  things, a test on the body, e.g. `status: 'DONE'`). The browser's `api()` helper checks each successful change and
  plays the matching sound: completing a task or follow-up, marking a company won, approving or rejecting, blocking
  calendar time, submitting a work status, launching a campaign, checking in or out, posting an announcement.
- **Team and client chat** play the Messages sound with the person's choice; the device-only chat switch stays.
- **Preferences** (`NotificationPreference.soundChoices` JSON, `ownActionSounds`): for each kind, a sound (or none)
  and a volume relative to the main volume, plus a switch for own-action sounds (on by default). Both fields are
  optional in the schema, so older phone apps that save without them keep what is stored, and a partial
  `soundChoices` merges into what is stored.
- **Browser autoplay**: nothing plays when SampForce opens. A sound that the browser blocks waits for the next click or
  key press, within a minute, then is dropped. Sounds closer than 0.9 s merge into one.
- **Tests** read `globalThis.__sfSounds` (what played, at which level, from where), since headless browsers have no
  speakers.

## How a new module plugs in

1. **Its notifications**: send them with a dotted type (`module.event`). If the keyword fallbacks don't already give
   the right kind, add the type or a `module.*` pattern to the right rule in `SOUND_EVENT_RULES`, above any broader
   rule that would match first. Add a case to `packages/types/src/sound-effects.test.ts`.
2. **Its "done" actions**: add a row to `OWN_ACTION_SOUNDS` with the method, the API path (`*` = one segment) and a
   `what` sentence starting "You ...". Add its translation to `apps/web/src/lib/i18n/phrases/sound-effects.ts`
   (the i18n test fails until you do) and a case to the test.
3. **A new kind of event**: add it to `SOUND_EVENTS` and `SOUND_EVENT_INFO` with a label, examples and a default sound
   no other kind uses, and to `SOUND_EVENT_PRIORITY`; preferences, the settings screen and tests follow the list.
4. **A new sound**: add it to `WEB_SOUNDS` in `make-sounds.mjs`, run the script, and add it to `SOUND_EFFECTS` and
   `SOUND_EFFECT_LABELS`.

Already mapped for modules in open PRs: Client Workspace (`client_workspace.message/comment/meeting/busy_*`,
`calendar.*`, calendar blocks), WorkPulse (`workpulse.*`, report submit and review), Email campaigns (`campaign.*`,
launch). The Meetings rebuild should add its "book a meeting" route to `OWN_ACTION_SOUNDS` when it lands.

## Not done

- The phone app keeps its own Super-Workspace-controlled categories (ADR 0122); it does not use these per-person
  choices yet.
- The Console keeps its optional success/alert/error tones (ADR 0074).
- Achievement celebration chimes (ADR 0090) keep their own opt-in switch.
