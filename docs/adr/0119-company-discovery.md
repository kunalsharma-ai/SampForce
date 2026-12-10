# ADR 0119: Company Discovery: fresh companies from free public sources

- Status: Accepted
- Date: 2026-12-04
- Requested by: Kunal: a section after Website Enquiry that finds companies not yet in the CRM, by his own industries,
  services, places and keywords, from free sources only (no paid tools, no AI), never at random, 20 at a time from a
  saved backlog, converted into Companies through the existing auto-fill, with daily limits he can raise to each free
  source's maximum.

## Context

Finding new companies to approach was manual: search the web, check the CRM by hand, type the company in. The CRM
already has a duplicate rule (company name key and website domain, `companyNameKey`, `d:<domain>` match keys) and a
company auto-fill (ADR 0076, 0079) that completes a company from its website once it exists. Auto-fill must not change.

Paid lead databases and AI search were ruled out by Kunal. Google's Custom Search JSON API is closed to new customers
and ends on 1 January 2027, so it can only be an extra for organisations that already hold a key.

## Decision

1. **Five free sources**, each behind the same plan of look-ups (`apps/api/src/company-discovery/sources.ts`):
   - **Wikidata** (search API with `haswbstatement:P856` for an official website, minus people and dissolved
     companies; head office, country, industry, founding year and staff from the item). Free, no key.
   - **SearXNG**, a self-hosted meta search engine answering in JSON. `deploy/` runs one next to SampForce
     (`SEARXNG_URL=http://searxng:8080`); an organisation may set its own address instead, which goes through the
     public-address guard. Free, no key.
   - **OpenStreetMap** (Overpass API) for offices and businesses tagged with a website in a chosen city or state.
   - **GLEIF** (Legal Entity Identifier registry) for registered companies in a chosen country. It has no websites, so
     it is used only when a profile does not require one.
   - **Google Programmable Search**, only with an existing key and search engine ID. It stops on 1 January 2027.
2. **Rules, not AI** (`match.ts`): a company is kept only when its own text contains a word of each chosen industry
   (each ready-made industry has its words), a chosen service, and an include keyword when given; no exclude word; its
   known country, state, city, size and founding year fit; it has a website when required. Directories, social
   networks, news and job sites, government sites and "top 10" list pages are never companies. Facts a source does not
   give never remove a company. Each card shows which of the person's words it matched.
3. **Never twice, never already in the CRM.** Every company found is kept per organisation with a unique key
   (`d:<registrable domain>`, else `n:<name key>`), so nothing is suggested again, to anyone, after being converted or
   marked Not relevant. Before saving, before showing and before converting, the CRM is checked by name key and
   website domain; a company someone added meanwhile moves to "Already in CRM" instead of becoming a duplicate.
4. **Ready-made lists cover every kind of business** (added 2026-12-04 at Kunal's ask): about 100 industries (A to
   Z, each with its own match words), about 300 services and segments in 11 areas, and a **Who they serve** filter of
   about 50 audiences and markets (B2B, B2C, SMEs, enterprises, patients, doctors, students, local, national, global
   and more, each with its words). When audiences are chosen, a company must mention one. Anything missing can be typed.
5. **Profiles are private** to the person who made them (`discovery_profiles`), up to 25 each. Filter options are
   ready-made lists plus each person's own (`discovery_options`): typed values are remembered; ready-made ones can be
   renamed (searched by the new name), hidden and restored. Regions expand to their countries.
6. **Backlog of 20 at a time.** A search runs until 40 new companies, 25 seconds, the daily limits or the end of the
   plan; its position is saved so the next search goes further. The screen shows the best 20 New companies; converting
   or dismissing one brings the next. The worker refills a profile whose backlog is below 20 (within the limits) and
   looks again 6 hours later when it is full. `DISCOVERY_AUTO_REFILL=false` turns that off.
7. **Convert** creates the company with `CompaniesService.createIn` (name, website, country, city, industry, size,
   founding year, a note naming the source), which queues the logo look-up and auto-fill exactly as a company typed in
   by hand. Auto-fill is not changed.
8. **Daily limits per organisation** (`discovery_settings`, `discovery_usage`): new companies a day per person
   (20 to 2000, default 100) and look-ups a day per source up to each free source's maximum (Wikidata 2000, GLEIF 2000,
   OpenStreetMap 300, SearXNG 1000, Google 100). Everyone sees today's usage; only the Super Workspace's integration
   admins (`integrations:manage`) change limits, the SearXNG address and the Google key (sealed like other keys).
9. **Plan feature** `company_discovery` (catalogue version 7), on for every plan; permission `companies:read` to see,
   `companies:write` to search, convert and dismiss.

## Consequences

- Results depend on public data: Wikidata and OpenStreetMap cover large and well-known companies best; web search
  finds smaller ones. A profile can run out ("every search these filters allow has been run") until its filters change.
- SearXNG asks public search engines, which may slow or block it when used heavily; the daily limit keeps use modest.
- Tests use a local stand-in for every source (`apps/api/test/fixtures/discovery-fixture.ts`,
  `DISCOVERY_FIXTURE_URL`, refused in production). The real services have not been called from the test environment.

## Amendment (2026-12-08): profiles that found nothing

A live server found 0 companies for "Market Research" + "Quantitative Research, Online Surveys" in the UK and US, with
hundreds of Wikidata look-ups, and said every search had been run. Causes and fixes:

- **Registers were asked about services and held to them.** Wikidata was searched for "Quantitative Research" and
  "Online Surveys" only (the industry was just context for web search), and every hit then had to name a service in
  its one-line description ("British market research company" never does). Now Wikidata, GLEIF and OpenStreetMap are
  asked about the industries and their common phrasings first ("market research", "marketing research", "consumer
  research", "research agency"), then the services; and for these register sources a missing service or audience no
  longer removes a company whose industry matched (like a size the source does not give). Web search is unchanged:
  pages describe services, so a service must match there.
- **OpenStreetMap never ran for countries.** A country is too large for Overpass, so a profile with only countries
  now asks the map about the country's five main cities (`DISCOVERY_CITIES`). A map step is left for the next search
  when less than 20 seconds of the search's time remain. GLEIF still runs only when the profile allows companies
  without a website (it holds none).
- **Wikidata's refusals looked like "nothing found".** Wikidata answers errors (busy search, maxlag, bad query) with
  status 200 and an `error` object; these are now shown as source errors.
- **"All searches run" was final.** Plans carry a version mark (`#plan-v2` in the cursor); profiles searched under
  the older plan are no longer shown as finished and start their searches again. The search report also says how many
  companies the sources returned that did not match the filters.
- **SearXNG Test used only the saved address.** Test now sends what is typed (SearXNG address, Google key and engine
  ID) without saving it. A typed address whose host is the server's own SearXNG (the host of `SEARXNG_URL`, or the
  deploy package's `searxng` service) may be on the private network; other private addresses stay refused.

## Amendment (2026-12-09): deleting profiles, and profiles that are done

- Each profile's header has **Delete** next to Edit, with a confirm dialog (it was only inside the Edit dialog before).
- A profile **removes itself** once its list of New companies is empty and at least one of its companies was
  converted (checked after Convert and Not relevant). It is soft-deleted like Delete profile: auto refill stops, its
  found companies stay marked so they are never suggested again, converted companies stay in Companies. The answer
  carries `profileRemoved: true` and the screen says so and moves to the next profile. A profile whose companies were
  all marked Not relevant, with none converted, stays.
