'use client';

import { CONTENT_LANGUAGE_LABEL, CONTENT_LANGUAGES, type ContentLanguage, LEARNING_MODULE_STATUS_LABEL, type LearningManageView, type VideoInfo } from '@dealflow/types';
import { Badge, Button, cn, Dialog, DialogContent, DialogDescription, DialogTitle, Input, Label, Skeleton } from '@dealflow/ui';
import { AlertTriangle, Award, BarChart3, BookOpen, CheckCircle2, ClipboardCheck, FileSpreadsheet, Layers, Plus, Settings2, Target, Trash2, Users, XCircle } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { downloadFile } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { LEARNING_KEY, learningApi, lessonFromVideo, useCategories, useLearningReport, useManage } from '@/lib/learning';
import { Bar, CategoryChip, dateText, EmptyState, ErrorLine, LevelBadge, pct, Ring, StatTile, StatusBadge } from './bits';

type Tab = 'modules' | 'people' | 'workspaces' | 'reports';

const STATUS_TONE = { DRAFT: 'warning', PUBLISHED: 'success', ARCHIVED: 'neutral' } as const;

/** The manager and Super Workspace dashboard: modules, people, workspaces and the report. */
export function ManageHome() {
  const t = useT();
  const q = useManage();
  const [tab, setTab] = useState<Tab>('modules');
  const [creating, setCreating] = useState(false);
  if (q.isLoading) return <Skeleton className="h-[30rem] rounded-3xl" />;
  if (q.error || !q.data) {
    return <EmptyState icon={AlertTriangle} title={t('Learning management is for Super and Manager Workspaces')} body={t('You can take your own learning on the My learning page.')} action={<Button asChild><Link href="/app/learning">{t('My learning')}</Link></Button>} />;
  }
  const v = q.data;
  const s = v.stats;
  return (
    <div className="space-y-6" data-learning-manage>
      <section className="lrn-hero p-6 sm:p-8" data-tone="manage">
        <div className="relative z-10 flex flex-wrap items-center gap-6">
          <Ring percent={s.completionPercent} size={120} caption={t('Completion')} light />
          <div className="min-w-0 flex-1 space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-white/80">{v.level === 'SUPER' ? t('Super Workspace') : t('Manager Workspace')}</p>
            <h2 className="text-2xl font-extrabold tracking-tight sm:text-3xl">{t('Learning management')}</h2>
            <p className="max-w-xl text-sm text-white/85">{t('Learners: {people} · Completed: {done} · Overdue: {overdue} · Average score: {avg}', { people: s.assignedPeople, done: s.completed, overdue: s.overdue, avg: pct(s.averageScore) })}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {v.canCreate && (
              <Button onClick={() => setCreating(true)} className="bg-white text-teal-800 hover:bg-white/90" data-new-module>
                <Plus className="size-4" aria-hidden /> {t('New module')}
              </Button>
            )}
            <Button asChild variant="outline" className="border-white/40 bg-white/10 text-white hover:bg-white/20">
              <Link href="/app/learning/marking"><ClipboardCheck className="size-4" aria-hidden />{t('Marking')}{v.marking > 0 && <span className="rounded-full bg-amber-400 px-1.5 text-xs font-bold text-amber-950">{v.marking}</span>}</Link>
            </Button>
            <Button asChild variant="outline" className="border-white/40 bg-white/10 text-white hover:bg-white/20">
              <Link href="/app/learning/certificates"><Award className="size-4" aria-hidden />{t('Certificates')}</Link>
            </Button>
            {v.canConfigure && (
              <Button asChild variant="outline" className="border-white/40 bg-white/10 text-white hover:bg-white/20">
                <Link href="/app/learning/settings"><Settings2 className="size-4" aria-hidden />{t('Settings')}</Link>
              </Button>
            )}
          </div>
        </div>
      </section>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile icon={Layers} label={t('Modules')} value={s.modules} hint={t('{published} published · {drafts} drafts', { published: s.published, drafts: s.drafts })} from="#0d9488" to="#0ea5e9" />
        <StatTile icon={Users} label={t('People assigned')} value={s.assignedPeople} hint={t('{n} started', { n: s.started })} from="#6366f1" to="#8b5cf6" />
        <StatTile icon={CheckCircle2} label={t('Completed')} value={s.completed} hint={t('{n} passed', { n: s.passed })} from="#10b981" to="#14b8a6" />
        <StatTile icon={AlertTriangle} label={t('Overdue')} value={s.overdue} hint={t('{n} pending', { n: s.pending })} from="#ef4444" to="#f97316" />
        <StatTile icon={XCircle} label={t('Failed')} value={s.failed} from="#f43f5e" to="#db2777" />
        <StatTile icon={ClipboardCheck} label={t('Awaiting marking')} value={s.awaitingMarking} from="#f59e0b" to="#eab308" />
        <StatTile icon={Target} label={t('Average score')} value={pct(s.averageScore)} from="#0ea5e9" to="#6366f1" />
        <StatTile icon={Award} label={t('Certificates issued')} value={s.certificates} from="#a855f7" to="#ec4899" />
      </div>

      <div role="tablist" className="flex flex-wrap gap-2">
        {(
          [
            ['modules', t('Modules'), BookOpen],
            ['people', t('People'), Users],
            ['workspaces', t('Workspaces and categories'), BarChart3],
            ['reports', t('Reports'), FileSpreadsheet],
          ] as const
        ).map(([key, label, Icon]) => (
          <button key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)} className={cn('inline-flex items-center gap-2 rounded-full border px-4 py-2 text-sm font-medium', tab === key ? 'border-transparent bg-gradient-to-r from-teal-600 to-indigo-600 text-white shadow' : 'hover:bg-muted')}>
            <Icon className="size-4" aria-hidden /> {label}
          </button>
        ))}
      </div>

      {tab === 'modules' && <ModulesTable v={v} onCreate={() => setCreating(true)} />}
      {tab === 'people' && <PeopleTable v={v} />}
      {tab === 'workspaces' && <Breakdown v={v} />}
      {tab === 'reports' && <Reports v={v} />}
      <NewModuleDialog open={creating} onOpenChange={setCreating} />
    </div>
  );
}

function ModulesTable({ v, onCreate }: { v: LearningManageView; onCreate: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  if (!v.modules.length)
    return <EmptyState icon={BookOpen} title={t('No modules yet')} body={t('Create a module from a video link, documents or written lessons, then assign it to your team.')} action={v.canCreate ? <Button onClick={onCreate}><Plus className="size-4" aria-hidden />{t('New module')}</Button> : undefined} />;
  const editable = v.modules.filter((m) => m.canEdit);
  const all = editable.length > 0 && editable.every((m) => picked.has(m.id));
  const flip = (id: string, on: boolean) => setPicked((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });
  const removeMany = async () => {
    setBusy(true);
    setError(null);
    try {
      const out = await learningApi.removeModules([...picked]);
      setNotice(t('{n} courses deleted.', { n: out.deleted }));
      setPicked(new Set());
      setConfirm(false);
      await qc.invalidateQueries({ queryKey: LEARNING_KEY });
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-3">
      {notice && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-100">{notice}</p>}
      {picked.size > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-rose-200 bg-surface p-3 shadow-sm dark:border-rose-900" data-manage-bulk-bar>
          <span className="text-sm font-medium">{t('{n} selected', { n: picked.size })}</span>
          <div className="ms-auto flex gap-2">
            <Button variant="ghost" onClick={() => { setPicked(new Set()); setConfirm(false); }}>{t('Clear the selection')}</Button>
            <Button onClick={() => setConfirm(true)} className="bg-rose-600 text-white hover:bg-rose-700" data-manage-bulk-delete><Trash2 className="size-4" aria-hidden />{t('Delete selected')}</Button>
          </div>
          {confirm && (
            <div role="alertdialog" className="w-full rounded-xl bg-rose-50 p-3 text-sm text-rose-950 dark:bg-rose-950/40 dark:text-rose-100">
              <p className="font-semibold">{t('Delete {n} courses?', { n: picked.size })}</p>
              <p>{t('Published courses are deleted too, with everyone’s progress, answers and notes on them. Certificates already issued stay valid. You will be asked for your password.')}</p>
              <div className="mt-2 flex gap-2">
                <Button size="sm" variant="ghost" onClick={() => setConfirm(false)}>{t('Keep them')}</Button>
                <Button size="sm" onClick={removeMany} disabled={busy} className="bg-rose-600 text-white hover:bg-rose-700" data-manage-bulk-delete-yes>{busy ? t('Deleting…') : t('Yes, delete')}</Button>
              </div>
            </div>
          )}
          <ErrorLine error={error} />
        </div>
      )}
    <div className="overflow-x-auto rounded-2xl border bg-surface">
      <table className="w-full min-w-[60rem] text-sm">
        <thead className="bg-muted/50 text-start text-xs uppercase tracking-wide text-muted-foreground">
          <tr>
            <th className="w-10 p-3">{editable.length > 0 && <input type="checkbox" checked={all} onChange={(e) => setPicked(e.target.checked ? new Set(editable.map((m) => m.id)) : new Set())} aria-label={t('Select all I can delete ({n})', { n: editable.length })} className="size-4 accent-rose-600" data-manage-pick-all />}</th>
            <th className="p-3 text-start">{t('Module')}</th>
            <th className="p-3 text-start">{t('Status')}</th>
            <th className="p-3 text-end">{t('Lessons')}</th>
            <th className="p-3 text-end">{t('Questions')}</th>
            <th className="p-3 text-end">{t('Assigned')}</th>
            <th className="p-3 text-start">{t('Completion')}</th>
            <th className="p-3 text-end">{t('Average score')}</th>
            <th className="p-3 text-end">{t('Overdue')}</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {v.modules.map((m) => {
            const done = m.stats.assigned ? Math.round((m.stats.completed / m.stats.assigned) * 100) : 0;
            return (
              <tr key={m.id} className="hover:bg-muted/30" data-module-row={m.number}>
                <td className="p-3 align-top">{m.canEdit && <input type="checkbox" checked={picked.has(m.id)} onChange={(e) => flip(m.id, e.target.checked)} aria-label={t('Select {title}', { title: m.title })} className="mt-1 size-4 accent-rose-600" data-manage-pick={m.number} />}</td>
                <td className="p-3">
                  <Link href={`/app/learning/manage/${m.id}`} className="font-medium hover:underline">{m.title}</Link>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span className="font-mono">{m.number}</span>
                    <CategoryChip category={m.category} />
                    <LevelBadge level={m.level} />
                    {m.mandatory && <Badge tone="critical">{t('Mandatory')}</Badge>}
                    {m.ownerWorkspace && <span>{t.maybe(m.ownerWorkspace)}</span>}
                  </div>
                </td>
                <td className="p-3">
                  <Badge tone={STATUS_TONE[m.status]}>{t.maybe(LEARNING_MODULE_STATUS_LABEL[m.status])}</Badge>
                  {m.pendingQuestions > 0 && <p className="mt-1 text-xs text-amber-600">{t('{n} to review', { n: m.pendingQuestions })}</p>}
                </td>
                <td className="p-3 text-end tabular-nums">{m.lessons}</td>
                <td className="p-3 text-end tabular-nums">{m.questions}</td>
                <td className="p-3 text-end tabular-nums">{m.stats.assigned}</td>
                <td className="w-40 p-3">
                  <div className="flex items-center gap-2"><Bar percent={done} label={t('Completion')} className="flex-1" /><span className="w-9 text-end text-xs tabular-nums">{done}%</span></div>
                </td>
                <td className="p-3 text-end tabular-nums">{pct(m.stats.averageScore)}</td>
                <td className={cn('p-3 text-end tabular-nums', m.stats.overdue > 0 && 'font-semibold text-critical')}>{m.stats.overdue}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
    </div>
  );
}

function PeopleTable({ v }: { v: LearningManageView }) {
  const t = useT();
  if (!v.people.length) return <EmptyState icon={Users} title={t('Nobody has learning assigned yet')} />;
  const sorted = [...v.people].sort((a, b) => (b.averageScore ?? -1) - (a.averageScore ?? -1));
  return (
    <div className="overflow-x-auto rounded-2xl border bg-surface">
      <table className="w-full min-w-[48rem] text-sm">
        <thead className="bg-muted/50 text-xs uppercase tracking-wide text-muted-foreground">
          <tr>
            <th className="p-3 text-start">{t('Person')}</th>
            <th className="p-3 text-end">{t('Assigned')}</th>
            <th className="p-3 text-end">{t('Completed')}</th>
            <th className="p-3 text-end">{t('Overdue')}</th>
            <th className="p-3 text-end">{t('Failed')}</th>
            <th className="p-3 text-end">{t('Average score')}</th>
            <th className="p-3 text-end">{t('Certificates')}</th>
            <th className="p-3 text-end">{t('Learning time')}</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {sorted.map((p, i) => (
            <tr key={p.user.id} data-person-row={p.user.name}>
              <td className="p-3">
                <div className="flex items-center gap-2">
                  <span className={cn('grid size-7 place-items-center rounded-full text-xs font-bold', i === 0 ? 'bg-amber-400 text-amber-950' : i === 1 ? 'bg-slate-300 text-slate-800' : i === 2 ? 'bg-orange-300 text-orange-950' : 'bg-muted')}>{i + 1}</span>
                  <div>
                    <p className="font-medium">{p.user.name}</p>
                    <p className="text-xs text-muted-foreground">{p.user.workspace ? t.maybe(p.user.workspace) : ''}</p>
                  </div>
                </div>
              </td>
              <td className="p-3 text-end tabular-nums">{p.assigned}</td>
              <td className="p-3 text-end tabular-nums">{p.completed}</td>
              <td className={cn('p-3 text-end tabular-nums', p.overdue > 0 && 'font-semibold text-critical')}>{p.overdue}</td>
              <td className="p-3 text-end tabular-nums">{p.failed}</td>
              <td className="p-3 text-end tabular-nums">{pct(p.averageScore)}</td>
              <td className="p-3 text-end tabular-nums">{p.certificates}</td>
              <td className="p-3 text-end tabular-nums">{t('{n} min', { n: p.minutes })}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Breakdown({ v }: { v: LearningManageView }) {
  const t = useT();
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <section className="lrn-tile space-y-3">
        <h3 className="font-semibold">{t('By workspace')}</h3>
        {v.byWorkspace.length ? (
          <ul className="space-y-3">
            {v.byWorkspace.map((w) => (
              <li key={w.workspace} className="space-y-1">
                <div className="flex justify-between text-sm">
                  <span className="font-medium">{t.maybe(w.workspace)}</span>
                  <span className="text-xs text-muted-foreground">{t('{people} people · average {avg} · {overdue} overdue', { people: w.people, avg: pct(w.averageScore), overdue: w.overdue })}</span>
                </div>
                <Bar percent={w.completionPercent} label={t.maybe(w.workspace)} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">{t('Nothing assigned yet.')}</p>
        )}
      </section>
      <section className="lrn-tile space-y-3">
        <h3 className="font-semibold">{t('By category')}</h3>
        {v.byCategory.length ? (
          <ul className="space-y-3">
            {v.byCategory.map((c) => (
              <li key={c.category} className="space-y-1">
                <div className="flex justify-between text-sm">
                  <span className="inline-flex items-center gap-2"><span className="size-2.5 rounded-full" style={{ background: c.color }} aria-hidden />{t.maybe(c.category)}</span>
                  <span className="text-xs text-muted-foreground">{t('{n} modules · average {avg}', { n: c.modules, avg: pct(c.averageScore) })}</span>
                </div>
                <Bar percent={c.completionPercent} label={t.maybe(c.category)} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">{t('No modules yet.')}</p>
        )}
      </section>
    </div>
  );
}

function Reports({ v }: { v: LearningManageView }) {
  const t = useT();
  const categories = useCategories();
  const [f, setF] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const query = Object.fromEntries(Object.entries(f).filter(([, x]) => x).map(([k, x]) => [k, k === 'from' ? new Date(`${x}T00:00:00`).toISOString() : k === 'to' ? new Date(`${x}T23:59:59`).toISOString() : x]));
  const r = useLearningReport(query);
  const set = (k: string, x: string) => setF((s) => ({ ...s, [k]: x }));
  const exportXlsx = async () => {
    setBusy(true);
    setError(null);
    try {
      const qs = new URLSearchParams(query);
      await downloadFile(`/learning/reports/export${qs.size ? `?${qs}` : ''}`, 'learning-report.xlsx');
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const select = 'h-9 rounded-md border bg-surface px-2 text-sm';
  return (
    <div className="space-y-4" data-learning-reports>
      <div className="flex flex-wrap items-end gap-3 rounded-2xl border bg-surface p-4">
        <label className="space-y-1 text-xs text-muted-foreground">
          <span className="block">{t('Module')}</span>
          <select className={select} value={f.moduleId ?? ''} onChange={(e) => set('moduleId', e.target.value)}>
            <option value="">{t('All modules')}</option>
            {v.modules.map((m) => <option key={m.id} value={m.id}>{m.number} · {m.title}</option>)}
          </select>
        </label>
        <label className="space-y-1 text-xs text-muted-foreground">
          <span className="block">{t('Category')}</span>
          <select className={select} value={f.categoryId ?? ''} onChange={(e) => set('categoryId', e.target.value)}>
            <option value="">{t('All categories')}</option>
            {categories.data?.map((c) => <option key={c.id} value={c.id}>{t.maybe(c.name)}</option>)}
          </select>
        </label>
        <label className="space-y-1 text-xs text-muted-foreground">
          <span className="block">{t('Person')}</span>
          <select className={select} value={f.userId ?? ''} onChange={(e) => set('userId', e.target.value)}>
            <option value="">{t('Everyone')}</option>
            {v.people.map((p) => <option key={p.user.id} value={p.user.id}>{p.user.name}</option>)}
          </select>
        </label>
        <label className="space-y-1 text-xs text-muted-foreground">
          <span className="block">{t('Status')}</span>
          <select className={select} value={f.status ?? ''} onChange={(e) => set('status', e.target.value)}>
            <option value="">{t('Any status')}</option>
            <option value="NOT_STARTED">{t('Not started')}</option>
            <option value="IN_PROGRESS">{t('In progress')}</option>
            <option value="AWAITING_MARKING">{t('Awaiting marking')}</option>
            <option value="COMPLETED">{t('Completed')}</option>
            <option value="FAILED">{t('Failed')}</option>
            <option value="OVERDUE">{t('Overdue')}</option>
          </select>
        </label>
        <label className="space-y-1 text-xs text-muted-foreground">
          <span className="block">{t('Result')}</span>
          <select className={select} value={f.result ?? ''} onChange={(e) => set('result', e.target.value)}>
            <option value="">{t('Any result')}</option>
            <option value="PASSED">{t('Passed')}</option>
            <option value="FAILED">{t('Failed')}</option>
            <option value="PENDING">{t('Pending')}</option>
          </select>
        </label>
        <label className="space-y-1 text-xs text-muted-foreground">
          <span className="block">{t('From')}</span>
          <input type="date" className={select} value={f.from ?? ''} onChange={(e) => set('from', e.target.value)} />
        </label>
        <label className="space-y-1 text-xs text-muted-foreground">
          <span className="block">{t('To')}</span>
          <input type="date" className={select} value={f.to ?? ''} onChange={(e) => set('to', e.target.value)} />
        </label>
        <Button className="ms-auto" onClick={exportXlsx} disabled={busy} data-export-xlsx>
          <FileSpreadsheet className="size-4" aria-hidden /> {busy ? t('Preparing…') : t('Export to Excel')}
        </Button>
      </div>
      <ErrorLine error={error ?? r.error} />
      {r.isLoading ? (
        <Skeleton className="h-60 rounded-2xl" />
      ) : r.data?.length ? (
        <div className="overflow-x-auto rounded-2xl border bg-surface">
          <table className="w-full min-w-[60rem] text-sm">
            <thead className="bg-muted/50 text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="p-3 text-start">{t('Person')}</th>
                <th className="p-3 text-start">{t('Module')}</th>
                <th className="p-3 text-start">{t('Status')}</th>
                <th className="p-3 text-end">{t('Progress')}</th>
                <th className="p-3 text-end">{t('Attempts')}</th>
                <th className="p-3 text-end">{t('Best score')}</th>
                <th className="p-3 text-start">{t('Deadline')}</th>
                <th className="p-3 text-start">{t('Completed')}</th>
                <th className="p-3 text-start">{t('Certificate')}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {r.data.map((row) => {
                const a = row.assignment;
                return (
                  <tr key={a.id}>
                    <td className="p-3"><p className="font-medium">{a.user.name}</p><p className="text-xs text-muted-foreground">{a.user.workspace ? t.maybe(a.user.workspace) : ''}{row.manager ? ` · ${t.maybe(row.manager)}` : ''}</p></td>
                    <td className="p-3"><p>{a.moduleTitle}</p><p className="font-mono text-xs text-muted-foreground">{a.moduleNumber}</p></td>
                    <td className="p-3"><StatusBadge status={a.status} overdue={a.overdue} /></td>
                    <td className="p-3 text-end tabular-nums">{a.progress}%</td>
                    <td className="p-3 text-end tabular-nums">{a.attemptsUsed}/{a.attemptsAllowed}</td>
                    <td className="p-3 text-end tabular-nums">{pct(a.bestScore)}</td>
                    <td className="p-3">{dateText(a.dueAt)}</td>
                    <td className="p-3">{dateText(a.completedAt)}</td>
                    <td className="p-3 text-xs">{row.certificateNumber ?? (row.certificateStatus === 'NOT_ELIGIBLE' ? t('No certificate') : t('Not yet'))}{row.certificateStatus === 'REVOKED' && <Badge tone="critical" className="ms-1">{t('Revoked')}</Badge>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState icon={FileSpreadsheet} title={t('No assignments match these filters')} />
      )}
    </div>
  );
}

export function NewModuleDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const t = useT();
  const router = useRouter();
  const categories = useCategories();
  const [title, setTitle] = useState('');
  const [subject, setSubject] = useState('');
  const [about, setAbout] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [language, setLanguage] = useState<ContentLanguage>('en');
  const [link, setLink] = useState('');
  const [video, setVideo] = useState<VideoInfo | null>(null);
  const [looking, setLooking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  /** Starting from a video link fills in the title and about, and adds the video as the first lesson (ADR 0114). */
  const lookUp = async (raw: string) => {
    if (raw.trim().length < 8) return;
    setLooking(true);
    setError(null);
    try {
      const v = await learningApi.inspectVideo(raw.trim());
      setVideo(v);
      const f = lessonFromVideo(v);
      if (f.title) setTitle((x) => x || f.title);
      if (f.comment) setAbout((x) => x || f.comment.slice(0, 4000));
    } catch (err) {
      setVideo(null);
      setError(err);
    } finally {
      setLooking(false);
    }
  };
  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const m = await learningApi.createModule({ title: title.trim(), contentLanguage: language, ...(subject.trim() ? { subject: subject.trim() } : {}), ...(about.trim() ? { description: about.trim() } : {}), ...(categoryId ? { categoryId } : {}) });
      if (video) {
        const f = lessonFromVideo(video);
        await learningApi.addLesson(m.id, { title: f.title || title.trim(), kind: 'VIDEO', videoUrl: video.url, ...(f.comment ? { comment: f.comment } : {}), source: f.source, chapters: f.chapters });
      }
      router.push(`/app/learning/manage/${m.id}${video ? '?step=lessons' : ''}`);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="top-[5%] max-h-[90dvh] max-w-md overflow-y-auto p-5 sm:p-6">
        <form onSubmit={create} className="space-y-4">
          <DialogTitle className="text-lg font-semibold">{t('New learning module')}</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">{t('Start with what it is about. Next you add the learning material, the assignment, the marking and who it goes to.')}</DialogDescription>
          <div className="space-y-1.5 rounded-xl border border-dashed p-3" data-new-from-link>
            <Label htmlFor="lrn-new-link">{t('Start from a video link (optional)')}</Label>
            <div className="flex gap-2">
              <Input
                id="lrn-new-link"
                value={link}
                onChange={(e) => { setLink(e.target.value); setVideo(null); }}
                onPaste={(e) => {
                  const pasted = e.clipboardData.getData('text').trim();
                  if (/^https?:\/\/\S+$/i.test(pasted)) {
                    e.preventDefault();
                    setLink(pasted);
                    void lookUp(pasted);
                  }
                }}
                placeholder="https://youtu.be/…"
              />
              <Button type="button" variant="outline" onClick={() => void lookUp(link)} disabled={looking || link.trim().length < 8} data-new-link-fill>{looking ? t('Checking…') : t('Fill in')}</Button>
            </div>
            {video ? (
              <p className="text-xs text-success" role="status" data-new-link-found>{t('Found “{title}”. The title and about are filled in, and the video becomes the first lesson.', { title: video.title ?? video.url })}</p>
            ) : (
              <p className="text-xs text-muted-foreground">{t('YouTube, Vimeo, Dailymotion, Google Drive, OneDrive or any link: SampForce fills in the title, description and chapters for you.')}</p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="lrn-new-title">{t('Title')}</Label>
            <Input id="lrn-new-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} required minLength={3} autoFocus />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="lrn-new-subject">{t('Subject')}</Label>
            <Input id="lrn-new-subject" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={160} placeholder={t('For example: Handling price objections')} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="lrn-new-about">{t('About')}</Label>
            <textarea id="lrn-new-about" value={about} onChange={(e) => setAbout(e.target.value)} maxLength={4000} rows={3} className="w-full rounded-md border bg-surface p-2 text-sm" placeholder={t('What people learn and why it matters.')} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="lrn-new-lang">{t('Written in')}</Label>
            <select id="lrn-new-lang" value={language} onChange={(e) => setLanguage(e.target.value as ContentLanguage)} className="h-10 w-full rounded-md border bg-surface px-2 text-sm" data-new-language>
              {CONTENT_LANGUAGES.map((l) => <option key={l} value={l}>{CONTENT_LANGUAGE_LABEL[l]}</option>)}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="lrn-new-cat">{t('Category')}</Label>
            <select id="lrn-new-cat" value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className="h-10 w-full rounded-md border bg-surface px-2 text-sm">
              <option value="">{t('No category')}</option>
              {categories.data?.map((c) => <option key={c.id} value={c.id}>{t.maybe(c.name)}</option>)}
            </select>
          </div>
          <ErrorLine error={error} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>{t('Cancel')}</Button>
            <Button type="submit" disabled={busy || title.trim().length < 3}>{busy ? t('Creating…') : t('Create module')}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
