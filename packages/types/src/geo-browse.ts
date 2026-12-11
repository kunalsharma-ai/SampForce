import { z } from 'zod';

/*
 * Master Data > Geography (ADR 0151): the countries, states and cities shipped with SampForce (scripts/geo), shown
 * in full and joined with the places a workspace added itself. Read-only for the shipped ones; added ones can be
 * edited, turned off and deleted like any other list value.
 */

export interface GeoCountryRow {
  code: string;
  name: string;
  alpha3: string | null;
  dialCode: string;
  currency: string;
  region: string | null;
  states: number;
  cities: number;
  /** Companies and contacts in the country. */
  usage: number;
  /** Added by the workspace (no ISO code of its own). */
  custom: boolean;
  id: string | null;
  active: boolean;
}

export interface GeoStateRow {
  code: string | null;
  name: string;
  type: string | null;
  cities: number;
  usage: number;
  custom: boolean;
  id: string | null;
  active: boolean;
}

export interface GeoCityRow {
  name: string;
  /** The state's code (shipped) or name (added). */
  region: string | null;
  regionName: string | null;
  usage: number;
  custom: boolean;
  id: string | null;
  active: boolean;
}

export interface GeoPage<T> {
  rows: T[];
  total: number;
  /** Totals shown in the header: shipped + added. */
  summary: { shipped: number; added: number };
}

export const geoBrowseQuerySchema = z.object({
  q: z.string().trim().max(80).optional(),
  country: z.string().trim().max(12).optional(),
  state: z.string().trim().max(160).optional(),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});
export type GeoBrowseQuery = z.infer<typeof geoBrowseQuerySchema>;
