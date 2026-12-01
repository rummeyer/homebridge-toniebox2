import type { BoxState, TonieClient } from './client.ts';
import type { AlarmConfig } from './config.ts';
import { secondsUntil } from './config.ts';
import { alarmCommand, playbackCommand, positionCommand, sleepTimerCommand, volumeCommand } from './topics.ts';

/**
 * The furthest an alarm can be set ahead, in seconds: the box keeps the time
 * in 16 bits — 83 868 seconds became 18 332, five hours instead of 23.
 */
export const MAX_ALARM_S = 65_535;

/** The sleep timer's length until the box has told its own: the tonies app's default. */
export const DEFAULT_SLEEP_TIMER_S = 1800;

/** Clamps and rounds a HomeKit percentage. */
export function clampPercent(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(100, Math.max(0, Math.round(value)));
}

/**
 * A Toniebox 2's volume steps and the percentage each one is, as it reports
 * them: small steps at the bottom, 10 % apart from the fifth.
 */
export const DEFAULT_SCALE: readonly number[] = [0, 5, 9, 14, 21, 30, 40, 50, 60, 70, 80, 90, 100];

/**
 * The box's volume steps, each with its percentage: the Toniebox 2's to begin
 * with, each step then as the box reports it. Steps are not evenly apart.
 */
export class VolumeScale {
  private readonly percents: number[] = [...DEFAULT_SCALE];

  /** A step the box reported, with its percentage. */
  learn(level: number, percent: number): void {
    if (Number.isInteger(level) && level >= 0 && level <= 50) {
      this.percents[level] = clampPercent(percent);
    }
  }

  /** The percentage a step is; a step never seen, the nearest one below. */
  percentOf(level: number): number {
    for (let l = Math.min(level, this.percents.length - 1); l >= 0; l--) {
      if (this.percents[l] !== undefined) {
        return this.percents[l];
      }
    }
    return 0;
  }

  /** The step nearest a percentage. */
  levelFor(percent: number): number {
    const wanted = clampPercent(percent);
    let best = 0;
    this.percents.forEach((p, level) => {
      if (p !== undefined && Math.abs(p - wanted) < Math.abs(this.percents[best] - wanted)) {
        best = level;
      }
    });
    return best;
  }
}

/**
 * How far the story is, by the chapter playing: 0 % the first, each chapter where it starts,
 * 100 % only once it has played to its end — so an automation at 100 % does not cut off the
 * last chapter.
 */
export function chapterPercent(chapter: number | undefined, chapters: number | undefined, ended = false): number {
  if (ended) {
    return 100;
  }
  // At least 1 %: the Home app shows a light on at 0 % as it was before — the 100 % of a
  // tonie played to its end stayed after Start Over (1.12.2026).
  if (!chapter || !chapters) {
    return MIN_CHAPTER_PERCENT;
  }
  return Math.max(MIN_CHAPTER_PERCENT, clampPercent(((Math.min(chapter, chapters) - 1) * 100) / chapters));
}

/** The chapter light's least brightness, the first chapter's: see chapterPercent. */
export const MIN_CHAPTER_PERCENT = 1;

/** The chapter a percentage points to: the one whose start is nearest, as chapterPercent shows it. */
export function chapterAt(percent: number, chapters: number): number {
  return Math.min(chapters, Math.max(1, Math.round((clampPercent(percent) * chapters) / 100) + 1));
}

/**
 * One box: what HomeKit asks of it, turned into commands, and the state the
 * box reports, kept for HomeKit to read. Free of HAP so it can be tested.
 */
export class BoxController {
  readonly state: BoxState = {};
  /** The last volume above zero, to come back to when switched on again. */
  private lastVolume = 30;
  /** The box's volume steps, learned from what it reports. */
  readonly scale = new VolumeScale();
  /** How long the sleep timer runs, as set; else the length set in the tonies app, as the box reports it. */
  sleepTimerSeconds: number | undefined;
  /** A volume set while the box was offline, sent once it is back. */
  private pendingLevel: number | undefined;
  /**
   * An alarm set or cleared while the box slept: it cannot be reached then,
   * so it is set — for its next time, as of then — or cleared once it wakes.
   */
  private pendingAlarm: { on: true; alarm: AlarmConfig } | { on: false } | undefined;
  /** Whether the box was given an alarm that has not been cleared. */
  private alarmOnBox = false;
  /** Waits until a pending alarm is near enough to be set. */
  private alarmTimer: NodeJS.Timeout | undefined;

  readonly id: string;
  private readonly client: TonieClient;
  private readonly onChange: (state: BoxState) => void;

  constructor(id: string, client: TonieClient, onChange: (state: BoxState) => void = () => {}) {
    this.id = id;
    this.client = client;
    this.onChange = onChange;
  }

  /** Takes a change the box reported — or one a command made — and passes the state on. */
  apply(change: BoxState): void {
    const woke = this.state.online === false && change.online === true;
    if (change.volume !== undefined && change.volumeLevel !== undefined) {
      this.scale.learn(change.volumeLevel, change.volume);
    }
    if (change.volume !== undefined && change.volume > 0) {
      this.lastVolume = change.volume;
    }
    Object.assign(this.state, change);
    // The timer runs, and what for is not said: as it was known, else a sleep timer.
    if (change.timer === true && change.alarm === undefined && change.sleepTimer === undefined && !this.state.alarm) {
      this.state.sleepTimer = true;
    }
    if (change.timer === false && this.pendingAlarm === undefined) {
      this.alarmOnBox = false;
    }
    // An offline box sleeps: it plays nothing until it is woken at its ear.
    if (change.online === false) {
      this.state.playing = false;
    }
    // What waits to be sent shows as it will be, whatever the box says meanwhile.
    if (this.pendingLevel !== undefined) {
      this.state.volume = this.scale.percentOf(this.pendingLevel);
      this.state.volumeLevel = this.pendingLevel;
    }
    if (this.pendingAlarm !== undefined) {
      this.state.alarm = this.pendingAlarm.on;
      this.state.sleepTimer &&= !this.pendingAlarm.on;
    }
    if (woke) {
      this.flushVolume().catch(() => {});
      this.flushAlarm().catch(() => {});
    }
    this.onChange(this.state);
  }

  async setPlaying(playing: boolean): Promise<void> {
    await this.client.send(this.id, playbackCommand(playing ? 'start' : 'pause'));
    this.apply({ playing });
  }

  /** Sets the volume to the step nearest a percentage; while the box sleeps, once it wakes. */
  async setVolume(percent: number): Promise<void> {
    const level = this.scale.levelFor(clampPercent(percent));
    this.pendingLevel = level;
    try {
      await this.flushVolume();
    } catch (error) {
      // Not sent though the box was there: nothing waits, the state stays.
      this.pendingLevel = undefined;
      throw error;
    }
    // Shown as the step it became, until the box confirms.
    this.apply({ volume: this.scale.percentOf(level), volumeLevel: level });
  }

  /**
   * Gives the box the volume waiting to be sent — not while it sleeps; then
   * once it wakes, rather than the box's own taking its place.
   */
  private async flushVolume(): Promise<void> {
    const level = this.pendingLevel;
    if (level === undefined || this.state.online === false) {
      return;
    }
    await this.client.send(this.id, volumeCommand(level));
    if (this.pendingLevel === level) {
      this.pendingLevel = undefined;
    }
  }

  /** Volume as on/off, for a light's On: off is silence, on is the last volume. */
  async setSound(on: boolean): Promise<void> {
    await this.setVolume(on ? this.lastVolume : 0);
  }

  /** Jumps to the chapter a percentage points to; nothing while the count is unknown. */
  async setChapterPercent(percent: number): Promise<void> {
    const chapters = this.state.chapters;
    if (!chapters) {
      throw new Error('the number of chapters is not known');
    }
    const chapter = chapterAt(percent, chapters);
    if (chapter === this.state.chapter) {
      return;
    }
    await this.client.send(this.id, positionCommand(chapter));
    this.apply({ chapter });
  }

  /** Starts the sleep timer — in place of an alarm set — or stops it; an alarm it leaves. */
  async setSleepTimer(on: boolean): Promise<void> {
    if (!on && this.state.alarm) {
      this.apply({ sleepTimer: false });
      return;
    }
    await this.client.send(this.id, sleepTimerCommand(on ? (this.sleepTimerSeconds ?? this.state.sleepTimerDefault ?? DEFAULT_SLEEP_TIMER_S) : undefined));
    // The same timer: a sleep timer replaces an alarm, set or waiting.
    this.pendingAlarm = undefined;
    this.alarmOnBox = false;
    clearTimeout(this.alarmTimer);
    this.apply({ sleepTimer: on, alarm: false });
  }

  /**
   * Sets the wake-up alarm for the next alarm time — in place of a sleep
   * timer, which is the same timer on the box — or clears it.
   */
  async setAlarm(on: boolean, alarm: AlarmConfig | undefined, now = new Date()): Promise<void> {
    if (on && !alarm) {
      throw new Error('no alarm time is set');
    }
    if (!on && !this.state.alarm) {
      this.apply({ alarm: false });
      return;
    }
    // Cleared before the box had it: nothing to tell the box.
    this.pendingAlarm = on && alarm ? { on: true, alarm } : this.alarmOnBox ? { on: false } : undefined;
    await this.flushAlarm(now);
    this.apply({ alarm: on, sleepTimer: false });
  }

  /**
   * Gives the box the pending alarm, or clears it: not while it sleeps — then
   * once it wakes — and an alarm not before it is near enough for the box.
   */
  private async flushAlarm(now = new Date()): Promise<void> {
    clearTimeout(this.alarmTimer);
    this.alarmTimer = undefined;
    const pending = this.pendingAlarm;
    if (!pending || this.state.online === false) {
      return;
    }
    if (pending.on) {
      const seconds = secondsUntil(pending.alarm.time, now);
      if (seconds > MAX_ALARM_S) {
        this.alarmTimer = setTimeout(() => this.flushAlarm().catch(() => {}), (seconds - MAX_ALARM_S + 30) * 1000);
        this.alarmTimer.unref?.();
        return;
      }
      await this.client.send(this.id, alarmCommand(seconds, pending.alarm));
    } else {
      await this.client.send(this.id, sleepTimerCommand(undefined));
    }
    if (this.pendingAlarm === pending) {
      this.pendingAlarm = undefined;
    }
    this.alarmOnBox = pending.on;
  }

  /** Stops waiting to set an alarm, at shutdown. */
  close(): void {
    clearTimeout(this.alarmTimer);
  }

  /**
   * Starts the tonie over: from its first chapter, not at its end. Taken as done once the box
   * has the command, as the chapter light does: the box tells its new place only seconds
   * later, and the light stayed where it was until then.
   */
  async restart(): Promise<void> {
    await this.client.send(this.id, playbackCommand('restart'));
    this.apply({ chapter: 1, ended: false });
  }

  async next(): Promise<void> {
    await this.client.send(this.id, playbackCommand('next'));
  }

  async previous(): Promise<void> {
    await this.client.send(this.id, playbackCommand('prev'));
  }
}
