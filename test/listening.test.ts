import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { Listening, listeningTable, parseLedger } from '../src/listening.ts';
import type { TonieInfo } from '../src/listening.ts';

const MIN = 60_000;
const INFO: TonieInfo = { name: 'Bear Tales', title: 'The Lake', chapters: ['Morning', 'Evening'] };
const file = async () => join(await mkdtemp(join(tmpdir(), 'toniebox2-')), 'listening.json');
const read = async (path: string) => parseLedger(JSON.parse(await readFile(path, 'utf8')));

async function setup(start = new Date(2026, 11, 22, 10), describe = async (): Promise<TonieInfo | undefined> => INFO) {
  const path = await file();
  const clock = { now: start.getTime() };
  const listening = new Listening({ file: path, describe, now: () => clock.now });
  /** Plays for so many minutes, told every minute as the platform does. */
  const play = (minutes: number, chapter = 1, tonie = 'AA', contentId = 7) => {
    listening.track('b1', { playing: true, tonie, contentId, chapter });
    for (let i = 0; i < minutes; i++) {
      clock.now += MIN;
      listening.track('b1', { playing: true, tonie, contentId, chapter });
    }
  };
  const stop = async () => {
    listening.track('b1', { playing: false, tonie: 'AA', contentId: 7, chapter: 1 });
    await new Promise((r) => setImmediate(r));
    await listening.settled();
  };
  return { path, clock, listening, play, stop };
}

test('time per tonie and chapter, with their titles, the most heard first', async () => {
  const { path, clock, play, stop } = await setup();
  play(2, 1);
  play(5, 2);
  await stop();
  clock.now += 60 * MIN;
  play(30, 1, 'BB', 8);
  await stop();
  const table = listeningTable(await read(path), new Date(clock.now));
  assert.deepEqual(table.periods, ['Today', '7 days', '30 days', 'Overall']);
  assert.deepEqual(table.rows.map((r) => r.values[3]), [1800, 420], 'what lies between is not counted');
  assert.deepEqual(table.rows[1], {
    name: 'Bear Tales',
    title: 'The Lake',
    values: [420, 420, 420, 420],
    chapters: [
      { name: 'Evening', values: [300, 300, 300, 300] },
      { name: 'Morning', values: [120, 120, 120, 120] },
    ],
  });
  assert.deepEqual(table.total, [2220, 2220, 2220, 2220]);
});

test('not counted: paused, ended, taken off, or a gap while the computer slept', async () => {
  const { path, clock, listening, play, stop } = await setup();
  play(1);
  clock.now += 600 * MIN;
  await stop();
  const on = { playing: true, tonie: 'AA', contentId: 7, chapter: 1 };
  for (const off of [{ playing: false }, { ended: true }, { figure: false }]) {
    listening.track('b1', { ...on, ...off });
    clock.now += 10 * MIN;
    listening.track('b1', { ...on, ...off });
  }
  await stop();
  assert.equal(listeningTable(await read(path), new Date(clock.now)).total[3], 180, 'two minutes of the gap at most');
});

test('today, 7 and 30 days; long ago is kept by month and counts overall', async () => {
  const { path, clock, play, stop } = await setup(new Date(2026, 9, 5, 10));
  for (const [month, day] of [[9, 5], [10, 25], [11, 16], [11, 22]]) {
    clock.now = new Date(2026, month, day, 10).getTime();
    play(10);
    await stop();
  }
  const ledger = await read(path);
  assert.deepEqual(Object.keys(ledger.AA.times).sort(), ['2026-10', '2026-11-25', '2026-12-16', '2026-12-22']);
  assert.deepEqual(listeningTable(ledger, new Date(clock.now)).rows[0].values, [600, 1200, 1800, 2400]);
});

test('a chapter of the same title in another content is the same; without titles, by number', () => {
  const day = '2026-12-22';
  const ledger = parseLedger({
    AA: { name: 'Mine', contents: { 1: ['Song'], 2: ['New', 'Song'] }, times: { [day]: { '1/1': 60_000, '2/2': 60_000, '2/1': 1000 } } },
    CC: { contents: {}, times: { [day]: { '9/3': 40_000 } } },
    broken: 5,
  });
  const { rows } = listeningTable(ledger, new Date(2026, 11, 22, 12));
  assert.deepEqual(rows[0].chapters.map((c) => [c.name, c.values[0]]), [['Song', 120]], 'one only passed by is left out');
  assert.equal(rows[1].name, 'Tonie CC');
  assert.equal(rows[1].chapters[0].name, 'Chapter 3');
});

test('titles not found are asked again after a day, not each minute', async () => {
  let asked = 0;
  const { clock, play, stop } = await setup(undefined, async () => {
    asked++;
    return undefined;
  });
  play(10);
  await stop();
  assert.equal(asked, 1);
  clock.now += 24 * 60 * MIN;
  play(1);
  await stop();
  assert.equal(asked, 2);
});

test('saved when Homebridge stops, and goes on from there; an unreadable file is set aside', async () => {
  const { path, clock, listening, play } = await setup();
  play(3);
  clock.now += 30_000;
  listening.close();
  assert.equal(listeningTable(await read(path), new Date(clock.now)).total[0], 210);
  const again = new Listening({ file: path, now: () => clock.now });
  again.track('b1', { playing: true, tonie: 'AA', contentId: 7, chapter: 1 });
  clock.now += MIN;
  again.close();
  assert.equal(listeningTable(await read(path), new Date(clock.now)).total[0], 270);
  await writeFile(path, '{oops');
  const warnings: string[] = [];
  new Listening({ file: path, warn: (m) => warnings.push(m) });
  assert.equal(warnings.length, 1);
  assert.equal(await readFile(`${path}.broken`, 'utf8'), '{oops');
});

test('once Homebridge stops, a save still under way does not write over the last one', async () => {
  const { path, clock, listening, play } = await setup();
  play(3);
  // Under way: the title just found, the tonie taken off.
  listening.track('b1', { playing: false, tonie: 'AA', contentId: 7, chapter: 1 });
  await new Promise((r) => setImmediate(r));
  listening.close();
  assert.equal(listeningTable(await read(path), new Date(clock.now)).total[0], 180, 'saved by then');
  await writeFile(path, '{"later":1}');
  await listening.settled();
  assert.equal(await readFile(path, 'utf8'), '{"later":1}');
});
