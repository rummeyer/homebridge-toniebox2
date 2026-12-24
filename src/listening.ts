import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';

import type { BoxState } from './client.ts';
import { errorMessage } from './client.ts';

/** Where the listening times are kept, beside the settings; read by the settings page too. */
export const LISTENING_FILE = 'toniebox2-listening.json';

/** While something plays, its time is booked and saved this often. */
export const BOOK_EVERY_MS = 60_000;

/** More than this between two bookings was not listened to: the computer slept, say. */
const MAX_GAP_MS = 2 * BOOK_EVERY_MS;

/** Days older than this are kept as months: the table asks for 30 days at most, or for all. */
const KEEP_DAYS = 40;

/** A chapter whose length the box did not tell counts as played from here on. */
const PLAYED_FROM_MS = 30_000;

/** What a content is called is asked again after a day when it was not found. */
const ASK_AGAIN_MS = 24 * 3_600_000;

/** What a tonie and its chapters are called. */
export interface TonieInfo {
  /** The series, or a Creative-Tonie's own name. */
  name: string;
  /** The story's title within the series. */
  title?: string;
  /** The chapters' titles, in order; empty when not known. */
  chapters: string[];
}

/** What was heard of one tonie. */
interface Heard {
  name?: string;
  title?: string;
  /** Content ID → its chapters' titles: a Creative-Tonie has another content each time it is recorded. */
  contents: Record<string, string[]>;
  /** Day (2026-12-22) or month (2026-11) → content ID/chapter → milliseconds. */
  times: Record<string, Record<string, number>>;
  /** Likewise, how often each chapter was played; none in a file from before 1.10. */
  plays?: Record<string, Record<string, number>>;
}

/** A chapter as it is listened to, pauses and all, until another one of the tonie plays. */
interface Visit {
  contentId: number;
  chapter: number;
  ms: number;
  /** How often it was counted as played. */
  plays: number;
}

/** How often a chapter was played in the time listened to it: once from its half on, twice from one and a half. */
function playsIn(ms: number, length: number | undefined): number {
  return length ? Math.floor(ms / length + 0.5) : Number(ms >= PLAYED_FROM_MS);
}

/** Tonie ID → what was heard of it. */
export type Ledger = Record<string, Heard>;

/** A date's day, local time: 2026-12-22. */
export function dayKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** The day `days` before a date's. */
function daysBefore(date: Date, days: number): string {
  return dayKey(new Date(date.getFullYear(), date.getMonth(), date.getDate() - days));
}

/** The listening times as kept in a file; what is not of that shape is left out. */
export function parseLedger(data: unknown): Ledger {
  const ledger: Ledger = {};
  for (const [tonie, heard] of Object.entries(data && typeof data === 'object' ? (data as Ledger) : {})) {
    if (heard && typeof heard.times === 'object' && heard.times && typeof heard.contents === 'object' && heard.contents) {
      ledger[tonie] = heard;
    }
  }
  return ledger;
}

/**
 * How long each tonie was listened to and how often each of its chapters was played, from what
 * the boxes report: summed per day, all boxes together. The titles are looked up once and kept with it.
 */
export class Listening {
  private ledger: Ledger = {};
  /** What each box plays now, and up to when it is booked. */
  private readonly playing = new Map<string, { tonie: string; contentId: number; chapter: number; length?: number; since: number }>();
  /** Box and tonie → the chapter it is in: a tonie put back on goes on there, and has not played it anew. */
  private readonly visits = new Map<string, Visit>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly asked = new Map<number, number>();
  private saving: Promise<void> = Promise.resolve();
  /** Saves not done yet. */
  private unsaved = 0;
  /** Set by close: it has saved all there is, and nothing is written after it. */
  private closed = false;
  private readonly file: string | undefined;
  private readonly describe: (tonie: string, contentId: number) => Promise<TonieInfo | undefined>;
  private readonly warn: (message: string) => void;
  private readonly now: () => number;

  constructor(
    options: {
      file?: string;
      describe?: (tonie: string, contentId: number) => Promise<TonieInfo | undefined>;
      warn?: (message: string) => void;
      now?: () => number;
    } = {},
  ) {
    this.file = options.file;
    this.describe = options.describe ?? (async () => undefined);
    this.warn = options.warn ?? (() => {});
    this.now = options.now ?? (() => Date.now());
    if (this.file) {
      try {
        this.ledger = parseLedger(JSON.parse(readFileSync(this.file, 'utf8')));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          this.warn(`Could not read the listening times, starting anew; the old file is kept as ${this.file}.broken: ${errorMessage(error)}`);
          try {
            renameSync(this.file, `${this.file}.broken`);
          } catch {
            // Nothing to keep.
          }
        }
      }
    }
  }

  /** Takes a box's state, each time it changes: books what played until now, and notes what plays from now. */
  track(boxId: string, state: BoxState): void {
    this.book(boxId);
    const { tonie, contentId, chapter } = state;
    if (state.playing === true && !state.ended && state.figure !== false && tonie !== undefined && contentId !== undefined && chapter !== undefined) {
      this.playing.set(boxId, { tonie, contentId, chapter, length: state.chapterLength, since: this.now() });
      this.timer ??= setInterval(() => this.bookAll(), BOOK_EVERY_MS);
      this.timer.unref?.();
    } else if (this.playing.delete(boxId)) {
      if (!this.playing.size) {
        clearInterval(this.timer);
        this.timer = undefined;
      }
      this.save();
    }
    if (state.ended && tonie !== undefined) {
      this.visits.delete(`${boxId}/${tonie}`);
    }
  }

  private bookAll(): void {
    for (const boxId of this.playing.keys()) {
      this.book(boxId);
    }
    this.save();
  }

  /** Books what a box played since the last time. */
  private book(boxId: string): void {
    const playing = this.playing.get(boxId);
    if (!playing) {
      return;
    }
    const now = this.now();
    const ms = Math.min(now - playing.since, MAX_GAP_MS);
    playing.since = now;
    if (ms <= 0) {
      return;
    }
    const { tonie, contentId, chapter } = playing;
    const heard = (this.ledger[tonie] ??= { contents: {}, times: {} });
    const day = (heard.times[dayKey(new Date(now))] ??= {});
    const key = `${contentId}/${chapter}`;
    day[key] = (day[key] ?? 0) + ms;
    let visit = this.visits.get(`${boxId}/${tonie}`);
    if (visit?.contentId !== contentId || visit.chapter !== chapter) {
      visit = { contentId, chapter, ms: 0, plays: 0 };
      this.visits.set(`${boxId}/${tonie}`, visit);
    }
    visit.ms += ms;
    const more = playsIn(visit.ms, playing.length) - visit.plays;
    if (more > 0) {
      visit.plays += more;
      const plays = ((heard.plays ??= {})[dayKey(new Date(now))] ??= {});
      plays[key] = (plays[key] ?? 0) + more;
    }
    if (!heard.contents[contentId]) {
      void this.ask(tonie, contentId);
    }
  }

  /** Looks up what a content is called, at most once a day until it is known. */
  private async ask(tonie: string, contentId: number): Promise<void> {
    const now = this.now();
    if (now - (this.asked.get(contentId) ?? -Infinity) < ASK_AGAIN_MS) {
      return;
    }
    this.asked.set(contentId, now);
    try {
      const info = await this.describe(tonie, contentId);
      const heard = this.ledger[tonie];
      if (info && heard) {
        heard.name = info.name;
        heard.title = info.title;
        heard.contents[contentId] = info.chapters;
        this.save();
      }
    } catch (error) {
      this.warn(`Could not look up what the tonie is called: ${errorMessage(error)}`);
    }
  }

  /** Adds the days gone by long ago to their months. */
  private fold(): void {
    const oldest = daysBefore(new Date(this.now()), KEEP_DAYS);
    for (const days of Object.values(this.ledger).flatMap(({ times, plays }) => [times, plays ?? {}])) {
      for (const [day, chapters] of Object.entries(days)) {
        if (day.length > 7 && day < oldest) {
          const month = (days[day.slice(0, 7)] ??= {});
          for (const [key, value] of Object.entries(chapters)) {
            month[key] = (month[key] ?? 0) + value;
          }
          delete days[day];
        }
      }
    }
  }

  private save(): void {
    const file = this.file;
    if (file && !this.closed) {
      this.fold();
      this.unsaved++;
      // Written one after the other, never two at once.
      this.saving = this.saving
        .then(async () => {
          await writeFile(`${file}.tmp`, JSON.stringify(this.ledger));
          // Closed while this was written: what close saved is newer, and stays.
          if (!this.closed) {
            renameSync(`${file}.tmp`, file);
          }
        })
        .catch((error) => this.warn(`Could not save the listening times: ${errorMessage(error)}`))
        .finally(() => this.unsaved--);
    }
  }

  /** Books and saves what plays, at once: Homebridge stops, and does not wait. */
  close(): void {
    clearInterval(this.timer);
    this.timer = undefined;
    this.closed = true;
    if (this.file && (this.playing.size || this.unsaved)) {
      for (const boxId of this.playing.keys()) {
        this.book(boxId);
      }
      try {
        writeFileSync(`${this.file}.last`, JSON.stringify(this.ledger));
        renameSync(`${this.file}.last`, this.file);
      } catch (error) {
        this.warn(`Could not save the listening times: ${errorMessage(error)}`);
      }
    }
    this.playing.clear();
  }

  /** Waits for what is being written: for the tests. */
  async settled(): Promise<void> {
    await this.saving;
  }
}

/** A tonie: the seconds it was listened to per period, in the periods' order. */
export interface ListeningRow {
  name: string;
  title?: string;
  values: number[];
  /** Its chapters, the most played first: how often per period, however long they are. */
  chapters: { name: string; plays: number[] }[];
}

export interface ListeningTable {
  periods: string[];
  /** The tonies, the most heard first. */
  rows: ListeningRow[];
  total: number[];
}

/** Less than this overall is not listed: a tonie only passed by. */
const LISTED_FROM_S = 30;

/** The table on the settings page, from the ledger. */
export function listeningTable(ledger: Ledger, now: Date): ListeningTable {
  const from = [dayKey(now), daysBefore(now, 6), daysBefore(now, 29), ''];
  const add = (sums: number[], day: string, value: number) =>
    from.forEach((first, i) => {
      // A month — days long gone — counts overall only.
      if (first === '' || (day.length > 7 && day >= first)) {
        sums[i] += value;
      }
    });
  const seconds = (sums: number[]) => sums.map((ms) => Math.round(ms / 1000));
  const total = from.map(() => 0);
  const rows = Object.entries(ledger).map(([tonie, heard]) => {
    const sums = from.map(() => 0);
    // By title: the same chapter in another content — recorded anew — is the same.
    const chapters = new Map<string, number[]>();
    for (const [day, times] of Object.entries(heard.times)) {
      for (const ms of Object.values(times)) {
        add(sums, day, ms);
        add(total, day, ms);
      }
    }
    for (const [day, plays] of Object.entries(heard.plays ?? {})) {
      for (const [key, count] of Object.entries(plays)) {
        const [contentId, chapter] = key.split('/');
        const name = heard.contents[contentId]?.[Number(chapter) - 1] || `Chapter ${chapter}`;
        if (!chapters.has(name)) {
          chapters.set(name, from.map(() => 0));
        }
        add(chapters.get(name)!, day, count);
      }
    }
    return {
      name: heard.name ?? `Tonie ${tonie}`,
      ...(heard.title ? { title: heard.title } : {}),
      values: seconds(sums),
      chapters: [...chapters].map(([name, plays]) => ({ name, plays })).sort((a, b) => b.plays[3] - a.plays[3]),
    };
  });
  return {
    periods: ['Today', '7 days', '30 days', 'Overall'],
    rows: rows.filter(({ values }) => values[3] >= LISTED_FROM_S).sort((a, b) => b.values[3] - a.values[3]),
    total: seconds(total),
  };
}
