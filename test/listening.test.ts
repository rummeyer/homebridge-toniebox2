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

test('time per tonie, plays per chapter, with their titles, the most first', async () => {
  const { path, clock, play, stop } = await setup();
  play(1, 1);
  play(5, 2);
  play(1, 1);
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
      { name: 'Morning', plays: [2, 2, 2, 2] },
      { name: 'Evening', plays: [1, 1, 1, 1] },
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
  const { path, clock, listening, play, stop } = await setup(new Date(2026, 9, 5, 10));
  for (const [month, day] of [[9, 5], [10, 25], [11, 16], [11, 22]]) {
    clock.now = new Date(2026, month, day, 10).getTime();
    play(10);
    listening.track('b1', { playing: false, ended: true, tonie: 'AA' });
    await stop();
  }
  const ledger = await read(path);
  assert.deepEqual(Object.keys(ledger.AA.times).sort(), ['2026-10', '2026-11-25', '2026-12-16', '2026-12-22']);
  assert.deepEqual(Object.keys(ledger.AA.plays!).sort(), Object.keys(ledger.AA.times).sort());
  const [row] = listeningTable(ledger, new Date(clock.now)).rows;
  assert.deepEqual(row.values, [600, 1200, 1800, 2400]);
  assert.deepEqual(row.chapters[0].plays, [1, 2, 3, 4]);
});

test('a chapter of the same title in another content is the same; without titles, by number', () => {
  const day = '2026-12-22';
  const ledger = parseLedger({
    AA: { name: 'Mine', contents: { 1: ['Song'], 2: ['New', 'Song'] }, times: { [day]: { '1/1': 60_000, '2/2': 60_000, '2/1': 1000 } }, plays: { [day]: { '1/1': 1, '2/2': 2 } } },
    CC: { contents: {}, times: { [day]: { '9/3': 40_000 } }, plays: { [day]: { '9/3': 1 } } },
    old: { contents: {}, times: { [day]: { '9/3': 35_000 } } },
    broken: 5,
  });
  const { rows } = listeningTable(ledger, new Date(2026, 11, 22, 12));
  assert.deepEqual(rows[0].chapters.map((c) => [c.name, c.plays[0]]), [['Song', 3]], 'one only passed by is left out');
  assert.equal(rows[1].name, 'Tonie CC');
  assert.equal(rows[1].chapters[0].name, 'Chapter 3');
  assert.deepEqual(rows[2].chapters, [], 'a file from before plays were counted');
});

test('a chapter counts once more than half was heard: a skip and a pause do not, hearing it again does', async () => {
  const { path, clock, listening } = await setup();
  const at = (chapter: number, chapterLength: number, tonie = 'AA') => ({ playing: true, tonie, contentId: 7, chapter, chapterLength });
  const hear = (minutes: number, state: ReturnType<typeof at>) => {
    listening.track('b1', state);
    for (let i = 0; i < minutes * 2; i++) {
      clock.now += MIN / 2;
      listening.track('b1', state);
    }
    listening.track('b1', { ...state, playing: false });
  };
  const plays = async () => {
    await new Promise((r) => setImmediate(r));
    await listening.settled();
    const row = listeningTable(await read(path), new Date(clock.now)).rows.find((r) => r.name === 'Bear Tales');
    return Object.fromEntries((row?.chapters ?? []).map((c) => [c.name, c.plays[3]]));
  };
  hear(4, at(1, 10 * MIN));
  assert.deepEqual(await plays(), {}, 'skipped before its half');
  hear(1, at(2, 2 * MIN));
  assert.deepEqual(await plays(), { Evening: 1 });
  hear(6, at(1, 10 * MIN));
  assert.deepEqual(await plays(), { Evening: 1, Morning: 1 });
  hear(1, at(1, 2 * MIN, 'BB'));
  hear(3, at(1, 10 * MIN));
  assert.deepEqual(await plays(), { Evening: 1, Morning: 1 }, 'paused, or another tonie between: gone on, not again');
  hear(6, at(1, 10 * MIN));
  assert.deepEqual(await plays(), { Evening: 1, Morning: 2 }, 'started again within it');
  listening.track('b1', { ...at(1, 10 * MIN), playing: false, ended: true });
  hear(5, at(1, 10 * MIN));
  assert.deepEqual(await plays(), { Evening: 1, Morning: 3 }, 'played to its end, and once more');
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
