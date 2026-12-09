import type { INestApplication } from '@nestjs/common';
import { DEFAULT_NOTIFICATION_PREFERENCES, DEFAULT_SOUND_CHOICES } from '@dealflow/types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { api, registerUser, startApp, type TestUser } from './helpers';

/*
 * Sound effects (ADR 0143): each person keeps a sound and a volume for every kind of event and a switch for sounds on
 * their own finished actions. Partial saves merge, older apps that do not send them keep them, bad values are refused.
 */
describe('sound effect preferences', () => {
  let app: INestApplication;
  let person: TestUser;
  let other: TestUser;

  beforeAll(async () => {
    app = await startApp();
    person = await registerUser(app, 'Sound Research');
    other = await registerUser(app, 'Quiet Research');
  });
  afterAll(async () => {
    await app.close();
  });

  it('starts with a different default sound for each kind of event, and own-action sounds on', async () => {
    const prefs = (await api(person).get('/notifications/preferences').expect(200)).body;
    expect(prefs.soundChoices).toEqual(DEFAULT_SOUND_CHOICES);
    expect(prefs.soundChoices.message).toEqual({ sound: 'pop', volume: 100 });
    expect(prefs.soundChoices.booking).toEqual({ sound: 'knock', volume: 100 });
    expect(prefs.soundChoices.completion).toEqual({ sound: 'tick', volume: 100 });
    expect(prefs.ownActionSounds).toBe(true);
  });

  it('saves one event’s choice without losing the others, and keeps them when an older app saves', async () => {
    const start = (await api(person).get('/notifications/preferences').expect(200)).body;
    const { soundChoices: _all, ...rest } = start;
    const saved = (await api(person).put('/notifications/preferences', { ...rest, soundChoices: { booking: { sound: 'bell', volume: 60 } }, ownActionSounds: false }).expect(200)).body;
    expect(saved.soundChoices.booking).toEqual({ sound: 'bell', volume: 60 });
    expect(saved.soundChoices.message).toEqual(DEFAULT_SOUND_CHOICES.message);
    expect(saved.ownActionSounds).toBe(false);

    await api(person).put('/notifications/preferences', { ...rest, ownActionSounds: false, soundChoices: { message: { sound: 'none', volume: 100 } } }).expect(200);
    // The phone app (before sound effects) sends only the older fields.
    const older = (await api(person).put('/notifications/preferences', { sound: true, volume: 55, mutedSound: [], desktop: false }).expect(200)).body;
    expect(older.volume).toBe(55);
    expect(older.soundChoices.booking).toEqual({ sound: 'bell', volume: 60 });
    expect(older.soundChoices.message).toEqual({ sound: 'none', volume: 100 });
    expect(older.ownActionSounds).toBe(false);
  });

  it('refuses unknown events, unknown sounds and volumes out of range', async () => {
    const base = { sound: true, volume: 40, mutedSound: [], desktop: false };
    await api(person).put('/notifications/preferences', { ...base, soundChoices: { party: { sound: 'pop', volume: 50 } } }).expect(400);
    await api(person).put('/notifications/preferences', { ...base, soundChoices: { message: { sound: 'trumpet', volume: 50 } } }).expect(400);
    await api(person).put('/notifications/preferences', { ...base, soundChoices: { message: { sound: 'pop', volume: 101 } } }).expect(400);
    await api(person).put('/notifications/preferences', { ...base, ownActionSounds: 'yes' }).expect(400);
    expect((await api(person).get('/notifications/preferences').expect(200)).body.soundChoices.booking).toEqual({ sound: 'bell', volume: 60 });
  });

  it('keeps each person’s choices to themselves', async () => {
    const prefs = (await api(other).get('/notifications/preferences').expect(200)).body;
    expect(prefs).toEqual(DEFAULT_NOTIFICATION_PREFERENCES);
  });
});
