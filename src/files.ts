import { chmod, rename, writeFile } from 'node:fs/promises';

/**
 * Writes JSON whole or not at all: to a file beside, then renamed over the
 * old one. With a mode — 0o600 for a secret — the file is never readable by
 * others, not even for a moment.
 */
export async function writeJsonFile(file: string, data: unknown, mode?: number): Promise<void> {
  const tmp = `${file}.tmp`;
  await writeFile(tmp, JSON.stringify(data), mode === undefined ? undefined : { mode });
  if (mode !== undefined) {
    await chmod(tmp, mode);
  }
  await rename(tmp, file);
}
