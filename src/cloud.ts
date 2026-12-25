import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';

import mqtt from 'mqtt';
import type { IClientOptions, MqttClient } from 'mqtt';

import { LoginRefused } from './auth.ts';
import type { BoxSettings } from './config.ts';
import { currentSettings, settingsPatch } from './config.ts';
import type { BoxState, ClientEvents, CloudBox, TonieClient } from './client.ts';
import { errorMessage } from './client.ts';
import { parseState } from './state.ts';
import type { TonieInfo } from './listening.ts';
import type { Command } from './topics.ts';
import { normalizeBoxId, parseTopic, wireSubscription, wireTopic } from './topics.ts';

export const MQTT_URL = 'wss://ici.tonie.cloud:443/';
export const API_URL = 'https://api.tonie.cloud/v2';
/** Where the boxes are listed: the same API under two names, tried in turn. */
export const API_URLS = [API_URL, 'https://api.prod.tcs.toys/v2'];

/** Picks name and MAC from a box the cloud listed: `macAddress`, or another field named so. */
export function cloudBox(raw: Record<string, unknown>): CloudBox | undefined {
  const key =
    Object.keys(raw).find((k) => /^mac/i.test(k) && typeof raw[k] === 'string') ??
    Object.keys(raw).find((k) => /mac/i.test(k) && typeof raw[k] === 'string');
  const mac = key ? String(raw[key]) : undefined;
  if (!mac) {
    return undefined;
  }
  const name = typeof raw.name === 'string' ? raw.name : 'Toniebox';
  return { name, mac };
}

/** Waits between reconnects: 5 s, doubling, at most 5 minutes. */
export function backoff(attempt: number): number {
  return Math.min(300_000, 5_000 * 2 ** Math.max(0, attempt));
}

/** MQTT 5 reason codes that mean the login was refused: no point retrying. */
const REFUSED = new Set([134, 135, 138]);

/** Renew the connection this long before its token runs out. */
export const RENEW_BEFORE_MS = 90_000;

export interface CloudOptions {
  token: () => Promise<string>;
  /** When the token last handed out runs out, ms since the epoch. */
  expires?: () => number;
  /** Boxes known from before — HomeKit's cache — until the account lists its own; read at connecting. */
  boxIds?: string[] | (() => string[]);
  /** Settings every box is given at the start; those it has already are left alone. */
  settings?: BoxSettings;
  log: { info(m: string): void; warn(m: string): void; error(m: string): void; debug(m: string): void };
  /** For tests. */
  connect?: (url: string, options: IClientOptions) => MqttClient;
  fetch?: typeof fetch;
}

/**
 * The tonies cloud over MQTT 5: signs in with the account's user ID and access
 * token, subscribes to every box of the account, turns state messages into
 * BoxState and publishes commands. Reconnects with a growing pause, with a
 * fresh token each time, and stops for good when the login is refused.
 */
export class CloudClient extends EventEmitter<ClientEvents> implements TonieClient {
  private client?: MqttClient;
  private userId?: string;
  private attempt = 0;
  private timer?: NodeJS.Timeout;
  private closed = false;
  private connectedAt = 0;
  private renewTimer?: NodeJS.Timeout;
  private households: string[] = [];
  private creative?: { at: number; tonies: Map<string, { count: number; info: TonieInfo }> };
  private everConnected = false;
  private readonly logged = new Set<string>();
  private readonly options: CloudOptions;
  private boxIds: string[];
  /** A box's ID (normalized) → the ID as the cloud writes it. */
  private readonly wireIds = new Map<string, string>();
  /** A box's ID (normalized) → its path in the tonies API. */
  private readonly paths = new Map<string, string>();
  private discovered = false;

  constructor(options: CloudOptions) {
    super();
    this.options = options;
    this.boxIds = [];
  }

  async connect(): Promise<void> {
    if (this.closed) {
      return;
    }
    if (!this.discovered) {
      const known = this.options.boxIds;
      this.boxIds = (typeof known === 'function' ? known() : (known ?? [])).map(normalizeBoxId);
    }
    try {
      const token = await this.options.token();
      this.userId ??= await this.fetchUserId(token);
      if (!this.discovered) {
        this.discovered = true;
        await this.discover(token);
      }
      this.open(token);
    } catch (error) {
      if (error instanceof LoginRefused) {
        this.options.log.error(`${error.message}`);
        this.closed = true;
        return;
      }
      this.options.log.warn(`Could not connect: ${errorMessage(error)}`);
      this.retry();
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    clearTimeout(this.timer);
    clearTimeout(this.renewTimer);
    await this.client?.endAsync().catch(() => {});
  }

  async send(boxId: string, command: Command): Promise<void> {
    if (!this.client?.connected) {
      throw new Error('not connected to the tonies cloud');
    }
    await this.client.publishAsync(wireTopic(this.wireId(boxId), command.topic), JSON.stringify(command.payload), {
      qos: 0,
    });
  }

  /**
   * Writes the box's headphone volume limit back as it is: the box counts a change of its
   * settings as use, and no other command that is not heard. Not a brightness of its light ring,
   * by day or at bedtime: either has the ring light up. Read first, each time: it may have been
   * changed in the tonies app.
   */
  async keepAwake(boxId: string): Promise<void> {
    const path = this.paths.get(normalizeBoxId(boxId));
    if (!path) {
      throw new Error('the box is not in the list of the account');
    }
    const token = await this.options.token();
    const { maxHeadphoneVolume } = currentSettings(((await this.api(path, token)) ?? {}) as Record<string, unknown>);
    if (maxHeadphoneVolume === undefined) {
      throw new Error('the account tells no headphone volume limit of it');
    }
    await this.api(path, token, 'PATCH', { maxHeadphoneVolume });
    this.options.log.debug(`Keep awake: headphone volume limit written back, ${maxHeadphoneVolume} %.`);
  }

  /**
   * How many chapters a Creative-Tonie has: the account's Creative-Tonies are
   * listed, and asked again when one is not found — at most every 30 seconds —
   * or when it was put on with new content.
   */
  async creativeChapters(tonie: string): Promise<number | undefined> {
    return (await this.creativeTonie(tonie))?.count;
  }

  /** What a Creative-Tonie and its chapters are called. */
  async creativeInfo(tonie: string): Promise<TonieInfo | undefined> {
    return (await this.creativeTonie(tonie))?.info;
  }

  private async creativeTonie(tonie: string): Promise<{ count: number; info: TonieInfo } | undefined> {
    const id = tonie.toUpperCase();
    const fresh = this.creative && Date.now() - this.creative.at < 30_000;
    if (!fresh) {
      try {
        const token = await this.options.token();
        const tonies = new Map<string, { count: number; info: TonieInfo }>();
        for (const household of this.households) {
          const list = await this.api(`households/${encodeURIComponent(household)}/creativetonies`, token);
          for (const ct of Array.isArray(list) ? list : []) {
            const count =
              typeof ct?.chaptersPresent === 'number'
                ? ct.chaptersPresent
                : Array.isArray(ct?.chapters)
                  ? ct.chapters.length
                  : 0;
            if (typeof ct?.id === 'string' && count > 0) {
              const listed: unknown[] = Array.isArray(ct.chapters) ? ct.chapters : [];
              const titles = listed.map((chapter) => String((chapter as { title?: unknown } | null)?.title ?? ''));
              tonies.set(ct.id.toUpperCase(), {
                count,
                info: { name: typeof ct.name === 'string' && ct.name ? ct.name : 'Creative-Tonie', chapters: titles.length === count ? titles : [] },
              });
            }
          }
        }
        this.creative = { at: Date.now(), tonies };
      } catch (error) {
        this.options.log.warn(`Could not list the Creative-Tonies: ${errorMessage(error)}`);
        return undefined;
      }
    }
    return this.creative?.tonies.get(id);
  }

  private wireId(boxId: string): string {
    const id = normalizeBoxId(boxId);
    return this.wireIds.get(id) ?? id;
  }

  /**
   * Asks the tonies API, under the second of its names when the first does not
   * know the path. Answers its JSON; a failure says the status and the start
   * of the answer.
   */
  private async api(path: string, token: string, method = 'GET', body?: unknown): Promise<unknown> {
    let last = '';
    for (const base of API_URLS) {
      const response = await (this.options.fetch ?? fetch)(`${base}/${path}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      if (response.ok) {
        const text = await response.text();
        return text ? JSON.parse(text) : undefined;
      }
      const text = (await response.text().catch(() => '')).slice(0, 200);
      last = `${response.status}${text ? ` ${text}` : ''}`;
      if (response.status !== 404) {
        break;
      }
    }
    throw new Error(`${path} answered ${last}`);
  }


  /**
   * Lists the account's boxes once, to take each MAC as the cloud writes it,
   * and says which boxes there are. A failure leaves the boxes known from before.
   */
  private async discover(token: string): Promise<void> {
    try {
      const households = (await this.api('households', token)) as { id?: string }[];
      const found: CloudBox[] = [];
      this.households = [];
      for (const household of Array.isArray(households) ? households : []) {
        if (!household?.id) {
          continue;
        }
        this.households.push(household.id);
        const boxes = await this.api(`households/${encodeURIComponent(household.id)}/tonieboxes`, token);
        for (const raw of Array.isArray(boxes) ? boxes : []) {
          const box = cloudBox(raw as Record<string, unknown>);
          if (box) {
            if (typeof raw.id === 'string') {
              this.paths.set(normalizeBoxId(box.mac), `households/${encodeURIComponent(household.id)}/tonieboxes/${encodeURIComponent(raw.id)}`);
            }
            box.settings = await this.applySettings(household.id, raw as Record<string, unknown>, box.name, token);
            found.push(box);
          } else {
            this.options.log.warn(`A box without a MAC in the list; its fields: ${Object.keys(raw ?? {}).join(', ')}`);
          }
        }
      }
      for (const box of found) {
        this.options.log.info(`Box in the account: "${box.name}", MAC ${box.mac}`);
        this.wireIds.set(normalizeBoxId(box.mac), box.mac);
      }
      if (!found.length) {
        this.options.log.warn('The account has no Toniebox 2.');
      }
      this.boxIds = found.map((b) => normalizeBoxId(b.mac));
      this.emit('boxes', found);
    } catch (error) {
      this.options.log.warn(`Could not list the boxes: ${errorMessage(error)}`);
    }
  }

  /** Gives a box the settings wanted where it has others; a refusal is only logged. */
  private async applySettings(household: string, record: Record<string, unknown>, name: string, token: string): Promise<BoxSettings> {
    const current = currentSettings(record);
    const patch = settingsPatch(record, this.options.settings ?? {});
    const keys = Object.keys(patch) as (keyof BoxSettings)[];
    if (!keys.length || typeof record.id !== 'string') {
      return current;
    }
    const changes = keys.map((k) => `${k} ${String(record[k])} → ${patch[k]}`).join(', ');
    try {
      await this.api(`households/${encodeURIComponent(household)}/tonieboxes/${encodeURIComponent(record.id)}`, token, 'PATCH', patch);
      this.options.log.info(`Settings for ${name}: ${changes}.`);
      return { ...current, ...patch };
    } catch (error) {
      this.options.log.warn(`Could not change the settings for ${name} (${changes}): ${errorMessage(error)}`);
      return current;
    }
  }


  private async fetchUserId(token: string): Promise<string> {
    const me = (await this.api('me', token)) as { uuid?: string; id?: string } | undefined;
    const id = me?.uuid ?? me?.id;
    if (!id) {
      throw new Error('the account has no user ID');
    }
    return id;
  }

  private open(token: string): void {
    const connect = this.options.connect ?? mqtt.connect;
    const client = connect(MQTT_URL, {
      protocolVersion: 5,
      clientId: `${this.userId}_homebridge_${randomUUID()}`,
      username: this.userId,
      password: token,
      keepalive: 60,
      clean: true,
      reconnectPeriod: 0,
      connectTimeout: 30_000,
    });
    this.client ??= client;

    client.on('connect', () => {
      // A renewed connection replaces the one before only once it stands.
      const before = this.client;
      this.client = client;
      if (before && before !== client) {
        before.removeAllListeners();
        before.on('error', () => {});
        before.end(true);
      }
      this.attempt = 0;
      this.connectedAt = Date.now();
      if (!this.everConnected) {
        this.everConnected = true;
        this.options.log.info('Connected to the tonies cloud.');
      }
      this.emit('connected');
      this.scheduleRenewal();
      for (const id of this.boxIds) {
        client.subscribe(wireSubscription(this.wireId(id)), { qos: 0 }, (error) => {
          if (error) {
            this.options.log.warn(`Could not subscribe to ${id}: ${error.message}`);
          }
        });
      }
    });

    client.on('message', (topic, payload) => this.receive(topic, payload.toString()));

    client.on('error', (error) => {
      const code = (error as { code?: number }).code;
      if (code !== undefined && REFUSED.has(code)) {
        this.options.log.error(`The tonies cloud refused the login (${code}); not trying again until Homebridge restarts.`);
        this.closed = true;
      } else {
        this.options.log.warn(`MQTT: ${error.message}`);
      }
    });

    client.on('close', () => {
      if (this.client !== client) {
        return;
      }
      this.emit('disconnected', 'connection closed');
      // A connection that stood for a while most likely ended with its token:
      // come back at once, with a fresh one. Failures in a row wait longer.
      const stood = this.connectedAt && Date.now() - this.connectedAt > 60_000;
      this.connectedAt = 0;
      this.retry(stood ? 1_000 : undefined);
    });
  }

  /**
   * The broker ends a connection when its token runs out. Shortly before, a
   * new connection with a fresh token is opened; it takes over once it stands.
   */
  private scheduleRenewal(): void {
    clearTimeout(this.renewTimer);
    const expires = this.options.expires?.() ?? 0;
    if (!expires || this.closed) {
      return;
    }
    const wait = Math.max(10_000, expires - RENEW_BEFORE_MS - Date.now());
    this.renewTimer = setTimeout(() => void this.renew(), wait);
  }

  private async renew(): Promise<void> {
    if (this.closed) {
      return;
    }
    try {
      const before = this.options.expires?.();
      const token = await this.options.token();
      if (before !== undefined && this.options.expires?.() === before) {
        // Not a fresh token: a new connection would end as soon as this one.
        this.options.log.debug('The token is not renewed yet; trying again in a while.');
        this.scheduleRenewal();
        return;
      }
      this.options.log.debug('Renewing the connection with a fresh token.');
      this.open(token);
    } catch (error) {
      if (error instanceof LoginRefused) {
        this.options.log.error(error.message);
        this.closed = true;
        return;
      }
      this.options.log.warn(`Could not renew the token: ${errorMessage(error)}`);
      this.scheduleRenewal();
    }
  }

  private retry(wait = backoff(this.attempt++)): void {
    if (this.closed || this.timer) {
      return;
    }
    this.options.log.debug(`Connecting again in ${Math.round(wait / 1000)} s.`);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.client?.removeAllListeners();
      this.client?.end(true);
      void this.connect();
    }, wait);
  }

  /** A message from the cloud; nothing in it may break the connection, so failures are only logged. */
  private receive(topic: string, payload: string): void {
    try {
      this.handle(topic, payload);
    } catch (error) {
      this.options.log.warn(`Could not handle a message on ${topic}: ${errorMessage(error)}`);
    }
  }

  private handle(topic: string, payload: string): void {
    const parsed = parseTopic(topic);
    const boxId = parsed && normalizeBoxId(parsed.boxId);
    if (!parsed || !boxId || !this.boxIds.includes(boxId)) {
      return;
    }
    const change: BoxState | undefined = parseState(parsed.topic, payload);
    if (change) {
      this.emit('state', boxId, change);
    }
    // The formats are not documented: show each topic's first message once.
    if (!this.logged.has(parsed.topic)) {
      this.logged.add(parsed.topic);
      this.options.log.info(`First message on ${parsed.topic}: ${payload.slice(0, 300)}${change ? '' : ' (not understood)'}`);
    } else {
      this.options.log.debug(`${parsed.topic}: ${payload.slice(0, 300)}`);
    }
  }
}

