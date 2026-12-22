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

test('the formats the box sends', () => {
  assert.deepEqual(parseState('toniebox/volume/state', '{"level":1,"hardwarePercentage":5}'), { volume: 5, volumeLevel: 1 });
  assert.deepEqual(
    parseState(
      'toniebox/playback/state',
      '{"tonie":"8CC0","paused":false,"blocked":false,"ended":false,"contentVersion":1673445177,"chapter":2}',
    ),
    { playing: true, ended: false, figure: true, chapter: 3, contentId: 1673445177, tonie: '8CC0' },
  );
  assert.deepEqual(parseState('toniebox/playback/state', '{"tonie":"8CC0","paused":true,"ended":false}'), {
    playing: false,
    ended: false,
    figure: true,
    tonie: '8CC0',
  });
  assert.deepEqual(parseState('toniebox/playback/state', '{"tonie":"8cc0","paused":false,"ended":true}'), {
    playing: false,
    ended: true,
    figure: true,
    tonie: '8CC0',
  });
  assert.deepEqual(parseState('toniebox/playback/state', '{"tonie":null,"paused":false,"ended":false}'), {
    playing: false,
    ended: false,
    figure: false,
  });
  assert.deepEqual(parseState('toniebox/online-state', '{"onlineState":"connected"}'), { online: true });
  assert.deepEqual(parseState('toniebox/metrics/battery', '{"percent":41,"raw":47,"current":-0.209,"status":"discharging"}'), {
    battery: 41,
    charging: false,
  });
  assert.deepEqual(parseState('toniebox/metrics/battery', '{"percent":90,"status":"charging"}'), { battery: 90, charging: true });
  assert.deepEqual(parseState('toniebox/metrics/headphones', '{"speaker":{"output":true},"connected":[]}'), { headphones: false });
  assert.deepEqual(parseState('toniebox/metrics/headphones', '{"speaker":{"output":false},"connected":["jack"]}'), { headphones: true });
});

test('the timer from the bedtime state', () => {
  assert.deepEqual(parseState('toniebox/app-reply/bedtime-state', '{"stl":{"state":"off","defaultDuration":1800}}'), {
    timer: false,
    sleepTimer: false,
    alarm: false,
    sleepTimerDefault: 1800,
  });
  // Running: what for, the command says; the state alone only when long.
  assert.deepEqual(
    parseState('toniebox/app-reply/bedtime-state', '{"stl":{"state":"on","duration":900,"defaultDuration":900,"until":1795980370221}}'),
    { timer: true, sleepTimerDefault: 900 },
  );
  assert.deepEqual(
    parseState(
      'toniebox/app-reply/bedtime-state',
      '{"stl":{"state":"on","duration":42180,"defaultDuration":3600,"until":1796076068,"alarm":{"volume":100,"morningLight":true,"tone":"alarmLoop1.opus"}}}',
    ),
    { timer: true, alarm: true, sleepTimer: false, sleepTimerDefault: 3600 },
  );
  assert.deepEqual(parseState('toniebox/app-reply/bedtime-state', '{"stl":{"state":"completed","defaultDuration":3600}}'), {
    timer: false,
    sleepTimer: false,
    alarm: false,
    sleepTimerDefault: 3600,
  });
  assert.equal(parseState('toniebox/app-reply/bedtime-state', '{"alarm":{}}'), undefined);
});

test('the command says whether the timer is for an alarm', () => {
  assert.deepEqual(
    parseState(
      'toniebox/app-control/stl',
      '{"state":"on","oneTimeAlarm":true,"duration":300,"alarm":{"morningLight":true,"tone":"alarmLoop1.opus","volume":100}}',
    ),
    { sleepTimer: false, alarm: true },
  );
  assert.deepEqual(parseState('toniebox/app-control/stl', '{"state":"on","duration":1800}'), { sleepTimer: true, alarm: false });
  assert.deepEqual(parseState('toniebox/app-control/stl', '{"state":"off","duration":1800}'), { sleepTimer: false, alarm: false });
});

test("the box's first chapter, 0, is chapter 1", () => {
  assert.equal(parseState('toniebox/playback/state', '{"tonie":"1A2B","paused":false,"ended":false,"chapter":0}')?.chapter, 1);
});

test('a tonie taken off: nothing plays, no tonie on the box', () => {
  assert.deepEqual(parseState('toniebox/playback/state', '{"tonie":null}'), { playing: false, figure: false });
});
