import type { BoxState, TonieClient } from './client.ts';
import { playbackCommand, positionCommand, sleepTimerCommand, volumeCommand } from './topics.ts';

/** The sleep timer's length until the box has told its own: the tonies app's default. */
export const DEFAULT_SLEEP_TIMER_S = 1800;

/** Clamps and rounds a HomeKit percentage. */
export function clampPercent(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(100, Math.max(0, Math.round(value)));
}

/** Until the box has told its scale: one step at 5 %, as seen on a Toniebox 2. */
export const DEFAULT_MAX_LEVEL = 20;

/** The box's step for a percentage, on a scale whose top step is maxLevel. */
export function levelFor(percent: number, maxLevel: number): number {
  return Math.round((clampPercent(percent) * maxLevel) / 100);
}

/** How far the chapter is through the content, 100 % the last. */
export function chapterPercent(chapter: number | undefined, chapters: number | undefined): number {
  if (!chapter || !chapters) {
    return 0;
  }
  return clampPercent((Math.min(chapter, chapters) * 100) / chapters);
}

/** The chapter a percentage points to: the nearest, as chapterPercent shows it. */
export function chapterAt(percent: number, chapters: number): number {
  return Math.min(chapters, Math.max(1, Math.round((clampPercent(percent) * chapters) / 100)));
}

/**
 * One box: what HomeKit asks of it, turned into commands, and the state the
 * box reports, kept for HomeKit to read. Free of HAP so it can be tested.
 */
export class BoxController {
  readonly state: BoxState = {};
  /** The last volume above zero, to come back to when switched on again. */
  private lastVolume = 30;
  /** The box's top volume step, learned from what it reports. */
  maxLevel = DEFAULT_MAX_LEVEL;
  /** The step the scale was learned from: a higher one is more exact. */
  private learnedFrom = 0;

  readonly id: string;
  private readonly client: TonieClient;
  private readonly onChange: (state: BoxState) => void;

  constructor(id: string, client: TonieClient, onChange: (state: BoxState) => void = () => {}) {
    this.id = id;
    this.client = client;
    this.onChange = onChange;
  }

  /** Takes a change the box reported. */
  apply(change: BoxState): void {
    Object.assign(this.state, change);
    // An offline box sleeps: it plays nothing until it is woken at its ear.
    if (change.online === false) {
      this.state.playing = false;
    }
    if (change.volume !== undefined && change.volume > 0) {
      this.lastVolume = change.volume;
      if (change.volumeLevel !== undefined && change.volumeLevel >= this.learnedFrom && change.volumeLevel > 0) {
        this.maxLevel = Math.max(1, Math.round((change.volumeLevel * 100) / change.volume));
        this.learnedFrom = change.volumeLevel;
      }
    }
    this.onChange(this.state);
  }

  async setPlaying(playing: boolean): Promise<void> {
    await this.client.send(this.id, playbackCommand(playing ? 'start' : 'pause'));
    this.apply({ playing });
  }

  async setVolume(percent: number): Promise<void> {
    const volume = clampPercent(percent);
    const level = levelFor(volume, this.maxLevel);
    await this.client.send(this.id, volumeCommand(level));
    // Shown as the step it became, until the box confirms.
    this.apply({ volume: Math.round((level * 100) / this.maxLevel), volumeLevel: level });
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

  /** Starts the sleep timer for the length set in the tonies app, or stops it. */
  async setSleepTimer(on: boolean): Promise<void> {
    await this.client.send(this.id, sleepTimerCommand(on ? (this.state.sleepTimerDefault ?? DEFAULT_SLEEP_TIMER_S) : undefined));
    this.apply({ sleepTimer: on });
  }

  async restart(): Promise<void> {
    await this.client.send(this.id, playbackCommand('restart'));
  }

  async next(): Promise<void> {
    await this.client.send(this.id, playbackCommand('next'));
  }

  async previous(): Promise<void> {
    await this.client.send(this.id, playbackCommand('prev'));
  }
}
