import { describe, expect, it } from 'vitest';
import { explicitDate, explicitTime, organiseNotes, quotedFrom } from './meeting-mom';

const NOTES = `Objective: understand Binary's panel needs for India
Panel reach:
- They need 2,000 doctors across 5 cities
- Client feedback: happy with our healthcare panel size
- Noted: they work with two vendors today
Commercials:
- Budget is around ₹12 lakh for the first wave
- Decision: we start with a pilot in Mumbai
- Rahul will share the proposal by 15 Dec
- We will schedule a demo
- Is the incentive paid by Binary?
Next step: Binary to confirm the city list
Next meeting on 18 Dec at 3 pm to review the pilot
Thanks everyone, good first call`;

describe('MOM organiser (rules, no AI)', () => {
  const { content: c } = organiseNotes(NOTES, '2026-12-09', ['Binary']);

  it('puts each line in its section with its own wording', () => {
    expect(c.objective).toBe("understand Binary's panel needs for India");
    expect(c.discussion.map((d) => d.topic)).toEqual(['Panel reach', 'Commercials']);
    expect(c.requirements.clientRequirements).toBe('They need 2,000 doctors across 5 cities');
    expect(c.discussion[0]!.clientFeedback).toBe('happy with our healthcare panel size');
    expect(c.discussion[0]!.observations).toBe('they work with two vendors today');
    expect(c.requirements.budget).toBe('Budget is around ₹12 lakh for the first wave');
    expect(c.decisions).toEqual(['we start with a pilot in Mumbai']);
    expect(c.questions).toEqual(['Is the incentive paid by Binary?']);
    expect(c.nextSteps).toEqual(['Binary to confirm the city list']);
    // A line no rule recognises stays in the discussion, word for word.
    expect(c.discussion[1]!.detail).toBe('Thanks everyone, good first call');
  });

  it('fills owners and deadlines only when the line states them', () => {
    expect(c.actions).toEqual([
      { item: 'Rahul will share the proposal by 15 Dec', owner: 'Rahul', side: 'ours', deadline: '2026-12-15', status: 'pending' },
      { item: 'We will schedule a demo', owner: 'Our team', side: 'ours', deadline: null, status: 'pending' },
    ]);
    expect(c.review).toContainEqual({ section: 'actions', note: 'No deadline stated: We will schedule a demo' });
    expect(c.nextMeeting).toMatchObject({ date: '2026-12-18', time: '15:00', status: 'proposed' });
  });

  it('never invents: every filled text is in the notes, and missing parts are marked for review', () => {
    const texts = [c.objective, c.requirements.clientRequirements, c.requirements.budget, ...c.decisions, ...c.questions, ...c.nextSteps, ...c.actions.map((a) => a.item)];
    for (const t of texts) expect(quotedFrom(NOTES, t), t).toBe(true);
    const empty = organiseNotes('We talked about the weather\nNice call', '2026-12-09').content;
    expect(empty.decisions).toEqual([]);
    expect(empty.actions).toEqual([]);
    expect(empty.review.map((r) => r.section)).toEqual(expect.arrayContaining(['objective', 'decisions', 'discussion']));
  });

  it('reads only dates and times a line states', () => {
    expect(explicitDate('by 2027-01-05', '2026-12-09')).toBe('2027-01-05');
    expect(explicitDate('on 05/01/2027', '2026-12-09')).toBe('2027-01-05');
    expect(explicitDate('by Jan 5', '2026-12-09')).toBe('2027-01-05');
    expect(explicitDate('by 3rd December', '2026-12-09')).toBe('2027-12-03');
    expect(explicitDate('by Friday', '2026-12-09')).toBeNull();
    expect(explicitTime('at 10:30')).toBe('10:30');
    expect(explicitTime('around 11 am')).toBe('11:00');
    expect(explicitTime('soon')).toBeNull();
  });
});
