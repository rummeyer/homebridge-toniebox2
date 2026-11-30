import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseConfig } from '../src/config.ts';

const ALL = { chapterLight: true, skipButtons: true, restartButton: true, sleepTimer: true, onlineSensor: true };

test('account and every control by default; boxes from an older config are ignored', () => {
  assert.deepEqual(parseConfig({ username: ' a@example.com ', password: 'p', boxes: [{ id: 'x' }] }), {
    username: 'a@example.com',
    password: 'p',
    ...ALL,
  });
});

test('controls switched off stay off, only by false', () => {
  assert.deepEqual(parseConfig({ skipButtons: false, onlineSensor: false, sleepTimer: 'no' }), {
    username: '',
    password: '',
    ...ALL,
    skipButtons: false,
    onlineSensor: false,
  });
});
