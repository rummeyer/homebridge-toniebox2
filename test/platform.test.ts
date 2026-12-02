import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import * as hap from '@homebridge/hap-nodejs';
import type { API, Logging, PlatformAccessory } from 'homebridge';

import { BOXES_FILE, OFFLINE_AFTER_MS, Toniebox2Platform } from '../src/platform.ts';
import { FakeClient } from './fake-client.ts';

/** An accessory as Homebridge makes one: HAP's, with a context. */
class FakeAccessory extends hap.Accessory {
  context: Record<string, unknown> = {};
}

/** Homebridge's API, as far as the platform uses it. */
class FakeApi extends EventEmitter {
  hap = hap;
  platformAccessory = FakeAccessory;
  registered: PlatformAccessory[] = [];
  unregistered: PlatformAccessory[] = [];
  storage: string;
  user: { storagePath: () => string };

  constructor(storage: string) {
    super();
    this.storage = storage;
    this.user = { storagePath: () => this.storage };
  }

  registerPlatformAccessories(_plugin: string, _platform: string, accessories: PlatformAccessory[]): void {
    this.registered.push(...accessories);
  }

  unregisterPlatformAccessories(_plugin: string, _platform: string, accessories: PlatformAccessory[]): void {
    this.unregistered.push(...accessories);
  }

  updatePlatformAccessories(): void {}
}

class CreativeClient extends FakeClient {
  async creativeChapters(tonie: string): Promise<number | undefined> {
    return tonie === '1A2B3C4D500304E0' ? 4 : undefined;
  }
}

const quiet = Object.assign(() => {}, { info() {}, warn() {}, error() {}, debug() {}, success() {}, log() {} }) as unknown as Logging;
const account = { platform: 'Toniebox2', username: 'you@example.com', password: 'secret' };
const BOX = { name: 'Kids Room', mac: '6c:1d:eb:00:11:22', settings: { lightringBrightness: 5 } };

async function setup(config: Record<string, unknown> = account) {
  const api = new FakeApi(await mkdtemp(join(tmpdir(), 'toniebox2-')));
  const client = new CreativeClient();
  const catalogue = { chapters: async (id: number) => (id === 1673445177 ? 14 : undefined) };
  const platform = new Toniebox2Platform(quiet, config as never, api as unknown as API, { client, catalogue });
  return { api, client, platform };
}

const settle = () => new Promise((r) => setImmediate(r));

/** What is written in the background: tried until it is there, a second at most. */
async function eventually<T>(read: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await read();
    } catch (error) {
      if (i >= 100) {
        throw error;
      }
      await new Promise((r) => setTimeout(r, 10));
    }
  }
}

test("the account's boxes become accessories; one no longer there goes", async () => {
  const { api, client, platform } = await setup();
  const old = new FakeAccessory('Gone', hap.uuid.generate('homebridge-toniebox2:AABBCCDDEEFF'));
  old.context.boxId = 'AABBCCDDEEFF';
  platform.configureAccessory(old as unknown as PlatformAccessory);
  api.emit('didFinishLaunching');
  client.emit('boxes', [BOX]);
  await settle();
  assert.equal(api.registered.length, 1);
  assert.equal(api.registered[0].displayName, 'Kids Room');
  assert.equal(api.registered[0].context.boxId, '6C1DEB001122');
  assert.deepEqual(api.unregistered, [old]);
  const noted = JSON.parse(await eventually(() => readFile(join(api.storage, BOXES_FILE), 'utf8')));
  assert.deepEqual(noted, [{ name: 'Kids Room', settings: { lightringBrightness: 5 } }]);
});

test('without an account the boxes from before go', async () => {
  const { api, platform } = await setup({ platform: 'Toniebox2' });
  const old = new FakeAccessory('Kids Room', hap.uuid.generate('x'));
  old.context.boxId = '6C1DEB001122';
  platform.configureAccessory(old as unknown as PlatformAccessory);
  api.emit('didFinishLaunching');
  assert.deepEqual(api.unregistered, [old]);
});

test("a content's chapters from the catalogue, a Creative-Tonie's from the account", async () => {
  const { api, client } = await setup();
  api.emit('didFinishLaunching');
  client.emit('boxes', [BOX]);
  const chapter = () =>
    api.registered[0].getServiceById(hap.Service.Lightbulb as never, 'chapter')!.getCharacteristic(hap.Characteristic.Brightness as never).value;
  client.emit('state', '6C1DEB001122', { contentId: 1673445177, chapter: 7, tonie: '8CC0' });
  await settle();
  assert.equal(chapter(), 43, 'chapter 7 of 14');
  client.emit('state', '6C1DEB001122', { contentId: 1768311369, chapter: 1, tonie: '1A2B3C4D500304E0' });
  await settle();
  assert.equal(chapter(), 1, 'chapter 1 of 4');
});

test('a chapter\'s length the box tells is learned: the chapter light goes by time, kept for after a restart', async () => {
  const { api, client, platform } = await setup();
  api.emit('didFinishLaunching');
  client.emit('boxes', [BOX]);
  const chapter = () =>
    api.registered[0].getServiceById(hap.Service.Lightbulb as never, 'chapter')!.getCharacteristic(hap.Characteristic.Brightness as never).value as number;
  client.emit('state', '6C1DEB001122', { contentId: 1673445177, chapter: 7, tonie: '8CC0' });
  await settle();
  // Half through chapter 7 of 14, all a minute long as far as known: 6.5 of 14 minutes.
  client.emit('state', '6C1DEB001122', { playing: true, chapter: 7, chapterLength: 60_000, chapterEndsAt: Date.now() + 30_000 });
  await settle();
  assert.ok(chapter() >= 46 && chapter() <= 47, `by time: ${chapter()}`);
  const file = join(api.storage, 'toniebox2-chapter-lengths.json');
  assert.deepEqual(JSON.parse(await eventually(() => readFile(file, 'utf8'))), { '1673445177': { '7': 60_000 } });
  api.emit('shutdown');
  void platform;
});

test('the chapter light keeps what it showed while the chapters are being counted', async () => {
  const api = new FakeApi(await mkdtemp(join(tmpdir(), 'toniebox2-')));
  const client = new CreativeClient();
  let counted: (n: number) => void = () => {};
  const catalogue = { chapters: () => new Promise<number>((resolve) => (counted = resolve)) };
  new Toniebox2Platform(quiet, account as never, api as unknown as API, { client, catalogue });
  api.emit('didFinishLaunching');
  client.emit('boxes', [BOX]);
  const brightness = api.registered[0].getServiceById(hap.Service.Lightbulb as never, 'chapter')!.getCharacteristic(hap.Characteristic.Brightness as never);
  brightness.updateValue(44); // as Homebridge had it from before the restart
  client.emit('state', '6C1DEB001122', { contentId: 1673445177, chapter: 7, tonie: '8CC0' });
  await settle();
  assert.equal(brightness.value, 44, 'kept, not 1 % for a moment');
  assert.equal(await brightness.handleGetRequest(), 44);
  counted(14);
  await settle();
  assert.equal(brightness.value, 43, 'chapter 7 of 14');
  api.emit('shutdown');
});

test('the boxes count as offline only after a while without the cloud', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { api, client } = await setup();
  api.emit('didFinishLaunching');
  client.emit('boxes', [BOX]);
  client.emit('state', '6C1DEB001122', { online: true });
  const online = () =>
    api.registered[0].getServiceById(hap.Service.OccupancySensor as never, 'online')!.getCharacteristic(hap.Characteristic.OccupancyDetected as never).value;
  client.emit('disconnected', 'connection closed');
  client.emit('connected');
  t.mock.timers.tick(OFFLINE_AFTER_MS);
  assert.equal(online(), 1, 'back in time: still online');
  client.emit('disconnected', 'connection closed');
  t.mock.timers.tick(OFFLINE_AFTER_MS);
  assert.equal(online(), 0);
});
