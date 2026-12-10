'use client';

import {
  MEETING_PARTICIPANT_ROLE_LABELS,
  MOM_ACTION_STATUS_LABELS,
  MOM_ACTION_STATUSES,
  MOM_NEXT_STATUS_LABELS,
  MOM_NEXT_STATUSES,
  MOM_SECTION_LABELS,
  MOM_SIDE_LABELS,
  MOM_SIDES,
  type MeetingDetail,
  type MomActionItem,
  type MomContent,
  type MomDiscussionPoint,
  type MomSection,
  emptyMom,
} from '@dealflow/types';
import { Button, cn, Dialog, DialogContent, DialogDescription, DialogTitle, Input, Skeleton } from '@dealflow/ui';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  CheckCircle2,
  Download,
  Eye,
  FileText,
  Lock,
  Mail,
  Plus,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import Link from 'next/link';
import * as React from 'react';
import { PageHelp } from '@/components/page-help';
import { MomEmailHistory, SendMomDialog } from './send-mom';
import { useMeeting, useMom, useMomMutations, useMomPreview, momPdfUrl } from '@/lib/meeting-center';
import type { MomEmailRow } from '@dealflow/types';
import { useT } from '@/lib/i18n';
import { formatDayIn } from '@/lib/zoned-time';
import { KindLabel, StatusBadge, timeRange, useMeetingZone } from './parts';

const NUM: Record<MomSection, number> = { overview: 1, participants: 2, objective: 3, discussion: 4, requirements: 5, decisions: 6, actions: 7, questions: 8, nextSteps: 9, nextMeeting: 10, closing: 11 };
const field = 'w-full rounded-lg border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-70';

/**
 * Universal MOM editor (ADR 0146): call notes are organised into the 11 sections (rules; AI optional and only quoting
 * the notes), then reviewed, saved as a draft, previewed as the client or internal version, downloaded as a PDF and made
 * final. Internal notes and the raw call notes never go in the client version.
 */
export function MomEditor({ meetingId }: { meetingId: string }) {
  const t = useT();
  const meeting = useMeeting(meetingId);
  const mom = useMom(meetingId);
  const mut = useMomMutations(meetingId);
  const [c, setC] = React.useState<MomContent | null>(null);
  const [version, setVersion] = React.useState(0);
  const [dirty, setDirty] = React.useState(false);
  const [notice, setNotice] = React.useState<{ tone: 'ok' | 'warn' | 'error'; text: string } | null>(null);
  const [preview, setPreview] = React.useState<'client' | 'internal' | null>(null);
  const [sending, setSending] = React.useState<{ email: MomEmailRow | null } | null>(null);
  const [useAi, setUseAi] = React.useState(false);

  React.useEffect(() => {
    if (mom.data && !dirty) {
      setC(mom.data.content);
      setVersion(mom.data.version);
    }
  }, [mom.data, dirty]);

  // Leaving with unsaved changes asks first.
  React.useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  if (meeting.isLoading || mom.isLoading || !c) return <Skeleton className="h-96 w-full rounded-3xl" />;
  if (!meeting.data || !mom.data) return <p className="text-sm text-muted-foreground">{t('Meeting not found.')}</p>;
  const m = meeting.data;
  const final = mom.data.status === 'FINAL';
  const readOnly = final || !mom.data.canEdit;

  const set = (patch: Partial<MomContent>) => {
    setC((prev) => ({ ...(prev ?? emptyMom()), ...patch }));
    setDirty(true);
  };
  const flags = (s: MomSection) => c.review.filter((r) => r.section === s);
  const dropFlag = (i: number) => set({ review: c.review.filter((_, j) => j !== i) });

  const save = async () => {
    try {
      const row = await mut.save.mutateAsync({ ...c, version });
      setVersion(row.version);
      setDirty(false);
      setNotice({ tone: 'ok', text: t('Draft saved.') });
      return true;
    } catch (err) {
      setNotice({ tone: 'error', text: err instanceof Error ? err.message : t('Could not save the MOM.') });
      return false;
    }
  };
  const organise = async () => {
    if (!c.notes.trim()) return setNotice({ tone: 'warn', text: t('Write the call notes first') });
    const hasContent = c.objective || c.discussion.length || c.decisions.length || c.actions.length || c.questions.length || c.nextSteps.length;
    if (hasContent && !window.confirm(t('Replace the sections below with the organised notes? Internal notes and closing remarks are kept.'))) return;
    try {
      const r = await mut.organise.mutateAsync({ notes: c.notes, useAi });
      set({ ...r.content, internalNotes: c.internalNotes, closing: r.content.closing || c.closing });
      const marked = r.content.review.length;
      setNotice({
        tone: r.aiError ? 'warn' : 'ok',
        text: [
          r.method === 'rules+ai' ? t('Organised by the rules, with AI finding more lines in your notes.') : t('Organised by the rules. Nothing was added that is not in your notes.'),
          marked ? t('{count} things are marked for review.', { count: marked }) : '',
          r.aiError ? t.maybe(r.aiError) : '',
        ]
          .filter(Boolean)
          .join(' '),
      });
    } catch (err) {
      setNotice({ tone: 'error', text: err instanceof Error ? err.message : t('Could not organise the notes.') });
    }
  };
  const makeFinal = async () => {
    if (dirty && !(await save())) return;
    try {
      await mut.final.mutateAsync();
      setNotice({ tone: 'ok', text: t('The MOM is final. Download it as a PDF or reopen it to change it.') });
    } catch (err) {
      setNotice({ tone: 'error', text: err instanceof Error ? err.message : t('Could not make the MOM final.') });
    }
  };
  const reopen = async () => {
    try {
      await mut.reopen.mutateAsync();
      setNotice(null);
    } catch (err) {
      setNotice({ tone: 'error', text: err instanceof Error ? err.message : t('Could not reopen the MOM.') });
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <Link href={`/app/meetings/${m.id}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden /> {t('Back to the meeting')}
      </Link>

      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-indigo-700 via-violet-700 to-fuchsia-700 p-6 text-white shadow-xl">
        <div aria-hidden className="pointer-events-none absolute -end-12 -top-12 size-56 rounded-full bg-white/10 blur-2xl" />
        <div className="relative flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <p className="text-xs uppercase tracking-[0.2em] text-white/75">{t('Minutes of meeting')}</p>
            <div className="mt-1 flex items-center gap-2">
              <h1 className="text-2xl font-bold sm:text-3xl">{m.title}</h1>
              <PageHelp />
            </div>
            <p className="mt-1 text-sm text-white/85">
              {[m.company?.name, m.referenceNo].filter(Boolean).join(' · ')}
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
              <span className={cn('inline-flex items-center gap-1 rounded-full px-3 py-1 font-semibold', final ? 'bg-emerald-400/90 text-emerald-950' : 'bg-white/20')}>
                {final ? <Lock className="size-3.5" aria-hidden /> : <FileText className="size-3.5" aria-hidden />}
                {final ? t('Final') : t('Draft')}
              </span>
              {mom.data.updatedAt && (
                <span className="text-white/80">
                  {t('Saved {when} by {name}', { when: new Date(mom.data.updatedAt).toLocaleString(t.formatLocale, { dateStyle: 'medium', timeStyle: 'short' }), name: mom.data.updatedBy?.name ?? '—' })}
                </span>
              )}
              {dirty && <span className="rounded-full bg-amber-300 px-2 py-0.5 font-semibold text-amber-950">{t('Unsaved changes')}</span>}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" className="border-white/40 bg-white/10 text-white hover:bg-white/20" onClick={() => setPreview('client')}>
              <Eye className="size-4" aria-hidden /> {t('Preview')}
            </Button>
            <Button asChild variant="outline" className="border-white/40 bg-white/10 text-white hover:bg-white/20">
              <a href={momPdfUrl(m.id, 'client')} download>
                <Download className="size-4" aria-hidden /> {t('Download PDF')}
              </a>
            </Button>
            {mom.data.canEdit &&
              (final ? (
                <>
                  <Button variant="outline" className="border-white/40 bg-white/10 text-white hover:bg-white/20" disabled={mut.reopen.isPending} onClick={reopen}>
                    <RotateCcw className="size-4" aria-hidden /> {t('Reopen to edit')}
                  </Button>
                  <Button className="bg-white text-indigo-700 hover:bg-white/90" onClick={() => setSending({ email: null })}>
                    <Mail className="size-4" aria-hidden /> {t('Send to client')}
                  </Button>
                </>
              ) : (
                <>
                  <Button variant="outline" className="border-white/40 bg-white/10 text-white hover:bg-white/20" disabled={mut.save.isPending || !dirty} onClick={() => void save()}>
                    <Save className="size-4" aria-hidden /> {t('Save draft')}
                  </Button>
                  <Button className="bg-white text-indigo-700 hover:bg-white/90" disabled={mut.final.isPending} onClick={() => void makeFinal()}>
                    <CheckCircle2 className="size-4" aria-hidden /> {t('Generate final MOM')}
                  </Button>
                </>
              ))}
          </div>
        </div>
      </section>

      {notice && (
        <p
          role={notice.tone === 'error' ? 'alert' : 'status'}
          className={cn(
            'rounded-xl border px-4 py-3 text-sm',
            notice.tone === 'ok' && 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-100',
            notice.tone === 'warn' && 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100',
            notice.tone === 'error' && 'border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-100',
          )}
        >
          {notice.text}
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-[220px_1fr]">
        <nav aria-label={t('MOM sections')} className="hidden lg:block">
          <ol className="sticky top-24 space-y-1 text-sm">
            <li>
              <a href="#mom-notes" className="flex items-center gap-2 rounded-lg px-2 py-1.5 font-medium text-primary hover:bg-muted">
                <Wand2 className="size-4" aria-hidden /> {t('Call notes')}
              </a>
            </li>
            {(Object.keys(NUM) as MomSection[]).map((s) => (
              <li key={s}>
                <a href={`#mom-${s}`} className="flex items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-muted">
                  <span className="inline-flex size-5 items-center justify-center rounded-md bg-indigo-100 text-[11px] font-bold text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-200">{NUM[s]}</span>
                  <span className="min-w-0 flex-1 truncate">{t.maybe(MOM_SECTION_LABELS[s])}</span>
                  {flags(s).length > 0 && <span className="rounded-full bg-amber-100 px-1.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-500/20 dark:text-amber-200">{flags(s).length}</span>}
                </a>
              </li>
            ))}
          </ol>
        </nav>

        <div className="min-w-0 space-y-5">
          {/* Call notes + organiser */}
          <Card id="mom-notes" title={t('Call notes')} tone="from-violet-500 to-fuchsia-500" icon={Wand2}>
            <p className="mb-2 text-sm text-muted-foreground">
              {t('Write what was discussed, one point per line. Start lines with Decision:, Action:, Requirement:, Question: or Next step: to place them exactly, or let the rules sort them. Nothing is invented: owners and deadlines are only filled when you wrote them.')}
            </p>
            <label htmlFor="mom-notes-text" className="sr-only">
              {t('Call notes')}
            </label>
            <textarea id="mom-notes-text" rows={9} className={field} value={c.notes} disabled={readOnly} onChange={(e) => set({ notes: e.target.value })} placeholder={t('Panel reach:\n- They need 2,000 doctors across 5 cities\nDecision: start with a pilot in Mumbai\nRahul will share the proposal by 15 Dec')} />
            {!readOnly && (
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <Button onClick={() => void organise()} disabled={mut.organise.isPending}>
                  <Wand2 className="size-4" aria-hidden /> {mut.organise.isPending ? t('Organising…') : t('Organise into MOM')}
                </Button>
                <label className="inline-flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={useAi} onChange={(e) => setUseAi(e.target.checked)} className="size-4 rounded border-input" />
                  <Sparkles className="size-4 text-violet-500" aria-hidden /> {t('Also ask AI (it may only copy lines from your notes)')}
                </label>
              </div>
            )}
          </Card>

          <Card id="mom-overview" n={1} title={t.maybe(MOM_SECTION_LABELS.overview)} tone="from-indigo-500 to-violet-500">
            <Overview m={m} />
          </Card>

          <Card id="mom-participants" n={2} title={t.maybe(MOM_SECTION_LABELS.participants)} tone="from-sky-500 to-indigo-500">
            {m.participants.length ? (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-start text-xs uppercase tracking-wide text-muted-foreground">
                      <th className="py-2 text-start">{t('Name')}</th>
                      <th className="py-2 text-start">{t('Company')}</th>
                      <th className="py-2 text-start">{t('Designation')}</th>
                      <th className="py-2 text-start">{t('Email')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {m.participants.map((p, i) => (
                      <tr key={i} className="border-t border-border">
                        <td className="py-2 font-medium">{p.name}</td>
                        <td className="py-2">{p.company ?? (p.role === 'internal' ? t('Our team') : (m.company?.name ?? m.client?.companyName ?? '—'))}</td>
                        <td className="py-2">{[p.designation, p.role !== 'client' ? t.maybe(MEETING_PARTICIPANT_ROLE_LABELS[p.role]) : null].filter(Boolean).join(' · ') || '—'}</td>
                        <td className="py-2">{p.email ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">{t('No participants on the meeting. Add them with Edit on the meeting page.')}</p>
            )}
          </Card>

          <Card id="mom-objective" n={3} title={t.maybe(MOM_SECTION_LABELS.objective)} tone="from-violet-500 to-purple-500" flags={flags('objective')} onDropFlag={(f) => dropFlag(c.review.indexOf(f))}>
            <Area label={t.maybe(MOM_SECTION_LABELS.objective)} value={c.objective} disabled={readOnly} onChange={(v) => set({ objective: v })} hint={m.agenda ? t('Agenda: {agenda}', { agenda: m.agenda.replace(/\n/g, '; ') }) : undefined} />
          </Card>

          <Card id="mom-discussion" n={4} title={t.maybe(MOM_SECTION_LABELS.discussion)} tone="from-fuchsia-500 to-pink-500" flags={flags('discussion')} onDropFlag={(f) => dropFlag(c.review.indexOf(f))}>
            <Discussion items={c.discussion} disabled={readOnly} onChange={(discussion) => set({ discussion })} />
          </Card>

          <Card id="mom-requirements" n={5} title={t.maybe(MOM_SECTION_LABELS.requirements)} tone="from-emerald-500 to-teal-500" flags={flags('requirements')} onDropFlag={(f) => dropFlag(c.review.indexOf(f))}>
            <div className="grid gap-3 md:grid-cols-2">
              {(
                [
                  ['clientRequirements', 'Client requirements'],
                  ['businessChallenges', 'Business challenges'],
                  ['expectedDeliverables', 'Expected deliverables'],
                  ['requiredServices', 'Required services'],
                  ['budget', 'Budget or commercial expectations'],
                  ['specifications', 'Important specifications'],
                ] as const
              ).map(([k, label]) => (
                <Area key={k} label={t.maybe(label)} value={c.requirements[k]} disabled={readOnly} rows={3} onChange={(v) => set({ requirements: { ...c.requirements, [k]: v } })} />
              ))}
            </div>
          </Card>

          <Card id="mom-decisions" n={6} title={t.maybe(MOM_SECTION_LABELS.decisions)} tone="from-indigo-500 to-blue-500" flags={flags('decisions')} onDropFlag={(f) => dropFlag(c.review.indexOf(f))}>
            <Lines label={t('Decision')} items={c.decisions} disabled={readOnly} onChange={(decisions) => set({ decisions })} addLabel={t('Add a decision')} />
          </Card>

          <Card id="mom-actions" n={7} title={t.maybe(MOM_SECTION_LABELS.actions)} tone="from-amber-500 to-orange-500" flags={flags('actions')} onDropFlag={(f) => dropFlag(c.review.indexOf(f))}>
            <Actions items={c.actions} disabled={readOnly} onChange={(actions) => set({ actions })} />
          </Card>

          <Card id="mom-questions" n={8} title={t.maybe(MOM_SECTION_LABELS.questions)} tone="from-rose-500 to-pink-500" flags={flags('questions')} onDropFlag={(f) => dropFlag(c.review.indexOf(f))}>
            <Lines label={t('Question')} items={c.questions} disabled={readOnly} onChange={(questions) => set({ questions })} addLabel={t('Add a question')} />
          </Card>

          <Card id="mom-nextSteps" n={9} title={t.maybe(MOM_SECTION_LABELS.nextSteps)} tone="from-cyan-500 to-sky-500" flags={flags('nextSteps')} onDropFlag={(f) => dropFlag(c.review.indexOf(f))}>
            <Lines label={t('Next step')} items={c.nextSteps} disabled={readOnly} onChange={(nextSteps) => set({ nextSteps })} addLabel={t('Add a next step')} />
          </Card>

          <Card id="mom-nextMeeting" n={10} title={t.maybe(MOM_SECTION_LABELS.nextMeeting)} tone="from-violet-500 to-indigo-500" flags={flags('nextMeeting')} onDropFlag={(f) => dropFlag(c.review.indexOf(f))}>
            <div className="grid gap-3 md:grid-cols-3">
              <LabelledInput label={t('Proposed date')} type="date" value={c.nextMeeting.date ?? ''} disabled={readOnly} onChange={(v) => set({ nextMeeting: { ...c.nextMeeting, date: v || null } })} />
              <LabelledInput label={t('Proposed time')} type="time" value={c.nextMeeting.time ?? ''} disabled={readOnly} onChange={(v) => set({ nextMeeting: { ...c.nextMeeting, time: v || null } })} />
              <div className="space-y-1">
                <label htmlFor="mom-next-status" className="text-sm font-medium">
                  {t('Scheduling status')}
                </label>
                <select id="mom-next-status" className={field} disabled={readOnly} value={c.nextMeeting.status} onChange={(e) => set({ nextMeeting: { ...c.nextMeeting, status: e.target.value as MomContent['nextMeeting']['status'] } })}>
                  {MOM_NEXT_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {t.maybe(MOM_NEXT_STATUS_LABELS[s])}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="mt-3 grid gap-3 md:grid-cols-2">
              <Area label={t('Meeting objective')} rows={2} value={c.nextMeeting.objective} disabled={readOnly} onChange={(v) => set({ nextMeeting: { ...c.nextMeeting, objective: v } })} />
              <Area label={t('Participants')} rows={2} value={c.nextMeeting.participants} disabled={readOnly} onChange={(v) => set({ nextMeeting: { ...c.nextMeeting, participants: v } })} />
            </div>
          </Card>

          <Card id="mom-closing" n={11} title={t.maybe(MOM_SECTION_LABELS.closing)} tone="from-slate-500 to-slate-700" flags={flags('closing')} onDropFlag={(f) => dropFlag(c.review.indexOf(f))}>
            <Area label={t.maybe(MOM_SECTION_LABELS.closing)} value={c.closing} disabled={readOnly} onChange={(v) => set({ closing: v })} placeholder={t('Thank you for your time. We look forward to the next steps.')} />
          </Card>

          <section className="rounded-2xl border-2 border-dashed border-amber-300 bg-amber-50/60 p-5 dark:border-amber-500/40 dark:bg-amber-500/5">
            <h2 className="mb-1 flex items-center gap-2 font-semibold text-amber-900 dark:text-amber-200">
              <Lock className="size-4" aria-hidden /> {t('Internal meeting notes')}
            </h2>
            <p className="mb-2 text-xs text-amber-800 dark:text-amber-300">{t('Only your team sees these. They are in the internal version only, never in the client version or the email.')}</p>
            <Area label={t('Internal meeting notes')} hideLabel value={c.internalNotes} disabled={readOnly} onChange={(v) => set({ internalNotes: v })} />
            <a href={momPdfUrl(m.id, 'internal')} download className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-amber-900 hover:underline dark:text-amber-200">
              <Download className="size-4" aria-hidden /> {t('Download the internal version')}
            </a>
          </section>
        </div>
      </div>

      <MomEmailHistory meetingId={m.id} canEdit={mom.data.canEdit} onEdit={(email) => setSending({ email })} />

      {sending && (
        <SendMomDialog
          meetingId={m.id}
          email={sending.email}
          onClose={() => setSending(null)}
          onResult={(row) =>
            setNotice(
              row.status === 'SENT'
                ? { tone: row.rejected.length ? 'warn' : 'ok', text: [t('Sent to {to}. The mail server accepted it.', { to: row.accepted.join(', ') }), row.rejected.length ? t('Refused by the mail server: {list}', { list: row.rejected.join(', ') }) : ''].filter(Boolean).join(' ') }
                : { tone: 'ok', text: t('Email saved as a draft.') },
            )
          }
        />
      )}
      {preview && <PreviewDialog meetingId={m.id} version={preview} onVersion={setPreview} onClose={() => setPreview(null)} dirty={dirty} />}
    </div>
  );
}

function Overview({ m }: { m: MeetingDetail }) {
  const t = useT();
  const tz = useMeetingZone();
  const rows: [string, React.ReactNode][] = [
    [t('Company'), m.company?.name ?? m.client?.companyName ?? '—'],
    [t('Meeting title'), m.title],
    [t('Date'), formatDayIn(m.startAt, m.timeZone || tz, t.formatLocale)],
    [t('Time'), timeRange(m, m.timeZone || tz, t.formatLocale)],
    [t('Platform'), m.platform === 'SAMPCONNECT' ? 'SampConnect' : (m.platformName ?? t('External'))],
    [t('Meeting type'), <KindLabel key="k" kind={m.meetingType} />],
    [t('Organiser'), m.owner?.name ?? '—'],
    [t('Reference'), m.referenceNo ?? '—'],
    [t('Status'), <StatusBadge key="s" status={m.status} />],
  ];
  return (
    <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
      {rows.map(([k, v]) => (
        <div key={k} className="flex gap-2 border-b border-border/60 py-1.5">
          <dt className="w-32 shrink-0 text-muted-foreground">{k}</dt>
          <dd className="min-w-0 font-medium">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function Card({
  id,
  n,
  title,
  tone,
  icon: Icon,
  flags = [],
  onDropFlag,
  children,
}: {
  id: string;
  n?: number;
  title: string;
  tone: string;
  icon?: typeof Wand2;
  flags?: MomContent['review'];
  onDropFlag?: (f: MomContent['review'][number]) => void;
  children: React.ReactNode;
}) {
  const t = useT();
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="scroll-mt-24 rounded-2xl border border-border bg-surface p-5 shadow-sm">
      <h2 id={`${id}-h`} className="mb-3 flex items-center gap-3 font-semibold">
        <span className={cn('inline-flex size-8 items-center justify-center rounded-xl bg-gradient-to-br text-sm font-bold text-white shadow', tone)}>{Icon ? <Icon className="size-4" aria-hidden /> : n}</span>
        {title}
      </h2>
      {flags.length > 0 && (
        <ul className="mb-3 space-y-1" aria-label={t('Marked for review')}>
          {flags.map((f, i) => (
            <li key={i} className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-1.5 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-100">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              <span className="flex-1">{f.note}</span>
              {onDropFlag && (
                <button type="button" className="font-semibold underline" onClick={() => onDropFlag(f)}>
                  {t('Checked')}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {children}
    </section>
  );
}

function Area({ label, value, onChange, disabled, rows = 4, hint, placeholder, hideLabel }: { label: string; value: string; onChange: (v: string) => void; disabled?: boolean; rows?: number; hint?: string; placeholder?: string; hideLabel?: boolean }) {
  const id = React.useId();
  return (
    <div className="space-y-1">
      <label htmlFor={id} className={cn('text-sm font-medium', hideLabel && 'sr-only')}>
        {label}
      </label>
      <textarea id={id} rows={rows} className={field} value={value} disabled={disabled} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function LabelledInput({ label, value, onChange, disabled, type = 'text' }: { label: string; value: string; onChange: (v: string) => void; disabled?: boolean; type?: string }) {
  const id = React.useId();
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <Input id={id} type={type} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

function Lines({ label, items, onChange, disabled, addLabel }: { label: string; items: string[]; onChange: (v: string[]) => void; disabled?: boolean; addLabel: string }) {
  const t = useT();
  return (
    <div className="space-y-2">
      {!items.length && <p className="text-sm text-muted-foreground">{t('None recorded.')}</p>}
      {items.map((it, i) => (
        <div key={i} className="flex items-start gap-2">
          <span className="mt-2.5 size-2 shrink-0 rounded-full bg-violet-500" aria-hidden />
          <label className="sr-only" htmlFor={`${label}-${i}`}>
            {`${label} ${i + 1}`}
          </label>
          <textarea id={`${label}-${i}`} rows={1} className={cn(field, 'min-h-[38px]')} value={it} disabled={disabled} onChange={(e) => onChange(items.map((x, j) => (j === i ? e.target.value : x)))} />
          {!disabled && (
            <Button size="sm" variant="ghost" aria-label={t('Remove {what} {n}', { what: label, n: i + 1 })} onClick={() => onChange(items.filter((_, j) => j !== i))}>
              <Trash2 className="size-4" aria-hidden />
            </Button>
          )}
        </div>
      ))}
      {!disabled && (
        <Button size="sm" variant="outline" onClick={() => onChange([...items, ''])}>
          <Plus className="size-4" aria-hidden /> {addLabel}
        </Button>
      )}
    </div>
  );
}

function Discussion({ items, onChange, disabled }: { items: MomDiscussionPoint[]; onChange: (v: MomDiscussionPoint[]) => void; disabled?: boolean }) {
  const t = useT();
  const patch = (i: number, p: Partial<MomDiscussionPoint>) => onChange(items.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const move = (i: number, d: -1 | 1) => {
    const next = [...items];
    const [x] = next.splice(i, 1);
    next.splice(i + d, 0, x!);
    onChange(next);
  };
  return (
    <div className="space-y-3">
      {!items.length && <p className="text-sm text-muted-foreground">{t('None recorded.')}</p>}
      {items.map((p, i) => (
        <div key={i} className="rounded-xl border border-border bg-background/60 p-4">
          <div className="mb-2 flex items-center gap-2">
            <span className="inline-flex size-6 items-center justify-center rounded-lg bg-fuchsia-100 text-xs font-bold text-fuchsia-700 dark:bg-fuchsia-500/20 dark:text-fuchsia-200">{i + 1}</span>
            <label className="sr-only" htmlFor={`mom-topic-${i}`}>
              {t('Topic {n}', { n: i + 1 })}
            </label>
            <Input id={`mom-topic-${i}`} value={p.topic} disabled={disabled} placeholder={t('Topic or heading')} onChange={(e) => patch(i, { topic: e.target.value })} className="font-semibold" />
            {!disabled && (
              <div className="flex shrink-0">
                <Button size="sm" variant="ghost" disabled={i === 0} aria-label={t('Move topic {n} up', { n: i + 1 })} onClick={() => move(i, -1)}>
                  <ArrowUp className="size-4" aria-hidden />
                </Button>
                <Button size="sm" variant="ghost" disabled={i === items.length - 1} aria-label={t('Move topic {n} down', { n: i + 1 })} onClick={() => move(i, 1)}>
                  <ArrowDown className="size-4" aria-hidden />
                </Button>
                <Button size="sm" variant="ghost" aria-label={t('Remove topic {n}', { n: i + 1 })} onClick={() => onChange(items.filter((_, j) => j !== i))}>
                  <Trash2 className="size-4" aria-hidden />
                </Button>
              </div>
            )}
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            <div className="md:col-span-2">
              <Area label={t('Detailed discussion')} rows={3} value={p.detail} disabled={disabled} onChange={(v) => patch(i, { detail: v })} />
            </div>
            <Area label={t('Client feedback')} rows={2} value={p.clientFeedback} disabled={disabled} onChange={(v) => patch(i, { clientFeedback: v })} />
            <Area label={t('Business requirements')} rows={2} value={p.requirements} disabled={disabled} onChange={(v) => patch(i, { requirements: v })} />
            <div className="md:col-span-2">
              <Area label={t('Relevant observations')} rows={2} value={p.observations} disabled={disabled} onChange={(v) => patch(i, { observations: v })} />
            </div>
          </div>
        </div>
      ))}
      {!disabled && (
        <Button size="sm" variant="outline" onClick={() => onChange([...items, { topic: '', detail: '', clientFeedback: '', requirements: '', observations: '' }])}>
          <Plus className="size-4" aria-hidden /> {t('Add a discussion point')}
        </Button>
      )}
    </div>
  );
}

function Actions({ items, onChange, disabled }: { items: MomActionItem[]; onChange: (v: MomActionItem[]) => void; disabled?: boolean }) {
  const t = useT();
  const patch = (i: number, p: Partial<MomActionItem>) => onChange(items.map((x, j) => (j === i ? { ...x, ...p } : x)));
  return (
    <div className="space-y-2">
      {!items.length && <p className="text-sm text-muted-foreground">{t('None recorded.')}</p>}
      {items.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="text-xs uppercase tracking-wide text-muted-foreground">
                <th className="py-2 text-start">{t('Action item')}</th>
                <th className="py-2 text-start">{t('Responsible person')}</th>
                <th className="py-2 text-start">{t('Side')}</th>
                <th className="py-2 text-start">{t('Deadline')}</th>
                <th className="py-2 text-start">{t('Status')}</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {items.map((a, i) => (
                <tr key={i} className="border-t border-border align-top">
                  <td className="py-2 pe-2">
                    <textarea aria-label={t('Action item {n}', { n: i + 1 })} rows={2} className={field} value={a.item} disabled={disabled} onChange={(e) => patch(i, { item: e.target.value })} />
                  </td>
                  <td className="py-2 pe-2">
                    <Input aria-label={t('Responsible person for action {n}', { n: i + 1 })} value={a.owner} disabled={disabled} onChange={(e) => patch(i, { owner: e.target.value })} />
                  </td>
                  <td className="py-2 pe-2">
                    <select aria-label={t('Side for action {n}', { n: i + 1 })} className={field} value={a.side} disabled={disabled} onChange={(e) => patch(i, { side: e.target.value as MomActionItem['side'] })}>
                      {MOM_SIDES.map((s) => (
                        <option key={s} value={s}>
                          {t.maybe(MOM_SIDE_LABELS[s])}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="py-2 pe-2">
                    <Input aria-label={t('Deadline for action {n}', { n: i + 1 })} type="date" value={a.deadline ?? ''} disabled={disabled} onChange={(e) => patch(i, { deadline: e.target.value || null })} />
                  </td>
                  <td className="py-2 pe-2">
                    <select aria-label={t('Status of action {n}', { n: i + 1 })} className={field} value={a.status} disabled={disabled} onChange={(e) => patch(i, { status: e.target.value as MomActionItem['status'] })}>
                      {MOM_ACTION_STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {t.maybe(MOM_ACTION_STATUS_LABELS[s])}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="py-2">
                    {!disabled && (
                      <Button size="sm" variant="ghost" aria-label={t('Remove action {n}', { n: i + 1 })} onClick={() => onChange(items.filter((_, j) => j !== i))}>
                        <Trash2 className="size-4" aria-hidden />
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!disabled && (
        <Button size="sm" variant="outline" onClick={() => onChange([...items, { item: '', owner: '', side: 'ours', deadline: null, status: 'pending' }])}>
          <Plus className="size-4" aria-hidden /> {t('Add an action item')}
        </Button>
      )}
    </div>
  );
}

function PreviewDialog({ meetingId, version, onVersion, onClose, dirty }: { meetingId: string; version: 'client' | 'internal'; onVersion: (v: 'client' | 'internal') => void; onClose: () => void; dirty: boolean }) {
  const t = useT();
  const p = useMomPreview(meetingId, version, true);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="top-[3%] max-h-[94dvh] max-w-4xl overflow-y-auto p-0">
        <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface px-6 py-4">
          <div>
            <DialogTitle className="text-lg font-semibold">{t('MOM preview')}</DialogTitle>
            <DialogDescription className="text-sm text-muted-foreground">{dirty ? t('Showing the last saved version. Save to see your latest changes.') : t('This is how the MOM reads in the PDF and the email.')}</DialogDescription>
          </div>
          <div role="tablist" aria-label={t('Version')} className="inline-flex rounded-lg border border-border p-0.5">
            {(['client', 'internal'] as const).map((v) => (
              <button key={v} role="tab" aria-selected={version === v} className={cn('rounded-md px-3 py-1.5 text-sm', version === v ? 'bg-primary text-primary-foreground' : 'hover:bg-muted')} onClick={() => onVersion(v)}>
                {v === 'client' ? t('Client version') : t('Internal version')}
              </button>
            ))}
          </div>
        </div>
        <div className="bg-white p-6">
          {p.isLoading ? <Skeleton className="h-96 w-full" /> : <iframe title={t('MOM preview')} sandbox="" srcDoc={p.data?.html ?? ''} className="h-[70dvh] w-full rounded-lg border border-slate-200 bg-white" />}
        </div>
      </DialogContent>
    </Dialog>
  );
}
