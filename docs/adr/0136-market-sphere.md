# 0136: MarketSphere, industry and contact intelligence

Status: accepted (2026-12-09)

## Context

Kunal asked for a menu section showing every contact by industry, department and job title, drilled down card by
card (for example 50 industry cards, then Market Research > its departments > its job titles > its people). From any
level he wants to download the people (Excel, CSV, PDF), save them as a segment, and start an email campaign. The
lists must come from Master Data (ADR 0128), with no lists of their own. Sending stays in Campaigns (ADR 0132).

## Decision

- **Menu item "MarketSphere"** (`/app/market-sphere`) with 9 sections: Dashboard, Industry / Department / Job Title
  Explorer, Contact Directory, Saved Segments, Campaign Targeting, Market Intelligence Reports, Settings. Every route
  needs `contacts:read`; downloads also need `data:export`. Everyone sees only the contacts they may see
  (`contactScope`); contact details are hidden where `canSeeDetails` says so.
- **Classification on the fly, no stored copy.** `apps/api/src/market-sphere/market-index.ts` builds a per-user index:
  - industry = the industries of the contact's company (a company in two industries counts its people in both);
  - department = the contact's department when Master Data knows it (old names via aliases), else the department its
    designation belongs to;
  - job title = the master designation the typed title matches (exact, alias, contained), else the title as typed;
  - anything missing is "Unclassified" and listed in Settings so it can be fixed.
  The index is cached per tenant and user, keyed by a cheap signature (counts and latest `updatedAt` of contacts,
  companies, master values and suppressions) with a 10-minute ceiling. Filtering, sorting and paging run on the
  server.
- **Filter logic:** OR within a level, AND across levels. Shown on screen with "Clear all".
- **Campaign eligibility** (same rules Campaigns uses): no email, invalid or bounced, suppressed (lower-cased),
  opted out, same address twice within the selection. Campaigns also skips people already in another running
  campaign.
- **Campaign hand-off, no sender here.** MarketSphere writes `{contactIds, label, source:'marketsphere', segmentId?}`
  to `sessionStorage['sampforce.campaignAudience']` and opens `/app/campaigns?view=create&audience=marketsphere`
  (agreed with the campaigns work, PR #228). At most 5,000 ids.
- **Segments** (`MarketSegment`, `market_segments`): dynamic (keeps its filter) or static (keeps the contact ids),
  with open, edit, download, campaign, duplicate, refresh (static) and archive.
- **Exports**: xlsx (ExcelJS, with a Filter sheet), csv (with BOM), landscape PDF; chosen columns, eligible-only
  option, a 5-row preview; audited as `market_sphere.exported`.
- **Forms**: the contact form and the company employee form now pick Department from Master Data, and Designation /
  Job title from the designations of that department (typed search when none is chosen). A designation the list knows
  fills its department. Values stay free text, so nothing typed before is lost.
- **Look**: HUD-style hero, tilt-on-hover cards, bars that grow once. Nothing loops (idle CPU), and reduced motion
  turns the movement off.

## Consequences

- No migration: the index reads existing records. Large workspaces pay one build per user every 10 minutes at most.
- The campaign screen lives in PR #228. Until it merges, "Continue in Campaigns" lands on a page that is not there yet.
- Tests: `apps/api/test/market-sphere.e2e.test.ts`, `apps/api/src/market-sphere/market-index.test.ts`,
  `apps/web/e2e/market-sphere.spec.ts`.
