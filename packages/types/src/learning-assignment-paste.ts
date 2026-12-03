import { BLANK, type QuestionInput, questionInputSchema, type QuestionType } from './learning';

/*
 * Pasting an assignment (ADR 0106). A manager writes the assignment anywhere, for example in ChatGPT, and pastes the
 * text into SampForce. This reads it into questions without AI: numbered questions, lettered options, "Answer:" lines,
 * marks such as "[5 marks]", and open-ended questions with an optional model answer. Closed questions are marked
 * automatically; open-ended ones go to the responsible manager for marking. Nothing is saved until the manager has
 * seen the preview.
 */

/** One question read from the pasted text: ready to add, or the reason it cannot be added yet. */
export interface PastedQuestion {
  /** The question's number in the pasted text (1, 2, 3...). */
  number: number;
  input: QuestionInput | null;
  /** Why it cannot be added; null when it is ready. */
  problem: string | null;
  /** The question as pasted, for the preview. */
  raw: string;
}

export interface PastedAssignment {
  questions: PastedQuestion[];
  /** Marks of the questions that are ready. */
  totalMarks: number;
  /** Ready questions answered by a person rather than the answer key. */
  openEnded: number;
}

export interface PasteOptions {
  /** Marks for a question that does not say how many it carries. */
  defaultMarks?: number;
}

/** The instructions to give ChatGPT (or any writing assistant) so its assignment pastes straight in. */
export const ASSIGNMENT_PASTE_PROMPT = `Write an assignment for my team on the topic below. Use exactly this format, with nothing before or after it:

Q1. [question text] [5 marks]
A) [option]
B) [option]
C) [option]
D) [option]
Answer: [letter of the right option, or several letters such as A, C when more than one is right]
Explanation: [one sentence on why]

Q2. [a true or false statement] [2 marks]
Answer: True

Q3. [an open-ended question] [10 marks]
Type: Open
Model answer: [what a good answer covers, for the person marking it]

Rules: number every question; put the marks in square brackets at the end of the question line; give options as A), B), C), D); write "Type: Open" for questions answered in the learner's own words. Mix closed questions (multiple choice, true or false) and open-ended questions.

Topic: `;

const TYPE_WORDS: [RegExp, QuestionType][] = [
  [/^(multiple[\s-]*(choice|answers?)\s*\(?(multi|several|many)|multi(ple)?[\s-]*(select|response|answer)|select all|choose all|checkbox)/i, 'MULTI'],
  [/^(mcq|multiple[\s-]*choice|single[\s-]*choice|objective|closed)/i, 'MCQ'],
  [/^(true|t\/f|true\s*(or|\/)\s*false)/i, 'TRUE_FALSE'],
  [/^(fill|blank)/i, 'FILL_BLANK'],
  [/^(match)/i, 'MATCHING'],
  [/^(short)/i, 'SHORT'],
  [/^(open|long|essay|descriptive|written|subjective|free[\s-]*text|paragraph)/i, 'LONG'],
  [/^(scenario|case)/i, 'SCENARIO'],
  [/^(practical|task|activity)/i, 'PRACTICAL'],
  [/^(file|upload|attachment)/i, 'FILE_UPLOAD'],
];

function typeFrom(word: string): QuestionType | null {
  const w = word.trim();
  for (const [re, ty] of TYPE_WORDS) if (re.test(w)) return ty;
  return null;
}

const QUESTION_RE = /^(?:(?:q(?:uestion)?|प्रश्न|prashn|prashna|sawal|सवाल)\s*\.?\s*)?(\d{1,3})\s*(?:[.):\]-]|\s-\s)\s*(.*)$/i;
const QUESTION_WORD_RE = /^(?:q|question|प्रश्न|prashn|prashna|sawal|सवाल)\s*(\d{1,3})\s*[:.)-]?\s*(.*)$/i;
const OPTION_RE = /^\(?([a-j])\s*[).:\]]\s*(.+)$/i;
const CHECKBOX_RE = /^[-*•]?\s*\[( |x|X|✓)\]\s*(.+)$/;
const ANSWER_RE = /^(?:correct\s+)?(?:answers?|ans|answer\s+key|key|correct\s+options?|correct|solution|उत्तर|सही\s+उत्तर|जवाब|uttar|jawab|sahi\s+(?:uttar|jawab))\s*[:=-]\s*(.*)$/i;
const TYPE_RE = /^(?:question\s+)?type\s*[:=-]\s*(.+)$/i;
const MARKS_LINE_RE = /^(?:marks?|points?|score|अंक|ank)\s*[:=-]\s*(\d+(?:\.\d+)?)\b.*$/i;
const RUBRIC_RE = /^(?:model\s+answer|expected\s+answer|sample\s+answer|suggested\s+answer|ideal\s+answer|marking\s+(?:guide|scheme|criteria|rubric)|rubric|evaluation\s+criteria|key\s+points\s+to\s+look\s+for|what\s+to\s+look\s+for)\s*[:=-]\s*(.*)$/i;
const EXPLAIN_RE = /^(?:explanation|reason|rationale|why|व्याख्या|कारण|vyakhya|karan|samjhaav)\s*[:=-]\s*(.*)$/i;
const SECTION_RE = /^(?:section|part)\s+[\w\d]+\b\s*[:.\-–—]?\s*(.*)$/i;
const MARKS_IN_TEXT_RE = /\s*[[(]\s*(\d+(?:\.\d+)?)\s*(?:marks?|m|points?|pts?|अंक|ank)\s*[\])]\s*\.?\s*$|\s+[-–—]\s*(\d+(?:\.\d+)?)\s*(?:marks?|points?|pts?|अंक|ank)\s*$/i;
const CORRECT_MARK_RE = /\s*(?:\((?:correct|right|answer)\)|\[(?:correct|right)\]|✓|✔|\(✓\)|\*)\s*$/i;

/** Removes Markdown a writing assistant adds: bold, headings, list bullets, quotes. */
function clean(line: string): string {
  return line
    .replace(/\u00a0/g, ' ')
    .replace(/^\s*>+\s?/, '')
    .replace(/^\s*#{1,6}\s+/, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/^\s*[-*•]\s+(?=(?:\(?[a-j]\s*[).:\]]|\[[ xX✓]\]|(?:correct\s+)?answer|model answer|type|marks?)\b)/i, '')
    .trim();
}

interface Block {
  number: number;
  lines: string[];
  hint: QuestionType | null;
}

/** Splits the paste into one block per question. */
function blocks(text: string): Block[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map(clean);
  const out: Block[] = [];
  let hint: QuestionType | null = null;
  let current: Block | null = null;
  const numbered = lines.some((l) => QUESTION_RE.test(l) || QUESTION_WORD_RE.test(l));
  if (!numbered) {
    // No numbers: a blank line separates questions.
    let n = 0;
    let buf: string[] = [];
    const flush = () => {
      if (buf.some((l) => l.length)) out.push({ number: ++n, lines: buf, hint: null });
      buf = [];
    };
    for (const l of lines) {
      if (!l) flush();
      else buf.push(l);
    }
    flush();
    return out;
  }
  for (const l of lines) {
    const section = SECTION_RE.exec(l);
    if (section && !OPTION_RE.test(l)) {
      hint = typeFrom(section[1] ?? '') ?? (/(open|descriptive|essay|long|subjective)/i.test(l) ? 'LONG' : /(multiple choice|mcq|objective)/i.test(l) ? 'MCQ' : /true/i.test(l) ? 'TRUE_FALSE' : /short/i.test(l) ? 'SHORT' : hint);
      current = null;
      continue;
    }
    const q = QUESTION_WORD_RE.exec(l) ?? QUESTION_RE.exec(l);
    // "1." inside an open answer's model answer is a list, not a new question, when the numbers do not follow on.
    const expected = (current?.number ?? out.at(-1)?.number ?? 0) + 1;
    if (q && Number(q[1]) === expected && (q[2] ?? '').trim().length > 0) {
      current = { number: Number(q[1]), lines: [q[2]!.trim()], hint };
      out.push(current);
      continue;
    }
    if (q && !current && (q[2] ?? '').trim().length > 0) {
      current = { number: Number(q[1]), lines: [q[2]!.trim()], hint };
      out.push(current);
      continue;
    }
    if (current) current.lines.push(l);
  }
  return out;
}

function splitList(s: string): string[] {
  return s
    .split(/\s*(?:,|;|\band\b|&|\/)\s*/i)
    .map((x) => x.trim())
    .filter(Boolean);
}

/** "B", "B, D", "(b) and (d)", "B) Ask about goals" -> option letters, or null when it is not about letters. */
function lettersOf(answer: string, letters: string[]): string[] | null {
  const a = answer.trim().replace(/\.$/, '');
  const lead = /^\(?([a-j])\)?\s*[).:\]-]\s+\S/i.exec(a);
  if (lead && letters.includes(lead[1]!.toLowerCase())) return [lead[1]!.toLowerCase()];
  const parts = splitList(a.replace(/^options?\s*/i, ''));
  if (!parts.length) return null;
  const out: string[] = [];
  for (const p of parts) {
    const m = /^\(?([a-j])\)?$/i.exec(p);
    if (!m || !letters.includes(m[1]!.toLowerCase())) return null;
    out.push(m[1]!.toLowerCase());
  }
  return [...new Set(out)];
}

const isTrue = (s: string) => /^(true|t|yes|correct|सही|सत्य|हाँ|sahi|sach|haan)\.?$/i.test(s.trim());
const isFalse = (s: string) => /^(false|f|no|incorrect|गलत|ग़लत|असत्य|नहीं|galat|jhooth|nahi)\.?$/i.test(s.trim());

function readBlock(b: Block, defaultMarks: number): PastedQuestion {
  const raw = b.lines.filter(Boolean).join('\n');
  const text: string[] = [];
  const options: { id: string; text: string; correct: boolean }[] = [];
  let answer: string | null = null;
  let type: QuestionType | null = null;
  let marks: number | null = null;
  let rubric: string[] | null = null;
  let explanation: string | null = null;
  let mode: 'text' | 'options' | 'rubric' | 'explanation' | 'answer' = 'text';

  for (const line of b.lines) {
    if (!line) {
      if (mode === 'text' && text.length) text.push('');
      continue;
    }
    let m: RegExpExecArray | null;
    if ((m = TYPE_RE.exec(line))) {
      type = typeFrom(m[1]!) ?? type;
      continue;
    }
    if ((m = MARKS_LINE_RE.exec(line))) {
      marks = Number(m[1]);
      continue;
    }
    if ((m = RUBRIC_RE.exec(line))) {
      rubric = m[1]!.trim() ? [m[1]!.trim()] : [];
      mode = 'rubric';
      continue;
    }
    if ((m = EXPLAIN_RE.exec(line))) {
      explanation = m[1]!.trim();
      mode = 'explanation';
      continue;
    }
    if ((m = ANSWER_RE.exec(line))) {
      answer = m[1]!.trim();
      mode = 'answer';
      continue;
    }
    if (mode !== 'rubric' && mode !== 'explanation' && (m = CHECKBOX_RE.exec(line))) {
      options.push({ id: String.fromCharCode(97 + options.length), text: m[2]!.trim(), correct: m[1] !== ' ' });
      mode = 'options';
      continue;
    }
    if (mode !== 'rubric' && mode !== 'explanation' && (m = OPTION_RE.exec(line)) && m[1]!.toLowerCase() === String.fromCharCode(97 + options.length)) {
      let t = m[2]!.trim();
      const correct = CORRECT_MARK_RE.test(t);
      if (correct) t = t.replace(CORRECT_MARK_RE, '').trim();
      options.push({ id: m[1]!.toLowerCase(), text: t, correct });
      mode = 'options';
      continue;
    }
    if (mode === 'rubric') rubric!.push(line);
    else if (mode === 'explanation') explanation = `${explanation ?? ''} ${line}`.trim();
    else if (mode === 'answer') answer = `${answer ?? ''}\n${line}`.trim();
    else if (mode === 'options' && options.length) options[options.length - 1]!.text += ` ${line}`;
    else text.push(line);
  }

  let question = text.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const inline = MARKS_IN_TEXT_RE.exec(question);
  if (inline) {
    marks ??= Number(inline[1] ?? inline[2]);
    question = question.replace(MARKS_IN_TEXT_RE, '').trim();
  }
  question = question.replace(/_{3,}/g, BLANK);
  const finalMarks = Math.min(100, Math.max(0.5, marks ?? defaultMarks));
  const fail = (problem: string): PastedQuestion => ({ number: b.number, input: null, problem, raw });
  if (question.length < 3) return fail('The question has no text.');

  const letters = options.map((o) => o.id);
  const marked = options.filter((o) => o.correct).map((o) => o.id);
  let ty: QuestionType | null = type ?? null;

  if (!ty) {
    if (options.length >= 2) {
      const tf = options.length === 2 && options.every((o) => isTrue(o.text) || isFalse(o.text));
      const right = marked.length ? marked : answer ? (lettersOf(answer, letters) ?? []) : [];
      ty = tf ? 'TRUE_FALSE' : right.length > 1 || /(select|choose|tick|mark)\s+(all|two|three|every)/i.test(question) ? 'MULTI' : 'MCQ';
    } else if (answer && (isTrue(answer) || isFalse(answer))) ty = 'TRUE_FALSE';
    else if (question.includes(BLANK)) ty = 'FILL_BLANK';
    else if (answer && answer.split(/\s+/).length <= 3 && !/\n/.test(answer) && !/(explain|describe|discuss|why|how would|elaborate|justify)/i.test(question)) ty = 'SHORT';
    else ty = b.hint && b.hint !== 'MCQ' && b.hint !== 'MULTI' ? b.hint : 'LONG';
  }

  const base = { text: question, marks: finalMarks, ...(explanation ? { explanation } : {}) };
  let input: Record<string, unknown>;
  switch (ty) {
    case 'MCQ':
    case 'MULTI':
    case 'SCENARIO': {
      if (ty === 'SCENARIO' && options.length < 2) {
        input = { ...base, type: 'SCENARIO', ...(rubric?.length || answer ? { rubric: [...(rubric ?? []), answer ?? ''].join('\n').trim() } : {}) };
        break;
      }
      if (options.length < 2) return fail('A multiple choice question needs at least two options, written as A), B), C).');
      const right = marked.length ? marked : answer ? lettersOf(answer, letters) : null;
      if (!right?.length) {
        // "Answer: Ask about the buyer's goals": the option with that text.
        const byText = answer ? options.filter((o) => o.text.toLowerCase().replace(/\W+/g, ' ').trim() === answer!.toLowerCase().replace(/\W+/g, ' ').trim()).map((o) => o.id) : [];
        if (!byText.length) return fail(answer ? `The answer “${answer.slice(0, 60)}” does not match an option letter.` : 'Add a line such as “Answer: B” with the right option.');
        input = { ...base, type: ty === 'SCENARIO' ? 'SCENARIO' : byText.length > 1 ? 'MULTI' : ty, options: options.map(({ id, text: t }) => ({ id, text: t })), correctOptionIds: byText };
        break;
      }
      const kind = ty === 'MCQ' && right.length > 1 ? 'MULTI' : ty;
      input = { ...base, type: kind, options: options.map(({ id, text: t }) => ({ id, text: t })), correctOptionIds: right };
      break;
    }
    case 'TRUE_FALSE': {
      let value: boolean | null = null;
      if (answer) {
        const letter = lettersOf(answer, letters);
        if (letter?.length === 1) {
          const o = options.find((x) => x.id === letter[0]);
          value = o ? isTrue(o.text) : null;
        } else if (isTrue(answer)) value = true;
        else if (isFalse(answer)) value = false;
      } else if (marked.length === 1) value = isTrue(options.find((o) => o.id === marked[0])!.text);
      if (value === null) return fail('Add “Answer: True” or “Answer: False”.');
      input = { ...base, text: question.replace(/^(true\s+or\s+false|true\/false|t\/f)\s*[:.-]\s*/i, '') || question, type: 'TRUE_FALSE', correctBoolean: value };
      break;
    }
    case 'FILL_BLANK': {
      const count = question.split(BLANK).length - 1;
      if (count < 1) return fail('Mark each blank in the question with ___ (three underscores or more).');
      if (!answer) return fail('Add the answer for each blank, for example “Answer: discovery; budget”.');
      const per = count === 1 ? [answer] : answer.split(/\s*[;|\n]\s*|\s*,\s*/).filter(Boolean);
      if (per.length !== count) return fail(`The question has ${count} blanks but ${per.length} answers. Separate the answers with semicolons.`);
      input = { ...base, type: 'FILL_BLANK', blanks: per.map((p) => p.split(/\s*\/\s*|\s+or\s+/i).filter(Boolean)) };
      break;
    }
    case 'SHORT':
      input = { ...base, type: 'SHORT', ...(answer ? { acceptedAnswers: answer.split(/\s*(?:;|\/|\n|\bor\b)\s*/i).map((x) => x.trim()).filter(Boolean).slice(0, 20) } : {}), ...(rubric?.length ? { rubric: rubric.join('\n') } : {}) };
      break;
    case 'MATCHING':
      return fail('Matching questions cannot be pasted yet. Write this one with “Write a question”.');
    default: {
      const guide = [...(rubric ?? []), ...(answer && !rubric?.length ? [answer] : [])].join('\n').trim();
      input = { ...base, type: ty, ...(guide ? { rubric: guide.slice(0, 2000) } : {}) };
    }
  }
  const parsed = questionInputSchema.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'This question could not be read.');
  return { number: b.number, input: parsed.data, problem: null, raw };
}

/** Reads a pasted assignment into questions. */
export function parseAssignment(text: string, opts: PasteOptions = {}): PastedAssignment {
  const defaultMarks = opts.defaultMarks && opts.defaultMarks > 0 ? opts.defaultMarks : 1;
  const questions = blocks(text.slice(0, 200_000))
    .slice(0, 200)
    .map((b) => readBlock(b, defaultMarks));
  const ready = questions.filter((q) => q.input);
  const manual = new Set<QuestionType>(['LONG', 'SCENARIO', 'PRACTICAL', 'FILE_UPLOAD']);
  return {
    questions,
    totalMarks: Math.round(ready.reduce((s, q) => s + (q.input!.marks ?? defaultMarks), 0) * 100) / 100,
    openEnded: ready.filter((q) => (manual.has(q.input!.type) && !(q.input!.type === 'SCENARIO' && q.input!.options?.length)) || (q.input!.type === 'SHORT' && !q.input!.acceptedAnswers?.length)).length,
  };
}
