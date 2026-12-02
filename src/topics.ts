// The topics the tonies app uses to talk to a Toniebox 2 through the tonies
// cloud (MQTT 5 over WebSocket). On the wire the box's ID — its MAC address —
// follows the first segment: toniebox/volume/state for the box 6c… is
// toniebox/6c…/volume/state. TeddyCloud's broker for the Toniebox 2 uses the
// same layout (toniebox/{mac}/settings/request, …/fresh-tonies). An app sees
// the box's topics below external/: external/toniebox/{mac}/volume/state.

/** Topics the box publishes its state on. */
export const STATE_TOPICS = {
  volume: 'toniebox/volume/state',
  playback: 'toniebox/playback/state',
  online: 'toniebox/online-state',
  battery: 'toniebox/metrics/battery',
  headphones: 'toniebox/metrics/headphones',
  bedtime: 'toniebox/app-reply/bedtime-state',
  settingsApplied: 'toniebox/settings-applied',
  changedProperties: 'toniebox/changed-properties',
} as const;

/** Topics commands are published on. */
export const CONTROL_TOPICS = {
  volume: 'toniebox/app-control/volume',
  playback: 'toniebox/app-control/playback',
  sleep: 'toniebox/app-control/sleep',
  sleepTimer: 'toniebox/app-control/stl',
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

/** Starts the sleep timer for so many seconds, or stops it. */
export function sleepTimerCommand(seconds: number | undefined): Command {
  return {
    topic: CONTROL_TOPICS.sleepTimer,
    payload: seconds ? { state: 'on', duration: Math.round(seconds) } : { state: 'off' },
  };
}

/** The wake-up tones the tonies app offers, in its order: our English names, and the German app's. */
export const ALARM_TONES = [
  { file: 'alarmLoop1.opus', name: 'Morning Glow', app: 'Morgenglanz' },
  { file: 'alarmLoop2.opus', name: 'Birdsong Rhythm', app: 'Vogelgezwitscher-Rhythmus' },
  { file: 'alarmLoop3.opus', name: 'Sound Hopper', app: 'Klanghüpfer' },
  { file: 'alarmLoop4.opus', name: 'Wake-up Call', app: 'Aufwach-Ruf' },
  { file: 'alarmLoop5.opus', name: 'Good Morning Beat', app: 'Guten-Morgen-Beat' },
] as const;

/** How the box wakes: a tone or none, how loud, and the light ring rising like the sun. */
export interface Alarm {
  tone: string | null;
  volume: number;
  morningLight: boolean;
}

/**
 * A wake-up alarm, as the tonies app sets it: the sleep timer, run until the
 * alarm, which then sounds and lights.
 */
export function alarmCommand(seconds: number, alarm: Alarm): Command {
  return {
    topic: CONTROL_TOPICS.sleepTimer,
    payload: {
      state: 'on',
      oneTimeAlarm: true,
      duration: Math.round(seconds),
      alarm: { morningLight: alarm.morningLight, tone: alarm.tone, volume: alarm.volume },
    },
  };
}

/** To a place in a chapter, ms from its beginning — 0, as the app's chapter list does: the first chapter is 1, the box's 0. */
export function positionCommand(chapter: number, ms = 0): Command {
  return { topic: CONTROL_TOPICS.playback, payload: { action: 'setPosition', chapter: chapter - 1, ms: Math.max(0, Math.round(ms)) } };
}

/** Box IDs are MAC addresses; written without separators, in upper case. */
export function normalizeBoxId(id: string): string {
  return id.trim().toUpperCase().replace(/[:\-\s]/g, '');
}

/** Where an app finds the boxes' topics. */
export const APP_PREFIX = 'external/';

/**
 * The topic on the wire: below external/, the box ID after the first segment.
 * The ID is used as given — as the cloud lists it, if known.
 */
export function wireTopic(wireId: string, topic: string): string {
  const slash = topic.indexOf('/');
  if (slash <= 0) {
    throw new Error(`not a box topic: ${topic}`);
  }
  return `${APP_PREFIX}${topic.slice(0, slash)}/${wireId}${topic.slice(slash)}`;
}

/** The topic for a box ID in any spelling, normalized. */
export function boxTopic(boxId: string, topic: string): string {
  return wireTopic(normalizeBoxId(boxId), topic);
}

/** Everything a box publishes, to subscribe to. */
export function wireSubscription(wireId: string): string {
  return `${APP_PREFIX}toniebox/${wireId}/#`;
}

export function boxSubscription(boxId: string): string {
  return wireSubscription(normalizeBoxId(boxId));
}

/** Splits a topic from the wire into the box ID and the topic without it. */
export function parseTopic(full: string): { boxId: string; topic: string } | undefined {
  const rest = full.startsWith(APP_PREFIX) ? full.slice(APP_PREFIX.length) : full;
  const parts = rest.split('/').filter(Boolean);
  if (parts.length < 3 || parts[0] !== 'toniebox') {
    return undefined;
  }
  return { boxId: parts[1], topic: [parts[0], ...parts.slice(2)].join('/') };
}
