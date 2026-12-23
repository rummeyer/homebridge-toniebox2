import assert from 'node:assert/strict';
import { test } from 'node:test';

import * as hap from '@homebridge/hap-nodejs';
import type { API, PlatformAccessory } from 'homebridge';

import { BoxAccessory, SNAP_BACK_MS } from '../src/accessory.ts';
import type { AlarmConfig } from '../src/config.ts';
import { BoxController } from '../src/controller.ts';
import { FakeClient } from './fake-client.ts';

const ALL = { chapterLight: true, skipButtons: true, restartButton: true, repeatSwitch: true, sleepTimer: true, alarmSwitch: true, onlineSensor: true, batterySensor: true };
const api = { hap } as unknown as API;
const { Characteristic, Service } = hap;

function setup(controls = ALL, alarm?: AlarmConfig) {
  const client = new FakeClient();
  const accessory = new hap.Accessory('Kids Room', hap.uuid.generate('test')) as unknown as PlatformAccessory;
  let view: BoxAccessory | undefined;
  const box = new BoxController('6C1DEB001122', client, (state) => view?.update(state));
  view = new BoxAccessory(api, accessory, box, controls, alarm);
  return { client, accessory, box };
}

const get = (accessory: PlatformAccessory, subtype: string, type: typeof hap.Service, c: typeof hap.Characteristic) =>
  accessory.getServiceById(type as never, subtype)!.getCharacteristic(c as never).value;

test('every control is there by default, none of the optional ones when left out', () => {
  const subtypes = (a: PlatformAccessory) => a.services.map((s) => s.subtype).filter(Boolean).sort();
  assert.deepEqual(subtypes(setup().accessory), ['battery-low', 'chapter', 'figure', 'next', 'online', 'playing', 'previous', 'repeat', 'restart', 'sleep-timer', 'volume']);
  const none = { chapterLight: false, skipButtons: false, restartButton: false, repeatSwitch: false, sleepTimer: false, alarmSwitch: false, onlineSensor: false, batterySensor: false };
  assert.deepEqual(subtypes(setup(none).accessory), ['figure', 'playing', 'volume']);
});

test("the box's state reaches HomeKit", () => {
  const { accessory, box } = setup();
  box.apply({ volume: 40, playing: true, figure: true, chapter: 7, chapters: 14, battery: 8, charging: false });
  assert.equal(get(accessory, 'volume', Service.Lightbulb, Characteristic.Brightness), 40);
  assert.equal(get(accessory, 'volume', Service.Lightbulb, Characteristic.On), true);
  assert.equal(get(accessory, 'playing', Service.Switch, Characteristic.On), true);
  assert.equal(get(accessory, 'chapter', Service.Lightbulb, Characteristic.Brightness), 43);
  assert.equal(get(accessory, 'figure', Service.OccupancySensor, Characteristic.OccupancyDetected), 1);
  const battery = accessory.getService(Service.Battery as never)!;
  assert.equal(battery.getCharacteristic(Characteristic.BatteryLevel as never).value, 8);
  assert.equal(battery.getCharacteristic(Characteristic.StatusLowBattery as never).value, 1);
  assert.equal(get(accessory, 'battery-low', Service.OccupancySensor, Characteristic.OccupancyDetected), 1);
  box.apply({ charging: true });
  assert.equal(get(accessory, 'battery-low', Service.OccupancySensor, Characteristic.OccupancyDetected), 0, 'not low while charging');
  box.apply({ chapter: 14 });
  assert.equal(get(accessory, 'chapter', Service.Lightbulb, Characteristic.Brightness), 93, 'the last chapter playing');
  box.apply({ ended: true, playing: false });
  assert.equal(get(accessory, 'chapter', Service.Lightbulb, Characteristic.Brightness), 100, 'played to the end');
  box.apply({ online: false });
  assert.equal(get(accessory, 'online', Service.OccupancySensor, Characteristic.OccupancyDetected), 0);
  assert.equal(box.state.playing, false, 'an offline box plays nothing');
});

test('offline, the box does not respond — but the sensor Online and the Alarm; back online, it shows what it is', async () => {
  const alarm = { time: '07:00', tone: null, volume: 100, morningLight: true };
  const { accessory, box } = setup(ALL, alarm);
  box.apply({ online: true, volume: 40, playing: true, chapter: 7, chapters: 14, battery: 50 });
  const read = (subtype: string, type: typeof hap.Service, c: typeof hap.Characteristic) =>
    accessory.getServiceById(type as never, subtype)!.getCharacteristic(c as never).handleGetRequest();
  // HAP turns the error thrown into its status, as HomeKit gets it.
  const notResponding = (status: unknown) => status === hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE;
  box.apply({ online: false });
  for (const [subtype, type, c] of [
    ['volume', Service.Lightbulb, Characteristic.Brightness],
    ['playing', Service.Switch, Characteristic.On],
    ['chapter', Service.Lightbulb, Characteristic.Brightness],
    ['next', Service.Switch, Characteristic.On],
    ['figure', Service.OccupancySensor, Characteristic.OccupancyDetected],
  ] as const) {
    await assert.rejects(read(subtype, type, c), notResponding, subtype);
  }
  await assert.rejects(accessory.getService(Service.Battery as never)!.getCharacteristic(Characteristic.BatteryLevel as never).handleGetRequest(), notResponding, 'battery');
  assert.equal(await read('online', Service.OccupancySensor, Characteristic.OccupancyDetected), 0, 'Online says it sleeps');
  assert.equal(await read('alarm', Service.Switch, Characteristic.On), false, 'the Alarm can be set meanwhile');
  box.apply({ online: true });
  assert.equal(await read('volume', Service.Lightbulb, Characteristic.Brightness), 40);
  assert.equal(await read('chapter', Service.Lightbulb, Characteristic.Brightness), 43);
  assert.equal(await read('next', Service.Switch, Characteristic.On), false);
  assert.equal(get(accessory, 'volume', Service.Lightbulb, Characteristic.Brightness), 40, 'told again');
});

test('HomeKit sets the volume and the playback', async () => {
  const { accessory, client } = setup();
  const service = (subtype: string, type: typeof hap.Service) => accessory.getServiceById(type as never, subtype)!;
  await service('volume', Service.Lightbulb).getCharacteristic(Characteristic.Brightness as never).handleSetRequest(50);
  await service('playing', Service.Switch).getCharacteristic(Characteristic.On as never).handleSetRequest(false);
  assert.deepEqual(
    client.sent.map((s) => s.command),
    [
      { topic: 'toniebox/app-control/volume', payload: { level: 7 } },
      { topic: 'toniebox/app-control/playback', payload: { action: 'pause' } },
    ],
  );
});

test('the Alarm switch only with an alarm time', () => {
  const has = (a: PlatformAccessory) => a.services.some((s) => s.subtype === 'alarm');
  assert.equal(has(setup().accessory), false);
  assert.equal(has(setup(ALL, { time: '07:00', tone: null, volume: 100, morningLight: true }).accessory), true);
});

test('a chapter light slid to between chapters shows the chapter it is', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { accessory, box, client } = setup();
  box.apply({ chapter: 1, chapters: 4 });
  const brightness = accessory.getServiceById(Service.Lightbulb as never, 'chapter')!.getCharacteristic(Characteristic.Brightness as never);
  await brightness.handleSetRequest(10);
  assert.deepEqual(client.sent, [], 'still chapter 1');
  t.mock.timers.tick(SNAP_BACK_MS);
  assert.equal(brightness.value, 1, 'the first chapter is 1 %');
  await brightness.handleSetRequest(60);
  t.mock.timers.tick(SNAP_BACK_MS);
  assert.deepEqual(client.sent.at(-1)?.command.payload, { action: 'setPosition', chapter: 2, ms: 0 });
  assert.equal(brightness.value, 50, 'chapter 3 of 4');
});

test('the sensor once named Figure is Tonie, a name of your own kept', () => {
  const { accessory } = setup();
  const sensor = accessory.getServiceById(Service.OccupancySensor as never, 'figure')!;
  assert.equal(sensor.getCharacteristic(Characteristic.ConfiguredName as never).value, 'Tonie');
  sensor.setCharacteristic(Characteristic.ConfiguredName as never, 'Figure');
  new BoxAccessory(api, accessory, new BoxController('x', new FakeClient()), ALL);
  assert.equal(sensor.getCharacteristic(Characteristic.ConfiguredName as never).value, 'Tonie');
  sensor.setCharacteristic(Characteristic.ConfiguredName as never, 'Story');
  new BoxAccessory(api, accessory, new BoxController('x', new FakeClient()), ALL);
  assert.equal(sensor.getCharacteristic(Characteristic.ConfiguredName as never).value, 'Story');
});

test('a command that fails is logged and told to HomeKit as not responding', async () => {
  const warned: string[] = [];
  const client = new FakeClient();
  const accessory = new hap.Accessory('Kids Room', hap.uuid.generate('fails')) as unknown as PlatformAccessory;
  const box = new BoxController('6C1DEB001122', client);
  new BoxAccessory(api, accessory, box, ALL, undefined, (m) => warned.push(m));
  client.fail = true;
  const playing = accessory.getServiceById(Service.Switch as never, 'playing')!.getCharacteristic(Characteristic.On as never);
  await assert.rejects(playing.handleSetRequest(true), (error) => error === hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
  assert.deepEqual(warned, ['Kids Room, Playback: offline']);
});

test('the battery is low below 10 %, not at 15 %', () => {
  const { accessory, box } = setup();
  box.apply({ battery: 15, charging: false });
  assert.equal(get(accessory, 'battery-low', Service.OccupancySensor, Characteristic.OccupancyDetected), 0);
  box.apply({ battery: 9 });
  assert.equal(get(accessory, 'battery-low', Service.OccupancySensor, Characteristic.OccupancyDetected), 1);
});
