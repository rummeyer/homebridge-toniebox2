// The topics the tonies app uses to talk to a Toniebox 2 through the tonies
// cloud (MQTT 5 over WebSocket). Each topic is prefixed with an identifier
// for the box; how that prefix is formed is not known yet, so it is passed in.

/** Topics the box publishes its state on. */
export const STATE_TOPICS = {
  volume: 'toniebox/volume/state',
  playback: 'toniebox/playback/state',
  online: 'toniebox/online-state',
  battery: 'toniebox/metrics/battery',
  headphones: 'toniebox/metrics/headphones',
  settingsApplied: 'toniebox/settings-applied',
  changedProperties: 'toniebox/changed-properties',
} as const;

/** Topics commands are published on. */
export const CONTROL_TOPICS = {
  volume: 'toniebox/app-control/volume',
  playback: 'toniebox/app-control/playback',
  sleep: 'toniebox/app-control/sleep',
} as const;

export type PlaybackAction = 'start' | 'pause' | 'next' | 'prev' | 'restart';

/** A message to publish: the topic below the box prefix, and its JSON payload. */
export interface Command {
  topic: string;
  payload: Record<string, unknown>;
}

export function volumeCommand(level: number): Command {
  return { topic: CONTROL_TOPICS.volume, payload: { level } };
}

export function playbackCommand(action: PlaybackAction): Command {
  return { topic: CONTROL_TOPICS.playback, payload: { action } };
}

/** The full topic for a box: its prefix, then the topic. */
export function boxTopic(prefix: string, topic: string): string {
  return `${prefix.replace(/\/+$/, '')}/${topic}`;
}

/**
 * Splits a received topic into the box prefix and the known topic behind it,
 * or returns undefined for a topic that is none of ours.
 */
export function parseTopic(full: string): { prefix: string; topic: string } | undefined {
  const at = full.indexOf('toniebox/');
  if (at <= 0) {
    return undefined;
  }
  return { prefix: full.slice(0, at).replace(/\/+$/, ''), topic: full.slice(at) };
}
