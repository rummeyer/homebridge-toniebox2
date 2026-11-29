import type { API, DynamicPlatformPlugin, Logging, PlatformAccessory, PlatformConfig as HbConfig } from 'homebridge';

import { join } from 'node:path';

import { BoxAccessory } from './accessory.ts';
import { TonieAuth } from './auth.ts';
import { CloudClient } from './cloud.ts';
import type { TonieClient } from './client.ts';
import { UnavailableClient } from './client.ts';
import { parseConfig } from './config.ts';
import type { PlatformConfig } from './config.ts';
import { BoxController } from './controller.ts';
import { PLATFORM_NAME, PLUGIN_NAME } from './settings.ts';

/** How long without a connection before the boxes count as offline. */
const OFFLINE_AFTER_MS = 30_000;

export class Toniebox2Platform implements DynamicPlatformPlugin {
  private readonly config: PlatformConfig;
  private readonly cached = new Map<string, PlatformAccessory>();
  private readonly boxes = new Map<string, BoxController>();
  private readonly client: TonieClient;

  constructor(
    private readonly log: Logging,
    raw: HbConfig,
    private readonly api: API,
  ) {
    this.config = parseConfig(raw, (message) => log.warn(message));
    if (this.config.username && this.config.password) {
      const auth = new TonieAuth({
        username: this.config.username,
        password: this.config.password,
        file: join(api.user.storagePath(), 'toniebox2-auth.json'),
      });
      this.client = new CloudClient({
        token: () => auth.token(),
        expires: () => auth.expires(),
        boxIds: this.config.boxes.map((b) => b.id),
        log,
      });
    } else {
      this.client = new UnavailableClient((message) => log.warn(message));
    }

    this.client.on('state', (boxId, change) => this.boxes.get(boxId)?.apply(change));
    // A short break — a reconnect — does not make HomeKit say "not responding":
    // the boxes count as offline only after OFFLINE_AFTER_MS without a connection.
    let offline: NodeJS.Timeout | undefined;
    this.client.on('connected', () => {
      clearTimeout(offline);
      offline = undefined;
      log.debug('Connected to the tonies cloud.');
    });
    this.client.on('disconnected', (reason) => {
      log.debug(`Disconnected from the tonies cloud: ${reason}`);
      offline ??= setTimeout(() => {
        log.warn('No connection to the tonies cloud; the boxes count as offline.');
        for (const box of this.boxes.values()) {
          box.apply({ online: false });
        }
      }, OFFLINE_AFTER_MS);
    });

    api.on('didFinishLaunching', () => this.start());
    api.on('shutdown', () => void this.client.close());
  }

  /** Homebridge hands back accessories restored from its cache. */
  configureAccessory(accessory: PlatformAccessory): void {
    this.cached.set(accessory.UUID, accessory);
  }

  private start(): void {
    const wanted = new Set<string>();
    for (const box of this.config.boxes) {
      const uuid = this.api.hap.uuid.generate(`${PLUGIN_NAME}:${box.id}`);
      wanted.add(uuid);
      let accessory = this.cached.get(uuid);
      if (!accessory) {
        accessory = new this.api.platformAccessory(box.name, uuid);
        this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
        this.log.info(`Added ${box.name}.`);
      }
      let view: BoxAccessory | undefined;
      const controller = new BoxController(box.id, this.client, (state) => view?.update(state));
      view = new BoxAccessory(this.api, accessory, controller, this.config.skipButtons);
      this.boxes.set(box.id, controller);
    }

    const stale = [...this.cached.values()].filter((a) => !wanted.has(a.UUID));
    if (stale.length) {
      this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, stale);
      this.log.info(`Removed ${stale.map((a) => a.displayName).join(', ')}.`);
    }

    this.client.connect().catch((error) => this.log.error(`Could not connect: ${error}`));
  }
}
