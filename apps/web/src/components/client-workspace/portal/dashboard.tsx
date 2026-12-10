'use client';

import { CLIENT_SECTION_LABELS, type ClientSection, type OrgAddress, type OrgSocialPlatform, SOCIAL_PLATFORM_LABELS } from '@dealflow/types';
import { Button, cn } from '@dealflow/ui';
import {
  ArrowRight,
  BadgeCheck,
  Building2,
  CalendarClock,
  CalendarDays,
  Eye,
  FileText,
  Globe2,
  Hash,
  Landmark,
  Mail,
  MapPin,
  MessagesSquare,
  Phone,
  Receipt,
  Ruler,
  Sparkles,
  Target,
  Trophy,
  Users,
  type LucideIcon,
} from 'lucide-react';
import * as React from 'react';
import { SocialMark } from '@/components/client-workspace/brand-icon';
import { CountryFlag } from '@/components/crm/status-chip';
import { countryName, countryOptions } from '@/components/forms/locale-data';
import { useT } from '@/lib/i18n';
import { ReactionBar } from './feedback';
import { type Ctx, ExtLink, SECTION_ICON, SECTION_TONE } from './shared';

/** Country codes for what the profile lists: codes as they are, names looked up in English. */
function countryCodes(values: (string | null | undefined)[]): string[] {
  const byName = new Map(countryOptions('en').map((o) => [o.label.toLowerCase(), o.value]));
  const out = new Set<string>();
  for (const v of values) {
    const s = v?.trim();
    if (!s) continue;
    if (/^[A-Za-z]{2}$/.test(s)) out.add(s.toUpperCase());
    else if (byName.has(s.toLowerCase())) out.add(byName.get(s.toLowerCase())!);
  }
  return [...out];
}

/** A number that counts up once when it comes into view (shown at once with reduced motion). */
function CountUp({ value }: { value: number }) {
  const [shown, setShown] = React.useState(value);
  const ref = React.useRef<HTMLSpanElement>(null);
  React.useEffect(() => {
    const el = ref.current;
    if (!el || typeof window === 'undefined' || window.matchMedia('(prefers-reduced-motion: reduce)').matches || !('IntersectionObserver' in window)) return;
    setShown(0);
    let raf = 0;
    const io = new IntersectionObserver(([e]) => {
      if (!e?.isIntersecting) return;
      io.disconnect();
      const start = performance.now();
      const step = (now: number) => {
        const k = Math.min(1, (now - start) / 1200);
        setShown(Math.round(value * (1 - Math.pow(1 - k, 3))));
        if (k < 1) raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
    });
    io.observe(el);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [value]);
  return <span ref={ref}>{shown.toLocaleString()}</span>;
}

/** The turning globe of the hero: rings and meridians that turn a few times, and a dot per country. */
function HudGlobe({ years, countries }: { years: number | null; countries: number }) {
  const t = useT();
  const dots = Math.min(countries, 12);
  return (
    <div className="cw-orbit-host relative mx-auto aspect-square w-full max-w-[19rem]" aria-hidden>
      <svg viewBox="0 0 200 200" className="absolute inset-0 size-full">
        <defs>
          <radialGradient id="cw-globe" cx="38%" cy="32%" r="75%">
            <stop offset="0" stopColor="#a5b4fc" stopOpacity="0.55" />
            <stop offset="0.55" stopColor="#6366f1" stopOpacity="0.25" />
            <stop offset="1" stopColor="#1e1b4b" stopOpacity="0.1" />
          </radialGradient>
          <linearGradient id="cw-ring" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#f0abfc" />
            <stop offset="1" stopColor="#38bdf8" />
          </linearGradient>
        </defs>
        <g className="cw-orbit-rev">
          <circle cx="100" cy="100" r="96" fill="none" stroke="url(#cw-ring)" strokeOpacity="0.55" strokeWidth="1" strokeDasharray="2 6" />
          {Array.from({ length: 24 }, (_, i) => {
            const a = (i / 24) * Math.PI * 2;
            return <line key={i} x1={100 + Math.cos(a) * 90} y1={100 + Math.sin(a) * 90} x2={100 + Math.cos(a) * (i % 6 === 0 ? 82 : 86)} y2={100 + Math.sin(a) * (i % 6 === 0 ? 82 : 86)} stroke="#c4b5fd" strokeOpacity="0.7" strokeWidth={i % 6 === 0 ? 1.6 : 0.8} />;
          })}
        </g>
        <circle cx="100" cy="100" r="66" fill="url(#cw-globe)" stroke="#a5b4fc" strokeOpacity="0.45" />
        <g className="cw-orbit">
          {[0, 30, 60, 90, 120, 150].map((deg) => (
            <ellipse key={deg} cx="100" cy="100" rx={Math.abs(Math.cos((deg * Math.PI) / 180)) * 66 + 2} ry="66" fill="none" stroke="#c7d2fe" strokeOpacity="0.35" strokeWidth="0.8" />
          ))}
          {Array.from({ length: dots }, (_, i) => {
            const a = (i / Math.max(dots, 1)) * Math.PI * 2;
            return <circle key={i} cx={100 + Math.cos(a) * 52} cy={100 + Math.sin(a * 1.3) * 40} r="2.6" fill="#fde68a" />;
          })}
        </g>
        {[-40, 0, 40].map((y) => (
          <ellipse key={y} cx="100" cy={100 + y * 0.9} rx={Math.sqrt(66 * 66 - (y * 0.9) ** 2)} ry="9" fill="none" stroke="#c7d2fe" strokeOpacity="0.3" strokeWidth="0.8" />
        ))}
        <g className="cw-orbit">
          <ellipse cx="100" cy="100" rx="92" ry="30" fill="none" stroke="url(#cw-ring)" strokeWidth="1.4" strokeOpacity="0.8" transform="rotate(-18 100 100)" />
          <circle cx="188" cy="86" r="4" fill="#f0abfc" />
        </g>
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center text-white">
        {years ? (
          <>
            <span className="text-5xl font-black tracking-tight drop-shadow">
              <CountUp value={years} />+
            </span>
            <span className="text-xs font-semibold uppercase tracking-[0.2em] text-indigo-100">{t('years of experience')}</span>
          </>
        ) : (
          <Globe2 className="size-14 text-indigo-100" />
        )}
      </div>
    </div>
  );
}

const fmtAddress = (a: OrgAddress | null | undefined, locale: string) => (a ? [a.address, a.city, a.state, a.postalCode, a.country ? countryName(a.country, locale) : null].filter(Boolean).join(', ') : '');

/**
 * The client's first page (ADR 0134, Kunal 2026-12-09): the organisation as a company page, with a moving HUD, its
 * logo in 3D, flags, social icons and big tiles into every section. Everything comes from My Organization; motion runs
 * a few times and rests, and is off with reduced motion.
 */
export function Dashboard({ ctx, go, onChat }: { ctx: Ctx; go: (s: ClientSection) => void; onChat: () => void }) {
  const t = useT();
  const { p } = ctx;
  const o = p.organization;
  const client = p.me.client.brandName ?? p.me.client.companyName;
  const years = o.foundedYear ? Math.max(1, new Date().getFullYear() - o.foundedYear) : null;
  const team = p.items.filter((i) => i.kind === 'team');
  const flags = countryCodes([o.registeredAddress?.country, ...(o.offices ?? []).map((a) => a.country), ...(o.geographicPresence ?? [])]);
  const hq = o.registeredAddress ?? o.offices?.[0] ?? null;
  const socials = [
    ...p.items.filter((i) => i.kind === 'social' && i.url).map((i) => ({ key: i.id, platform: (i.details.platform ?? 'other') as OrgSocialPlatform, url: i.url!, title: i.title, id: i.id as string | undefined })),
    ...(o.socialLinks ?? []).map((s) => ({ key: s.url, platform: s.platform as OrgSocialPlatform, url: s.url, title: t.maybe(SOCIAL_PLATFORM_LABELS[s.platform]), id: undefined })),
  ].filter((s, i, all) => all.findIndex((x) => x.url === s.url) === i);
  const countOf = (s: ClientSection) => p.items.filter((i) => i.section === s && i.kind !== 'product_family').length + p.documents.filter((d) => d.section === s).length;
  const stats: { label: string; value: number; icon: LucideIcon; tone: string }[] = [
    { label: t('Team members'), value: team.length || o.employeeCount || 0, icon: Users, tone: 'text-sky-300' },
    { label: t('Countries'), value: flags.length, icon: Globe2, tone: 'text-emerald-300' },
    { label: t('Case studies'), value: p.items.filter((i) => i.kind === 'case_study').length, icon: Trophy, tone: 'text-amber-300' },
    { label: t('Documents for you'), value: p.documents.filter((d) => !d.locked).length, icon: FileText, tone: 'text-fuchsia-300' },
  ].filter((s) => s.value > 0);
  const tiles = p.sections.filter((s) => s !== 'overview');
  const facts: [string, string, LucideIcon][] = (
    [
      o.industry ? [t('Industry'), o.industry, Building2] : null,
      o.specialization ? [t('Specialization'), o.specialization, Sparkles] : null,
      o.foundedYear ? [t('Established'), String(o.foundedYear), CalendarDays] : null,
      o.companySize ? [t('Company size'), o.companySize, Ruler] : o.employeeCount ? [t('Company size'), t('{count} people', { count: o.employeeCount }), Ruler] : null,
      o.registrationNumber ? [t('Registration'), o.registrationNumber, Landmark] : null,
      o.cinNumber ? [t('CIN'), o.cinNumber, Hash] : null,
      o.gstNumber ? [t('GST number'), o.gstNumber, Receipt] : null,
    ] as ([string, string, LucideIcon] | null)[]
  ).filter((x): x is [string, string, LucideIcon] => !!x);

  return (
    <div className="space-y-6">
      {/* ── Hero: the company, as on a company page, in a dark HUD ── */}
      <section aria-labelledby="cw-org-name" className="cw-rise relative isolate overflow-hidden rounded-[2rem] bg-gradient-to-br from-slate-950 via-indigo-950 to-violet-950 text-white shadow-2xl shadow-indigo-950/30">
        <div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
          <div className="cw-drift absolute -start-24 -top-24 size-96 rounded-full bg-fuchsia-500/30 blur-3xl" />
          <div className="cw-drift absolute -bottom-32 end-0 size-[28rem] rounded-full bg-sky-500/25 blur-3xl [animation-delay:-5s]" />
          <div className="absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.05)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.05)_1px,transparent_1px)] bg-[size:36px_36px] [mask-image:radial-gradient(ellipse_at_center,black,transparent_75%)]" />
          <div className="cw-scan absolute inset-x-0 top-0 h-1/3 bg-gradient-to-b from-transparent via-indigo-300/10 to-transparent" />
        </div>
        <div className="grid items-center gap-8 p-6 sm:p-10 lg:grid-cols-[1fr_19rem]">
          <div className="min-w-0 space-y-5">
            <p className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-sm font-medium backdrop-blur">
              <Sparkles className="size-4 text-amber-300" aria-hidden />
              {p.welcome || t('Welcome, {name}', { name: client })}
            </p>
            <div className="flex flex-wrap items-center gap-5">
              <span className="cw-float relative inline-flex size-24 shrink-0 items-center justify-center rounded-3xl bg-white p-2 shadow-[0_20px_50px_-12px_rgba(99,102,241,0.65)] ring-1 ring-white/40 sm:size-28">
                <span aria-hidden className="absolute inset-0 rounded-3xl bg-gradient-to-tr from-white/0 via-white/0 to-white/70" />
                {o.logoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={o.logoUrl} alt={t('{name} logo', { name: o.brandName })} className="relative size-full object-contain" />
                ) : (
                  <span className="relative bg-gradient-to-br from-indigo-600 to-fuchsia-600 bg-clip-text text-5xl font-black text-transparent">{o.brandName.slice(0, 1)}</span>
                )}
                {flags[0] && (
                  <span className="absolute -bottom-2 -end-2 inline-flex rounded-md bg-white p-0.5 shadow-md">
                    <CountryFlag code={flags[0]} className="text-xl" />
                  </span>
                )}
              </span>
              <div className="min-w-0">
                <h1 id="cw-org-name" className="break-words text-4xl font-black leading-tight tracking-tight sm:text-5xl">
                  <span className="bg-gradient-to-r from-white via-indigo-100 to-fuchsia-200 bg-clip-text text-transparent">{o.brandName}</span>
                </h1>
                {o.tagline && <p className="mt-1 text-lg text-indigo-100/90">{o.tagline}</p>}
              </div>
            </div>
            {(hq || o.industry) && (
              <ul className="flex flex-wrap gap-2 text-sm" aria-label={t('Company facts')}>
                {hq && (hq.city || hq.country) && (
                  <li className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 ring-1 ring-white/15">
                    {hq.country && <CountryFlag code={hq.country} decorative />}
                    <MapPin className="size-3.5 text-indigo-200" aria-hidden /> {[hq.city, hq.country ? countryName(hq.country, t.formatLocale) : null].filter(Boolean).join(', ')}
                  </li>
                )}
                {o.industry && <li className="rounded-full bg-white/10 px-3 py-1 ring-1 ring-white/15">{o.industry}</li>}
                {o.foundedYear && <li className="rounded-full bg-white/10 px-3 py-1 ring-1 ring-white/15">{t('Since {year}', { year: String(o.foundedYear) })}</li>}
              </ul>
            )}
            {socials.length > 0 && (
              <ul className="flex flex-wrap gap-2.5" aria-label={t('Connect with us')}>
                {socials.slice(0, 10).map((s) => (
                  <li key={s.key}>
                    <ExtLink href={s.url} title={s.title} subject={s.id ? { subjectType: 'item', subjectId: s.id } : { subjectType: 'social' }} className="group inline-flex rounded-full transition hover:no-underline motion-safe:hover:-translate-y-1">
                      <SocialMark platform={s.platform} size="lg" className="shadow-lg ring-2 ring-white/30 transition group-hover:ring-white/70" />
                      <span className="sr-only">{s.title}</span>
                    </ExtLink>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap gap-2 pt-1">
              {p.sections.includes('meetings') && (
                <Button onClick={() => go('meetings')} className="bg-white text-indigo-950 shadow-lg hover:bg-indigo-50">
                  <CalendarClock className="size-4" aria-hidden /> {t('Schedule a meeting')}
                </Button>
              )}
              <Button variant="outline" onClick={onChat} className="border-white/30 bg-white/10 text-white hover:bg-white/20">
                <MessagesSquare className="size-4" aria-hidden /> {t('Chat with us')}
              </Button>
              {p.sections.includes('services') && (
                <Button variant="ghost" onClick={() => go('services')} className="text-white hover:bg-white/10">
                  {t('Our services')} <ArrowRight className="size-4 rtl:-scale-x-100" aria-hidden />
                </Button>
              )}
            </div>
          </div>
          <HudGlobe years={years} countries={flags.length} />
        </div>
        {stats.length > 0 && (
          <dl className="grid grid-cols-2 border-t border-white/10 bg-white/[0.04] backdrop-blur sm:grid-cols-4">
            {stats.map((s, i) => (
              <div key={s.label} className={cn('flex flex-col-reverse px-5 py-4', i > 0 && 'sm:border-s sm:border-white/10')}>
                <dt className="mt-1 ps-9 text-xs text-indigo-100/80">{s.label}</dt>
                <dd className="flex items-center gap-3 text-2xl font-black leading-none">
                  <s.icon className={cn('size-6 shrink-0', s.tone)} aria-hidden />
                  <CountUp value={s.value} />
                </dd>
              </div>
            ))}
          </dl>
        )}
      </section>

      {/* ── Explore: one big tile per section ── */}
      {tiles.length > 0 && (
        <section aria-labelledby="cw-explore">
          <h2 id="cw-explore" className="mb-3 text-lg font-bold">
            {t('Explore')}
          </h2>
          <ul className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
            {tiles.map((s, i) => {
              const Icon = SECTION_ICON[s];
              const n = countOf(s);
              return (
                <li key={s} className="cw-rise" style={{ animationDelay: `${Math.min(i, 10) * 45}ms` }}>
                  <button type="button" onClick={() => go(s)} className="cw-tilt group relative flex h-full w-full flex-col items-start gap-3 overflow-hidden rounded-2xl border border-border bg-surface p-4 text-start shadow-sm hover:shadow-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <span aria-hidden className={cn('absolute -end-8 -top-8 size-24 rounded-full bg-gradient-to-br opacity-15 transition group-hover:scale-150 group-hover:opacity-25', SECTION_TONE[s])} />
                    <span className={cn('relative inline-flex size-12 items-center justify-center rounded-2xl bg-gradient-to-br text-white shadow-lg', SECTION_TONE[s])}>
                      <Icon className="size-6" aria-hidden />
                    </span>
                    <span className="relative">
                      <span className="block font-bold">{t.maybe(CLIENT_SECTION_LABELS[s])}</span>
                      <span className="block text-xs text-muted-foreground">{s === 'meetings' ? t('Pick a free time') : n ? t('{count} to see', { count: n }) : t('Open')}</span>
                    </span>
                    <ArrowRight className="absolute bottom-4 end-4 size-4 text-muted-foreground transition group-hover:translate-x-1 rtl:-scale-x-100" aria-hidden />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {/* ── About ── */}
      {(o.overview || o.description || o.mission || o.vision) && (
        <section className="grid gap-4 lg:grid-cols-3">
          {(o.overview || o.description) && (
            <div className="cw-rise rounded-3xl border border-border bg-surface p-6 shadow-sm lg:col-span-2">
              <h2 className="flex items-center gap-2 text-lg font-bold">
                <Building2 className="size-5 text-indigo-600" aria-hidden /> {t('About {name}', { name: o.brandName })}
              </h2>
              <p className="mt-3 whitespace-pre-wrap leading-relaxed text-foreground/90">{o.overview || o.description}</p>
            </div>
          )}
          <div className="grid gap-4">
            {(
              [
                [t('Mission'), o.mission, Target, 'from-indigo-500 to-sky-500'],
                [t('Vision'), o.vision, Eye, 'from-fuchsia-500 to-violet-600'],
              ] as [string, string | null | undefined, LucideIcon, string][]
            )
              .filter(([, v]) => v)
              .map(([label, value, Icon, tone]) => (
                <div key={label} className="cw-rise cw-tilt relative overflow-hidden rounded-3xl border border-border bg-surface p-5 shadow-sm">
                  <span aria-hidden className={cn('absolute inset-y-0 start-0 w-1.5 bg-gradient-to-b', tone)} />
                  <h3 className="flex items-center gap-2 font-bold">
                    <span className={cn('inline-flex size-8 items-center justify-center rounded-xl bg-gradient-to-br text-white', tone)}>
                      <Icon className="size-4" aria-hidden />
                    </span>
                    {label}
                  </h3>
                  <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed">{value}</p>
                </div>
              ))}
          </div>
        </section>
      )}

      {((o.coreValues?.length ?? 0) > 0 || (o.highlights?.length ?? 0) > 0) && (
        <section className="grid gap-4 md:grid-cols-2">
          {(o.coreValues?.length ?? 0) > 0 && (
            <div className="rounded-3xl border border-border bg-surface p-5 shadow-sm">
              <h3 className="flex items-center gap-2 font-bold">
                <Sparkles className="size-4 text-fuchsia-600" aria-hidden /> {t('Core values')}
              </h3>
              <ul className="mt-3 flex flex-wrap gap-2">
                {o.coreValues!.map((v, i) => (
                  <li key={v} className={cn('rounded-full bg-gradient-to-r px-3.5 py-1.5 text-sm font-semibold text-white shadow-sm', ['from-indigo-500 to-violet-500', 'from-sky-500 to-cyan-500', 'from-fuchsia-500 to-pink-500', 'from-emerald-500 to-teal-500', 'from-amber-500 to-orange-500'][i % 5])}>
                    {v}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {(o.highlights?.length ?? 0) > 0 && (
            <div className="rounded-3xl border border-border bg-surface p-5 shadow-sm">
              <h3 className="flex items-center gap-2 font-bold">
                <Trophy className="size-4 text-amber-500" aria-hidden /> {t('Highlights')}
              </h3>
              <ul className="mt-3 space-y-2 text-sm">
                {o.highlights!.map((v) => (
                  <li key={v} className="flex gap-2">
                    <BadgeCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-hidden /> {v}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {/* ── Business information, as on a company page ── */}
      {facts.length > 0 && (
        <section aria-labelledby="cw-facts">
          <h2 id="cw-facts" className="mb-3 text-lg font-bold">
            {t('Business information')}
          </h2>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {facts.map(([label, value, Icon]) => (
              <div key={label} className="cw-tilt relative rounded-2xl border border-border bg-surface p-4 ps-16 shadow-sm">
                <dt className="text-xs text-muted-foreground">
                  <span className="absolute start-4 top-4 inline-flex size-9 items-center justify-center rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-300">
                    <Icon className="size-4" aria-hidden />
                  </span>
                  {label}
                </dt>
                <dd className="break-words font-semibold">{value}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {/* ── Where we work ── */}
      {flags.length > 0 && (
        <section aria-labelledby="cw-presence" className="rounded-3xl border border-border bg-surface p-5 shadow-sm">
          <h2 id="cw-presence" className="flex items-center gap-2 text-lg font-bold">
            <Globe2 className="size-5 text-emerald-600" aria-hidden /> {t('Where we work')}
          </h2>
          <ul className="mt-3 flex flex-wrap gap-2">
            {flags.map((c) => (
              <li key={c} className="inline-flex items-center gap-2 rounded-full border border-border bg-background px-3 py-1.5 text-sm font-medium shadow-sm">
                <CountryFlag code={c} decorative className="text-lg" /> {countryName(c, t.formatLocale)}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* ── Our people ── */}
      {team.length > 0 && p.sections.includes('team') && (
        <section aria-labelledby="cw-people" className="rounded-3xl border border-border bg-surface p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="cw-people" className="flex items-center gap-2 text-lg font-bold">
              <Users className="size-5 text-sky-600" aria-hidden /> {t('Meet our team')}
            </h2>
            <Button variant="ghost" size="sm" onClick={() => go('team')}>
              {t('See everyone')} <ArrowRight className="size-4 rtl:-scale-x-100" aria-hidden />
            </Button>
          </div>
          <ul className="mt-3 flex flex-wrap gap-4">
            {team.slice(0, 8).map((m) => (
              <li key={m.id} className="flex w-28 flex-col items-center text-center">
                {m.imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={m.imageUrl} alt="" className="size-16 rounded-full object-cover shadow-md ring-2 ring-white" />
                ) : (
                  <span className="inline-flex size-16 items-center justify-center rounded-full bg-gradient-to-br from-sky-500 to-indigo-600 text-lg font-bold text-white shadow-md ring-2 ring-white">
                    {m.title
                      .split(/\s+/)
                      .slice(0, 2)
                      .map((w) => w[0])
                      .join('')
                      .toUpperCase()}
                  </span>
                )}
                <span className="mt-2 line-clamp-1 text-sm font-semibold">{m.title}</span>
                {m.subtitle && <span className="line-clamp-2 text-xs text-muted-foreground">{m.subtitle}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* ── Contact ── */}
      <section className="grid gap-4 rounded-3xl border border-border bg-surface p-5 shadow-sm md:grid-cols-2">
        <div className="space-y-2.5 text-sm">
          <h2 className="text-lg font-bold">{t('Contact')}</h2>
          {o.website && (
            <ExtLink href={o.website} title={o.website} subject={{ subjectType: 'profile' }} className="flex items-center gap-2.5">
              <span className="inline-flex size-8 items-center justify-center rounded-full bg-indigo-500/10 text-indigo-600">
                <Globe2 className="size-4" aria-hidden />
              </span>
              {o.website.replace(/^https?:\/\//, '')}
            </ExtLink>
          )}
          {o.emails?.map((e) => (
            <a key={e.value} href={`mailto:${e.value}`} className="flex items-center gap-2.5 hover:underline">
              <span className="inline-flex size-8 items-center justify-center rounded-full bg-rose-500/10 text-rose-600">
                <Mail className="size-4" aria-hidden />
              </span>
              {e.value}
            </a>
          ))}
          {o.phones?.map((ph) => (
            <a key={ph.value} href={`tel:${ph.value}`} className="flex items-center gap-2.5 hover:underline">
              <span className="inline-flex size-8 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-600">
                <Phone className="size-4" aria-hidden />
              </span>
              {ph.value}
            </a>
          ))}
          {p.teamContacts.length > 0 && <p className="pt-1 text-muted-foreground">{t('Your contacts here: {names}', { names: p.teamContacts.join(', ') })}</p>}
        </div>
        <div className="space-y-2.5 text-sm">
          {o.registeredAddress && (
            <p className="flex gap-2.5">
              {o.registeredAddress.country ? <CountryFlag code={o.registeredAddress.country} decorative className="mt-0.5 text-lg" /> : <MapPin className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />}
              <span>
                <span className="block text-xs font-semibold text-muted-foreground">{o.registeredAddress.label || t('Registered address')}</span>
                {fmtAddress(o.registeredAddress, t.formatLocale)}
              </span>
            </p>
          )}
          {o.offices?.map((a, i) => (
            <p key={i} className="flex gap-2.5">
              {a.country ? <CountryFlag code={a.country} decorative className="mt-0.5 text-lg" /> : <MapPin className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />}
              <span>
                <span className="block text-xs font-semibold text-muted-foreground">{a.label || t('Office')}</span>
                {fmtAddress(a, t.formatLocale)}
              </span>
            </p>
          ))}
        </div>
      </section>
      <ReactionBar p={p} subject={{ type: 'section', id: 'overview', title: t.maybe(CLIENT_SECTION_LABELS.overview) }} onComment={ctx.onComment} />
    </div>
  );
}
