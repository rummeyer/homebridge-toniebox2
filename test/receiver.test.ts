import assert from 'node:assert/strict';
import { test } from 'node:test';

import * as hap from '@homebridge/hap-nodejs';
import type { API, PlatformAccessory } from 'homebridge';

import { BoxController } from '../src/controller.ts';
import { ReceiverAccessory } from '../src/receiver.ts';
import { FakeClient } from './fake-client.ts';

const { Characteristic, Service } = hap;
const { RemoteKey, TargetMediaState, VolumeSelector } = Characteristic;

function setup() {
  const client = new FakeClient();
  const warnings: string[] = [];
  const accessory = new hap.Accessory('Kids Room', hap.uuid.generate('receiver')) as unknown as PlatformAccessory;
  let view: ReceiverAccessory | undefined;
  const box = new BoxController('6C1DEB001122', client, (state) => view?.update(state));
  view = new ReceiverAccessory({ hap } as unknown as API, accessory, box, 'Kids Room', (message) => warnings.push(message));
  const of = (type: typeof hap.Service) => (c: typeof hap.Characteristic) => accessory.getService(type as never)!.getCharacteristic(c as never);
  const last = () => client.sent.at(-1)?.command;
  return { client, box, warnings, tv: of(Service.Television), speaker: of(Service.TelevisionSpeaker), last };
}

const playback = (action: string) => ({ topic: 'toniebox/app-control/playback', payload: { action } });
const volume = (level: number) => ({ topic: 'toniebox/app-control/volume', payload: { level } });

test('on is playing, off is paused; the volume is shown', () => {
  const { box, tv, speaker } = setup();
  box.apply({ online: true, playing: true, volume: 40 });
  assert.equal(tv(Characteristic.Active).value, 1);
  assert.equal(tv(Characteristic.CurrentMediaState).value, 0);
  assert.equal(speaker(Characteristic.Volume).value, 40);
  assert.equal(speaker(Characteristic.Mute).value, false);
  box.apply({ playing: false, volume: 0 });
  assert.equal(tv(Characteristic.Active).value, 0);
  assert.equal(tv(Characteristic.CurrentMediaState).value, 1);
  assert.equal(speaker(Characteristic.Mute).value, true);
});

test('switched on and off, played, paused and stopped', async () => {
  const { tv, last } = setup();
  await tv(Characteristic.Active).handleSetRequest(1);
  assert.deepEqual(last(), playback('start'));
  await tv(Characteristic.Active).handleSetRequest(0);
  assert.deepEqual(last(), playback('pause'));
  await tv(TargetMediaState).handleSetRequest(TargetMediaState.PLAY);
  assert.deepEqual(last(), playback('start'));
  await tv(TargetMediaState).handleSetRequest(TargetMediaState.STOP);
  assert.deepEqual(last(), playback('pause'));
});

test("the remote's keys", async () => {
  const { box, client, tv, last } = setup();
  box.apply({ online: true, playing: true, chapter: 3, chapters: 5, volume: 50, volumeLevel: 7 });
  const press = (key: number) => tv(RemoteKey).handleSetRequest(key);
  await press(RemoteKey.PLAY_PAUSE);
  assert.deepEqual(last(), playback('pause'));
  await press(RemoteKey.SELECT);
  assert.deepEqual(last(), playback('start'));
  await press(RemoteKey.ARROW_RIGHT);
  assert.deepEqual(last(), playback('next'));
  await press(RemoteKey.ARROW_LEFT);
  assert.deepEqual(last(), playback('prev'));
  await press(RemoteKey.ARROW_UP);
  assert.deepEqual(last(), volume(8));
  await press(RemoteKey.ARROW_DOWN);
  assert.deepEqual(last(), volume(7));
  const sent = client.sent.length;
  await press(RemoteKey.INFORMATION);
  assert.equal(client.sent.length, sent, 'a key without a use does nothing');
});

test("the iPhone's volume buttons go step by step, pressed quickly too, and not below silence", async () => {
  const { box, client, speaker, last } = setup();
  box.apply({ online: true, volume: 50, volumeLevel: 7 });
  const press = (way: number) => speaker(VolumeSelector).handleSetRequest(way);
  await Promise.all([press(VolumeSelector.INCREMENT), press(VolumeSelector.INCREMENT)]);
  assert.deepEqual(client.sent.map((s) => s.command), [volume(8), volume(9)]);
  await speaker(Characteristic.Mute).handleSetRequest(true);
  assert.deepEqual(last(), volume(0));
  await press(VolumeSelector.DECREMENT);
  assert.deepEqual(last(), volume(0));
});

test('offline it does not respond; a failure is told by name', async () => {
  const { box, client, tv, speaker, warnings } = setup();
  box.apply({ online: true, playing: true });
  client.send = async () => {
    throw new Error('no connection');
  };
  await assert.rejects(tv(RemoteKey).handleSetRequest(RemoteKey.PLAY_PAUSE));
  await assert.rejects(speaker(VolumeSelector).handleSetRequest(0));
  assert.deepEqual(warnings, ['Kids Room, Kids Room: no connection', 'Kids Room, Kids Room Volume: no connection']);
  box.apply({ online: false });
  await assert.rejects(tv(Characteristic.Active).handleGetRequest());
});
