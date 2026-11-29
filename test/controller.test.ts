import assert from 'node:assert/strict';
import { test } from 'node:test';

import { BoxController, clampPercent } from '../src/controller.ts';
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
  await box.setVolume(55);
  await box.setPlaying(false);
  assert.deepEqual(
    client.sent.map((s) => [s.boxId, s.command.payload]),
    [
      ['b1', { level: 55 }],
      ['b1', { action: 'pause' }],
    ],
  );
  assert.equal(box.state.volume, 55);
  assert.equal(box.state.playing, false);
});

test('switching the sound on brings back the last volume', async () => {
  const client = new FakeClient();
  const box = new BoxController('b1', client);
  box.apply({ volume: 70 });
  await box.setSound(false);
  await box.setSound(true);
  assert.deepEqual(
    client.sent.map((s) => s.command.payload),
    [{ level: 0 }, { level: 70 }],
  );
});

test('a failed command leaves the state as it was', async () => {
  const client = new FakeClient();
  const box = new BoxController('b1', client);
  box.apply({ volume: 20 });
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
