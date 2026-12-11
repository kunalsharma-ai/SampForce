'use client';

import {
  CLIENT_SECTION_LABELS,
  type ClientDocument,
  type ClientItem,
  type ClientSection,
  CLIENT_MESSAGE_FILE_MAX_BYTES,
  type ClientFolder,
  type OrgSocialPlatform,
  parseVideoUrl,
  SOCIAL_PLATFORM_LABELS,
} from '@dealflow/types';
import { Button, cn, Dialog, DialogContent, DialogDescription, DialogTitle, Field, Input } from '@dealflow/ui';
import {
  ChevronRight,
  Download,
  ExternalLink,
  Folder,
  Home,
  Eye,
  FileText,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  Menu,
  MessagesSquare,
  Paperclip,
  Phone,
  Play,
  Search,
  Send,
  X,
} from 'lucide-react';
import * as React from 'react';
import { SocialMark } from '@/components/client-workspace/brand-icon';
import { Textarea } from '@/components/crm/select';
import { countryName } from '@/components/forms/locale-data';
import { FileTypeIcon, formatSize } from '@/components/my-organization/parts';
import { WebsiteCard, WebsiteRow } from '@/components/my-organization/website-card';
import { CountryFlag } from '@/components/crm/status-chip';
import { heartbeat, portalFileUrl, portalMessageFileUrl, reportEvent, useClientMe, useClientPresentation, usePortalMessages, usePortalMutations } from '@/lib/client-workspace';
import { useT } from '@/lib/i18n';
import { Bubble } from '../chat';
import { Booking } from './booking';
import { CommentsDialog, ReactionBar, type Subject } from './feedback';
import { ClientLogin, MonitoringNote } from './login';
import { Dashboard } from './dashboard';
import { type Ctx, ExtLink, SECTION_ICON, SECTION_TONE, sectionTitle } from './shared';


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
        <div aria-hidden className="h-1 bg-gradient-to-r from-indigo-500 via-fuchsia-500 to-amber-400" />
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
                    className={cn('flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-start text-sm font-medium transition', section === s && !q ? 'bg-foreground/[0.06] text-foreground shadow-sm ring-1 ring-border' : 'text-muted-foreground hover:bg-muted hover:text-foreground')}
                  >
                    <span className={cn('inline-flex size-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br text-white shadow-sm', SECTION_TONE[s])}>
                      <Icon className="size-4" aria-hidden />
                    </span>
                    {sectionTitle(data, s, t)}
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>
        <main className="min-w-0 space-y-6">
          {q.trim() ? <SearchResults ctx={ctx} q={q.trim()} /> : <SectionView ctx={ctx} section={section} go={go} onChat={() => setChat(true)} />}
          <footer className="pt-6">
            <MonitoringNote />
          </footer>
        </main>
      </div>

      {!chat && (
        <button
          type="button"
          onClick={() => setChat(true)}
          className="fixed bottom-5 end-5 z-30 inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-indigo-600 to-fuchsia-600 px-5 py-3 font-semibold text-white shadow-xl shadow-indigo-600/30 transition hover:-translate-y-0.5 hover:shadow-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          aria-label={unread ? t('Chat with us ({count} new)', { count: unread }) : t('Chat with us')}
        >
          <span className="relative inline-flex">
            {unread > 0 && <span aria-hidden className="cw-pulse-ring absolute inset-0 rounded-full bg-white/60" />}
            <MessagesSquare className="relative size-5" aria-hidden />
          </span>
          <span className="hidden sm:inline">{t('Chat with us')}</span>
          {unread > 0 && <span className="min-w-5 rounded-full bg-white px-1.5 text-xs font-bold text-fuchsia-700">{unread}</span>}
        </button>
      )}
      {chat && <ChatDrawer onClose={() => setChat(false)} onRead={() => setUnread(0)} />}
      {commenting && <CommentsDialog subject={commenting} onClose={() => setCommenting(null)} />}
      {preview && <PreviewDialog ctx={ctx} d={preview} onClose={() => setPreview(null)} />}
      {changing && <ChangePasswordDialog onClose={() => setChanging(false)} />}
    </div>
  );
}

function SectionHeading({ section, text, title }: { section: ClientSection; text?: string | null; title?: string }) {
  const t = useT();
  const Icon = SECTION_ICON[section];
  return (
    <div className="cw-rise relative overflow-hidden rounded-3xl border border-border bg-surface p-5 shadow-sm">
      <div aria-hidden className={cn('absolute -end-16 -top-16 size-48 rounded-full bg-gradient-to-br opacity-20 blur-2xl', SECTION_TONE[section])} />
      <div className="relative flex items-start gap-4">
        <span className={cn('cw-tilt inline-flex size-14 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br text-white shadow-lg', SECTION_TONE[section])}>
          <Icon className="size-7" aria-hidden />
        </span>
        <div>
          <h2 className="text-2xl font-extrabold tracking-tight sm:text-3xl">{title ?? t.maybe(CLIENT_SECTION_LABELS[section])}</h2>
          {text && <p className="mt-0.5 text-sm text-muted-foreground">{text}</p>}
        </div>
      </div>
    </div>
  );
}

function SectionView({ ctx, section, go, onChat }: { ctx: Ctx; section: ClientSection; go: (s: ClientSection) => void; onChat: () => void }) {
  const t = useT();
  const { p } = ctx;
  const items = p.items.filter((i) => i.section === section && i.kind !== 'product_family');
  const docs = p.documents.filter((d) => d.section === section);
  if (section === 'overview') return <Dashboard ctx={ctx} go={go} onChat={onChat} />;
  if (section === 'meetings')
    return (
      <div className="space-y-5">
        <SectionHeading section="meetings" text={t('Choose a free time. The team confirms it and sends the meeting link.')} />
        <Booking types={p.meetingTypes} />
      </div>
    );
  if (section === 'social') return <Social ctx={ctx} />;
  if (section === 'websites') return <Websites ctx={ctx} />;
  if (section === 'library') return <Library ctx={ctx} />;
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
                {d.folderPath.length > 1 ? d.folderPath.join(' › ') : t.maybe(d.categoryLabel)}
                {d.countryCode && ` · ${countryName(d.countryCode, t.formatLocale)}`}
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
  const docs = ctx.p.documents.filter((d) => has(d.title, d.description, d.categoryLabel, ...d.folderPath, d.countryCode ? countryName(d.countryCode, t.formatLocale) : null, ...d.tags));
  const sites = ctx.p.websites.filter((w) => has(w.name, w.domain, w.tagline, w.shortDescription, w.description, w.targetAudience, ...w.features, ...w.usps));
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
      {sites.length > 0 && (
        <div className="grid gap-5 md:grid-cols-2">
          {sites.map((w, i) => (
            <WebsiteCard key={w.id} site={w} index={i} onLink={siteLink} />
          ))}
        </div>
      )}
      {docs.length > 0 && <DocumentGrid ctx={ctx} docs={docs} />}
      {!items.length && !docs.length && !sites.length && <p className="text-sm text-muted-foreground">{t('Nothing matches. Try another word, or ask us in the chat.')}</p>}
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

/** A website link opened from the Client Workspace counts as "opened a link". */
const siteLink = (url: string, title: string) => reportEvent({ type: 'link_click', url: url.slice(0, 1000), title: title.slice(0, 200), subjectType: 'profile' });

function Websites({ ctx }: { ctx: Ctx }) {
  const t = useT();
  const { p } = ctx;
  const title = sectionTitle(p, 'websites', t);
  return (
    <div className="space-y-5">
      <SectionHeading section="websites" title={title} text={p.sectionText.websitesIntro ?? t('Our websites and brands, what each one offers and where to find them.')} />
      <div className="flex justify-end">
        <ReactionBar p={p} subject={{ type: 'section', id: 'websites', title }} onComment={ctx.onComment} />
      </div>
      {p.websites.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">{t('Nothing here yet.')}</p>
      ) : p.sectionText.websitesLayout === 'list' ? (
        <ul className="space-y-3">
          {p.websites.map((w) => (
            <WebsiteRow key={w.id} site={w} onLink={siteLink} />
          ))}
        </ul>
      ) : (
        <div className="grid gap-5 md:grid-cols-2 2xl:grid-cols-3">
          {p.websites.map((w, i) => (
            <WebsiteCard key={w.id} site={w} index={i} onLink={siteLink} />
          ))}
        </div>
      )}
    </div>
  );
}

/** The folders the organisation created, as a browser: folder tiles, then the documents, country by country. */
function Library({ ctx }: { ctx: Ctx }) {
  const t = useT();
  const { p } = ctx;
  const [at, setAt] = React.useState<string | null>(null);
  const folders = p.folders.filter((f) => f.section === 'library');
  const byKey = new Map(folders.map((f) => [f.key, f]));
  const docs = p.documents.filter((d) => d.section === 'library');
  const chain = (key: string | null): ClientFolder[] => {
    const out: ClientFolder[] = [];
    for (let k = key; k && byKey.has(k) && out.length < 10; k = byKey.get(k)!.parentKey) out.unshift(byKey.get(k)!);
    return out;
  };
  const inside = (docKey: string, key: string) => chain(docKey).some((f) => f.key === key);
  const here = at ? (byKey.get(at) ?? null) : null;
  const children = folders.filter((f) => f.parentKey === (here?.key ?? null) || (!here && !byKey.has(f.parentKey ?? '')));
  const own = here ? docs.filter((d) => d.category === here.key) : docs.filter((d) => !byKey.has(d.category));
  const title = sectionTitle(p, 'library', t);
  return (
    <div className="space-y-5">
      <SectionHeading section="library" title={title} text={p.sectionText.libraryIntro ?? t('Our documents, folder by folder.')} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <nav aria-label={t('Folder path')} className="flex flex-wrap items-center gap-1 text-sm">
          <button type="button" onClick={() => setAt(null)} className={cn('inline-flex items-center gap-1 rounded-lg px-2 py-1 hover:bg-muted', !here && 'font-semibold')} aria-current={!here ? 'page' : undefined}>
            <Home className="size-4" aria-hidden /> {title}
          </button>
          {chain(at).map((f) => (
            <React.Fragment key={f.key}>
              <ChevronRight className="size-4 text-muted-foreground rtl:rotate-180" aria-hidden />
              <button type="button" onClick={() => setAt(f.key)} className={cn('rounded-lg px-2 py-1 hover:bg-muted', f.key === at && 'font-semibold')} aria-current={f.key === at ? 'page' : undefined}>
                {f.label}
              </button>
            </React.Fragment>
          ))}
        </nav>
        <ReactionBar p={p} subject={{ type: 'section', id: 'library', title }} onComment={ctx.onComment} />
      </div>
      {here?.description && <p className="text-sm text-muted-foreground">{here.description}</p>}
      {children.length > 0 && (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {children.map((f) => {
            const count = docs.filter((d) => inside(d.category, f.key)).length;
            return (
              <li key={f.key}>
                <button type="button" onClick={() => setAt(f.key)} className="cw-rise flex w-full items-center gap-3 rounded-2xl border border-border bg-surface p-4 text-start shadow-sm transition hover:-translate-y-0.5 hover:shadow-md">
                  <span className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-blue-700 text-white shadow">
                    <Folder className="size-5" aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{f.label}</span>
                    <span className="block truncate text-xs text-muted-foreground">{f.description ?? t('{count} documents', { count })}</span>
                  </span>
                  <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold tabular-nums">{count}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {own.length > 0 &&
        (here?.byCountry ? (
          <CountryGroups ctx={ctx} folder={here} docs={own} />
        ) : (
          <DocumentGrid ctx={ctx} docs={own} />
        ))}
      {!children.length && !own.length && <p className="rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">{t('Nothing here yet.')}</p>}
    </div>
  );
}

function CountryGroups({ ctx, folder, docs }: { ctx: Ctx; folder: ClientFolder; docs: ClientDocument[] }) {
  const t = useT();
  const codes = [...new Set(docs.map((d) => d.countryCode).filter((c): c is string => !!c))];
  const order = [...folder.countries.filter((c) => codes.includes(c)), ...codes.filter((c) => !folder.countries.includes(c)).sort((a, b) => countryName(a, t.formatLocale).localeCompare(countryName(b, t.formatLocale)))];
  const none = docs.filter((d) => !d.countryCode);
  return (
    <div className="space-y-6">
      {order.map((c) => (
        <section key={c} aria-label={countryName(c, t.formatLocale)} className="space-y-3">
          <h3 className="flex items-center gap-2 text-base font-bold">
            <CountryFlag code={c} decorative /> {countryName(c, t.formatLocale)}
          </h3>
          <DocumentGrid ctx={ctx} docs={docs.filter((d) => d.countryCode === c)} />
        </section>
      ))}
      {none.length > 0 && (
        <section aria-label={t('Every country')} className="space-y-3">
          <h3 className="text-base font-bold">{t('Every country')}</h3>
          <DocumentGrid ctx={ctx} docs={none} />
        </section>
      )}
    </div>
  );
}
