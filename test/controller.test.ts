import assert from 'node:assert/strict';
import { test } from 'node:test';

import { BoxController, clampPercent, levelFor } from '../src/controller.ts';
import { FakeClient } from './fake-client.ts';

test('percentages are clamped and rounded', () => {
  assert.equal(clampPercent(-5), 0);
  assert.equal(clampPercent(42.6), 43);
  assert.equal(clampPercent(250), 100);
  assert.equal(clampPercent(Number.NaN), 0);
});

test('volume and playback go to the box and into the state', async () => {
  const client = new FakeClient();
  const box = new BoxController('b1', client);
  box.apply({ volume: 50, volumeLevel: 10 });
  await box.setVolume(55);
  await box.setPlaying(false);
  assert.deepEqual(
    client.sent.map((s) => [s.boxId, s.command.payload]),
    [
      ['b1', { level: 11 }],
      ['b1', { action: 'pause' }],
    ],
  );
  assert.equal(box.state.volume, 55);
  assert.equal(box.state.volumeLevel, 11);
  assert.equal(box.state.playing, false);
});

test('switching the sound on brings back the last volume', async () => {
  const client = new FakeClient();
  const box = new BoxController('b1', client);
  box.apply({ volume: 70, volumeLevel: 14 });
  await box.setSound(false);
  await box.setSound(true);
  assert.deepEqual(
    client.sent.map((s) => s.command.payload),
    [{ level: 0 }, { level: 14 }],
  );
});

test('a failed command leaves the state as it was', async () => {
  const client = new FakeClient();
  const box = new BoxController('b1', client);
  box.apply({ volume: 20, volumeLevel: 4 });
  client.fail = true;
  await assert.rejects(box.setVolume(80));
  assert.equal(box.state.volume, 20);
});

test('reported changes reach the listener', () => {
  const seen: unknown[] = [];
  const box = new BoxController('b1', new FakeClient(), (state) => seen.push({ ...state }));
  box.apply({ online: true });
  box.apply({ battery: 15 });
  assert.deepEqual(seen, [{ online: true }, { online: true, battery: 15 }]);
});

test('percent to step, on the scale the box reports', () => {
  assert.equal(levelFor(100, 20), 20);
  assert.equal(levelFor(5, 20), 1);
  assert.equal(levelFor(0, 20), 0);
  assert.equal(levelFor(150, 16), 16);
});

test('the scale is learned from the box, from its highest step seen', () => {
  const box = new BoxController('b1', new FakeClient());
  assert.equal(box.maxLevel, 20);
  box.apply({ volume: 6, volumeLevel: 1 });
  assert.equal(box.maxLevel, 17);
  box.apply({ volume: 50, volumeLevel: 8 });
  assert.equal(box.maxLevel, 16);
  box.apply({ volume: 6, volumeLevel: 1 });
  assert.equal(box.maxLevel, 16, 'a lower step does not overwrite');
});
