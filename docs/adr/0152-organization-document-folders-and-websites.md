# 0152. My Organization: document folders by country, bulk actions, and Websites & digital presence

Date: 2026-12-10. Status: accepted.

## Context

Kunal (2026-12-10) asked for two enhancements to My Organization (ADR 0100, redesigned in ADR 0134):

1. **Advanced document management**: unlimited categories and subcategories (with a description, rename, delete,
   reorder), many documents per category with identical names allowed, documents organised by category rather than
   one long list, country-wise collections (for example Panel books → B2B panel books → India, USA, UK…), multi-file
   drag-and-drop upload, search by name, category, country or keyword, filters and sorting, moving between categories,
   visibility per category, bulk download and bulk management, delete confirmation.
2. **Company websites & digital presence**: one profile per website or brand (name, address, logo, descriptions,
   category, tagline, features, USPs, audience, countries, business facts, Active/Inactive, display order) with its
   own social links (LinkedIn, Facebook, Instagram, YouTube, X, WhatsApp, Pinterest and custom platforms), shown as
   premium cards with a Visit button and expandable details.

Everything is per tenant and nothing is hard-coded: Frequent Research's five websites are data that Kunal enters.
Documents are also shown to clients in the Client Workspace (ADR 0134), so both features must work there.

## Decision

**Folders.** The existing `OrgDocumentCategory` collection becomes a folder tree rather than a new model, so every
existing document (its `category` = a built-in key or `custom:<id>`) keeps working with no migration.

- New fields: `parentKey`, `description`, `icon`, `sortOrder`, `byCountry`, `countries[]`, `visibility`,
  `clientVisible`, `hidden`, `updatedById/At`, and `builtinKey` (a row that only holds settings for a built-in
  category: its order, description or hidden flag). `labelKey` stays unique per tenant: the folded name for a top
  folder, `<parentKey>>name` inside a folder, so names only need to be unique among siblings.
- At most 6 levels and 2,000 folders per organisation (sanity limits). A move checks for cycles and depth.
- Deleting a folder deletes the folders inside it and moves every document in them to the parent folder (or Other).
  Built-in folders can be renamed in place, reordered and hidden, never deleted; hiding one moves its own documents to
  Other. Nothing is ever deleted with a folder.
- Folder access is the **strictest along the path**: a folder for Managers keeps everything inside it from
  Executives, and a folder not shown to clients keeps everything inside it from the Client Workspace. Each document
  still has its own visibility and client access on top.
- Two ready-made sets (`Panel books` with five subfolders that are country-wise with IN, US, GB, DE, FR, AE, SA, AU,
  SG, ID listed; and `Sales kit`) can be added in one click; adding again adds only what is missing.

**Country.** `OrgDocument.countryCode` (Master Data country codes, ADR 0128) is new. A country-wise folder groups its
documents under each country with its flag, lists the folder's own countries even when empty, and offers "Upload for
<country>". Search matches the country's name in the reader's language as well as the code.

**Bulk actions.** `POST /organization/documents/bulk` moves or changes up to 500 documents (country, client access,
status, visibility, add tags) and reports what it skipped and why (for example, Executives cannot approve for
clients). `POST /organization/documents/bulk-delete` needs the password (`@ConfirmPassword`).
`POST /organization/documents/archive` streams a ZIP (up to 200 files, 500 MB) with folder/country paths, numbered
duplicate names and a Links.txt for link documents; it is recorded as "Downloaded documents as a ZIP" and is on the
time log's QUIET list (ADR 0133) because it changes nothing.

**Upload.** The upload dialog takes many files (drop or choose); each becomes its own document with its own title and
country, uploaded one after another with progress. Identical titles are allowed.

**Websites.** New `OrgWebsite` model (logo stored with the record like showcase images, up to 2 MB, sniffed), with
`socials` and `facts` as JSON, `sortOrder`, `status` (ACTIVE/INACTIVE) and client access (Internal / all clients /
selected clients, like showcase items). Social links accept an address, an address without https://, a handle
(`@brand`) or, for WhatsApp, a phone number; each platform's links must be on that platform's own domain so a
Facebook field cannot hold an Instagram link. Custom platforms have their own name. At most 200 profiles.

**Section settings.** `OrgPresentationSettings` (one per tenant): the name and introduction of the Websites section
and of the Document library, the websites layout (showcase cards or compact list), and whether each appears in the
Client Workspace.

**Client Workspace.** Two new sections: `websites` ("Our websites & brands": active profiles shared with the client,
same card component as the team sees) and `library` ("Document library": the folders the organisation created, as
a folder browser with country groups). Documents in built-in folders stay in their existing sections (Legal,
Credentials, …). A website link a client opens is recorded like other link clicks.

## Consequences

- No data migration: existing categories and documents keep their keys and appear at the top level.
- `GET /organization/categories` now returns the folder tree (flat, in tree order, with document counts); the old
  shape's fields (`key`, `label`, `custom`, `documents`) are still there.
- Large libraries: the document list takes up to 5,000 rows per folder query; the tree is built in memory per request
  (folders are few). ZIPs are built in memory up to the limits above.
- Tests: `apps/api/test/org-library.e2e.test.ts` (folders, countries, bulk, permissions, client view, websites) and
  `apps/web/e2e/org-library.spec.ts` (the screens end to end, including the client's view, axe and layout checks).
