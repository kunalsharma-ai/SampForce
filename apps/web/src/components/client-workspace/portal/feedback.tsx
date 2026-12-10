'use client';

import { CLIENT_REACTION_EMOJI, CLIENT_REACTION_LABELS, CLIENT_REACTIONS, type ClientPresentation, type ClientSubjectType, clientSubjectKey } from '@dealflow/types';
import { Button, cn, Dialog, DialogContent, DialogDescription, DialogTitle } from '@dealflow/ui';
import { MessageCircle, Pencil, Send, Trash2 } from 'lucide-react';
import * as React from 'react';
import { Textarea } from '@/components/crm/select';
import { usePortalComments, usePortalMutations } from '@/lib/client-workspace';
import { useT } from '@/lib/i18n';

export type Subject = { type: ClientSubjectType; id: string; title: string };

/** Like, love, helpful, interested: one tap each, tap again to take it back. Plus the comment button. */
export function ReactionBar({ p, subject, onComment, className }: { p: ClientPresentation; subject: Subject; onComment: (s: Subject) => void; className?: string }) {
  const t = useT();
  const m = usePortalMutations();
  const key = clientSubjectKey(subject.type, subject.id);
  const counts = p.reactions[key] ?? {};
  const mine = p.myReactions[key] ?? [];
  const comments = p.comments[key] ?? 0;
  return (
    <div className={cn('flex flex-wrap items-center gap-1', className)}>
      {CLIENT_REACTIONS.map((k) => {
        const on = mine.includes(k);
        return (
          <button
            key={k}
            type="button"
            aria-pressed={on}
            title={t.maybe(CLIENT_REACTION_LABELS[k])}
            onClick={() => m.react.mutate({ subjectType: subject.type, subjectId: subject.id, kind: k })}
            className={cn(
              'inline-flex min-h-8 items-center gap-1 rounded-full border px-2 text-xs transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              on ? 'border-primary/50 bg-primary/10 font-semibold text-primary' : 'border-border bg-background/60 text-muted-foreground hover:border-primary/30 hover:text-foreground',
            )}
          >
            <span aria-hidden>{CLIENT_REACTION_EMOJI[k]}</span>
            <span className="sr-only sm:not-sr-only">{t.maybe(CLIENT_REACTION_LABELS[k])}</span>
            {!!counts[k] && <span className="tabular-nums">{counts[k]}</span>}
          </button>
        );
      })}
      <button
        type="button"
        onClick={() => onComment(subject)}
        className="inline-flex min-h-8 items-center gap-1 rounded-full border border-border bg-background/60 px-2 text-xs text-muted-foreground transition hover:border-primary/30 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <MessageCircle className="size-3.5" aria-hidden /> {comments ? t('Comments ({count})', { count: comments }) : t('Comment')}
      </button>
    </div>
  );
}

/** The client's comments on one document, card or section, with the team's replies. */
export function CommentsDialog({ subject, onClose }: { subject: Subject; onClose: () => void }) {
  const t = useT();
  const list = usePortalComments(subject.type, subject.id);
  const m = usePortalMutations();
  const [body, setBody] = React.useState('');
  const [editing, setEditing] = React.useState<{ id: string; body: string } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const when = (iso: string) => new Date(iso).toLocaleString(t.formatLocale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="top-[6%] max-h-[88vh] max-w-lg overflow-y-auto p-6">
        <DialogTitle className="text-lg font-semibold">{t('Comments')}</DialogTitle>
        <DialogDescription className="mb-3 text-sm text-muted-foreground">{t('On {title}. Only you and the team see your comments.', { title: subject.title })}</DialogDescription>
        <ul className="space-y-3">
          {list.data?.map((c) => (
            <li key={c.id} className="rounded-xl border border-border bg-background/60 p-3">
              {editing?.id === c.id ? (
                <form
                  className="space-y-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void m.editComment.mutateAsync({ id: c.id, body: editing.body }).then(() => setEditing(null), (err: Error) => setError(err.message));
                  }}
                >
                  <Textarea rows={3} value={editing.body} onChange={(e) => setEditing({ id: c.id, body: e.target.value })} aria-label={t('Your comment')} />
                  <div className="flex justify-end gap-1.5">
                    <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(null)}>
                      {t('Cancel')}
                    </Button>
                    <Button type="submit" size="sm">
                      {t('Save')}
                    </Button>
                  </div>
                </form>
              ) : (
                <>
                  <p className="whitespace-pre-wrap text-sm">{c.body}</p>
                  <p className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                    {when(c.createdAt)}
                    {c.editedAt && <span>· {t('edited')}</span>}
                    <span className={cn('rounded-full px-1.5', c.status === 'RESOLVED' ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300' : 'bg-amber-500/15 text-amber-800 dark:text-amber-300')}>{c.status === 'RESOLVED' ? t('Answered') : t('Waiting for an answer')}</span>
                    {c.mine && (
                      <span className="ms-auto flex gap-1">
                        <button type="button" onClick={() => setEditing({ id: c.id, body: c.body })} aria-label={t('Edit')} className="rounded p-1 hover:bg-muted">
                          <Pencil className="size-3.5" aria-hidden />
                        </button>
                        <button type="button" onClick={() => m.deleteComment.mutate(c.id)} aria-label={t('Delete')} className="rounded p-1 hover:bg-muted">
                          <Trash2 className="size-3.5" aria-hidden />
                        </button>
                      </span>
                    )}
                  </p>
                </>
              )}
              {c.replies.length > 0 && (
                <ul className="mt-2 space-y-2 border-s-2 border-primary/30 ps-3">
                  {c.replies.map((r) => (
                    <li key={r.id} className="text-sm">
                      <span className="font-medium">{r.name}</span> <span className="text-xs text-muted-foreground">{when(r.at)}</span>
                      <p className="whitespace-pre-wrap">{r.body}</p>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
          {list.data && list.data.length === 0 && <li className="text-sm text-muted-foreground">{t('No comments yet. Ask a question or share a thought.')}</li>}
        </ul>
        <form
          className="mt-4 space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!body.trim()) return;
            setError(null);
            void m.comment.mutateAsync({ subjectType: subject.type, subjectId: subject.id, body: body.trim() }).then(() => setBody(''), (err: Error) => setError(err.message));
          }}
        >
          <Textarea rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder={t('Write a comment or question')} aria-label={t('Your comment')} />
          {error && (
            <p role="alert" className="text-xs text-critical">
              {error}
            </p>
          )}
          <div className="flex justify-end">
            <Button type="submit" size="sm" disabled={!body.trim() || m.comment.isPending}>
              <Send className="size-4" aria-hidden /> {t('Post comment')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
