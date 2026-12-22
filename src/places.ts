import { readFileSync } from 'node:fs';

import { errorMessage } from './client.ts';
import { writeJsonFile } from './files.ts';

/**
 * The chapter each tonie was last at, for the setting rememberChapter: the box itself remembers
 * only the tonie last on it. Kept in a file beside the settings, by the tonie's ID, with its
 * content: a Creative-Tonie recorded anew starts at its beginning.
 */
export class Places {
  private known = new Map<string, { contentId: number; chapter: number }>();
  private readonly file: string | undefined;
  private readonly warn: (message: string) => void;
  private saving: Promise<void> = Promise.resolve();

  constructor(options: { file?: string; warn?: (message: string) => void } = {}) {
    this.file = options.file;
    this.warn = options.warn ?? (() => {});
    if (this.file) {
      try {
        const data: unknown = JSON.parse(readFileSync(this.file, 'utf8'));
        for (const [tonie, place] of Object.entries(data && typeof data === 'object' ? data : {})) {
          if (Number.isInteger(place?.contentId) && Number.isInteger(place?.chapter) && place.chapter > 1) {
            this.known.set(tonie, { contentId: place.contentId, chapter: place.chapter });
          }
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          this.warn(`Could not read where the tonies were: ${errorMessage(error)}`);
        }
      }
    }
  }

  /** The chapter a tonie was last at, from 1; 1 for one not known, or with another content. */
  of(tonie: string, contentId: number): number {
    const place = this.known.get(tonie);
    return place?.contentId === contentId ? place.chapter : 1;
  }

  /** Takes the chapter a tonie is at; the first is nothing to remember. */
  keep(tonie: string, contentId: number, chapter: number): void {
    const place = this.known.get(tonie);
    if (chapter > 1) {
      if (place?.contentId === contentId && place.chapter === chapter) {
        return;
      }
      this.known.set(tonie, { contentId, chapter });
    } else if (!this.known.delete(tonie)) {
      return;
    }
    const file = this.file;
    if (file) {
      // Written one after the other, never two at once.
      this.saving = this.saving
        .then(() => writeJsonFile(file, Object.fromEntries(this.known)))
        .catch((error) => this.warn(`Could not save where the tonies were: ${errorMessage(error)}`));
    }
  }

  /** Waits for what is being written: for the tests. */
  async settled(): Promise<void> {
    await this.saving;
  }
}
