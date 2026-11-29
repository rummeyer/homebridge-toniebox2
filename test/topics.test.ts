import assert from 'node:assert/strict';
import { test } from 'node:test';

import { boxSubscription, boxTopic, parseTopic, playbackCommand, sleepTimerCommand, volumeCommand } from '../src/topics.ts';

test('commands use the topics and payloads of the app', () => {
  assert.deepEqual(volumeCommand(40), { topic: 'toniebox/app-control/volume', payload: { level: 40 } });
  assert.deepEqual(playbackCommand('pause'), { topic: 'toniebox/app-control/playback', payload: { action: 'pause' } });
});

test('the box ID goes after the first segment, normalized', () => {
  assert.equal(boxTopic('6C:1D:EB:00:11:22', 'toniebox/volume/state'), 'external/toniebox/6C1DEB001122/volume/state');
  assert.equal(boxTopic('6C1DEB001122', 'toniebox/app-control/volume'), 'external/toniebox/6C1DEB001122/app-control/volume');
  assert.throws(() => boxTopic('a', 'toniebox'));
});

test('a topic from the wire splits into box ID and topic', () => {
  assert.deepEqual(parseTopic('external/toniebox/6C1DEB001122/playback/state'), {
    boxId: '6C1DEB001122',
    topic: 'toniebox/playback/state',
  });
  assert.deepEqual(parseTopic('toniebox/6C1DEB001122/playback/state'), {
    boxId: '6C1DEB001122',
    topic: 'toniebox/playback/state',
  });
  assert.equal(parseTopic('toniebox/volume'), undefined, 'too short');
  assert.equal(parseTopic('setup/status/x'), undefined, 'not a box topic');
});

test('box topics round-trip', () => {
  const wire = boxTopic('AA-BB-CC-DD-EE-FF', 'toniebox/metrics/battery');
  assert.deepEqual(parseTopic(wire), { boxId: 'AABBCCDDEEFF', topic: 'toniebox/metrics/battery' });
});

test('one subscription covers everything a box publishes', () => {
  assert.equal(boxSubscription('6C:1D:EB:00:11:22'), 'external/toniebox/6C1DEB001122/#');
});

test('the sleep timer as the app starts and stops it', () => {
  assert.deepEqual(sleepTimerCommand(1800), { topic: 'toniebox/app-control/stl', payload: { state: 'on', duration: 1800 } });
  assert.deepEqual(sleepTimerCommand(undefined), { topic: 'toniebox/app-control/stl', payload: { state: 'off' } });
});
