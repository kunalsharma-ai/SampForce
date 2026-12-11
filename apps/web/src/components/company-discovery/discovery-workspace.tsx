'use client';

import {
  DISCOVERED_STATUS_LABELS,
  DISCOVERY_SOURCE_BY_KEY,
  DISCOVERY_STOP_LABELS,
  type DiscoveredCompanyCard,
  type DiscoveredStatus,
  type DiscoveryFeed,
  type DiscoveryProfileRow,
  type DiscoverySearchResult,
  type DiscoveryUsage,
} from '@dealflow/types';
import { Button, cn, Dialog, DialogContent, DialogDescription, DialogTitle, Input, Skeleton } from '@dealflow/ui';
import {
  ArrowUpRight,
  Building2,
  CalendarDays,
  Check,
  CheckCheck,
  Compass,
  ExternalLink,
  Globe2,
  Loader2,
  Lock,
  MapPin,
  Pencil,
  Plus,
  Radar,
  RotateCcw,
  Search,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  ThumbsDown,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import * as React from 'react';
import { countryName } from '@/components/forms/locale-data';
import { relativeTime } from '@/lib/format';
import { type MessageKey, useT } from '@/lib/i18n';
import { useCan } from '@/lib/session';
import { UsageLimitNote, useUsageLock } from '@/components/usage/usage-limit';
import { flagOf } from '@/lib/website-enquiries';
import { initials, monogramHue, useDiscoveryFeed, useDiscoveryHistory, useDiscoveryMutations, useDiscoveryProfiles, useProfileMutations, useRemovedProfileNotice } from '@/lib/company-discovery';
import { ManageFiltersDialog } from './manage-filters';
import { ProfileEditor } from './profile-editor';
import { DiscoverySettingsDialog } from './settings-dialog';
import './discovery.css';

type Tab = DiscoveredStatus;
const TABS: { value: Tab; label: MessageKey }[] = [
  { value: 'NEW', label: 'New' },
  { value: 'CONVERTED', label: 'Converted' },
  { value: 'DISMISSED', label: 'Not relevant' },
  { value: 'IN_CRM', label: 'Already in CRM' },
];

/**
 * Company Discovery (ADR 0119): pick a profile, see 20 fresh companies at a time, convert the good ones into
 * Companies (the card lifts away and the next one moves up) and mark the rest Not relevant.
 */
export function CompanyDiscoveryWorkspace() {
  const t = useT();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const profiles = useDiscoveryProfiles();
  const canWrite = useCan('companies:write');
  const [editing, setEditing] = React.useState<DiscoveryProfileRow | 'new' | null>(null);
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [deleting, setDeleting] = React.useState<DiscoveryProfileRow | null>(null);
  const [removedName, clearRemoved] = useRemovedProfileNotice();
  const rows = profiles.data ?? [];
  const wanted = params.get('profile');
  const active = rows.find((p) => p.id === wanted) ?? rows[0] ?? null;
  const pick = (id: string) => router.replace(`${pathname}?profile=${id}`, { scroll: false });

  if (profiles.isPending) return <Skeleton className="h-96" />;
  if (profiles.isError) return <p className="text-sm text-critical">{profiles.error.message}</p>;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label={t('Discovery profiles')} className="flex min-w-0 flex-wrap gap-2">
          {rows.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => pick(p.id)}
              aria-current={active?.id === p.id ? 'page' : undefined}
              className={cn(
                'inline-flex max-w-full items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors',
                active?.id === p.id ? 'border-violet-500/60 bg-violet-500/10 text-violet-900 dark:text-violet-100' : 'border-border bg-surface hover:bg-muted',
              )}
            >
              <Compass className="size-4 shrink-0" aria-hidden />
              <span className="truncate">{p.name}</span>
              <span className="rounded-full bg-background/80 px-2 py-0.5 text-xs tabular-nums ring-1 ring-border" aria-label={t('{count} waiting', { count: p.backlog })}>
                {p.backlog}
              </span>
            </button>
          ))}
          {canWrite && (
            <Button variant="outline" size="sm" className="rounded-full" onClick={() => setEditing('new')}>
              <Plus aria-hidden />
              {t('New profile')}
            </Button>
          )}
        </nav>
        <div className="flex flex-wrap gap-2">
          {canWrite && (
            <Button variant="outline" size="sm" onClick={() => setFiltersOpen(true)}>
              <SlidersHorizontal aria-hidden />
              {t('Manage filters')}
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={() => setSettingsOpen(true)}>
            <Settings2 aria-hidden />
            {t('Limits & sources')}
          </Button>
        </div>
      </div>

      {removedName && (
        <div role="status" className="flex items-start gap-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm">
          <CheckCheck className="mt-0.5 size-4 shrink-0 text-emerald-700 dark:text-emerald-300" aria-hidden />
          <p className="min-w-0 flex-1">{t('Every company of “{name}” is done, so the profile was removed. Its companies stay in Companies.', { name: removedName })}</p>
          <button type="button" onClick={clearRemoved} className="rounded p-1 hover:bg-background/60" aria-label={t('Close')}>
            <X className="size-4" aria-hidden />
          </button>
        </div>
      )}

      {active ? (
        <ProfileView key={active.id} profile={active} onEdit={() => setEditing(active)} onDelete={canWrite ? () => setDeleting(active) : null} />
      ) : (
        <Welcome onStart={canWrite ? () => setEditing('new') : null} />
      )}

      {deleting && <DeleteProfileDialog profile={deleting} onClose={() => setDeleting(null)} />}

      {editing && (
        <ProfileEditor
          profile={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(p) => {
            setEditing(null);
            pick(p.id);
          }}
        />
      )}
      <ManageFiltersDialog open={filtersOpen} onOpenChange={setFiltersOpen} />
      <DiscoverySettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
    </div>
  );
}

/** First visit: what Discovery does, in three steps. */
function Welcome({ onStart }: { onStart: (() => void) | null }) {
  const t = useT();
  const steps: { icon: typeof Compass; title: MessageKey; text: MessageKey }[] = [
    { icon: SlidersHorizontal, title: 'Choose your targets', text: 'Industries, services, countries, cities, size and your own keywords. Pick from the lists or type your own.' },
    { icon: Radar, title: 'Free sources are searched', text: 'Wikidata, the GLEIF company register, OpenStreetMap and web search. Companies already in your CRM are left out.' },
    { icon: CheckCheck, title: 'Convert 20 at a time', text: 'Convert sends a company to Companies, where auto-fill completes its details. Everything else waits in your backlog.' },
  ];
  return (
    <section aria-labelledby="cd-welcome-title" className="cd-hero relative overflow-hidden rounded-2xl border border-violet-500/30 p-6 sm:p-8">
      <div className="flex flex-col items-start gap-6 lg:flex-row lg:items-center">
        <div className="cd-medallion grid size-16 shrink-0 place-items-center rounded-2xl text-white">
          <Compass className="size-8" aria-hidden />
        </div>
        <div className="min-w-0 space-y-2">
          <h2 id="cd-welcome-title" className="text-xl font-semibold sm:text-2xl">
            {t('Find fresh companies that are not in your CRM yet')}
          </h2>
          <p className="max-w-2xl text-sm text-muted-foreground">{t('Free public sources only, no AI and no paid tools. Every company shown matches your own words, and nothing is ever suggested twice.')}</p>
        </div>
      </div>
      <ol className="mt-6 grid gap-3 md:grid-cols-3">
        {steps.map((s, i) => (
          <li key={s.title} className="cd-stat flex gap-3 rounded-xl p-4">
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-violet-500/15 text-violet-700 dark:text-violet-200" aria-hidden>
              <s.icon className="size-5" />
            </span>
            <div className="min-w-0">
              <p className="font-medium">
                {i + 1}. {t(s.title)}
              </p>
              <p className="text-sm text-muted-foreground">{t(s.text)}</p>
            </div>
          </li>
        ))}
      </ol>
      {onStart && (
        <Button className="mt-6" size="lg" onClick={onStart}>
          <Plus aria-hidden />
          {t('Create your first profile')}
        </Button>
      )}
    </section>
  );
}

/** Asks once before a profile is deleted; its found companies stay (converted ones in Companies). */
function DeleteProfileDialog({ profile, onClose }: { profile: DiscoveryProfileRow; onClose: () => void }) {
  const t = useT();
  const m = useProfileMutations();
  return (
    <Dialog open onOpenChange={(o) => !o && !m.remove.isPending && onClose()}>
      <DialogContent className="max-w-md p-6">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-full bg-critical/10 text-critical" aria-hidden>
            <Trash2 className="size-5" />
          </span>
          <div className="min-w-0 space-y-1">
            <DialogTitle className="text-lg font-semibold">{t('Delete “{name}”?', { name: profile.name })}</DialogTitle>
            <DialogDescription className="text-sm text-muted-foreground">
              {t('The profile and its waiting list go away. Companies you converted stay in Companies, and companies it found are never suggested again.')}
            </DialogDescription>
          </div>
        </div>
        {m.remove.isError && (
          <p role="alert" className="mt-3 text-sm text-critical">
            {m.remove.error.message}
          </p>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={m.remove.isPending}>
            {t('Cancel')}
          </Button>
          <Button type="button" variant="destructive" disabled={m.remove.isPending} onClick={() => m.remove.mutate(profile.id, { onSuccess: onClose })}>
            {m.remove.isPending ? <Loader2 className="animate-spin" aria-hidden /> : <Trash2 aria-hidden />}
            {t('Delete profile')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ProfileView({ profile, onEdit, onDelete }: { profile: DiscoveryProfileRow; onEdit: () => void; onDelete: (() => void) | null }) {
  const t = useT();
  const canWrite = useCan('companies:write');
  const feed = useDiscoveryFeed(profile.id);
  const m = useDiscoveryMutations(profile.id);
  const [tab, setTab] = React.useState<Tab>('NEW');
  const [report, setReport] = React.useState<DiscoverySearchResult | null>(null);
  const autoSearched = React.useRef(false);
  const data = feed.data;
  // Usage limits (ADR 0140): searches lock once the Console's limit is used up, until it resets.
  const searchUsage = useUsageLock('discovery_searches', canWrite);

  // A brand-new profile with an empty backlog searches once by itself, so the first 20 appear without a click.
  React.useEffect(() => {
    if (!data || autoSearched.current || !canWrite || searchUsage.locked) return;
    autoSearched.current = true;
    if (data.cards.length === 0 && !data.profile.lastSearchAt && !data.profile.exhausted) m.search.mutate(undefined, { onSuccess: setReport });
  }, [data, canWrite, m.search, searchUsage.locked]);

  const search = () => {
    setReport(null);
    m.search.mutate(undefined, { onSuccess: setReport });
  };
  const p = data?.profile ?? profile;

  return (
    <div className="space-y-5">
      <ProfileHero profile={p} usage={data?.usage ?? null} searching={m.search.isPending} locked={searchUsage.locked} onSearch={canWrite ? search : null} onEdit={canWrite ? onEdit : null} onDelete={onDelete} />
      {canWrite && <UsageLimitNote meter="discovery_searches" status={searchUsage.status} />}
      {m.search.isError && (
        <p role="alert" className="rounded-lg border border-critical/40 bg-critical/10 px-3 py-2 text-sm text-critical">
          {m.search.error.message}
        </p>
      )}
      {report && <SearchReport result={report} onClose={() => setReport(null)} />}

      <div role="tablist" aria-label={t('Companies by status')} className="flex flex-wrap gap-1 rounded-xl bg-muted/60 p-1">
        {TABS.map((x) => (
          <button
            key={x.value}
            role="tab"
            type="button"
            aria-selected={tab === x.value}
            onClick={() => setTab(x.value)}
            className={cn('min-h-9 rounded-lg px-3 text-sm font-medium transition-colors', tab === x.value ? 'bg-surface shadow-sm' : 'text-muted-foreground hover:text-foreground')}
          >
            {t(x.label)}
            {x.value === 'NEW' && <span className="ms-1.5 tabular-nums text-muted-foreground">{p.backlog}</span>}
            {x.value === 'CONVERTED' && <span className="ms-1.5 tabular-nums text-muted-foreground">{p.converted}</span>}
            {x.value === 'DISMISSED' && <span className="ms-1.5 tabular-nums text-muted-foreground">{p.dismissed}</span>}
          </button>
        ))}
      </div>

      {tab === 'NEW' ? (
        feed.isPending ? (
          <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-60 rounded-2xl" />
            ))}
          </div>
        ) : feed.isError ? (
          <p className="text-sm text-critical">{feed.error.message}</p>
        ) : (
          <NewCompanies feed={feed.data} searching={m.search.isPending} onSearch={canWrite && !searchUsage.locked ? search : null} />
        )
      ) : (
        <History profileId={p.id} status={tab} />
      )}
    </div>
  );
}

function ProfileHero({ profile: p, usage, searching, locked = false, onSearch, onEdit, onDelete }: { profile: DiscoveryProfileRow; usage: DiscoveryUsage | null; searching: boolean; locked?: boolean; onSearch: (() => void) | null; onEdit: (() => void) | null; onDelete: (() => void) | null }) {
  const t = useT();
  const targets = [...p.industries, ...p.services, ...p.audiences];
  const places = [...p.cities, ...p.states, ...p.countries.map((c) => `${flagOf(c)} ${countryName(c, t.formatLocale)}`), ...p.regions];
  const dayFull = !!usage && usage.found >= usage.foundLimit;
  return (
    <section aria-labelledby="cd-profile-title" className="cd-hero relative overflow-hidden rounded-2xl border border-violet-500/30 p-5 sm:p-6">
      <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
        <div className="flex min-w-0 gap-4">
          <div className="cd-medallion grid size-14 shrink-0 place-items-center rounded-2xl text-white">
            <Compass className="size-7" aria-hidden />
          </div>
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="cd-profile-title" className="break-words text-xl font-semibold">
                {p.name}
              </h2>
              {onEdit && (
                <Button variant="ghost" size="sm" onClick={onEdit} aria-label={t('Edit profile {name}', { name: p.name })}>
                  <Pencil aria-hidden />
                  {t('Edit')}
                </Button>
              )}
              {onDelete && (
                <Button variant="ghost" size="sm" className="text-critical hover:text-critical" onClick={onDelete} aria-label={t('Delete profile {name}', { name: p.name })}>
                  <Trash2 aria-hidden />
                  {t('Delete')}
                </Button>
              )}
            </div>
            <ul className="flex flex-wrap gap-1.5" aria-label={t('What this profile looks for')}>
              {targets.slice(0, 6).map((x) => (
                <li key={x} className="cd-match max-w-full truncate rounded-full px-2.5 py-0.5 text-xs font-medium">
                  {x}
                </li>
              ))}
              {targets.length > 6 && <li className="rounded-full px-2 py-0.5 text-xs text-muted-foreground">{t('+{count} more', { count: targets.length - 6 })}</li>}
            </ul>
            <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm text-muted-foreground">
              <MapPin className="size-4 shrink-0" aria-hidden />
              <span className="min-w-0 break-words">{places.length ? places.slice(0, 5).join(' · ') + (places.length > 5 ? ` · ${t('+{count} more', { count: places.length - 5 })}` : '') : t('Anywhere in the world')}</span>
            </p>
          </div>
        </div>
        {onSearch && (
          <div className="flex shrink-0 flex-col items-stretch gap-1.5 sm:items-end">
            <Button size="lg" onClick={onSearch} disabled={searching || dayFull || locked} data-usage-button="discovery_searches" className="bg-gradient-to-r from-violet-600 to-indigo-600 text-white hover:from-violet-600/90 hover:to-indigo-600/90">
              {searching ? <Loader2 className="animate-spin" aria-hidden /> : locked ? <Lock aria-hidden /> : <Search aria-hidden />}
              {searching ? t('Searching free sources…') : t('Find 20 more')}
            </Button>
            <p className="text-xs text-muted-foreground sm:text-end">
              {p.lastSearchAt ? t('Last searched {when}', { when: relativeTime(p.lastSearchAt) }) : t('Not searched yet')}
            </p>
          </div>
        )}
      </div>

      {dayFull && (
        <p role="status" className="mt-4 rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-500/30 dark:text-amber-100">
          {t('You have had your {limit} new companies for today, across all your profiles. More come tomorrow, or raise “New companies a day, per person” in Limits & sources (up to 2,000).', { limit: usage!.foundLimit })}
        </p>
      )}

      <dl className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat tone="violet" label={t('Waiting in backlog')} value={p.backlog} />
        <Stat tone="emerald" label={t('Converted')} value={p.converted} />
        <Stat tone="slate" label={t('Not relevant')} value={p.dismissed} />
        <Stat tone="sky" label={t('New today')} value={usage ? `${usage.found} / ${usage.foundLimit}` : '—'} />
      </dl>

      {usage && (
        <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2" aria-label={t('Searches used today')}>
          {usage.sources
            .filter((s) => s.enabled)
            .map((s) => (
              <div key={s.source} className="min-w-[9.5rem] flex-1 space-y-1 sm:max-w-[14rem]">
                <div className="flex items-baseline justify-between gap-2 text-xs">
                  <span className="truncate font-medium">{t.maybe(DISCOVERY_SOURCE_BY_KEY[s.source].label)}</span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">{s.ready ? `${s.used} / ${s.limit}` : t('Not set up')}</span>
                </div>
                <div className="cd-meter h-1.5 overflow-hidden rounded-full" data-full={s.ready && s.used >= s.limit}>
                  <span className="block h-full rounded-full" style={{ width: `${s.ready && s.limit ? Math.min(100, Math.round((s.used / s.limit) * 100)) : 0}%` }} />
                </div>
              </div>
            ))}
        </div>
      )}
      {p.exhausted && (
        <p className="mt-4 rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-500/30 dark:text-amber-100">
          {t('Every search these filters allow has been run. Widen the filters (more services, places or keywords) to find more.')}
        </p>
      )}
    </section>
  );
}

function Stat({ label, value, tone }: { label: string; value: number | string; tone: 'violet' | 'emerald' | 'slate' | 'sky' }) {
  return (
    <div className="cd-stat min-w-0 rounded-xl px-3 py-2.5" data-tone={tone}>
      <dt className="truncate text-xs text-muted-foreground">{label}</dt>
      <dd className="cd-stat-value text-2xl font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

function SearchReport({ result: r, onClose }: { result: DiscoverySearchResult; onClose: () => void }) {
  const t = useT();
  const good = r.added > 0;
  return (
    <div role="status" className={cn('flex items-start gap-3 rounded-xl border px-4 py-3 text-sm', good ? 'border-emerald-500/40 bg-emerald-500/10' : 'border-amber-500/40 bg-amber-500/10')}>
      {good ? <Sparkles className="mt-0.5 size-4 shrink-0 text-emerald-700 dark:text-emerald-300" aria-hidden /> : <Radar className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden />}
      <div className="min-w-0 flex-1 space-y-1">
        <p className="font-medium">{good ? t.plural('count.discoveryAdded', r.added) : t('No new companies this time.')}</p>
        <p className="text-muted-foreground">
          {t.maybe(DISCOVERY_STOP_LABELS[r.stop])} {r.skippedKnown > 0 && t('{count} skipped because they are already in your CRM or were found before.', { count: r.skippedKnown })}
        </p>
        {r.skippedNoMatch > 0 && (
          <p className="text-muted-foreground">
            {t('{count} companies the sources returned did not match your filters (industry, services, place, size or keywords).', { count: r.skippedNoMatch })}
          </p>
        )}
        {r.errors.map((e) => (
          <p key={e.source} className="text-critical">
            {t.maybe(DISCOVERY_SOURCE_BY_KEY[e.source].label)}: {t.maybe(e.message)}
          </p>
        ))}
      </div>
      <button type="button" onClick={onClose} className="rounded p-1 hover:bg-background/60" aria-label={t('Close')}>
        <X className="size-4" aria-hidden />
      </button>
    </div>
  );
}

/** The 20 companies: select, convert or mark not relevant, with the card leaving and the next one arriving. */
function NewCompanies({ feed, searching, onSearch }: { feed: DiscoveryFeed; searching: boolean; onSearch: (() => void) | null }) {
  const t = useT();
  const canWrite = useCan('companies:write');
  // Usage limits (ADR 0140): adding companies to the CRM locks once the Console's limit is used up, until it resets.
  const addUsage = useUsageLock('discovery_companies', canWrite);
  const m = useDiscoveryMutations(feed.profile.id);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [leaving, setLeaving] = React.useState<Map<string, 'convert' | 'dismiss'>>(new Map());
  const [notice, setNotice] = React.useState<{ tone: 'ok' | 'warn' | 'error'; text: string; links?: { id: string; name: string }[] } | null>(null);
  const cards = feed.cards;
  const ids = new Set(cards.map((c) => c.id));
  const chosen = [...selected].filter((id) => ids.has(id) && !leaving.has(id));

  const leave = (list: string[], way: 'convert' | 'dismiss') => setLeaving((prev) => new Map([...prev, ...list.map((id) => [id, way] as const)]));
  const unleave = (list: string[]) => setLeaving((prev) => new Map([...prev].filter(([id]) => !list.includes(id))));

  const convert = (list: string[]) => {
    if (!list.length) return;
    leave(list, 'convert');
    setNotice(null);
    m.convert.mutate(list, {
      onSuccess: (r) => {
        setSelected(new Set());
        const back = r.failed.map((f) => f.id);
        unleave(back);
        if (r.failed.length) setNotice({ tone: 'error', text: r.failed.map((f) => f.message).join(' ') });
        else if (r.converted.length)
          setNotice({
            tone: 'ok',
            text: r.converted.length === 1 ? t('{name} is now in Companies. Auto-fill is completing its details.', { name: r.converted[0]!.companyName }) : t('{count} companies are now in Companies. Auto-fill is completing their details.', { count: r.converted.length }),
            links: r.converted.slice(0, 5).map((c) => ({ id: c.companyId, name: c.companyName })),
          });
        else if (r.alreadyInCrm.length) setNotice({ tone: 'warn', text: t('Someone added this company to the CRM already, so it was removed from your list.') });
      },
      onError: (e) => {
        unleave(list);
        setNotice({ tone: 'error', text: e.message });
      },
    });
  };
  const dismiss = (list: string[]) => {
    if (!list.length) return;
    leave(list, 'dismiss');
    m.dismiss.mutate(list, {
      onSuccess: () => {
        setSelected(new Set());
        setNotice({ tone: 'warn', text: t.plural('count.discoveryDismissed', list.length) });
      },
      onError: (e) => {
        unleave(list);
        setNotice({ tone: 'error', text: e.message });
      },
    });
  };
  // Cards that left are dropped from the leaving list once the server no longer sends them.
  React.useEffect(() => {
    setLeaving((prev) => (prev.size && [...prev.keys()].some((id) => !ids.has(id)) ? new Map([...prev].filter(([id]) => ids.has(id))) : prev));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feed]);

  if (!cards.length) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-border px-6 py-12 text-center">
        <div className="cd-medallion grid size-12 place-items-center rounded-xl text-white" aria-hidden>
          {searching ? <Loader2 className="size-6 animate-spin" /> : <Radar className="size-6" />}
        </div>
        <p className="font-medium">{searching ? t('Searching free sources…') : t('Your backlog is empty.')}</p>
        <p className="max-w-md text-sm text-muted-foreground">
          {searching ? t('This takes up to half a minute. New companies appear here as soon as they are found.') : t('Search to find up to 20 fresh companies that match this profile.')}
        </p>
        {onSearch && !searching && (
          <Button onClick={onSearch} disabled={feed.profile.exhausted}>
            <Search aria-hidden />
            {t('Find 20 more')}
          </Button>
        )}
      </div>
    );
  }

  return (
    <section aria-label={t('New companies')} className="space-y-4">
      {canWrite && <UsageLimitNote meter="discovery_companies" status={addUsage.status} />}
      {canWrite && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface px-3 py-2">
          <label className="inline-flex min-h-9 items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-4 accent-violet-600"
              checked={chosen.length > 0 && chosen.length === cards.length - leaving.size}
              onChange={(e) => setSelected(e.target.checked ? new Set(cards.filter((c) => !leaving.has(c.id)).map((c) => c.id)) : new Set())}
            />
            {chosen.length ? t('{count} selected', { count: chosen.length }) : t('Select all {count}', { count: cards.length })}
          </label>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={!chosen.length || m.convert.isPending || addUsage.locked} onClick={() => convert(chosen)} data-usage-button="discovery_companies">
              <Building2 aria-hidden />
              {t('Convert selected')}
            </Button>
            <Button size="sm" variant="outline" disabled={!chosen.length || m.dismiss.isPending} onClick={() => dismiss(chosen)}>
              <ThumbsDown aria-hidden />
              {t('Not relevant')}
            </Button>
          </div>
        </div>
      )}
      {notice && (
        <div role="status" className={cn('flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl px-4 py-2.5 text-sm ring-1', notice.tone === 'ok' ? 'bg-emerald-500/10 ring-emerald-500/40' : notice.tone === 'warn' ? 'bg-amber-500/10 ring-amber-500/40' : 'bg-critical/10 text-critical ring-critical/40')}>
          {notice.tone === 'ok' && <Check className="size-4 shrink-0 text-emerald-700 dark:text-emerald-300" aria-hidden />}
          <span className="min-w-0 flex-1 break-words">{notice.text}</span>
          {notice.links?.map((l) => (
            <Link key={l.id} href={`/app/companies/${l.id}`} className="inline-flex max-w-full items-center gap-1 font-medium text-primary underline-offset-4 hover:underline">
              <span className="truncate">{t('Open {name}', { name: l.name })}</span>
              <ArrowUpRight className="size-3.5 shrink-0" aria-hidden />
            </Link>
          ))}
        </div>
      )}
      <ul className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
        {cards.map((c, i) => (
          <CompanyCard
            key={c.id}
            card={c}
            index={i}
            leaving={leaving.get(c.id) ?? null}
            selected={selected.has(c.id)}
            onSelect={canWrite ? (on) => setSelected((s) => (on ? new Set([...s, c.id]) : new Set([...s].filter((x) => x !== c.id)))) : null}
            onConvert={canWrite && !addUsage.locked ? () => convert([c.id]) : null}
            onDismiss={canWrite ? () => dismiss([c.id]) : null}
          />
        ))}
      </ul>
      {feed.profile.backlog > cards.length && (
        <p className="text-center text-sm text-muted-foreground">{t('{count} more are waiting in your backlog and move up as you decide on these.', { count: feed.profile.backlog - cards.length })}</p>
      )}
    </section>
  );
}

function CompanyCard({
  card: c,
  index,
  leaving,
  selected,
  onSelect,
  onConvert,
  onDismiss,
}: {
  card: DiscoveredCompanyCard;
  index: number;
  leaving: 'convert' | 'dismiss' | null;
  selected: boolean;
  onSelect: ((on: boolean) => void) | null;
  onConvert: (() => void) | null;
  onDismiss: (() => void) | null;
}) {
  const t = useT();
  const titleId = `cd-card-${c.id}`;
  const place = [c.city, c.state, c.country ? countryName(c.country, t.formatLocale) : null].filter(Boolean).join(', ');
  return (
    <li
      aria-labelledby={titleId}
      data-testid="discovery-card"
      data-selected={selected}
      data-way={leaving ?? undefined}
      className={cn('cd-card cd-enter flex min-w-0 flex-col gap-3 rounded-2xl p-4', leaving && 'cd-leave')}
      style={{ '--cd-i': Math.min(index, 12), '--cd-h': monogramHue(c.name) } as React.CSSProperties}
    >
      <div className="flex min-w-0 items-start gap-3">
        <div className="cd-monogram grid size-12 shrink-0 place-items-center rounded-xl text-base font-bold" aria-hidden>
          {initials(c.name)}
        </div>
        <div className="min-w-0 flex-1">
          <h3 id={titleId} className="line-clamp-2 break-words font-semibold leading-snug" title={c.name}>
            {c.name}
          </h3>
          {c.website ? (
            <a href={c.website} target="_blank" rel="noopener noreferrer nofollow" className="mt-0.5 inline-flex max-w-full items-center gap-1 text-sm text-primary underline-offset-4 hover:underline">
              <Globe2 className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate">{c.domain ?? c.website}</span>
              <ExternalLink className="size-3 shrink-0" aria-hidden />
            </a>
          ) : (
            <p className="mt-0.5 text-sm text-muted-foreground">{t('No website found yet')}</p>
          )}
        </div>
        {onSelect && (
          <input
            type="checkbox"
            className="mt-1 size-4 shrink-0 accent-violet-600"
            checked={selected}
            disabled={!!leaving}
            onChange={(e) => onSelect(e.target.checked)}
            aria-label={t('Select {name}', { name: c.name })}
          />
        )}
      </div>

      <ul className="flex min-w-0 flex-wrap gap-1.5 text-xs" aria-label={t('Details')}>
        {place && (
          <li className="cd-fact inline-flex max-w-full items-center gap-1 rounded-md px-2 py-1">
            {c.country ? <span aria-hidden>{flagOf(c.country)}</span> : <MapPin className="size-3.5 shrink-0" aria-hidden />}
            <span className="truncate">{place}</span>
          </li>
        )}
        {c.industry && (
          <li className="cd-fact inline-flex max-w-full items-center gap-1 rounded-md px-2 py-1">
            <Building2 className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate">{c.industry}</span>
          </li>
        )}
        {c.size && (
          <li className="cd-fact inline-flex items-center gap-1 rounded-md px-2 py-1">
            <Users className="size-3.5 shrink-0" aria-hidden />
            {t('{size} people', { size: c.size })}
          </li>
        )}
        {c.foundedYear && (
          <li className="cd-fact inline-flex items-center gap-1 rounded-md px-2 py-1">
            <CalendarDays className="size-3.5 shrink-0" aria-hidden />
            {t('Since {year}', { year: String(c.foundedYear) })}
          </li>
        )}
      </ul>

      {c.description && <p className="line-clamp-3 break-words text-sm text-muted-foreground">{c.description}</p>}

      {c.matched.length > 0 && (
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground">
            <Sparkles className="size-3.5" aria-hidden />
            {t('Matched')}
          </span>
          {c.matched.map((w) => (
            <span key={w} className="cd-match max-w-full truncate rounded-full px-2 py-0.5 text-xs font-medium">
              {w}
            </span>
          ))}
        </div>
      )}

      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
        {c.sourceUrl ? (
          <a href={c.sourceUrl} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex min-w-0 items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            <span className="truncate">{t('via {source}', { source: t.maybe(DISCOVERY_SOURCE_BY_KEY[c.source].label) })}</span>
            <ExternalLink className="size-3 shrink-0" aria-hidden />
          </a>
        ) : (
          <span className="text-xs text-muted-foreground">{t('via {source}', { source: t.maybe(DISCOVERY_SOURCE_BY_KEY[c.source].label) })}</span>
        )}
        {(onConvert || onDismiss) && (
          <div className="flex flex-wrap gap-2">
            {onDismiss && (
              <Button size="sm" variant="ghost" onClick={onDismiss} disabled={!!leaving} aria-label={t('Mark {name} not relevant', { name: c.name })}>
                <ThumbsDown aria-hidden />
                {t('Not relevant')}
              </Button>
            )}
            {onConvert && (
              <Button size="sm" onClick={onConvert} disabled={!!leaving} aria-label={t('Convert {name} into a company', { name: c.name })}>
                <Building2 aria-hidden />
                {t('Convert')}
              </Button>
            )}
          </div>
        )}
      </div>
    </li>
  );
}

/** Converted, Not relevant and Already in CRM companies, with a way back for Not relevant ones. */
function History({ profileId, status }: { profileId: string; status: Tab }) {
  const t = useT();
  const canWrite = useCan('companies:write');
  const [q, setQ] = React.useState('');
  const [limit, setLimit] = React.useState(30);
  const list = useDiscoveryHistory(profileId, status, q, limit);
  const m = useDiscoveryMutations(profileId);
  return (
    <section aria-label={t.maybe(DISCOVERED_STATUS_LABELS[status])} className="space-y-3">
      <div className="relative max-w-sm">
        <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search by name or website')} aria-label={t('Search by name or website')} className="ps-9" />
      </div>
      {list.isPending ? (
        <Skeleton className="h-40" />
      ) : list.isError ? (
        <p className="text-sm text-critical">{list.error.message}</p>
      ) : list.data.rows.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">{t('Nothing here yet.')}</p>
      ) : (
        <>
          <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
            {list.data.rows.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-3" style={{ '--cd-h': monogramHue(r.name) } as React.CSSProperties}>
                <div className="cd-monogram grid size-9 shrink-0 place-items-center rounded-lg text-xs font-bold" aria-hidden>
                  {initials(r.name)}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{r.name}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {[r.domain, r.decidedAt ? relativeTime(r.decidedAt) : null].filter(Boolean).join(' · ')}
                  </p>
                </div>
                {r.company && (
                  <Link href={`/app/companies/${r.company.id}`} className="inline-flex items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline">
                    {t('Open company')}
                    <ArrowUpRight className="size-3.5" aria-hidden />
                  </Link>
                )}
                {status === 'DISMISSED' && canWrite && (
                  <Button size="sm" variant="outline" disabled={m.restore.isPending} onClick={() => m.restore.mutate([r.id])}>
                    <RotateCcw aria-hidden />
                    {t('Put back')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {list.data.rows.length < list.data.total && (
            <div className="flex justify-center">
              <Button variant="outline" onClick={() => setLimit((n) => Math.min(n + 30, 100))} disabled={limit >= 100}>
                {t('Show more')}
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
