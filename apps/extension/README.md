# SampForce lead capture (browser extension)

Chrome and Edge extension (Manifest V3) that finds email addresses on the page you are reading and saves the people as
leads in your SampForce workspace, and finds prospects at the company on screen through the workspace's Apollo.io key
(Mock Mode sample people without one). On LinkedIn (a company's People tab, people search or one profile) it lists
the people on the page; you tick the ones you want and add them as employees of a company, with their email built
from the company's email pattern and checked ([ADR 0120](../../docs/adr/0120-linkedin-people-from-the-extension.md)).
With target roles (Director, Founder, Healthcare, Business Development...), only the people whose designation or
headline matches are listed and ticked, the rest are skipped, and matches can be added automatically
([ADR 0121](../../docs/adr/0121-linkedin-target-roles.md)).
Design and security: [ADR 0015](../../docs/adr/0015-browser-extension.md) and
[ADR 0030](../../docs/adr/0030-prospect-lists-and-discovery.md).

## Build

```bash
pnpm --filter @dealflow/extension build   # dist/ and sampforce-extension-<version>.zip
```

## Install (until it is in the Chrome Web Store)

1. Open `chrome://extensions` (or `edge://extensions`) and turn on Developer mode.
2. Choose **Load unpacked** and pick `apps/extension/dist`.
3. Click the SampForce icon in the toolbar, enter your SampForce address and sign in with your SampForce email and
   password (and your two-step code if you use one).
4. Workspaces that require single sign-on: in SampForce, go to Integrations → Browser extension, create a connection
   code, and paste it under "Or use a connection code".

## Store listing

`store/LISTING.md` has the Chrome Web Store and Edge Add-ons text, permission reasons and privacy answers;
`store/` also holds the screenshots and promo tile. The privacy page is `/extension-privacy` on the SampForce site.

## Tests

- `pnpm --filter @dealflow/extension test`: the page reader (address and name detection) and the LinkedIn reader's rules.
- `apps/web/e2e/extension-linkedin.spec.ts`: the LinkedIn reader on stand-in LinkedIn pages (`e2e/fixtures/linkedin`),
  ticking people, building and checking emails, and adding them to a company.
- `apps/api/test/extension-linkedin.e2e.test.ts`: company suggestions, email building, duplicates, checks and roles.
- `apps/api/test/linkedin-targets.e2e.test.ts` and `packages/types/src/linkedin-targets.test.ts`: target roles and
  the word matching.
- `apps/web/e2e/extension.spec.ts`: loads the extension into Chromium against a stand-in company site and the real
  API: connect, scan, save, duplicate handling, automatic capture and disconnect, and password sign-in with prospect
  discovery and import in Mock Mode.
- `apps/api/test/extension-prospects.e2e.test.ts`: sign-in (password, second factor, SSO-required), discovery, import
  to lists and the CRM, roles, and the Apollo stand-in.
