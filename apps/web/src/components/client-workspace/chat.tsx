'use client';

import { CLIENT_CHAT_PRIORITIES, CLIENT_CHAT_PRIORITY_LABELS, CLIENT_CHAT_STATUS_LABELS, CLIENT_CHAT_STATUSES, CLIENT_MESSAGE_FILE_MAX_BYTES, type ClientMessageRow } from '@dealflow/types';
import { Button, cn } from '@dealflow/ui';
import { Loader2, MessagesSquare, Paperclip, Send } from 'lucide-react';
import * as React from 'react';
import { Select, Textarea } from '@/components/crm/select';
import { EmptyState, formatSize } from '@/components/my-organization/parts';
import { teamMessageFileUrl, useClientChats, useClientTeam, useClientThread, useClientWorkspaceMutations } from '@/lib/client-workspace';
import { useT } from '@/lib/i18n';

/** One conversation per client: status, priority, assignee and attachments. */
export function ChatPanel() {
  const t = useT();
  const chats = useClientChats();
  const team = useClientTeam();
  const m = useClientWorkspaceMutations();
  const [open, setOpen] = React.useState<string | null>(null);
  const [filter, setFilter] = React.useState('');
  const list = (chats.data ?? []).filter((c) => !filter || c.status === filter);
  const current = chats.data?.find((c) => c.client.id === open) ?? null;
  React.useEffect(() => {
    if (!open && list[0]) setOpen(list[0].client.id);
  }, [open, list]);

  if (chats.isPending) return <p className="text-sm text-muted-foreground">{t('Loading…')}</p>;
  if (!chats.data?.length) return <EmptyState icon={MessagesSquare} title={t('No conversations yet')} text={t('Each client has one conversation with your team. It starts when they or you send the first message.')} />;

  return (
    <div className="grid min-h-[32rem] gap-4 lg:grid-cols-[20rem_1fr]">
      <aside className="space-y-2 rounded-2xl border border-border bg-surface p-2">
        <Select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label={t('Status')}>
          <option value="">{t('Every conversation')}</option>
          {CLIENT_CHAT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {t.maybe(CLIENT_CHAT_STATUS_LABELS[s])}
            </option>
          ))}
        </Select>
        <ul className="max-h-[36rem] space-y-1 overflow-y-auto">
          {list.map((c) => (
            <li key={c.client.id}>
              <button
                type="button"
                onClick={() => setOpen(c.client.id)}
                className={cn('w-full rounded-xl px-3 py-2 text-start transition hover:bg-muted', open === c.client.id && 'bg-primary/10')}
                aria-current={open === c.client.id}
              >
                <span className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-sm font-semibold">{c.client.companyName}</span>
                  {c.priority === 'HIGH' && <span className="rounded-full bg-rose-500/15 px-1.5 text-[10px] font-bold text-rose-700 dark:text-rose-300">{t('High')}</span>}
                  {c.unread > 0 && <span className="min-w-5 rounded-full bg-rose-500 px-1.5 text-center text-xs font-bold text-white">{c.unread}</span>}
                </span>
                <span className="block truncate text-xs text-muted-foreground">{c.last ? `${c.last.fromClient ? '' : `${t('You')}: `}${c.last.body}` : t('No messages yet')}</span>
                <span className="text-[11px] text-muted-foreground">{t.maybe(CLIENT_CHAT_STATUS_LABELS[c.status])}{c.assignee ? ` · ${c.assignee.name}` : ''}</span>
              </button>
            </li>
          ))}
        </ul>
      </aside>
      {current ? (
        <section className="flex min-h-0 flex-col rounded-2xl border border-border bg-surface" aria-label={t('Conversation with {name}', { name: current.client.companyName })}>
          <header className="flex flex-wrap items-center gap-2 border-b border-border p-3">
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold">{current.client.companyName}</p>
              {current.client.contactName && <p className="text-xs text-muted-foreground">{current.client.contactName}</p>}
            </div>
            <Select value={current.status} onChange={(e) => m.updateChat.mutate({ accountId: current.client.id, input: { status: e.target.value } })} aria-label={t('Status')} className="w-auto">
              {CLIENT_CHAT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t.maybe(CLIENT_CHAT_STATUS_LABELS[s])}
                </option>
              ))}
            </Select>
            <Select value={current.priority} onChange={(e) => m.updateChat.mutate({ accountId: current.client.id, input: { priority: e.target.value } })} aria-label={t('Priority')} className="w-auto">
              {CLIENT_CHAT_PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {t.maybe(CLIENT_CHAT_PRIORITY_LABELS[p])}
                </option>
              ))}
            </Select>
            <Select value={current.assignee?.id ?? ''} onChange={(e) => m.updateChat.mutate({ accountId: current.client.id, input: { assigneeId: e.target.value || null } })} aria-label={t('Assigned to')} className="w-auto">
              <option value="">{t('Not assigned')}</option>
              {(team.data ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </header>
          <Thread accountId={current.client.id} />
        </section>
      ) : (
        <div />
      )}
    </div>
  );
}

function Thread({ accountId }: { accountId: string }) {
  const t = useT();
  const thread = useClientThread(accountId);
  const m = useClientWorkspaceMutations();
  const [body, setBody] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const end = React.useRef<HTMLDivElement>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);
  // Braces: newer browsers return a promise from scrollIntoView, which React would take for a clean-up.
  React.useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [thread.data?.length]);
  const send = async () => {
    if (!body.trim()) return;
    setError(null);
    await m.send.mutateAsync({ accountId, body: body.trim() }).then(() => setBody(''), (e: Error) => setError(e.message));
  };
  return (
    <>
      <div className="max-h-[30rem] min-h-72 flex-1 space-y-2 overflow-y-auto p-4">
        {thread.data?.map((msg) => <Bubble key={msg.id} msg={msg} url={msg.file ? teamMessageFileUrl(accountId, msg.id) : null} mine={!msg.fromClient} />)}
        <div ref={end} />
      </div>
      <form
        className="space-y-2 border-t border-border p-3"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <Textarea
          rows={2}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void send();
            }
          }}
          placeholder={t('Write to the client')}
          aria-label={t('Message')}
        />
        {error && (
          <p role="alert" className="text-xs text-critical">
            {error}
          </p>
        )}
        <div className="flex items-center justify-between gap-2">
          <input
            ref={fileRef}
            type="file"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              if (file.size > CLIENT_MESSAGE_FILE_MAX_BYTES) return setError(t('Files can be up to {size}.', { size: formatSize(CLIENT_MESSAGE_FILE_MAX_BYTES) }));
              void m.sendFile.mutateAsync({ accountId, file, body: body.trim() || undefined }).then(() => setBody(''), (err: Error) => setError(err.message));
            }}
          />
          <Button type="button" variant="ghost" size="sm" onClick={() => fileRef.current?.click()} disabled={m.sendFile.isPending}>
            {m.sendFile.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Paperclip className="size-4" aria-hidden />} {t('Attach a file')}
          </Button>
          <Button type="submit" size="sm" disabled={!body.trim() || m.send.isPending}>
            <Send className="size-4" aria-hidden /> {t('Send')}
          </Button>
        </div>
      </form>
    </>
  );
}

export function Bubble({ msg, url, mine }: { msg: ClientMessageRow; url: string | null; mine: boolean }) {
  const t = useT();
  return (
    <div className={cn('flex', mine ? 'justify-end' : 'justify-start')}>
      <div className={cn('max-w-[80%] rounded-2xl px-3 py-2 text-sm shadow-sm', mine ? 'rounded-ee-sm bg-primary text-primary-foreground' : 'rounded-es-sm bg-muted')}>
        <p className={cn('text-[11px] font-semibold', mine ? 'text-primary-foreground/80' : 'text-muted-foreground')}>{msg.author}</p>
        {msg.body && <p className="whitespace-pre-wrap break-words">{msg.body}</p>}
        {msg.file && url && (
          <a href={url} className={cn('mt-1 inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs underline-offset-2 hover:underline', mine ? 'bg-primary-foreground/15' : 'bg-background')}>
            <Paperclip className="size-3.5" aria-hidden /> {msg.file.name} ({formatSize(msg.file.size)})
          </a>
        )}
        {msg.document && <p className="mt-1 text-xs opacity-80">{t('Document: {title}', { title: msg.document.title })}</p>}
        <p className={cn('mt-0.5 text-end text-[10px]', mine ? 'text-primary-foreground/70' : 'text-muted-foreground')}>
          {new Date(msg.createdAt).toLocaleString(t.formatLocale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
          {mine && msg.readAt ? ` · ${t('Seen')}` : ''}
        </p>
      </div>
    </div>
  );
}
