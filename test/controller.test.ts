import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';

import { BoxController, chapterAt, chapterPercent, clampPercent, KEEP_AWAKE_MS, MAX_ALARM_S, VolumeScale } from '../src/controller.ts';
import { UnavailableClient } from '../src/client.ts';
import { volumeCommand } from '../src/topics.ts';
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
  box.apply({ volume: 50, volumeLevel: 7 });
  await box.setVolume(55);
  await box.setPlaying(false);
  assert.deepEqual(
    client.sent.map((s) => [s.boxId, s.command.payload]),
    [
      ['b1', { level: 7 }],
      ['b1', { action: 'pause' }],
    ],
  );
  assert.equal(box.state.volume, 50, 'shown as the step it became');
  assert.equal(box.state.volumeLevel, 7);
  assert.equal(box.state.playing, false);
});

test('switching the sound on brings back the last volume', async () => {
  const client = new FakeClient();
  const box = new BoxController('b1', client);
  box.apply({ volume: 70, volumeLevel: 9 });
  await box.setSound(false);
  await box.setSound(true);
  assert.deepEqual(
    client.sent.map((s) => s.command.payload),
    [{ level: 0 }, { level: 9 }],
  );
});

test('a failed command leaves the state as it was', async () => {
  const client = new FakeClient();
  const box = new BoxController('b1', client);
  box.apply({ volume: 20, volumeLevel: 4 });
  client.fail = true;
  await assert.rejects(box.setVolume(80));
  assert.equal(box.state.volume, 20);
  box.apply({ volume: 30, volumeLevel: 5 });
  assert.equal(box.state.volume, 30, 'nothing failed waits to override the box');
});

test('reported changes reach the listener', () => {
  const seen: unknown[] = [];
  const box = new BoxController('b1', new FakeClient(), (state) => seen.push({ ...state }));
  box.apply({ online: true });
  box.apply({ battery: 15 });
  assert.deepEqual(seen, [{ online: true }, { online: true, battery: 15 }]);
});

test('an offline box plays nothing and keeps the rest it last reported', () => {
  const box = new BoxController('b1', new FakeClient());
  box.apply({ online: true, playing: true, volume: 40, battery: 60 });
  box.apply({ online: false });
  assert.deepEqual(box.state, { online: false, playing: false, volume: 40, battery: 60 });
});

test('a volume set while offline is sent once the box is back', async () => {
  const client = new FakeClient();
  const box = new BoxController('b1', client);
  box.apply({ online: true, volume: 50, volumeLevel: 7 });
  box.apply({ online: false });
  await box.setVolume(20);
  assert.deepEqual(client.sent, []);
  assert.equal(box.state.volume, 21);
  // The box wakes with its own volume: HomeKit keeps the wanted one.
  box.apply({ volume: 50, volumeLevel: 7 });
  assert.equal(box.state.volume, 21);
  box.apply({ online: true });
  await Promise.resolve();
  assert.deepEqual(client.sent, [{ boxId: 'b1', command: { topic: 'toniebox/app-control/volume', payload: { level: 4 } } }]);
  box.apply({ online: false });
  box.apply({ online: true });
  assert.equal(client.sent.length, 1);
});

test('the sleep timer runs as long as set, else the box default', async () => {
  const client = new FakeClient();
  const box = new BoxController('b1', client);
  box.apply({ sleepTimerDefault: 1800 });
  await box.setSleepTimer(true);
  box.sleepTimerSeconds = 3600;
  await box.setSleepTimer(true);
  assert.deepEqual(
    client.sent.map((s) => s.command.payload.duration),
    [1800, 3600],
  );
});

test('percent to step, on the Toniebox 2 scale: small steps at the bottom', () => {
  const scale = new VolumeScale();
  assert.equal(scale.levelFor(100), 12);
  assert.equal(scale.levelFor(30), 5);
  assert.equal(scale.levelFor(20), 4);
  assert.equal(scale.levelFor(5), 1);
  assert.equal(scale.levelFor(0), 0);
  assert.equal(scale.levelFor(150), 12);
  assert.equal(scale.percentOf(4), 21);
});

test('the scale follows what the box reports', () => {
  const box = new BoxController('b1', new FakeClient());
  box.apply({ volume: 57, volumeLevel: 8 });
  assert.equal(box.scale.percentOf(8), 57);
  assert.equal(box.scale.levelFor(58), 8);
});

test('the chapter as how far the story is: 0 % the first, 100 % played to the end', () => {
  assert.equal(chapterPercent(1, 14), 1, 'the first chapter: 1 %, as the Home app shows no light on at 0 %');
  assert.equal(chapterPercent(8, 14), 50);
  assert.equal(chapterPercent(14, 14), 93, 'the last chapter still playing');
  assert.equal(chapterPercent(14, 14, true), 100, 'ended');
  assert.equal(chapterPercent(undefined, undefined, true), 100);
  assert.equal(chapterPercent(1, 1), 1);
  assert.equal(chapterPercent(3, undefined), 1, 'count not known');
  assert.equal(chapterPercent(undefined, 14), 1);
});

test('a percentage points to the nearest chapter, as it is shown', () => {
  assert.equal(chapterAt(100, 14), 14);
  assert.equal(chapterAt(50, 14), 8);
  assert.equal(chapterAt(93, 14), 14);
  assert.equal(chapterAt(1, 14), 1);
  assert.equal(chapterAt(0, 14), 1);
  for (let c = 1; c <= 14; c++) {
    assert.equal(chapterAt(chapterPercent(c, 14), 14), c, `round trip ${c}`);
  }
});

test('setting the chapter light jumps there; the same chapter sends nothing', async () => {
  const client = new FakeClient();
  const box = new BoxController('b1', client);
  await assert.rejects(box.setChapterPercent(50), /not known/);
  box.apply({ chapter: 8, chapters: 14 });
  await box.setChapterPercent(52);
  await box.setChapterPercent(100);
  await box.restart();
  assert.deepEqual(
    client.sent.map((s) => s.command.payload),
    [{ action: 'setPosition', chapter: 13, ms: 0 }, { action: 'restart' }],
  );
  assert.equal(box.state.chapter, 1, 'started over: the first chapter');
});

test("the sleep timer runs for the length set in the tonies app, 30 minutes until known", async () => {
  const client = new FakeClient();
  const box = new BoxController('b1', client);
  await box.setSleepTimer(true);
  box.apply({ sleepTimerDefault: 900 });
  await box.setSleepTimer(true);
  await box.setSleepTimer(false);
  assert.deepEqual(
    client.sent.map((s) => s.command.payload),
    [{ state: 'on', duration: 1800 }, { state: 'on', duration: 900 }, { state: 'off' }],
  );
  assert.equal(box.state.sleepTimer, false);
});

test('the alarm is set for the next alarm time, as the tonies app sets it', async () => {
  const client = new FakeClient();
  const box = new BoxController('b1', client);
  const alarm = { time: '07:00', tone: 'alarmLoop2.opus', volume: 80, morningLight: true };
  await box.setAlarm(true, alarm, new Date(2026, 10, 30, 19, 30));
  assert.deepEqual(client.sent.at(-1)?.command, {
    topic: 'toniebox/app-control/stl',
    payload: { state: 'on', oneTimeAlarm: true, duration: 41_400, alarm: { morningLight: true, tone: 'alarmLoop2.opus', volume: 80 } },
  });
  assert.equal(box.state.alarm, true);
  // The Sleep Timer switch, off while the alarm runs, does not clear it.
  await box.setSleepTimer(false);
  assert.equal(client.sent.length, 1);
  await box.setAlarm(false, alarm);
  assert.deepEqual(client.sent.at(-1)?.command.payload, { state: 'off' });
  assert.equal(box.state.alarm, false);
  await assert.rejects(box.setAlarm(true, undefined));
});

test('a running timer, not said what for, stays as known, else is the sleep timer', () => {
  const box = new BoxController('b1', new FakeClient());
  box.apply({ sleepTimer: false, alarm: true });
  box.apply({ timer: true });
  assert.deepEqual([box.state.alarm, box.state.sleepTimer], [true, false]);
  const other = new BoxController('b2', new FakeClient());
  other.apply({ timer: true });
  assert.equal(other.state.sleepTimer, true);
});

test('an alarm set while the box sleeps is set once it wakes, for its next time then', async () => {
  const client = new FakeClient();
  const box = new BoxController('b1', client);
  // An hour from now: near enough for the box at any time of day the test runs.
  const soon = new Date(Date.now() + 3600_000);
  const time = `${String(soon.getHours()).padStart(2, '0')}:${String(soon.getMinutes()).padStart(2, '0')}`;
  const alarm = { time, tone: null, volume: 100, morningLight: true };
  box.apply({ online: false });
  await box.setAlarm(true, alarm);
  assert.deepEqual(client.sent, []);
  assert.equal(box.state.alarm, true);
  box.apply({ online: true });
  await Promise.resolve();
  assert.equal(client.sent.length, 1);
  const payload = client.sent[0].command.payload as { oneTimeAlarm: boolean; duration: number };
  assert.equal(payload.oneTimeAlarm, true);
  assert.ok(payload.duration > 0 && payload.duration <= 86_400);

  // Set and cleared while asleep: nothing to send.
  box.apply({ online: false });
  await box.setAlarm(false, alarm);
  box.apply({ online: false });
  const quiet = new BoxController('b2', client);
  quiet.apply({ online: false });
  await quiet.setAlarm(true, alarm);
  await quiet.setAlarm(false, alarm);
  quiet.apply({ online: true });
  await Promise.resolve();
  assert.equal(client.sent.filter((s) => s.boxId === 'b2').length, 0);
});

test('an alarm too far ahead for the box waits until it is near enough', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: new Date(2026, 10, 30, 13, 12) });
  const client = new FakeClient();
  const box = new BoxController('b1', client);
  const alarm = { time: '12:30', tone: null, volume: 100, morningLight: true };
  // 13:12 for 12:30 tomorrow: 83 880 s, more than the box takes.
  await box.setAlarm(true, alarm);
  assert.deepEqual(client.sent, []);
  assert.equal(box.state.alarm, true);
  box.apply({ timer: false, sleepTimer: false, alarm: false });
  assert.equal(box.state.alarm, true, 'still waiting, whatever the box says');
  t.mock.timers.tick((83_880 - MAX_ALARM_S + 30) * 1000);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(client.sent.length, 1);
  const payload = client.sent[0].command.payload as { duration: number };
  assert.ok(payload.duration <= MAX_ALARM_S);
  box.close();
});

test('without an account, commands fail and say so once', async () => {
  const said: string[] = [];
  const client = new UnavailableClient((m) => said.push(m));
  await client.connect();
  await assert.rejects(client.send('b1', volumeCommand(3)));
  await assert.rejects(client.send('b1', volumeCommand(4)));
  await client.close();
  assert.equal(said.length, 2, 'once for connecting, once for the commands');
});

// Start over: the chapter light at 0 % at once, not when the box tells its place.
test('starting over puts the chapter light at the start at once', async () => {
  const client = new FakeClient();
  const changes: number[] = [];
  const box = new BoxController('b1', client, () => changes.push(box.state.chapter ?? -1));
  box.apply({ chapter: 9, chapters: 14, ended: true });
  await box.restart();
  assert.equal(box.state.chapter, 1);
  assert.equal(box.state.ended, false);
  assert.equal(chapterPercent(box.state.chapter, box.state.chapters, box.state.ended), 1);
});

test('repeat starts the tonie over once it has played to its end', async () => {
  const client = new FakeClient();
  const box = new BoxController('b1', client);
  box.repeat = true;
  box.apply({ figure: true, chapters: 3, chapter: 3, playing: true, ended: false });
  box.apply({ ended: true, playing: false });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(client.sent.map((s) => s.command.payload), [{ action: 'restart' }]);
  assert.equal(box.state.chapter, 1);
  assert.equal(box.state.ended, false);
});

test('repeat leaves a tonie alone that was at its end before, or with repeat off', async () => {
  const client = new FakeClient();
  const atStart = new BoxController('b1', client);
  atStart.repeat = true;
  atStart.apply({ figure: true, chapters: 3, chapter: 3, ended: true });
  const off = new BoxController('b2', client);
  off.apply({ figure: true, chapters: 3, chapter: 3, playing: true, ended: false });
  off.apply({ ended: true, playing: false });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(client.sent, []);
});

/** A box with repeat on, a tonie of 3 chapters in its last, and a clock to move. */
function repeating(hours: number) {
  const client = new FakeClient();
  const box = new BoxController('b1', client);
  let now = 1_000_000;
  box.now = () => now;
  box.repeat = true;
  box.repeatMs = hours * 3_600_000;
  const advance = (ms: number) => {
    now += ms;
  };
  /** The last chapter played to its end. */
  const end = async () => {
    box.apply({ ended: true, playing: false });
    await new Promise((resolve) => setImmediate(resolve));
  };
  /** Started over: the box plays from chapter 1, as it tells it, through to the last. */
  const playThrough = () => {
    box.apply({ chapter: 1, playing: true, ended: false });
    box.apply({ chapter: 2 });
    box.apply({ chapter: 3 });
  };
  box.apply({ figure: true, contentId: 7, chapters: 3, chapter: 3, playing: true, ended: false });
  return { client, box, advance, end, playThrough };
}

const restarts = (client: FakeClient) => client.sent.filter((s) => (s.command.payload as { action?: string }).action === 'restart').length;

test('repeat stops once its hours have passed since the last interaction', async () => {
  const { client, advance, end, playThrough } = repeating(2);
  advance(3_600_000);
  await end();
  assert.equal(restarts(client), 1, 'within the hours: over again');
  playThrough();
  advance(3_600_000);
  await end();
  assert.equal(restarts(client), 1, 'two hours on: no more');
});

test('an interaction starts repeat\'s hours anew', async () => {
  const { client, box, advance, end, playThrough } = repeating(2);
  advance(90 * 60_000);
  await box.previous();
  box.apply({ chapter: 3, playing: true });
  advance(90 * 60_000);
  await end();
  assert.equal(restarts(client), 1, 'a skip from HomeKit counts');
  playThrough();
  advance(90 * 60_000);
  box.apply({ volumeLevel: 4 });
  box.apply({ volumeLevel: 5 });
  await box.setVolume(30);
  advance(90 * 60_000);
  await end();
  assert.equal(restarts(client), 1, 'the volume does not count, at the box or from HomeKit');
});

test('a chapter skipped at the box is an interaction, one played through is not', async () => {
  const { client, box, advance, end } = repeating(2);
  box.apply({ chapter: 1, chapterLength: 600_000, chapterEndsAt: box.now() + 600_000 });
  advance(600_000);
  box.apply({ chapter: 2, chapterLength: 600_000, chapterEndsAt: box.now() + 600_000 });
  advance(3_600_000);
  box.apply({ chapter: 3 });
  advance(90 * 60_000);
  await end();
  assert.equal(restarts(client), 0, 'played through: hours since the start');
  const skipped = repeating(2);
  skipped.box.apply({ chapter: 1, chapterLength: 600_000, chapterEndsAt: skipped.box.now() + 600_000 });
  skipped.advance(3_600_000 + 60_000);
  skipped.box.apply({ chapter: 2, chapterLength: 600_000, chapterEndsAt: skipped.box.now() + 600_000 });
  skipped.box.apply({ chapter: 3 });
  skipped.advance(90 * 60_000);
  await skipped.end();
  assert.equal(restarts(skipped.client), 1, 'skipped: hours anew');
});

test('the end, told with the first chapter, is no interaction', async () => {
  const { client, box, advance } = repeating(2);
  const endAtFirst = async () => {
    box.apply({ ended: true, playing: false, chapter: 1 });
    await new Promise((resolve) => setImmediate(resolve));
  };
  advance(3_600_000);
  await endAtFirst();
  assert.equal(restarts(client), 1);
  box.apply({ chapter: 1, playing: true, ended: false });
  box.apply({ chapter: 2 });
  box.apply({ chapter: 3 });
  advance(3_600_000);
  await endAtFirst();
  assert.equal(restarts(client), 1, 'two hours since the tonie was put on: no more');
  box.close();
});

test('another tonie starts repeat\'s hours anew', async () => {
  const { client, box, advance, end } = repeating(2);
  advance(3 * 3_600_000);
  box.apply({ contentId: 8, chapter: 3 });
  await end();
  assert.equal(restarts(client), 1);
});

test('repeat pauses the tonie once its hours are up, not at its end', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const client = new FakeClient();
  const box = new BoxController('b1', client);
  box.repeat = true;
  box.repeatMs = 2 * 3_600_000;
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const pauses = () => client.sent.filter((s) => (s.command.payload as { action?: string }).action === 'pause').length;
  box.apply({ figure: true, contentId: 7, chapters: 3, chapter: 3, playing: true, ended: false });
  t.mock.timers.tick(3_600_000);
  box.apply({ ended: true, playing: false });
  await settle();
  box.apply({ chapter: 1, playing: true, ended: false });
  t.mock.timers.tick(3_600_000 - 1000);
  await settle();
  assert.equal(pauses(), 0, 'not yet');
  t.mock.timers.tick(1000);
  await settle();
  assert.equal(pauses(), 1, 'two hours since the tonie was put on');
  assert.equal(box.state.playing, false);
  box.close();
});

test('an interaction after starting over moves the pause on', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const client = new FakeClient();
  const box = new BoxController('b1', client);
  box.repeat = true;
  box.repeatMs = 2 * 3_600_000;
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const pauses = () => client.sent.filter((s) => (s.command.payload as { action?: string }).action === 'pause').length;
  box.apply({ figure: true, contentId: 7, chapters: 3, chapter: 3, playing: true, ended: false });
  t.mock.timers.tick(3_600_000);
  box.apply({ ended: true, playing: false });
  await settle();
  box.apply({ chapter: 1, playing: true, ended: false });
  t.mock.timers.tick(1_800_000);
  await box.next();
  t.mock.timers.tick(1_800_000);
  await settle();
  assert.equal(pauses(), 0, 'next chapter from HomeKit: the hours run anew, no repeat since');
  box.close();
});

/** A client that counts how often a box is kept awake. */
function awakeSetup(mode: 'off' | 'charging' | 'always') {
  const client = new FakeClient();
  let held = 0;
  let fails = false;
  Object.assign(client, {
    keepAwake: async () => {
      held++;
      if (fails) throw new Error('503');
    },
  });
  const box = new BoxController('b1', client);
  box.keepAwake = mode;
  /** How often while `act` and then `times` rounds pass. */
  const count = (t: TestContext, act: () => void, times: number) => {
    held = 0;
    act();
    t.mock.timers.tick(KEEP_AWAKE_MS * times);
    return held;
  };
  return { box, client, count, fail: (on: boolean) => (fails = on) };
}

test('keep awake, always: while online and playing nothing, not with the battery low', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const { box, client, count } = awakeSetup('always');
  assert.equal(count(t, () => box.apply({ online: true, playing: true, battery: 50 }), 3), 0, 'playing');
  assert.equal(count(t, () => box.apply({ playing: false }), 2), 2, 'just stopped: not at once');
  assert.equal(count(t, () => box.apply({ battery: 9, charging: false }), 2), 0, 'battery low');
  assert.equal(count(t, () => box.apply({ charging: true }), 1), 2, 'on its charger: at once too');
  assert.equal(count(t, () => box.apply({ online: false }), 2), 0, 'asleep');
  assert.equal(count(t, () => box.apply({ online: true }), 1), 2, 'woken');
  assert.equal(count(t, () => box.close(), 2), 0);
  assert.equal(client.sent.length, 0, 'no command: nothing starts to play');
});

test('keep awake, only while charging', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const { box, count } = awakeSetup('charging');
  assert.equal(count(t, () => box.apply({ online: true, playing: false }), 2), 0, 'charging or not is not told yet');
  assert.equal(count(t, () => box.apply({ battery: 80, charging: false }), 2), 0, 'on its battery');
  assert.equal(count(t, () => box.apply({ charging: true }), 2), 3, 'plugged in: at once, then every round');
  assert.equal(count(t, () => box.apply({ charging: false }), 2), 0, 'unplugged');
  box.close();
});

test('keep awake off: left alone, on its charger too', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const { box, count } = awakeSetup('off');
  assert.equal(count(t, () => box.apply({ online: true, playing: false, charging: true }), 3), 0);
  box.close();
});

test('keep awake: a failure is said once, until it works again', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const { box, count, fail } = awakeSetup('always');
  const warnings: string[] = [];
  box.warn = (m) => warnings.push(m);
  const round = async () => {
    count(t, () => {}, 1);
    await new Promise((r) => setImmediate(r));
  };
  fail(true);
  box.apply({ online: true, playing: false });
  await round();
  await round();
  assert.deepEqual(warnings, ['Could not keep the box awake: 503']);
  fail(false);
  await round();
  fail(true);
  await round();
  assert.equal(warnings.length, 2);
  box.close();
});

test('how long the box has played nothing, from when it stopped', () => {
  let now = 1_000_000;
  const box = new BoxController('b1', new FakeClient());
  box.now = () => now;
  box.apply({ online: true, playing: true });
  assert.equal(box.idleFor(), undefined);
  box.apply({ playing: false });
  now += 300_000;
  box.apply({ playing: false });
  assert.equal(box.idleFor(), 300_000);
  box.apply({ online: false });
  now += 9_000_000;
  box.apply({ online: true });
  assert.equal(box.idleFor(), 0, 'woken: from then');
  box.close();
});
