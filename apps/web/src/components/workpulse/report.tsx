'use client';

import {
  WORK_NOTE_SECTION_LABEL,
  WORK_NOTE_SECTIONS,
  type WorkActivityRow,
  type WorkCommentRow,
  type WorkNotes,
  type WorkReportDetail,
  type WorkReviewAction,
  type WorkRevisionRow,
} from '@dealflow/types';
import { Button, Card, cn, Dialog, DialogContent, DialogDescription, DialogTitle, Skeleton } from '@dealflow/ui';
import {
  BadgeCheck,
  Building2,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Eye,
  FilePenLine,
  HelpCircle,
  History,
  IdCard,
  MapPin,
  MessageSquare,
  Paperclip,
  Pencil,
  Phone,
  Plus,
  Save,
  Send,
  Target,
  Trash2,
  User,
  Wrench,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Textarea } from '@/components/crm/select';
import { ErrorText } from '@/components/revenue/tabs';
import { UserAvatar } from '@/components/people/user-avatar';
import { downloadFile } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { dateTimeOf, longDay, shiftDay, timeOf, useWorkFiles, useWorkReportMutations, weekdayName } from '@/lib/workpulse';
import { type ActivityDraft, ActivityDialog, draftOf } from './activity-dialog';
import { CountsLine, Duration, StateChip, StatusChip } from './bits';

type T = ReturnType<typeof useT>;

/*
 * The daily work status notepad (spec 4): the header fills itself in; the person adds activities and writes the notes,
 * saves a draft, previews it and submits it to the people they report to. After that it is read-only: a change goes
 * in as an amendment, a new version next to the original. Reviewers see the same page with their review actions.
 */

export function DayPicker({ day, today, onChange }: { day: string; today: string; onChange: (day: string | null) => void }) {
  const t = useT();
  return (
    <div className="flex flex-wrap items-center gap-2" data-day-picker={day}>
      <Button variant="outline" size="icon" aria-label={t('Previous day')} onClick={() => onChange(shiftDay(day, -1))}>
        <ChevronLeft className="size-4" aria-hidden />
      </Button>
      <input
        type="date"
        aria-label={t('Day')}
        className="h-9 rounded-md border border-border bg-background px-2 text-sm"
        value={day}
        max={today}
        onChange={(e) => e.target.value && onChange(e.target.value === today ? null : e.target.value)}
      />
      <Button variant="outline" size="icon" aria-label={t('Next day')} disabled={day >= today} onClick={() => onChange(shiftDay(day, 1) === today ? null : shiftDay(day, 1))}>
        <ChevronRight className="size-4" aria-hidden />
      </Button>
      {day !== today && (
        <Button variant="ghost" size="sm" onClick={() => onChange(null)}>
          {t('Today')}
        </Button>
      )}
    </div>
  );
}

export function ReportHeader({ r }: { r: WorkReportDetail }) {
  const t = useT();
  const h = r.header;
  const p = h.person;
  const facts: { icon: typeof User; label: string; value: string }[] = [
    { icon: IdCard, label: t.maybe('Employee ID'), value: p.employeeCode ?? '—' },
    { icon: Building2, label: t('Department'), value: p.department ?? '—' },
    { icon: User, label: t('Designation'), value: p.designation ?? '—' },
    { icon: User, label: t.maybe('Reporting Manager'), value: p.managers.map((m) => m.name).join(', ') || '—' },
    { icon: CalendarDays, label: t('Date'), value: `${longDay(h.day, t.formatLocale)} · ${weekdayName(h.day, t.formatLocale)}` },
    { icon: Clock, label: t('Created'), value: h.createdAt ? dateTimeOf(h.createdAt, t.formatLocale) : '—' },
    { icon: Clock, label: t('Last updated'), value: h.updatedAt ? dateTimeOf(h.updatedAt, t.formatLocale) : '—' },
  ];
  return (
    <Card className="relative overflow-hidden p-0" data-report-header>
      <div className="relative bg-gradient-to-br from-[#dc2626] via-[#ea580c] to-[#f59e0b] px-5 pb-12 pt-5 text-white">
        <div className="absolute -end-10 -top-10 size-40 rounded-full bg-white/10" aria-hidden />
        <div className="absolute end-24 top-6 size-16 rounded-full bg-white/10" aria-hidden />
        <p className="text-xs font-semibold uppercase tracking-wider text-white/80">WorkPulse</p>
        <h2 className="text-xl font-bold sm:text-2xl" data-report-title>
          {t('Daily Work Status – {day}', { day: longDay(h.day, t.formatLocale) })}
        </h2>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <StateChip state={r.state} className="bg-white text-[#7c2d12] dark:text-[#7c2d12]" />
          {r.id && r.status !== 'DRAFT' && <StatusChip status={r.status} className="bg-white text-[#7c2d12] dark:text-[#7c2d12]" />}
          {r.version > 1 && <span className="rounded-full bg-white/20 px-2.5 py-0.5 text-xs font-semibold">{t.maybe('Version {n}', { n: r.version })}</span>}
          {r.deadlineAt && !r.submittedAt && <span className="rounded-full bg-black/15 px-2.5 py-0.5 text-xs">{t('Submit by {time}', { time: timeOf(r.deadlineAt, t.formatLocale) })}</span>}
        </div>
      </div>
      <div className="flex flex-col gap-4 px-5 pb-5 sm:flex-row sm:items-end">
        <UserAvatar userId={p.id} name={p.name} className="-mt-8 size-16 shrink-0 border-4 border-surface shadow" />
        <div className="min-w-0 flex-1 pt-2">
          <p className="truncate text-lg font-semibold">{p.name}</p>
          {p.workspace.name !== p.name && <p className="truncate text-sm text-muted-foreground">{p.workspace.name}</p>}
        </div>
        <CountsLine counts={r.counts} className="sm:justify-end" />
      </div>
      <dl className="grid gap-x-6 gap-y-2 border-t border-border px-5 py-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
        {facts.map(({ icon: Icon, label, value }) => (
          <div key={label} className="min-w-0">
            <dt className="flex items-center gap-1 text-xs text-muted-foreground">
              <Icon className="size-3" aria-hidden />
              {label}
            </dt>
            <dd className="truncate font-medium">{value}</dd>
          </div>
        ))}
        {r.sentTo.length > 0 && (
          <div className="min-w-0">
            <dt className="flex items-center gap-1 text-xs text-muted-foreground">
              <Send className="size-3" aria-hidden />
              {t('Sent to')}
            </dt>
            <dd className="truncate font-medium">{r.sentTo.map((s) => s.name).join(', ')}</dd>
          </div>
        )}
      </dl>
    </Card>
  );
}

function ActivityCard({ a, onEdit, onRemove, t }: { a: WorkActivityRow; onEdit?: () => void; onRemove?: () => void; t: T }) {
  const files = useWorkFiles();
  const kind = a.category.kind;
  const rows: [string, string | null][] = [
    [t('Company'), a.company?.name ?? null],
    [t('Contact person'), a.contact?.name ?? null],
    [t.maybe('Contact Number'), a.contactNumber],
    [t('Location'), a.location],
    [t('Address'), a.address],
    [t('Purpose'), a.purpose],
    [t('Outcome'), a.outcome],
    [t('Remarks'), a.remarks],
  ];
  return (
    <li className="relative overflow-hidden rounded-xl border border-border bg-surface p-4 ps-5 shadow-sm" data-activity={a.title}>
      <span className="absolute inset-y-0 start-0 w-1.5" style={{ background: a.category.colour }} aria-hidden />
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{a.title}</p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-2 py-0.5 font-medium text-foreground">
              <span className="size-2 rounded-full" style={{ background: a.category.colour }} aria-hidden />
              {kind === 'CALL' ? <Phone className="size-3" aria-hidden /> : kind === 'OFFSITE' ? <MapPin className="size-3" aria-hidden /> : null}
              {t.maybe(a.category.label)}
            </span>
            <span className="inline-flex items-center gap-1">
              <Clock className="size-3" aria-hidden />
              {a.startTime ? `${a.startTime}${a.endTime ? ` – ${a.endTime}` : ''}` : t.maybe('No time recorded')}
            </span>
            {a.durationMinutes !== null && (
              <span>
                {t.maybe('Call Duration')}: <Duration minutes={a.durationMinutes} />
              </span>
            )}
          </p>
        </div>
        {onEdit && (
          <Button size="icon" variant="ghost" aria-label={t('Change {name}', { name: a.title })} onClick={onEdit}>
            <Pencil className="size-4" aria-hidden />
          </Button>
        )}
        {onRemove && (
          <Button size="icon" variant="ghost" aria-label={t('Remove {name}', { name: a.title })} onClick={onRemove}>
            <Trash2 className="size-4" aria-hidden />
          </Button>
        )}
      </div>
      {a.description && <p className="mt-2 whitespace-pre-wrap text-sm">{a.description}</p>}
      <dl className="mt-2 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
        {rows
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <div key={k} className="min-w-0">
              <dt className="inline text-muted-foreground">{k}: </dt>
              <dd className="inline">{v}</dd>
            </div>
          ))}
      </dl>
      <div className="mt-2 flex flex-wrap gap-2 text-xs">
        {a.followUpRequired && (
          <span className="inline-flex items-center gap-1 rounded-full bg-[#f59e0b]/15 px-2 py-0.5 font-medium text-[#92400e] dark:text-[#fcd34d]">
            <CalendarDays className="size-3" aria-hidden />
            {a.followUpDate ? t('Follow-up on {day}', { day: longDay(a.followUpDate, t.formatLocale) }) : t.maybe('Follow-up Required')}
          </span>
        )}
        {a.target && (
          <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 font-medium text-primary" title={t('Reported, not counted as achievement')}>
            <Target className="size-3" aria-hidden />
            {t.maybe(a.target.label)}
            {a.targetQuantity !== null ? ` · ${t.maybe('Reported')} ${a.targetQuantity}` : ''}
          </span>
        )}
        {a.attachments.map((f) => (
          <span key={f.id} className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5">
            <button type="button" className="inline-flex items-center gap-1 hover:underline" onClick={() => void downloadFile(`/workpulse/files/${f.id}/download`, f.name)}>
              <Paperclip className="size-3" aria-hidden />
              {f.name}
            </button>
            {onRemove && (
              <button type="button" aria-label={t('Remove {name}', { name: f.name })} className="-me-1 grid size-6 place-items-center rounded-full text-muted-foreground hover:text-critical" onClick={() => files.remove.mutate(f.id)}>
                <Trash2 className="size-3" aria-hidden />
              </button>
            )}
          </span>
        ))}
      </div>
    </li>
  );
}

export function ActivityList({ list, onEdit, onRemove }: { list: WorkActivityRow[]; onEdit?: (a: WorkActivityRow) => void; onRemove?: (a: WorkActivityRow) => void }) {
  const t = useT();
  if (!list.length) return <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">{t('No activities recorded for this day.')}</p>;
  return (
    <ol className="space-y-3" data-activities>
      {list.map((a) => (
        <ActivityCard key={a.id} a={a} t={t} onEdit={onEdit ? () => onEdit(a) : undefined} onRemove={onRemove ? () => onRemove(a) : undefined} />
      ))}
    </ol>
  );
}

export function NotesView({ notes }: { notes: WorkNotes }) {
  const t = useT();
  const filled = WORK_NOTE_SECTIONS.filter((s) => notes[s]?.trim());
  if (!filled.length) return <p className="text-sm text-muted-foreground">{t('No notes written.')}</p>;
  return (
    <dl className="grid gap-4 md:grid-cols-2" data-notes-view>
      {filled.map((s) => (
        <div key={s} className="rounded-xl border border-border bg-muted/30 p-3">
          <dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t.maybe(WORK_NOTE_SECTION_LABEL[s])}</dt>
          <dd className="mt-1 whitespace-pre-wrap text-sm">{notes[s]}</dd>
        </div>
      ))}
    </dl>
  );
}

function NotesEditor({ notes, onChange }: { notes: WorkNotes; onChange: (n: WorkNotes) => void }) {
  const t = useT();
  return (
    <div className="grid gap-4 md:grid-cols-2" data-notes-editor>
      {WORK_NOTE_SECTIONS.map((s) => (
        <div key={s} className={cn('space-y-1', s === 'otherNotes' && 'md:col-span-2')}>
          <label htmlFor={`wp-note-${s}`} className="text-sm font-medium">
            {t.maybe(WORK_NOTE_SECTION_LABEL[s])}
          </label>
          <Textarea
            id={`wp-note-${s}`}
            rows={s === 'otherNotes' ? 4 : 3}
            maxLength={10_000}
            value={notes[s] ?? ''}
            onChange={(e) => onChange({ ...notes, [s]: e.target.value })}
            data-note={s}
          />
        </div>
      ))}
    </div>
  );
}

const same = (a: WorkNotes, b: WorkNotes) => WORK_NOTE_SECTIONS.every((s) => (a[s] ?? '') === (b[s] ?? ''));

/** The whole report page for one day: the writer's own (editable until submitted) or someone else's (read-only). */
export function ReportView({ r, onDay, today, back }: { r: WorkReportDetail; onDay?: (day: string | null) => void; today?: string; back?: React.ReactNode }) {
  const t = useT();
  const day = r.header.day;
  const m = useWorkReportMutations(onDay ? (day === today ? null : day) : day);
  const files = useWorkFiles();
  const [notes, setNotes] = useState<WorkNotes>(r.notes);
  const [editing, setEditing] = useState<WorkActivityRow | 'new' | null>(null);
  const [preview, setPreview] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [amending, setAmending] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  useEffect(() => setNotes(r.notes), [r.id, r.version, day]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = r.can.edit && !same(notes, r.notes);

  // Leaving with unsaved notes asks first.
  useEffect(() => {
    if (!dirty) return;
    const stop = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', stop);
    return () => window.removeEventListener('beforeunload', stop);
  }, [dirty]);

  const saveDraft = async () => {
    await m.saveNotes.mutateAsync(notes);
    setSaved(new Date().toISOString());
  };

  const saveActivity = async (draft: ActivityDraft, chosen: File[]) => {
    const { id, ...input } = draft;
    const before = new Set(r.activities.map((a) => a.id));
    const next = id ? await m.updateActivity.mutateAsync({ id, input }) : await m.addActivity.mutateAsync(input);
    const target = id ?? next.activities.find((a) => !before.has(a.id))?.id;
    if (target) for (const file of chosen) await files.upload.mutateAsync({ activityId: target, file });
    setEditing(null);
  };

  const submit = async () => {
    let id = r.id;
    if (dirty || !id) id = (await m.saveNotes.mutateAsync(notes)).id;
    if (id) await m.submit.mutateAsync(id);
    setConfirm(false);
  };

  const busy = m.saveNotes.isPending || m.submit.isPending;
  const activityError = (m.addActivity.error ?? m.updateActivity.error ?? files.upload.error) as Error | null;
  const managers = r.header.person.managers.map((x) => x.name).join(', ');

  return (
    <div className="space-y-5" data-report-view data-report-id={r.id ?? ''} data-report-state={r.state}>
      {(onDay || back) && (
        <div className="flex flex-wrap items-center gap-2">
          {back}
          {onDay && today && <DayPicker day={day} today={today} onChange={onDay} />}
        </div>
      )}
      <ReportHeader r={r} />

      {amending && r.id ? (
        <AmendForm r={r} onDone={() => setAmending(false)} />
      ) : (
        <>
          <section className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-lg font-semibold">{t.maybe('Today’s Activities')}</h3>
              <span className="text-sm text-muted-foreground">{t('{n} recorded', { n: r.activities.length })}</span>
              {r.can.edit && (
                <Button className="ms-auto" onClick={() => setEditing('new')} data-add-activity>
                  <Plus className="me-1.5 size-4" aria-hidden />
                  {t('Add activity')}
                </Button>
              )}
            </div>
            <ActivityList list={r.activities} onEdit={r.can.edit ? (a) => setEditing(a) : undefined} onRemove={r.can.edit ? (a) => m.removeActivity.mutate(a.id) : undefined} />
            {r.counts.minutesRecorded > 0 && (
              <p className="text-xs text-muted-foreground">
                <Duration minutes={r.counts.minutesRecorded} /> {t('recorded. Time without an activity is simply not recorded; it is never counted as inactivity.')}
              </p>
            )}
          </section>

          <section className="space-y-3">
            <h3 className="text-lg font-semibold">{t('Notes')}</h3>
            {r.can.edit ? <NotesEditor notes={notes} onChange={setNotes} /> : <NotesView notes={r.notes} />}
          </section>

          {r.can.edit && (
            <div className="sticky bottom-2 z-10 flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-surface/95 p-3 shadow-lg backdrop-blur" data-report-actions>
              <span className="me-auto text-xs text-muted-foreground" aria-live="polite">
                {dirty ? t('Unsaved changes') : saved ? t('Draft saved at {time}', { time: timeOf(saved, t.formatLocale) }) : r.header.updatedAt ? t('Draft saved') : ''}
              </span>
              <ErrorText error={(m.saveNotes.error ?? m.submit.error) as Error | null} />
              <Button variant="outline" onClick={() => void saveDraft()} disabled={busy || !dirty} data-save-draft>
                <Save className="me-1.5 size-4" aria-hidden />
                {t('Save Draft')}
              </Button>
              <Button variant="outline" onClick={() => setPreview(true)} data-preview>
                <Eye className="me-1.5 size-4" aria-hidden />
                {t('Preview')}
              </Button>
              <Button onClick={() => setConfirm(true)} disabled={busy || !r.can.submit} data-submit-report>
                <Send className="me-1.5 size-4" aria-hidden />
                {t('Submit to Manager')}
              </Button>
            </div>
          )}

          {r.can.amend && (
            <Card className="flex flex-wrap items-center gap-3 p-4">
              <FilePenLine className="size-5 text-primary" aria-hidden />
              <p className="min-w-0 flex-1 text-sm">{t('Submitted reports are read-only. To change something, send an amendment: the original stays in the history.')}</p>
              <Button variant="outline" onClick={() => setAmending(true)} data-amend>
                {t('Amend report')}
              </Button>
            </Card>
          )}
        </>
      )}

      {r.id && (r.can.review || r.can.reply) && <ReviewBox r={r} />}
      {r.comments.length > 0 && <CommentsTimeline comments={r.comments} />}
      {r.revisions.length > 0 && <Revisions list={r.revisions} />}

      {editing && (
        <ActivityDialog
          day={day}
          initial={editing === 'new' ? null : draftOf(editing)}
          names={editing === 'new' ? undefined : { company: editing.company?.id ? { id: editing.company.id, name: editing.company.name } : null, contact: editing.contact?.id ? { id: editing.contact.id, name: editing.contact.name } : null }}
          onClose={() => setEditing(null)}
          onSave={(d, f) => void saveActivity(d, f).catch(() => undefined)}
          saving={m.addActivity.isPending || m.updateActivity.isPending || files.upload.isPending}
          error={activityError}
          allowFiles
        />
      )}
      {preview && (
        <Dialog open onOpenChange={(o) => !o && setPreview(false)}>
          <DialogContent className="max-h-[85dvh] w-[calc(100vw-2rem)] max-w-4xl overflow-y-auto p-6" data-preview-dialog>
            <DialogTitle>{t('Preview')}</DialogTitle>
            <DialogDescription>{t('This is how your manager will see the report.')}</DialogDescription>
            <div className="mt-4 space-y-5">
              <ReportHeader r={{ ...r, notes }} />
              <ActivityList list={r.activities} />
              <NotesView notes={notes} />
            </div>
          </DialogContent>
        </Dialog>
      )}
      {confirm && (
        <Dialog open onOpenChange={(o) => !o && setConfirm(false)}>
          <DialogContent className="w-[calc(100vw-2rem)] max-w-md p-6" data-submit-dialog>
            <DialogTitle>{t('Submit to Manager')}</DialogTitle>
            <DialogDescription>
              {managers ? t('Your report goes to {names}. After that it is read-only; you can still send an amendment.', { names: managers }) : t('Your report goes to the Super Workspace administrators. After that it is read-only; you can still send an amendment.')}
            </DialogDescription>
            <div className="mt-3 space-y-1 text-sm">
              <p>{t('{n} activities and {m} note sections.', { n: r.activities.length, m: WORK_NOTE_SECTIONS.filter((s) => notes[s]?.trim()).length })}</p>
              {r.deadlineAt && new Date(r.deadlineAt) < new Date() && <p className="text-[#9a3412] dark:text-[#fdba74]">{t('The deadline has passed; it will show as submitted late.')}</p>}
            </div>
            <ErrorText error={(m.saveNotes.error ?? m.submit.error) as Error | null} />
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setConfirm(false)}>
                {t('Cancel')}
              </Button>
              <Button onClick={() => void submit().catch(() => undefined)} disabled={busy} data-confirm-submit>
                {t('Submit')}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

/** An amendment: the notes and activities as they should now read, and why. Sent as a new version. */
function AmendForm({ r, onDone }: { r: WorkReportDetail; onDone: () => void }) {
  const t = useT();
  const m = useWorkReportMutations(r.header.day);
  const [notes, setNotes] = useState<WorkNotes>(r.notes);
  const [drafts, setDrafts] = useState<ActivityDraft[]>(() => r.activities.map(draftOf));
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [reason, setReason] = useState('');
  const byId = useMemo(() => new Map(r.activities.map((a) => [a.id, a])), [r.activities]);
  const send = async () => {
    await m.amend.mutateAsync({ id: r.id!, notes, reason, activities: drafts });
    onDone();
  };
  return (
    <Card className="space-y-5 border-primary/40 p-5" data-amend-form>
      <div>
        <h3 className="text-lg font-semibold">{t('Amend report')}</h3>
        <p className="text-sm text-muted-foreground">{t('Change what needs changing and say why. Your manager is told, and the original stays in the history.')}</p>
      </div>
      <section className="space-y-2">
        <div className="flex items-center gap-2">
          <h4 className="font-semibold">{t('Activities')}</h4>
          <Button size="sm" variant="outline" className="ms-auto" onClick={() => setEditing('new')}>
            <Plus className="me-1 size-4" aria-hidden />
            {t('Add activity')}
          </Button>
        </div>
        <ul className="divide-y divide-border rounded-xl border border-border">
          {drafts.map((d, i) => (
            <li key={d.id ?? `new-${i}`} className="flex items-center gap-2 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate">{d.title}</span>
              <span className="text-xs text-muted-foreground">{d.startTime ?? ''}</span>
              <Button size="icon" variant="ghost" aria-label={t('Change {name}', { name: d.title })} onClick={() => setEditing(i)}>
                <Pencil className="size-4" aria-hidden />
              </Button>
              <Button size="icon" variant="ghost" aria-label={t('Remove {name}', { name: d.title })} onClick={() => setDrafts(drafts.filter((_, j) => j !== i))}>
                <Trash2 className="size-4" aria-hidden />
              </Button>
            </li>
          ))}
          {!drafts.length && <li className="px-3 py-4 text-center text-sm text-muted-foreground">{t('No activities recorded for this day.')}</li>}
        </ul>
      </section>
      <NotesEditor notes={notes} onChange={setNotes} />
      <div className="space-y-1">
        <label htmlFor="wp-amend-reason" className="text-sm font-medium">
          {t('What did you change, and why?')}
        </label>
        <Textarea id="wp-amend-reason" rows={2} value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} data-amend-reason />
      </div>
      <ErrorText error={m.amend.error as Error | null} />
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onDone}>
          {t('Cancel')}
        </Button>
        <Button onClick={() => void send().catch(() => undefined)} disabled={m.amend.isPending || reason.trim().length < 3} data-send-amendment>
          <Send className="me-1.5 size-4" aria-hidden />
          {t('Send amendment')}
        </Button>
      </div>
      {editing !== null && (
        <ActivityDialog
          day={r.header.day}
          initial={editing === 'new' ? null : drafts[editing]!}
          names={(() => {
            const d = editing === 'new' ? null : drafts[editing]!;
            const a = d?.id ? byId.get(d.id) : undefined;
            return a ? { company: a.company?.id ? { id: a.company.id, name: a.company.name } : null, contact: a.contact?.id ? { id: a.contact.id, name: a.contact.name } : null } : undefined;
          })()}
          onClose={() => setEditing(null)}
          onSave={(d) => {
            setDrafts(editing === 'new' ? [...drafts, d] : drafts.map((x, j) => (j === editing ? { ...d, id: x.id } : x)));
            setEditing(null);
          }}
          saving={false}
          error={null}
          allowFiles={false}
        />
      )}
    </Card>
  );
}

const REVIEW_BUTTONS: { action: WorkReviewAction; label: string; icon: typeof MessageSquare; variant: 'outline' | 'default' }[] = [
  { action: 'COMMENT', label: 'Comment', icon: MessageSquare, variant: 'outline' },
  { action: 'CLARIFICATION_REQUEST', label: 'Ask for clarification', icon: HelpCircle, variant: 'outline' },
  { action: 'CORRECTION_REQUEST', label: 'Request a correction', icon: Wrench, variant: 'outline' },
  { action: 'REVIEWED', label: 'Mark as reviewed', icon: BadgeCheck, variant: 'default' },
];

function ReviewBox({ r }: { r: WorkReportDetail }) {
  const t = useT();
  const m = useWorkReportMutations(r.header.day);
  const [body, setBody] = useState('');
  const review = (action: WorkReviewAction) => m.review.mutate({ id: r.id!, input: { action, body } }, { onSuccess: () => setBody('') });
  const reply = () => m.reply.mutate({ id: r.id!, body }, { onSuccess: () => setBody('') });
  return (
    <Card className="space-y-3 p-4" data-review-box>
      <h3 className="font-semibold">{r.can.review ? t('Review') : t('Answer your reviewer')}</h3>
      <Textarea rows={3} aria-label={r.can.review ? t('Your comment') : t('Your reply')} value={body} maxLength={3000} onChange={(e) => setBody(e.target.value)} data-review-body />
      <ErrorText error={(m.review.error ?? m.reply.error) as Error | null} />
      <div className="flex flex-wrap gap-2">
        {r.can.review &&
          REVIEW_BUTTONS.map(({ action, label, icon: Icon, variant }) => (
            <Button key={action} variant={variant} size="sm" disabled={m.review.isPending || (action !== 'REVIEWED' && body.trim().length < 2)} onClick={() => review(action)} data-review-action={action}>
              <Icon className="me-1.5 size-4" aria-hidden />
              {t.maybe(label)}
            </Button>
          ))}
        {r.can.reply && (
          <Button size="sm" disabled={m.reply.isPending || body.trim().length < 2} onClick={reply} data-reply>
            <Send className="me-1.5 size-4" aria-hidden />
            {t('Send reply')}
          </Button>
        )}
      </div>
    </Card>
  );
}

const COMMENT_LOOK: Record<WorkCommentRow['kind'], { icon: typeof MessageSquare; label: string; tone: string }> = {
  COMMENT: { icon: MessageSquare, label: 'Comment', tone: 'text-muted-foreground' },
  CLARIFICATION_REQUEST: { icon: HelpCircle, label: 'Clarification requested', tone: 'text-[#ea580c]' },
  CORRECTION_REQUEST: { icon: Wrench, label: 'Correction requested', tone: 'text-[#dc2626]' },
  REPLY: { icon: Send, label: 'Reply', tone: 'text-primary' },
  AMENDMENT: { icon: FilePenLine, label: 'Amendment submitted', tone: 'text-[#0284c7]' },
  REVIEWED: { icon: CheckCircle2, label: 'Marked as reviewed', tone: 'text-[#2563eb]' },
};

function CommentsTimeline({ comments }: { comments: WorkCommentRow[] }) {
  const t = useT();
  return (
    <Card className="p-4" data-comments>
      <h3 className="mb-3 font-semibold">{t.maybe('Manager Comments')}</h3>
      <ol className="relative space-y-4 border-s border-border ps-5">
        {comments.map((c) => {
          const look = COMMENT_LOOK[c.kind];
          const Icon = look.icon;
          return (
            <li key={c.id} className="relative" data-comment-kind={c.kind}>
              <span className={cn('absolute -start-[30px] top-0 grid size-5 place-items-center rounded-full bg-surface ring-2 ring-border', look.tone)}>
                <Icon className="size-3" aria-hidden />
              </span>
              <p className="text-xs text-muted-foreground">
                <span className={cn('font-semibold', look.tone)}>{t.maybe(look.label)}</span> · {c.author.name} · {dateTimeOf(c.createdAt, t.formatLocale)} · {t.maybe('Version {n}', { n: c.version })}
              </p>
              {c.body && <p className="mt-1 whitespace-pre-wrap text-sm">{c.body}</p>}
            </li>
          );
        })}
      </ol>
    </Card>
  );
}

function Revisions({ list }: { list: WorkRevisionRow[] }) {
  const t = useT();
  const [open, setOpen] = useState<WorkRevisionRow | null>(null);
  return (
    <Card className="p-4" data-revisions>
      <h3 className="mb-2 flex items-center gap-2 font-semibold">
        <History className="size-4" aria-hidden />
        {t('Version history')}
      </h3>
      <ul className="divide-y divide-border">
        {list.map((v) => (
          <li key={v.version} className="flex flex-wrap items-center gap-2 py-2 text-sm">
            <span className="font-medium">{t.maybe('Version {n}', { n: v.version })}</span>
            <span className="text-muted-foreground">{v.kind === 'SUBMITTED' ? t('Original, submitted') : t('Amended')} · {dateTimeOf(v.at, t.formatLocale)}</span>
            {v.reason && <span className="min-w-0 flex-1 truncate text-muted-foreground">“{v.reason}”</span>}
            <Button size="sm" variant="ghost" className="ms-auto" onClick={() => setOpen(v)} data-open-version={v.version}>
              {t('View')}
            </Button>
          </li>
        ))}
      </ul>
      {open && (
        <Dialog open onOpenChange={(o) => !o && setOpen(null)}>
          <DialogContent className="max-h-[85dvh] w-[calc(100vw-2rem)] max-w-3xl overflow-y-auto p-6">
            <DialogTitle>{t.maybe('Version {n}', { n: open.version })}</DialogTitle>
            <DialogDescription>{open.kind === 'SUBMITTED' ? t('Original, submitted') : `${t('Amended')}: ${open.reason ?? ''}`}</DialogDescription>
            <div className="mt-4 space-y-4">
              <ActivityList list={open.activities} />
              <NotesView notes={open.notes} />
            </div>
          </DialogContent>
        </Dialog>
      )}
    </Card>
  );
}

/** Loading and error states shared by the report pages. */
export function ReportLoading() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-56" />
      <Skeleton className="h-40" />
    </div>
  );
}

export function PdfButton({ query, label, name }: { query: string; label: string; name: string }) {
  const [error, setError] = useState<Error | null>(null);
  return (
    <span className="inline-flex flex-col">
      <Button variant="outline" size="sm" onClick={() => downloadFile(`/workpulse/export.pdf${query}`, name).catch((e: Error) => setError(e))} data-download-pdf>
        <Download className="me-1.5 size-4" aria-hidden />
        {label}
      </Button>
      <ErrorText error={error} />
    </span>
  );
}

