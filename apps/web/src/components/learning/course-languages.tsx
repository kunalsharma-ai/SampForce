'use client';

import {
  CONTENT_LANGUAGE_LABEL,
  CONTENT_LANGUAGES,
  type ContentLanguage,
  type CourseTranslationInput,
  type LearningModuleDetail,
  type LessonTranslation,
  matchPastedVersion,
  type ModuleTranslation,
  type QuestionTranslation,
  QUESTION_TYPE_LABEL,
  readPastedVersion,
  romaniseVersion,
} from '@dealflow/types';
import { Badge, Button, cn, Input, Label } from '@dealflow/ui';
import { CheckCircle2, ClipboardPaste, Languages, Save, Sparkles, Trash2, Type } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useT } from '@/lib/i18n';
import { learningApi } from '@/lib/learning';
import { ErrorLine } from './bits';

/*
 * Course languages (ADR 0114). The author writes the course in one language and adds the same text in the others:
 * typed or pasted by hand, Hindi turned into Hinglish by SampForce's own rules (no AI), or translated by the AI
 * provider when one is set up, always checked before saving. Questions keep their ids and options, so the marks
 * and right answers stay the original's.
 */

type Change = (fn: () => Promise<LearningModuleDetail>) => Promise<unknown>;

interface Draft {
  module: ModuleTranslation;
  lessons: Record<string, LessonTranslation>;
  questions: Record<string, QuestionTranslation>;
}

/** The saved version in a language, as an editable draft. */
function savedDraft(m: LearningModuleDetail, lang: ContentLanguage): Draft {
  return {
    module: { ...(m.translations[lang] ?? {}) },
    lessons: Object.fromEntries(m.lessonList.map((l) => [l.id, { ...(l.translations[lang] ?? {}) }])),
    questions: Object.fromEntries(m.questionList.map((q) => [q.id, { ...(q.translations[lang] ?? {}) }])),
  };
}

/** The course in a language as a full draft: the original, or the saved version over it. */
function fullVersion(m: LearningModuleDetail, lang: ContentLanguage): Draft {
  const own = lang === m.contentLanguage;
  const v = own ? null : savedDraft(m, lang);
  return {
    module: {
      title: v?.module.title ?? m.title,
      subject: v?.module.subject ?? m.subject,
      description: v?.module.description ?? m.description,
      instructions: v?.module.instructions ?? m.instructions,
      objectives: v?.module.objectives ?? m.objectives,
      keyPoints: v?.module.keyPoints ?? m.keyPoints,
    },
    lessons: Object.fromEntries(
      m.lessonList.map((l) => {
        const lt = v?.lessons[l.id] ?? {};
        return [l.id, { title: lt.title ?? l.title, body: lt.body ?? l.body, comment: lt.comment ?? l.comment, keyNotes: lt.keyNotes ?? l.keyNotes }];
      }),
    ),
    questions: Object.fromEntries(
      m.questionList.map((q) => {
        const qt = v?.questions[q.id] ?? {};
        return [
          q.id,
          {
            text: qt.text ?? q.text,
            instructions: qt.instructions ?? q.instructions,
            options: Object.fromEntries(q.options.map((o) => [o.id, qt.options?.[o.id] ?? o.text])),
            pairs: Object.fromEntries(q.pairs.map((p) => [p.id, qt.pairs?.[p.id] ?? { left: p.left, right: p.right }])),
            blanks: q.blanks.map((b, i) => (qt.blanks?.[i]?.length ? qt.blanks[i]! : b.slice(0, 1))),
            acceptedAnswers: q.type === 'SHORT' ? (qt.acceptedAnswers?.length ? qt.acceptedAnswers : q.acceptedAnswers) : undefined,
            rubric: qt.rubric ?? q.rubric,
            explanation: qt.explanation ?? q.explanation,
          },
        ];
      }),
    ),
  };
}

const lines = (v: string) => v.split('\n').map((x) => x.trim()).filter(Boolean);
const filled = (v: string | null | undefined) => (v && v.trim() ? v.trim() : undefined);

/** The draft as the API takes it: empty text left out, so it falls back to the original. */
function payload(d: Draft): CourseTranslationInput {
  const words = (o: Record<string, string> | undefined) => {
    const out = Object.fromEntries(Object.entries(o ?? {}).filter(([, x]) => x && x.trim()).map(([k, x]) => [k, x.trim()]));
    return Object.keys(out).length ? out : undefined;
  };
  return {
    module: {
      title: filled(d.module.title),
      subject: filled(d.module.subject),
      description: filled(d.module.description),
      instructions: filled(d.module.instructions),
      objectives: d.module.objectives?.filter(Boolean).length ? d.module.objectives.filter(Boolean) : undefined,
      keyPoints: d.module.keyPoints?.filter(Boolean).length ? d.module.keyPoints.filter(Boolean) : undefined,
    },
    lessons: Object.entries(d.lessons).map(([id, l]) => ({ id, title: filled(l.title), body: filled(l.body), comment: filled(l.comment), keyNotes: l.keyNotes?.filter(Boolean).length ? l.keyNotes.filter(Boolean) : undefined })),
    questions: Object.entries(d.questions).map(([id, q]) => {
      const pairs = Object.fromEntries(Object.entries(q.pairs ?? {}).filter(([, p]) => p.left.trim() && p.right.trim()));
      const blanks = (q.blanks ?? []).map((b) => b.map((x) => x.trim()).filter(Boolean));
      return {
        id,
        text: filled(q.text),
        instructions: filled(q.instructions),
        options: words(q.options),
        pairs: Object.keys(pairs).length ? pairs : undefined,
        blanks: blanks.some((b) => b.length) ? blanks : undefined,
        acceptedAnswers: q.acceptedAnswers?.filter((x) => x.trim()).length ? q.acceptedAnswers.filter((x) => x.trim()) : undefined,
        rubric: filled(q.rubric),
        explanation: filled(q.explanation),
      };
    }),
  };
}

/** Puts a filled-in version (pasted, romanised or from AI) into the draft, keeping what it does not cover. */
function merge(d: Draft, v: CourseTranslationInput | Draft): Draft {
  const lessons = Array.isArray(v.lessons) ? Object.fromEntries(v.lessons.map(({ id, ...rest }) => [id, rest])) : (v.lessons ?? {});
  const questions = Array.isArray(v.questions) ? Object.fromEntries(v.questions.map(({ id, ...rest }) => [id, rest])) : (v.questions ?? {});
  const next: Draft = { module: { ...d.module, ...(v.module ?? {}) }, lessons: { ...d.lessons }, questions: { ...d.questions } };
  for (const [id, l] of Object.entries(lessons)) if (next.lessons[id]) next.lessons[id] = { ...next.lessons[id], ...l };
  for (const [id, q] of Object.entries(questions)) {
    const cur = next.questions[id];
    if (!cur) continue;
    next.questions[id] = { ...cur, ...q, options: { ...(cur.options ?? {}), ...(q.options ?? {}) }, pairs: { ...(cur.pairs ?? {}), ...(q.pairs ?? {}) } };
  }
  return next;
}

export function CourseLanguages({ m, busy, change }: { m: LearningModuleDetail; busy: boolean; change: Change }) {
  const t = useT();
  const others = CONTENT_LANGUAGES.filter((l) => l !== m.contentLanguage);
  const [lang, setLang] = useState<ContentLanguage>(others[0]!);
  const [draft, setDraft] = useState<Draft>(() => savedDraft(m, lang));
  const [dirty, setDirty] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [pasting, setPasting] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const target = others.includes(lang) ? lang : others[0]!;

  // A fresh course from the server (after saving, or another change) resets the draft to what is saved.
  useEffect(() => {
    setDraft(savedDraft(m, target));
    setDirty(false);
  }, [m, target]);

  const edit = (fn: (d: Draft) => Draft) => {
    setDraft((d) => fn(d));
    setDirty(true);
    setNote(null);
  };
  const saved = m.languages.includes(target);
  const hindiSource: ContentLanguage | null = m.contentLanguage === 'hi' ? 'hi' : m.languages.includes('hi') ? 'hi' : null;
  const filledCount = useMemo(() => {
    const p = payload(draft);
    return (p.questions ?? []).filter((q) => q.text).length;
  }, [draft]);

  const fromPaste = () => {
    const pasted = readPastedVersion(pasteText);
    const { versions, problems: found } = matchPastedVersion(m.questionList, pasted);
    edit((d) => merge(d, { questions: versions }));
    setProblems(found);
    setNote(t('Filled {n} questions from the paste. Check them, then save.', { n: versions.length }));
    if (!found.length) setPasting(false);
  };
  const romanise = () => {
    if (!hindiSource) return;
    edit((d) => merge(d, romaniseVersion(fullVersion(m, hindiSource))));
    setProblems([]);
    setNote(t('Wrote the Hindi version in Latin letters. Check the spelling, then save.'));
  };
  const translate = async () => {
    setAiBusy(true);
    setError(null);
    try {
      const out = await learningApi.translate(m.id, target === 'hinglish' && hindiSource ? hindiSource : m.contentLanguage, target);
      edit((d) => merge(d, out.translation));
      setNote(t('AI translated {done} of {all} parts. Check every one before saving.', { done: out.translated, all: out.total }));
    } catch (e) {
      setError(e);
    } finally {
      setAiBusy(false);
    }
  };
  const save = () => change(() => learningApi.saveTranslation(m.id, target, payload(draft))).then(() => setNote(t('Saved. Learners can now switch to {lang}.', { lang: CONTENT_LANGUAGE_LABEL[target] })));
  const remove = () => change(() => learningApi.removeTranslation(m.id, target)).then(() => setNote(null));

  const setModule = (k: keyof ModuleTranslation, v: string | string[]) => edit((d) => ({ ...d, module: { ...d.module, [k]: v } }));
  const setLesson = (id: string, k: keyof LessonTranslation, v: string | string[]) => edit((d) => ({ ...d, lessons: { ...d.lessons, [id]: { ...d.lessons[id], [k]: v } } }));
  const setQuestion = (id: string, fn: (q: QuestionTranslation) => QuestionTranslation) => edit((d) => ({ ...d, questions: { ...d.questions, [id]: fn(d.questions[id] ?? {}) } }));
  const canEdit = m.canEdit && !busy;

  return (
    <div className="space-y-5" data-course-languages>
      <section className="lrn-card space-y-4 p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 max-w-2xl space-y-1">
            <h3 className="flex items-center gap-2 font-semibold"><Languages className="size-5 text-violet-600" aria-hidden />{t('Languages')}</h3>
            <p className="text-sm text-muted-foreground">{t('Add the course in Hindi, English or Hinglish. Learners pick their language on the course and the test, and the marks and right answers stay the same in every language.')}</p>
          </div>
          <div className="space-y-1">
            <Label htmlFor="cl-base" className="text-xs">{t('The course is written in')}</Label>
            <select
              id="cl-base"
              value={m.contentLanguage}
              disabled={!canEdit}
              onChange={(e) => void change(() => learningApi.updateModule(m.id, { contentLanguage: e.target.value })).catch(() => undefined)}
              className="h-10 min-w-40 rounded-xl border bg-surface px-3 text-sm"
              data-base-language
            >
              {CONTENT_LANGUAGES.map((l) => <option key={l} value={l}>{CONTENT_LANGUAGE_LABEL[l]}</option>)}
            </select>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label={t('Language version')}>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-muted px-3 py-1.5 text-sm"><CheckCircle2 className="size-4 text-success" aria-hidden />{CONTENT_LANGUAGE_LABEL[m.contentLanguage]} · {t('original')}</span>
          {others.map((l) => (
            <button
              key={l}
              role="tab"
              aria-selected={target === l}
              onClick={() => setLang(l)}
              className={cn('inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium', target === l ? 'border-violet-500 bg-violet-600 text-white' : 'bg-surface hover:bg-muted')}
              data-language-tab={l}
            >
              {CONTENT_LANGUAGE_LABEL[l]}
              <span className={cn('rounded-full px-1.5 text-[11px]', target === l ? 'bg-white/25' : m.languages.includes(l) ? 'bg-success/15 text-success' : 'bg-muted text-muted-foreground')}>{m.languages.includes(l) ? t('saved') : t('not yet')}</span>
            </button>
          ))}
        </div>
      </section>

      {m.canEdit && (
        <section className="grid gap-3 md:grid-cols-3" data-language-tools>
          <button type="button" onClick={() => setPasting((p) => !p)} disabled={!canEdit || !m.questionList.length} className="lrn-card flex items-start gap-3 p-4 text-start hover:border-violet-400 disabled:opacity-50" data-tool="paste">
            <ClipboardPaste className="mt-0.5 size-5 shrink-0 text-violet-600" aria-hidden />
            <span><span className="block font-semibold">{t('Paste the test in {lang}', { lang: CONTENT_LANGUAGE_LABEL[target] })}</span><span className="text-sm text-muted-foreground">{t('Same questions in the same order: SampForce puts each one and its options in place. No AI.')}</span></span>
          </button>
          <button type="button" onClick={romanise} disabled={!canEdit || target !== 'hinglish' || !hindiSource} className="lrn-card flex items-start gap-3 p-4 text-start hover:border-violet-400 disabled:opacity-50" data-tool="romanise">
            <Type className="mt-0.5 size-5 shrink-0 text-violet-600" aria-hidden />
            <span><span className="block font-semibold">{t('Hindi to Hinglish')}</span><span className="text-sm text-muted-foreground">{target === 'hinglish' ? (hindiSource ? t('Writes the Hindi version in Latin letters by SampForce’s own rules. No AI.') : t('Save a Hindi version first, then turn it into Hinglish here.')) : t('Open the Hinglish tab to use this.')}</span></span>
          </button>
          <button type="button" onClick={translate} disabled={!canEdit || aiBusy} className="lrn-card flex items-start gap-3 p-4 text-start hover:border-violet-400 disabled:opacity-50" data-tool="ai">
            <Sparkles className="mt-0.5 size-5 shrink-0 text-violet-600" aria-hidden />
            <span><span className="block font-semibold">{aiBusy ? t('Translating…') : t('Translate with AI (optional)')}</span><span className="text-sm text-muted-foreground">{t('Uses your AI provider when one is set up. You check every line before saving.')}</span></span>
          </button>
        </section>
      )}
      {error ? (
        <div className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950/40 dark:text-amber-100" data-ai-unavailable>
          <ErrorLine error={error} />
          <p className="mt-1">{t('No problem: type or paste the translation, or use Hindi to Hinglish. Neither needs AI.')}</p>
        </div>
      ) : null}

      {pasting && (
        <section className="space-y-3 rounded-2xl border-2 border-violet-300 bg-violet-50/50 p-5 dark:border-violet-800 dark:bg-violet-950/20" data-paste-version>
          <Label htmlFor="cl-paste" className="font-semibold">{t('Paste the whole test in {lang}', { lang: CONTENT_LANGUAGE_LABEL[target] })}</Label>
          <p className="text-sm text-muted-foreground">{t('Write it in the same format as the original: Q1., options A) B) C), then Answer and Explanation lines. प्रश्न, उत्तर and व्याख्या work too.')}</p>
          <textarea id="cl-paste" rows={10} value={pasteText} onChange={(e) => setPasteText(e.target.value)} className="w-full rounded-xl border bg-surface p-3 font-mono text-xs leading-5" placeholder={'प्रश्न 1. ग्राहक कीमत पर सवाल करे तो पहले क्या करें?\nA) छूट दें\nB) पूछें कि वे किससे तुलना कर रहे हैं\nउत्तर: B'} data-paste-version-text />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setPasting(false)}>{t('Cancel')}</Button>
            <Button onClick={fromPaste} disabled={!pasteText.trim()} data-paste-version-fill><ClipboardPaste className="size-4" aria-hidden />{t('Fill the questions')}</Button>
          </div>
        </section>
      )}
      {problems.length > 0 && (
        <ul className="list-disc space-y-1 rounded-xl border border-amber-300 bg-amber-50 p-3 ps-7 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100" data-paste-problems>
          {problems.map((p) => <li key={p}>{t.maybe(p)}</li>)}
        </ul>
      )}
      {note && <p className="text-sm text-success" role="status" data-language-note>{note}</p>}

      <section className="lrn-card space-y-4 p-5" data-version-editor={target}>
        <h4 className="font-semibold">{t('Course details in {lang}', { lang: CONTENT_LANGUAGE_LABEL[target] })}</h4>
        <div className="grid gap-4 lg:grid-cols-2">
          <Field id="cl-title" label={t('Title')} original={m.title} value={draft.module.title ?? ''} onChange={(v) => setModule('title', v)} disabled={!canEdit} />
          <Field id="cl-subject" label={t('Subject')} original={m.subject} value={draft.module.subject ?? ''} onChange={(v) => setModule('subject', v)} disabled={!canEdit} />
          <Field id="cl-about" label={t('About this course')} original={m.description} value={draft.module.description ?? ''} onChange={(v) => setModule('description', v)} disabled={!canEdit} rows={3} />
          <Field id="cl-instr" label={t('Instructions')} original={m.instructions} value={draft.module.instructions ?? ''} onChange={(v) => setModule('instructions', v)} disabled={!canEdit} rows={3} />
          {m.objectives.length > 0 && <Field id="cl-obj" label={t('Learning objectives (one per line)')} original={m.objectives.join('\n')} value={(draft.module.objectives ?? []).join('\n')} onChange={(v) => setModule('objectives', lines(v))} disabled={!canEdit} rows={3} />}
          {m.keyPoints.length > 0 && <Field id="cl-kp" label={t('Key learning points (one per line)')} original={m.keyPoints.join('\n')} value={(draft.module.keyPoints ?? []).join('\n')} onChange={(v) => setModule('keyPoints', lines(v))} disabled={!canEdit} rows={3} />}
        </div>
      </section>

      {m.lessonList.length > 0 && (
        <section className="lrn-card space-y-4 p-5">
          <h4 className="font-semibold">{t('Lessons in {lang}', { lang: CONTENT_LANGUAGE_LABEL[target] })}</h4>
          {m.lessonList.map((l, i) => {
            const d = draft.lessons[l.id] ?? {};
            return (
              <div key={l.id} className="grid gap-3 rounded-xl border p-3 lg:grid-cols-2" data-version-lesson={l.id}>
                <Field id={`cl-l-${l.id}`} label={t('Lesson {n} title', { n: i + 1 })} original={l.title} value={d.title ?? ''} onChange={(v) => setLesson(l.id, 'title', v)} disabled={!canEdit} />
                {l.comment && <Field id={`cl-lc-${l.id}`} label={t('About this lesson')} original={l.comment} value={d.comment ?? ''} onChange={(v) => setLesson(l.id, 'comment', v)} disabled={!canEdit} rows={2} />}
                {l.kind === 'TEXT' && <div className="lg:col-span-2"><Field id={`cl-lb-${l.id}`} label={t('Lesson text')} original={l.body} value={d.body ?? ''} onChange={(v) => setLesson(l.id, 'body', v)} disabled={!canEdit} rows={6} /></div>}
                {l.keyNotes.length > 0 && <Field id={`cl-lk-${l.id}`} label={t('Key notes (one per line)')} original={l.keyNotes.join('\n')} value={(d.keyNotes ?? []).join('\n')} onChange={(v) => setLesson(l.id, 'keyNotes', lines(v))} disabled={!canEdit} rows={2} />}
              </div>
            );
          })}
        </section>
      )}

      {m.questionList.length > 0 && (
        <section className="lrn-card space-y-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-semibold">{t('Assignment in {lang}', { lang: CONTENT_LANGUAGE_LABEL[target] })}</h4>
            <span className="text-xs text-muted-foreground">{t('{done} of {all} questions written', { done: filledCount, all: m.questionList.length })}</span>
          </div>
          <p className="text-sm text-muted-foreground">{t('The right answers and marks are the original’s. Translate the words only.')}</p>
          {m.questionList.map((q, i) => {
            const d = draft.questions[q.id] ?? {};
            return (
              <div key={q.id} className="space-y-3 rounded-xl border p-3" data-version-question={q.id}>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-bold">{i + 1}.</span>
                  <Badge tone="primary">{t.maybe(QUESTION_TYPE_LABEL[q.type])}</Badge>
                  <span className="text-muted-foreground">{t.plural('learning.marks', q.marks)}</span>
                </div>
                <Field id={`cl-q-${q.id}`} label={t('Question')} original={q.text} value={d.text ?? ''} onChange={(v) => setQuestion(q.id, (x) => ({ ...x, text: v }))} disabled={!canEdit} rows={2} />
                {q.options.length > 0 && (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {q.options.map((o) => (
                      <Field key={o.id} id={`cl-o-${q.id}-${o.id}`} label={`${o.id.toUpperCase()})${q.correctOptionIds.includes(o.id) ? ` ✓ ${t('right answer')}` : ''}`} original={o.text} value={d.options?.[o.id] ?? ''} onChange={(v) => setQuestion(q.id, (x) => ({ ...x, options: { ...(x.options ?? {}), [o.id]: v } }))} disabled={!canEdit} />
                    ))}
                  </div>
                )}
                {q.pairs.length > 0 && (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {q.pairs.map((p) => (
                      <div key={p.id} className="contents">
                        <Field id={`cl-pl-${q.id}-${p.id}`} label={t('Left')} original={p.left} value={d.pairs?.[p.id]?.left ?? ''} onChange={(v) => setQuestion(q.id, (x) => ({ ...x, pairs: { ...(x.pairs ?? {}), [p.id]: { left: v, right: x.pairs?.[p.id]?.right ?? '' } } }))} disabled={!canEdit} />
                        <Field id={`cl-pr-${q.id}-${p.id}`} label={t('Matches')} original={p.right} value={d.pairs?.[p.id]?.right ?? ''} onChange={(v) => setQuestion(q.id, (x) => ({ ...x, pairs: { ...(x.pairs ?? {}), [p.id]: { left: x.pairs?.[p.id]?.left ?? '', right: v } } }))} disabled={!canEdit} />
                      </div>
                    ))}
                  </div>
                )}
                {q.blanks.map((b, k) => (
                  <Field key={k} id={`cl-b-${q.id}-${k}`} label={t('Blank {n}: answers accepted (separate with /)', { n: k + 1 })} original={b.join(' / ')} value={(d.blanks?.[k] ?? []).join(' / ')} onChange={(v) => setQuestion(q.id, (x) => { const blanks = [...(x.blanks ?? q.blanks.map(() => []))]; blanks[k] = v.split('/').map((s) => s.trim()); return { ...x, blanks }; })} disabled={!canEdit} />
                ))}
                {q.type === 'SHORT' && q.acceptedAnswers.length > 0 && (
                  <Field id={`cl-a-${q.id}`} label={t('Answers accepted (one per line)')} original={q.acceptedAnswers.join('\n')} value={(d.acceptedAnswers ?? []).join('\n')} onChange={(v) => setQuestion(q.id, (x) => ({ ...x, acceptedAnswers: v.split('\n') }))} disabled={!canEdit} rows={2} />
                )}
                {q.rubric && <Field id={`cl-r-${q.id}`} label={t('What the marker looks for')} original={q.rubric} value={d.rubric ?? ''} onChange={(v) => setQuestion(q.id, (x) => ({ ...x, rubric: v }))} disabled={!canEdit} rows={2} />}
                {q.explanation && <Field id={`cl-e-${q.id}`} label={t('Explanation')} original={q.explanation} value={d.explanation ?? ''} onChange={(v) => setQuestion(q.id, (x) => ({ ...x, explanation: v }))} disabled={!canEdit} rows={2} />}
              </div>
            );
          })}
        </section>
      )}

      {m.canEdit && (
        <div className="sticky bottom-3 z-10 flex flex-wrap items-center justify-end gap-2 rounded-2xl border bg-surface/95 p-3 shadow-lg backdrop-blur" data-version-actions>
          {dirty && <span className="me-auto text-sm text-amber-700 dark:text-amber-300">{t('Not saved yet')}</span>}
          {saved && <Button variant="ghost" onClick={() => void remove().catch(() => undefined)} disabled={busy} data-version-remove><Trash2 className="size-4" aria-hidden />{t('Remove the {lang} version', { lang: CONTENT_LANGUAGE_LABEL[target] })}</Button>}
          <Button onClick={() => void save().catch(() => undefined)} disabled={busy} data-version-save><Save className="size-4" aria-hidden />{t('Save the {lang} version', { lang: CONTENT_LANGUAGE_LABEL[target] })}</Button>
        </div>
      )}
    </div>
  );
}

/** A field in the other language, with the original shown above it. */
function Field({ id, label, original, value, onChange, disabled, rows }: { id: string; label: string; original: string | null; value: string; onChange: (v: string) => void; disabled?: boolean; rows?: number }) {
  const t = useT();
  return (
    <div className="min-w-0 space-y-1">
      <Label htmlFor={id} className="text-xs">{label}</Label>
      {original && <p className="line-clamp-3 whitespace-pre-wrap break-words text-xs text-muted-foreground" title={original}><span className="font-medium">{t('Original:')}</span> {original}</p>}
      {rows ? (
        <textarea id={id} rows={rows} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} className="w-full rounded-xl border bg-surface p-2.5 text-sm" />
      ) : (
        <Input id={id} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} />
      )}
    </div>
  );
}
