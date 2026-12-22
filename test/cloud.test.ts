import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';

import type { IClientOptions, MqttClient } from 'mqtt';

import { LoginRefused } from '../src/auth.ts';
import { backoff, CloudClient, cloudBox } from '../src/cloud.ts';
import { volumeCommand } from '../src/topics.ts';

/** Just enough of an MqttClient. */
class FakeMqtt extends EventEmitter {
  connected = false;
  subscribed: string[] = [];
  published: [string, string][] = [];
  subscribe(topic: string, _o: unknown, cb: (e?: Error) => void) {
    this.subscribed.push(topic);
    cb();
  }
  async publishAsync(topic: string, payload: string) {
    this.published.push([topic, payload]);
  }
  async endAsync() {}
  end() {}
}

const quiet = { info() {}, warn() {}, error() {}, debug() {} };
/** The API: /me, one household with one box whose MAC is written with colons. */
const api = (async (url: string) => {
  if (url.endsWith('/me')) return new Response(JSON.stringify({ uuid: 'user-1' }));
  if (url.endsWith('/households')) return new Response(JSON.stringify([{ id: 'h1' }]));
  if (url.endsWith('/households/h1/creativetonies'))
    return new Response(
      JSON.stringify([
        { id: '98a84e0', name: 'Kreativ-Tonie', chaptersPresent: 12, chapters: [] },
        { id: 'AAE004E0', name: 'Leer', chaptersPresent: 0, chapters: [] },
        { id: '856104E0', name: 'Ohne Zahl', chapters: [{}, {}, {}] },
      ]),
    );
  if (url.endsWith('/households/h1/tonieboxes'))
    return new Response(JSON.stringify([{ id: 'x', name: 'Kids Room', macAddress: '6c:1d:eb:00:11:22' }]));
  return new Response('', { status: 404 });
}) as unknown as typeof fetch;

function setup(token = async () => 'tok', fetchFn = api, expires?: () => number) {
  const made: { url: string; options: IClientOptions; client: FakeMqtt }[] = [];
  const cloud = new CloudClient({
    token,
    boxIds: ['6C:1D:EB:00:11:22'],
    log: quiet,
    fetch: fetchFn,
    expires,
    connect: (url, options) => {
      const client = new FakeMqtt();
      made.push({ url, options, client });
      return client as unknown as MqttClient;
    },
  });
  return { cloud, made };
}

test('pause between reconnects grows and is capped', () => {
  assert.equal(backoff(0), 5_000);
  assert.equal(backoff(2), 20_000);
  assert.equal(backoff(20), 300_000);
});

test('signs in with the user ID and the token, and subscribes to each box', async () => {
  const { cloud, made } = setup();
  await cloud.connect();
  const { url, options, client } = made[0];
  assert.equal(url, 'wss://ici.tonie.cloud:443/');
  assert.equal(options.protocolVersion, 5);
  assert.equal(options.username, 'user-1');
  assert.equal(options.password, 'tok');
  assert.match(String(options.clientId), /^user-1_homebridge_/);
  assert.equal(options.reconnectPeriod, 0);
  client.connected = true;
  client.emit('connect');
  assert.deepEqual(client.subscribed, ['external/toniebox/6c:1d:eb:00:11:22/#'], 'the MAC as the cloud writes it');
  await cloud.close();
});

test('state messages become box state; commands are published as JSON', async () => {
  const { cloud, made } = setup();
  const seen: unknown[] = [];
  cloud.on('state', (id, change) => seen.push([id, change]));
  await cloud.connect();
  const { client } = made[0];
  client.connected = true;
  client.emit('connect');
  client.emit('message', 'external/toniebox/6c:1d:eb:00:11:22/volume/state', Buffer.from('{"level":42}'));
  client.emit('message', 'external/toniebox/FFFFFFFFFFFF/volume/state', Buffer.from('{"level":1}'));
  assert.deepEqual(seen, [['6C1DEB001122', { volume: 42 }]]);
  await cloud.send('6C1DEB001122', volumeCommand(30));
  assert.deepEqual(client.published, [['external/toniebox/6c:1d:eb:00:11:22/app-control/volume', '{"level":30}']]);
  await cloud.close();
});

test('a refused login is not retried', async () => {
  const { cloud, made } = setup(async () => {
    throw new LoginRefused('login refused (401)');
  });
  await cloud.connect();
  await cloud.connect();
  assert.equal(made.length, 0);
});

test('a refusal by the broker stops reconnecting', async () => {
  const { cloud, made } = setup();
  await cloud.connect();
  const { client } = made[0];
  client.emit('error', Object.assign(new Error('Not authorized'), { code: 135 }));
  client.emit('close');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(made.length, 1);
  await cloud.close();
});

test('sending while offline fails instead of pretending', async () => {
  const { cloud } = setup();
  await assert.rejects(cloud.send('6C1DEB001122', volumeCommand(1)));
});

test('the MAC is found under the usual field names', () => {
  assert.deepEqual(cloudBox({ name: 'A', macAddress: 'AA:BB' }), { name: 'A', mac: 'AA:BB' });
  assert.deepEqual(cloudBox({ mac: 'aabb' }), { name: 'Toniebox', mac: 'aabb' });
  assert.equal(cloudBox({ id: 'x', name: 'B' }), undefined);
});

test('without the box list the IDs stay as configured', async () => {
  const meOnly = (async (url: string) =>
    url.endsWith('/me') ? new Response(JSON.stringify({ uuid: 'user-1' })) : new Response('', { status: 500 })) as unknown as typeof fetch;
  const { cloud, made } = setup(async () => 'tok', meOnly);
  await cloud.connect();
  const { client } = made[0];
  client.connected = true;
  client.emit('connect');
  assert.deepEqual(client.subscribed, ['external/toniebox/6C1DEB001122/#']);
  await cloud.close();
});

test('shortly before the token runs out, a new connection takes over without a gap', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  let n = 0;
  let expiry = 0;
  const token = async () => {
    expiry = Date.now() + 300_000;
    return `tok${++n}`;
  };
  const { cloud, made } = setup(token, api, () => expiry);
  const events: string[] = [];
  cloud.on('connected', () => events.push('connected'));
  cloud.on('disconnected', () => events.push('disconnected'));
  await cloud.connect();
  made[0].client.connected = true;
  made[0].client.emit('connect');
  t.mock.timers.tick(300_000 - 90_000);
  await new Promise((r) => setImmediate(r));
  assert.equal(made.length, 2, 'a second connection was opened');
  assert.equal(made[1].options.password, 'tok2', 'with a fresh token');
  made[1].client.connected = true;
  made[1].client.emit('connect');
  made[0].client.emit('close');
  assert.deepEqual(events, ['connected', 'connected'], 'the old one closing is no break');
  await cloud.send('6C1DEB001122', volumeCommand(3));
  assert.equal(made[1].client.published.length, 1, 'commands go over the new connection');
  await cloud.close();
});

test("the account's boxes are announced and subscribed, without any configured", async () => {
  const made: { client: FakeMqtt }[] = [];
  const cloud = new CloudClient({
    token: async () => 'tok',
    log: quiet,
    fetch: api,
    connect: () => {
      const client = new FakeMqtt();
      made.push({ client });
      return client as unknown as MqttClient;
    },
  });
  const announced: unknown[] = [];
  cloud.on('boxes', (boxes) => announced.push(boxes));
  await cloud.connect();
  assert.deepEqual(announced, [[{ name: 'Kids Room', mac: '6c:1d:eb:00:11:22', settings: {} }]]);
  made[0].client.connected = true;
  made[0].client.emit('connect');
  assert.deepEqual(made[0].client.subscribed, ['external/toniebox/6c:1d:eb:00:11:22/#']);
  await cloud.close();
});

test("a Creative-Tonie's chapters come from the account, matched by its ID in any case", async () => {
  const { cloud } = setup();
  await cloud.connect();
  assert.equal(await cloud.creativeChapters('98A84E0'), 12);
  assert.equal(await cloud.creativeChapters('856104e0'), 3, 'counted from the list');
  assert.equal(await cloud.creativeChapters('AAE004E0'), undefined, 'empty');
  assert.equal(await cloud.creativeChapters('1A2B3C4D500304E0'), undefined, 'a bought tonie');
  await cloud.close();
});

test('settings that differ are sent to the box, the rest left alone', async () => {
  const calls: { url: string; method?: string; body?: unknown }[] = [];
  const fetchFn = (async (url: string, init?: RequestInit) => {
    if (init?.method === 'PATCH') {
      calls.push({ url, method: init.method, body: JSON.parse(String(init.body)) });
      return new Response('{}');
    }
    if (url.endsWith('/households/h1/tonieboxes'))
      return new Response(
        JSON.stringify([{ id: 'x', name: 'Kids Room', macAddress: '6c:1d:eb:00:11:22', maxVolume: 100, lightringBrightness: 5 }]),
      );
    return api(url);
  }) as unknown as typeof fetch;
  const infos: string[] = [];
  const cloud = new CloudClient({
    token: async () => 'tok',
    log: { ...quiet, info: (m: string) => infos.push(m) },
    fetch: fetchFn,
    settings: { maxVolume: 80, lightringBrightness: 5 },
    connect: () => new FakeMqtt() as unknown as MqttClient,
  });
  await cloud.connect();
  assert.deepEqual(calls, [{ url: 'https://api.tonie.cloud/v2/households/h1/tonieboxes/x', method: 'PATCH', body: { maxVolume: 80 } }]);
  assert.ok(infos.includes('Settings for Kids Room: maxVolume 100 → 80.'));
  await cloud.close();
});

test('keep awake writes the light ring back as the account has it now', async () => {
  let brightness: number | undefined = 5;
  const patches: { url: string; body: unknown }[] = [];
  const box = () => ({ id: 'x', name: 'Kids Room', macAddress: '6c:1d:eb:00:11:22', lightringBrightness: brightness });
  const fetchFn = (async (url: string, init?: RequestInit) => {
    if (init?.method === 'PATCH') {
      patches.push({ url, body: JSON.parse(String(init.body)) });
      return new Response('{}');
    }
    if (url.endsWith('/households/h1/tonieboxes')) return new Response(JSON.stringify([box()]));
    if (url.endsWith('/households/h1/tonieboxes/x')) return new Response(JSON.stringify(box()));
    return api(url);
  }) as unknown as typeof fetch;
  const { cloud } = setup(undefined, fetchFn as unknown as typeof api);
  await assert.rejects(cloud.keepAwake('6C1DEB001122'), /not in the list/);
  await cloud.connect();
  brightness = 40; // changed in the tonies app since
  await cloud.keepAwake('6C1DEB001122');
  assert.deepEqual(patches, [{ url: 'https://api.tonie.cloud/v2/households/h1/tonieboxes/x', body: { lightringBrightness: 40 } }]);
  brightness = undefined;
  await assert.rejects(cloud.keepAwake('6C1DEB001122'), /no brightness/);
  assert.equal(patches.length, 1);
  await cloud.close();
});

test('no new connection with a token that is not fresh', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const expiry = Date.now() + 300_000;
  const { cloud, made } = setup(async () => 'same', api, () => expiry);
  await cloud.connect();
  made[0].client.connected = true;
  made[0].client.emit('connect');
  t.mock.timers.tick(300_000 - 90_000);
  await new Promise((r) => setImmediate(r));
  t.mock.timers.tick(10_000);
  await new Promise((r) => setImmediate(r));
  assert.equal(made.length, 1, 'the connection stands until the token is renewed');
  await cloud.close();
});
