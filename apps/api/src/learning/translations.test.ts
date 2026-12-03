import { describe, expect, it } from 'vitest';
import { cleanVersion, versionFromItems } from './translations';

describe('course language versions (ADR 0114)', () => {
  it('puts translated keyed text back together, keeping option, pair and blank places', () => {
    const v = versionFromItems([
      { key: 'module.title', text: 'कीमत पर आपत्तियाँ' },
      { key: 'module.objectives.1', text: 'दूसरा लक्ष्य' },
      { key: 'lesson.L1.title', text: 'ज़रूरी बातें' },
      { key: 'lesson.L1.keyNotes.0', text: 'पहले सुनें' },
      { key: 'question.Q1.text', text: 'पहले क्या करें?' },
      { key: 'question.Q1.option.b', text: 'पूछें' },
      { key: 'question.Q2.blank.1', text: 'खोज' },
      { key: 'question.Q3.left.p1', text: 'महँगा' },
      { key: 'question.Q3.right.p1', text: 'मूल्य' },
      { key: 'question.Q3.left.p2', text: 'अभी नहीं' },
      { key: 'question.Q4.answer.0', text: 'मूल्य' },
    ]);
    expect(v.module).toEqual({ title: 'कीमत पर आपत्तियाँ', objectives: ['दूसरा लक्ष्य'] });
    expect(v.lessons).toEqual([{ id: 'L1', title: 'ज़रूरी बातें', keyNotes: ['पहले सुनें'] }]);
    expect(v.questions).toEqual([
      { id: 'Q1', text: 'पहले क्या करें?', options: { b: 'पूछें' } },
      { id: 'Q2', blanks: [[], ['खोज']] },
      // A pair with one side left untranslated stays the original's.
      { id: 'Q3', pairs: { p1: { left: 'महँगा', right: 'मूल्य' } } },
      { id: 'Q4', acceptedAnswers: ['मूल्य'] },
    ]);
  });

  it('drops empty text so the original shows instead', () => {
    expect(cleanVersion({ title: '  ', body: null, keyNotes: [], comment: 'ठीक', options: { a: '', b: 'हाँ' } })).toEqual({ comment: 'ठीक', options: { b: 'हाँ' } });
  });
});
