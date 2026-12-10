import { describe, expect, it } from 'vitest';
import { DEFAULT_WORK_POLICY } from '@dealflow/types';
import { atLocal, dayState, planDay, rangeDays } from './schedule';

const schedule = { officeStart: '10:00', officeEnd: '19:00', deadline: '19:00', reminders: ['17:30', '18:15', '18:45'], workingDays: [1, 2, 3, 4, 5] };

describe('WorkPulse schedule', () => {
  it('puts the deadline and reminders at the wall-clock time of the person’s zone', () => {
    expect(atLocal('2026-12-09', '19:00', 'Asia/Kolkata').toISOString()).toBe('2026-12-09T13:30:00.000Z');
    expect(atLocal('2026-12-09', '18:45', 'UTC').toISOString()).toBe('2026-12-09T18:45:00.000Z');
    // Across a daylight-saving change (New York, 8 March 2026): 18:00 local is 22:00 UTC after the change.
    expect(atLocal('2026-03-08', '18:00', 'America/New_York').toISOString()).toBe('2026-03-08T22:00:00.000Z');
    const plan = planDay('2026-12-09', 'Asia/Kolkata', schedule, DEFAULT_WORK_POLICY, []);
    expect(plan.working).toBe(true);
    expect(plan.reminders.map((d) => d.toISOString())).toEqual(['2026-12-09T12:00:00.000Z', '2026-12-09T12:45:00.000Z', '2026-12-09T13:15:00.000Z']);
  });

  it('expects nothing on weekends, holidays and exceptions', () => {
    expect(planDay('2026-12-12', 'UTC', schedule, DEFAULT_WORK_POLICY, [])).toMatchObject({ working: false, off: 'WEEKEND' });
    expect(planDay('2026-12-25', 'UTC', schedule, { ...DEFAULT_WORK_POLICY, holidays: [{ date: '2026-12-25', name: 'Christmas' }] }, [])).toMatchObject({ working: false, off: 'HOLIDAY', holiday: 'Christmas' });
    expect(planDay('2026-12-10', 'UTC', schedule, DEFAULT_WORK_POLICY, [{ kind: 'LEAVE', fromDay: '2026-12-09', toDay: '2026-12-11', note: null }])).toMatchObject({ working: false, off: 'LEAVE' });
  });

  it('tells pending, in progress, not submitted, submitted and leave apart', () => {
    const plan = planDay('2026-12-09', 'UTC', schedule, DEFAULT_WORK_POLICY, []);
    const before = new Date('2026-12-09T15:00:00Z');
    const after = new Date('2026-12-09T19:30:00Z');
    expect(dayState(plan, null, before, '2026-12-09', '2026-12-09')).toBe('PENDING');
    expect(dayState(plan, { status: 'DRAFT', started: true }, before, '2026-12-09', '2026-12-09')).toBe('IN_PROGRESS');
    expect(dayState(plan, { status: 'DRAFT', started: true }, after, '2026-12-09', '2026-12-09')).toBe('NOT_SUBMITTED');
    expect(dayState(plan, { status: 'UNDER_REVIEW', started: true }, after, '2026-12-09', '2026-12-09')).toBe('SUBMITTED');
    expect(dayState(plan, { status: 'REVIEWED', started: true }, after, '2026-12-09', '2026-12-09')).toBe('REVIEWED');
    const leave = planDay('2026-12-09', 'UTC', schedule, DEFAULT_WORK_POLICY, [{ kind: 'LEAVE', fromDay: '2026-12-09', toDay: '2026-12-09', note: null }]);
    expect(dayState(leave, null, after, '2026-12-09', '2026-12-09')).toBe('ON_LEAVE');
  });

  it('works out the named ranges', () => {
    expect(rangeDays('THIS_WEEK', '2026-12-09')).toEqual({ from: '2026-12-07', to: '2026-12-13' });
    expect(rangeDays('LAST_WEEK', '2026-12-09')).toEqual({ from: '2026-11-30', to: '2026-12-06' });
    expect(rangeDays('THIS_MONTH', '2026-12-09')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(rangeDays('LAST_MONTH', '2026-12-09')).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(rangeDays('YESTERDAY', '2026-12-01')).toEqual({ from: '2026-11-30', to: '2026-11-30' });
  });
});
