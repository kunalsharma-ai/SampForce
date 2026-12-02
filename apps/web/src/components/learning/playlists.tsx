'use client';

import { PLAYLIST_COLORS, type LibraryCourse, type PlaylistView } from '@dealflow/types';
import { Button, cn, Dialog, DialogContent, DialogDescription, DialogTitle, Input, Label, Skeleton } from '@dealflow/ui';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, CheckCircle2, Circle, Clock, ListVideo, Pencil, PlayCircle, Plus, Search, Send, Trash2, X } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useT } from '@/lib/i18n';
import { LEARNING_KEY, learningApi, minutesText, useAssignees, useLibrary } from '@/lib/learning';
import { Bar, EmptyState, ErrorLine } from './bits';

/*
 * Course playlists (ADR 0109): a few courses in an order, sent to people in one go. Each course is still a course of
 * its own, with its own progress, marks and certificate.
 */

export function Playlists() {
  const t = useT();
  const q = useLibrary();
  const [editing, setEditing] = useState<PlaylistView | 'new' | null>(null);
  const [sending, setSending] = useState<PlaylistView | null>(null);
  if (q.isLoading) return <Skeleton className="h-72 rounded-2xl" />;
  if (q.error || !q.data) return <ErrorLine error={q.error ?? new Error()} />;
  const v = q.data;
  return (
    <div className="space-y-4" data-playlists>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-muted-foreground">{t('A playlist puts several courses in order, like a learning path. Send the whole playlist, or single courses from the library.')}</p>
        {v.canCreate && <Button onClick={() => setEditing('new')} data-new-playlist><Plus className="size-4" aria-hidden />{t('New playlist')}</Button>}
      </div>
      {v.playlists.length ? (
        <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
          {v.playlists.map((p) => <PlaylistCard key={p.id} p={p} onEdit={() => setEditing(p)} onSend={() => setSending(p)} canSend={v.canManage} />)}
        </div>
      ) : (
        <EmptyState icon={ListVideo} title={t('No playlists yet')} body={v.canCreate ? t('Group courses into a playlist, for example “New joiner essentials”, and send it to people in one go.') : t('Playlists your organisation makes appear here.')} action={v.canCreate ? <Button onClick={() => setEditing('new')}><Plus className="size-4" aria-hidden />{t('New playlist')}</Button> : undefined} />
      )}
      {editing && <PlaylistDialog initial={editing === 'new' ? null : editing} courses={v.courses} onClose={() => setEditing(null)} />}
      {sending && <SendPlaylistDialog p={sending} onClose={() => setSending(null)} />}
    </div>
  );
}

function PlaylistCard({ p, onEdit, onSend, canSend }: { p: PlaylistView; onEdit: () => void; onSend: () => void; canSend: boolean }) {
  const t = useT();
  const qc = useQueryClient();
  const [error, setError] = useState<unknown>(null);
  const [confirm, setConfirm] = useState(false);
  const total = p.courses.length;
  const remove = async () => {
    setError(null);
    try {
      await learningApi.removePlaylist(p.id);
      void qc.invalidateQueries({ queryKey: [...LEARNING_KEY, 'library'] });
    } catch (e) {
      setError(e);
    }
  };
  return (
    <article className="lrn-card" style={{ ['--lrn-accent' as string]: p.color }} data-playlist={p.title}>
      <div className="relative overflow-hidden p-5 text-white" style={{ background: `linear-gradient(135deg, ${p.color}, color-mix(in srgb, ${p.color} 45%, #0f172a))` }}>
        <ListVideo className="absolute -end-2 -top-2 size-24 text-white/10" aria-hidden />
        <p className="text-xs font-semibold uppercase tracking-wider text-white/80">{t('Playlist')}</p>
        <h3 className="mt-1 break-words text-lg font-bold leading-snug">{p.title}</h3>
        {p.description && <p className="mt-1 line-clamp-2 break-words text-sm text-white/85">{p.description}</p>}
        <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-white/85">
          <span>{t('{n} courses', { n: total })}</span>
          <span className="inline-flex items-center gap-1"><Clock className="size-3.5" aria-hidden />{minutesText(p.totalMinutes, t)}</span>
          {p.ownerWorkspace && <span>{t('By {who}', { who: t.maybe(p.ownerWorkspace) })}</span>}
        </p>
      </div>
      <div className="flex flex-1 flex-col gap-3 p-4">
        {p.completed > 0 || p.courses.some((c) => c.mine) ? (
          <div className="space-y-1">
            <div className="flex justify-between text-xs"><span className="text-muted-foreground">{t('My progress')}</span><span className="tabular-nums" data-playlist-done>{t('{done} of {all} completed', { done: p.completed, all: total })}</span></div>
            <Bar percent={total ? (p.completed / total) * 100 : 0} label={t('My progress')} />
          </div>
        ) : null}
        <ol className="space-y-1.5">
          {p.courses.map((c, i) => (
            <li key={c.moduleId}>
              <Link href={`/app/learning/${c.moduleId}`} className="flex items-start gap-3 rounded-lg p-2 text-sm hover:bg-muted" data-playlist-course={c.number}>
                {c.mine?.status === 'COMPLETED' ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-500" aria-label={t('Completed')} /> : c.mine ? <PlayCircle className="mt-0.5 size-4 shrink-0 text-sky-500" aria-hidden /> : <Circle className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />}
                <span className="min-w-0 flex-1">
                  <span className="block break-words font-medium leading-snug">{i + 1}. {c.title}</span>
                  <span className="text-xs text-muted-foreground">{c.number} · {minutesText(c.estimatedMinutes, t)}{c.status !== 'PUBLISHED' ? ` · ${t('Not published')}` : ''}{c.mine ? ` · ${c.mine.progress}%` : ''}</span>
                </span>
              </Link>
            </li>
          ))}
        </ol>
        {confirm && (
          <div role="alertdialog" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-950 dark:bg-rose-950/40 dark:text-rose-100">
            <p>{t('Delete this playlist? The courses and everyone’s progress on them are kept.')}</p>
            <div className="mt-2 flex gap-2"><Button size="sm" variant="ghost" onClick={() => setConfirm(false)}>{t('Cancel')}</Button><Button size="sm" onClick={remove} className="bg-rose-600 text-white hover:bg-rose-700" data-delete-playlist-yes>{t('Delete playlist')}</Button></div>
          </div>
        )}
        <ErrorLine error={error} />
        <div className="mt-auto flex flex-wrap gap-2 pt-1">
          {canSend && <Button onClick={onSend} className="flex-1" data-send-playlist><Send className="size-4" aria-hidden />{t('Send to people')}</Button>}
          {p.canEdit && <Button variant="outline" onClick={onEdit} data-edit-playlist><Pencil className="size-4" aria-hidden />{t('Edit')}</Button>}
          {p.canEdit && <Button variant="outline" onClick={() => setConfirm(true)} aria-label={t('Delete playlist')} data-delete-playlist><Trash2 className="size-4" aria-hidden /></Button>}
        </div>
      </div>
    </article>
  );
}

/** Make or change a playlist: its name, colour, and the courses in order. */
function PlaylistDialog({ initial, courses, onClose }: { initial: PlaylistView | null; courses: LibraryCourse[]; onClose: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const [title, setTitle] = useState(initial?.title ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [color, setColor] = useState(initial?.color ?? PLAYLIST_COLORS[0]);
  const [ids, setIds] = useState<string[]>(initial?.courses.map((c) => c.moduleId) ?? []);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  // Courses that can go in a playlist: the ones the person may send to people, or made themselves.
  const offer = useMemo(() => courses.filter((c) => c.canAssign || c.canEdit), [courses]);
  const byId = useMemo(() => new Map(courses.map((c) => [c.moduleId, c])), [courses]);
  const shown = offer.filter((c) => !ids.includes(c.moduleId) && `${c.title} ${c.number}`.toLowerCase().includes(search.trim().toLowerCase()));
  const move = (i: number, d: -1 | 1) => setIds((list) => { const n = [...list]; const j = i + d; if (j < 0 || j >= n.length) return n; [n[i], n[j]] = [n[j]!, n[i]!]; return n; });
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const input = { title: title.trim(), description: description.trim(), color, moduleIds: ids };
      if (initial) await learningApi.updatePlaylist(initial.id, input);
      else await learningApi.createPlaylist(input);
      await qc.invalidateQueries({ queryKey: [...LEARNING_KEY, 'library'] });
      onClose();
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="top-[5%] max-h-[90dvh] max-w-2xl overflow-y-auto p-5 sm:p-6">
        <form onSubmit={save} className="space-y-4" data-playlist-form>
          <DialogTitle className="text-lg font-semibold">{initial ? t('Edit playlist') : t('New playlist')}</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">{t('Pick the courses and put them in the order people should take them.')}</DialogDescription>
          <div className="space-y-1.5">
            <Label htmlFor="pl-title">{t('Name')}</Label>
            <Input id="pl-title" value={title} onChange={(e) => setTitle(e.target.value)} required minLength={3} maxLength={160} placeholder={t('For example: New joiner essentials')} autoFocus />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pl-about">{t('About')}</Label>
            <textarea id="pl-about" value={description} onChange={(e) => setDescription(e.target.value)} rows={2} maxLength={1000} className="w-full rounded-md border bg-surface p-2 text-sm" />
          </div>
          <fieldset className="space-y-1.5">
            <legend className="text-sm font-medium">{t('Colour')}</legend>
            <div className="flex flex-wrap gap-2">
              {PLAYLIST_COLORS.map((c) => (
                <button key={c} type="button" onClick={() => setColor(c)} aria-pressed={color === c} aria-label={c} className={cn('size-8 rounded-full ring-offset-2 ring-offset-surface', color === c && 'ring-2 ring-foreground')} style={{ background: c }} />
              ))}
            </div>
          </fieldset>
          <div className="grid gap-4 md:grid-cols-2">
            <section className="space-y-2">
              <h4 className="text-sm font-medium">{t('In this playlist ({n})', { n: ids.length })}</h4>
              {ids.length ? (
                <ol className="space-y-1.5" data-playlist-order>
                  {ids.map((id, i) => {
                    const c = byId.get(id);
                    return (
                      <li key={id} className="flex items-start gap-2 rounded-lg border p-2 text-sm">
                        <span className="lrn-num mt-0.5">{i + 1}</span>
                        <span className="min-w-0 flex-1 break-words leading-snug">{c?.title ?? t('A course you cannot see')}</span>
                        <span className="flex shrink-0 gap-0.5">
                          <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label={t('Move up')} className="rounded p-1 hover:bg-muted disabled:opacity-30"><ArrowUp className="size-3.5" aria-hidden /></button>
                          <button type="button" onClick={() => move(i, 1)} disabled={i === ids.length - 1} aria-label={t('Move down')} className="rounded p-1 hover:bg-muted disabled:opacity-30"><ArrowDown className="size-3.5" aria-hidden /></button>
                          <button type="button" onClick={() => setIds((l) => l.filter((x) => x !== id))} aria-label={t('Remove')} className="rounded p-1 hover:bg-muted hover:text-critical"><X className="size-3.5" aria-hidden /></button>
                        </span>
                      </li>
                    );
                  })}
                </ol>
              ) : (
                <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">{t('Add courses from the list.')}</p>
              )}
            </section>
            <section className="space-y-2">
              <h4 className="text-sm font-medium">{t('Courses')}</h4>
              <div className="relative">
                <Search className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('Search courses')} aria-label={t('Search courses')} className="ps-8" />
              </div>
              <ul className="max-h-64 space-y-1 overflow-y-auto pe-1">
                {shown.map((c) => (
                  <li key={c.moduleId}>
                    <button type="button" onClick={() => setIds((l) => [...l, c.moduleId])} className="flex w-full items-start gap-2 rounded-lg p-2 text-start text-sm hover:bg-muted" data-add-course={c.number}>
                      <Plus className="mt-0.5 size-4 shrink-0 text-violet-600" aria-hidden />
                      <span className="min-w-0 flex-1"><span className="block break-words leading-snug">{c.title}</span><span className="text-xs text-muted-foreground">{c.number}{c.status !== 'PUBLISHED' ? ` · ${t('Not published')}` : ''}</span></span>
                    </button>
                  </li>
                ))}
                {!shown.length && <li className="p-2 text-sm text-muted-foreground">{t('No more courses to add.')}</li>}
              </ul>
            </section>
          </div>
          <ErrorLine error={error} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>{t('Cancel')}</Button>
            <Button type="submit" disabled={busy || title.trim().length < 3 || !ids.length} data-save-playlist>{busy ? t('Saving…') : t('Save playlist')}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Send every published course of a playlist to the people picked. */
function SendPlaylistDialog({ p, onClose }: { p: PlaylistView; onClose: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const people = useAssignees();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [dueAt, setDueAt] = useState('');
  const [mandatory, setMandatory] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState<string | null>(null);
  const shown = (people.data ?? []).filter((x) => `${x.name} ${x.workspace}`.toLowerCase().includes(search.trim().toLowerCase()));
  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      const out = await learningApi.assignPlaylist(p.id, { userIds: [...picked], mandatory, ...(dueAt ? { dueAt: new Date(`${dueAt}T23:59:00`).toISOString() } : {}) });
      setDone(
        [t('Sent {courses} courses: {n} new assignments.', { courses: out.courses, n: out.assigned }), out.already ? t('{n} already had it.', { n: out.already }) : '', out.skipped.length ? t('Not sent, not published yet: {list}.', { list: out.skipped.join(', ') }) : '']
          .filter(Boolean)
          .join(' '),
      );
      setPicked(new Set());
      void qc.invalidateQueries({ queryKey: LEARNING_KEY });
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="top-[5%] max-h-[90dvh] max-w-lg overflow-y-auto p-5 sm:p-6">
        <div className="space-y-4" data-send-playlist-dialog>
          <DialogTitle className="text-lg font-semibold">{t('Send “{title}”', { title: p.title })}</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">{t('Each person gets every published course of the playlist. It shows on their dashboard and on yours.')}</DialogDescription>
          <div className="relative">
            <Search className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('Search people')} aria-label={t('Search people')} className="ps-8" />
          </div>
          {people.isLoading ? (
            <Skeleton className="h-40 rounded-xl" />
          ) : (
            <ul className="max-h-64 space-y-1 overflow-y-auto rounded-xl border p-1">
              {shown.map((x) => (
                <li key={x.id}>
                  <label className="flex cursor-pointer items-start gap-2 rounded-lg p-2 text-sm hover:bg-muted" data-pick-person={x.name}>
                    <input type="checkbox" checked={picked.has(x.id)} onChange={(e) => setPicked((s) => { const n = new Set(s); if (e.target.checked) n.add(x.id); else n.delete(x.id); return n; })} className="mt-0.5 accent-violet-600" />
                    <span className="min-w-0"><span className="block font-medium">{x.name}</span><span className="text-xs text-muted-foreground">{t.maybe(x.workspace)}</span></span>
                  </label>
                </li>
              ))}
              {!shown.length && <li className="p-2 text-sm text-muted-foreground">{t('Nobody matches.')}</li>}
            </ul>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5"><Label htmlFor="pl-due">{t('Deadline (optional)')}</Label><Input id="pl-due" type="date" value={dueAt} onChange={(e) => setDueAt(e.target.value)} /></div>
            <label className="flex items-center gap-2 self-end rounded-xl border p-2.5 text-sm"><input type="checkbox" checked={mandatory} onChange={(e) => setMandatory(e.target.checked)} className="accent-violet-600" />{t('Mandatory')}</label>
          </div>
          {done && <p role="status" className="rounded-lg bg-emerald-50 p-2 text-sm text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-100" data-send-result>{done}</p>}
          <ErrorLine error={error} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>{done ? t('Close') : t('Cancel')}</Button>
            <Button onClick={send} disabled={busy || !picked.size} data-send-playlist-yes><Send className="size-4" aria-hidden />{busy ? t('Sending…') : t('Send to {n} people', { n: picked.size })}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
