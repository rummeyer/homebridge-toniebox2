import assert from 'node:assert/strict';
import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { LoginRefused, MARGIN_MS, TonieAuth, tokensFrom } from '../src/auth.ts';
import { RENEW_BEFORE_MS } from '../src/cloud.ts';

/** A login server that answers from a list and records the grants asked for. */
function server(answers: { status: number; body?: Record<string, unknown> }[]) {
  const grants: string[] = [];
  const fetchFn = (async (_url: string, init: RequestInit) => {
    grants.push(new URLSearchParams(String(init.body)).get('grant_type') ?? '');
    const answer = answers.shift() ?? { status: 500 };
    return new Response(JSON.stringify(answer.body ?? {}), { status: answer.status });
  }) as unknown as typeof fetch;
  return { grants, fetchFn };
}

const ok = (access: string, refresh = 'r-' + access) => ({
  status: 200,
  body: { access_token: access, refresh_token: refresh, expires_in: 300 },
});

test('a token answer is read, with its expiry', () => {
  assert.deepEqual(tokensFrom({ access_token: 'a', refresh_token: 'r', expires_in: 60 }, 1000), {
    access: 'a',
    refresh: 'r',
    expires: 61_000,
  });
  assert.throws(() => tokensFrom({}, 0));
});

test('signs in once, then uses the token until shortly before it runs out, then refreshes', async () => {
  let now = 0;
  const { grants, fetchFn } = server([ok('a1'), ok('a2')]);
  const auth = new TonieAuth({ username: 'u', password: 'p', fetch: fetchFn, now: () => now });
  assert.equal(await auth.token(), 'a1');
  now = 150_000;
  assert.equal(await auth.token(), 'a1');
  now = 200_000;
  assert.equal(await auth.token(), 'a2');
  assert.deepEqual(grants, ['password', 'refresh_token']);
});

test('a refused login is not tried again', async () => {
  const { grants, fetchFn } = server([{ status: 401 }, ok('never')]);
  const auth = new TonieAuth({ username: 'u', password: 'wrong', fetch: fetchFn });
  await assert.rejects(auth.token(), LoginRefused);
  await assert.rejects(auth.token(), LoginRefused);
  assert.deepEqual(grants, ['password']);
});

test('a stale refresh token falls back to one password login', async () => {
  let now = 0;
  const { grants, fetchFn } = server([ok('a1'), { status: 400 }, ok('a2')]);
  const auth = new TonieAuth({ username: 'u', password: 'p', fetch: fetchFn, now: () => now });
  await auth.token();
  now = 300_000;
  assert.equal(await auth.token(), 'a2');
  assert.deepEqual(grants, ['password', 'refresh_token', 'password']);
});

test('the refresh token is kept for the owner only and used after a restart', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tb2-'));
  const file = join(dir, 'auth.json');
  const first = server([ok('a1', 'keep-me')]);
  await new TonieAuth({ username: 'u', password: 'p', file, fetch: first.fetchFn }).token();
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.equal(JSON.parse(await readFile(file, 'utf8')).refresh, 'keep-me');

  const second = server([ok('a2')]);
  assert.equal(await new TonieAuth({ username: 'u', password: 'p', file, fetch: second.fetchFn }).token(), 'a2');
  assert.deepEqual(second.grants, ['refresh_token'], 'no password login after a restart');

  await writeFile(file, JSON.stringify({ username: 'someone-else', refresh: 'x' }));
  const third = server([ok('a3')]);
  await new TonieAuth({ username: 'u', password: 'p', file, fetch: third.fetchFn }).token();
  assert.deepEqual(third.grants, ['password'], "another account's token is not used");
});

test('a token is renewed before the connection renews with it', () => {
  assert.ok(MARGIN_MS > RENEW_BEFORE_MS);
});
