import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseConfig } from '../src/config.ts';

test('account and skip buttons; boxes from an older config are ignored', () => {
  assert.deepEqual(parseConfig({ username: ' a@example.com ', password: 'p', boxes: [{ id: 'x' }] }), {
    username: 'a@example.com',
    password: 'p',
    skipButtons: true,
  });
  assert.deepEqual(parseConfig({ skipButtons: false }), { username: '', password: '', skipButtons: false });
});
