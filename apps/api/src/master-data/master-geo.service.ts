import { Injectable, NotFoundException } from '@nestjs/common';
import type { TenantTx } from '@dealflow/database';
import { countryProfile, GEO_COUNTRIES, geoCountry, type GeoBrowseQuery, type GeoCityRow, type GeoCountryRow, type GeoPage, type GeoStateRow, masterKey, masterScope } from '@dealflow/types';
import type { AuthContext } from '../common/auth-context';
import { PrismaService } from '../common/prisma.service';
import { foldPlace, GeoService } from '../geo/geo.service';

const notDeleted = { $or: [{ deleted_at: null }, { deleted_at: { $exists: false } }] };

const matches = (q: string | undefined) => {
  const n = q ? foldPlace(q.trim()) : '';
  return (...texts: (string | null | undefined)[]) => !n || texts.some((t) => t && foldPlace(t).includes(n));
};

/**
 * Master Data > Geography (ADR 0151): every country (with ISO codes, dialling code, currency and flag), its states and
 * its cities, from the open data bundled with SampForce (scripts/geo, ADR 0060), joined with the places the workspace
 * added and with how many companies and contacts are in each. Nothing is fetched from outside at run time.
 */
@Injectable()
export class MasterGeoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly geo: GeoService,
  ) {}

  private async usage(tx: TenantTx, group: object, match: object = {}): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    for (const model of [tx.company, tx.contact] as unknown as { aggregateRaw(a: { pipeline: object[]; options?: object }): Promise<unknown> }[]) {
      const rows = (await model.aggregateRaw({ pipeline: [{ $match: { ...notDeleted, ...match } }, { $group: { _id: group, n: { $sum: 1 } } }], options: { maxTimeMS: 8000 } })) as { _id: unknown; n: number }[];
      for (const r of rows) {
        const k = typeof r._id === 'string' ? r._id : '';
        if (k) out.set(k, (out.get(k) ?? 0) + r.n);
      }
    }
    return out;
  }

  countries(auth: AuthContext, q: GeoBrowseQuery): Promise<GeoPage<GeoCountryRow>> {
    return this.prisma.run(auth, async (tx) => {
      const counts = this.geo.countryCounts();
      const usage = await this.usage(tx, { $toUpper: '$country' }, { country: { $type: 'string' } });
      const custom = await tx.masterValue.findMany({ where: { tenantId: auth.tenantId, kind: 'COUNTRY' } });
      const added = await tx.masterValue.groupBy({ by: ['countryCode', 'kind'], where: { tenantId: auth.tenantId, kind: { in: ['STATE', 'CITY'] } }, _count: { _all: true } });
      const extra = (cc: string, kind: string) => added.find((a) => a.countryCode === cc && a.kind === kind)?._count._all ?? 0;
      const ok = matches(q.q);
      const rows: GeoCountryRow[] = [];
      for (const c of GEO_COUNTRIES) {
        const p = countryProfile(c.code);
        if (!ok(c.name, c.code, p?.alpha3, c.dialCode)) continue;
        const n = counts.get(c.code);
        rows.push({ code: c.code, name: c.name, alpha3: p?.alpha3 || null, dialCode: c.dialCode ? `+${c.dialCode.replace(/^\+/, '')}` : '', currency: c.currency, region: p?.subregion || null, states: (n?.regions ?? 0) + extra(c.code, 'STATE'), cities: (n?.cities ?? 0) + extra(c.code, 'CITY'), usage: usage.get(c.code) ?? 0, custom: false, id: null, active: true });
      }
      for (const c of custom) {
        const code = (c.code ?? '').toUpperCase();
        if (!ok(c.name, code)) continue;
        rows.push({ code, name: c.name, alpha3: null, dialCode: '', currency: '', region: null, states: extra(code, 'STATE'), cities: extra(code, 'CITY'), usage: usage.get(code) ?? 0, custom: true, id: c.id, active: c.active });
      }
      rows.sort((a, b) => b.usage - a.usage || a.name.localeCompare(b.name));
      return { rows: rows.slice(q.offset, q.offset + q.limit), total: rows.length, summary: { shipped: GEO_COUNTRIES.length, added: custom.length } };
    });
  }

  private checkCountry(code: string | undefined): string {
    const cc = (code ?? '').trim().toUpperCase();
    if (!cc) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Choose a country.' });
    return cc;
  }

  states(auth: AuthContext, q: GeoBrowseQuery): Promise<GeoPage<GeoStateRow>> {
    const cc = this.checkCountry(q.country);
    return this.prisma.run(auth, async (tx) => {
      const shipped = geoCountry(cc) ? this.geo.regions(cc) : [];
      const cityRows = geoCountry(cc) ? this.geo.cityRows(cc) : [];
      const perRegion = new Map<string, number>();
      for (const [, r] of cityRows) perRegion.set(r, (perRegion.get(r) ?? 0) + 1);
      const custom = await tx.masterValue.findMany({ where: { tenantId: auth.tenantId, kind: { in: ['STATE', 'CITY'] }, countryCode: cc } });
      const usage = await this.usage(tx, { $toLower: '$state' }, { country: { $in: [cc, cc.toLowerCase()] }, state: { $type: 'string' } });
      const used = (name: string, code: string | null) => (usage.get(name.toLowerCase()) ?? 0) + (code && code.toLowerCase() !== name.toLowerCase() ? (usage.get(code.toLowerCase()) ?? 0) : 0);
      const addedCities = (name: string, code: string | null) => custom.filter((c) => c.kind === 'CITY' && (c.scope === masterScope('CITY', cc, name) || (code && c.scope === masterScope('CITY', cc, code)))).length;
      const ok = matches(q.q);
      const rows: GeoStateRow[] = [];
      for (const r of shipped) {
        if (!ok(r.name, r.code)) continue;
        rows.push({ code: r.code, name: r.name, type: r.type || null, cities: (perRegion.get(r.code) ?? 0) + addedCities(r.name, r.code), usage: used(r.name, r.code), custom: false, id: null, active: true });
      }
      for (const c of custom.filter((x) => x.kind === 'STATE')) {
        if (!ok(c.name, c.code)) continue;
        rows.push({ code: c.code, name: c.name, type: null, cities: addedCities(c.name, c.code), usage: used(c.name, c.code), custom: true, id: c.id, active: c.active });
      }
      rows.sort((a, b) => b.usage - a.usage || a.name.localeCompare(b.name));
      return { rows: rows.slice(q.offset, q.offset + q.limit), total: rows.length, summary: { shipped: shipped.length, added: custom.filter((x) => x.kind === 'STATE').length } };
    });
  }

  cities(auth: AuthContext, q: GeoBrowseQuery): Promise<GeoPage<GeoCityRow>> {
    const cc = this.checkCountry(q.country);
    return this.prisma.run(auth, async (tx) => {
      const regions = geoCountry(cc) ? this.geo.regions(cc) : [];
      const regionName = new Map(regions.map((r) => [r.code, r.name]));
      // A state is chosen by its code (shipped) or name (added); both are accepted.
      const state = q.state?.trim() || null;
      const stateCode = state ? (regions.find((r) => r.code === state || masterKey(r.name) === masterKey(state))?.code ?? null) : null;
      const custom = await tx.masterValue.findMany({ where: { tenantId: auth.tenantId, kind: 'CITY', countryCode: cc } });
      const usage = await this.usage(tx, { $toLower: '$city' }, { country: { $in: [cc, cc.toLowerCase()] }, city: { $type: 'string' } });
      const ok = matches(q.q);
      const rows: GeoCityRow[] = [];
      for (const c of custom) {
        const inState = !state || [state, stateCode, regionName.get(stateCode ?? '')].some((s) => s && c.scope === masterScope('CITY', cc, s));
        if (!inState || !ok(c.name)) continue;
        rows.push({ name: c.name, region: c.regionCode, regionName: regionName.get(c.regionCode ?? '') ?? c.regionCode, usage: usage.get(c.name.toLowerCase()) ?? 0, custom: true, id: c.id, active: c.active });
      }
      const shipped = geoCountry(cc) ? this.geo.cityRows(cc) : [];
      let shippedInScope = 0;
      for (const [name, region] of shipped) {
        if (state && region !== stateCode) continue;
        shippedInScope++;
        if (!ok(name)) continue;
        rows.push({ name, region: region || null, regionName: regionName.get(region) ?? null, usage: usage.get(name.toLowerCase()) ?? 0, custom: false, id: null, active: true });
      }
      // Places in use first, then the shipped order (largest first).
      const ordered = [...rows.filter((r) => r.usage > 0).sort((a, b) => b.usage - a.usage), ...rows.filter((r) => r.usage === 0)];
      return { rows: ordered.slice(q.offset, q.offset + q.limit), total: ordered.length, summary: { shipped: shippedInScope, added: custom.length } };
    });
  }
}
