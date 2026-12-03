'use client';

import { Badge, Button, Card, CardContent, Input, Skeleton, cn } from '@dealflow/ui';
import { EMAIL_PERMISSIONS, type EmailPermission, type MailFolderRole, type MailFolderRow, type MailMessageDetail, type MailMessageRow, type MailStatus, type MailSyncResult, type MyEmailAccount } from '@dealflow/types';
import { type InfiniteData, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  ArrowLeft,
  CheckCheck,
  Download,
  File,
  FileText,
  Flag,
  Folder,
  ImageOff,
  Inbox,
  Loader2,
  MailOpen,
  MailPlus,
  Paperclip,
  PenSquare,
  RefreshCw,
  Reply,
  ReplyAll,
  Search,
  Send,
  Settings,
  ShieldAlert,
  Trash2,
  TriangleAlert,
  Forward,
  UserRound,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { type ComposeMode, MailCompose } from '@/components/mail/compose';
import { Select } from '@/components/crm/select';
import { api } from '@/lib/api';
import { relativeTime } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { useMyEmailAccounts } from '@/lib/communication-settings';
import { formatBytes, showAddress, useMailFolders, useMailMessage, useMailMessages, useMailStatus, withAccount } from '@/lib/mail';

const FOLDER_ICON: Record<MailFolderRole, typeof Inbox> = { INBOX: Inbox, SENT: Send, DRAFTS: FileText, ARCHIVE: Archive, JUNK: ShieldAlert, TRASH: Trash2, OTHER: Folder };
const FOLDER_LABEL: Partial<Record<MailFolderRole, 'Inbox' | 'Sent items' | 'Drafts' | 'Archived mail' | 'Junk email' | 'Deleted items'>> = { INBOX: 'Inbox', SENT: 'Sent items', DRAFTS: 'Drafts', ARCHIVE: 'Archived mail', JUNK: 'Junk email', TRASH: 'Deleted items' };
const AUTO_SYNC_MS = 2 * 60_000;

type Page = { items: MailMessageRow[]; nextCursor: string | null; folder: MailFolderRow };

/**
 * The mailbox on screen: the person's own (accountId null, every action) or a shared email account from Communication
 * Settings (ADR 0116) with exactly the permissions on their access row. Buttons for anything else are left out; the
 * server refuses it anyway.
 */
interface MailView {
  accountId: string | null;
  name: string;
  address: string;
  perms: Set<EmailPermission>;
  personal: boolean;
  health: MyEmailAccount['health'] | null;
}
const ALL = new Set<EmailPermission>(EMAIL_PERMISSIONS);

/**
 * Mail (ADR 0111): your own mailbox in SampForce. Folders on the left, the list in the middle, the email on the right;
 * on a phone one pane at a time. New mail is fetched when the page opens and every two minutes while it is open, and
 * by the server every five minutes otherwise.
 */
export function MailApp() {
  const t = useT();
  const router = useRouter();
  const params = useSearchParams();
  const status = useMailStatus();
  const mine = useMyEmailAccounts();
  if (status.isLoading || mine.isLoading) return <Skeleton className="h-[70dvh] w-full" />;
  const own = status.data?.account ?? null;
  const accounts = mine.data ?? [];
  const ownRow = accounts.find((a) => a.personal);
  // Every mailbox this person may read: their own first, then shared ones (default first).
  const views: MailView[] = [
    ...(own ? [{ accountId: null, name: t('My mailbox'), address: own.email, perms: ALL, personal: true, health: ownRow?.health ?? null }] : []),
    ...accounts
      .filter((a) => !a.personal && a.canRead)
      .sort((x, y) => Number(y.isDefault) - Number(x.isDefault))
      .map((a) => ({ accountId: a.id, name: a.name, address: a.address, perms: new Set(a.permissions), personal: false, health: a.health })),
  ];
  if (!views.length) return <Welcome status={status.data ?? null} />;
  const wanted = params.get('account');
  const view = views.find((v) => v.accountId === wanted) ?? views[0]!;
  const senders = accounts.filter((a) => a.canSend && !a.personal).map((a) => ({ id: a.id, address: a.address, name: a.name }));
  const choose = (accountId: string | null) => router.replace(accountId ? `/app/mail?account=${accountId}` : '/app/mail', { scroll: false });
  return <Mailbox status={status.data!} view={view} views={views} senders={senders} onChoose={choose} key={view.accountId ?? 'own'} t={t} />;
}

function Welcome({ status }: { status: MailStatus | null }) {
  const t = useT();
  return (
    <div className="mx-auto max-w-3xl py-10 text-center">
      <div className="mx-auto grid size-16 place-items-center rounded-2xl bg-primary/10 text-primary">
        <MailOpen className="size-8" />
      </div>
      <h1 className="mt-5 text-3xl font-semibold tracking-tight">{t('All your email, in SampForce')}</h1>
      <p className="mx-auto mt-3 max-w-xl text-muted-foreground">
        {t('Connect the mailbox you use today (Outlook, Microsoft 365, Gmail or any IMAP mailbox) to read, write, reply and forward without leaving SampForce. Emails with your contacts are logged on them automatically.')}
      </p>
      {status?.allowed === false ? (
        <p className="mt-6 text-sm text-muted-foreground">{t('Your role or your plan does not include connecting a mailbox. Ask your Super Workspace admin.')}</p>
      ) : (
        <Button asChild size="lg" className="mt-8">
          <Link href="/app/mail/connect">
            <MailPlus /> {t('Connect your mailbox')}
          </Link>
        </Button>
      )}
      <div className="mt-10 grid gap-3 text-left sm:grid-cols-3">
        {[
          [t('1. Choose your provider'), t('Microsoft 365, Outlook.com, Gmail, Yahoo, Zoho, iCloud or your company’s mail server.')],
          [t('2. Sign in'), t('Microsoft: sign in with your Microsoft account. Others: your email address and an app password.')],
          [t('3. Done'), t('SampForce checks both servers, then brings in your Inbox and Sent mail.')],
        ].map(([title, text]) => (
          <Card key={title}>
            <CardContent className="p-4">
              <p className="font-medium">{title}</p>
              <p className="mt-1 text-sm text-muted-foreground">{text}</p>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}

function Mailbox({
  status,
  view,
  views,
  senders,
  onChoose,
  t,
}: {
  status: MailStatus;
  view: MailView;
  views: MailView[];
  senders: { id: string; address: string; name: string }[];
  onChoose: (accountId: string | null) => void;
  t: ReturnType<typeof useT>;
}) {
  const own = view.personal ? status.account : null;
  const acct = view.accountId;
  const may = (...p: EmailPermission[]) => p.some((x) => view.perms.has(x));
  const qc = useQueryClient();
  const router = useRouter();
  const params = useSearchParams();
  const folders = useMailFolders(true, acct);
  const [folderId, setFolderId] = useState<string | null>(params.get('folder'));
  const [selected, setSelected] = useState<string | null>(params.get('message'));
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<'all' | 'unread' | 'flagged' | 'attachments'>('all');
  // "Write email" on the templates page (ADR 0113) opens a new email with that template: /app/mail?template=<id>.
  const [compose, setCompose] = useState<{ mode: ComposeMode; original?: MailMessageDetail | null; templateId?: string } | null>(() => {
    const templateId = params.get('template');
    return templateId ? { mode: 'new', templateId } : null;
  });

  const folder = folders.data?.find((f) => f.id === folderId) ?? folders.data?.find((f) => f.role === 'INBOX') ?? folders.data?.[0] ?? null;
  const messages = useMailMessages(folder ? { folderId: folder.id, filter, q: q || undefined } : null, acct);
  const items = useMemo(() => messages.data?.pages.flatMap((p) => p.items) ?? [], [messages.data]);

  const sync = useMutation({
    mutationFn: (folderId?: string) => api<MailSyncResult>(withAccount('/mail/sync', acct), { method: 'POST', json: folderId ? { folderId } : {} }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['mail'] }),
  });
  const older = useMutation({
    mutationFn: (id: string) => api<MailSyncResult>(withAccount(`/mail/folders/${id}/older`, acct), { method: 'POST' }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['mail'] }),
  });
  const readAll = useMutation({
    mutationFn: (id: string) => api<MailFolderRow[]>(withAccount(`/mail/folders/${id}/read-all`, acct), { method: 'POST' }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['mail'] }),
  });

  // Fetch new mail when the page opens, when another folder is opened, and every two minutes while it is visible.
  const syncRef = useRef(sync.mutate);
  syncRef.current = sync.mutate;
  const folderKey = folder?.role === 'INBOX' || folder?.role === 'SENT' ? '' : (folder?.id ?? '');
  useEffect(() => {
    syncRef.current(folderKey || undefined);
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') syncRef.current(folderKey || undefined);
    }, AUTO_SYNC_MS);
    return () => window.clearInterval(id);
  }, [folderKey]);

  useEffect(() => {
    const p = new URLSearchParams();
    if (acct) p.set('account', acct);
    if (folder && folder.role !== 'INBOX') p.set('folder', folder.id);
    if (selected) p.set('message', selected);
    router.replace(`/app/mail${p.size ? `?${p}` : ''}`, { scroll: false });
  }, [folder, selected, router, acct]);

  const setRow = (id: string, patch: Partial<MailMessageRow>) =>
    qc.setQueriesData<InfiniteData<Page>>({ queryKey: ['mail', 'messages'] }, (d) =>
      d ? { ...d, pages: d.pages.map((p) => ({ ...p, items: p.items.map((m) => (m.id === id ? { ...m, ...patch } : m)) })) } : d,
    );

  const problem = own ? own.state !== 'CONNECTED' || own.lastError : view.health === 'error';
  const unreadTotal = folders.data?.find((f) => f.role === 'INBOX')?.unread ?? 0;

  return (
    <div className="flex h-[calc(100dvh-7.5rem)] min-h-[520px] flex-col gap-3">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">{t('Mail')}</h1>
          {views.length > 1 && (
            <Select aria-label={t('Mailbox')} className="h-8 w-auto max-w-[260px] text-sm" value={acct ?? ''} onChange={(e) => onChoose(e.target.value || null)} data-testid="mail-account-switch">
              {views.map((v) => (
                <option key={v.accountId ?? 'own'} value={v.accountId ?? ''}>
                  {v.name} · {v.address}
                </option>
              ))}
            </Select>
          )}
          <Badge tone={problem ? 'critical' : 'success'} data-testid="mail-connection-badge">
            <span className={cn('size-2 rounded-full', problem ? 'bg-critical' : 'bg-success')} aria-hidden />
            {problem ? t('Needs attention') : t('Connected')} · {view.address}
          </Badge>
          {!view.personal && !may('reply', 'reply_all', 'send', 'forward', 'delete', 'manage_folders') && (
            <Badge tone="warning" data-testid="mail-read-only">
              {t('Read only')}
            </Badge>
          )}
          {unreadTotal > 0 && <span className="text-sm text-muted-foreground">{t('{count} unread', { count: unreadTotal })}</span>}
        </div>
        <div className="flex items-center gap-2">
          <span className="hidden text-xs text-muted-foreground sm:inline" aria-live="polite">
            {sync.isPending ? t('Checking for new mail…') : own?.lastSyncAt ? t('Checked {time}', { time: relativeTime(own.lastSyncAt) }) : ''}
          </span>
          <Button variant="outline" size="sm" onClick={() => sync.mutate(folderKey || undefined)} disabled={sync.isPending} aria-label={t('Check for new mail')}>
            <RefreshCw className={cn(sync.isPending && 'animate-spin')} />
            <span className="hidden sm:inline">{t('Refresh')}</span>
          </Button>
          <Button variant="outline" size="sm" asChild>
            <Link href={view.personal ? '/app/mail/connect' : '/app/communication-settings'} aria-label={t('Mail settings')}>
              <Settings />
              <span className="hidden sm:inline">{t('Settings')}</span>
            </Link>
          </Button>
          {may('send') && (
            <Button size="sm" onClick={() => setCompose({ mode: 'new' })} data-testid="mail-new">
              <PenSquare /> {t('New email')}
            </Button>
          )}
        </div>
      </header>

      {(problem || sync.error) && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-critical/40 bg-critical/5 px-4 py-2 text-sm text-critical">
          <TriangleAlert className="size-4" />
          <span className="flex-1">{sync.error?.message ?? own?.lastError ?? t('Your mailbox needs attention.')}</span>
          {view.personal ? (
            <Link className="font-medium underline" href="/app/mail/connect">
              {t('Fix in Mail settings')}
            </Link>
          ) : (
            <span className="text-xs">{t('Your administrator fixes it in Communication Settings.')}</span>
          )}
        </div>
      )}
      {!problem && own?.settings.smtpError && (
        <div role="status" className="flex items-center gap-2 rounded-lg border border-warning/40 bg-warning/10 px-4 py-2 text-sm text-warning">
          <TriangleAlert className="size-4" /> <span className="flex-1">{own.settings.smtpError}</span>
        </div>
      )}

      <div className="grid min-h-0 flex-1 gap-3 md:grid-cols-[200px_minmax(260px,360px)_1fr]">
        {/* Folders */}
        <nav aria-label={t('Folders')} className={cn('min-h-0 overflow-y-auto rounded-xl border bg-surface p-2', selected && 'hidden md:block')}>
          {folders.isLoading && <Skeleton className="h-40 w-full" />}
          <ul className="space-y-0.5">
            {folders.data?.map((f) => {
              const Icon = FOLDER_ICON[f.role] ?? Folder;
              const active = f.id === folder?.id;
              return (
                <li key={f.id}>
                  <button
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => {
                      setFolderId(f.id);
                      setSelected(null);
                    }}
                    className={cn('flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm transition-colors', active ? 'bg-primary/10 font-medium text-primary' : 'hover:bg-muted')}
                  >
                    <Icon className="size-4 shrink-0" />
                    <span className="flex-1 truncate">{FOLDER_LABEL[f.role] ? t(FOLDER_LABEL[f.role]!) : f.name}</span>
                    {f.unread > 0 && f.role !== 'SENT' && f.role !== 'TRASH' && <span className="rounded-full bg-primary px-1.5 text-[11px] font-semibold text-primary-foreground">{f.unread}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>

        {/* List */}
        <section aria-label={t('Emails')} className={cn('flex min-h-0 flex-col rounded-xl border bg-surface', selected && 'hidden md:flex')}>
          <div className="space-y-2 border-b p-2">
            <form
              className="relative"
              role="search"
              onSubmit={(e) => {
                e.preventDefault();
                setQ(search.trim());
              }}
            >
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  if (!e.target.value) setQ('');
                }}
                placeholder={t('Search mail')}
                aria-label={t('Search mail')}
                className="pl-8"
              />
            </form>
            <div className="flex items-center gap-2">
              <Select value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} aria-label={t('Show')} className="h-8 text-xs">
                <option value="all">{t('All')}</option>
                <option value="unread">{t('Unread')}</option>
                <option value="flagged">{t('Flagged')}</option>
                <option value="attachments">{t('With attachments')}</option>
              </Select>
              {folder && folder.unread > 0 && may('manage_folders') && (
                <Button variant="ghost" size="sm" onClick={() => readAll.mutate(folder.id)} disabled={readAll.isPending} title={t('Mark all as read')}>
                  <CheckCheck />
                </Button>
              )}
            </div>
          </div>
          <ul className="min-h-0 flex-1 divide-y overflow-y-auto" data-testid="mail-list">
            {messages.isLoading && (
              <li className="space-y-2 p-3">
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
              </li>
            )}
            {!messages.isLoading && items.length === 0 && (
              <li className="p-6 text-center text-sm text-muted-foreground">{q || filter !== 'all' ? t('No emails match.') : sync.isPending ? t('Bringing in your email…') : t('This folder is empty.')}</li>
            )}
            {items.map((m) => (
              <li key={m.id}>
                <button
                  type="button"
                  onClick={() => {
                    setSelected(m.id);
                    // On a shared account "read" is shared by everyone, so only people who manage its folders mark it.
                    if (!m.seen && may('manage_folders')) {
                      setRow(m.id, { seen: true });
                      void api(withAccount(`/mail/messages/${m.id}`, acct), { method: 'PATCH', json: { seen: true } }).then(() => qc.invalidateQueries({ queryKey: ['mail', 'folders'] }));
                    }
                  }}
                  aria-current={selected === m.id ? 'true' : undefined}
                  className={cn('block w-full px-3 py-2.5 text-left transition-colors hover:bg-muted/60', selected === m.id && 'bg-primary/5', !m.seen && 'border-l-2 border-l-primary')}
                >
                  <div className="flex items-center gap-2">
                    <span className={cn('flex-1 truncate text-sm', !m.seen ? 'font-semibold' : 'font-medium')}>
                      {folder?.role === 'SENT' || folder?.role === 'DRAFTS' ? `${t('To')}: ${m.to.map((a) => a.name || a.address).join(', ')}` : m.from.name || m.from.address}
                    </span>
                    {m.flagged && <Flag className="size-3.5 fill-warning text-warning" aria-label={t('Flagged')} />}
                    {m.hasAttachments && <Paperclip className="size-3.5 text-muted-foreground" aria-label={t('Has attachments')} />}
                    <time className="shrink-0 text-xs text-muted-foreground" dateTime={m.date}>
                      {shortDate(m.date, t.formatLocale)}
                    </time>
                  </div>
                  <p className={cn('truncate text-sm', !m.seen ? 'font-medium text-foreground' : 'text-foreground/90')}>{m.subject || t('(no subject)')}</p>
                  <div className="flex items-center gap-2">
                    <p className="flex-1 truncate text-xs text-muted-foreground">{m.snippet}</p>
                    {m.person && (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-accent/10 px-1.5 py-0.5 text-[10px] font-medium text-accent">
                        <UserRound className="size-3" /> {m.person.kind === 'contact' ? t('Contact') : t('Inbound contact')}
                      </span>
                    )}
                  </div>
                </button>
              </li>
            ))}
            {messages.hasNextPage && (
              <li className="p-2">
                <Button variant="ghost" className="w-full" onClick={() => messages.fetchNextPage()} disabled={messages.isFetchingNextPage}>
                  {t('Show more')}
                </Button>
              </li>
            )}
            {!messages.hasNextPage && folder && !folder.complete && !q && filter === 'all' && items.length > 0 && (
              <li className="p-2">
                <Button variant="ghost" className="w-full" onClick={() => older.mutate(folder.id)} disabled={older.isPending}>
                  {older.isPending ? <Loader2 className="animate-spin" /> : <Download />} {t('Load older emails from the server')}
                </Button>
              </li>
            )}
          </ul>
        </section>

        {/* Reader */}
        <section aria-label={t('Email')} className={cn('min-h-0 overflow-hidden rounded-xl border bg-surface', !selected && 'hidden md:block')}>
          {selected && !may('read') ? (
            <div className="grid h-full place-items-center p-6 text-center text-sm text-muted-foreground">{t('You may see this list but not open the emails.')}</div>
          ) : selected ? (
            <Reader
              id={selected}
              me={view.address}
              accountId={acct}
              may={may}
              folders={folders.data ?? []}
              onBack={() => setSelected(null)}
              onGone={() => setSelected(null)}
              onCompose={(mode, original) => setCompose({ mode, original })}
              onRow={setRow}
            />
          ) : (
            <div className="grid h-full place-items-center p-6 text-center text-sm text-muted-foreground">
              <div>
                <MailOpen className="mx-auto mb-2 size-8 opacity-40" />
                {t('Choose an email to read it.')}
              </div>
            </div>
          )}
        </section>
      </div>

      {compose && (
        <MailCompose
          mode={compose.mode}
          original={compose.original}
          templateId={compose.templateId}
          me={view.address}
          accountId={acct}
          senders={senders}
          onClose={() => setCompose(null)}
        />
      )}
    </div>
  );
}

function shortDate(iso: string, locale: string): string {
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString(locale, { day: 'numeric', month: 'short' });
  return d.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });
}

function Reader({
  id,
  me,
  accountId,
  may,
  folders,
  onBack,
  onGone,
  onCompose,
  onRow,
}: {
  id: string;
  me: string;
  accountId: string | null;
  may: (...p: EmailPermission[]) => boolean;
  folders: MailFolderRow[];
  onBack: () => void;
  onGone: () => void;
  onCompose: (mode: ComposeMode, original: MailMessageDetail) => void;
  onRow: (id: string, patch: Partial<MailMessageRow>) => void;
}) {
  const t = useT();
  const qc = useQueryClient();
  const msg = useMailMessage(id, accountId);
  const [images, setImages] = useState(false);
  useEffect(() => setImages(false), [id]);
  const update = useMutation({
    mutationFn: (patch: { seen?: boolean; flagged?: boolean; folderId?: string }) => api<MailMessageRow | null>(withAccount(`/mail/messages/${id}`, accountId), { method: 'PATCH', json: patch }),
    onSuccess: async (row, patch) => {
      if (patch.folderId) onGone();
      else if (row) onRow(id, row);
      await qc.invalidateQueries({ queryKey: ['mail'] });
    },
  });
  const remove = useMutation({
    mutationFn: () => api<{ permanently: boolean }>(withAccount(`/mail/messages/${id}`, accountId), { method: 'DELETE' }),
    onSuccess: async () => {
      onGone();
      await qc.invalidateQueries({ queryKey: ['mail'] });
    },
  });
  if (msg.isLoading) return <Skeleton className="m-4 h-64" />;
  if (msg.error || !msg.data) return <p className="p-6 text-sm text-critical">{msg.error?.message ?? t('That email is no longer in your mailbox.')}</p>;
  const m = msg.data;
  const here = folders.find((f) => f.id === m.folderId);
  const moveTargets = folders.filter((f) => f.id !== m.folderId);
  return (
    <article className="flex h-full flex-col" data-testid="mail-reader">
      <div className="flex flex-wrap items-center gap-1 border-b p-2">
        <Button variant="ghost" size="sm" className="md:hidden" onClick={onBack} aria-label={t('Back to the list')}>
          <ArrowLeft />
        </Button>
        {may('reply', 'reply_all') && (
          <Button variant="ghost" size="sm" onClick={() => onCompose('reply', m)}>
            <Reply /> {t('Reply')}
          </Button>
        )}
        {may('reply_all') && (
          <Button variant="ghost" size="sm" onClick={() => onCompose('replyAll', m)}>
            <ReplyAll /> {t('Reply all')}
          </Button>
        )}
        {may('forward') && (
          <Button variant="ghost" size="sm" onClick={() => onCompose('forward', m)}>
            <Forward /> {t('Forward')}
          </Button>
        )}
        {may('manage_folders') && (
          <>
            <span className="mx-1 h-5 w-px bg-border" aria-hidden />
            <Button variant="ghost" size="sm" onClick={() => update.mutate({ flagged: !m.flagged })} aria-pressed={m.flagged} title={m.flagged ? t('Remove flag') : t('Flag')}>
              <Flag className={cn(m.flagged && 'fill-warning text-warning')} />
            </Button>
            <Button variant="ghost" size="sm" onClick={() => update.mutate({ seen: !m.seen })} title={m.seen ? t('Mark as unread') : t('Mark as read')}>
              <MailOpen />
            </Button>
            <Select aria-label={t('Move to')} className="h-8 w-auto text-xs" value="" onChange={(e) => e.target.value && update.mutate({ folderId: e.target.value })}>
              <option value="">{t('Move to…')}</option>
              {moveTargets.map((f) => (
                <option key={f.id} value={f.id}>
                  {FOLDER_LABEL[f.role] ? t(FOLDER_LABEL[f.role]!) : f.name}
                </option>
              ))}
            </Select>
          </>
        )}
        {may('delete') && (
          <Button variant="ghost" size="sm" className="text-critical" onClick={() => remove.mutate()} disabled={remove.isPending} title={here?.role === 'TRASH' ? t('Delete for good') : t('Delete')}>
            <Trash2 />
          </Button>
        )}
      </div>
      {(update.error || remove.error) && <p role="alert" className="px-4 pt-2 text-sm text-critical">{(update.error ?? remove.error)!.message}</p>}

      <div className="space-y-2 border-b px-4 py-3">
        <h2 className="text-lg font-semibold leading-snug">{m.subject || t('(no subject)')}</h2>
        <div className="flex flex-wrap items-start justify-between gap-2 text-sm">
          <div className="min-w-0 space-y-0.5">
            <p className="truncate">
              <span className="font-medium">{m.from.name || m.from.address}</span>
              {m.from.name && <span className="text-muted-foreground"> &lt;{m.from.address}&gt;</span>}
            </p>
            <p className="truncate text-xs text-muted-foreground">
              {t('To')}: {m.to.map(showAddress).join(', ') || '—'}
              {m.cc.length > 0 && ` · ${t('Cc')}: ${m.cc.map(showAddress).join(', ')}`}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {m.person && (
              <Link href={`/app/${m.person.kind === 'contact' ? 'contacts' : 'leads'}/${m.person.id}`} className="inline-flex items-center gap-1 rounded-full bg-accent/10 px-2 py-0.5 text-xs font-medium text-accent hover:underline">
                <UserRound className="size-3" /> {m.person.name || (m.person.kind === 'contact' ? t('Contact') : t('Inbound contact'))}
              </Link>
            )}
            <time className="text-xs text-muted-foreground" dateTime={m.date}>
              {new Date(m.date).toLocaleString(t.formatLocale, { dateStyle: 'medium', timeStyle: 'short' })}
            </time>
          </div>
        </div>
        {m.hasRemoteImages && !images && (
          <p className="flex flex-wrap items-center gap-2 rounded-md bg-muted px-3 py-1.5 text-xs text-muted-foreground">
            <ImageOff className="size-3.5" /> {t('Pictures from the internet are hidden, so the sender cannot see when you open this email.')}
            <button type="button" className="font-medium text-primary hover:underline" onClick={() => setImages(true)}>
              {t('Show pictures')}
            </button>
          </p>
        )}
      </div>

      <iframe
        key={`${id}-${images}`}
        title={t('Email content')}
        src={withAccount(`/api/v1/mail/messages/${id}/body?images=${images ? 1 : 0}`, accountId)}
        sandbox="allow-popups allow-popups-to-escape-sandbox"
        referrerPolicy="no-referrer"
        className="min-h-[240px] w-full flex-1 bg-white"
        data-testid="mail-body"
      />

      {(m.attachments.length > 0 || m.thread.length > 0) && (
        <div className="max-h-48 space-y-3 overflow-y-auto border-t px-4 py-3">
          {m.attachments.length > 0 && (
            <div>
              <p className="mb-1.5 text-xs font-medium text-muted-foreground">{t('{count} attachments', { count: m.attachments.length })}</p>
              <ul className="flex flex-wrap gap-2">
                {m.attachments.map((a) => (
                  <li key={a.index}>
                    {may('download_attachments') ? (
                      <a
                        href={withAccount(`/api/v1/mail/messages/${id}/attachments/${a.index}`, accountId)}
                        download={a.filename}
                        className="inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs hover:bg-muted"
                      >
                        <File className="size-3.5" /> <span className="max-w-[200px] truncate">{a.filename}</span>
                        <span className="text-muted-foreground">{formatBytes(a.size)}</span>
                        <Download className="size-3.5" />
                      </a>
                    ) : (
                      <span className="inline-flex items-center gap-2 rounded-lg border border-dashed px-3 py-1.5 text-xs text-muted-foreground" title={t('You may not download attachments from this mailbox.')}>
                        <File className="size-3.5" /> <span className="max-w-[200px] truncate">{a.filename}</span>
                        <span>{formatBytes(a.size)}</span>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {m.thread.length > 0 && (
            <div>
              <p className="mb-1.5 text-xs font-medium text-muted-foreground">{t('In this conversation')}</p>
              <ul className="space-y-1 text-xs">
                {m.thread.map((x) => (
                  <li key={x.id} className="flex items-center gap-2">
                    <span className="w-28 shrink-0 text-muted-foreground">{shortDate(x.date, t.formatLocale)}</span>
                    <span className="truncate font-medium">{x.from.address === me.toLowerCase() ? t('You') : x.from.name || x.from.address}</span>
                    <span className="truncate text-muted-foreground">{x.snippet}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </article>
  );
}
