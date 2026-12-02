'use client';

import type { LearningNoteRow, NoteExportFormat } from '@dealflow/types';
import { Button, cn, Dialog, DialogContent, DialogDescription, DialogTitle, Skeleton } from '@dealflow/ui';
import { Bookmark, Download, FileText, FileType2, Star, StickyNote } from 'lucide-react';
import { useState } from 'react';
import { useT } from '@/lib/i18n';
import { clockText, downloadNotes, useCourseNotes } from '@/lib/learning';
import { dateText, ErrorLine } from './bits';

/*
 * Feedback stars and notes downloads (ADR 0109): shared by the player, the course progress panel and the library.
 */

/** Read-only stars, with the number said to screen readers. */
export function Stars({ value, size = 'sm', className }: { value: number | null; size?: 'sm' | 'md'; className?: string }) {
  const t = useT();
  const v = value ?? 0;
  return (
    <span className={cn('inline-flex items-center gap-0.5', className)} role="img" aria-label={value === null ? t('No ratings yet') : t('{n} of 5 stars', { n: Math.round(v * 10) / 10 })}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Star key={i} aria-hidden className={cn(size === 'md' ? 'size-5' : 'size-3.5', v >= i - 0.25 ? 'fill-amber-400 text-amber-400' : v >= i - 0.75 ? 'fill-amber-200 text-amber-400' : 'text-muted-foreground/40')} />
      ))}
    </span>
  );
}

/** Stars a person picks, one to five. */
export function StarInput({ value, onChange, disabled }: { value: number; onChange: (n: number) => void; disabled?: boolean }) {
  const t = useT();
  const [hover, setHover] = useState(0);
  const shown = hover || value;
  return (
    <div role="radiogroup" aria-label={t('Your rating')} className="inline-flex gap-1" onMouseLeave={() => setHover(0)}>
      {[1, 2, 3, 4, 5].map((i) => (
        <button
          key={i}
          type="button"
          role="radio"
          aria-checked={value === i}
          aria-label={t('{n} of 5 stars', { n: i })}
          disabled={disabled}
          onMouseEnter={() => setHover(i)}
          onFocus={() => setHover(i)}
          onBlur={() => setHover(0)}
          onClick={() => onChange(i)}
          className="rounded-md p-0.5 transition-transform hover:scale-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-600"
          data-star={i}
        >
          <Star className={cn('size-7', shown >= i ? 'fill-amber-400 text-amber-400' : 'text-muted-foreground/50')} aria-hidden />
        </button>
      ))}
    </div>
  );
}

const FORMATS: { format: NoteExportFormat; label: string; icon: typeof FileText }[] = [
  { format: 'docx', label: 'Word', icon: FileText },
  { format: 'pdf', label: 'PDF', icon: FileType2 },
  { format: 'txt', label: 'TXT', icon: StickyNote },
];

/** Three buttons that download a person's notes as Word, PDF or a text file. */
export function NotesDownload({ moduleId, userId, disabled, compact }: { moduleId: string; userId?: string; disabled?: boolean; compact?: boolean }) {
  const t = useT();
  const [busy, setBusy] = useState<NoteExportFormat | null>(null);
  const [error, setError] = useState<unknown>(null);
  const get = async (format: NoteExportFormat) => {
    setBusy(format);
    setError(null);
    try {
      await downloadNotes(moduleId, format, userId);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t('Download notes')} data-notes-download>
        {!compact && <span className="me-1 inline-flex items-center gap-1 text-xs font-medium text-muted-foreground"><Download className="size-3.5" aria-hidden />{t('Download')}</span>}
        {FORMATS.map(({ format, label, icon: Icon }) => (
          <Button key={format} type="button" size="sm" variant="outline" disabled={disabled || busy !== null} onClick={() => get(format)} data-notes-format={format} aria-label={t('Download notes as {format}', { format: label })}>
            <Icon className="size-3.5" aria-hidden />
            {busy === format ? '…' : label}
          </Button>
        ))}
      </div>
      <ErrorLine error={error} />
    </div>
  );
}

/** One note, as the learner wrote it. */
export function NoteItem({ n }: { n: LearningNoteRow }) {
  const t = useT();
  return (
    <li className="rounded-xl border p-3" data-note-item>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        {n.bookmark && <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 font-semibold text-amber-800 dark:bg-amber-950/50 dark:text-amber-200"><Bookmark className="size-3" aria-hidden />{t('Bookmark')}</span>}
        <span className="font-medium text-foreground">{n.lessonTitle ?? t('Whole course')}</span>
        {typeof n.positionSeconds === 'number' && <span className="font-mono">{clockText(n.positionSeconds)}</span>}
        <span>{dateText(n.createdAt)}</span>
      </div>
      {n.body && <p className="mt-1.5 whitespace-pre-wrap break-words text-sm">{n.body}</p>}
    </li>
  );
}

/** Someone's notes on a course, for their manager or the Super Workspace, with the downloads. */
export function NotesDialog({ moduleId, person, onClose }: { moduleId: string; person: { id: string; name: string } | null; onClose: () => void }) {
  const t = useT();
  const q = useCourseNotes(moduleId, person?.id, !!person);
  return (
    <Dialog open={!!person} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="top-[8%] max-h-[84dvh] max-w-xl space-y-4 overflow-y-auto p-5 sm:p-6">
        <DialogTitle className="text-lg font-semibold">{t('Notes by {name}', { name: person?.name ?? '' })}</DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">{t('What they wrote while learning, with the lesson and the moment in the video.')}</DialogDescription>
        {person && <NotesDownload moduleId={moduleId} userId={person.id} disabled={!q.data?.length} />}
        {q.isLoading ? (
          <Skeleton className="h-32 rounded-xl" />
        ) : q.error ? (
          <ErrorLine error={q.error} />
        ) : q.data?.length ? (
          <ul className="space-y-2" data-notes-list>{q.data.map((n) => <NoteItem key={n.id} n={n} />)}</ul>
        ) : (
          <p className="text-sm text-muted-foreground">{t('No notes yet.')}</p>
        )}
      </DialogContent>
    </Dialog>
  );
}
