import type { API, DynamicPlatformPlugin, Logging, PlatformAccessory, PlatformConfig as HbConfig } from 'homebridge';

import { rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { BoxAccessory } from './accessory.ts';
import { TonieAuth } from './auth.ts';
import { CloudClient } from './cloud.ts';
import type { TonieClient } from './client.ts';
import { UnavailableClient } from './client.ts';
import { parseConfig } from './config.ts';
import type { PlatformConfig } from './config.ts';
import type { CloudBox } from './client.ts';
import { BoxController } from './controller.ts';
import { PLATFORM_NAME, PLUGIN_NAME } from './settings.ts';
import { normalizeBoxId } from './topics.ts';
import { TrackCatalogue } from './tracks.ts';

/** Where the boxes and their settings are noted for the settings page. */
export const BOXES_FILE = 'toniebox2-boxes.json';

/** How long without a connection before the boxes count as offline. */
const OFFLINE_AFTER_MS = 30_000;

export class Toniebox2Platform implements DynamicPlatformPlugin {
  private readonly config: PlatformConfig;
  private readonly cached = new Map<string, PlatformAccessory>();
  private readonly boxes = new Map<string, BoxController>();
  private readonly client: TonieClient;
  private readonly catalogue: TrackCatalogue;

  constructor(
    private readonly log: Logging,
    raw: HbConfig,
    private readonly api: API,
  ) {
    this.config = parseConfig(raw);
    if (this.config.username && this.config.password) {
      const auth = new TonieAuth({
        username: this.config.username,
        password: this.config.password,
        file: join(api.user.storagePath(), 'toniebox2-auth.json'),
      });
      this.client = new CloudClient({
        token: () => auth.token(),
        expires: () => auth.expires(),
        boxIds: () => [...this.cached.values()].map((a) => String(a.context.boxId ?? '')).filter(Boolean),
        settings: this.config.settings,
        log,
      });
    } else {
      this.client = new UnavailableClient((message) => log.warn(message));
    }

    this.catalogue = new TrackCatalogue({
      file: join(api.user.storagePath(), 'toniebox2-tracks.json'),
      warn: (message) => log.warn(message),
    });
    this.client.on('state', (boxId, change) => {
      const box = this.boxes.get(boxId);
      if (!box) {
        return;
      }
      const before = box.state.contentId;
      box.apply(change);
      // Another tonie, another story: how many chapters it has — from the
      // catalogue for a bought tonie, from the account for a Creative-Tonie.
      if (change.contentId !== undefined && change.contentId !== before) {
        box.apply({ chapters: undefined });
        const contentId = change.contentId;
        const tonie = box.state.tonie;
        void (async () => {
          let chapters = await this.catalogue.chapters(contentId);
          if (!chapters && tonie && this.client.creativeChapters) {
            chapters = await this.client.creativeChapters(tonie);
          }
          if (chapters && box.state.contentId === contentId) {
            box.apply({ chapters });
          } else if (!chapters) {
            this.log.debug(`No chapter count for content ${contentId}.`);
          }
        })();
      }
    });
    this.client.on('boxes', (boxes) => this.reconcile(boxes));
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

  /** The same box keeps the same accessory, and with it its automations. */
  private uuid(boxId: string): string {
    return this.api.hap.uuid.generate(`${PLUGIN_NAME}:${boxId}`);
  }

  /** Puts a box's accessory to work: its controller and its services. */
  private attach(accessory: PlatformAccessory, boxId: string): void {
    if (this.boxes.has(boxId)) {
      return;
    }
    let view: BoxAccessory | undefined;
    const controller = new BoxController(boxId, this.client, (state) => view?.update(state));
    if (this.config.sleepTimerMinutes) {
      controller.sleepTimerSeconds = this.config.sleepTimerMinutes * 60;
    }
    view = new BoxAccessory(this.api, accessory, controller, this.config);
    this.boxes.set(boxId, controller);
  }

  /** Boxes known from before work at once, before the account is asked. */
  private start(): void {
    if (!this.config.username || !this.config.password) {
      const stale = [...this.cached.values()];
      if (stale.length) {
        this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, stale);
      }
    }
    for (const accessory of this.cached.values()) {
      const boxId = typeof accessory.context.boxId === 'string' ? accessory.context.boxId : '';
      if (boxId && this.config.username) {
        this.attach(accessory, boxId);
      }
    }
    this.client.connect().catch((error) => this.log.error(`Could not connect: ${error}`));
  }

  /** The account's boxes: each one an accessory, those no longer there removed. */
  private reconcile(boxes: CloudBox[]): void {
    void this.noteBoxes(boxes);
    const wanted = new Set<string>();
    for (const box of boxes) {
      const boxId = normalizeBoxId(box.mac);
      const uuid = this.uuid(boxId);
      wanted.add(uuid);
      let accessory = this.cached.get(uuid);
      if (!accessory) {
        accessory = new this.api.platformAccessory(box.name, uuid);
        accessory.context.boxId = boxId;
        this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
        this.cached.set(uuid, accessory);
        this.log.info(`Added ${box.name}.`);
      } else if (accessory.context.boxId !== boxId) {
        accessory.context.boxId = boxId;
        this.api.updatePlatformAccessories([accessory]);
      }
      this.attach(accessory, boxId);
    }
    const stale = [...this.cached.values()].filter((a) => !wanted.has(a.UUID));
    if (stale.length) {
      this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, stale);
      for (const accessory of stale) {
        this.cached.delete(accessory.UUID);
        this.boxes.delete(String(accessory.context.boxId ?? ''));
      }
      this.log.info(`Removed ${stale.map((a) => a.displayName).join(', ')}: no longer in the account.`);
    }
  }

  /** The boxes and their settings, for the settings page to show. */
  private async noteBoxes(boxes: CloudBox[]): Promise<void> {
    const file = join(this.api.user.storagePath(), BOXES_FILE);
    try {
      const data = boxes.map((box) => ({ name: box.name, settings: box.settings ?? {} }));
      await writeFile(`${file}.tmp`, JSON.stringify(data, null, 2));
      await rename(`${file}.tmp`, file);
    } catch (error) {
      this.log.debug(`Could not note the boxes: ${error}`);
    }
  }
}
