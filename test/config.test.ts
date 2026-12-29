import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseConfig, secondsUntil, settingsPatch } from '../src/config.ts';

const ALL = { chapterLight: true, skipButtons: true, restartButton: true, repeatSwitch: true, sleepTimer: true, alarmSwitch: true, onlineSensor: true, batterySensor: true };

test('account and every control by default; boxes from an older config are ignored', () => {
  assert.deepEqual(parseConfig({ username: ' a@example.com ', password: 'p', boxes: [{ id: 'x' }] }), {
    username: 'a@example.com',
    password: 'p',
    ...ALL,
    settings: {},
    keepAwake: 'off',
    rememberChapter: false,
    audioReceiver: false,
    repeatHours: 3,
  });
});

test('controls switched off stay off, only by false', () => {
  assert.deepEqual(parseConfig({ skipButtons: false, onlineSensor: false, sleepTimer: 'no' }), {
    username: '',
    password: '',
    ...ALL,
    skipButtons: false,
    onlineSensor: false,
    settings: {},
    keepAwake: 'off',
    rememberChapter: false,
    audioReceiver: false,
    repeatHours: 3,
  });
});

test('box settings: whole percentages, empty ones left out', () => {
  const config = parseConfig({ maxVolume: 80, lightringBrightness: '5', bedtimeMaxVolume: 140.4, maxHeadphoneVolume: '', bedtimeLightringBrightness: 'x' });
  assert.deepEqual(config.settings, { maxVolume: 80, lightringBrightness: 5, bedtimeMaxVolume: 100 });
});

test('the sleep timer length is one the app offers', () => {
  assert.equal(parseConfig({ sleepTimerMinutes: 45 }).sleepTimerMinutes, 45);
  assert.equal(parseConfig({ sleepTimerMinutes: 20 }).sleepTimerMinutes, undefined);
  assert.equal(parseConfig({}).sleepTimerMinutes, undefined);
});

test('only the settings that differ are changed', () => {
  const record = { maxVolume: 100, maxHeadphoneVolume: 100, lightringBrightness: 5, bedtimeMaxVolume: 25 };
  assert.deepEqual(settingsPatch(record, { maxVolume: 80, lightringBrightness: 5 }), { maxVolume: 80 });
  assert.deepEqual(settingsPatch(record, {}), {});
});

test('the alarm: a time, and the app defaults for the rest', () => {
  assert.equal(parseConfig({}).alarm, undefined);
  assert.equal(parseConfig({ alarmTime: '25:00' }).alarm, undefined);
  assert.deepEqual(parseConfig({ alarmTime: '7:05' }).alarm, { time: '07:05', tone: 'alarmLoop1.opus', volume: 100, morningLight: true });
  assert.deepEqual(parseConfig({ alarmTime: '06:30', alarmTone: '', alarmVolume: 40, alarmLight: false }).alarm, {
    time: '06:30',
    tone: null,
    volume: 40,
    morningLight: false,
  });
});

test('seconds until the next alarm time: today if to come, else tomorrow', () => {
  assert.equal(secondsUntil('07:00', new Date(2026, 10, 30, 6, 0)), 3600);
  assert.equal(secondsUntil('07:00', new Date(2026, 10, 30, 7, 0)), 86_400);
  assert.equal(secondsUntil('07:00', new Date(2026, 10, 30, 19, 30)), 41_400);
});

test('a setting the settings page unset is null: as if left out', () => {
  const config = parseConfig({ lightringBrightness: null, sleepTimerMinutes: null, alarmTime: null });
  assert.deepEqual(config.settings, {});
  assert.equal(config.sleepTimerMinutes, undefined);
  assert.equal(config.alarm, undefined);
});

test('repeat hours are 1 to 5, else 3', () => {
  assert.equal(parseConfig({}).repeatHours, 3);
  assert.equal(parseConfig({ repeatHours: 5 }).repeatHours, 5);
  assert.equal(parseConfig({ repeatHours: '2' }).repeatHours, 2);
  assert.equal(parseConfig({ repeatHours: 1 }).repeatHours, 1);
  assert.equal(parseConfig({ repeatHours: 0 }).repeatHours, 3);
  assert.equal(parseConfig({ repeatHours: 8 }).repeatHours, 3);
});

test('remember last chapter is off unless set', () => {
  assert.equal(parseConfig({}).rememberChapter, false);
  assert.equal(parseConfig({ rememberChapter: 'yes' }).rememberChapter, false);
  assert.equal(parseConfig({ rememberChapter: true }).rememberChapter, true);
});

test('keep awake: off, only while charging or always', () => {
  assert.equal(parseConfig({ keepAwake: true }).keepAwake, 'off');
  assert.equal(parseConfig({ keepAwake: 'charging' }).keepAwake, 'charging');
  assert.equal(parseConfig({ keepAwake: 'always' }).keepAwake, 'always');
});

test('the audio receiver only if asked for', () => {
  assert.equal(parseConfig({}).audioReceiver, false);
  assert.equal(parseConfig({ audioReceiver: 'yes' }).audioReceiver, false);
  assert.equal(parseConfig({ audioReceiver: true }).audioReceiver, true);
});
