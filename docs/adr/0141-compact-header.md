# ADR 0141: Compact workspace header with daylight, colour themes and the working status

Status: accepted (2026-12-09)

## Context

Kunal found the workspace header too tall and too long. He asked for a smaller, eye-catching header that shows the
time of day ("daylight effect"), offers the colour themes and light/dark mode right there, and shows the working
status attractively, next to everything the header already held (search, WorkPulse reminder, bell, chat, account).

## Decision

- One 56 px row (was 64 px). The search box is narrower (max 28 rem, 36 px tall) and the Ctrl K hint shows from
  1280 px. The page block is 176 px on tablets and laptops, 240 px from 1280 px.
- **Daylight.** A small sky badge beside the page name (rising sun, midday sun with a cloud, sunset, moon and stars),
  named "Good morning" / "Good afternoon" / "Good evening" / "Working late" for screen readers, and a soft wash in the
  same colours behind the left of the row. The part of the day is read after mount and once a minute, so a
  server-rendered page never keeps the server's hour. The wash is a `::before` layer with `pointer-events: none`, so
  no control can sit under it (the PR #160 rule for the welcome banner sky).
- **Multicolour edge.** A 2 px line along the bottom in the theme's primary, secondary, accent and chart colours, so
  it changes with every theme.
- **Colour theme picker.** A multicolour orb of the current theme opens Light / Dark / Automatic and every Theme
  Studio theme (ADR 0040) as a colour card; Custom Brand Studio appears only when it is the current theme. A choice
  goes through the same preferences store as Theme Studio, so it paints at once and is saved to the account. From
  1024 px; phones keep "Open Theme Studio" and the mode switch in the account menu.
- **Light/dark switch.** One round button with the sun and moon trading places, from 640 px.
- **Working status capsule.** The status pill is filled with the status colour (deep shades so white text keeps
  4.5:1), with a ring around the dot that fills as worked time reaches 8 hours, the check-in time, and the worked
  time from 1536 px. Check in keeps its word; Break, Resume and Check out are round icon buttons named by
  `aria-label` and tooltip.
- **WorkPulse pill** (ADR 0126) is the bell alone up to 1280 px, the deadline time to 1536 px, the full words above.
- **Motion stops.** Every new animation runs a few times and stops (idle CPU, PR #190), and none run with reduced
  motion or with Theme Studio motion set to minimal or off. The status dot's ping, which looped for ever, now runs
  three times.

## Consequences

- The account menu keeps "Switch to light/dark mode" and "Open Theme Studio" for phones.
- e2e/header-compact.spec.ts covers the height, the four daylight parts (with a ticking fake clock), check in, break
  and resume, the mode switch, choosing a theme and that it is saved, that nothing in the header loops for ever, axe on
  the header and the picker, and a clean layout at 1440, 1024 and 390 px in light and dark for two themes.
