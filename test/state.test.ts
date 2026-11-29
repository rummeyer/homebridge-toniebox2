import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseState } from '../src/state.ts';

test('volume under the usual names, clamped', () => {
  assert.deepEqual(parseState('toniebox/volume/state', '{"level":40}'), { volume: 40 });
  assert.deepEqual(parseState('toniebox/volume/state', '{"volume":"120"}'), { volume: 100 });
  assert.deepEqual(parseState('toniebox/volume/state', '35'), { volume: 35 });
});

test('playback as a flag or a word', () => {
  assert.deepEqual(parseState('toniebox/playback/state', '{"playing":true}'), { playing: true });
  assert.deepEqual(parseState('toniebox/playback/state', '{"state":"PAUSED"}'), { playing: false });
  assert.deepEqual(parseState('toniebox/playback/state', '{"state":"playing"}'), { playing: true });
});

test('online is "connected", as the app checks it', () => {
  assert.deepEqual(parseState('toniebox/online-state', '{"state":"connected"}'), { online: true });
  assert.deepEqual(parseState('toniebox/online-state', '{"state":"disconnected"}'), { online: false });
});

test('battery with or without charging', () => {
  assert.deepEqual(parseState('toniebox/metrics/battery', '{"level":87,"charging":true}'), { battery: 87, charging: true });
  assert.deepEqual(parseState('toniebox/metrics/battery', '{"percent":12}'), { battery: 12 });
});

test('an unknown message says nothing', () => {
  assert.equal(parseState('toniebox/volume/state', '{"foo":1}'), undefined);
  assert.equal(parseState('toniebox/fresh-tonies', '{"tonie":"x"}'), undefined);
  assert.equal(parseState('toniebox/volume/state', ''), undefined);
});
