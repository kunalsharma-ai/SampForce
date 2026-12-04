import { describe, expect, it } from 'vitest';
import { defaultMobileConfig, normalizeMobileConfig, resolveMobileConfig } from './mobile-config';
import { changeOf, defaultInsights, mobileInsightsQuerySchema, mobileInsightsSchema, normalizeInsights, targetPace } from './mobile-insights';
import { FEATURE_KEYS } from './features';
import { PERMISSIONS } from './permissions';

describe('role dashboards (ADR 0123)', () => {
  it('has defaults that pass the schema, with each level kept to the sections it suits', () => {
    expect(mobileInsightsSchema.safeParse(defaultInsights()).success).toBe(true);
    const n = normalizeInsights({ ...defaultInsights(), EXECUTIVE: { ...defaultInsights().EXECUTIVE, sections: ['managers', 'kpis', 'kpis', 'queue'] } });
    expect(n.EXECUTIVE.sections).toEqual(['kpis', 'queue']);
    expect(mobileInsightsSchema.safeParse({ ...defaultInsights(), SUPER: { ...defaultInsights().SUPER, refreshSeconds: 7 } }).success).toBe(false);
  });

  it('gives the phone its level’s settings only while the performance card is on its home screen', () => {
    const who = { features: [...FEATURE_KEYS], permissions: [...PERMISSIONS] };
    const c = defaultMobileConfig();
    expect(resolveMobileConfig(c, { level: 'MANAGER', ...who }).insights?.defaultPeriod).toBe('7d');
    c.dashboard.MANAGER = c.dashboard.MANAGER.filter((d) => d.card !== 'role_dashboard');
    expect(resolveMobileConfig(normalizeMobileConfig(c), { level: 'MANAGER', ...who }).insights).toBeNull();
  });

  it('judges targets against the time gone by', () => {
    expect(targetPace(100, 0.2)).toBe('achieved');
    expect(targetPace(60, 0.5)).toBe('on_track');
    expect(targetPace(40, 0.5)).toBe('attention');
    expect(targetPace(20, 0.5)).toBe('behind');
  });

  it('compares with the previous period honestly', () => {
    expect(changeOf(15, 10)).toBe(50);
    expect(changeOf(5, 10)).toBe(-50);
    expect(changeOf(3, 0)).toBeNull();
    expect(changeOf(0, 0)).toBe(0);
    expect(changeOf(4, null)).toBeNull();
  });

  it('asks for both dates of a custom period, up to a year', () => {
    expect(mobileInsightsQuerySchema.safeParse({ period: 'custom' }).success).toBe(false);
    expect(mobileInsightsQuerySchema.safeParse({ period: 'custom', from: '2026-01-01', to: '2026-02-01' }).success).toBe(true);
    expect(mobileInsightsQuerySchema.safeParse({ period: 'custom', from: '2024-01-01', to: '2026-02-01' }).success).toBe(false);
    expect(mobileInsightsQuerySchema.parse({ period: 'today', tz: '330' }).tz).toBe(330);
  });
});
