'use client';

import {
  DISCOVERY_DAILY_COMPANIES,
  DISCOVERY_SOURCE_DEFS,
  type DiscoverySettingsInput,
  type DiscoverySettingsView,
  type DiscoverySource,
  type DiscoverySourceTest,
} from '@dealflow/types';
import {
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
  Label,
  Skeleton,
} from '@dealflow/ui';
import { Activity, CheckCircle2, Gauge, Globe2, Loader2, PlugZap, XCircle } from 'lucide-react';
import * as React from 'react';
import { PasswordInput } from '@/components/forms/password-input';
import { useDiscoverySettings, useSettingsMutations } from '@/lib/company-discovery';
import { useT } from '@/lib/i18n';

/**
 * Daily limits, up to each free source's maximum, with today's usage; and the web search set-up. Everyone sees the
 * numbers; the Super Workspace's integration admins change them (ADR 0119).
 */
export function DiscoverySettingsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useT();
  const settings = useDiscoverySettings();
  // Kept here, not in the form: saving reloads the settings and remounts the form, which must still say Saved.
  const m = useSettingsMutations();
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) {
          m.save.reset();
          m.test.reset();
        }
        onOpenChange(o);
      }}
    >
      <DialogContent className="top-[5%] flex max-h-[90dvh] max-w-2xl flex-col overflow-hidden p-0">
        <div className="shrink-0 space-y-1 border-b border-border px-5 py-4 pe-12">
          <DialogTitle className="text-lg font-semibold">{t('Limits & sources')}</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            {t(
              'How many companies and searches a day, up to what each free source allows, and how web search is reached.',
            )}
          </DialogDescription>
        </div>
        {settings.isPending ? (
          <Skeleton className="m-5 h-64" />
        ) : settings.isError ? (
          <p className="p-5 text-sm text-critical">{settings.error.message}</p>
        ) : (
          open && (
            <SettingsForm
              key={settings.dataUpdatedAt}
              view={settings.data}
              m={m}
              onDone={() => {
                m.save.reset();
                m.test.reset();
                onOpenChange(false);
              }}
            />
          )
        )}
      </DialogContent>
    </Dialog>
  );
}

function SettingsForm({
  view,
  m,
  onDone,
}: {
  view: DiscoverySettingsView;
  m: ReturnType<typeof useSettingsMutations>;
  onDone: () => void;
}) {
  const t = useT();
  const can = view.canManage;
  const [perDay, setPerDay] = React.useState(view.companiesPerDay);
  const [limits, setLimits] = React.useState<Record<DiscoverySource, number>>(view.limits);
  const [searxng, setSearxng] = React.useState(view.searxngUrl ?? '');
  const [googleKey, setGoogleKey] = React.useState('');
  const [googleCx, setGoogleCx] = React.useState(view.googleCx ?? '');
  const [tests, setTests] = React.useState<Partial<Record<DiscoverySource, DiscoverySourceTest>>>(
    {},
  );
  const used = new Map(view.usage.sources.map((s) => [s.source, s]));

  const save = () => {
    const body: DiscoverySettingsInput = {
      companiesPerDay: perDay,
      limits,
      searxngUrl: searxng.trim() || null,
      googleCx: googleCx.trim() || null,
    };
    if (googleKey.trim()) body.googleApiKey = googleKey.trim();
    m.save.mutate(body);
  };
  const [checking, setChecking] = React.useState(false);
  // Asks every source that is set up for one small search, one after another, so a server that cannot reach the
  // internet (or one source that refuses) shows up in one click.
  const checkAll = async () => {
    setChecking(true);
    setTests({});
    try {
      for (const s of DISCOVERY_SOURCE_DEFS) {
        if (!used.get(s.key)?.ready && !(s.key === 'searxng' && searxng.trim())) continue;
        try {
          const r = await m.test.mutateAsync({ source: s.key, ...(s.key === 'searxng' ? { searxngUrl: searxng.trim() || null } : {}) });
          setTests((x) => ({ ...x, [s.key]: r }));
        } catch (e) {
          setTests((x) => ({ ...x, [s.key]: { source: s.key, ok: false, message: (e as Error).message, results: 0 } }));
        }
      }
    } finally {
      setChecking(false);
    }
  };
  // Tests what is typed in the form, saved or not.
  const test = (source: DiscoverySource) =>
    m.test.mutate(
      {
        source,
        ...(source === 'searxng' ? { searxngUrl: searxng.trim() || null } : {}),
        ...(source === 'google'
          ? { googleApiKey: googleKey.trim() || null, googleCx: googleCx.trim() || null }
          : {}),
      },
      { onSuccess: (r) => setTests((x) => ({ ...x, [source]: r })) },
    );

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-5">
        {!can && (
          <p className="rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">
            {t(
              'Only your organisation’s Super Workspace admin can change these. You can see today’s usage.',
            )}
          </p>
        )}

        <section className="space-y-3" aria-labelledby="cd-limit-title">
          <h3
            id="cd-limit-title"
            className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground"
          >
            <Gauge className="size-4" aria-hidden />
            {t('New companies a day, per person')}
          </h3>
          <div className="flex flex-wrap items-center gap-3">
            <Input
              type="number"
              inputMode="numeric"
              min={DISCOVERY_DAILY_COMPANIES.min}
              max={DISCOVERY_DAILY_COMPANIES.max}
              value={perDay}
              disabled={!can}
              onChange={(e) =>
                setPerDay(
                  Math.max(
                    DISCOVERY_DAILY_COMPANIES.min,
                    Math.min(
                      DISCOVERY_DAILY_COMPANIES.max,
                      Number(e.target.value) || DISCOVERY_DAILY_COMPANIES.min,
                    ),
                  ),
                )
              }
              aria-label={t('New companies a day, per person')}
              className="w-28 tabular-nums"
            />
            <div className="flex flex-wrap gap-1.5">
              {[20, 50, 100, 300, DISCOVERY_DAILY_COMPANIES.max].map((n) => (
                <button
                  key={n}
                  type="button"
                  disabled={!can}
                  onClick={() => setPerDay(n)}
                  className={cn(
                    'min-h-8 rounded-full border px-3 text-xs font-medium tabular-nums',
                    perDay === n
                      ? 'border-violet-500/60 bg-violet-500/10'
                      : 'border-border hover:bg-muted',
                  )}
                >
                  {n === DISCOVERY_DAILY_COMPANIES.max ? t('Maximum ({count})', { count: n }) : n}
                </button>
              ))}
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            {t(
              'You found {used} of {limit} today. The list still shows 20 at a time; the rest wait in the backlog.',
              { used: view.usage.found, limit: view.usage.foundLimit },
            )}
          </p>
        </section>

        <section className="space-y-3" aria-labelledby="cd-source-title">
          <h3
            id="cd-source-title"
            className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground"
          >
            <PlugZap className="size-4" aria-hidden />
            {t('Searches a day, per source')}
          </h3>
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-violet-500/30 bg-violet-500/5 p-3">
            <p className="min-w-0 flex-1 text-sm text-muted-foreground">
              {t('Finding nothing? Check that this server can reach each free source. One small test search each.')}
            </p>
            <Button type="button" size="sm" disabled={!can || checking || m.test.isPending} onClick={() => void checkAll()}>
              {checking ? <Loader2 className="animate-spin" aria-hidden /> : <Activity aria-hidden />}
              {t('Check all sources')}
            </Button>
          </div>
          <ul className="space-y-3">
            {DISCOVERY_SOURCE_DEFS.map((s) => {
              const u = used.get(s.key);
              const pct =
                u && limits[s.key] ? Math.min(100, Math.round((u.used / limits[s.key]) * 100)) : 0;
              return (
                <li key={s.key} className="rounded-xl border border-border p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-2 font-medium">
                        {t.maybe(s.label)}
                        {u?.ready ? (
                          <span className="inline-flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-300">
                            <CheckCircle2 className="size-3.5" aria-hidden />
                            {t('Ready')}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-xs text-amber-800 dark:text-amber-200">
                            <XCircle className="size-3.5" aria-hidden />
                            {t('Not set up')}
                          </span>
                        )}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {t('Free maximum: {max} a day', { max: s.maxPerDay })}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Input
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={s.maxPerDay}
                        value={limits[s.key]}
                        disabled={!can}
                        onChange={(e) =>
                          setLimits((l) => ({
                            ...l,
                            [s.key]: Math.max(
                              0,
                              Math.min(s.maxPerDay, Number(e.target.value) || 0),
                            ),
                          }))
                        }
                        aria-label={t('Searches a day for {source}', { source: t.maybe(s.label) })}
                        className="w-24 tabular-nums"
                      />
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={!can || limits[s.key] === s.maxPerDay}
                        onClick={() => setLimits((l) => ({ ...l, [s.key]: s.maxPerDay }))}
                      >
                        {t('Use maximum')}
                      </Button>
                    </div>
                  </div>
                  <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
                    <div
                      className="cd-meter h-1.5 flex-1 overflow-hidden rounded-full"
                      data-full={pct >= 100}
                    >
                      <span className="block h-full rounded-full" style={{ width: `${pct}%` }} />
                    </div>
                    <span className="shrink-0 tabular-nums">
                      {t('{used} used today', { used: u?.used ?? 0 })}
                    </span>
                  </div>
                  {s.key !== 'searxng' && s.key !== 'google' && <TestResult r={tests[s.key]} />}
                </li>
              );
            })}
          </ul>
        </section>

        <section className="space-y-3" aria-labelledby="cd-web-title">
          <h3
            id="cd-web-title"
            className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground"
          >
            <Globe2 className="size-4" aria-hidden />
            {t('Web search')}
          </h3>
          <div className="space-y-1.5">
            <Label htmlFor="cd-searxng">{t('SearXNG address')}</Label>
            <div className="flex flex-wrap gap-2">
              <Input
                id="cd-searxng"
                value={searxng}
                disabled={!can}
                onChange={(e) => setSearxng(e.target.value)}
                placeholder="https://search.example.com"
                className="min-w-0 flex-1"
              />
              <Button
                type="button"
                variant="outline"
                disabled={!can || m.test.isPending}
                onClick={() => test('searxng')}
              >
                {t('Test')}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              {t(
                'Leave empty to use the SearXNG server that runs next to SampForce, if your server has one.',
              )}
            </p>
            <TestResult r={tests.searxng} />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="cd-gkey">{t('Google API key')}</Label>
              <PasswordInput
                id="cd-gkey"
                value={googleKey}
                disabled={!can}
                onChange={(e) => setGoogleKey(e.target.value)}
                placeholder={
                  view.googleKeySet
                    ? t('Saved ({hint}). Type to replace.', { hint: view.googleKeyHint ?? '' })
                    : ''
                }
                autoComplete="off"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cd-gcx">{t('Search engine ID')}</Label>
              <Input
                id="cd-gcx"
                value={googleCx}
                disabled={!can}
                onChange={(e) => setGoogleCx(e.target.value)}
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!can || m.test.isPending}
              onClick={() => test('google')}
            >
              {t('Test Google')}
            </Button>
            {view.googleKeySet && can && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={m.save.isPending}
                onClick={() => m.save.mutate({ googleApiKey: null })}
              >
                {t('Remove Google key')}
              </Button>
            )}
          </div>
          <TestResult r={tests.google} />
          <p className="text-xs text-muted-foreground">
            {t(
              'Google gives no new keys and ends this service on 1 January 2027. Wikidata, GLEIF, OpenStreetMap and SearXNG keep working.',
            )}
          </p>
        </section>
        {(m.save.isError || m.test.isError) && (
          <p role="alert" className="text-sm text-critical">
            {(m.save.error ?? m.test.error)?.message}
          </p>
        )}
        {m.save.isSuccess && (
          <p role="status" className="text-sm text-emerald-700 dark:text-emerald-300">
            {t('Saved.')}
          </p>
        )}
      </div>
      <div className="flex shrink-0 justify-end gap-2 border-t border-border bg-popover px-5 py-3">
        <Button type="button" variant="outline" onClick={onDone}>
          {t('Close')}
        </Button>
        {can && (
          <Button type="submit" disabled={m.save.isPending}>
            {t('Save settings')}
          </Button>
        )}
      </div>
    </form>
  );
}

function TestResult({ r }: { r: DiscoverySourceTest | undefined }) {
  const t = useT();
  if (!r) return null;
  return (
    <p
      role="status"
      className={cn(
        'inline-flex items-center gap-1.5 text-sm',
        r.ok ? 'text-emerald-700 dark:text-emerald-300' : 'text-critical',
      )}
    >
      {r.ok ? (
        <CheckCircle2 className="size-4" aria-hidden />
      ) : (
        <XCircle className="size-4" aria-hidden />
      )}
      {t.maybe(r.message)}
    </p>
  );
}
