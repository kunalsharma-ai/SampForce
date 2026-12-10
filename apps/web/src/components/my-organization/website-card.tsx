'use client';

import { type ClientWebsite, ORG_WEBSITE_CATEGORY_LABELS, type OrgSocialPlatform, type OrgWebsiteSocialLink, SOCIAL_PLATFORM_LABELS } from '@dealflow/types';
import { Button, cn } from '@dealflow/ui';
import { BadgeCheck, CheckCircle2, ChevronDown, ExternalLink, Globe2, Sparkles, Target } from 'lucide-react';
import * as React from 'react';
import { SocialMark } from '@/components/client-workspace/brand-icon';
import { CountryFlag } from '@/components/crm/status-chip';
import { countryName } from '@/components/forms/locale-data';
import { useT } from '@/lib/i18n';

/** What a link on the card reports when opened (the Client Workspace records it as activity). */
export type WebsiteLinkHandler = (url: string, title: string) => void;

const markOf = (s: OrgWebsiteSocialLink): OrgSocialPlatform => (s.platform === 'custom' ? 'other' : s.platform);

/** The brand colour as an rgb() list for gradients, or null to use the theme's primary colour. */
function rgbOf(hex: string | null): string | null {
  if (!hex || !/^#[0-9a-f]{6}$/i.test(hex)) return null;
  const n = Number.parseInt(hex.slice(1), 16);
  return `${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`;
}

/** Black or white text, whichever reads better on the brand colour (WCAG contrast). */
function inkOn(hex: string): string {
  const n = Number.parseInt(hex.slice(1), 16);
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const l = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return (l + 0.05) / 0.05 > 1.05 / (l + 0.05) ? '#111827' : '#ffffff';
}

function Logo({ site, size = 'lg' }: { site: ClientWebsite; size?: 'md' | 'lg' }) {
  const box = size === 'lg' ? 'size-16 text-xl' : 'size-11 text-sm';
  const initials = site.name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
  return site.logoUrl ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={site.logoUrl} alt="" className={cn('shrink-0 rounded-2xl border border-border bg-white object-contain p-1.5 shadow-sm', box)} />
  ) : (
    <span aria-hidden className={cn('inline-flex shrink-0 items-center justify-center rounded-2xl font-extrabold shadow-sm', !site.brandColor && 'bg-primary text-primary-foreground', box)} style={site.brandColor ? { backgroundColor: site.brandColor, color: inkOn(site.brandColor) } : undefined}>
      {initials || <Globe2 className="size-6" />}
    </span>
  );
}

function Link({ href, title, onLink, className, style, label, children }: { href: string; title: string; onLink?: WebsiteLinkHandler; className?: string; style?: React.CSSProperties; label?: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer noopener" aria-label={label} title={label} className={className} style={style} onClick={() => onLink?.(href, title)}>
      {children}
    </a>
  );
}

export function SocialRow({ site, onLink, size = 'sm' }: { site: ClientWebsite; onLink?: WebsiteLinkHandler; size?: 'sm' | 'md' }) {
  const t = useT();
  if (!site.socials.length) return null;
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label={t('{name} on social media', { name: site.name })}>
      {site.socials.map((s) => {
        const name = s.platform === 'custom' ? (s.label ?? t('Link')) : t.maybe(SOCIAL_PLATFORM_LABELS[s.platform]);
        return (
          <li key={`${s.platform}:${s.url}`}>
            <Link href={s.url} title={`${site.name} · ${name}`} onLink={onLink} label={t('{name} on {platform}', { name: site.name, platform: name })} className="block rounded-full transition hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <SocialMark platform={markOf(s)} size={size} />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function Countries({ site, max = 8 }: { site: ClientWebsite; max?: number }) {
  const t = useT();
  if (site.worldwide)
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <Globe2 className="size-3.5" aria-hidden /> {t('Worldwide')}
        {site.countries.length > 0 && ` · ${t('{count} key markets', { count: site.countries.length })}`}
      </span>
    );
  if (!site.countries.length) return null;
  const shown = site.countries.slice(0, max);
  return (
    <span className="flex flex-wrap items-center gap-1" aria-label={t('Countries served: {list}', { list: site.countries.map((c) => countryName(c, t.formatLocale)).join(', ') })}>
      {shown.map((c) => (
        <span key={c} title={countryName(c, t.formatLocale)}>
          <CountryFlag code={c} decorative />
        </span>
      ))}
      {site.countries.length > max && <span className="text-xs text-muted-foreground">+{site.countries.length - max}</span>}
    </span>
  );
}

/**
 * One website or brand as a showcase card: logo, tagline, what it offers, where, its social channels and a Visit
 * button. Used in My Organization (with `actions`) and in the Client Workspace.
 */
export function WebsiteCard({ site, onLink, actions, badge, index = 0 }: { site: ClientWebsite; onLink?: WebsiteLinkHandler; actions?: React.ReactNode; badge?: React.ReactNode; index?: number }) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  const rgb = rgbOf(site.brandColor);
  const accent = rgb ? `rgb(${rgb})` : 'hsl(var(--primary))';
  const soft = rgb ? `rgb(${rgb} / 0.14)` : 'hsl(var(--primary) / 0.14)';
  const detailsId = `site-more-${site.id}`;
  const hasMore = !!site.description || !!site.targetAudience || site.facts.length > 0 || site.features.length > 3 || site.usps.length > 3;
  return (
    <article
      aria-label={site.name}
      className={cn('cw-rise group relative flex flex-col overflow-hidden rounded-3xl border border-border bg-surface shadow-sm transition duration-300 hover:-translate-y-1 hover:shadow-xl', site.status === 'INACTIVE' && 'border-dashed bg-muted/30')}
      style={{ animationDelay: `${Math.min(index, 8) * 60}ms` }}
    >
      <div aria-hidden className="h-24 w-full" style={{ background: `radial-gradient(120% 140% at 0% 0%, ${accent} 0%, transparent 60%), linear-gradient(135deg, ${soft}, transparent)` }} />
      <div className="-mt-10 flex flex-1 flex-col gap-3 px-5 pb-5">
        <div className="flex items-end justify-between gap-3">
          <Logo site={site} />
          <div className="flex flex-wrap justify-end gap-1.5 pb-1">
            {badge}
            <span className="rounded-full border border-border bg-background/80 px-2 py-0.5 text-xs font-medium text-muted-foreground backdrop-blur">{t.maybe(ORG_WEBSITE_CATEGORY_LABELS[site.category])}</span>
          </div>
        </div>
        <div>
          <h3 className="text-lg font-bold leading-tight tracking-tight">{site.name}</h3>
          <Link href={site.url} title={site.name} onLink={onLink} className="text-xs font-medium hover:underline" label={t('Visit {name}', { name: site.name })}>
            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
              <span aria-hidden className="size-1.5 rounded-full" style={{ backgroundColor: accent }} />
              {site.domain}
            </span>
          </Link>
          {site.tagline && <p className="mt-1.5 text-sm font-medium text-foreground/90">{site.tagline}</p>}
        </div>
        {site.shortDescription && <p className="text-sm text-muted-foreground">{site.shortDescription}</p>}
        {(site.features.length > 0 || site.usps.length > 0) && (
          <ul className="space-y-1 text-sm">
            {site.usps.slice(0, 3).map((u) => (
              <li key={`u:${u}`} className="flex gap-2">
                <Sparkles className="mt-0.5 size-4 shrink-0" style={{ color: accent }} aria-hidden />
                <span>{u}</span>
              </li>
            ))}
            {site.features.slice(0, site.usps.length ? 2 : 4).map((f) => (
              <li key={`f:${f}`} className="flex gap-2">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-hidden />
                <span>{f}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-auto space-y-3">
          <Countries site={site} />
          <SocialRow site={site} onLink={onLink} />
          {open && (
            <div id={detailsId} className="cw-rise space-y-3 rounded-2xl border border-border bg-background/60 p-3 text-sm">
              {site.description && <p className="whitespace-pre-line text-muted-foreground">{site.description}</p>}
              {site.targetAudience && (
                <p className="flex gap-2">
                  <Target className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span>
                    <span className="font-medium">{t('Who it is for')}: </span>
                    {site.targetAudience}
                  </span>
                </p>
              )}
              {site.usps.length > 3 && (
                <div>
                  <p className="mb-1 font-medium">{t('Why choose it')}</p>
                  <ul className="list-disc space-y-0.5 ps-5">
                    {site.usps.map((u) => (
                      <li key={u}>{u}</li>
                    ))}
                  </ul>
                </div>
              )}
              {site.features.length > 3 && (
                <div>
                  <p className="mb-1 font-medium">{t('Key features')}</p>
                  <ul className="list-disc space-y-0.5 ps-5">
                    {site.features.map((f) => (
                      <li key={f}>{f}</li>
                    ))}
                  </ul>
                </div>
              )}
              {site.facts.length > 0 && (
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
                  {site.facts.map((f) => (
                    <React.Fragment key={f.label}>
                      <dt className="text-muted-foreground">{f.label}</dt>
                      <dd className="font-medium">{f.value}</dd>
                    </React.Fragment>
                  ))}
                </dl>
              )}
              {site.countries.length > 0 && <p className="text-xs text-muted-foreground">{site.countries.map((c) => countryName(c, t.formatLocale)).join(' · ')}</p>}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={site.url}
              title={site.name}
              onLink={onLink}
              className={cn('inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-sm font-medium shadow-sm transition hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2', !rgb && 'bg-primary text-primary-foreground')}
              style={rgb ? { backgroundColor: accent, color: inkOn(site.brandColor!) } : undefined}
            >
              {t('Visit website')} <ExternalLink className="size-3.5" aria-hidden />
            </Link>
            {hasMore && (
              <Button size="sm" variant="ghost" aria-expanded={open} aria-controls={detailsId} onClick={() => setOpen((v) => !v)}>
                {open ? t('Fewer details') : t('More details')} <ChevronDown className={cn('size-4 transition', open && 'rotate-180')} aria-hidden />
              </Button>
            )}
          </div>
          {actions}
        </div>
      </div>
    </article>
  );
}

/** A compact row for the list layout. */
export function WebsiteRow({ site, onLink, actions, badge }: { site: ClientWebsite; onLink?: WebsiteLinkHandler; actions?: React.ReactNode; badge?: React.ReactNode }) {
  const t = useT();
  return (
    <li className={cn('cw-rise flex flex-wrap items-center gap-4 rounded-2xl border border-border bg-surface p-4 shadow-sm transition hover:shadow-md', site.status === 'INACTIVE' && 'border-dashed bg-muted/30')}>
      <Logo site={site} size="md" />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2">
          <span className="font-semibold">{site.name}</span>
          <span className="text-xs text-muted-foreground">{t.maybe(ORG_WEBSITE_CATEGORY_LABELS[site.category])}</span>
          {badge}
        </p>
        <p className="truncate text-sm text-muted-foreground">{site.tagline ?? site.shortDescription ?? site.domain}</p>
        <div className="mt-1.5 flex flex-wrap items-center gap-3">
          <Countries site={site} max={6} />
          <SocialRow site={site} onLink={onLink} />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" asChild>
          <Link href={site.url} title={site.name} onLink={onLink}>
            <BadgeCheck className="size-4" aria-hidden /> {site.domain}
          </Link>
        </Button>
        {actions}
      </div>
    </li>
  );
}
