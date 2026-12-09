'use client';

import { CLIENT_REACTION_EMOJI, CLIENT_REACTION_LABELS, CLIENT_REACTIONS, type ClientCommentRow, type ClientWorkspaceAccess } from '@dealflow/types';
import { Button, cn, Input } from '@dealflow/ui';
import { CheckCircle2, FileDown, MessageCircle, RotateCcw, Search, Send, ThumbsUp, Trash2 } from 'lucide-react';
import * as React from 'react';
import { Select, Textarea } from '@/components/crm/select';
import { EmptyState, HubCard } from '@/components/my-organization/parts';
import { ConfirmDeletionDialog } from '@/components/security/confirm-deletion-dialog';
import { commentsExportUrl, useClientAccounts, useClientComments, useClientReactions, useClientWorkspaceMutations } from '@/lib/client-workspace';
import { useT } from '@/lib/i18n';

/** Client comments with team replies and pending/resolved status, and what clients reacted to. */
export function FeedbackPanel({ access }: { access: ClientWorkspaceAccess }) {
  const t = useT();
  const accounts = useClientAccounts();
  const [status, setStatus] = React.useState<'' | 'PENDING' | 'RESOLVED'>('PENDING');
  const [accountId, setAccountId] = React.useState('');
  const [q, setQ] = React.useState('');
  const filter = { status: status || undefined, accountId: accountId || undefined, q: q.trim() || undefined };
  const comments = useClientComments(filter);
  const reactions = useClientReactions();

  return (
    <div className="grid gap-5 xl:grid-cols-3">
      <div className="space-y-3 xl:col-span-2">
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative min-w-48 flex-1">
            <span className="sr-only">{t('Search comments')}</span>
            <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search comments')} className="ps-9" />
          </label>
          <Select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} aria-label={t('Status')} className="w-auto">
            <option value="PENDING">{t('To answer')}</option>
            <option value="RESOLVED">{t('Resolved')}</option>
            <option value="">{t('All comments')}</option>
          </Select>
          <Select value={accountId} onChange={(e) => setAccountId(e.target.value)} aria-label={t('Client')} className="w-auto">
            <option value="">{t('Every client')}</option>
            {(accounts.data ?? []).map((a) => (
              <option key={a.id} value={a.id}>
                {a.companyName}
              </option>
            ))}
          </Select>
          <Button variant="outline" asChild>
            <a href={commentsExportUrl(filter)} download>
              <FileDown className="size-4" aria-hidden /> {t('Export CSV')}
            </a>
          </Button>
        </div>
        {comments.isPending ? (
          <p className="text-sm text-muted-foreground">{t('Loading…')}</p>
        ) : !comments.data?.length ? (
          <EmptyState icon={MessageCircle} title={status === 'PENDING' ? t('No comments waiting for an answer') : t('No comments yet')} />
        ) : (
          <ul className="space-y-3">
            {comments.data.map((c) => (
              <CommentCard key={c.id} c={c} canDelete={access.manageAll || access.canDelete} />
            ))}
          </ul>
        )}
      </div>
      <HubCard title={t('Reactions')} icon={ThumbsUp} tone="rose">
        {!reactions.data?.length ? (
          <p className="text-sm text-muted-foreground">{t('No reactions yet.')}</p>
        ) : (
          <ul className="space-y-3">
            {reactions.data.map((r) => (
              <li key={`${r.subjectType}:${r.subjectId}`} className="rounded-xl border border-border bg-background/60 p-3">
                <p className="truncate text-sm font-medium">{r.subjectTitle}</p>
                <p className="mt-1 flex flex-wrap gap-1.5">
                  {CLIENT_REACTIONS.filter((k) => r.counts[k]).map((k) => (
                    <span key={k} className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs" title={t.maybe(CLIENT_REACTION_LABELS[k])}>
                      <span aria-hidden>{CLIENT_REACTION_EMOJI[k]}</span> {t.maybe(CLIENT_REACTION_LABELS[k])} {r.counts[k]}
                    </span>
                  ))}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">{[...new Set(r.by.map((b) => b.client.companyName))].join(', ')}</p>
              </li>
            ))}
          </ul>
        )}
      </HubCard>
    </div>
  );
}

function CommentCard({ c, canDelete }: { c: ClientCommentRow; canDelete: boolean }) {
  const t = useT();
  const m = useClientWorkspaceMutations();
  const [reply, setReply] = React.useState('');
  const [resolve, setResolve] = React.useState(true);
  const [deleting, setDeleting] = React.useState(false);
  const when = (iso: string) => new Date(iso).toLocaleString(t.formatLocale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return (
    <li className={cn('rounded-2xl border bg-surface p-4 shadow-sm', c.status === 'PENDING' ? 'border-amber-500/40' : 'border-border')}>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-semibold">{c.client.companyName}</span>
        <span className="text-muted-foreground">{t('on {title}', { title: c.subjectTitle })}</span>
        <span className={cn('ms-auto rounded-full px-2 py-0.5 text-xs font-semibold', c.status === 'PENDING' ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300' : 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300')}>
          {c.status === 'PENDING' ? t('To answer') : t('Resolved')}
        </span>
      </div>
      <p className="mt-2 whitespace-pre-wrap text-sm">{c.body}</p>
      <p className="mt-1 text-xs text-muted-foreground">
        {when(c.createdAt)}
        {c.editedAt && <> · {t('edited')}</>}
      </p>
      {c.replies.length > 0 && (
        <ul className="mt-3 space-y-2 border-s-2 border-primary/30 ps-3">
          {c.replies.map((r) => (
            <li key={r.id} className="text-sm">
              <span className="font-medium">{r.name}</span> <span className="text-xs text-muted-foreground">{when(r.at)}</span>
              <p className="whitespace-pre-wrap">{r.body}</p>
            </li>
          ))}
        </ul>
      )}
      <form
        className="mt-3 space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!reply.trim()) return;
          void m.reply.mutateAsync({ id: c.id, body: reply.trim(), resolve }).then(() => setReply(''));
        }}
      >
        <Textarea rows={2} value={reply} onChange={(e) => setReply(e.target.value)} placeholder={t('Reply to the client (they get an email if they have one)')} aria-label={t('Reply')} />
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1.5 text-xs">
            <input type="checkbox" checked={resolve} onChange={(e) => setResolve(e.target.checked)} /> {t('Mark resolved')}
          </label>
          <div className="ms-auto flex gap-1.5">
            {c.status === 'PENDING' ? (
              <Button type="button" variant="ghost" size="sm" onClick={() => m.setCommentStatus.mutate({ id: c.id, status: 'RESOLVED' })}>
                <CheckCircle2 className="size-4" aria-hidden /> {t('Resolve')}
              </Button>
            ) : (
              <Button type="button" variant="ghost" size="sm" onClick={() => m.setCommentStatus.mutate({ id: c.id, status: 'PENDING' })}>
                <RotateCcw className="size-4" aria-hidden /> {t('Reopen')}
              </Button>
            )}
            {canDelete && (
              <Button type="button" variant="ghost" size="sm" onClick={() => setDeleting(true)} aria-label={t('Delete comment')}>
                <Trash2 className="size-4" aria-hidden />
              </Button>
            )}
            <Button type="submit" size="sm" disabled={!reply.trim() || m.reply.isPending}>
              <Send className="size-4" aria-hidden /> {t('Reply')}
            </Button>
          </div>
        </div>
      </form>
      <ConfirmDeletionDialog
        open={deleting}
        title={t('Delete this comment?')}
        description={t('The comment and its replies are deleted for the client too.')}
        onCancel={() => setDeleting(false)}
        onConfirmed={(pass) => {
          setDeleting(false);
          m.removeComment.mutate({ id: c.id, pass });
        }}
      />
    </li>
  );
}
