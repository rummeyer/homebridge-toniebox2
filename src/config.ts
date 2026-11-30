/** The controls each box can leave out; play, volume, figure and battery it always has. */
export interface Controls {
  /** The light Chapter: how far the story is, and jumping to a chapter. */
  chapterLight: boolean;
  /** Switches for next and previous chapter. */
  skipButtons: boolean;
  /** A switch to start the story over. */
  restartButton: boolean;
  /** A switch for the sleep timer. */
  sleepTimer: boolean;
  /** A contact sensor for whether the box is online. */
  onlineSensor: boolean;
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
}

export const CONTROLS: readonly (keyof Controls)[] = ['chapterLight', 'skipButtons', 'restartButton', 'sleepTimer', 'onlineSensor'];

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
  return { username, password, ...controls, settings, ...(sleepTimerMinutes ? { sleepTimerMinutes } : {}) };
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
