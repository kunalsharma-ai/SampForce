'use client';

import {
  CLIENT_SECTION_LABELS,
  type ClientDocument,
  type ClientItem,
  type ClientPresentation,
  type ClientSection,
  CLIENT_MESSAGE_FILE_MAX_BYTES,
  type OrgAddress,
  type OrgSocialPlatform,
  parseVideoUrl,
  SOCIAL_PLATFORM_LABELS,
} from '@dealflow/types';
import { Button, cn, Dialog, DialogContent, DialogDescription, DialogTitle, Field, Input } from '@dealflow/ui';
import {
  BadgeCheck,
  Briefcase,
  Building2,
  CalendarClock,
  Download,
  ExternalLink,
  Eye,
  FileText,
  FolderOpen,
  Globe2,
  KeyRound,
  Landmark,
  Layers,
  Lock,
  LogOut,
  Mail,
  MapPin,
  Menu,
  MessagesSquare,
  Paperclip,
  Phone,
  Play,
  Presentation,
  Search,
  Send,
  Share2,
  Sparkles,
  Target,
  Trophy,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react';
import * as React from 'react';
import { SocialMark } from '@/components/client-workspace/brand-icon';
import { Textarea } from '@/components/crm/select';
import { FileTypeIcon, formatSize } from '@/components/my-organization/parts';
import { heartbeat, portalFileUrl, portalMessageFileUrl, reportEvent, useClientMe, useClientPresentation, usePortalMessages, usePortalMutations } from '@/lib/client-workspace';
import { useT } from '@/lib/i18n';
import { Bubble } from '../chat';
import { Booking } from './booking';
import { CommentsDialog, ReactionBar, type Subject } from './feedback';
import { ClientLogin, MonitoringNote } from './login';

const SECTION_ICON: Record<ClientSection, LucideIcon> = {
  overview: Building2,
  services: Briefcase,
  case_studies: Trophy,
  legal: Landmark,
  credentials: BadgeCheck,
  presentations: Presentation,
  platforms: Layers,
  team: Users,
  media: Play,
  additional: FolderOpen,
  social: Share2,
  meetings: CalendarClock,
};

/** /client-workspace: the sign-in when signed out, the organisation's read-only page when signed in. */
export function ClientPortal() {
  const t = useT();
  const me = useClientMe();
  if (me.isPending) return <p className="p-10 text-center text-sm text-muted-foreground">{t('Loading…')}</p>;
  if (me.isError) return <p className="m-10 rounded-xl border border-critical/40 bg-critical/5 p-4 text-sm">{t('Could not load. Refresh to try again.')}</p>;
  if (!me.data) return <ClientLogin />;
  return <SignedIn />;
}

function SignedIn() {
  const t = useT();
  const p = useClientPresentation(true);
  const m = usePortalMutations();
  const [section, setSection] = React.useState<ClientSection>('overview');
  const [q, setQ] = React.useState('');
  const [menu, setMenu] = React.useState(false);
  const [chat, setChat] = React.useState(false);
  const [unread, setUnread] = React.useState(0);
  const [commenting, setCommenting] = React.useState<Subject | null>(null);
  const [preview, setPreview] = React.useState<ClientDocument | null>(null);
  const [changing, setChanging] = React.useState(false);

  React.useEffect(() => setUnread(p.data?.unreadMessages ?? 0), [p.data?.unreadMessages]);
  // What the client opens is recorded (disclosed on the sign-in page and in the footer).
  React.useEffect(() => {
    if (p.data) reportEvent({ type: 'section_view', section });
  }, [section, p.data]);
  // Online status: a heartbeat every 30 seconds while the page is visible. Nothing about scrolling or reading time.
  React.useEffect(() => {
    const beat = () => {
      if (document.visibilityState !== 'visible') return;
      void heartbeat(section).then((r) => r && setUnread(r.unreadMessages));
    };
    beat();
    const id = setInterval(beat, 30_000);
    document.addEventListener('visibilitychange', beat);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', beat);
    };
  }, [section]);

  if (p.isPending) return <p className="p-10 text-center text-sm text-muted-foreground">{t('Loading…')}</p>;
  if (p.isError || !p.data) return <p className="m-10 rounded-xl border border-critical/40 bg-critical/5 p-4 text-sm">{t('Could not load. Refresh to try again.')}</p>;
  const data = p.data;
  const org = data.organization;
  const sections = data.sections;
  const go = (s: ClientSection) => {
    setSection(s);
    setQ('');
    setMenu(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const ctx: Ctx = { p: data, onComment: setCommenting, onPreview: setPreview };

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-30 border-b border-border bg-surface/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center gap-3 px-4 py-3">
          <button type="button" className="rounded-lg p-2 hover:bg-muted lg:hidden" onClick={() => setMenu((v) => !v)} aria-label={t('Sections')} aria-expanded={menu}>
            <Menu className="size-5" aria-hidden />
          </button>
          {org.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={org.logoUrl} alt="" className="size-9 rounded-xl border border-border bg-white object-contain p-0.5" />
          ) : (
            <span className="inline-flex size-9 items-center justify-center rounded-xl bg-primary font-bold text-primary-foreground">{org.brandName.slice(0, 1)}</span>
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate font-bold leading-tight">{org.brandName}</p>
            <p className="truncate text-xs text-muted-foreground">{t('Prepared for {name}', { name: data.me.client.brandName ?? data.me.client.companyName })}</p>
          </div>
          <label className="relative hidden w-72 md:block">
            <span className="sr-only">{t('Search')}</span>
            <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search documents and pages')} className="ps-9" />
          </label>
          <Button variant="outline" onClick={() => setChat(true)} className="relative">
            <MessagesSquare className="size-4" aria-hidden /> <span className="hidden sm:inline">{t('Chat with us')}</span>
            {unread > 0 && <span className="absolute -end-1.5 -top-1.5 min-w-5 rounded-full bg-rose-500 px-1 text-xs font-bold text-white">{unread}</span>}
          </Button>
          <Button variant="ghost" size="icon" onClick={() => setChanging(true)} aria-label={t('Change password')} title={t('Change password')}>
            <KeyRound className="size-4" aria-hidden />
          </Button>
          <Button variant="ghost" size="icon" onClick={() => m.logout.mutate()} aria-label={t('Sign out')} title={t('Sign out')}>
            <LogOut className="size-4" aria-hidden />
          </Button>
        </div>
        <div className="px-4 pb-3 md:hidden">
          <label className="relative block">
            <span className="sr-only">{t('Search')}</span>
            <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search documents and pages')} className="ps-9" />
          </label>
        </div>
      </header>

      <div className="mx-auto grid max-w-7xl gap-6 px-4 py-6 lg:grid-cols-[15rem_1fr]">
        <nav aria-label={t('Sections')} className={cn('lg:sticky lg:top-20 lg:block lg:self-start', menu ? 'block' : 'hidden')}>
          <ul className="space-y-1 rounded-2xl border border-border bg-surface p-2 shadow-sm">
            {sections.map((s) => {
              const Icon = SECTION_ICON[s];
              return (
                <li key={s}>
                  <button
                    type="button"
                    onClick={() => go(s)}
                    aria-current={section === s && !q ? 'page' : undefined}
                    className={cn('flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-start text-sm font-medium transition', section === s && !q ? 'bg-primary text-primary-foreground shadow' : 'text-muted-foreground hover:bg-muted hover:text-foreground')}
                  >
                    <Icon className="size-4 shrink-0" aria-hidden /> {t.maybe(CLIENT_SECTION_LABELS[s])}
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>
        <main className="min-w-0 space-y-6">
          {q.trim() ? <SearchResults ctx={ctx} q={q.trim()} /> : <SectionView ctx={ctx} section={section} go={go} />}
          <footer className="pt-6">
            <MonitoringNote />
          </footer>
        </main>
      </div>

      {chat && <ChatDrawer onClose={() => setChat(false)} onRead={() => setUnread(0)} />}
      {commenting && <CommentsDialog subject={commenting} onClose={() => setCommenting(null)} />}
      {preview && <PreviewDialog ctx={ctx} d={preview} onClose={() => setPreview(null)} />}
      {changing && <ChangePasswordDialog onClose={() => setChanging(false)} />}
    </div>
  );
}

type Ctx = { p: ClientPresentation; onComment: (s: Subject) => void; onPreview: (d: ClientDocument) => void };

function SectionHeading({ section, text }: { section: ClientSection; text?: string | null }) {
  const t = useT();
  const Icon = SECTION_ICON[section];
  return (
    <div className="flex items-start gap-3">
      <span className="inline-flex size-11 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary">
        <Icon className="size-5" aria-hidden />
      </span>
      <div>
        <h2 className="text-2xl font-extrabold tracking-tight">{t.maybe(CLIENT_SECTION_LABELS[section])}</h2>
        {text && <p className="text-sm text-muted-foreground">{text}</p>}
      </div>
    </div>
  );
}

function SectionView({ ctx, section, go }: { ctx: Ctx; section: ClientSection; go: (s: ClientSection) => void }) {
  const t = useT();
  const { p } = ctx;
  const items = p.items.filter((i) => i.section === section && i.kind !== 'product_family');
  const docs = p.documents.filter((d) => d.section === section);
  if (section === 'overview') return <Overview ctx={ctx} go={go} />;
  if (section === 'meetings')
    return (
      <div className="space-y-5">
        <SectionHeading section="meetings" text={t('Choose a free time. The team confirms it and sends the meeting link.')} />
        <Booking types={p.meetingTypes} />
      </div>
    );
  if (section === 'social') return <Social ctx={ctx} />;
  return (
    <div className="space-y-5">
      <SectionHeading section={section} />
      <div className="flex justify-end">
        <ReactionBar p={p} subject={{ type: 'section', id: section, title: t.maybe(CLIENT_SECTION_LABELS[section]) }} onComment={ctx.onComment} />
      </div>
      {items.length > 0 && (
        <ul className={cn('grid gap-4', section === 'team' ? 'sm:grid-cols-2 xl:grid-cols-3' : 'md:grid-cols-2')}>
          {items.map((i) => (
            <ItemCard key={i.id} ctx={ctx} item={i} />
          ))}
        </ul>
      )}
      {docs.length > 0 && <DocumentGrid ctx={ctx} docs={docs} />}
      {!items.length && !docs.length && <p className="rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">{t('Nothing here yet.')}</p>}
    </div>
  );
}

const fmtAddress = (a: OrgAddress | null | undefined) => (a ? [a.address, a.city, a.state, a.postalCode, a.country].filter(Boolean).join(', ') : '');

function Overview({ ctx, go }: { ctx: Ctx; go: (s: ClientSection) => void }) {
  const t = useT();
  const { p } = ctx;
  const o = p.organization;
  const facts = [
    o.industry ? [t('Industry'), o.industry] : null,
    o.specialization ? [t('Specialization'), o.specialization] : null,
    o.foundedYear ? [t('Established'), String(o.foundedYear)] : null,
    o.companySize ? [t('Company size'), o.companySize] : o.employeeCount ? [t('Company size'), t('{count} people', { count: o.employeeCount })] : null,
    o.registrationNumber ? [t('Registration'), o.registrationNumber] : null,
    o.cinNumber ? [t('CIN'), o.cinNumber] : null,
    o.gstNumber ? [t('GST number'), o.gstNumber] : null,
  ].filter((x): x is [string, string] => !!x);
  const story: [string, string | null | undefined, LucideIcon][] = [
    [t('Mission'), o.mission, Target],
    [t('Vision'), o.vision, Eye],
  ];
  return (
    <div className="space-y-6">
      <section className="relative overflow-hidden rounded-3xl border border-border bg-surface p-6 shadow-sm sm:p-8">
        <div aria-hidden className="absolute inset-x-0 top-0 h-40 bg-gradient-to-r from-primary/20 via-violet-500/15 to-transparent [mask-image:linear-gradient(to_bottom,black,transparent)]" />
        <div className="relative space-y-3">
          {p.welcome && <p className="inline-block rounded-full bg-primary/10 px-3 py-1 text-sm font-medium text-primary">{p.welcome}</p>}
          <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">{o.brandName}</h1>
          {o.tagline && <p className="text-lg text-muted-foreground">{o.tagline}</p>}
          {(o.overview || o.description) && <p className="max-w-3xl whitespace-pre-wrap leading-relaxed">{o.overview || o.description}</p>}
          <div className="flex flex-wrap gap-2 pt-1">
            {p.sections.includes('services') && (
              <Button onClick={() => go('services')}>
                <Briefcase className="size-4" aria-hidden /> {t('Our services')}
              </Button>
            )}
            {p.sections.includes('meetings') && (
              <Button variant="outline" onClick={() => go('meetings')}>
                <CalendarClock className="size-4" aria-hidden /> {t('Schedule a meeting')}
              </Button>
            )}
          </div>
        </div>
      </section>
      {facts.length > 0 && (
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {facts.map(([label, value]) => (
            <div key={label} className="rounded-2xl border border-border bg-surface p-4 shadow-sm">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="mt-0.5 font-semibold">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {story.some(([, v]) => v) && (
        <div className="grid gap-4 md:grid-cols-2">
          {story
            .filter(([, v]) => v)
            .map(([label, value, Icon]) => (
              <section key={label} className="rounded-2xl border border-border bg-surface p-5 shadow-sm">
                <h3 className="flex items-center gap-2 font-semibold">
                  <Icon className="size-4 text-primary" aria-hidden /> {label}
                </h3>
                <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed">{value}</p>
              </section>
            ))}
        </div>
      )}
      {((o.coreValues?.length ?? 0) > 0 || (o.highlights?.length ?? 0) > 0) && (
        <div className="grid gap-4 md:grid-cols-2">
          {(o.coreValues?.length ?? 0) > 0 && (
            <section className="rounded-2xl border border-border bg-surface p-5 shadow-sm">
              <h3 className="flex items-center gap-2 font-semibold">
                <Sparkles className="size-4 text-primary" aria-hidden /> {t('Core values')}
              </h3>
              <ul className="mt-2 flex flex-wrap gap-1.5">
                {o.coreValues!.map((v) => (
                  <li key={v} className="rounded-full bg-primary/10 px-3 py-1 text-sm font-medium text-primary">
                    {v}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {(o.highlights?.length ?? 0) > 0 && (
            <section className="rounded-2xl border border-border bg-surface p-5 shadow-sm">
              <h3 className="flex items-center gap-2 font-semibold">
                <Trophy className="size-4 text-amber-600" aria-hidden /> {t('Highlights')}
              </h3>
              <ul className="mt-2 space-y-1.5 text-sm">
                {o.highlights!.map((v) => (
                  <li key={v} className="flex gap-2">
                    <BadgeCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-hidden /> {v}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
      <section className="grid gap-4 rounded-2xl border border-border bg-surface p-5 shadow-sm md:grid-cols-2">
        <div className="space-y-2 text-sm">
          <h3 className="font-semibold">{t('Contact')}</h3>
          {o.website && (
            <ExtLink href={o.website} title={o.website} subject={{ subjectType: 'profile' }} className="flex items-center gap-2">
              <Globe2 className="size-4 text-muted-foreground" aria-hidden /> {o.website.replace(/^https?:\/\//, '')}
            </ExtLink>
          )}
          {o.emails?.map((e) => (
            <a key={e.value} href={`mailto:${e.value}`} className="flex items-center gap-2 hover:underline">
              <Mail className="size-4 text-muted-foreground" aria-hidden /> {e.value}
            </a>
          ))}
          {o.phones?.map((ph) => (
            <a key={ph.value} href={`tel:${ph.value}`} className="flex items-center gap-2 hover:underline">
              <Phone className="size-4 text-muted-foreground" aria-hidden /> {ph.value}
            </a>
          ))}
        </div>
        <div className="space-y-2 text-sm">
          {o.registeredAddress && (
            <p className="flex gap-2">
              <MapPin className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span>
                <span className="block text-xs text-muted-foreground">{t('Registered address')}</span>
                {fmtAddress(o.registeredAddress)}
              </span>
            </p>
          )}
          {o.offices?.map((a, i) => (
            <p key={i} className="flex gap-2">
              <MapPin className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span>
                <span className="block text-xs text-muted-foreground">{a.label || t('Office')}</span>
                {fmtAddress(a)}
              </span>
            </p>
          ))}
          {(o.geographicPresence?.length ?? 0) > 0 && (
            <p className="flex gap-2">
              <Globe2 className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span>
                <span className="block text-xs text-muted-foreground">{t('Geographic presence')}</span>
                {o.geographicPresence!.join(', ')}
              </span>
            </p>
          )}
        </div>
      </section>
      {p.teamContacts.length > 0 && <p className="text-sm text-muted-foreground">{t('Your contacts here: {names}', { names: p.teamContacts.join(', ') })}</p>}
      <ReactionBar p={p} subject={{ type: 'section', id: 'overview', title: t.maybe(CLIENT_SECTION_LABELS.overview) }} onComment={ctx.onComment} />
    </div>
  );
}

/** A link that opens in a new tab and is recorded as "opened a link". */
function ExtLink({ href, title, subject, className, children }: { href: string; title: string; subject: { subjectType: 'item' | 'document' | 'profile' | 'social'; subjectId?: string }; className?: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer noopener" className={cn('hover:underline', className)} onClick={() => reportEvent({ type: 'link_click', url: href.slice(0, 1000), title: title.slice(0, 200), ...subject })}>
      {children}
    </a>
  );
}

function VideoBox({ item, url }: { item: ClientItem; url: string }) {
  const t = useT();
  const [playing, setPlaying] = React.useState(false);
  const v = parseVideoUrl(url);
  if (!v)
    return (
      <ExtLink href={url} title={item.title} subject={{ subjectType: 'item', subjectId: item.id }} className="inline-flex items-center gap-1 text-sm font-medium text-primary">
        <Play className="size-4" aria-hidden /> {t('Watch the video')} <ExternalLink className="size-3" aria-hidden />
      </ExtLink>
    );
  const thumb = item.imageUrl ?? (v.provider === 'YOUTUBE' && v.videoId ? `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg` : null);
  return playing ? (
    <iframe src={v.embedUrl} title={item.title} className="aspect-video w-full rounded-xl border border-border" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen />
  ) : (
    <button
      type="button"
      onClick={() => {
        setPlaying(true);
        reportEvent({ type: 'video_play', title: item.title.slice(0, 200), subjectType: 'item', subjectId: item.id });
      }}
      className="group relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-xl border border-border bg-gradient-to-br from-slate-800 to-slate-950"
      aria-label={t('Play {title}', { title: item.title })}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {thumb && <img src={thumb} alt="" className="absolute inset-0 size-full object-cover opacity-80 transition group-hover:opacity-100" />}
      <span className="relative inline-flex size-14 items-center justify-center rounded-full bg-white/90 text-slate-900 shadow-lg transition group-hover:scale-110">
        <Play className="ms-1 size-6" aria-hidden />
      </span>
    </button>
  );
}

function ItemCard({ ctx, item }: { ctx: Ctx; item: ClientItem }) {
  const t = useT();
  const { p } = ctx;
  const d = item.details;
  const families = item.kind === 'platform' ? p.items.filter((x) => x.kind === 'product_family' && x.parentId === item.id) : [];
  const docs = p.documents.filter((x) => item.documentIds.includes(x.id));
  const caseStudies = item.kind === 'service' ? p.items.filter((x) => d.caseStudyIds?.includes(x.id)) : [];
  const caseParts: [string, string | null | undefined][] =
    item.kind === 'case_study'
      ? [
          [t('Client challenge'), d.challenge],
          [t('Our approach'), d.approach],
          [t('Methodology'), d.methodology],
          [t('Execution'), d.execution],
          [t('Deliverables'), d.deliverables],
          [t('Results and outcomes'), d.outcomes],
        ]
      : [];
  const [open, setOpen] = React.useState(false);
  const long = caseParts.some(([, v]) => v) || !!item.body;

  if (item.kind === 'team')
    return (
      <li className="flex gap-3 rounded-2xl border border-border bg-surface p-4 shadow-sm">
        {item.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={item.imageUrl} alt="" className="size-16 shrink-0 rounded-full object-cover" />
        ) : (
          <span className="inline-flex size-16 shrink-0 items-center justify-center rounded-full bg-primary/10 text-lg font-bold text-primary">
            {item.title
              .split(/\s+/)
              .slice(0, 2)
              .map((w) => w[0])
              .join('')
              .toUpperCase()}
          </span>
        )}
        <div className="min-w-0 space-y-0.5 text-sm">
          <p className="font-semibold">{item.title}</p>
          {item.subtitle && <p className="text-muted-foreground">{item.subtitle}</p>}
          {d.department && <p className="text-xs text-muted-foreground">{d.department}</p>}
          {item.summary && <p className="pt-1">{item.summary}</p>}
          <div className="flex flex-wrap gap-2 pt-1 text-xs">
            {d.email && (
              <a href={`mailto:${d.email}`} className="inline-flex items-center gap-1 text-primary hover:underline">
                <Mail className="size-3.5" aria-hidden /> {d.email}
              </a>
            )}
            {d.phone && (
              <a href={`tel:${d.phone}`} className="inline-flex items-center gap-1 text-primary hover:underline">
                <Phone className="size-3.5" aria-hidden /> {d.phone}
              </a>
            )}
            {d.linkedinUrl && (
              <ExtLink href={d.linkedinUrl} title={item.title} subject={{ subjectType: 'item', subjectId: item.id }} className="inline-flex items-center gap-1 text-primary">
                LinkedIn <ExternalLink className="size-3" aria-hidden />
              </ExtLink>
            )}
          </div>
        </div>
      </li>
    );

  return (
    <li className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-5 shadow-sm">
      {item.videoUrl ? <VideoBox item={item} url={item.videoUrl} /> : item.imageUrl && item.kind !== 'platform' ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={item.imageUrl} alt="" className="aspect-video w-full rounded-xl border border-border object-cover" />
      ) : null}
      <div className="flex items-start gap-3">
        {item.kind === 'platform' && item.imageUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={item.imageUrl} alt="" className="size-12 shrink-0 rounded-xl border border-border bg-white object-contain p-1" />
        )}
        <div className="min-w-0 flex-1">
          <h3 className="text-lg font-bold leading-snug">{item.title}</h3>
          {item.subtitle && <p className="text-sm font-medium text-primary">{item.subtitle}</p>}
          {(d.client || d.industry || d.category) && <p className="text-xs text-muted-foreground">{[d.client, d.industry, d.category].filter(Boolean).join(' · ')}</p>}
        </div>
      </div>
      {item.summary && <p className="text-sm leading-relaxed text-muted-foreground">{item.summary}</p>}
      {(d.features?.length ?? 0) > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {d.features!.map((f) => (
            <li key={f} className="rounded-full bg-muted px-2.5 py-0.5 text-xs">
              {f}
            </li>
          ))}
        </ul>
      )}
      {families.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{t('Product families')}</p>
          <ul className="grid gap-2 sm:grid-cols-2">
            {families.map((f) => (
              <li key={f.id} className="rounded-xl border border-border bg-background/60 p-2.5 text-sm">
                <p className="font-medium">{f.title}</p>
                {f.summary && <p className="text-xs text-muted-foreground">{f.summary}</p>}
                {f.url && (
                  <ExtLink href={f.url} title={f.title} subject={{ subjectType: 'item', subjectId: f.id }} className="mt-0.5 inline-flex items-center gap-1 text-xs text-primary">
                    {t('Visit')} <ExternalLink className="size-3" aria-hidden />
                  </ExtLink>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {long && (
        <div>
          {open && (
            <div className="space-y-3 border-t border-border pt-3">
              {item.body && <p className="whitespace-pre-wrap text-sm leading-relaxed">{item.body}</p>}
              {caseParts
                .filter(([, v]) => v)
                .map(([label, v]) => (
                  <div key={label}>
                    <p className="text-xs font-semibold uppercase tracking-wider text-primary">{label}</p>
                    <p className="whitespace-pre-wrap text-sm leading-relaxed">{v}</p>
                  </div>
                ))}
            </div>
          )}
          <button type="button" className="mt-1 text-sm font-medium text-primary hover:underline" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
            {open ? t('Show less') : t('Read more')}
          </button>
        </div>
      )}
      {caseStudies.length > 0 && <p className="text-xs text-muted-foreground">{t('Case studies: {names}', { names: caseStudies.map((c) => c.title).join(', ') })}</p>}
      {(item.url || item.links.length > 0) && (
        <div className="flex flex-wrap gap-2">
          {item.url && (
            <Button asChild size="sm">
              <ExtLink href={item.url} title={item.title} subject={{ subjectType: 'item', subjectId: item.id }}>
                {d.ctaLabel || t('Visit')} <ExternalLink className="size-3.5" aria-hidden />
              </ExtLink>
            </Button>
          )}
          {item.links.map((l) => (
            <Button key={l.url} asChild size="sm" variant="outline">
              <ExtLink href={l.url} title={l.label} subject={{ subjectType: 'item', subjectId: item.id }}>
                {l.label} <ExternalLink className="size-3.5" aria-hidden />
              </ExtLink>
            </Button>
          ))}
        </div>
      )}
      {docs.length > 0 && (
        <ul className="space-y-1.5">
          {docs.map((doc) => (
            <li key={doc.id}>
              <button type="button" onClick={() => ctx.onPreview(doc)} className="flex w-full items-center gap-2 rounded-lg border border-border bg-background/60 px-2.5 py-1.5 text-start text-sm hover:border-primary/40">
                <FileText className="size-4 text-muted-foreground" aria-hidden /> <span className="truncate">{doc.title}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <ReactionBar p={p} subject={{ type: 'item', id: item.id, title: item.title }} onComment={ctx.onComment} className="mt-auto border-t border-border pt-3" />
    </li>
  );
}

function DocumentGrid({ ctx, docs }: { ctx: Ctx; docs: ClientDocument[] }) {
  const t = useT();
  const m = usePortalMutations();
  return (
    <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {docs.map((d) => (
        <li key={d.id} className="flex flex-col gap-2 rounded-2xl border border-border bg-surface p-4 shadow-sm">
          <div className="flex items-start gap-3">
            {d.locked ? (
              <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                <Lock className="size-5" aria-hidden />
              </span>
            ) : d.fileName ? (
              <FileTypeIcon contentType={d.contentType ?? ''} fileName={d.fileName} />
            ) : (
              <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-sky-500/10 text-sky-700">
                <ExternalLink className="size-5" aria-hidden />
              </span>
            )}
            <div className="min-w-0 flex-1">
              <p className="font-semibold leading-snug">{d.title}</p>
              <p className="text-xs text-muted-foreground">
                {t.maybe(d.categoryLabel)}
                {d.sizeBytes > 0 && ` · ${formatSize(d.sizeBytes)}`}
                {d.expiryDate && ` · ${t('valid until {date}', { date: d.expiryDate })}`}
              </p>
            </div>
          </div>
          {d.description && <p className="line-clamp-3 text-sm text-muted-foreground">{d.description}</p>}
          <div className="mt-auto flex flex-wrap gap-2">
            {d.locked ? (
              d.requested ? (
                <span className="text-sm text-muted-foreground">{t('Access asked for. The team will answer.')}</span>
              ) : (
                <Button size="sm" variant="outline" onClick={() => m.requestAccess.mutate({ id: d.id })} disabled={m.requestAccess.isPending}>
                  <KeyRound className="size-4" aria-hidden /> {t('Ask for access')}
                </Button>
              )
            ) : d.externalUrl ? (
              <Button size="sm" asChild>
                <ExtLink href={d.externalUrl} title={d.title} subject={{ subjectType: 'document', subjectId: d.id }}>
                  {t('Open')} <ExternalLink className="size-3.5" aria-hidden />
                </ExtLink>
              </Button>
            ) : (
              <>
                {d.previewable && (
                  <Button size="sm" onClick={() => ctx.onPreview(d)}>
                    <Eye className="size-4" aria-hidden /> {t('View')}
                  </Button>
                )}
                <Button size="sm" variant="outline" asChild>
                  <a href={portalFileUrl(d.id)} download>
                    <Download className="size-4" aria-hidden /> {t('Download')}
                  </a>
                </Button>
              </>
            )}
          </div>
          {!d.locked && <ReactionBar p={ctx.p} subject={{ type: 'document', id: d.id, title: d.title }} onComment={ctx.onComment} className="border-t border-border pt-2" />}
        </li>
      ))}
    </ul>
  );
}

function PreviewDialog({ ctx, d, onClose }: { ctx: Ctx; d: ClientDocument; onClose: () => void }) {
  const t = useT();
  const url = portalFileUrl(d.id, true);
  const kind = d.contentType ?? '';
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="top-[3%] max-h-[94vh] max-w-5xl overflow-y-auto p-5">
        <DialogTitle className="pe-8 text-lg font-semibold">{d.title}</DialogTitle>
        <DialogDescription className="mb-3 text-sm text-muted-foreground">{t.maybe(d.categoryLabel)}</DialogDescription>
        {d.locked ? (
          <p className="text-sm">{t('This document is restricted.')}</p>
        ) : d.externalUrl ? (
          <ExtLink href={d.externalUrl} title={d.title} subject={{ subjectType: 'document', subjectId: d.id }} className="text-primary">
            {d.externalUrl}
          </ExtLink>
        ) : kind.startsWith('image/') ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url} alt={d.title} className="mx-auto max-h-[70vh] rounded-xl border border-border object-contain" />
        ) : kind.startsWith('video/') ? (
          <video src={url} controls className="max-h-[70vh] w-full rounded-xl border border-border bg-black" onPlay={() => reportEvent({ type: 'video_play', title: d.title.slice(0, 200), subjectType: 'document', subjectId: d.id })} />
        ) : kind.startsWith('audio/') ? (
          <audio src={url} controls className="w-full" />
        ) : (
          <iframe src={url} title={t('Preview of {title}', { title: d.title })} className="h-[70vh] w-full rounded-xl border border-border bg-white" />
        )}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          {!d.locked && <ReactionBar p={ctx.p} subject={{ type: 'document', id: d.id, title: d.title }} onComment={ctx.onComment} />}
          {!d.locked && !d.externalUrl && (
            <Button asChild variant="outline">
              <a href={portalFileUrl(d.id)} download>
                <Download className="size-4" aria-hidden /> {t('Download')}
              </a>
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Social({ ctx }: { ctx: Ctx }) {
  const t = useT();
  const { p } = ctx;
  const fromItems = p.items.filter((i) => i.kind === 'social' && i.url).map((i) => ({ key: i.id, platform: (i.details.platform ?? 'other') as OrgSocialPlatform, url: i.url!, title: i.title, id: i.id as string | undefined }));
  const fromProfile = (p.organization.socialLinks ?? []).filter((s) => !fromItems.some((x) => x.url === s.url)).map((s) => ({ key: s.url, platform: s.platform as OrgSocialPlatform, url: s.url, title: t.maybe(SOCIAL_PLATFORM_LABELS[s.platform]), id: undefined }));
  const all = [...fromItems, ...fromProfile];
  return (
    <div className="space-y-5">
      <SectionHeading section="social" text={t('Follow us and keep in touch.')} />
      {all.length ? (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {all.map((s) => (
            <li key={s.key}>
              <ExtLink href={s.url} title={s.title} subject={s.id ? { subjectType: 'item', subjectId: s.id } : { subjectType: 'social' }} className="flex items-center gap-3 rounded-2xl border border-border bg-surface p-4 shadow-sm transition hover:-translate-y-0.5 hover:no-underline hover:shadow-md">
                <SocialMark platform={s.platform} />
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{s.title}</span>
                  <span className="block truncate text-xs text-muted-foreground">{s.url.replace(/^https?:\/\//, '')}</span>
                </span>
                <ExternalLink className="size-4 text-muted-foreground" aria-hidden />
              </ExtLink>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">{t('Nothing here yet.')}</p>
      )}
    </div>
  );
}

function SearchResults({ ctx, q }: { ctx: Ctx; q: string }) {
  const t = useT();
  const needle = q.toLowerCase();
  const has = (...v: (string | null | undefined)[]) => v.some((x) => x?.toLowerCase().includes(needle));
  const items = ctx.p.items.filter((i) => i.kind !== 'social' && has(i.title, i.subtitle, i.summary, i.body));
  const docs = ctx.p.documents.filter((d) => has(d.title, d.description, d.categoryLabel, ...d.tags));
  return (
    <div className="space-y-5">
      <h2 className="text-xl font-bold">{t('Results for “{q}”', { q })}</h2>
      {items.length > 0 && (
        <ul className="grid gap-4 md:grid-cols-2">
          {items.map((i) => (
            <ItemCard key={i.id} ctx={ctx} item={i} />
          ))}
        </ul>
      )}
      {docs.length > 0 && <DocumentGrid ctx={ctx} docs={docs} />}
      {!items.length && !docs.length && <p className="text-sm text-muted-foreground">{t('Nothing matches. Try another word, or ask us in the chat.')}</p>}
    </div>
  );
}

function ChatDrawer({ onClose, onRead }: { onClose: () => void; onRead: () => void }) {
  const t = useT();
  const msgs = usePortalMessages(true);
  const m = usePortalMutations();
  const [body, setBody] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const end = React.useRef<HTMLDivElement>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
    if (msgs.data) onRead();
  }, [msgs.data, onRead]);
  const send = () => {
    if (!body.trim()) return;
    setError(null);
    void m.send.mutateAsync(body.trim()).then(() => setBody(''), (e: Error) => setError(e.message));
  };
  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/30" onClick={onClose}>
      <aside role="dialog" aria-modal="true" aria-label={t('Chat with us')} className="flex h-full w-full max-w-md flex-col bg-surface shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <header className="flex items-center gap-2 border-b border-border p-4">
          <MessagesSquare className="size-5 text-primary" aria-hidden />
          <p className="flex-1 font-semibold">{t('Chat with us')}</p>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 hover:bg-muted" aria-label={t('Close')}>
            <X className="size-5" aria-hidden />
          </button>
        </header>
        <div className="flex-1 space-y-2 overflow-y-auto p-4">
          {msgs.data?.length === 0 && <p className="text-center text-sm text-muted-foreground">{t('Ask us anything. The team answers here, and by email if you are away.')}</p>}
          {msgs.data?.map((msg) => <Bubble key={msg.id} msg={msg} mine={msg.fromClient} url={msg.file ? portalMessageFileUrl(msg.id) : null} />)}
          <div ref={end} />
        </div>
        <form
          className="space-y-2 border-t border-border p-3"
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          <Textarea
            rows={2}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
            placeholder={t('Write a message')}
            aria-label={t('Message')}
          />
          {error && (
            <p role="alert" className="text-xs text-critical">
              {error}
            </p>
          )}
          <div className="flex justify-between">
            <input
              ref={fileRef}
              type="file"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                if (file.size > CLIENT_MESSAGE_FILE_MAX_BYTES) return setError(t('Files can be up to {size}.', { size: formatSize(CLIENT_MESSAGE_FILE_MAX_BYTES) }));
                void m.sendFile.mutateAsync({ file, body: body.trim() || undefined }).then(() => setBody(''), (err: Error) => setError(err.message));
              }}
            />
            <Button type="button" variant="ghost" size="sm" onClick={() => fileRef.current?.click()} disabled={m.sendFile.isPending}>
              <Paperclip className="size-4" aria-hidden /> {t('Attach a file')}
            </Button>
            <Button type="submit" size="sm" disabled={!body.trim() || m.send.isPending}>
              <Send className="size-4" aria-hidden /> {t('Send')}
            </Button>
          </div>
        </form>
      </aside>
    </div>
  );
}

function ChangePasswordDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const m = usePortalMutations();
  const [current, setCurrent] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState(false);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md p-6">
        <DialogTitle className="text-lg font-semibold">{t('Change password')}</DialogTitle>
        <DialogDescription className="mb-3 text-sm text-muted-foreground">{t('Your other sessions are signed out.')}</DialogDescription>
        {done ? (
          <div className="space-y-3">
            <p className="text-sm">{t('Your password is changed.')}</p>
            <Button onClick={onClose}>{t('Done')}</Button>
          </div>
        ) : (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              setError(null);
              void m.changePassword.mutateAsync({ current, password }).then(
                () => setDone(true),
                (err: Error) => setError(err.message),
              );
            }}
          >
            <Field id="cp-current" label={t('Current password')}>
              <Input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required />
            </Field>
            <Field id="cp-new" label={t('New password')} hint={t('At least {count} characters.', { count: 10 })}>
              <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" required />
            </Field>
            {error && (
              <p role="alert" className="text-sm text-critical">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={onClose}>
                {t('Cancel')}
              </Button>
              <Button type="submit" disabled={!current || password.length < 10 || m.changePassword.isPending}>
                {t('Change password')}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
