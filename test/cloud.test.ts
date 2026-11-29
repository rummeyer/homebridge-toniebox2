import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';

import type { IClientOptions, MqttClient } from 'mqtt';

import { LoginRefused } from '../src/auth.ts';
import { backoff, CloudClient } from '../src/cloud.ts';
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
const me = (async () => new Response(JSON.stringify({ uuid: 'user-1' }))) as unknown as typeof fetch;

function setup(token = async () => 'tok') {
  const made: { url: string; options: IClientOptions; client: FakeMqtt }[] = [];
  const cloud = new CloudClient({
    token,
    boxIds: ['6C:1D:EB:00:11:22'],
    log: quiet,
    fetch: me,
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
  assert.deepEqual(client.subscribed, ['external/toniebox/6c1deb001122/#']);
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
  client.emit('message', 'external/toniebox/6c1deb001122/volume/state', Buffer.from('{"level":42}'));
  client.emit('message', 'external/toniebox/ffffffffffff/volume/state', Buffer.from('{"level":1}'));
  assert.deepEqual(seen, [['6c1deb001122', { volume: 42 }]]);
  await cloud.send('6c1deb001122', volumeCommand(30));
  assert.deepEqual(client.published, [['external/toniebox/6c1deb001122/app-control/volume', '{"level":30}']]);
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
  await assert.rejects(cloud.send('6c1deb001122', volumeCommand(1)));
});
