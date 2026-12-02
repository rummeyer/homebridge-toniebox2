import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { BoxController, PROGRESS_TICK_MS } from '../src/controller.ts';
import { ChapterLengths, storyPercent, storyPlace } from '../src/lengths.ts';
import { parseState } from '../src/state.ts';
import { STATE_TOPICS } from '../src/topics.ts';
import { FakeClient } from './fake-client.ts';

const MIN = 60_000;

test('the box tells the length of the chapter playing and when it ends', () => {
  const state = parseState(
    STATE_TOPICS.playback,
    '{"tonie":"0A0B","paused":false,"ended":false,"contentVersion":7,"chapter":1,"chapterUntilMs":1796153410378,"chapterDuration":426.079}',
  );
  assert.equal(state?.chapter, 2);
  assert.equal(state?.chapterLength, 426_079);
  assert.equal(state?.chapterEndsAt, 1796153410378);
});

test('chapter lengths are learned, kept in a file and read back', async () => {
  const file = join(await mkdtemp(join(tmpdir(), 'lengths-')), 'lengths.json');
  const lengths = new ChapterLengths({ file });
  assert.equal(lengths.learn(7, 2, 3 * MIN), true);
  assert.equal(lengths.learn(7, 2, 3 * MIN), false, 'known so already');
  assert.equal(lengths.learn(7, 0, MIN), false, 'no chapter 0');
  await lengths.settled();
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { '7': { '2': 3 * MIN } });
  const read = new ChapterLengths({ file }).of(7);
  assert.equal(read.length, 2);
  assert.equal(read[0], undefined);
  assert.equal(read[1], 3 * MIN);
  assert.deepEqual(new ChapterLengths({ file }).of(8), []);
});

test('the story by time: chapters not heard count as long as the average of those heard', () => {
  const lengths = [2 * MIN, 6 * MIN];
  // Four chapters: 2, 6, and 4 and 4 as the average — 16 minutes.
  assert.equal(storyPercent(1, 4, lengths, 0), 0);
  assert.equal(storyPercent(2, 4, lengths, 2 * MIN), 25, '2 + 2 of 16');
  assert.equal(storyPercent(4, 4, lengths, 4 * MIN), 100);
  assert.equal(storyPercent(2, 4, lengths, 99 * MIN), 50, 'never past the chapter');
  assert.equal(storyPercent(2, 4, [], 0), undefined, 'no length known');
  assert.equal(storyPercent(2, undefined, lengths, 0), undefined, 'no count');
  assert.deepEqual(storyPlace(25, 4, lengths), { chapter: 2, ms: 2 * MIN });
  assert.deepEqual(storyPlace(0, 4, lengths), { chapter: 1, ms: 0 });
  assert.deepEqual(storyPlace(100, 4, lengths), { chapter: 4, ms: 4 * MIN });
});

test('the chapter light moves on while the story plays and stays when it is paused', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let now = 1_000_000;
  const seen: number[] = [];
  const box: BoxController = new BoxController('b1', new FakeClient(), () => seen.push(box.progressPercent()));
  box.now = () => now;
  box.apply({ chapters: 4, lengths: [4 * MIN, 4 * MIN, 4 * MIN, 4 * MIN] });
  box.apply({ playing: true, chapter: 2, chapterLength: 4 * MIN, chapterEndsAt: now + 4 * MIN });
  assert.equal(box.progressPercent(), 25, 'chapter 2 begins');
  now += 2 * MIN;
  t.mock.timers.tick(PROGRESS_TICK_MS);
  assert.equal(seen.at(-1), 37, 'half of chapter 2: 6 of 16 minutes');
  box.apply({ playing: false });
  now += 10 * MIN;
  assert.equal(box.progressPercent(), 37, 'paused, where it was');
  box.apply({ playing: true });
  now += MIN;
  assert.equal(box.progressPercent(), 43, 'on from there: 7 of 16 minutes');
  box.apply({ ended: true, playing: false });
  assert.equal(box.progressPercent(), 100);
  box.close();
});

test('the chapter light by time is at least 1 % and below 100 % until the end', () => {
  const now = 1_000_000;
  const box = new BoxController('b1', new FakeClient());
  box.now = () => now;
  box.apply({ playing: true, chapters: 2, chapter: 1, chapterLength: MIN, chapterEndsAt: now + MIN });
  assert.equal(box.progressPercent(), 1);
  box.apply({ chapter: 2, chapterLength: MIN, chapterEndsAt: now });
  assert.equal(box.progressPercent(), 99, 'the last moment, not yet ended');
  box.close();
});

test('slid, the chapter light jumps to the beginning of the chapter that place is in, not within the one playing', async () => {
  const now = 1_000_000;
  const client = new FakeClient();
  const box = new BoxController('b1', client);
  box.now = () => now;
  box.apply({ playing: true, chapters: 4, chapter: 1, lengths: [4 * MIN, 4 * MIN, 4 * MIN, 4 * MIN], chapterLength: 4 * MIN, chapterEndsAt: now + 3 * MIN });
  await box.setChapterPercent(60);
  assert.deepEqual(client.sent.at(-1)?.command.payload, { action: 'setPosition', chapter: 2, ms: 0 }, 'chapter 3, from its beginning');
  assert.equal(box.progressPercent(), 50, 'the light at its beginning');
  const sent = client.sent.length;
  await box.setChapterPercent(70);
  assert.equal(client.sent.length, sent, 'within chapter 3: not started again');
  await box.setChapterPercent(100);
  assert.deepEqual(client.sent.at(-1)?.command.payload, { action: 'setPosition', chapter: 3, ms: 0 }, '100 %: the last chapter');
  box.close();
});

test('Start Over puts the light at the story\'s beginning', async () => {
  const now = 1_000_000;
  const box = new BoxController('b1', new FakeClient());
  box.now = () => now;
  box.apply({ playing: true, chapters: 2, chapter: 2, lengths: [MIN, MIN], chapterLength: MIN, chapterEndsAt: now + 1000 });
  await box.restart();
  assert.equal(box.progressPercent(), 1);
  box.close();
});

test('a length learned that makes the estimate smaller holds the light until the place catches up', async () => {
  let now = 1_000_000;
  const client = new FakeClient();
  const box = new BoxController('b1', client);
  box.now = () => now;
  // Chapter 1 known as 2 minutes, the rest counted so: 4 chapters, 8 minutes; 1.8 of them heard.
  box.apply({ contentId: 7, chapters: 4, lengths: [2 * MIN], playing: true, chapter: 1, chapterLength: 2 * MIN, chapterEndsAt: now + 0.2 * MIN });
  assert.equal(box.progressPercent(), 22);
  // Chapter 2 starts, and is 6 minutes: 2 + 6 + 4 + 4 = 16 minutes, 2 of them heard — 12 %.
  now += 0.2 * MIN;
  box.apply({ lengths: [2 * MIN, 6 * MIN], chapter: 2, chapterLength: 6 * MIN, chapterEndsAt: now + 6 * MIN });
  assert.equal(box.progressPercent(), 22, 'held where it was, not back to 12 %');
  now += MIN;
  assert.equal(box.progressPercent(), 22, '3 of 16 minutes, 18 %: still held');
  now += MIN;
  assert.equal(box.progressPercent(), 25, '4 of 16 minutes: caught up, and on');
  // The chapter started again, as the box's "previous" does: the light goes back with it.
  box.apply({ chapter: 2, chapterLength: 6 * MIN, chapterEndsAt: now + 6 * MIN });
  assert.equal(box.progressPercent(), 12, 'chapter 2 from its beginning: 2 of 16 minutes');
  now += MIN;
  box.apply({ chapter: 2, chapterLength: 6 * MIN, chapterEndsAt: now + 5 * MIN - 500 });
  assert.equal(box.progressPercent(), 18, 'the same place told again, a moment off: not taken for a move');
  // A chapter back: the light goes back with it.
  box.apply({ chapter: 1, chapterLength: 2 * MIN, chapterEndsAt: now + 2 * MIN });
  assert.equal(box.progressPercent(), 1);
  // Slid back: so too.
  box.apply({ chapter: 3, chapterLength: 4 * MIN, chapterEndsAt: now + 4 * MIN });
  assert.equal(box.progressPercent(), 50);
  await box.setChapterPercent(20);
  assert.equal(box.progressPercent(), 12, 'chapter 2 from its beginning: 2 of 16 minutes');
  // Another tonie: its own.
  box.apply({ contentId: 8, chapters: 2, lengths: [MIN, MIN], chapter: 1, chapterLength: MIN, chapterEndsAt: now + MIN });
  assert.equal(box.progressPercent(), 1);
  box.close();
});

test('next shows the chapter at once; previous starts this one again past 10 %, else the one before', async () => {
  let now = 1_000_000;
  const client = new FakeClient();
  const box = new BoxController('b1', client);
  box.now = () => now;
  box.apply({ contentId: 7, playing: true, chapters: 4, chapter: 2, lengths: [4 * MIN, 4 * MIN, 4 * MIN, 4 * MIN], chapterLength: 4 * MIN, chapterEndsAt: now + 2 * MIN });
  assert.equal(box.progressPercent(), 37, 'half of chapter 2');
  await box.next();
  assert.deepEqual(client.sent.at(-1)?.command.payload, { action: 'next' });
  assert.equal(box.state.chapter, 3);
  assert.equal(box.progressPercent(), 50, 'chapter 3 from its beginning, before the box tells it');
  now += 30_000; // 12.5 % of chapter 3
  await box.previous();
  assert.deepEqual(client.sent.at(-1)?.command.payload, { action: 'setPosition', chapter: 2, ms: 0 }, 'past 10 %: chapter 3 again');
  assert.equal(box.progressPercent(), 50);
  now += 20_000; // 8 %
  await box.previous();
  assert.deepEqual(client.sent.at(-1)?.command.payload, { action: 'setPosition', chapter: 1, ms: 0 }, 'within 10 %: chapter 2');
  assert.equal(box.progressPercent(), 25);
  await box.previous();
  await box.previous();
  assert.deepEqual(client.sent.at(-1)?.command.payload, { action: 'setPosition', chapter: 0, ms: 0 }, 'the first chapter: its own beginning');
  assert.equal(box.state.chapter, 1);
  await box.next();
  await box.next();
  await box.next();
  await box.next();
  assert.equal(box.state.chapter, 4, 'not past the last');
  box.close();
});

test('without the chapter\'s length, previous is the box\'s own', async () => {
  const client = new FakeClient();
  const box = new BoxController('b1', client);
  box.apply({ playing: true, chapter: 3 });
  await box.previous();
  assert.deepEqual(client.sent.at(-1)?.command.payload, { action: 'prev' });
  box.close();
});
