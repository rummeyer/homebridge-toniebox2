import assert from 'node:assert/strict';
import { test } from 'node:test';

import { boxTopic, parseTopic, playbackCommand, volumeCommand } from '../src/topics.ts';

test('commands use the topics and payloads of the app', () => {
  assert.deepEqual(volumeCommand(40), { topic: 'toniebox/app-control/volume', payload: { level: 40 } });
  assert.deepEqual(playbackCommand('pause'), { topic: 'toniebox/app-control/playback', payload: { action: 'pause' } });
});

test('a topic gets the box prefix, with one slash between', () => {
  assert.equal(boxTopic('abc', 'toniebox/volume/state'), 'abc/toniebox/volume/state');
  assert.equal(boxTopic('abc/', 'toniebox/volume/state'), 'abc/toniebox/volume/state');
});

test('a received topic splits into prefix and topic', () => {
  assert.deepEqual(parseTopic('h1/box9/toniebox/playback/state'), { prefix: 'h1/box9', topic: 'toniebox/playback/state' });
  assert.equal(parseTopic('toniebox/playback/state'), undefined, 'no prefix');
  assert.equal(parseTopic('h1/other/thing'), undefined);
});
