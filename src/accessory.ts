import type { API, CharacteristicValue, PlatformAccessory, Service, WithUUID } from 'homebridge';

import type { BoxState } from './client.ts';
import type { Controls } from './config.ts';
import type { BoxController } from './controller.ts';
import { chapterPercent } from './controller.ts';

/**
 * A Toniebox 2 in HomeKit:
 * - a light whose brightness is the volume (the Home app has no usable volume
 *   control for speakers), off meaning silent;
 * - a switch for play and pause;
 * - a light for the chapter: its brightness how far the story is, 100 % the
 *   last chapter; set, it jumps there;
 * - switches for next and previous chapter and for starting over, which turn
 *   back off on their own; a sleep timer switch;
 * - sensors for the figure and for being online;
 * - the battery.
 * Volume, play, figure and battery are always there; the rest as the settings say.
 * Characteristics read from the controller's state, the last known values
 * while the box is offline — the accessory stays responsive, and the sensor
 * Online says that the box sleeps.
 */
export class BoxAccessory {
  private readonly volume: Service;
  private readonly playing: Service;
  private readonly chapter?: Service;
  private readonly sleepTimer?: Service;
  private readonly figure: Service;
  private readonly online?: Service;
  private readonly battery: Service;

  constructor(
    private readonly api: API,
    readonly accessory: PlatformAccessory,
    private readonly box: BoxController,
    controls: Controls,
  ) {
    const { Service, Characteristic } = api.hap;

    accessory
      .getService(Service.AccessoryInformation)!
      .setCharacteristic(Characteristic.Manufacturer, 'tonies')
      .setCharacteristic(Characteristic.Model, 'Toniebox 2')
      .setCharacteristic(Characteristic.SerialNumber, box.id);

    this.volume = this.service(Service.Lightbulb, 'Volume', 'volume');
    this.volume
      .getCharacteristic(Characteristic.On)
      .onGet(() => this.read((s) => (s.volume ?? 0) > 0))
      .onSet((value) => box.setSound(Boolean(value)));
    this.volume
      .getCharacteristic(Characteristic.Brightness)
      .onGet(() => this.read((s) => s.volume ?? 0))
      .onSet((value) => box.setVolume(Number(value)));

    // How far the story is: brightness the chapter's share, 100 % the last;
    // set, it jumps to the chapter. On and off play and pause.
    this.chapter = this.optional(controls.chapterLight, Service.Lightbulb, 'Chapter', 'chapter');
    this.chapter
      ?.getCharacteristic(Characteristic.On)
      .onGet(() => this.read((s) => s.playing ?? false))
      .onSet((value) => box.setPlaying(Boolean(value)));
    this.chapter
      ?.getCharacteristic(Characteristic.Brightness)
      .onGet(() => this.read((s) => chapterPercent(s.chapter, s.chapters)))
      .onSet((value) => box.setChapterPercent(Number(value)));

    this.playing = this.service(Service.Switch, 'Playback', 'playing');
    this.playing
      .getCharacteristic(Characteristic.On)
      .onGet(() => this.read((s) => s.playing ?? false))
      .onSet((value) => box.setPlaying(Boolean(value)));

    // The sleep timer, for the length set in the tonies app.
    this.sleepTimer = this.optional(controls.sleepTimer, Service.Switch, 'Sleep Timer', 'sleep-timer');
    this.sleepTimer
      ?.getCharacteristic(Characteristic.On)
      .onGet(() => this.read((s) => s.sleepTimer ?? false))
      .onSet((value) => box.setSleepTimer(Boolean(value)));

    // A figure on the box: a trigger for automations.
    this.figure = this.service(Service.OccupancySensor, 'Figure', 'figure');
    this.figure
      .getCharacteristic(Characteristic.OccupancyDetected)
      .onGet(() =>
        this.read((s) =>
          s.figure ? Characteristic.OccupancyDetected.OCCUPANCY_DETECTED : Characteristic.OccupancyDetected.OCCUPANCY_NOT_DETECTED,
        ),
      );

    // Whether the box is online: occupied while it is, free while it sleeps —
    // a sensor, so that going offline can start an automation.
    // An older version had it as a contact sensor.
    const contact = accessory.getServiceById(Service.ContactSensor, 'online');
    if (contact) {
      accessory.removeService(contact);
    }
    this.online = this.optional(controls.onlineSensor, Service.OccupancySensor, 'Online', 'online');
    this.online
      ?.getCharacteristic(Characteristic.OccupancyDetected)
      .onGet(() => onlineState(box.state, Characteristic.OccupancyDetected));

    this.button(controls.skipButtons, 'Next Chapter', 'next', () => box.next());
    this.button(controls.skipButtons, 'Previous Chapter', 'previous', () => box.previous());
    this.button(controls.restartButton, 'Start Over', 'restart', () => box.restart());

    this.battery = accessory.getService(Service.Battery) ?? accessory.addService(Service.Battery);
    this.battery
      .getCharacteristic(Characteristic.BatteryLevel)
      .onGet(() => this.read((s) => s.battery ?? 100));
    this.battery
      .getCharacteristic(Characteristic.StatusLowBattery)
      .onGet(() => this.read((s) => lowBattery(s, Characteristic.StatusLowBattery)));
    this.battery
      .getCharacteristic(Characteristic.ChargingState)
      .onGet(() =>
        this.read((s) =>
          s.charging ? Characteristic.ChargingState.CHARGING : Characteristic.ChargingState.NOT_CHARGING,
        ),
      );
  }

  /** Pushes the box's state to HomeKit. */
  update(state: BoxState): void {
    const { Characteristic } = this.api.hap;
    if (state.volume !== undefined) {
      this.volume.updateCharacteristic(Characteristic.On, state.volume > 0);
      this.volume.updateCharacteristic(Characteristic.Brightness, state.volume);
    }
    if (state.playing !== undefined) {
      this.playing.updateCharacteristic(Characteristic.On, state.playing);
      this.chapter?.updateCharacteristic(Characteristic.On, state.playing);
    }
    if (state.chapter !== undefined || state.chapters !== undefined) {
      this.chapter?.updateCharacteristic(Characteristic.Brightness, chapterPercent(state.chapter, state.chapters));
    }
    if (state.sleepTimer !== undefined) {
      this.sleepTimer?.updateCharacteristic(Characteristic.On, state.sleepTimer);
    }
    if (state.figure !== undefined) {
      this.figure.updateCharacteristic(
        Characteristic.OccupancyDetected,
        state.figure ? Characteristic.OccupancyDetected.OCCUPANCY_DETECTED : Characteristic.OccupancyDetected.OCCUPANCY_NOT_DETECTED,
      );
    }
    if (state.online !== undefined) {
      this.online?.updateCharacteristic(Characteristic.OccupancyDetected, onlineState(state, Characteristic.OccupancyDetected));
    }
    if (state.battery !== undefined) {
      this.battery.updateCharacteristic(Characteristic.BatteryLevel, state.battery);
      this.battery.updateCharacteristic(
        Characteristic.StatusLowBattery,
        lowBattery(state, Characteristic.StatusLowBattery),
      );
    }
    if (state.charging !== undefined) {
      this.battery.updateCharacteristic(
        Characteristic.ChargingState,
        state.charging ? Characteristic.ChargingState.CHARGING : Characteristic.ChargingState.NOT_CHARGING,
      );
    }
  }

  private read<T extends CharacteristicValue>(pick: (state: BoxState) => T): T {
    return pick(this.box.state);
  }

  /**
   * A service, named only when it is first added: a name given in the Home
   * app is kept across restarts.
   */
  private service(type: WithUUID<typeof Service>, name: string, subtype: string): Service {
    const existing = this.accessory.getServiceById(type, subtype);
    if (existing) {
      // Early versions named the controls in German: those names, if still
      // as given, become the English ones; a name chosen in the Home app stays.
      const { Characteristic } = this.api.hap;
      const german = GERMAN_NAMES[subtype];
      for (const characteristic of [Characteristic.Name, Characteristic.ConfiguredName]) {
        if (german && existing.testCharacteristic(characteristic) && existing.getCharacteristic(characteristic).value === german) {
          existing.setCharacteristic(characteristic, name);
        }
      }
      return existing;
    }
    const service = this.accessory.addService(type, name, subtype);
    service.setCharacteristic(this.api.hap.Characteristic.Name, name);
    service.addOptionalCharacteristic(this.api.hap.Characteristic.ConfiguredName);
    service.setCharacteristic(this.api.hap.Characteristic.ConfiguredName, name);
    return service;
  }

  /** A control the settings can leave out: added if wanted, else removed if there. */
  private optional(wanted: boolean, type: WithUUID<typeof Service>, name: string, subtype: string): Service | undefined {
    if (wanted) {
      return this.service(type, name, subtype);
    }
    const old = this.accessory.getServiceById(type, subtype);
    if (old) {
      this.accessory.removeService(old);
    }
    return undefined;
  }

  /** A switch that runs an action and turns itself back off. */
  private button(wanted: boolean, name: string, subtype: string, action: () => Promise<void>): void {
    const { Characteristic } = this.api.hap;
    const service = this.optional(wanted, this.api.hap.Service.Switch, name, subtype);
    if (!service) {
      return;
    }
    service
      .getCharacteristic(Characteristic.On)
      .onGet(() => false)
      .onSet(async (value) => {
        if (!value) {
          return;
        }
        await action();
        setTimeout(() => service.updateCharacteristic(Characteristic.On, false), 500);
      });
  }
}

/** The names early versions gave, by subtype. */
const GERMAN_NAMES: Record<string, string> = {
  volume: 'Lautst\u00e4rke',
  chapter: 'Kapitel',
  playing: 'Wiedergabe',
  'sleep-timer': 'Schlaf-Timer',
  figure: 'Figur',
  next: 'N\u00e4chstes Kapitel',
  previous: 'Voriges Kapitel',
  restart: 'Von vorn',
};

/** Online is occupied; free while the box is offline. */
function onlineState(state: BoxState, occupancy: { OCCUPANCY_DETECTED: number; OCCUPANCY_NOT_DETECTED: number }): number {
  return state.online === false ? occupancy.OCCUPANCY_NOT_DETECTED : occupancy.OCCUPANCY_DETECTED;
}

/** Battery below 20 % and not charging counts as low. */
export const LOW_BATTERY = 20;

function lowBattery(state: BoxState, status: { BATTERY_LEVEL_LOW: number; BATTERY_LEVEL_NORMAL: number }): number {
  return state.battery !== undefined && state.battery < LOW_BATTERY && !state.charging
    ? status.BATTERY_LEVEL_LOW
    : status.BATTERY_LEVEL_NORMAL;
}
