import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import type { BoxState } from '../src/client.ts';
import { BoxController, RESUME_RETRY_MS, RESUME_TRIES } from '../src/controller.ts';
import { Places } from '../src/places.ts';
import { FakeClient } from './fake-client.ts';

const LION = { tonie: 'AAAA500304E0', contentId: 1111 };
const PIRATE = { tonie: 'BBBB500304E0', contentId: 2222 };

/** What the box tells of a tonie on it. */
const on = (tonie: typeof LION, chapter: number, more: BoxState = {}): BoxState => ({ ...tonie, figure: true, playing: true, ended: false, chapter, ...more });
const off: BoxState = { figure: false, playing: false, ended: false };

function setup(places = new Places()) {
  const client = new FakeClient();
  const box = new BoxController('b1', client);
  const told: string[] = [];
  box.places = places;
  box.info = (message) => told.push(message);
  box.warn = (message) => told.push(message);
  /** The chapters jumped to, from 0 as the box counts them. */
  const jumps = () => client.sent.map((s) => (s.command.payload as { chapter?: number }).chapter);
  return { client, box, told, jumps, places };
}

test('remember last chapter: a tonie goes on at its last chapter, however many were on since', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const { box, jumps, told, places } = setup();
  for (const chapter of [1, 2, 3, 4, 5]) {
    box.apply(on(LION, chapter));
  }
  box.apply(off);
  box.apply(on(PIRATE, 1));
  box.apply(on(PIRATE, 2));
  box.apply(off);
  box.apply(on({ tonie: 'CCCC500304E0', contentId: 3333 }, 1));
  box.apply(off);
  assert.deepEqual(jumps(), [], 'none known yet: nothing to jump to');
  box.apply(on(LION, 1));
  assert.deepEqual(jumps(), [4], 'chapter 5, counted from 0');
  box.apply(on(LION, 1));
  assert.deepEqual(jumps(), [4], 'told again before it is there: not asked twice at once');
  assert.equal(places.of(LION.tonie, LION.contentId), 5, 'and not forgotten');
  box.apply(on(LION, 5));
  t.mock.timers.tick(RESUME_RETRY_MS * 10);
  assert.deepEqual(jumps(), [4]);
  box.apply(on(PIRATE, 1));
  assert.deepEqual(jumps(), [4, 1], 'swapped without a pause: chapter 2');
  assert.equal(told.length, 2);
  box.close();
});

test('remember last chapter: the box is asked again when it does not heed it, a few times', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const { box, jumps, told, places } = setup();
  places.keep(LION.tonie, LION.contentId, 7);
  box.apply(on(LION, 1));
  for (let i = 0; i < 10; i++) {
    t.mock.timers.tick(RESUME_RETRY_MS);
  }
  assert.deepEqual(jumps(), Array(RESUME_TRIES).fill(6));
  assert.match(told.at(-1)!, /did not go to chapter 7/);
  box.close();
});

test('remember last chapter: waits until the tonie plays, and stops when it is taken off', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const { box, jumps, places } = setup();
  places.keep(LION.tonie, LION.contentId, 7);
  box.apply(on(LION, 1, { playing: false }));
  assert.deepEqual(jumps(), []);
  box.apply(on(LION, 1));
  assert.deepEqual(jumps(), [6]);
  box.apply(off);
  t.mock.timers.tick(RESUME_RETRY_MS * 3);
  assert.deepEqual(jumps(), [6]);
  assert.equal(places.of(LION.tonie, LION.contentId), 7);
  box.close();
});

test('remember last chapter: leaves the box alone where it goes on itself, and at the beginning', async () => {
  const { box, client, jumps, places } = setup();
  places.keep(LION.tonie, LION.contentId, 7);
  box.apply(on(LION, 6));
  assert.deepEqual(jumps(), []);
  assert.equal(places.of(LION.tonie, LION.contentId), 6, 'the box knows better');
  await box.restart();
  assert.equal(places.of(LION.tonie, LION.contentId), 1, 'started over: from the beginning');
  client.sent.length = 0;
  box.apply(on(LION, 9));
  // The end is told with the first chapter.
  box.apply(on(LION, 1, { playing: false, ended: true }));
  box.apply(on(PIRATE, 1));
  box.apply(on(LION, 1));
  assert.deepEqual(jumps(), [], 'played to its end: from the beginning');
  places.keep(PIRATE.tonie, 999, 4);
  box.apply(on(PIRATE, 1));
  assert.deepEqual(jumps(), [], 'another content on it');
  box.close();
});

test('remember last chapter: a chapter chosen in HomeKit meanwhile wins', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const { box, client, places } = setup();
  places.keep(LION.tonie, LION.contentId, 7);
  box.apply(on(LION, 1));
  await box.next();
  t.mock.timers.tick(RESUME_RETRY_MS * 3);
  assert.equal(client.sent.length, 2, 'the jump and next, no more');
  assert.equal(places.of(LION.tonie, LION.contentId), 2);
  box.close();
});

test('remember last chapter: also after the box slept with the tonie on it', () => {
  const { box, jumps } = setup();
  box.apply(on(LION, 5));
  box.apply({ online: false });
  box.apply({ online: true });
  box.apply(on(LION, 1));
  assert.deepEqual(jumps(), [4]);
  box.close();
});

test('remember last chapter does not count as an interaction for repeat', () => {
  const { box, told, places } = setup();
  box.repeat = true;
  places.keep(LION.tonie, LION.contentId, 7);
  box.apply(on(LION, 1));
  told.length = 0;
  box.apply(on(LION, 7));
  assert.deepEqual(told, []);
  box.close();
});

test('without remember last chapter nothing is sent', () => {
  const { box, jumps } = setup();
  box.places = undefined;
  box.apply(on(LION, 5));
  box.apply(on(PIRATE, 1));
  box.apply(on(LION, 1));
  assert.deepEqual(jumps(), []);
  box.close();
});

test('the places are kept in a file; one not readable is told and begun anew', async () => {
  const file = join(await mkdtemp(join(tmpdir(), 'toniebox2-')), 'places.json');
  const places = new Places({ file });
  places.keep('AAAA', 1, 5);
  places.keep('BBBB', 2, 3);
  places.keep('BBBB', 2, 1);
  await places.settled();
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { AAAA: { contentId: 1, chapter: 5 } });
  assert.equal(new Places({ file }).of('AAAA', 1), 5);
  await writeFile(file, '{');
  const told: string[] = [];
  assert.equal(new Places({ file, warn: (m) => told.push(m) }).of('AAAA', 1), 1);
  assert.equal(told.length, 1);
  await writeFile(file, '{"AAAA":null,"BBBB":{"contentId":2,"chapter":3}}');
  assert.equal(new Places({ file }).of('BBBB', 2), 3);
});
