import type { BoxState, TonieClient } from './client.ts';
import { errorMessage } from './client.ts';
import type { AlarmConfig, KeepAwake } from './config.ts';
import { secondsUntil } from './config.ts';
import { storyPercent, storyPlace } from './lengths.ts';
import type { Places } from './places.ts';
import { alarmCommand, playbackCommand, positionCommand, sleepTimerCommand, volumeCommand } from './topics.ts';

/**
 * The furthest an alarm can be set ahead, in seconds: the box keeps the time
 * in 16 bits — 83 868 seconds became 18 332, five hours instead of 23.
 */
export const MAX_ALARM_S = 65_535;

/** How much later a chapter may end than the box said before, its clock's jitter, before the place counts as moved back. */
const BACK_MS = 2000;

/** Within this much of a chapter's beginning, the box's "previous" goes to the chapter before. */
export const PREVIOUS_WITHIN_MS = 3000;

/** More of the chapter than this played, "previous" starts it again; else the chapter before. */
export const PREVIOUS_SHARE = 0.1;

/** How often the chapter light moves on while a story plays, as far as its percent changed. */
export const PROGRESS_TICK_MS = 5000;

/** How long after starting over to repeat what the box tells comes from that, not from someone at it. */
export const REPEAT_QUIET_MS = 30_000;

/** How often a box that plays nothing is kept awake: it switches off five minutes after its last use. */
export const KEEP_AWAKE_MS = 4 * 60_000;

/** How long the box has to tell the chapter a tonie is to go on at, before it is asked again. */
export const RESUME_RETRY_MS = 5000;

/** How often the box is asked for that chapter at most: just after a tonie is put on, it may not heed it. */
export const RESUME_TRIES = 4;

/** A chapter left this much before its end, or more, was skipped rather than played through. */
const SKIPPED_MS = 5000;

/** The sleep timer's length until the box has told its own: the tonies app's default. */
export const DEFAULT_SLEEP_TIMER_S = 1800;

/** Battery below 10 % and not charging counts as low. */
export const LOW_BATTERY = 10;

/** The battery is low: below LOW_BATTERY and not charging. */
export function isLow(state: BoxState): boolean {
  return state.battery !== undefined && state.battery < LOW_BATTERY && !state.charging;
}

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
  /** The place in the chapter, ms, while it does not play: where it was paused. */
  private held: number | undefined;
  /** Set while the plugin itself puts the place: the chapter changed, the place is given. */
  private placing = false;
  /** Passes the state on while a story plays, so the chapter light moves on. */
  private ticker: NodeJS.Timeout | undefined;
  /**
   * The least the chapter light shows while a story plays on: a length learned can make the
   * estimate smaller, and the light would go back; it stays until the place has caught up.
   * Gone when the place goes back for real — moved, a chapter back, another content.
   */
  private floor: { contentId: number | undefined; percent: number } | undefined;
  /**
   * Set while the content's chapter count is being looked up: the chapter light keeps what it
   * showed — after a restart, the tonie still on the box — rather than 1 % for a moment.
   */
  countingChapters = false;
  /** Starts the tonie over each time it has played to its end: the switch Repeat. */
  repeat = false;
  /** Keeps what the switch Repeat was set to, over a restart. */
  keepRepeat: (on: boolean) => void = () => {};
  /**
   * How long after the last interaction — a command from HomeKit, a tonie put on, a chapter
   * skipped or play at the box; not the volume — repeat still starts the tonie over; none: always.
   */
  repeatMs: number | undefined;
  /** When someone last did something with the box, epoch ms: from then, repeat runs for repeatMs. */
  private interactionAt: number | undefined;
  /** When repeat last started the tonie over: what the box tells next comes from that. */
  private repeatedAt: number | undefined;
  /** Pauses a tonie repeat started over once repeatMs have passed since the last interaction. */
  private repeatTimer: ReturnType<typeof setTimeout> | undefined;
  /** Keeps the box from switching itself off while it plays nothing: the setting keepAwake. */
  keepAwake: KeepAwake = 'off';
  /** Set once keeping the box awake failed: said once, until it works again. */
  private keepFailed = false;
  /** Runs while the box is kept awake. */
  private keeper: NodeJS.Timeout | undefined;
  /** Since when the box, awake, plays nothing, epoch ms; none while it plays. */
  private idleSince: number | undefined;
  /** The chapter each tonie was last at, to go on there when it is put on again: the setting rememberChapter. */
  places: Places | undefined;
  /** The tonie whose place is followed; none before the box has told one, or after it slept. */
  private followed: string | undefined;
  /** The chapter a tonie just put on is to go on at, until the box tells it is there. */
  private resuming: { chapter: number; tries: number; timer?: ReturnType<typeof setTimeout> } | undefined;
  /** Where a failure is told that no one waits for: starting over to repeat. */
  warn: (message: string) => void = () => {};
  /** Where what the plugin does of its own is told: repeating, or no more. */
  info: (message: string) => void = () => {};
  /** The time now, epoch ms: another in the tests. */
  now: () => number = () => Date.now();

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
    const now = this.now();
    const wasPlaying = this.state.playing === true;
    const place = this.position(now);
    const chapterBefore = this.state.chapter;
    const endsBefore = this.state.chapterEndsAt;
    // The chapter the plugin asked for, to go on there, is no one's doing.
    const resumed = this.resuming !== undefined && change.chapter === this.resuming.chapter;
    const interaction = !this.placing && !resumed && (this.repeatedAt === undefined || now - this.repeatedAt > REPEAT_QUIET_MS) ? this.isInteraction(change, place) : undefined;
    if (interaction !== undefined) {
      this.interacted(interaction, now);
    }
    // Played to its end, as the box tells it: not a tonie already at its end when the plugin started.
    const endedNow = change.ended === true && this.state.ended === false && !this.placing;
    Object.assign(this.state, change);
    // The chapter started again — the box's "previous" does so, as a CD player — or moved back
    // within it: it now ends later than it would have. The light may go back with it.
    if (change.chapter === chapterBefore && change.chapterEndsAt !== undefined && endsBefore !== undefined && change.chapterEndsAt - endsBefore > BACK_MS) {
      this.floor = undefined;
    }
    this.follow(change, now, wasPlaying, place, chapterBefore);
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
    if (this.state.playing === true) {
      this.idleSince = undefined;
    } else if (wasPlaying || woke || (change.online === true && this.idleSince === undefined)) {
      this.idleSince = now;
    }
    this.tick();
    this.checkAwake(wasPlaying);
    this.onChange(this.state);
    this.followPlace(change);
    if (endedNow && this.repeat && this.state.figure !== false) {
      this.repeatOver(now);
    }
  }

  /**
   * Remembers the chapter each tonie is at, and has one put on again go on there: the box does so
   * itself only for the tonie last on it, any other it starts at its first chapter.
   */
  private followPlace(change: BoxState): void {
    const { places } = this;
    if (!places) {
      return;
    }
    if (change.online === false || change.figure === false) {
      this.stopResuming();
      if (change.online === false) {
        this.followed = undefined;
      }
      return;
    }
    const { tonie, contentId, chapter } = this.state;
    if (change.chapter === undefined || chapter === undefined || tonie === undefined || contentId === undefined || this.state.figure === false) {
      this.resumeNow();
      return;
    }
    if (tonie !== this.followed && !this.placing) {
      // Another tonie is told with its content; without, the chapter could be the one before's.
      if (change.contentId === undefined) {
        return;
      }
      this.stopResuming();
      this.followed = tonie;
      const last = places.of(tonie, contentId);
      if (chapter === 1 && last > 1 && !change.ended) {
        this.resuming = { chapter: last, tries: 0 };
      }
    }
    if (this.resuming && chapter === 1 && !change.ended && !this.placing) {
      this.resumeNow();
      return;
    }
    // There, or gone elsewhere at the box or from HomeKit: from here on, that is its place.
    this.stopResuming();
    places.keep(tonie, contentId, change.ended ? 1 : chapter);
  }

  /** Asks the box for the chapter to go on at, once it plays; again while it does not tell it is there. */
  private resumeNow(): void {
    const { resuming } = this;
    if (!resuming || resuming.timer || this.state.playing !== true) {
      return;
    }
    if (resuming.tries >= RESUME_TRIES) {
      this.stopResuming();
      this.warn(`Remember last chapter: the box did not go to chapter ${resuming.chapter}.`);
      return;
    }
    if (resuming.tries === 0) {
      this.info(`Remember last chapter: on from chapter ${resuming.chapter}, where this tonie was last.`);
    }
    resuming.tries++;
    resuming.timer = setTimeout(() => {
      resuming.timer = undefined;
      if (this.resuming === resuming) {
        this.resumeNow();
      }
    }, RESUME_RETRY_MS);
    resuming.timer.unref?.();
    // Not sent: asked again when the timer is up.
    this.client.send(this.id, positionCommand(resuming.chapter)).catch(() => {});
  }

  private stopResuming(): void {
    clearTimeout(this.resuming?.timer);
    this.resuming = undefined;
  }

  /**
   * What the box tells that someone did at it: another tonie, play again, the volume, a chapter
   * skipped or jumped to — not one played through to the next.
   */
  private isInteraction(change: BoxState, place: number): string | undefined {
    const s = this.state;
    if (change.contentId !== undefined && change.contentId !== s.contentId) {
      return 'another content on the box';
    }
    if (change.figure === true && s.figure === false) {
      return 'a tonie put on';
    }
    if (change.playing === true && s.playing === false) {
      return 'play at the box';
    }
    // Played to its end: the box tells it with the first chapter (21.12.2026: 25 to 1, ended) — no skip.
    if (change.chapter !== undefined && s.chapter !== undefined && change.chapter !== s.chapter && change.ended !== true) {
      if (change.chapter !== s.chapter + 1) {
        return `chapter ${s.chapter} to ${change.chapter} at the box`;
      }
      if (s.chapterLength !== undefined && place < s.chapterLength - SKIPPED_MS) {
        return `chapter ${s.chapter} skipped at the box, ${Math.round((s.chapterLength - place) / 1000)} s before its end`;
      }
    }
    return undefined;
  }

  /** Someone did something with the box: repeat runs on from now — told, with repeat on, to see what counted. */
  private interacted(what: string, now = this.now()): void {
    this.interactionAt = now;
    if (this.repeat) {
      this.info(`Repeat: ${what} — its hours run anew from now.`);
    }
  }

  /** Repeat on or off, box online or not; switched on, its hours run from now. */
  async setRepeat(on: boolean): Promise<void> {
    if (on === this.repeat) {
      return;
    }
    this.repeat = on;
    this.keepRepeat(on);
    if (on) {
      this.interacted('switched on');
    } else {
      clearTimeout(this.repeatTimer);
      this.repeatTimer = undefined;
      this.info('Repeat: switched off.');
    }
  }

  /** The tonie played to its end, repeat on: over again, unless repeatMs have passed since the last interaction. */
  private repeatOver(now: number): void {
    this.interactionAt ??= now;
    if (this.repeatMs !== undefined && now - this.interactionAt >= this.repeatMs) {
      this.info(`Repeat: played to its end, not started over — ${Math.round(this.repeatMs / 3_600_000)} h since the last interaction.`);
      return;
    }
    this.repeatedAt = now;
    this.info('Repeat: played to its end, started over.');
    this.startOver().catch((error: unknown) => this.warn(`Could not start the tonie over to repeat it: ${errorMessage(error)}`));
    this.armRepeatStop(now);
  }

  /** Waits until repeatMs have passed since the last interaction, to pause the tonie repeated. */
  private armRepeatStop(now: number): void {
    clearTimeout(this.repeatTimer);
    this.repeatTimer = undefined;
    if (this.repeatMs === undefined || this.interactionAt === undefined) {
      return;
    }
    this.repeatTimer = setTimeout(() => this.repeatStop(), Math.max(0, this.interactionAt + this.repeatMs - now));
    this.repeatTimer.unref?.();
  }

  /**
   * Repeat's hours are up: the tonie, started over since the last interaction, is paused — not
   * played to its end. An interaction since then: the hours run anew from it.
   */
  private repeatStop(): void {
    this.repeatTimer = undefined;
    const now = this.now();
    if (!this.repeat || this.repeatMs === undefined || this.interactionAt === undefined || this.repeatedAt === undefined || this.repeatedAt < this.interactionAt) {
      return;
    }
    if (now - this.interactionAt < this.repeatMs) {
      this.armRepeatStop(now);
      return;
    }
    if (this.state.playing !== true) {
      return;
    }
    this.info(`Repeat: paused — ${Math.round(this.repeatMs / 3_600_000)} h since the last interaction.`);
    this.client
      .send(this.id, playbackCommand('pause'))
      .then(() => this.apply({ playing: false }))
      .catch((error: unknown) => this.warn(`Could not pause the tonie repeated: ${errorMessage(error)}`));
  }

  /**
   * Keeps the place in the chapter: the box tells it, while playing, as when the chapter ends;
   * paused, it stays where it was; a chapter the box has not timed yet starts at its beginning.
   */
  private follow(change: BoxState, now: number, wasPlaying: boolean, place: number, chapterBefore: number | undefined): void {
    const s = this.state;
    const newChapter = change.chapter !== undefined && change.chapter !== chapterBefore;
    // Back for real: the light may go back with it.
    if (newChapter && chapterBefore !== undefined && change.chapter! < chapterBefore) {
      this.floor = undefined;
    }
    if (this.placing) {
      return;
    }
    if (newChapter) {
      this.held = 0;
      if (change.chapterEndsAt === undefined) {
        s.chapterLength = s.lengths?.[change.chapter! - 1];
        s.chapterEndsAt = undefined;
      }
    } else if (wasPlaying && !s.playing) {
      this.held = place;
    }
    // Playing again, or another chapter, and the box has not said when it ends: from the place held.
    if (s.playing && change.chapterEndsAt === undefined && (!wasPlaying || newChapter) && s.chapterLength) {
      s.chapterEndsAt = now + s.chapterLength - (this.held ?? 0);
    }
  }

  /** The place in the chapter playing, ms from its beginning. */
  position(now = this.now()): number {
    const s = this.state;
    if (s.playing && s.chapterEndsAt !== undefined && s.chapterLength) {
      return Math.min(s.chapterLength, Math.max(0, s.chapterLength - (s.chapterEndsAt - now)));
    }
    return this.held ?? 0;
  }

  /** The chapter lengths known, the one playing as the box tells it. */
  private knownLengths(): (number | undefined)[] {
    const lengths = [...(this.state.lengths ?? [])];
    if (this.state.chapter && this.state.chapterLength) {
      lengths[this.state.chapter - 1] = this.state.chapterLength;
    }
    return lengths;
  }

  /**
   * How far the story is, for the chapter light: by time, once a chapter's length is known —
   * at least 1 %, at most 99 % until it has played to its end; else by chapters.
   */
  progressPercent(): number {
    const s = this.state;
    if (s.ended) {
      return 100;
    }
    const story = storyPercent(s.chapter, s.chapters, this.knownLengths(), this.position());
    if (story === undefined) {
      return chapterPercent(s.chapter, s.chapters);
    }
    let percent = Math.min(99, Math.max(MIN_CHAPTER_PERCENT, Math.floor(story)));
    if (this.floor && this.floor.contentId === s.contentId) {
      percent = Math.max(percent, this.floor.percent);
    }
    this.floor = { contentId: s.contentId, percent };
    return percent;
  }

  /**
   * The chapter light's value for HomeKit: none — the last one kept — before the box has told
   * its chapter, after a restart, or while the chapters are being counted.
   */
  shownPercent(): number | undefined {
    if (this.state.ended) {
      return 100;
    }
    return this.countingChapters || this.state.chapter === undefined ? undefined : this.progressPercent();
  }

  /** While a story plays and its progress is by time, passes the state on every PROGRESS_TICK_MS. */
  private tick(): void {
    const s = this.state;
    const moving = s.playing === true && !s.ended && storyPercent(s.chapter, s.chapters, this.knownLengths(), 0) !== undefined;
    if (moving && !this.ticker) {
      this.ticker = setInterval(() => this.onChange(this.state), PROGRESS_TICK_MS);
      this.ticker.unref?.();
    } else if (!moving && this.ticker) {
      clearInterval(this.ticker);
      this.ticker = undefined;
    }
  }

  /** How long the box has played nothing, in ms; none while it plays or before it told so. */
  idleFor(now = this.now()): number | undefined {
    return this.idleSince === undefined ? undefined : now - this.idleSince;
  }

  /**
   * Keeps the box awake while it is online and plays nothing: on its charger only, or always —
   * then not with the battery low and no charger. At once too, unless it just stopped playing:
   * it may have been idle for minutes when its charger is plugged in or the plugin starts.
   */
  private checkAwake(justPlayed: boolean): void {
    const s = this.state;
    const allowed = this.keepAwake === 'always' ? !isLow(s) : this.keepAwake === 'charging' && s.charging === true;
    const wanted = allowed && s.online === true && s.playing !== true;
    if (wanted && !this.keeper) {
      this.keeper = setInterval(() => void this.holdAwake(), KEEP_AWAKE_MS);
      this.keeper.unref?.();
      if (!justPlayed) {
        void this.holdAwake();
      }
    } else if (!wanted && this.keeper) {
      clearInterval(this.keeper);
      this.keeper = undefined;
    }
  }

  /** Keeps the box awake once; a failure is said once, and tried again the next time. */
  private async holdAwake(): Promise<void> {
    try {
      await this.client.keepAwake?.(this.id);
      this.keepFailed = false;
    } catch (error) {
      if (!this.keepFailed) {
        this.keepFailed = true;
        this.warn(`Could not keep the box awake: ${errorMessage(error)}`);
      }
    }
  }

  /** Puts the place: the chapter, ms into it — as a command to the box made it. */
  private placeAt(chapter: number, ms: number): void {
    const length = this.state.lengths?.[chapter - 1] ?? (chapter === this.state.chapter ? this.state.chapterLength : undefined);
    this.held = ms;
    this.floor = undefined;
    this.placing = true;
    try {
      this.apply({
        chapter,
        ended: false,
        chapterLength: length,
        chapterEndsAt: this.state.playing && length ? this.now() + length - ms : undefined,
      });
    } finally {
      this.placing = false;
    }
  }

  async setPlaying(playing: boolean): Promise<void> {
    this.interacted(`HomeKit: ${playing ? 'play' : 'pause'}`);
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

  /** The volume so many steps up or down, as the box's ears do. */
  async stepVolume(steps: number): Promise<void> {
    const level = this.pendingLevel ?? this.state.volumeLevel ?? this.scale.levelFor(this.state.volume ?? this.lastVolume);
    await this.setVolume(this.scale.percentOf(Math.max(0, level + steps)));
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

  /**
   * Jumps to the beginning of the chapter a percentage of the story is in — by time, once a
   * chapter's length is known, else to the chapter nearest; 100 % to the last chapter. The box
   * starts a chapter only from its beginning: the ms of setPosition are not heeded, to another
   * chapter or within this one (2.12.2026, every jump at 0:00). Within the chapter playing,
   * then, nothing — a slider moved a little would start it again. Nothing while the count is
   * unknown.
   */
  async setChapterPercent(percent: number): Promise<void> {
    this.interacted('HomeKit: chapter light');
    const chapters = this.state.chapters;
    if (!chapters) {
      throw new Error('the number of chapters is not known');
    }
    const place = clampPercent(percent) >= 100 ? undefined : storyPlace(clampPercent(percent), chapters, this.knownLengths());
    if (place) {
      if (place.chapter === this.state.chapter) {
        return;
      }
      await this.client.send(this.id, positionCommand(place.chapter));
      this.placeAt(place.chapter, 0);
      return;
    }
    const chapter = chapterAt(percent, chapters);
    if (chapter === this.state.chapter) {
      return;
    }
    await this.client.send(this.id, positionCommand(chapter));
    this.placeAt(chapter, 0);
  }

  /** Starts the sleep timer — in place of an alarm set — or stops it; an alarm it leaves. */
  async setSleepTimer(on: boolean): Promise<void> {
    this.interacted(`HomeKit: sleep timer ${on ? 'on' : 'off'}`);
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

  /** Stops waiting to set an alarm or to pause a repeat, at shutdown. */
  close(): void {
    clearTimeout(this.alarmTimer);
    clearTimeout(this.repeatTimer);
    this.stopResuming();
    clearInterval(this.keeper);
    this.keeper = undefined;
    clearInterval(this.ticker);
    this.ticker = undefined;
  }

  /**
   * Starts the tonie over: from its first chapter, not at its end. Taken as done once the box
   * has the command, as the chapter light does: the box tells its new place only seconds
   * later, and the light stayed where it was until then.
   */
  async restart(): Promise<void> {
    this.interacted('HomeKit: start over');
    await this.startOver();
  }

  /** Starts the tonie over, as the box's own restart does. */
  private async startOver(): Promise<void> {
    await this.client.send(this.id, playbackCommand('restart'));
    this.placeAt(1, 0);
  }

  /** The next chapter, shown at once from its beginning: the box tells it a second or two later. */
  async next(): Promise<void> {
    this.interacted('HomeKit: next chapter');
    await this.client.send(this.id, playbackCommand('next'));
    const { chapter, chapters } = this.state;
    if (chapter && (!chapters || chapter < chapters)) {
      this.placeAt(chapter + 1, 0);
    }
  }

  /**
   * Back, shown at once: more than PREVIOUS_SHARE of the chapter played, to its beginning; else
   * to the beginning of the chapter before — the first chapter's own. Jumped to by the plugin,
   * not the box's own "previous", which goes back a chapter only within its first seconds
   * (2.12.2026: 2 s in, chapter 13 after 14; 13 and 30 s in, 14 again). Without the chapter's
   * length, the box's own, as it does it.
   */
  async previous(): Promise<void> {
    this.interacted('HomeKit: previous chapter');
    const { chapter, chapterLength } = this.state;
    if (!chapter || !chapterLength) {
      await this.client.send(this.id, playbackCommand('prev'));
      if (chapter) {
        this.placeAt(this.position() < PREVIOUS_WITHIN_MS && chapter > 1 ? chapter - 1 : chapter, 0);
      }
      return;
    }
    const to = this.position() > chapterLength * PREVIOUS_SHARE || chapter === 1 ? chapter : chapter - 1;
    await this.client.send(this.id, positionCommand(to));
    this.placeAt(to, 0);
  }
}
