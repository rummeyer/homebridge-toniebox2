import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { BOX_SETTINGS, CONTROLS, SLEEP_TIMER_MINUTES } from '../src/config.ts';
import { PLATFORM_NAME, PLUGIN_NAME } from '../src/settings.ts';
import { ALARM_TONES } from '../src/topics.ts';

test('names match package.json and the config schema', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const schema = JSON.parse(readFileSync(new URL('../config.schema.json', import.meta.url), 'utf8'));
  assert.equal(pkg.name, PLUGIN_NAME);
  assert.equal(schema.pluginAlias, PLATFORM_NAME);
  assert.equal(schema.pluginType, 'platform');
});

test('every optional control is in the schema, on by default', () => {
  const schema = JSON.parse(readFileSync(new URL('../config.schema.json', import.meta.url), 'utf8'));
  for (const key of CONTROLS) {
    assert.equal(schema.schema.properties[key]?.default, true, key);
  }
});

test('the settings page knows every control and box setting', () => {
  const page = readFileSync(new URL('../homebridge-ui/public/index.html', import.meta.url), 'utf8');
  const keys = [...page.matchAll(/\{ key: '(\w+)'/g)].map((m) => m[1]);
  assert.deepEqual(keys.filter((k) => (CONTROLS as readonly string[]).includes(k)), [...CONTROLS]);
  assert.deepEqual(keys.filter((k) => (BOX_SETTINGS as readonly string[]).includes(k)), [...BOX_SETTINGS]);
  assert.equal(keys.length, CONTROLS.length + BOX_SETTINGS.length);
  assert.match(page, new RegExp(`MINUTES = \\[${SLEEP_TIMER_MINUTES.join(', ')}\\]`));
});

test('the settings page and the schema offer the alarm tones, by file and English name', () => {
  const page = readFileSync(new URL('../homebridge-ui/public/index.html', import.meta.url), 'utf8');
  const schema = JSON.parse(readFileSync(new URL('../config.schema.json', import.meta.url), 'utf8'));
  const offered = schema.schema.properties.alarmTone.oneOf.map((o: { enum: string[] }) => o.enum[0]).filter(Boolean);
  assert.deepEqual(offered, ALARM_TONES.map((t) => t.file));
  for (const tone of ALARM_TONES) {
    assert.ok(page.includes(`['${tone.file}', '${tone.name} (${tone.app})']`), tone.file);
  }
});

test('the settings page never deletes a setting: Homebridge would keep it', () => {
  const page = readFileSync(new URL('../homebridge-ui/public/index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(page, /delete config/);
});

test('the schema passes the Homebridge verification checks', () => {
  const schema = JSON.parse(readFileSync(new URL('../config.schema.json', import.meta.url), 'utf8'));
  assert.equal(schema.schema.type, 'object');
  assert.ok(schema.schema.properties.name, 'a name property');
  assert.deepEqual(schema.schema.required, ['username', 'password']);
  const booleanRequired = JSON.stringify(schema).match(/"required":\s*(true|false)/);
  assert.equal(booleanRequired, null, '"required" only as a list at the object level');
});
