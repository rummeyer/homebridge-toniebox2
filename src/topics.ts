// The topics the tonies app uses to talk to a Toniebox 2 through the tonies
// cloud (MQTT 5 over WebSocket). On the wire the box's ID — its MAC address —
// follows the first segment: toniebox/volume/state for the box 6c… is
// toniebox/6c…/volume/state. TeddyCloud's broker for the Toniebox 2 uses the
// same layout (toniebox/{mac}/settings/request, …/fresh-tonies).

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

/** A message to publish: the topic without the box ID, and its JSON payload. */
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

/** Box IDs are MAC addresses; written without separators, in lower case. */
export function normalizeBoxId(id: string): string {
  return id.trim().toLowerCase().replace(/[:\-\s]/g, '');
}

/** The topic on the wire: the box ID after the first segment. */
export function boxTopic(boxId: string, topic: string): string {
  const slash = topic.indexOf('/');
  if (slash <= 0) {
    throw new Error(`not a box topic: ${topic}`);
  }
  return `${topic.slice(0, slash)}/${normalizeBoxId(boxId)}${topic.slice(slash)}`;
}

/** Splits a topic from the wire into the box ID and the topic without it. */
export function parseTopic(full: string): { boxId: string; topic: string } | undefined {
  const parts = full.split('/').filter(Boolean);
  if (parts.length < 3 || parts[0] !== 'toniebox') {
    return undefined;
  }
  return { boxId: parts[1], topic: [parts[0], ...parts.slice(2)].join('/') };
}
