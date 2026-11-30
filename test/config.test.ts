import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseConfig, settingsPatch } from '../src/config.ts';

const ALL = { chapterLight: true, skipButtons: true, restartButton: true, sleepTimer: true, onlineSensor: true };

test('account and every control by default; boxes from an older config are ignored', () => {
  assert.deepEqual(parseConfig({ username: ' a@example.com ', password: 'p', boxes: [{ id: 'x' }] }), {
    username: 'a@example.com',
    password: 'p',
    ...ALL,
    settings: {},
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
