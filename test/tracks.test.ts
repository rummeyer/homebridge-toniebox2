import assert from 'node:assert/strict';
import { mkdtemp, readFile, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { TrackCatalogue, trackCounts } from '../src/tracks.ts';

const catalogue = [
  { data: [{ series: 'Coming Soon', ids: [] }] },
  {
    data: [
      {
        series: 'Schlummerbande',
        tracks: [],
        ids: [{ 'audio-id': 1673445177, tracks: 14 }],
      },
    ],
  },
  { data: [{ series: 'Other', tracks: ['a', 'b', 'c'], ids: [{ 'audio-id': 42 }] }] },
];

test('track counts by audio ID, from the count or the track list', () => {
  const counts = trackCounts(catalogue);
  assert.equal(counts.get(1673445177), 14);
  assert.equal(counts.get(42), 3);
  assert.equal(counts.size, 2);
  assert.equal(trackCounts({}).size, 0);
});

test('loaded once, kept small, and not fetched again while fresh', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tb2-'));
  const file = join(dir, 'tracks.json');
  let fetched = 0;
  const fetchFn = (async () => {
    fetched++;
    return new Response(JSON.stringify(catalogue));
  }) as unknown as typeof fetch;
  const first = new TrackCatalogue({ file, fetch: fetchFn });
  assert.equal(await first.chapters(1673445177), 14);
  assert.equal(await first.chapters(42), 3);
  assert.equal(fetched, 1);
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), [
    [1673445177, 14],
    [42, 3],
  ]);
  const second = new TrackCatalogue({ file, fetch: fetchFn });
  assert.equal(await second.chapters(1673445177), 14);
  assert.equal(fetched, 1, 'the kept file is used');
  const old = new Date(Date.now() - 8 * 24 * 3600 * 1000);
  await utimes(file, old, old);
  await new TrackCatalogue({ file, fetch: fetchFn }).chapters(1);
  assert.equal(fetched, 2, 'a week old: fetched again');
});

test('without the internet, the kept file still answers', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tb2-'));
  const file = join(dir, 'tracks.json');
  const ok = (async () => new Response(JSON.stringify(catalogue))) as unknown as typeof fetch;
  await new TrackCatalogue({ file, fetch: ok }).chapters(1);
  const old = new Date(Date.now() - 8 * 24 * 3600 * 1000);
  await utimes(file, old, old);
  const warnings: string[] = [];
  const down = (async () => new Response('', { status: 503 })) as unknown as typeof fetch;
  const offline = new TrackCatalogue({ file, fetch: down, warn: (m) => warnings.push(m) });
  assert.equal(await offline.chapters(1673445177), 14);
  assert.equal(warnings.length, 1);
});

test('what a tonie and its chapters are called; no titles when their number does not fit', async () => {
  const catalogue = [
    { data: [{ series: 'Bear Tales', episode: 'The Lake', 'track-desc': ['Morning', 'Evening'], ids: [{ 'audio-id': 1, tracks: 2 }, { 'audio-id': 2, tracks: 3 }] }] },
    { data: [{ series: '', episode: 'Alone', ids: [{ 'audio-id': 3, tracks: 1 }] }] },
  ];
  const tracks = new TrackCatalogue({ fetch: (async () => new Response(JSON.stringify(catalogue))) as unknown as typeof fetch });
  assert.deepEqual(await tracks.describe(1), { name: 'Bear Tales', title: 'The Lake', chapters: ['Morning', 'Evening'] });
  assert.deepEqual((await tracks.describe(2))?.chapters, []);
  assert.deepEqual(await tracks.describe(3), { name: 'Alone', chapters: [] });
  assert.equal(await tracks.describe(4), undefined);
});
