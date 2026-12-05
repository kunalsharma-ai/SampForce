'use client';

import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@dealflow/ui';
import {
  INSIGHT_KPI_DEFS,
  INSIGHT_KPIS,
  INSIGHT_PERIOD_LABELS,
  INSIGHT_PERIODS,
  INSIGHT_REFRESH_SECONDS,
  INSIGHT_SECTION_DEFS,
  INSIGHT_SECTIONS,
  type InsightKpi,
  type InsightSection,
  MOBILE_LEVELS,
  type MobileAppConfig,
  type MobileWorkspaceLevel,
} from '@dealflow/types';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { useState } from 'react';
import { Field } from '@/components/revenue/tabs';
import { useT } from '@/lib/i18n';
import { MOBILE_LEVEL_LABEL } from '@/lib/mobile';

type EditProps = { draft: MobileAppConfig; edit: (fn: (c: MobileAppConfig) => void) => void };

const selectClass = 'h-control w-full rounded-md border border-input bg-surface px-3 text-sm';

/** Moves an item of a list one place up (-1) or down (+1). */
function move<T>(list: T[], i: number, by: -1 | 1): T[] {
  const j = i + by;
  if (j < 0 || j >= list.length) return list;
  const out = [...list];
  [out[i], out[j]] = [out[j]!, out[i]!];
  return out;
}

/**
 * Role dashboards (ADR 0123): what the Super Workspace, managers and executives see on the phone's performance
 * dashboard: which sections and figures, in what order, the period it opens on, charts, and how often it refreshes.
 * The server works out only what is switched on, and always within the person's own scope.
 */
export function InsightsStep({ draft, edit }: EditProps) {
  const t = useT();
  const [level, setLevel] = useState<MobileWorkspaceLevel>('SUPER');
  const s = draft.insights[level];
  const onHome = draft.dashboard[level].some((c) => c.card === 'role_dashboard');
  const set = (fn: (x: MobileAppConfig['insights'][MobileWorkspaceLevel]) => void) => edit((c) => fn(c.insights[level]));
  const available = INSIGHT_SECTIONS.filter((x) => INSIGHT_SECTION_DEFS[x].levels.includes(level));
  const toggleSection = (x: InsightSection, on: boolean) => set((v) => void (v.sections = on ? [...v.sections, x] : v.sections.filter((y) => y !== x)));
  const toggleKpi = (k: InsightKpi, on: boolean) => set((v) => void (v.kpis = on ? [...v.kpis, k] : v.kpis.filter((y) => y !== k)));
  const refreshLabel = (n: number) => (n === 0 ? t('Only when pulled down') : n < 60 ? t('Every {n} seconds', { n }) : t('Every {n} minutes', { n: n / 60 }));

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>{t('Role dashboards')}</CardTitle>
          <CardDescription>{t('The Super Workspace sees the whole organisation, a manager their team, an executive themself. The server decides who is in scope; these settings choose what shows.')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field id="mi-level" label={t('Workspace level')}>
              <select id="mi-level" className={selectClass} value={level} onChange={(e) => setLevel(e.target.value as MobileWorkspaceLevel)}>
                {MOBILE_LEVELS.map((l) => (
                  <option key={l} value={l}>
                    {t.maybe(MOBILE_LEVEL_LABEL[l])}
                  </option>
                ))}
              </select>
            </Field>
            <Field id="mi-period" label={t('Opens on')}>
              <select id="mi-period" className={selectClass} value={s.defaultPeriod} onChange={(e) => set((v) => void (v.defaultPeriod = e.target.value as typeof v.defaultPeriod))}>
                {INSIGHT_PERIODS.filter((p) => p !== 'custom').map((p) => (
                  <option key={p} value={p}>
                    {t.maybe(INSIGHT_PERIOD_LABELS[p])}
                  </option>
                ))}
              </select>
            </Field>
            <Field id="mi-refresh" label={t('Refresh')}>
              <select id="mi-refresh" className={selectClass} value={s.refreshSeconds} onChange={(e) => set((v) => void (v.refreshSeconds = Number(e.target.value)))}>
                {INSIGHT_REFRESH_SECONDS.map((n) => (
                  <option key={n} value={n}>
                    {refreshLabel(n)}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-primary" checked={s.charts} onChange={(e) => set((v) => void (v.charts = e.target.checked))} />
            <span>{t('Show charts')}</span>
          </label>
          {!onHome ? (
            <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm">
              <span>{t('The performance dashboard is not on this level’s home screen, so nobody at this level sees it.')}</span>
              <Button type="button" size="sm" variant="outline" onClick={() => edit((c) => void (c.dashboard[level] = [{ card: 'role_dashboard', showChart: true }, ...c.dashboard[level]]))}>
                {t('Add it to the home screen')}
              </Button>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('Sections')}</CardTitle>
          <CardDescription>{t('Tick what this level sees, and put it in order. Sections for other levels are not offered.')}</CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="space-y-2" aria-label={t('Sections')}>
            {[...s.sections, ...available.filter((x) => !s.sections.includes(x))].map((x) => {
              const on = s.sections.includes(x);
              const i = s.sections.indexOf(x);
              return (
                <li key={x} className={`flex flex-wrap items-center gap-3 rounded-md border p-3 ${on ? 'border-primary/40 bg-primary/5' : 'border-border'}`}>
                  <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2 text-sm">
                    <input type="checkbox" className="mt-0.5 size-4 accent-primary" checked={on} onChange={(e) => toggleSection(x, e.target.checked)} />
                    <span className="min-w-0">
                      <span className="block font-medium">{t.maybe(INSIGHT_SECTION_DEFS[x].label)}</span>
                      <span className="block text-muted-foreground">{t.maybe(INSIGHT_SECTION_DEFS[x].description)}</span>
                    </span>
                  </label>
                  {on ? (
                    <span className="flex gap-1">
                      <Button type="button" size="sm" variant="ghost" aria-label={t('Move {name} up', { name: t.maybe(INSIGHT_SECTION_DEFS[x].label) })} disabled={i === 0} onClick={() => set((v) => void (v.sections = move(v.sections, i, -1)))}>
                        <ArrowUp className="size-4" aria-hidden />
                      </Button>
                      <Button type="button" size="sm" variant="ghost" aria-label={t('Move {name} down', { name: t.maybe(INSIGHT_SECTION_DEFS[x].label) })} disabled={i === s.sections.length - 1} onClick={() => set((v) => void (v.sections = move(v.sections, i, 1)))}>
                        <ArrowDown className="size-4" aria-hidden />
                      </Button>
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('Key figures')}</CardTitle>
          <CardDescription>{t('Each figure is counted once from the records and compared with the period before. Email opens never count as replies.')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <ol className="space-y-2" aria-label={t('Chosen figures')}>
            {s.kpis.map((k, i) => (
              <li key={k} className="flex flex-wrap items-center gap-2 rounded-md border border-border p-2 text-sm">
                <span className="w-6 text-center font-semibold text-muted-foreground">{i + 1}</span>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{t.maybe(INSIGHT_KPI_DEFS[k].label)}</span>
                  <span className="block text-xs text-muted-foreground">{t.maybe(INSIGHT_KPI_DEFS[k].hint)}</span>
                </span>
                <Button type="button" size="sm" variant="ghost" aria-label={t('Move {name} up', { name: t.maybe(INSIGHT_KPI_DEFS[k].label) })} disabled={i === 0} onClick={() => set((v) => void (v.kpis = move(v.kpis, i, -1)))}>
                  <ArrowUp className="size-4" aria-hidden />
                </Button>
                <Button type="button" size="sm" variant="ghost" aria-label={t('Move {name} down', { name: t.maybe(INSIGHT_KPI_DEFS[k].label) })} disabled={i === s.kpis.length - 1} onClick={() => set((v) => void (v.kpis = move(v.kpis, i, 1)))}>
                  <ArrowDown className="size-4" aria-hidden />
                </Button>
                <Button type="button" size="sm" variant="outline" disabled={s.kpis.length <= 1} onClick={() => toggleKpi(k, false)}>
                  {t('Remove')}
                </Button>
              </li>
            ))}
          </ol>
          {INSIGHT_KPIS.some((k) => !s.kpis.includes(k)) ? (
            <div className="flex flex-wrap gap-2">
              {INSIGHT_KPIS.filter((k) => !s.kpis.includes(k)).map((k) => (
                <Button key={k} type="button" size="sm" variant="outline" onClick={() => toggleKpi(k, true)}>
                  + {t.maybe(INSIGHT_KPI_DEFS[k].label)}
                </Button>
              ))}
            </div>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
