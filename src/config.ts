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

export interface PlatformConfig extends Controls {
  /** The tonies account. */
  username: string;
  password: string;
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
  return { username, password, ...controls };
}
