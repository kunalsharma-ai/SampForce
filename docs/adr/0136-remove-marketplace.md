# 0136: Remove the Marketplace menu section

Date: 2026-12-09. Status: accepted.

## Context

Kunal (2026-12-09): "Please remove this marketplace section in menu bar completely." The Marketplace was a placeholder
module (`status: 'planned'`, phase "After launch") that only showed a "Not available yet" roadmap page listing planned
capabilities (integration listings, templates, a developer SDK). It had no API, no plan feature, no Console setting and
no stored data of its own. It is unrelated to the MarketSphere module.

## Decision

- **Gone:** the `marketplace` entry in `MODULES` (so the sidebar, the command palette, Customise menu and the
  menu-sections grid no longer list it), `/app/marketplace` (now "not found"), its help topic `page.marketplace` and
  the `/app/marketplace` help mapping, its menu label and phrase translations, and its e2e checks.
- **Kept:** the generic roadmap page `app/app/[module]` for any future planned module. No module is planned today, so
  it serves nothing. `HIDDEN_GUIDES` stays, empty.
- Integration catalogue entries that mention "marketplace" (PureSpectrum, Lucid) and the "Online Marketplace" industry
  in Company Discovery are other things and stay.

## Stored data

The only place the Marketplace could be stored is each person's saved menu (`workspace_navigation`): a favourite pinned
to `/app/marketplace`, or the slug in their menu order or hidden list. Set-up step `removeMarketplaceFromNavigation`
takes those out (idempotent). Everything else in the saved menu stays.
