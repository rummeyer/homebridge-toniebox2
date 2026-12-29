import type { Alarm } from './topics.ts';
import { ALARM_TONES } from './topics.ts';

/** The controls each box can leave out; play, volume, the Tonie sensor and battery it always has. */
export interface Controls {
  /** The light Chapter: how far the story is, and jumping to a chapter. */
  chapterLight: boolean;
  /** Switches for next and previous chapter. */
  skipButtons: boolean;
  /** A switch to start the story over. */
  restartButton: boolean;
  /** A switch for repeat: the tonie over again each time it has played to its end. */
  repeatSwitch: boolean;
  /** A switch for the sleep timer. */
  sleepTimer: boolean;
  /** An occupancy sensor for whether the box is online. */
  onlineSensor: boolean;
  /** A switch for the wake-up alarm; only with an alarm time set. */
  alarmSwitch: boolean;
  /** An occupancy sensor for a low battery, to start an automation — a notification, say. */
  batterySensor: boolean;
}

/** Settings each box is given, as in the tonies app; one left out stays as it is there. */
export interface BoxSettings {
  maxVolume?: number;
  maxHeadphoneVolume?: number;
  lightringBrightness?: number;
  bedtimeMaxVolume?: number;
  bedtimeMaxHeadphoneVolume?: number;
  bedtimeLightringBrightness?: number;
}

export const BOX_SETTINGS: readonly (keyof BoxSettings)[] = [
  'maxVolume',
  'maxHeadphoneVolume',
  'lightringBrightness',
  'bedtimeMaxVolume',
  'bedtimeMaxHeadphoneVolume',
  'bedtimeLightringBrightness',
];

/** How long repeat may run after the last interaction, in hours: a tonie plays through at least once. */
export const REPEAT_HOURS = [1, 2, 3, 4, 5] as const;

/** Repeat's limit unless set. */
export const DEFAULT_REPEAT_HOURS = 3;

/** When a box that plays nothing is kept awake: never, only on its charger, or always. */
export const KEEP_AWAKE = ['off', 'charging', 'always'] as const;
export type KeepAwake = (typeof KEEP_AWAKE)[number];

/** The sleep timer's lengths the tonies app offers, in minutes. */
export const SLEEP_TIMER_MINUTES = [5, 15, 30, 45, 60] as const;

export interface PlatformConfig extends Controls {
  /** The tonies account. */
  username: string;
  password: string;
  /** Given to every box of the account at each start. */
  settings: BoxSettings;
  /** How long the Sleep Timer runs, in minutes; else the length set in the tonies app, as the box reports it. */
  sleepTimerMinutes?: number;
  /** The wake-up alarm the Alarm switch sets, if a time is given. */
  alarm?: AlarmConfig;
  /** Keeps a box from switching itself off while it plays nothing. Off unless set. */
  keepAwake: KeepAwake;
  /** A tonie put on goes on at the chapter it was last at, whatever was on the box since. Off unless set. */
  rememberChapter: boolean;
  /** Each box as an audio receiver too, an accessory of its own to pair: the iPhone's remote. Off unless set. */
  audioReceiver: boolean;
  /** How many hours after the last interaction repeat still starts the tonie over. */
  repeatHours: number;
}

/** When and how the box wakes: the next time of day `time` (HH:MM), as set. */
export interface AlarmConfig extends Alarm {
  time: string;
}

export const CONTROLS: readonly (keyof Controls)[] = ['chapterLight', 'skipButtons', 'restartButton', 'repeatSwitch', 'sleepTimer', 'alarmSwitch', 'onlineSensor', 'batterySensor'];

/**
 * Reads the user's config. The boxes are not configured: they are the
 * account's own, as the tonies cloud lists them. Each optional control is shown
 * unless switched off.
 */
export function parseConfig(raw: Record<string, unknown>): PlatformConfig {
  const username = typeof raw.username === 'string' ? raw.username.trim() : '';
  const password = typeof raw.password === 'string' ? raw.password : '';
  const controls = Object.fromEntries(CONTROLS.map((key) => [key, raw[key] !== false])) as unknown as Controls;
  const settings: BoxSettings = {};
  for (const key of BOX_SETTINGS) {
    const value = percent(raw[key]);
    if (value !== undefined) {
      settings[key] = value;
    }
  }
  const minutes = Number(raw.sleepTimerMinutes);
  const sleepTimerMinutes = (SLEEP_TIMER_MINUTES as readonly number[]).includes(minutes) ? minutes : undefined;
  const alarm = parseAlarm(raw);
  return {
    username,
    password,
    ...controls,
    settings,
    keepAwake: KEEP_AWAKE.find((mode) => mode === raw.keepAwake) ?? 'off',
    rememberChapter: raw.rememberChapter === true,
    audioReceiver: raw.audioReceiver === true,
    repeatHours: (REPEAT_HOURS as readonly number[]).includes(Number(raw.repeatHours)) ? Number(raw.repeatHours) : DEFAULT_REPEAT_HOURS,
    ...(sleepTimerMinutes ? { sleepTimerMinutes } : {}),
    ...(alarm ? { alarm } : {}),
  };
}

/**
 * The alarm, from alarmTime ("07:00"), alarmTone (a tone's file, or "" for
 * none), alarmVolume and alarmLight — as the tonies app's defaults where left
 * out: the first tone, full volume, the sunrise light.
 */
function parseAlarm(raw: Record<string, unknown>): AlarmConfig | undefined {
  const time = typeof raw.alarmTime === 'string' ? raw.alarmTime.trim() : '';
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(time);
  if (!match) {
    return undefined;
  }
  const tones: readonly string[] = ALARM_TONES.map((t) => t.file);
  const tone = raw.alarmTone === '' ? null : tones.includes(String(raw.alarmTone)) ? String(raw.alarmTone) : tones[0];
  return {
    time: `${match[1].padStart(2, '0')}:${match[2]}`,
    tone,
    volume: percent(raw.alarmVolume) ?? 100,
    morningLight: raw.alarmLight !== false,
  };
}

/** Seconds from `now` until the next `time` (HH:MM) of the local day: today if still to come, else tomorrow. */
export function secondsUntil(time: string, now: Date): number {
  const [hours, minutes] = time.split(':').map(Number);
  const at = new Date(now);
  at.setHours(hours, minutes, 0, 0);
  if (at.getTime() <= now.getTime()) {
    at.setDate(at.getDate() + 1);
  }
  return Math.round((at.getTime() - now.getTime()) / 1000);
}

/** A whole percentage, 0–100, or nothing for an empty or wrong value. */
function percent(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n))) : undefined;
}

/** The settings a box's record has. */
export function currentSettings(record: Record<string, unknown>): BoxSettings {
  const settings: BoxSettings = {};
  for (const key of BOX_SETTINGS) {
    if (typeof record[key] === 'number') {
      settings[key] = record[key];
    }
  }
  return settings;
}

/** What has to change for a box to have the settings wanted: only those that differ. */
export function settingsPatch(record: Record<string, unknown>, wanted: BoxSettings): BoxSettings {
  const patch: BoxSettings = {};
  for (const key of BOX_SETTINGS) {
    if (wanted[key] !== undefined && record[key] !== wanted[key]) {
      patch[key] = wanted[key];
    }
  }
  return patch;
}
