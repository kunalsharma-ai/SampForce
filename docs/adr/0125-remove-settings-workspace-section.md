# ADR 0125: Remove the Workspace section from Settings

Date: 2026-12-09. Status: accepted.

## Context

Settings opened with a "Workspace" section: workspace name, brand colour, default currency, time zone and locale; the
AI sales profile; Appearance & motion; Language & region; and your time zone and calling hours. Kunal asked to remove it
completely.

## Decision

- The section is gone from `/app/settings`. Settings now has eight link sections. Close company (owner, Super
  Workspace) stays on Settings as its own card at the bottom.
- Workspace name, brand colour, default currency, time zone and locale forms are removed. The stored values are not
  touched and keep applying; the API routes stay.
- Appearance & motion card removed: Theme Studio (`/app/settings/appearance`, linked from the top bar, the theme
  switcher and the command palette) already sets mode, motion and density.
- Kept and moved (Kunal chose "move them"): Language & region and calling hours go to My profile (`/app/profile`,
  section `#preferences`); the AI sales profile goes to My Organization > Profile (`#sales-profile`). The email
  assistant's "Add them" link points there.
- Help topics `settings.workspace` and `settings.appearance` removed.

## Consequences

Nothing stored changes. People who looked for language or calling hours in Settings find them on My profile.
