import { describe, expect, it } from 'vitest';
import { BLANK } from './learning';
import { ASSIGNMENT_PASTE_PROMPT, parseAssignment } from './learning-assignment-paste';

const chatgpt = `Here is your assignment:

**Section A: Multiple choice**

**Q1. What is the first step in consultative selling? [5 marks]**
A) Pitch the product
B) Ask about the buyer's goals
C) Send the price list
D) Close the deal
**Answer:** B
Explanation: Discovery comes before any pitch.

Q2. Which of these are open questions? (Select all that apply) [5 marks]
A) "What would success look like for you?"
B) "Is the budget approved?"
C) "How do you choose suppliers today?"
D) "Can we meet on Tuesday?"
Answer: A, C

Q3. True or false: A discount should be offered before the buyer raises price. (5 marks)
Answer: False

Section B: Open-ended

4. Explain how you would handle a buyer who says the price is too high. [10 marks]
Type: Open
Model answer: Acknowledge the concern, ask what they compare it with,
restate the value in their terms, and only then discuss options.

5. The stage after discovery is the ___ stage. [5 marks]
Answer: proposal / solution

6. Describe one thing you will change in your next client call.
`;

describe('pasting an assignment', () => {
  it('reads closed and open questions, marks and answers from a ChatGPT-style paste', () => {
    const out = parseAssignment(chatgpt, { defaultMarks: 5 });
    expect(out.questions.map((q) => q.problem)).toEqual([null, null, null, null, null, null]);
    const [q1, q2, q3, q4, q5, q6] = out.questions.map((q) => q.input!);
    expect(q1).toMatchObject({ type: 'MCQ', marks: 5, correctOptionIds: ['b'], explanation: 'Discovery comes before any pitch.' });
    expect(q1!.text).toBe('What is the first step in consultative selling?');
    expect(q1!.options).toHaveLength(4);
    expect(q2).toMatchObject({ type: 'MULTI', correctOptionIds: ['a', 'c'] });
    expect(q3).toMatchObject({ type: 'TRUE_FALSE', correctBoolean: false, text: 'A discount should be offered before the buyer raises price.' });
    expect(q4).toMatchObject({ type: 'LONG', marks: 10 });
    expect(q4!.rubric).toContain('restate the value');
    expect(q5).toMatchObject({ type: 'FILL_BLANK', blanks: [['proposal', 'solution']] });
    expect(q5!.text).toContain(BLANK);
    // No marks given: the default; no answer: open-ended.
    expect(q6).toMatchObject({ type: 'LONG', marks: 5 });
    expect(out.totalMarks).toBe(35);
    expect(out.openEnded).toBe(2);
  });

  it('says what is wrong instead of guessing', () => {
    const out = parseAssignment('1. Pick one\nA) Blue\nB) Red\n\n2. Pick again\nA) One\nB) Two\nAnswer: E');
    expect(out.questions[0]!.problem).toMatch(/Answer: B/);
    expect(out.questions[1]!.problem).toMatch(/does not match an option/);
    expect(out.totalMarks).toBe(0);
  });

  it('understands ticked options, answers by text, a marks line and questions without numbers', () => {
    const ticked = parseAssignment('Question 1: Which tool logs calls?\n- [ ] Excel\n- [x] SampForce\nMarks: 3');
    expect(ticked.questions[0]!.input).toMatchObject({ type: 'MCQ', correctOptionIds: ['b'], marks: 3 });
    const byText = parseAssignment('1) Best opener?\na) Price\nb) A question\nAnswer: A question');
    expect(byText.questions[0]!.input).toMatchObject({ correctOptionIds: ['b'] });
    const plain = parseAssignment('What did you learn today?\n\nName one objection you heard this week.\nAnswer: price');
    expect(plain.questions.map((q) => q.input?.type)).toEqual(['LONG', 'SHORT']);
  });

  it('reads the format it asks ChatGPT for', () => {
    const sample = ASSIGNMENT_PASTE_PROMPT.split('Rules:')[0]!.split('nothing before or after it:')[1]!.replace(/\[question text\]|\[a true or false statement\]|\[an open-ended question\]/g, 'Sample question').replace(/\[option\]/g, 'Option').replace(/\[letter[^\]]*\]/, 'C').replace(/\[one sentence on why\]/, 'Because.').replace(/\[what a good answer covers[^\]]*\]/, 'Covers the steps.');
    const out = parseAssignment(sample);
    expect(out.questions.map((q) => q.input?.type)).toEqual(['MCQ', 'TRUE_FALSE', 'LONG']);
    expect(out.totalMarks).toBe(17);
  });

  it('reads a test written in Hindi or Hinglish (ADR 0114)', () => {
    const out = parseAssignment(`प्रश्न 1. ग्राहक कीमत पर आपत्ति करे तो पहले क्या करें? [2 अंक]
A) छूट दें
B) उनके लक्ष्य के बारे में पूछें
उत्तर: B

प्रश्न 2. छूट देना हमेशा सही है। [1 अंक]
उत्तर: गलत

Q3. Customer ka goal samajhna zaroori hai. [1 ank]
Jawab: Sahi`);
    expect(out.questions.map((q) => q.problem)).toEqual([null, null, null]);
    expect(out.questions[0]!.input).toMatchObject({ type: 'MCQ', correctOptionIds: ['b'], marks: 2 });
    expect(out.questions[1]!.input).toMatchObject({ type: 'TRUE_FALSE', correctBoolean: false });
    expect(out.questions[2]!.input).toMatchObject({ type: 'TRUE_FALSE', correctBoolean: true });
    expect(out.totalMarks).toBe(4);
  });
});
