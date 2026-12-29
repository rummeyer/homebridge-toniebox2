import type { API, Characteristic, CharacteristicValue, PlatformAccessory, Service, WithUUID } from 'homebridge';

import type { BoxState } from './client.ts';
import { errorMessage } from './client.ts';
import type { AlarmConfig, Controls } from './config.ts';
import type { BoxController } from './controller.ts';
import { isLow } from './controller.ts';

/** After HomeKit set a value, how long until it is shown as the box has it. */
export const SNAP_BACK_MS = 300;

/** A characteristic shown from the box's state: read on request, pushed on change. */
interface Binding {
  service: Service;
  characteristic: WithUUID<new () => Characteristic>;
  /** Its value, or undefined while the box has not said. */
  value: (state: BoxState) => CharacteristicValue | undefined;
  /** What HomeKit is told before the box has said; undefined: the value it has, kept from before. */
  fallback: CharacteristicValue | undefined;
  last?: CharacteristicValue | typeof NOT_RESPONDING;
  /** Answers while the box is offline: the sensor Online, the Alarm, Repeat. */
  whileOffline?: boolean;
}

/** What a binding last told HomeKit while the box was offline: that it does not respond. */
const NOT_RESPONDING = Symbol('not responding');

/** What an accessory of a box shares, whatever its services: they show the box's state and set it. */
export abstract class BoundAccessory {
  protected readonly bindings: Binding[] = [];
  protected readonly api: API;
  readonly accessory: PlatformAccessory;
  protected readonly box: BoxController;
  private readonly warn: (message: string) => void;

  constructor(api: API, accessory: PlatformAccessory, box: BoxController, warn: (message: string) => void = () => {}) {
    this.api = api;
    this.accessory = accessory;
    this.box = box;
    this.warn = warn;
    const { Service, Characteristic } = api.hap;
    accessory
      .getService(Service.AccessoryInformation)!
      .setCharacteristic(Characteristic.Manufacturer, 'tonies')
      .setCharacteristic(Characteristic.Model, 'Toniebox 2')
      .setCharacteristic(Characteristic.SerialNumber, box.id);
  }

  /** Pushes to HomeKit what changed in the box's state; offline, that it does not respond. */
  update(state: BoxState): void {
    const offline = state.online === false;
    for (const binding of this.bindings) {
      if (offline && !binding.whileOffline) {
        if (binding.last !== NOT_RESPONDING) {
          binding.last = NOT_RESPONDING;
          binding.service.updateCharacteristic(binding.characteristic, this.notResponding());
        }
        continue;
      }
      // Back online with nothing new to tell — the chapters still being counted: what it showed.
      const value = binding.value(state) ?? (binding.last === NOT_RESPONDING ? binding.service.getCharacteristic(binding.characteristic).value ?? undefined : undefined);
      if (value !== undefined && value !== binding.last) {
        binding.last = value;
        binding.service.updateCharacteristic(binding.characteristic, value);
      }
    }
  }

  /** Shows a characteristic from the box's state and, given `set`, lets HomeKit change it. */
  protected bind(
    service: Service,
    characteristic: WithUUID<new () => Characteristic>,
    value: Binding['value'],
    fallback: CharacteristicValue | undefined,
    set?: (value: CharacteristicValue) => Promise<void>,
  ): void {
    const binding: Binding = { service, characteristic, value, fallback };
    this.bindings.push(binding);
    const handle = service.getCharacteristic(characteristic).onGet(() => {
      if (this.box.state.online === false && !binding.whileOffline) {
        throw this.notResponding();
      }
      const known = binding.value(this.box.state) ?? binding.fallback ?? service.getCharacteristic(characteristic).value;
      return known ?? 0;
    });
    if (set) {
      // What was asked may not be what the box can do — a chapter's share, a
      // volume step: once HomeKit has taken the value, it shows the box's own.
      handle.onSet(async (asked) => {
        await this.run(service, set, asked);
        setTimeout(() => {
          const actual = binding.value(this.box.state);
          if (actual !== undefined && actual !== asked) {
            binding.last = actual;
            service.updateCharacteristic(characteristic, actual);
          }
        }, SNAP_BACK_MS);
      });
    }
  }

  /** HomeKit's "not responding", for a box offline. */
  protected notResponding(): Error {
    return new this.api.hap.HapStatusError(this.api.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
  }

  /**
   * Runs what HomeKit asked. A failure — no connection, a chapter count not
   * known — is logged here and told to HomeKit as "not responding", rather
   * than thrown at Homebridge as the plugin's own error.
   */
  protected async run(service: Service, action: (value: CharacteristicValue) => Promise<void>, value: CharacteristicValue): Promise<void> {
    try {
      await action(value);
    } catch (error) {
      const { ConfiguredName } = this.api.hap.Characteristic;
      const named = service.testCharacteristic(ConfiguredName) ? service.getCharacteristic(ConfiguredName).value : undefined;
      const name = named || service.displayName || 'Speaker';
      this.warn(`${this.accessory.displayName}, ${String(name)}: ${errorMessage(error)}`);
      throw new this.api.hap.HapStatusError(this.api.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
    }
  }
}

/**
 * A Toniebox 2 in HomeKit:
 * - a light whose brightness is the volume (the Home app has no usable volume
 *   control for speakers), off meaning silent;
 * - a switch for play and pause;
 * - a light for the chapter: its brightness how far the story is by time, 1 % the
 *   first chapter, 100 % played to the end; set, it jumps there;
 * - switches for next and previous chapter and for starting over, which turn
 *   back off on their own; switches for repeat, the sleep timer and the wake-up alarm;
 * - sensors for the tonie on the box, for being online and for a low battery;
 * - the battery.
 * Volume, play, the Tonie sensor and battery are always there; the rest as the settings
 * say. While the box is offline — asleep, or the cloud out of reach — it does not respond:
 * what it showed would be what it was, not what it is. But the sensor Online, which says it,
 * the Alarm, which is set while it sleeps and given to it once it wakes, and Repeat, which is
 * the plugin's own.
 */
export class BoxAccessory extends BoundAccessory {
  /** The switches that turn themselves off: not responding with the rest while offline. */
  private readonly buttons: { service: Service; offline?: boolean }[] = [];

  constructor(
    api: API,
    accessory: PlatformAccessory,
    box: BoxController,
    controls: Controls,
    alarm?: AlarmConfig,
    warn?: (message: string) => void,
  ) {
    super(api, accessory, box, warn);
    const { Service, Characteristic } = api.hap;
    const { OccupancyDetected, ChargingState, StatusLowBattery } = Characteristic;
    const occupied = (yes: boolean | undefined) =>
      yes === undefined ? undefined : yes ? OccupancyDetected.OCCUPANCY_DETECTED : OccupancyDetected.OCCUPANCY_NOT_DETECTED;

    const volume = this.service(Service.Lightbulb, 'Volume', 'volume');
    this.bind(volume, Characteristic.On, (s) => (s.volume === undefined ? undefined : s.volume > 0), false, (v) =>
      box.setSound(Boolean(v)),
    );
    this.bind(volume, Characteristic.Brightness, (s) => s.volume, 0, (v) => box.setVolume(Number(v)));

    const playing = this.service(Service.Switch, 'Playback', 'playing');
    this.bind(playing, Characteristic.On, (s) => s.playing, false, (v) => box.setPlaying(Boolean(v)));

    // How far the story is: 0 % the first chapter, 100 % played to the end;
    // set, it jumps to the chapter. On and off play and pause.
    const chapter = this.optional(controls.chapterLight, Service.Lightbulb, 'Chapter', 'chapter');
    if (chapter) {
      this.bind(chapter, Characteristic.On, (s) => s.playing, false, (v) => box.setPlaying(Boolean(v)));
      this.bind(chapter, Characteristic.Brightness, () => box.shownPercent(), undefined, (v) =>
        box.setChapterPercent(Number(v)),
      );
    }

    // Repeat: the plugin's own, not the box's — it can be set while the box sleeps.
    const repeat = this.optional(controls.repeatSwitch, Service.Switch, 'Repeat', 'repeat');
    if (repeat) {
      this.bind(repeat, Characteristic.On, () => box.repeat, false, (v) => box.setRepeat(Boolean(v)));
      this.bindings.at(-1)!.whileOffline = true;
    }

    // The sleep timer, for the length set in the plugin's settings.
    const sleepTimer = this.optional(controls.sleepTimer, Service.Switch, 'Sleep Timer', 'sleep-timer');
    if (sleepTimer) {
      this.bind(sleepTimer, Characteristic.On, (s) => s.sleepTimer, false, (v) => box.setSleepTimer(Boolean(v)));
    }

    // The wake-up alarm: on sets it for the next alarm time, off clears it.
    const alarmSwitch = this.optional(controls.alarmSwitch && alarm !== undefined, Service.Switch, 'Alarm', 'alarm');
    if (alarmSwitch) {
      this.bind(alarmSwitch, Characteristic.On, (s) => s.alarm, false, (v) => box.setAlarm(Boolean(v), alarm));
      this.bindings.at(-1)!.whileOffline = true;
    }

    // A tonie on the box: a trigger for automations. Once called Figure.
    const figure = this.service(Service.OccupancySensor, 'Tonie', 'figure', 'Figure');
    this.bind(figure, OccupancyDetected, (s) => occupied(s.figure), OccupancyDetected.OCCUPANCY_NOT_DETECTED);

    // Whether the box is online: occupied while it is, free while it sleeps —
    // a sensor, so that going offline can start an automation.
    const online = this.optional(controls.onlineSensor, Service.OccupancySensor, 'Online', 'online');
    if (online) {
      this.bind(online, OccupancyDetected, (s) => occupied(s.online), OccupancyDetected.OCCUPANCY_DETECTED);
      this.bindings.at(-1)!.whileOffline = true;
    }

    // A low battery as a sensor: the Home app starts automations from a
    // sensor, never from a battery's status.
    const batteryLow = this.optional(controls.batterySensor, Service.OccupancySensor, 'Battery Low', 'battery-low');
    if (batteryLow) {
      this.bind(batteryLow, OccupancyDetected, (s) => occupied(s.battery === undefined ? undefined : isLow(s)), OccupancyDetected.OCCUPANCY_NOT_DETECTED);
    }

    this.button(controls.skipButtons, 'Next Chapter', 'next', () => box.next());
    this.button(controls.skipButtons, 'Previous Chapter', 'previous', () => box.previous());
    this.button(controls.restartButton, 'Start Over', 'restart', () => box.restart());

    const battery = accessory.getService(Service.Battery) ?? accessory.addService(Service.Battery);
    this.bind(battery, Characteristic.BatteryLevel, (s) => s.battery, 100);
    this.bind(
      battery,
      StatusLowBattery,
      (s) =>
        s.battery === undefined ? undefined : isLow(s) ? StatusLowBattery.BATTERY_LEVEL_LOW : StatusLowBattery.BATTERY_LEVEL_NORMAL,
      StatusLowBattery.BATTERY_LEVEL_NORMAL,
    );
    this.bind(
      battery,
      ChargingState,
      (s) => (s.charging === undefined ? undefined : s.charging ? ChargingState.CHARGING : ChargingState.NOT_CHARGING),
      ChargingState.NOT_CHARGING,
    );
  }

  /** As every accessory; the switches that turn themselves off with it. */
  override update(state: BoxState): void {
    super.update(state);
    const offline = state.online === false;
    for (const button of this.buttons) {
      if (offline !== Boolean(button.offline)) {
        button.offline = offline;
        if (offline) {
          button.service.updateCharacteristic(this.api.hap.Characteristic.On, this.notResponding());
        } else {
          button.service.updateCharacteristic(this.api.hap.Characteristic.On, false);
        }
      }
    }
  }

  /**
   * A service, named only when it is first added: a name given in the Home
   * app is kept across restarts. One still under the name `formerly`, as an
   * earlier version named it, gets the new name.
   */
  private service(type: WithUUID<typeof Service>, name: string, subtype: string, formerly?: string): Service {
    const existing = this.accessory.getServiceById(type, subtype);
    if (existing) {
      const { Characteristic } = this.api.hap;
      for (const characteristic of [Characteristic.Name, Characteristic.ConfiguredName]) {
        if (formerly && existing.testCharacteristic(characteristic) && existing.getCharacteristic(characteristic).value === formerly) {
          existing.setCharacteristic(characteristic, name);
        }
      }
      return existing;
    }
    const { Characteristic } = this.api.hap;
    const service = this.accessory.addService(type, name, subtype);
    service.setCharacteristic(Characteristic.Name, name);
    service.addOptionalCharacteristic(Characteristic.ConfiguredName);
    service.setCharacteristic(Characteristic.ConfiguredName, name);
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
    const button: { service: Service; offline?: boolean } = { service };
    this.buttons.push(button);
    service
      .getCharacteristic(Characteristic.On)
      .onGet(() => {
        if (this.box.state.online === false) {
          throw this.notResponding();
        }
        return false;
      })
      .onSet(async (value) => {
        if (!value) {
          return;
        }
        await this.run(service, action, value);
        setTimeout(() => service.updateCharacteristic(Characteristic.On, false), 500);
      });
  }
}
