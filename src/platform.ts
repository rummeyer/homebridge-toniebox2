import type { API, DynamicPlatformPlugin, Logging, PlatformAccessory, PlatformConfig as HbConfig } from 'homebridge';

import { join } from 'node:path';

import { BoxAccessory } from './accessory.ts';
import { TonieAuth } from './auth.ts';
import { CloudClient } from './cloud.ts';
import type { CloudBox, TonieClient } from './client.ts';
import { errorMessage, UnavailableClient } from './client.ts';
import { parseConfig } from './config.ts';
import type { PlatformConfig } from './config.ts';
import { BoxController } from './controller.ts';
import { writeJsonFile } from './files.ts';
import { PLATFORM_NAME, PLUGIN_NAME } from './settings.ts';
import { normalizeBoxId } from './topics.ts';
import { ChapterLengths } from './lengths.ts';
import { Listening, LISTENING_FILE } from './listening.ts';
import type { TonieInfo } from './listening.ts';
import { Places } from './places.ts';
import { ReceiverAccessory } from './receiver.ts';
import { TrackCatalogue } from './tracks.ts';

/** Where the boxes and their settings are noted for the settings page. */
export const BOXES_FILE = 'toniebox2-boxes.json';

/** How long without a connection before the boxes count as offline. */
export const OFFLINE_AFTER_MS = 30_000;

/** Where the chapters of a content come from; the tonies catalogue, or a stand-in in the tests. */
export interface ChapterSource {
  chapters(audioId: number): Promise<number | undefined>;
  /** What the content and its chapters are called. */
  describe?(audioId: number): Promise<TonieInfo | undefined>;
}

/** What the platform works with, given in the tests instead of the tonies cloud. */
export interface PlatformParts {
  client?: TonieClient;
  catalogue?: ChapterSource;
  /** The chapter lengths learned; in the tests, without a file. */
  lengths?: ChapterLengths;
}

export class Toniebox2Platform implements DynamicPlatformPlugin {
  private readonly log: Logging;
  private readonly api: API;
  private readonly config: PlatformConfig;
  private readonly cached = new Map<string, PlatformAccessory>();
  private readonly boxes = new Map<string, BoxController>();
  private readonly client: TonieClient;
  private readonly catalogue: ChapterSource;
  private readonly lengths: ChapterLengths;
  /** Where each tonie was last, on whichever box; only with rememberChapter. */
  private readonly places: Places | undefined;
  private readonly listening: Listening;

  constructor(log: Logging, raw: HbConfig, api: API, parts: PlatformParts = {}) {
    this.log = log;
    this.api = api;
    this.config = parseConfig(raw);
    if (parts.client) {
      this.client = parts.client;
    } else if (this.hasAccount()) {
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

    this.catalogue =
      parts.catalogue ??
      new TrackCatalogue({
        file: join(api.user.storagePath(), 'toniebox2-tracks.json'),
        warn: (message) => log.warn(message),
      });
    this.lengths =
      parts.lengths ??
      new ChapterLengths({
        file: join(api.user.storagePath(), 'toniebox2-chapter-lengths.json'),
        warn: (message) => log.warn(message),
      });
    this.listening = new Listening({
      file: join(api.user.storagePath(), LISTENING_FILE),
      // A Creative-Tonie is the account's own; any other is in the catalogue.
      describe: async (tonie, contentId) => (await this.client.creativeInfo?.(tonie)) ?? this.catalogue.describe?.(contentId),
      warn: (message) => log.warn(message),
    });
    if (this.config.rememberChapter) {
      this.places = new Places({
        file: join(api.user.storagePath(), 'toniebox2-places.json'),
        warn: (message) => log.warn(message),
      });
    }
    this.client.on('state', (boxId, change) => {
      const box = this.boxes.get(boxId);
      if (!box) {
        return;
      }
      const before = box.state.contentId;
      const { online } = box.state;
      const idle = box.idleFor();
      const was = playbackLine(box.state);
      const endsBefore = box.state.chapterEndsAt;
      // Another content: its chapters are counted below; the light keeps what it showed meanwhile.
      if (change.contentId !== undefined && change.contentId !== before) {
        box.countingChapters = true;
      }
      box.apply(change);
      // Online or not, told when it changes: after how long without playing the box switches off.
      if (change.online !== undefined && change.online !== online) {
        const after = online && idle !== undefined ? `, after ${Math.round(idle / 60_000)} min without playing` : '';
        this.log.info(`The box is ${change.online ? 'online' : `offline${after}`}.`);
      }
      // How long the chapter playing is, learned for the chapter light's progress by time.
      const { contentId, chapter } = box.state;
      if (change.chapterLength && contentId !== undefined && chapter && this.lengths.learn(contentId, chapter, change.chapterLength)) {
        box.apply({ lengths: this.lengths.of(contentId) });
      }
      // What is playing, as the box tells it: one line when it changes — the chapter, playing or
      // not, played to the end — to follow what the lights and switches show.
      // A place moved within the chapter — slid, the box's own buttons — is told too, with where.
      const now = playbackLine(box.state);
      const moved = change.chapterEndsAt !== undefined && (endsBefore === undefined || Math.abs(change.chapterEndsAt - endsBefore) > MOVED_MS);
      if ((now !== was || moved) && ('chapter' in change || 'ended' in change || 'playing' in change)) {
        const shown = box.shownPercent();
        const light = box.state.ended || shown === undefined ? '' : ` — light ${shown} %`;
        this.log.info(`Playback: ${playbackLine(box.state, box.state.chapterLength ? box.position() : undefined)}${light}`);
      }
      // Another tonie, another story: how many chapters it has — from the
      // catalogue for a bought tonie, from the account for a Creative-Tonie.
      if (change.contentId !== undefined && change.contentId !== before) {
        box.countingChapters = true;
        box.apply({ chapters: undefined, lengths: this.lengths.of(change.contentId) });
        const contentId = change.contentId;
        const tonie = box.state.tonie;
        (async () => {
          let chapters = await this.catalogue.chapters(contentId);
          if (!chapters && tonie && this.client.creativeChapters) {
            chapters = await this.client.creativeChapters(tonie);
          }
          if (box.state.contentId === contentId) {
            box.countingChapters = false;
          }
          if (chapters && box.state.contentId === contentId) {
            box.apply({ chapters });
            this.log.debug(`Content ${contentId}: ${chapters} chapters.`);
          } else if (!chapters) {
            box.apply({});
            this.log.info(`No chapter count for content ${contentId}: the light Chapter stays at 1 %.`);
          }
        })().catch((error) => {
          if (box.state.contentId === contentId) {
            box.countingChapters = false;
            box.apply({});
          }
          this.log.warn(`Could not count the chapters of content ${contentId}: ${errorMessage(error)}`);
        });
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
    api.on('shutdown', () => {
      for (const box of this.boxes.values()) {
        box.close();
      }
      this.listening.close();
      void this.client.close();
    });
  }

  private hasAccount(): boolean {
    return Boolean(this.config.username && this.config.password);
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
    let receiver: ReceiverAccessory | undefined;
    const controller = new BoxController(boxId, this.client, (state) => {
      this.listening.track(boxId, state);
      view?.update(state);
      receiver?.update(state);
    });
    if (this.config.sleepTimerMinutes) {
      controller.sleepTimerSeconds = this.config.sleepTimerMinutes * 60;
    }
    controller.keepAwake = this.config.keepAwake;
    controller.places = this.places;
    // As the switch was last set, off at first; without the switch, off.
    controller.repeat = this.config.repeatSwitch && accessory.context.repeat === true;
    controller.keepRepeat = (on) => {
      accessory.context.repeat = on;
      this.api.updatePlatformAccessories([accessory]);
    };
    controller.repeatMs = this.config.repeatHours * 3_600_000;
    controller.warn = (message) => this.log.warn(message);
    controller.info = (message) => this.log.info(message);
    view = new BoxAccessory(this.api, accessory, controller, this.config, this.config.alarm, (message) => this.log.warn(message));
    if (this.config.audioReceiver) {
      receiver = this.receiver(accessory, boxId, controller);
    }
    this.boxes.set(boxId, controller);
  }

  /**
   * The box as an audio receiver, published as an accessory of its own: the Home app shows only
   * one per bridge. Homebridge does not cache such an accessory, so the name given to it in the
   * Home app is kept with the box's.
   */
  private receiver(box: PlatformAccessory, boxId: string, controller: BoxController): ReceiverAccessory {
    const uuid = this.api.hap.uuid.generate(`${PLUGIN_NAME}:${boxId}:receiver`);
    const accessory = new this.api.platformAccessory(box.displayName, uuid, this.api.hap.Categories.AUDIO_RECEIVER);
    const name = typeof box.context.receiverName === 'string' ? box.context.receiverName : box.displayName;
    const receiver = new ReceiverAccessory(this.api, accessory, controller, name, (message) => this.log.warn(message));
    receiver.keepName = (given) => {
      box.context.receiverName = given;
      this.api.updatePlatformAccessories([box]);
    };
    this.api.publishExternalAccessories(PLUGIN_NAME, [accessory]);
    return receiver;
  }

  /** Boxes known from before work at once, before the account is asked. */
  private start(): void {
    if (!this.hasAccount()) {
      // Without an account there are no boxes: those from before go.
      const stale = [...this.cached.values()];
      if (stale.length) {
        this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, stale);
        this.cached.clear();
      }
    }
    for (const accessory of this.cached.values()) {
      const boxId = typeof accessory.context.boxId === 'string' ? accessory.context.boxId : '';
      if (boxId) {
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
      await writeJsonFile(file, boxes.map((box) => ({ name: box.name, settings: box.settings ?? {} })));
    } catch (error) {
      this.log.debug(`Could not note the boxes: ${error}`);
    }
  }
}

/** How far the box's end of the chapter may move before the place counts as moved: its clock's jitter. */
const MOVED_MS = 2000;

/** The playback as one line: "chapter 3 of 14 at 6:04, playing", "ended"; the place if given, in ms. */
function playbackLine(s: { chapter?: number; chapters?: number; playing?: boolean; ended?: boolean }, placeMs?: number): string {
  if (s.ended) {
    return 'ended';
  }
  const chapter = s.chapter === undefined ? 'chapter ?' : `chapter ${s.chapter}${s.chapters ? ` of ${s.chapters}` : ''}`;
  const at = placeMs === undefined ? '' : ` at ${Math.floor(placeMs / 60_000)}:${String(Math.floor(placeMs / 1000) % 60).padStart(2, '0')}`;
  return `${chapter}${at}, ${s.playing ? 'playing' : 'not playing'}`;
}
