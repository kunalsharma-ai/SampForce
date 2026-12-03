import { BadRequestException } from '@nestjs/common';
import {
  asTranslations,
  type ContentLanguage,
  type CourseTranslationInput,
  type LessonTranslation,
  type ModuleTranslation,
  type QuestionTranslation,
} from '@dealflow/types';
import type { LessonRec, ModuleRec, QuestionRec } from './views';

/*
 * Course languages (ADR 0114). A language version is stored on the module, each lesson and each question, keyed by
 * language. Questions keep their option and pair ids, so whichever language a learner reads, the answer key is the
 * original one. These helpers tidy a version before it is saved and lay a course out as keyed strings for the
 * optional AI translation, which the author reviews before saving.
 */

export const unknownPart = () =>
  new BadRequestException({ code: 'LEARNING_TRANSLATION_UNKNOWN_PART', message: 'Part of this language version does not belong to the course any more. Reload the course and try again.' });

/** Drops empty text, empty lists and empty maps, so an untranslated field falls back to the original. */
export function cleanVersion<T extends object>(v: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, raw] of Object.entries(v)) {
    if (raw === null || raw === undefined) continue;
    if (typeof raw === 'string') {
      if (raw.trim()) out[k] = raw.trim();
    } else if (Array.isArray(raw)) {
      if (raw.length && raw.some((x) => (Array.isArray(x) ? x.length : String(x).trim()))) out[k] = raw;
    } else if (typeof raw === 'object') {
      const inner = Object.fromEntries(Object.entries(raw as Record<string, unknown>).filter(([, x]) => x !== null && x !== undefined && (typeof x !== 'string' || x.trim())));
      if (Object.keys(inner).length) out[k] = inner;
    } else out[k] = raw;
  }
  return out as T;
}

/** Most text sent for one AI translation, so a long course is translated in parts the author can review. */
export const TRANSLATE_MAX_CHARS = 30_000;
const BODY_MAX_CHARS = 12_000;

export interface TranslationItem {
  key: string;
  text: string;
}

/** The course in one language as keyed strings: the original, or the saved version in that language. */
export function translationItems(m: ModuleRec, lessons: LessonRec[], questions: QuestionRec[], from: ContentLanguage): TranslationItem[] {
  const items: TranslationItem[] = [];
  const add = (key: string, text: string | null | undefined) => {
    if (text && text.trim()) items.push({ key, text: text.trim() });
  };
  const own = from === m.contentLanguage;
  const mt = own ? {} : (asTranslations<ModuleTranslation>(m.translations)[from] ?? {});
  add('module.title', mt.title ?? m.title);
  add('module.subject', mt.subject ?? m.subject);
  add('module.description', mt.description ?? m.description);
  add('module.instructions', mt.instructions ?? m.instructions);
  (mt.objectives ?? m.objectives).forEach((o, i) => add(`module.objectives.${i}`, o));
  (mt.keyPoints ?? m.keyPoints).forEach((o, i) => add(`module.keyPoints.${i}`, o));
  for (const l of lessons) {
    const lt: LessonTranslation = own ? {} : (asTranslations<LessonTranslation>(l.translations)[from] ?? {});
    add(`lesson.${l.id}.title`, lt.title ?? l.title);
    const body = lt.body ?? l.body;
    if (body && body.length <= BODY_MAX_CHARS) add(`lesson.${l.id}.body`, body);
    add(`lesson.${l.id}.comment`, lt.comment ?? l.comment);
    (lt.keyNotes ?? l.keyNotes ?? []).forEach((n, i) => add(`lesson.${l.id}.keyNotes.${i}`, n));
  }
  for (const q of questions) {
    const qt: QuestionTranslation = own ? {} : (asTranslations<QuestionTranslation>(q.translations)[from] ?? {});
    add(`question.${q.id}.text`, qt.text ?? q.text);
    add(`question.${q.id}.instructions`, qt.instructions ?? q.instructions);
    for (const o of (Array.isArray(q.options) ? q.options : []) as { id: string; text: string }[]) add(`question.${q.id}.option.${o.id}`, qt.options?.[o.id] ?? o.text);
    for (const p of (Array.isArray(q.pairs) ? q.pairs : []) as { id: string; left: string; right: string }[]) {
      add(`question.${q.id}.left.${p.id}`, qt.pairs?.[p.id]?.left ?? p.left);
      add(`question.${q.id}.right.${p.id}`, qt.pairs?.[p.id]?.right ?? p.right);
    }
    ((Array.isArray(q.blanks) ? q.blanks : []) as string[][]).forEach((b, i) => add(`question.${q.id}.blank.${i}`, qt.blanks?.[i]?.[0] ?? b[0]));
    if (q.type === 'SHORT') (qt.acceptedAnswers ?? q.acceptedAnswers).slice(0, 5).forEach((a, i) => add(`question.${q.id}.answer.${i}`, a));
    add(`question.${q.id}.rubric`, qt.rubric ?? q.rubric);
    add(`question.${q.id}.explanation`, qt.explanation ?? q.explanation);
  }
  // Keep within one request: the rest stays for the author, or a second run.
  const kept: TranslationItem[] = [];
  let size = 0;
  for (const it of items) {
    if (size + it.text.length > TRANSLATE_MAX_CHARS) break;
    size += it.text.length;
    kept.push(it);
  }
  return kept;
}

/** Puts translated keyed strings back together as a language version, for the author to review and save. */
export function versionFromItems(items: TranslationItem[]): CourseTranslationInput {
  const module: Record<string, unknown> = {};
  const lessons = new Map<string, Record<string, unknown> & { id: string }>();
  const questions = new Map<string, Record<string, unknown> & { id: string }>();
  const listAt = (o: Record<string, unknown>, k: string, i: number, v: string) => {
    const arr = (o[k] as string[] | undefined) ?? [];
    arr[i] = v;
    o[k] = arr;
  };
  for (const { key, text } of items) {
    const parts = key.split('.');
    if (parts[0] === 'module') {
      if (parts.length === 2) module[parts[1]!] = text;
      else listAt(module, parts[1]!, Number(parts[2]), text);
    } else if (parts[0] === 'lesson') {
      const l = lessons.get(parts[1]!) ?? { id: parts[1]! };
      lessons.set(parts[1]!, l);
      if (parts.length === 3) l[parts[2]!] = text;
      else listAt(l, parts[2]!, Number(parts[3]), text);
    } else if (parts[0] === 'question') {
      const q = questions.get(parts[1]!) ?? { id: parts[1]! };
      questions.set(parts[1]!, q);
      const field = parts[2]!;
      const sub = parts[3];
      if (field === 'option' && sub) q.options = { ...((q.options as Record<string, string>) ?? {}), [sub]: text };
      else if ((field === 'left' || field === 'right') && sub) {
        const pairs = (q.pairs as Record<string, { left: string; right: string }>) ?? {};
        pairs[sub] = { ...(pairs[sub] ?? { left: '', right: '' }), [field]: text };
        q.pairs = pairs;
      } else if (field === 'blank' && sub) {
        const blanks = (q.blanks as string[][]) ?? [];
        blanks[Number(sub)] = [text];
        q.blanks = blanks;
      } else if (field === 'answer' && sub) listAt(q, 'acceptedAnswers', Number(sub), text);
      else q[field] = text;
    }
  }
  const dense = <T extends Record<string, unknown>>(o: T): T => {
    for (const [k, v] of Object.entries(o)) {
      if (!Array.isArray(v)) continue;
      // Blanks keep their places (an untranslated blank is an empty list); other lists close their gaps.
      (o as Record<string, unknown>)[k] = k === 'blanks' ? Array.from(v, (x: unknown) => x ?? []) : v.filter((x: unknown) => typeof x === 'string' && x);
    }
    return o;
  };
  // A pair needs both sides; a side the AI left out stays the original's.
  for (const q of questions.values()) {
    const pairs = q.pairs as Record<string, { left: string; right: string }> | undefined;
    if (pairs) for (const [k, p] of Object.entries(pairs)) if (!p.left || !p.right) delete pairs[k];
  }
  return {
    ...(Object.keys(module).length ? { module: dense(module) as ModuleTranslation } : {}),
    lessons: [...lessons.values()].map((l) => dense(l)) as CourseTranslationInput['lessons'],
    questions: [...questions.values()].map((q) => dense(q)) as CourseTranslationInput['questions'],
  };
}
