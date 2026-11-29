import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';

import mqtt from 'mqtt';
import type { IClientOptions, MqttClient } from 'mqtt';

import { LoginRefused } from './auth.ts';
import type { BoxState, ClientEvents, TonieClient } from './client.ts';
import { parseState } from './state.ts';
import type { Command } from './topics.ts';
import { boxSubscription, boxTopic, normalizeBoxId, parseTopic } from './topics.ts';

export const MQTT_URL = 'wss://ici.tonie.cloud:443/';
export const API_URL = 'https://api.tonie.cloud/v2';

/** Waits between reconnects: 5 s, doubling, at most 5 minutes. */
export function backoff(attempt: number): number {
  return Math.min(300_000, 5_000 * 2 ** Math.max(0, attempt));
}

/** MQTT 5 reason codes that mean the login was refused: no point retrying. */
const REFUSED = new Set([134, 135, 138]);

export interface CloudOptions {
  token: () => Promise<string>;
  boxIds: string[];
  log: { info(m: string): void; warn(m: string): void; error(m: string): void; debug(m: string): void };
  /** For tests. */
  connect?: (url: string, options: IClientOptions) => MqttClient;
  fetch?: typeof fetch;
}

/**
 * The tonies cloud over MQTT 5: signs in with the account's user ID and access
 * token, subscribes to every configured box, turns state messages into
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
  private readonly logged = new Set<string>();
  private readonly options: CloudOptions;
  private readonly boxIds: string[];

  constructor(options: CloudOptions) {
    super();
    this.options = options;
    this.boxIds = options.boxIds.map(normalizeBoxId);
  }

  async connect(): Promise<void> {
    if (this.closed) {
      return;
    }
    try {
      const token = await this.options.token();
      this.userId ??= await this.fetchUserId(token);
      this.open(token);
    } catch (error) {
      if (error instanceof LoginRefused) {
        this.options.log.error(`${error.message}`);
        this.closed = true;
        return;
      }
      this.options.log.warn(`Could not connect: ${error instanceof Error ? error.message : error}`);
      this.retry();
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    clearTimeout(this.timer);
    await this.client?.endAsync().catch(() => {});
  }

  async send(boxId: string, command: Command): Promise<void> {
    if (!this.client?.connected) {
      throw new Error('not connected to the tonies cloud');
    }
    await this.client.publishAsync(boxTopic(boxId, command.topic), JSON.stringify(command.payload), { qos: 0 });
  }

  private async fetchUserId(token: string): Promise<string> {
    const response = await (this.options.fetch ?? fetch)(`${API_URL}/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) {
      throw new Error(`account request answered ${response.status}`);
    }
    const me = (await response.json()) as { uuid?: string; id?: string };
    const id = me.uuid ?? me.id;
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
    this.client = client;

    client.on('connect', () => {
      this.attempt = 0;
      this.connectedAt = Date.now();
      this.emit('connected');
      for (const id of this.boxIds) {
        client.subscribe(boxSubscription(id), { qos: 0 }, (error) => {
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

  private retry(wait = backoff(this.attempt++)): void {
    if (this.closed || this.timer) {
      return;
    }
    this.options.log.info(`Connecting again in ${Math.round(wait / 1000)} s.`);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.client?.removeAllListeners();
      this.client?.end(true);
      void this.connect();
    }, wait);
  }

  private receive(topic: string, payload: string): void {
    const parsed = parseTopic(topic);
    if (!parsed || !this.boxIds.includes(parsed.boxId)) {
      return;
    }
    const change: BoxState | undefined = parseState(parsed.topic, payload);
    if (change) {
      this.emit('state', parsed.boxId, change);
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
