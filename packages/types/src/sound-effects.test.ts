import { describe, expect, it } from 'vitest';
import { DEFAULT_NOTIFICATION_PREFERENCES, notificationPreferencesSchema } from './notification-center';
import {
  completeSoundChoices,
  DEFAULT_SOUND_CHOICES,
  loudestSoundEvent,
  OWN_ACTION_SOUNDS,
  ownActionSoundOf,
  SOUND_EFFECTS,
  SOUND_EVENT_INFO,
  SOUND_EVENTS,
  soundEventOf,
  soundLevel,
} from './sound-effects';

describe('sound effects library', () => {
  it('gives every kind of event its own default sound', () => {
    const defaults = SOUND_EVENTS.map((e) => SOUND_EVENT_INFO[e].sound);
    expect(new Set(defaults).size).toBe(SOUND_EVENTS.length);
    for (const s of defaults) expect(SOUND_EFFECTS).toContain(s);
  });

  it('includes every sound the phone app has, so a phone choice always plays in the browser too', async () => {
    const { MOBILE_SOUNDS } = await import('./mobile-config');
    for (const s of MOBILE_SOUNDS.filter((x) => x !== 'none')) expect(SOUND_EFFECTS).toContain(s);
  });
});

describe('soundEventOf', () => {
  it.each([
    // Client Workspace (chat, comments, meetings, calendar blocks)
    ['client_workspace.message', 'message'],
    ['client_workspace.comment', 'message'],
    ['client_workspace.meeting', 'booking'],
    ['client_workspace.busy_marked', 'booking'],
    ['calendar.busy.changed', 'booking'],
    ['meeting.scheduled', 'booking'],
    ['client_workspace.access_request', 'approval'],
    // Tasks and follow-ups
    ['task.assigned', 'task'],
    ['followup.assigned', 'task'],
    ['company.assigned', 'task'],
    ['rfq.assigned', 'task'],
    ['task.completed', 'completion'],
    ['task.half_completed', 'completion'],
    ['task.not_completed', 'warning'],
    ['task.blocked', 'warning'],
    ['task.overdue', 'warning'],
    ['followup.overdue', 'warning'],
    ['task.due_soon', 'reminder'],
    ['followup.reminder', 'reminder'],
    ['followup.daily', 'reminder'],
    ['rfq.deadline', 'reminder'],
    ['task.commented', 'message'],
    // Wins and losses
    ['deal.won', 'success'],
    ['quote.paid', 'success'],
    ['recognition.awarded', 'success'],
    ['gamification.badge_awarded', 'success'],
    ['learning.passed', 'success'],
    ['deal.lost', 'rejection'],
    ['approval.rejected', 'rejection'],
    ['approval.approved', 'approval'],
    ['approval.requested', 'approval'],
    ['approval.expired', 'warning'],
    // Campaigns (email campaigns) and sequences
    ['campaign.launched', 'campaign'],
    ['campaign.batch_done', 'campaign'],
    ['campaign.completed', 'campaign'],
    ['campaign.replied', 'message'],
    ['campaign.email_failed', 'warning'],
    ['sequence.paused', 'campaign'],
    // WorkPulse
    ['workpulse.submitted', 'work_status'],
    ['workpulse.reviewed', 'work_status'],
    ['workpulse.reminder', 'reminder'],
    ['workpulse.missed', 'warning'],
    ['workpulse.report_replied', 'message'],
    // Messages
    ['sms.received', 'message'],
    ['whatsapp.received', 'message'],
    ['portal.message', 'message'],
    ['support.reply', 'message'],
    ['inbox.assigned', 'message'],
    // Attendance and announcements
    ['team.status.checked_in', 'attendance'],
    ['team.status', 'attendance'],
    ['announcement.posted', 'announcement'],
    // Warnings from keywords
    ['billing.payment_failed', 'warning'],
    ['escalation.opened', 'warning'],
    ['customer.churn_risk', 'warning'],
    ['signin.unusual', 'warning'],
    ['sampbidx.transfer_failed', 'warning'],
    // Anything else
    ['workspace.created', 'general'],
    ['something.new', 'general'],
  ] as const)('%s sounds like %s', (type, event) => {
    expect(soundEventOf(type)).toBe(event);
  });

  it('ignores letter case', () => {
    expect(soundEventOf('Deal.Won')).toBe('success');
  });
});

describe('loudestSoundEvent', () => {
  it('picks the most important of several events, and nothing from none', () => {
    expect(loudestSoundEvent(['general', 'completion', 'warning', 'message'])).toBe('warning');
    expect(loudestSoundEvent(['attendance', 'message'])).toBe('message');
    expect(loudestSoundEvent([])).toBeNull();
  });
});

describe('ownActionSoundOf', () => {
  const id = '9b1e3c1e-1111-4a4a-8888-123456789abc';
  it.each([
    ['PATCH', `/tasks/${id}`, { status: 'DONE' }, 'completion'],
    ['PATCH', `/tasks/${id}`, { status: 'OPEN' }, null],
    ['PATCH', `/tasks/${id}`, { title: 'x' }, null],
    ['PATCH', `/assigned-tasks/${id}`, { status: 'DONE' }, 'completion'],
    ['POST', `/follow-ups/${id}/complete`, undefined, 'completion'],
    ['POST', `/companies/${id}/won`, undefined, 'success'],
    ['POST', `/team-approvals/${id}/decision`, { decision: 'approve' }, 'approval'],
    ['POST', `/team-approvals/${id}/decision`, { decision: 'reject' }, 'rejection'],
    ['POST', '/client-workspace-admin/calendar/blocks', {}, 'booking'],
    ['POST', `/workpulse/reports/${id}/submit`, {}, 'work_status'],
    ['POST', `/email-campaigns/${id}/launch`, {}, 'campaign'],
    ['POST', '/availability/check-in', {}, 'attendance'],
    ['post', '/announcements?x=1', {}, 'announcement'],
    // Not a finished action, or not this route.
    ['GET', `/tasks/${id}`, undefined, null],
    ['POST', '/tasks', { status: 'DONE' }, null],
    ['POST', `/follow-ups/${id}/complete/extra`, undefined, null],
    ['PUT', '/notifications/preferences', {}, null],
  ] as const)('%s %s %j -> %s', (method, path, body, event) => {
    expect(ownActionSoundOf(method, path, body)).toBe(event);
  });

  it('describes every own action for the settings screen', () => {
    for (const a of OWN_ACTION_SOUNDS) expect(a.what).toMatch(/^You /);
  });
});

describe('sound choices', () => {
  it('fills in missing events and drops what is not valid', () => {
    const c = completeSoundChoices({ message: { sound: 'bell', volume: 50 }, booking: { sound: 'trumpet', volume: 50 }, nope: { sound: 'pop', volume: 1 } });
    expect(c.message).toEqual({ sound: 'bell', volume: 50 });
    expect(c.booking).toEqual(DEFAULT_SOUND_CHOICES.booking);
    expect(Object.keys(c).sort()).toEqual([...SOUND_EVENTS].sort());
    expect(completeSoundChoices(null)).toEqual(DEFAULT_SOUND_CHOICES);
  });

  it('plays at the main volume times the event volume, silent for none', () => {
    expect(soundLevel(40, { sound: 'pop', volume: 100 })).toBeCloseTo(0.4);
    expect(soundLevel(50, { sound: 'pop', volume: 50 })).toBeCloseTo(0.25);
    expect(soundLevel(100, { sound: 'none', volume: 100 })).toBe(0);
  });

  it('accepts preferences with and without sound choices (older apps send none)', () => {
    const { soundChoices: _s, ownActionSounds: _o, ...older } = DEFAULT_NOTIFICATION_PREFERENCES;
    expect(notificationPreferencesSchema.safeParse(older).success).toBe(true);
    expect(notificationPreferencesSchema.safeParse({ ...older, soundChoices: { message: { sound: 'knock', volume: 70 } }, ownActionSounds: false }).success).toBe(true);
    expect(notificationPreferencesSchema.safeParse({ ...older, soundChoices: { message: { sound: 'knock', volume: 170 } } }).success).toBe(false);
    expect(notificationPreferencesSchema.safeParse({ ...older, soundChoices: { party: { sound: 'knock', volume: 70 } } }).success).toBe(false);
    expect(notificationPreferencesSchema.safeParse(DEFAULT_NOTIFICATION_PREFERENCES).success).toBe(true);
  });
});
