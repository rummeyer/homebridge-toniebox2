import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { CONTROLS } from '../src/config.ts';
import { PLATFORM_NAME, PLUGIN_NAME } from '../src/settings.ts';

test('names match package.json and the config schema', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const schema = JSON.parse(readFileSync(new URL('../config.schema.json', import.meta.url), 'utf8'));
  assert.equal(pkg.name, PLUGIN_NAME);
  assert.equal(schema.pluginAlias, PLATFORM_NAME);
  assert.equal(schema.pluginType, 'platform');
});

test('every optional control is in the settings form, on by default', () => {
  const schema = JSON.parse(readFileSync(new URL('../config.schema.json', import.meta.url), 'utf8'));
  for (const key of CONTROLS) {
    assert.equal(schema.schema.properties[key]?.default, true, key);
  }
  assert.deepEqual(schema.layout.at(-1).items, [...CONTROLS]);
});
