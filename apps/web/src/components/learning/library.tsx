'use client';

import { LEARNING_MODULE_STATUS_LABEL, type LearningLibraryView, type LibraryCourse } from '@dealflow/types';
import { Badge, Button, cn, Input, Skeleton } from '@dealflow/ui';
import { useQueryClient } from '@tanstack/react-query';
import { BarChart3, CheckSquare, Clock, Library, Lock, Pencil, PlayCircle, Plus, Search, Square, Trash2, Users, X } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useT } from '@/lib/i18n';
import { LEARNING_KEY, learningApi, minutesText, useCategories, useLibrary } from '@/lib/learning';
import { Bar, CategoryChip, EmptyState, ErrorLine, LevelBadge, MATERIAL_ICON, MaterialChip, pct } from './bits';
import { Stars } from './feedback-notes';

/*
 * The course library (ADR 0109): every course in the organisation that is open to everyone, plus the ones given to
 * the person and the ones they made. Course makers pick several and delete them at once.
 */

type Filter = 'all' | 'mine' | 'editable' | 'drafts';

const STATUS_TONE = { DRAFT: 'warning', PUBLISHED: 'success', ARCHIVED: 'neutral' } as const;

export function CourseLibrary({ onCreate }: { onCreate?: () => void }) {
  const t = useT();
  const q = useLibrary();
  const categories = useCategories();
  const qc = useQueryClient();
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const v: LearningLibraryView | undefined = q.data;
  const courses = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (v?.courses ?? []).filter((c) => {
      if (needle && !`${c.title} ${c.subject ?? ''} ${c.number} ${c.ownerWorkspace ?? ''} ${c.createdBy ?? ''}`.toLowerCase().includes(needle)) return false;
      if (categoryId && c.category?.id !== categoryId) return false;
      if (filter === 'mine') return !!c.mine;
      if (filter === 'editable') return c.canEdit;
      if (filter === 'drafts') return c.status !== 'PUBLISHED';
      return true;
    });
  }, [v, search, categoryId, filter]);

  if (q.isLoading) return <LibrarySkeleton />;
  if (q.error || !v) return <ErrorLine error={q.error ?? new Error()} />;

  const editable = v.courses.filter((c) => c.canEdit);
  const shownEditable = courses.filter((c) => c.canEdit);
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allPicked = shownEditable.length > 0 && shownEditable.every((c) => picked.has(c.moduleId));
  const stopSelecting = () => { setSelecting(false); setPicked(new Set()); setConfirm(false); };

  const removeMany = async () => {
    setBusy(true);
    setError(null);
    try {
      const out = await learningApi.removeModules([...picked]);
      setNotice(t('{n} courses deleted.', { n: out.deleted }) + (out.skipped ? ` ${t('{n} could not be deleted because another workspace owns them.', { n: out.skipped })}` : ''));
      stopSelecting();
      await qc.invalidateQueries({ queryKey: LEARNING_KEY });
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4" data-course-library>
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('Search courses, subjects or who made them')} title={t('Search courses, subjects or who made them')} aria-label={t('Search courses')} className="h-10 ps-9" data-library-search />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} aria-label={t('Category')} className="h-10 min-w-[10rem] rounded-md border bg-surface px-2 text-sm">
            <option value="">{t('All categories')}</option>
            {categories.data?.map((c) => <option key={c.id} value={c.id}>{t.maybe(c.name)}</option>)}
          </select>
          {editable.length > 0 && !selecting && (
            <Button variant="outline" onClick={() => setSelecting(true)} data-select-courses><CheckSquare className="size-4" aria-hidden />{t('Select to delete')}</Button>
          )}
          {v.canCreate && onCreate && (
            <Button onClick={onCreate} data-library-new><Plus className="size-4" aria-hidden />{t('New course')}</Button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t('Show')}>
        {(
          [
            ['all', t('All courses'), v.courses.length],
            ['mine', t('Given to me'), v.courses.filter((c) => c.mine).length],
            ...(editable.length ? ([['editable', t('Made by my workspace'), editable.length], ['drafts', t('Drafts and archived'), editable.filter((c) => c.status !== 'PUBLISHED').length]] as const) : []),
          ] as const
        ).map(([k, label, n]) => (
          <button key={k} type="button" onClick={() => setFilter(k)} aria-pressed={filter === k} className={cn('inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium', filter === k ? 'bg-foreground text-background' : 'bg-muted text-muted-foreground hover:text-foreground')} data-library-filter={k}>
            {label}<span className={cn('rounded-full px-1.5 tabular-nums', filter === k ? 'bg-background/20' : 'bg-background')}>{n}</span>
          </button>
        ))}
      </div>

      {notice && (
        <p role="status" className="flex items-start justify-between gap-2 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-100" data-library-notice>
          {notice}
          <button type="button" onClick={() => setNotice(null)} aria-label={t('Close')} className="shrink-0"><X className="size-4" aria-hidden /></button>
        </p>
      )}

      {selecting && (
        <div className="sticky top-2 z-20 flex flex-wrap items-center gap-3 rounded-2xl border border-rose-200 bg-surface/95 p-3 shadow-lg backdrop-blur dark:border-rose-900" data-bulk-bar>
          <button type="button" onClick={() => setPicked(allPicked ? new Set() : new Set(shownEditable.map((c) => c.moduleId)))} className="inline-flex items-center gap-2 text-sm font-medium" data-pick-all>
            {allPicked ? <CheckSquare className="size-4 text-rose-600" aria-hidden /> : <Square className="size-4" aria-hidden />}
            {allPicked ? t('Clear the selection') : t('Select all I can delete ({n})', { n: shownEditable.length })}
          </button>
          <span className="text-sm text-muted-foreground" data-picked-count>{t('{n} selected', { n: picked.size })}</span>
          <div className="ms-auto flex flex-wrap gap-2">
            <Button variant="ghost" onClick={stopSelecting}>{t('Cancel')}</Button>
            <Button onClick={() => setConfirm(true)} disabled={!picked.size || busy} className="bg-rose-600 text-white hover:bg-rose-700" data-bulk-delete><Trash2 className="size-4" aria-hidden />{t('Delete selected')}</Button>
          </div>
          {confirm && (
            <div role="alertdialog" aria-labelledby="lrn-bulk-title" className="w-full rounded-xl bg-rose-50 p-3 text-sm text-rose-950 dark:bg-rose-950/40 dark:text-rose-100" data-bulk-confirm>
              <p id="lrn-bulk-title" className="font-semibold">{t('Delete {n} courses?', { n: picked.size })}</p>
              <p>{t('Published courses are deleted too, with everyone’s progress, answers and notes on them. Certificates already issued stay valid. You will be asked for your password.')}</p>
              <div className="mt-2 flex gap-2">
                <Button variant="ghost" size="sm" onClick={() => setConfirm(false)}>{t('Keep them')}</Button>
                <Button size="sm" onClick={removeMany} disabled={busy} className="bg-rose-600 text-white hover:bg-rose-700" data-bulk-delete-yes>{busy ? t('Deleting…') : t('Yes, delete')}</Button>
              </div>
            </div>
          )}
          <ErrorLine error={error} />
        </div>
      )}

      {courses.length ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {courses.map((c) => (
            <CourseCard key={c.moduleId} c={c} selecting={selecting && c.canEdit} picked={picked.has(c.moduleId)} onPick={() => toggle(c.moduleId)} />
          ))}
        </div>
      ) : (
        <EmptyState
          icon={Library}
          title={v.courses.length ? t('No course matches') : t('No courses yet')}
          body={v.courses.length ? t('Try another search or filter.') : v.canCreate ? t('Create the first course. Courses open to everyone appear here for every workspace.') : t('Courses your organisation publishes appear here.')}
          action={!v.courses.length && v.canCreate && onCreate ? <Button onClick={onCreate}><Plus className="size-4" aria-hidden />{t('New course')}</Button> : undefined}
        />
      )}
    </div>
  );
}

function CourseCard({ c, selecting, picked, onPick }: { c: LibraryCourse; selecting: boolean; picked: boolean; onPick: () => void }) {
  const t = useT();
  const Icon = MATERIAL_ICON[c.materialType];
  const accent = c.category?.color ?? '#7c3aed';
  const take = c.canTake && c.status === 'PUBLISHED';
  return (
    <article className={cn('lrn-card', picked && 'ring-2 ring-rose-500')} style={{ ['--lrn-accent' as string]: accent }} data-library-card={c.number} data-status={c.status}>
      <div className="lrn-cover" style={c.thumbnailUrl ? { backgroundImage: `url(${c.thumbnailUrl})` } : undefined}>
        {!c.thumbnailUrl && <Icon className="absolute end-4 top-4 size-14 text-white/25" aria-hidden />}
        <div className="absolute inset-x-3 top-3 z-10 flex flex-wrap gap-1.5 pe-12">
          {c.status !== 'PUBLISHED' && <span className="rounded-full bg-white/90 px-2 py-0.5 text-[11px] font-bold uppercase text-slate-800">{t.maybe(LEARNING_MODULE_STATUS_LABEL[c.status])}</span>}
          {c.visibility === 'ASSIGNED' && <span className="inline-flex items-center gap-1 rounded-full bg-slate-900/60 px-2 py-0.5 text-[11px] font-semibold text-white"><Lock className="size-3" aria-hidden />{t('Only people it is sent to')}</span>}
        </div>
        {selecting && (
          <label className="absolute end-3 top-3 z-20 grid size-8 cursor-pointer place-items-center rounded-lg bg-white shadow">
            <input type="checkbox" checked={picked} onChange={onPick} className="size-4 accent-rose-600" aria-label={t('Select {title}', { title: c.title })} data-pick-course={c.number} />
          </label>
        )}
        <p className="absolute bottom-2 start-3 z-10 font-mono text-[11px] text-white/85">{c.number}</p>
      </div>
      <div className="flex flex-1 flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <CategoryChip category={c.category} />
          <LevelBadge level={c.level} />
        </div>
        <div className="min-w-0">
          <h3 className="break-words font-semibold leading-snug">{c.title}</h3>
          {(c.subject || c.description) && <p className="mt-1 line-clamp-2 break-words text-xs text-muted-foreground">{c.subject || c.description}</p>}
        </div>
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <MaterialChip type={c.materialType} />
          <span className="inline-flex items-center gap-1"><Clock className="size-3.5" aria-hidden />{minutesText(c.estimatedMinutes, t)}</span>
          <span>{t.plural('learning.lessons', c.lessons)}</span>
          {c.questions > 0 && <span>{t.plural('learning.marks', c.totalMarks)}</span>}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="min-w-0 break-words text-muted-foreground">{t('By {who}', { who: c.ownerWorkspace ? t.maybe(c.ownerWorkspace) : (c.createdBy ?? t('SampForce')) })}</span>
          <span className="inline-flex items-center gap-1" data-rating>
            <Stars value={c.rating.average} />
            {c.rating.count > 0 && <span className="tabular-nums text-muted-foreground">({c.rating.count})</span>}
          </span>
        </div>
        {c.mine && (
          <div className="space-y-1" data-my-progress>
            <div className="flex justify-between text-xs"><span className="text-muted-foreground">{t('My progress')}</span><span className="tabular-nums">{c.mine.progress}%{c.mine.bestScore !== null ? ` · ${t('Best {score}', { score: pct(c.mine.bestScore) })}` : ''}</span></div>
            <Bar percent={c.mine.progress} label={t('My progress')} />
          </div>
        )}
        {c.stats && (
          <div className="grid grid-cols-3 gap-1 rounded-xl bg-muted/60 p-2 text-center text-[11px]" data-course-stats>
            <span><b className="block text-sm tabular-nums">{c.stats.assigned}</b>{t('Assigned')}</span>
            <span><b className="block text-sm tabular-nums">{c.stats.attempted}</b>{t('Attempted')}</span>
            <span><b className="block text-sm tabular-nums">{c.stats.passed}</b>{t('Passed')}</span>
          </div>
        )}
        <div className="mt-auto flex flex-wrap gap-2">
          {take && (
            <Button asChild className="min-w-[8rem] flex-1" variant={c.mine?.status === 'COMPLETED' ? 'outline' : 'default'}>
              <Link href={`/app/learning/${c.moduleId}`}><PlayCircle className="size-4" aria-hidden />{c.mine ? (c.mine.status === 'COMPLETED' ? t('Review') : c.mine.status === 'NOT_STARTED' ? t('Start') : t('Continue')) : t('Start learning')}</Link>
            </Button>
          )}
          {c.canEdit && (
            <Button asChild variant="outline" className="flex-1">
              <Link href={`/app/learning/manage/${c.moduleId}`}><Pencil className="size-4" aria-hidden />{t('Edit')}</Link>
            </Button>
          )}
          {c.stats && (
            <Button asChild variant="outline" className="flex-1">
              <Link href={`/app/learning/manage/${c.moduleId}?step=progress`}><BarChart3 className="size-4" aria-hidden />{t('Progress')}</Link>
            </Button>
          )}
          {c.canAssign && !c.canEdit && c.status === 'PUBLISHED' && (
            <Button asChild variant="outline" className="flex-1">
              <Link href={`/app/learning/manage/${c.moduleId}?step=assign`}><Users className="size-4" aria-hidden />{t('Send to people')}</Link>
            </Button>
          )}
          {!take && !c.canEdit && !c.stats && <Badge tone={STATUS_TONE[c.status]}>{t.maybe(LEARNING_MODULE_STATUS_LABEL[c.status])}</Badge>}
        </div>
      </div>
    </article>
  );
}

function LibrarySkeleton() {
  return (
    <div className="space-y-4" aria-busy>
      <Skeleton className="h-10 rounded-xl" />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-80 rounded-2xl" />)}
      </div>
    </div>
  );
}
