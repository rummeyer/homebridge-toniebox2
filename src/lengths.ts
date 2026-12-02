import { readFileSync } from 'node:fs';

import { errorMessage } from './client.ts';
import { writeJsonFile } from './files.ts';

/**
 * How long each chapter of a content is, learned while listening: the box tells the length of
 * the chapter it plays, and nothing else asks the cloud for it. Kept in a file beside the
 * settings, by audio ID, so a story heard once is known after a restart too.
 */
export class ChapterLengths {
  /** Audio ID → chapter (from 1) → ms. */
  private known: Record<string, Record<string, number>> = {};
  private readonly file: string | undefined;
  private readonly warn: (message: string) => void;
  private saving: Promise<void> = Promise.resolve();

  constructor(options: { file?: string; warn?: (message: string) => void } = {}) {
    this.file = options.file;
    this.warn = options.warn ?? (() => {});
    if (this.file) {
      try {
        const data: unknown = JSON.parse(readFileSync(this.file, 'utf8'));
        if (data && typeof data === 'object' && !Array.isArray(data)) {
          this.known = data as Record<string, Record<string, number>>;
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          this.warn(`Could not read the chapter lengths: ${errorMessage(error)}`);
        }
      }
    }
  }

  /** The lengths known of a content: [0] is chapter 1, a gap one not heard yet. */
  of(contentId: number): (number | undefined)[] {
    const chapters = this.known[String(contentId)] ?? {};
    const lengths: (number | undefined)[] = [];
    for (const [chapter, ms] of Object.entries(chapters)) {
      const n = Number(chapter);
      if (Number.isInteger(n) && n >= 1 && Number.isFinite(ms) && ms > 0) {
        lengths[n - 1] = ms;
      }
    }
    return lengths;
  }

  /** Takes the length of a chapter heard; true when it was not known so. */
  learn(contentId: number, chapter: number, ms: number): boolean {
    if (!Number.isInteger(chapter) || chapter < 1 || !(ms > 0)) {
      return false;
    }
    const chapters = (this.known[String(contentId)] ??= {});
    if (chapters[String(chapter)] === ms) {
      return false;
    }
    chapters[String(chapter)] = ms;
    this.save();
    return true;
  }

  /** Written one after the other, never two at once. */
  private save(): void {
    const file = this.file;
    if (!file) {
      return;
    }
    this.saving = this.saving
      .then(() => writeJsonFile(file, this.known))
      .catch((error) => this.warn(`Could not save the chapter lengths: ${errorMessage(error)}`));
  }

  /** Waits for what is being written: for the tests. */
  async settled(): Promise<void> {
    await this.saving;
  }
}

/**
 * How far a story is, 0–100, by time: the chapters before, and the place in this one, of
 * them all — a chapter not heard yet counted as long as those heard are on average.
 * Undefined while no length is known, or the chapter or the count is not.
 */
export function storyPercent(
  chapter: number | undefined,
  chapters: number | undefined,
  lengths: (number | undefined)[] | undefined,
  positionMs: number,
): number | undefined {
  const all = storyLengths(chapters, lengths);
  if (!all || !chapter) {
    return undefined;
  }
  const at = Math.min(chapter, all.length);
  const before = all.slice(0, at - 1).reduce((sum, ms) => sum + ms, 0);
  const place = Math.min(Math.max(positionMs, 0), all[at - 1]);
  const total = all.reduce((sum, ms) => sum + ms, 0);
  return ((before + place) * 100) / total;
}

/** Where a percentage of the story is: the chapter (from 1) and ms into it. */
export function storyPlace(percent: number, chapters: number | undefined, lengths: (number | undefined)[] | undefined): { chapter: number; ms: number } | undefined {
  const all = storyLengths(chapters, lengths);
  if (!all) {
    return undefined;
  }
  const total = all.reduce((sum, ms) => sum + ms, 0);
  let left = (Math.min(Math.max(percent, 0), 100) * total) / 100;
  for (let i = 0; i < all.length; i++) {
    if (left < all[i] || i === all.length - 1) {
      return { chapter: i + 1, ms: Math.min(left, all[i]) };
    }
    left -= all[i];
  }
  return undefined;
}

/** Every chapter's length, those not heard as the average of those heard; undefined while none is. */
function storyLengths(chapters: number | undefined, lengths: (number | undefined)[] | undefined): number[] | undefined {
  if (!chapters || !lengths) {
    return undefined;
  }
  const heard = lengths.slice(0, chapters).filter((ms): ms is number => ms !== undefined && ms > 0);
  if (!heard.length) {
    return undefined;
  }
  const average = heard.reduce((sum, ms) => sum + ms, 0) / heard.length;
  return Array.from({ length: chapters }, (_, i) => (lengths[i] !== undefined && lengths[i]! > 0 ? lengths[i]! : average));
}
