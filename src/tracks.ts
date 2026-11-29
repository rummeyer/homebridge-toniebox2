import { readFile, rename, stat, writeFile } from 'node:fs/promises';

/**
 * How many chapters a tonie's content has, from tonies-json — the open
 * catalogue of all tonies kept by the Toniebox reverse engineering team. A box
 * reports its content's audio ID as contentVersion; the catalogue lists the
 * number of tracks for each audio ID.
 */
export const CATALOGUE_URL =
  'https://raw.githubusercontent.com/toniebox-reverse-engineering/tonies-json/release/toniesV2.json';

/** Fetched again after a week. */
const MAX_AGE_MS = 7 * 24 * 3600 * 1000;

/** Audio ID → number of tracks, from the catalogue's entries. */
export function trackCounts(catalogue: unknown): Map<number, number> {
  const counts = new Map<number, number>();
  for (const tonie of Array.isArray(catalogue) ? catalogue : []) {
    for (const data of Array.isArray(tonie?.data) ? tonie.data : []) {
      const listed = Array.isArray(data?.tracks) ? data.tracks.length : 0;
      for (const ids of Array.isArray(data?.ids) ? data.ids : []) {
        const id = Number(ids?.['audio-id']);
        const tracks = Number(ids?.tracks) || listed;
        if (Number.isFinite(id) && id > 0 && tracks > 0) {
          counts.set(id, tracks);
        }
      }
    }
  }
  return counts;
}

export class TrackCatalogue {
  private counts = new Map<number, number>();
  private loading?: Promise<void>;
  private readonly file: string | undefined;
  private readonly fetchFn: typeof fetch;
  private readonly warn: (message: string) => void;

  constructor(options: { file?: string; fetch?: typeof fetch; warn?: (message: string) => void }) {
    this.file = options.file;
    this.fetchFn = options.fetch ?? fetch;
    this.warn = options.warn ?? (() => {});
  }

  /** The number of chapters of a content, once the catalogue is loaded. */
  async chapters(audioId: number): Promise<number | undefined> {
    this.loading ??= this.load();
    await this.loading;
    return this.counts.get(audioId);
  }

  /** From the file kept, if fresh; else from the internet, kept as a small file. */
  private async load(): Promise<void> {
    if (this.file) {
      try {
        const age = Date.now() - (await stat(this.file)).mtimeMs;
        const kept = JSON.parse(await readFile(this.file, 'utf8')) as [number, number][];
        this.counts = new Map(kept);
        if (age < MAX_AGE_MS) {
          return;
        }
      } catch {
        // Not kept yet.
      }
    }
    try {
      const response = await this.fetchFn(CATALOGUE_URL);
      if (!response.ok) {
        throw new Error(`answered ${response.status}`);
      }
      const counts = trackCounts(await response.json());
      if (counts.size) {
        this.counts = counts;
        if (this.file) {
          await writeFile(`${this.file}.tmp`, JSON.stringify([...counts]));
          await rename(`${this.file}.tmp`, this.file);
        }
      }
    } catch (error) {
      this.warn(`Could not load the tonies catalogue: ${error instanceof Error ? error.message : error}`);
    }
  }
}
