import { z } from 'zod';
import type { LessonChapter } from './learning';

/*
 * Course languages (ADR 0114). A course is written in one language (English, Hindi or Hinglish, which is Hindi in
 * Latin letters) and can carry the same text in the other two. Learners switch between them on the course and the
 * test. Each language version keeps the question's ids and option ids, so answers and marks are the same whichever
 * language a learner reads; written answers given in any language version are accepted.
 */

export const CONTENT_LANGUAGES = ['en', 'hi', 'hinglish'] as const;
export type ContentLanguage = (typeof CONTENT_LANGUAGES)[number];

/** Each language in its own words, as the switch shows it. */
export const CONTENT_LANGUAGE_LABEL: Record<ContentLanguage, string> = { en: 'English', hi: 'हिन्दी', hinglish: 'Hinglish' };

const short = (max: number) => z.string().trim().max(max);
const lines = (max: number, each: number) => z.array(z.string().trim().min(1).max(each)).max(max);

export const moduleTranslationSchema = z
  .object({
    title: short(160).optional(),
    subject: short(160).nullable().optional(),
    description: short(4000).nullable().optional(),
    instructions: short(2000).nullable().optional(),
    objectives: lines(20, 300).optional(),
    keyPoints: lines(20, 300).optional(),
  })
  .strict();
export type ModuleTranslation = z.infer<typeof moduleTranslationSchema>;

export const lessonTranslationSchema = z
  .object({
    id: z.string().uuid(),
    title: short(160).optional(),
    body: short(100_000).nullable().optional(),
    comment: short(2000).nullable().optional(),
    keyNotes: lines(30, 400).optional(),
  })
  .strict();
export type LessonTranslation = Omit<z.infer<typeof lessonTranslationSchema>, 'id'>;

export const questionTranslationSchema = z
  .object({
    id: z.string().uuid(),
    text: short(4000).optional(),
    instructions: short(1000).nullable().optional(),
    /** The options' text by option id: the ids, and so the right answers, stay those of the original. */
    options: z.record(z.string().max(40), short(500)).optional(),
    /** MATCHING: each pair's two sides by pair id. */
    pairs: z.record(z.string().max(40), z.object({ left: short(300), right: short(300) }).strict()).optional(),
    /** FILL_BLANK: more accepted answers for each blank, in this language. */
    blanks: z.array(z.array(z.string().trim().min(1).max(200)).max(10)).max(10).optional(),
    /** SHORT: more answers accepted, in this language. */
    acceptedAnswers: z.array(z.string().trim().min(1).max(300)).max(20).optional(),
    rubric: short(2000).nullable().optional(),
    explanation: short(2000).nullable().optional(),
  })
  .strict();
export type QuestionTranslation = Omit<z.infer<typeof questionTranslationSchema>, 'id'>;

/** One language version of a course, saved in one go from the Languages step. */
export const courseTranslationSchema = z
  .object({
    module: moduleTranslationSchema.optional(),
    lessons: z.array(lessonTranslationSchema).max(200).optional(),
    questions: z.array(questionTranslationSchema).max(300).optional(),
  })
  .strict();
export type CourseTranslationInput = z.infer<typeof courseTranslationSchema>;

export const translateRequestSchema = z.object({ from: z.enum(CONTENT_LANGUAGES), to: z.enum(CONTENT_LANGUAGES) }).strict();
export type TranslateRequestInput = z.infer<typeof translateRequestSchema>;

/** Language versions kept on a record, by language. */
export type Translations<T> = Partial<Record<ContentLanguage, T>>;

/** The languages a course can be read in: its own and every one it has a version for. */
export function courseLanguages(base: ContentLanguage, translations: Translations<unknown> | null | undefined): ContentLanguage[] {
  const has = new Set<ContentLanguage>([base, ...(Object.keys(translations ?? {}) as ContentLanguage[]).filter((l) => (CONTENT_LANGUAGES as readonly string[]).includes(l))]);
  return CONTENT_LANGUAGES.filter((l) => has.has(l));
}

/** Text in the chosen language, or the original when that language has none. */
export function inLanguage(original: string, translated: string | null | undefined): string;
export function inLanguage(original: string | null, translated: string | null | undefined): string | null;
export function inLanguage(original: string | null, translated: string | null | undefined): string | null {
  return translated && translated.trim() ? translated : original;
}

export function asTranslations<T>(raw: unknown): Translations<T> {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Translations<T>) : {};
}

// ───────────── Hindi to Hinglish, without AI ─────────────

const VOWELS: Record<string, string> = { अ: 'a', आ: 'aa', इ: 'i', ई: 'ee', उ: 'u', ऊ: 'oo', ऋ: 'ri', ए: 'e', ऐ: 'ai', ओ: 'o', औ: 'au', ऑ: 'o', ऍ: 'e' };
const SIGNS: Record<string, string> = { 'ा': 'a', 'ि': 'i', 'ी': 'i', 'ु': 'u', 'ू': 'oo', 'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॉ': 'o', 'ॅ': 'e' };
const CONSONANTS: Record<string, string> = {
  क: 'k', ख: 'kh', ग: 'g', घ: 'gh', ङ: 'n', च: 'ch', छ: 'chh', ज: 'j', झ: 'jh', ञ: 'n', ट: 't', ठ: 'th', ड: 'd', ढ: 'dh', ण: 'n',
  त: 't', थ: 'th', द: 'd', ध: 'dh', न: 'n', प: 'p', फ: 'ph', ब: 'b', भ: 'bh', म: 'm', य: 'y', र: 'r', ल: 'l', व: 'v', श: 'sh', ष: 'sh',
  स: 's', ह: 'h', ळ: 'l', क़: 'q', ख़: 'kh', ग़: 'g', ज़: 'z', ड़: 'd', ढ़: 'rh', फ़: 'f', य़: 'y',
};
const NUKTA = '़';
const VIRAMA = '्';
const MARKS: Record<string, string> = { 'ं': 'n', 'ँ': 'n', 'ः': 'h', '।': '.', '॥': '.', 'ॐ': 'om' };
const DIGITS = '०१२३४५६७८९';

/** One Devanagari word in Latin letters, dropping the silent final "a" the way Hinglish is written. */
function romaniseWord(word: string): string {
  const chars = [...word];
  let out = '';
  for (let i = 0; i < chars.length; i++) {
    let c = chars[i]!;
    if (chars[i + 1] === NUKTA && CONSONANTS[c + NUKTA]) c = c + chars[++i]!;
    if (CONSONANTS[c] !== undefined) {
      const alone = out === '';
      out += CONSONANTS[c];
      const next = chars[i + 1];
      if (next === VIRAMA) i++;
      else if (next && SIGNS[next] !== undefined) {
        out += SIGNS[next];
        i++;
      } else {
        // The inherent vowel: kept inside a word, dropped at its end (कमल → kamal), kept after a cluster's last letter
        // only when more follows.
        const atEnd = i === chars.length - 1 || (i === chars.length - 2 && MARKS[chars[i + 1]!] !== undefined);
        const beforeVowelLetter = next !== undefined && VOWELS[next] !== undefined;
        if (!atEnd && !beforeVowelLetter) out += 'a';
        else if (atEnd && alone) out += 'a';
      }
    } else if (VOWELS[c] !== undefined) out += VOWELS[c];
    else if (SIGNS[c] !== undefined) out += SIGNS[c];
    else if (MARKS[c] !== undefined) out += MARKS[c];
    else if (DIGITS.includes(c)) out += String(DIGITS.indexOf(c));
    else out += c;
  }
  return out;
}

/** Hindi in Devanagari written as Hinglish (Latin letters). Text that is not Devanagari is left as it is. */
export function hindiToHinglish(text: string): string {
  const romanised = text.replace(/[ऀ-ॿ]+/g, (word) => romaniseWord(word));
  // A sentence starts with a capital, as people write Hinglish.
  return romanised.replace(/(^|[.!?]\s+|\n\s*)([a-z])/g, (_, lead: string, ch: string) => lead + ch.toUpperCase());
}

export const hasDevanagari = (text: string | null | undefined) => !!text && /[ऀ-ॿ]/.test(text);

/** A whole language version romanised: what to start a Hinglish version from when a Hindi one exists. */
export function romaniseVersion<T>(value: T): T {
  if (typeof value === 'string') return hindiToHinglish(value) as T;
  if (Array.isArray(value)) return value.map((v) => romaniseVersion(v)) as T;
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, k === 'id' ? v : romaniseVersion(v)])) as T;
  return value;
}

// ───────────── A pasted language version of the test ─────────────

export interface PastedVersion {
  text: string;
  options: string[];
  answer: string | null;
  explanation: string | null;
  rubric: string | null;
}

const Q_RE = /^(?:q(?:uestion)?|प्रश्न|prashn|prashna|sawal|सवाल)?\s*\.?\s*(\d{1,3})\s*(?:[.):\]-]|\s-\s)\s*(.*)$/i;
const OPT_RE = /^\(?([a-jक-ञ])\s*[).:\]]\s*(.+)$/i;
const ANS_RE = /^(?:correct\s+)?(?:answers?|ans|उत्तर|जवाब|सही\s+उत्तर|sahi\s+(?:uttar|jawab)|uttar|jawab)\s*[:=-]\s*(.*)$/i;
const EXP_RE = /^(?:explanation|reason|why|व्याख्या|कारण|vyakhya|karan|samjhaav)\s*[:=-]\s*(.*)$/i;
const RUB_RE = /^(?:model\s+answer|expected\s+answer|marking\s+guide|rubric|आदर्श\s+उत्तर|adarsh\s+uttar)\s*[:=-]\s*(.*)$/i;
const SKIP_RE = /^(?:type|प्रकार|prakar|marks?|अंक|ank)\s*[:=-]/i;
const MARKS_TAIL = /\s*[[(]\s*\d+(?:\.\d+)?\s*(?:marks?|m|points?|pts?|अंक|ank)\s*[\])]\s*\.?\s*$/i;

/**
 * Reads a test pasted in another language, in the same layout as the original (numbered questions, lettered
 * options, answer and explanation lines), into one version per question, in order.
 */
export function readPastedVersion(text: string): PastedVersion[] {
  const out: PastedVersion[] = [];
  let cur: PastedVersion | null = null;
  let last: 'text' | 'option' | 'explanation' | 'rubric' | null = null;
  for (const rawLine of text.replace(/\r/g, '').split('\n')) {
    const line = rawLine.replace(/^\s*[*_#>]+\s*|\s*[*_]+\s*$/g, '').trim();
    if (!line) {
      last = last === 'text' ? 'text' : null;
      continue;
    }
    const q = Q_RE.exec(line);
    if (q && (!cur || !OPT_RE.test(line) || /^(?:q|प्रश्न|prashn|sawal|सवाल)/i.test(line) || /^\d/.test(line))) {
      cur = { text: q[2]!.replace(MARKS_TAIL, '').trim(), options: [], answer: null, explanation: null, rubric: null };
      out.push(cur);
      last = 'text';
      continue;
    }
    if (!cur) continue;
    let m: RegExpExecArray | null;
    if ((m = ANS_RE.exec(line))) {
      cur.answer = m[1]!.trim() || null;
      last = null;
    } else if ((m = EXP_RE.exec(line))) {
      cur.explanation = m[1]!.trim() || null;
      last = 'explanation';
    } else if ((m = RUB_RE.exec(line))) {
      cur.rubric = m[1]!.trim() || null;
      last = 'rubric';
    } else if (SKIP_RE.test(line)) last = null;
    else if ((m = OPT_RE.exec(line))) {
      cur.options.push(m[2]!.replace(/\s*(?:\((?:correct|right|सही)\)|✓|✔|\*)\s*$/i, '').trim());
      last = 'option';
    } else if (last === 'text' && !cur.options.length) cur.text = `${cur.text}\n${line}`.trim();
    else if (last === 'explanation') cur.explanation = `${cur.explanation ?? ''} ${line}`.trim();
    else if (last === 'rubric') cur.rubric = `${cur.rubric ?? ''}\n${line}`.trim();
    else if (last === 'option' && cur.options.length) cur.options[cur.options.length - 1] = `${cur.options[cur.options.length - 1]} ${line}`;
  }
  return out;
}

/** The fields a question's language version needs from the original, to line a pasted version up with it. */
export interface TranslatableQuestion {
  id: string;
  type: string;
  text: string;
  options: { id: string; text: string }[];
  pairs: { id: string; left: string; right: string }[];
  blanks: string[][];
}

/**
 * Lines a pasted version up with the original questions by their order. Option text goes to the option with the same
 * letter, so the right answers stay. Says which questions do not line up and why.
 */
export function matchPastedVersion(questions: TranslatableQuestion[], pasted: PastedVersion[]): { versions: z.infer<typeof questionTranslationSchema>[]; problems: string[] } {
  const problems: string[] = [];
  if (pasted.length !== questions.length) problems.push(`The paste has ${pasted.length} questions and the test has ${questions.length}. Paste every question, in the same order.`);
  const versions = questions.slice(0, pasted.length).map((q, i) => {
    const p = pasted[i]!;
    const v: z.infer<typeof questionTranslationSchema> = { id: q.id, text: p.text };
    if (q.options.length) {
      if (p.options.length !== q.options.length) problems.push(`Question ${i + 1} has ${q.options.length} options in the test and ${p.options.length} in the paste.`);
      v.options = Object.fromEntries(q.options.map((o, k) => [o.id, p.options[k] ?? o.text]));
    }
    if (q.type === 'MATCHING' && q.pairs.length) {
      v.pairs = Object.fromEntries(
        q.pairs.map((pair, k) => {
          const [left, right] = (p.options[k] ?? '').split(/\s+(?:[-–—=]|→|->)\s+/);
          return [pair.id, { left: (left ?? pair.left).trim(), right: (right ?? pair.right).trim() }];
        }),
      );
    }
    if (p.answer && q.type === 'FILL_BLANK') v.blanks = p.answer.split(/\s*[;|]\s*/).map((a) => a.split(/\s*\/\s*/).filter(Boolean)).slice(0, q.blanks.length);
    if (p.answer && q.type === 'SHORT') v.acceptedAnswers = p.answer.split(/\s*(?:;|\/|\n)\s*/).map((x) => x.trim()).filter(Boolean).slice(0, 20);
    if (p.explanation) v.explanation = p.explanation;
    if (p.rubric) v.rubric = p.rubric;
    return v;
  });
  return { versions, problems };
}

// ───────────── YouTube chapters ─────────────

const CHAPTER_LINE = /^\s*(?:[-•*▶►]\s*)?[[(]?((?:\d{1,2}:)?\d{1,2}:\d{2})[\])]?\s*(?:[-–—:|]\s*)?(.{1,160}?)\s*$/;
const CHAPTER_LINE_END = /^\s*(?:[-•*]\s*)?(.{1,160}?)\s*(?:[-–—:|]\s*)?[[(]?((?:\d{1,2}:)?\d{1,2}:\d{2})[\])]?\s*$/;

/** "1:02:05" as seconds. */
function clockSeconds(t: string): number {
  return t.split(':').map(Number).reduce((s, p) => s * 60 + p, 0);
}

/**
 * The chapters a video's description lists, such as "0:00 Intro" or "Intro - 0:00", one per line, in time order.
 * A description with fewer than two such lines has none.
 */
export function chaptersFromDescription(description: string | null | undefined, durationSeconds?: number | null): LessonChapter[] {
  if (!description) return [];
  const found = new Map<number, string>();
  for (const line of description.split(/\r?\n/)) {
    const a = CHAPTER_LINE.exec(line);
    const b = a ? null : CHAPTER_LINE_END.exec(line);
    const time = a?.[1] ?? b?.[2];
    const title = (a?.[2] ?? b?.[1] ?? '').replace(/^[-–—:|\s]+|[-–—:|\s]+$/g, '').trim();
    if (!time || !title || /^https?:/i.test(title)) continue;
    const seconds = clockSeconds(time);
    if (durationSeconds && seconds > durationSeconds) continue;
    if (!found.has(seconds)) found.set(seconds, title.slice(0, 160));
  }
  if (found.size < 2) return [];
  return [...found.entries()].sort((x, y) => x[0] - y[0]).slice(0, 50).map(([seconds, title]) => ({ seconds, title }));
}

/** A video description without its chapter lines and links, for the note to learners. */
export function descriptionSummary(description: string | null | undefined, max = 2000): string | null {
  if (!description) return null;
  const kept = description
    .split(/\r?\n/)
    .filter((l) => !CHAPTER_LINE.test(l) && !CHAPTER_LINE_END.test(l) && !/^\s*(?:https?:\/\/|www\.)\S+\s*$/i.test(l) && !/^\s*#\w+(\s+#\w+)*\s*$/.test(l))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return kept ? kept.slice(0, max) : null;
}
