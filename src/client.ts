import { EventEmitter } from 'node:events';

import type { BoxSettings } from './config.ts';
import type { TonieInfo } from './listening.ts';
import type { Command } from './topics.ts';

/** What is known about a box. A field is undefined until the box reported it. */
export interface BoxState {
  online?: boolean;
  playing?: boolean;
  /** 0–100 */
  volume?: number;
  /** The box's own volume step, which commands are given in. */
  volumeLevel?: number;
  /** 0–100 */
  battery?: number;
  /** The chapter playing, counted from 1. */
  chapter?: number;
  /** How many chapters the content has, if known. */
  chapters?: number;
  /** The chapter playing: how long it is, in ms, as the box reports it. */
  chapterLength?: number;
  /** When the chapter playing ends, epoch ms, as the box reports it — while it plays. */
  chapterEndsAt?: number;
  /** The content's chapter lengths in ms, learned while listening: [0] is chapter 1, a gap not heard yet. */
  lengths?: (number | undefined)[];
  /** The tonie has played to its end. */
  ended?: boolean;
  /** The content's audio ID, as the box reports it (contentVersion). */
  contentId?: number;
  /** The tonie on the box, as the box reports it. */
  tonie?: string;
  /** A tonie stands on the box. */
  figure?: boolean;
  /** The sleep timer runs — not for an alarm. */
  sleepTimer?: boolean;
  /** The timer runs for a wake-up alarm. */
  alarm?: boolean;
  /** The box's timer runs, for a sleep timer or an alarm. */
  timer?: boolean;
  /** The sleep timer's length as set in the tonies app, in seconds. */
  sleepTimerDefault?: number;
  charging?: boolean;
  headphones?: boolean;
}

/** A box as the cloud lists it: its name, and its MAC as the cloud writes it. */
export interface CloudBox {
  name: string;
  mac: string;
  /** Its settings as the account has them, after the plugin's own were given. */
  settings?: BoxSettings;
}

export interface ClientEvents {
  /** The account's boxes, as listed once after signing in. */
  boxes: [boxes: CloudBox[]];
  /** A box reported a change; only the changed fields are given. */
  state: [boxId: string, change: BoxState];
  connected: [];
  disconnected: [reason: string];
}

/**
 * The connection to the tonies cloud. The platform and the accessories only
 * talk to this interface, so the transport can be replaced — and faked in
 * tests.
 */
export interface TonieClient extends EventEmitter<ClientEvents> {
  connect(): Promise<void>;
  close(): Promise<void>;
  send(boxId: string, command: Command): Promise<void>;
  /** Does something the box counts as use, without a sound and without playing: it stays on. */
  keepAwake?(boxId: string): Promise<void>;
  /** How many chapters a Creative-Tonie of the account has, if it is one. */
  creativeChapters?(tonie: string): Promise<number | undefined>;
  /** What a Creative-Tonie of the account and its chapters are called, if it is one. */
  creativeInfo?(tonie: string): Promise<TonieInfo | undefined>;
}

/**
 * Stands in for the cloud connection while no account is set: it never
 * connects, and says so once instead of on every command.
 */
export class UnavailableClient extends EventEmitter<ClientEvents> implements TonieClient {
  private warned = false;
  private readonly warn: (message: string) => void;

  constructor(warn: (message: string) => void) {
    super();
    this.warn = warn;
  }

  async connect(): Promise<void> {
    this.warn('No tonies account set: enter user and password in the settings; the boxes stay offline.');
  }

  async close(): Promise<void> {}

  async send(boxId: string, command: Command): Promise<void> {
    if (!this.warned) {
      this.warned = true;
      this.warn(`Not sent to ${boxId}: ${command.topic} — no connection to the tonies cloud yet.`);
    }
    throw new Error('not connected');
  }
}

/** An error's message, or the thing thrown itself. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
