import { describe, expect, it } from 'vitest';
import { chaptersFromDescription, courseLanguages, descriptionSummary, hindiToHinglish, matchPastedVersion, readPastedVersion } from './learning-languages';

describe('course languages (ADR 0114)', () => {
  it('writes Hindi as Hinglish without AI', () => {
    expect(hindiToHinglish('आप क्या कहना चाहते हैं?')).toBe('Aap kya kahana chahate hain?');
    expect(hindiToHinglish('कीमत पर अड़े रहें।')).toBe('Kimat par ade rahen.');
    expect(hindiToHinglish('ग्राहक का लक्ष्य')).toBe('Grahak ka lakshy');
    expect(hindiToHinglish('Price ५ गुना')).toBe('Price 5 guna');
  });

  it('reads a test pasted in Hindi and lines it up with the original by order and option letter', () => {
    const pasted = readPastedVersion(`प्रश्न 1. ग्राहक कीमत पर आपत्ति करे तो पहले क्या करें? [2 अंक]
A) छूट दें
B) उनके लक्ष्य के बारे में पूछें
उत्तर: B
व्याख्या: लक्ष्य से बात मूल्य पर आती है।

2. खाली जगह भरें: SPIN में P का अर्थ ___ है।
उत्तर: समस्या / problem`);
    expect(pasted).toHaveLength(2);
    expect(pasted[0]).toMatchObject({ text: 'ग्राहक कीमत पर आपत्ति करे तो पहले क्या करें?', options: ['छूट दें', 'उनके लक्ष्य के बारे में पूछें'], answer: 'B', explanation: 'लक्ष्य से बात मूल्य पर आती है।' });
    const questions = [
      { id: 'a', type: 'MCQ', text: 'When a buyer objects to price, what first?', options: [{ id: 'A', text: 'Discount' }, { id: 'B', text: 'Ask about their goals' }], pairs: [], blanks: [] },
      { id: 'b', type: 'FILL_BLANK', text: 'In SPIN, P stands for ___.', options: [], pairs: [], blanks: [['problem']] },
    ];
    const { versions, problems } = matchPastedVersion(questions, pasted);
    expect(problems).toEqual([]);
    expect(versions[0]!.options).toEqual({ A: 'छूट दें', B: 'उनके लक्ष्य के बारे में पूछें' });
    expect(versions[1]!.blanks).toEqual([['समस्या', 'problem']]);
    expect(matchPastedVersion(questions, pasted.slice(0, 1)).problems[0]).toMatch(/1 questions and the test has 2/);
  });

  it('knows which languages a course can be read in', () => {
    expect(courseLanguages('en', { hinglish: {} })).toEqual(['en', 'hinglish']);
    expect(courseLanguages('hi', null)).toEqual(['hi']);
  });

  it('finds the chapters in a YouTube description', () => {
    const d = 'Learn to handle objections.\n\n0:00 Intro\n1:30 - Ask about goals\n(12:05) Close the call\nhttps://example.com\n#sales';
    expect(chaptersFromDescription(d)).toEqual([{ seconds: 0, title: 'Intro' }, { seconds: 90, title: 'Ask about goals' }, { seconds: 725, title: 'Close the call' }]);
    expect(chaptersFromDescription('Only 0:00 Intro')).toEqual([]);
    expect(descriptionSummary(d)).toBe('Learn to handle objections.');
  });
});
