# Master Data lists from the panel profile apps

`build-profile-lists.mjs` turns the option files of SampLedge's own panel profile apps (supplied by Kunal on
2026-12-09: My Frequent Rewards profile v4.1, Turn2Opinion v6, My Health Opinions patient/caregiver/HCP dashboards) into
SampForce data (ADR 0128). The apps share one set of lists; My Frequent Rewards has the full set, and My Health Opinions
adds a few hundred job titles.

| Output | What it holds |
| --- | --- |
| `apps/api/assets/master-data/profile-lists.json.gz` | 62 industries (sectors) with their departments; 58 departments with 8,158 job titles. Seeded into each workspace's Master Data (industries, departments, designations), merged with the ready-made lists in `packages/types/src/master-data-seed.ts`. |
| `apps/api/assets/geo/extra-places.json.gz` | 1,518 states and 25,104 cities that the shipped geo data (`scripts/geo`) does not have. The geo API lists them after the shipped places. |

Tidying: spacing, obvious typos ("Bevarage", "Fertilizerrs"), doubled words ("Risk & Risk & Security"), duplicates
ignoring case and accents. Fifteen "departments" that are a person's status (Veteran, Active Duty, Spouse - Veteran...)
are kept but turned off. Sectors that are a ready-made industry under another name are folded into it ("Mining Sector"
= "Mining", "I.T Sector" = "Information Technology").

Re-run with the unpacked apps (data only; nothing from them is run):

```
node scripts/master-data/build-profile-lists.mjs <mfr-profile>/public/data/o <mho-patient-dashboard-section>/public/data
```
