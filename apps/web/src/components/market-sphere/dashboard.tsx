'use client';

import { MS_UNCLASSIFIED, type MsOverview } from '@dealflow/types';
import { Skeleton } from '@dealflow/ui';
import { AlertTriangle, AtSign, Bookmark, Building, Building2, CheckCircle2, Contact, Layers, MailX, Megaphone, Tag } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import * as React from 'react';
import { Area, AreaChart, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { axisTick, tooltipStyle } from '@/components/command-center/chart-card';
import { relativeTime } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { useSegments, useSphereOverview } from '@/lib/market-sphere';
import { usePreferences } from '@/stores/preferences';
import { JumpSearch } from './explorer';
import { accentOf, BarList, directoryHref, fmt, StatCard } from './sphere-parts';

const enc = (k: string, v: string) => `?${new URLSearchParams({ [k]: v }).toString()}`;

export function SphereDashboard() {
  const o = useSphereOverview();
  if (o.isLoading || !o.data) return <Skeleton className="h-[36rem]" />;
  return <DashboardBody o={o.data} />;
}

function DashboardBody({ o }: { o: MsOverview }) {
  const t = useT();
  const router = useRouter();
  const animate = usePreferences((s) => s.appearance.motion !== 'off' && s.appearance.motion !== 'minimal');
  const segments = useSegments();
  const c = o.cards;
  const industries = o.industries.filter((r) => r.name !== MS_UNCLASSIFIED);
  const donut = industries.slice(0, 8).map((r) => ({ name: r.name, value: r.contacts, companies: r.companies }));
  const rest = industries.slice(8).reduce((n, r) => n + r.contacts, 0);
  if (rest) donut.push({ name: t('Other industries'), value: rest, companies: industries.slice(8).reduce((n, r) => n + r.companies, 0) });
  return (
    <div className="space-y-6">
      <JumpSearch className="sm:w-[28rem]" />
      <section aria-labelledby="ms-overview">
        <h2 id="ms-overview" className="mb-3 text-base font-semibold">
          {t('Contact database overview')}
        </h2>
        <ul className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
          {(
            [
              [Building, t('Total industries'), c.industries, '/app/market-sphere/industries', '#22d3ee'],
              [Building2, t('Total companies'), c.companies, '/app/companies', '#60a5fa'],
              [Layers, t('Total departments'), c.departments, '/app/market-sphere/departments', '#a78bfa'],
              [Tag, t('Total job titles'), c.titles, '/app/market-sphere/titles', '#f472b6'],
              [Contact, t('Total contacts'), c.contacts, '/app/market-sphere/directory', '#34d399'],
              [CheckCircle2, t('Contacts with valid email'), c.validEmails, '/app/market-sphere/directory?email=with', '#10b981'],
              [MailX, t('Contacts missing email'), c.missingEmails, '/app/market-sphere/directory?email=missing', '#f59e0b'],
              [AtSign, t('Available for campaign targeting'), c.withEmail, '/app/market-sphere/targeting', '#2dd4bf'],
              [Bookmark, t('Saved contact segments'), c.segments, '/app/market-sphere/segments', '#fb7185'],
              [Megaphone, t('Campaign-eligible contacts'), c.eligible, '/app/market-sphere/directory?eligibility=eligible', '#22c55e'],
            ] as const
          ).map(([icon, label, value, href, accent]) => (
            <li key={label}>
              <StatCard icon={icon} label={label} value={value} href={href} accent={accent} />
            </li>
          ))}
        </ul>
        {(o.unclassified.industry > 0 || o.unclassified.department > 0 || o.unclassified.title > 0) && (
          <p className="mt-3 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <AlertTriangle className="size-4 text-warning" aria-hidden />
            {t('Not classified yet: {industry} without an industry, {department} without a department, {title} without a job title.', { industry: fmt(o.unclassified.industry), department: fmt(o.unclassified.department), title: fmt(o.unclassified.title) })}
            <Link href="/app/market-sphere/settings" className="text-primary hover:underline">
              {t('See how to fix')}
            </Link>
          </p>
        )}
      </section>

      <section aria-labelledby="ms-industry-cards" className="space-y-3">
        <div className="flex items-end justify-between gap-2">
          <h2 id="ms-industry-cards" className="text-base font-semibold">
            {t('Industries')}
          </h2>
          <Link href="/app/market-sphere/industries" className="text-sm text-primary hover:underline">
            {t('Open the Industry Explorer')}
          </Link>
        </div>
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
          {industries.slice(0, 12).map((r) => (
            <li key={r.name}>
              <Link href={`/app/market-sphere/industries${enc('industries', r.name)}`} className="ms-tilt relative block h-full overflow-hidden rounded-xl border border-border bg-surface p-3 outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <span aria-hidden className="absolute inset-x-0 top-0 h-1" style={{ background: accentOf(r.name) }} />
                <span className="line-clamp-2 text-sm font-semibold leading-snug">{r.name}</span>
                <span className="mt-2 block text-xl font-semibold tabular-nums">{fmt(r.contacts)}</span>
                <span className="block text-[11px] text-muted-foreground">{t('{companies} companies · {departments} departments', { companies: fmt(r.companies), departments: fmt(r.departments) })}</span>
              </Link>
            </li>
          ))}
          {!industries.length && <li className="col-span-full rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">{t('Add industries to your companies to see them here.')}</li>}
        </ul>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title={t('Contacts by industry')}>
          <BarList label={t('Contacts by industry')} rows={o.industries.map((r) => ({ name: r.name, value: r.contacts }))} onPick={(n) => router.push(`/app/market-sphere/industries${enc('industries', n)}`)} />
        </Panel>
        <Panel title={t('Contacts by department')}>
          <BarList label={t('Contacts by department')} rows={o.departments.map((r) => ({ name: r.name, value: r.contacts }))} onPick={(n) => router.push(`/app/market-sphere/departments${enc('departments', n)}`)} />
        </Panel>
        <Panel title={t('Contacts by job title')}>
          <BarList label={t('Contacts by job title')} rows={o.titles.map((r) => ({ name: r.name, value: r.contacts }))} onPick={(n) => router.push(`/app/market-sphere/titles${enc('titles', n)}`)} />
        </Panel>
        <Panel title={t('Contacts by company')}>
          <BarList
            label={t('Contacts by company')}
            rows={o.companies.map((r) => ({ name: r.name, value: r.contacts }))}
            onPick={(n) => {
              const id = o.companies.find((r) => r.name === n)?.companyId;
              if (id) router.push(directoryHref({ companyIds: [id] }));
            }}
          />
        </Panel>
        <Panel title={t('Companies and contacts by industry')}>
          {donut.length ? (
            <div className="grid items-center gap-3 sm:grid-cols-[12rem_minmax(0,1fr)]">
              <div className="h-48" role="img" aria-label={t('Donut chart of contacts by industry')}>
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={donut} dataKey="value" nameKey="name" innerRadius="58%" outerRadius="95%" paddingAngle={2} isAnimationActive={animate} onClick={(d: { name?: string }) => d.name && industries.some((r) => r.name === d.name) && router.push(`/app/market-sphere/industries${enc('industries', d.name)}`)}>
                      {donut.map((d) => (
                        <Cell key={d.name} fill={accentOf(d.name)} className="cursor-pointer" aria-label={`${d.name}: ${fmt(d.value)}`} />
                      ))}
                    </Pie>
                    <Tooltip contentStyle={tooltipStyle} formatter={(v: number) => fmt(v)} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <table className="w-full text-xs">
                <caption className="sr-only">{t('Companies and contacts by industry')}</caption>
                <thead className="text-muted-foreground">
                  <tr>
                    <th scope="col" className="py-1 text-start font-medium">{t('Industry')}</th>
                    <th scope="col" className="py-1 text-end font-medium">{t('Companies')}</th>
                    <th scope="col" className="py-1 text-end font-medium">{t('Contacts')}</th>
                  </tr>
                </thead>
                <tbody>
                  {donut.map((d) => (
                    <tr key={d.name} className="border-t border-border">
                      <td className="max-w-40 truncate py-1">
                        <span aria-hidden className="me-1.5 inline-block size-2 rounded-full" style={{ background: accentOf(d.name) }} />
                        {d.name}
                      </td>
                      <td className="py-1 text-end tabular-nums">{fmt(d.companies)}</td>
                      <td className="py-1 text-end tabular-nums">{fmt(d.value)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="py-6 text-center text-sm text-muted-foreground">{t('Nothing to show yet.')}</p>
          )}
        </Panel>
        <Panel title={t('New contacts by month')}>
          <div className="h-48" role="img" aria-label={t('Area chart of new contacts in the last 12 months')}>
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={o.growth} margin={{ left: 0, right: 8, top: 8 }}>
                <defs>
                  <linearGradient id="msGrowth" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor="#22d3ee" stopOpacity={0.5} />
                    <stop offset="1" stopColor="#22d3ee" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <XAxis dataKey="month" tick={axisTick} tickLine={false} axisLine={false} minTickGap={12} />
                <YAxis allowDecimals={false} tick={axisTick} tickLine={false} axisLine={false} width={36} />
                <Tooltip contentStyle={tooltipStyle} formatter={(v: number) => [fmt(v), t('Contacts')]} />
                <Area type="monotone" dataKey="contacts" stroke="#22d3ee" strokeWidth={2} fill="url(#msGrowth)" isAnimationActive={animate} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <Panel title={t('Recently added contacts')}>
          <ul className="divide-y divide-border">
            {o.recent.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 py-2 text-sm">
                <Link href={`/app/contacts/${r.id}`} className="font-medium hover:underline">
                  {r.name}
                </Link>
                <span className="min-w-0 truncate text-muted-foreground">{[r.title === MS_UNCLASSIFIED ? null : r.title, r.company?.name].filter(Boolean).join(' · ')}</span>
                <span className="ms-auto text-xs text-muted-foreground">{relativeTime(r.createdAt)}</span>
              </li>
            ))}
            {!o.recent.length && <li className="py-6 text-center text-sm text-muted-foreground">{t('No contacts yet.')}</li>}
          </ul>
        </Panel>
        <Panel title={t('Saved segments')}>
          <ul className="space-y-2">
            {(segments.data ?? []).slice(0, 5).map((s) => (
              <li key={s.id}>
                <Link href={directoryHref({ segmentId: s.id })} className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted/60">
                  <span className="truncate">{s.name}</span>
                  <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{t('{count} contacts', { count: fmt(s.contacts) })}</span>
                </Link>
              </li>
            ))}
            {!segments.data?.length && <li className="text-sm text-muted-foreground">{t('Save a filter as a segment to find it here.')}</li>}
          </ul>
          <Link href="/app/market-sphere/targeting" className="mt-3 flex items-center gap-2 rounded-lg border border-primary/40 bg-primary/5 px-3 py-2 text-sm font-medium text-primary hover:bg-primary/10">
            <Megaphone className="size-4" aria-hidden /> {t('Quick campaign targeting')}
          </Link>
        </Panel>
      </div>
    </div>
  );
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="min-w-0 rounded-xl border border-border bg-surface p-4">
      <h2 className="mb-3 text-sm font-semibold">{title}</h2>
      {children}
    </section>
  );
}
