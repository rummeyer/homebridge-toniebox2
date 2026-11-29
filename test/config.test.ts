import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseConfig } from '../src/config.ts';

test('boxes without an ID or with a duplicate ID are left out', () => {
  const warnings: string[] = [];
  const config = parseConfig(
    {
      boxes: [
        { name: 'Kinderzimmer', id: ' 6C:1D:EB:00:11:22 ' },
        { name: 'Ohne' },
        { name: 'Doppelt', id: '6c1deb001122' },
        { id: 'b' },
      ],
    },
    (m) => warnings.push(m),
  );
  assert.deepEqual(config.boxes, [
    { name: 'Kinderzimmer', id: '6c1deb001122' },
    { name: 'Toniebox', id: 'b' },
  ]);
  assert.equal(warnings.length, 2);
  assert.equal(config.skipButtons, true);
});

test('skip buttons can be switched off; no boxes is fine', () => {
  const config = parseConfig({ skipButtons: false }, () => {});
  assert.deepEqual(config, { username: '', password: '', boxes: [], skipButtons: false });
});
