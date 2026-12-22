import type { BoxState } from './client.ts';
import { CONTROL_TOPICS, STATE_TOPICS } from './topics.ts';

/** The payload as an object, if it is JSON; a bare value is put under "value". */
function decode(payload: string): Record<string, unknown> | undefined {
  try {
    const data = JSON.parse(payload);
    if (data !== null && typeof data === 'object' && !Array.isArray(data)) {
      return data as Record<string, unknown>;
    }
    return { value: data };
  } catch {
    return payload.trim() ? { value: payload.trim() } : undefined;
  }
}

function num(data: Record<string, unknown>, ...keys: string[]): number | undefined {
  for (const key of keys) {
    const v = data[key];
    if (typeof v === 'number' && Number.isFinite(v)) {
      return v;
    }
    if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) {
      return Number(v);
    }
  }
  return undefined;
}

function bool(data: Record<string, unknown>, ...keys: string[]): boolean | undefined {
  for (const key of keys) {
    const v = data[key];
    if (typeof v === 'boolean') {
      return v;
    }
  }
  return undefined;
}

function text(data: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const v = data[key];
    if (typeof v === 'string') {
      return v.toLowerCase();
    }
  }
  return undefined;
}

const clamp = (v: number) => Math.min(100, Math.max(0, Math.round(v)));

/** The longest sleep timer the tonies app offers, in seconds. */
export const LONGEST_SLEEP_TIMER_S = 3600;

/**
 * What a state message says, as far as it can be read. The formats are not
 * documented: common field names are tried, and undefined is returned for a
 * message that says nothing known, so the caller can log it.
 */
export function parseState(topic: string, payload: string): BoxState | undefined {
  const data = decode(payload);
  if (!data) {
    return undefined;
  }
  switch (topic) {
    case STATE_TOPICS.volume: {
      // {"level":1,"hardwarePercentage":5}: a step, and the step as a percentage.
      const percent = num(data, 'hardwarePercentage', 'percent');
      const level = num(data, 'level', 'volume', 'value');
      if (percent === undefined) {
        return level === undefined ? undefined : { volume: clamp(level) };
      }
      return { volume: clamp(percent), ...(level === undefined ? {} : { volumeLevel: Math.round(level) }) };
    }
    case STATE_TOPICS.playback: {
      // {"tonie":"…","paused":false,"ended":false,…}
      const paused = bool(data, 'paused');
      if (paused !== undefined) {
        const ended = bool(data, 'ended') ?? false;
        const tonie = data.tonie;
        const figure = typeof tonie === 'string' && tonie !== '';
        const playing = !paused && !ended && figure;
        const chapter = num(data, 'chapter');
        const contentId = num(data, 'contentVersion');
        // How long the chapter is, in seconds, and when it ends: what the chapter light's
        // progress is reckoned from.
        const duration = num(data, 'chapterDuration');
        const until = num(data, 'chapterUntilMs');
        return {
          playing,
          ended,
          ...('tonie' in data ? { figure } : {}),
          // The box counts chapters from 0, the app and HomeKit from 1.
          ...(chapter === undefined ? {} : { chapter: Math.round(chapter) + 1 }),
          ...(contentId === undefined ? {} : { contentId }),
          ...(duration !== undefined && duration > 0 ? { chapterLength: Math.round(duration * 1000) } : {}),
          ...(until !== undefined && until > 0 ? { chapterEndsAt: until } : {}),
          ...(typeof tonie === 'string' && tonie ? { tonie: tonie.toUpperCase() } : {}),
        };
      }
      // {"tonie":null}, no more: the tonie was taken off (22.12.2026).
      if (data.tonie === null) {
        return { playing: false, figure: false };
      }
      const playing = bool(data, 'playing', 'isPlaying');
      if (playing !== undefined) {
        return { playing };
      }
      const state = text(data, 'state', 'status', 'playbackState', 'value');
      if (state === undefined) {
        return undefined;
      }
      return { playing: ['playing', 'play', 'started', 'start'].includes(state) };
    }
    case STATE_TOPICS.online: {
      const online = bool(data, 'online', 'connected');
      if (online !== undefined) {
        return { online };
      }
      const state = text(data, 'onlineState', 'state', 'status', 'value');
      return state === undefined ? undefined : { online: state === 'connected' || state === 'online' };
    }
    case STATE_TOPICS.battery: {
      // {"percent":41,"status":"discharging",…}
      const level = num(data, 'percent', 'level', 'battery', 'value');
      const status = text(data, 'status');
      const charging =
        bool(data, 'charging', 'isCharging') ??
        (status === undefined ? undefined : status === 'charging' || status === 'full');
      if (level === undefined && charging === undefined) {
        return undefined;
      }
      return {
        ...(level === undefined ? {} : { battery: clamp(level) }),
        ...(charging === undefined ? {} : { charging }),
      };
    }
    case STATE_TOPICS.headphones: {
      // {"speaker":{"output":true},"connected":[]}: a list of what is plugged in.
      if (Array.isArray(data.connected)) {
        return { headphones: data.connected.length > 0 };
      }
      const headphones = bool(data, 'connected', 'headphones', 'value');
      return headphones === undefined ? undefined : { headphones };
    }
    case STATE_TOPICS.bedtime: {
      // {"stl":{"state":"off","defaultDuration":1800}}: the sleep timer, and
      // with an alarm the same timer run until the alarm. The box does not say
      // which: the command that started it does (below). Without it — the
      // plugin started while the timer ran — a timer longer than the app's
      // longest, an hour, is an alarm; a shorter one stays as it was known.
      const stl = data.stl;
      if (stl === null || typeof stl !== 'object') {
        return undefined;
      }
      const timer = stl as Record<string, unknown>;
      const state = text(timer, 'state');
      const length = num(timer, 'defaultDuration');
      if (state === undefined && length === undefined) {
        return undefined;
      }
      const on = state === 'on';
      const long = on && (num(timer, 'duration') ?? 0) > LONGEST_SLEEP_TIMER_S;
      return {
        ...(state === undefined ? {} : on ? { timer: true, ...(long ? { alarm: true, sleepTimer: false } : {}) } : { timer: false, sleepTimer: false, alarm: false }),
        ...(length ? { sleepTimerDefault: length } : {}),
      };
    }
    case CONTROL_TOPICS.sleepTimer: {
      // A command to the box — the app's or the plugin's, both seen here:
      // {"state":"on","oneTimeAlarm":true,"duration":300,"alarm":{…}} sets an alarm.
      const state = text(data, 'state');
      if (state === undefined) {
        return undefined;
      }
      const alarm = state === 'on' && data.oneTimeAlarm === true;
      return { sleepTimer: state === 'on' && !alarm, alarm };
    }
    default:
      return undefined;
  }
}
