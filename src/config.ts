import { normalizeBoxId } from './topics.ts';

export interface BoxConfig {
  /** Shown in HomeKit. */
  name: string;
  /** The box's ID: its MAC address, without separators, in lower case. */
  id: string;
}

export interface PlatformConfig {
  /** The tonies account. */
  username: string;
  password: string;
  boxes: BoxConfig[];
  /** Add switches for next and previous chapter. */
  skipButtons: boolean;
}

/** Reads the user's config, dropping incomplete boxes and duplicate IDs. */
export function parseConfig(raw: Record<string, unknown>, warn: (message: string) => void): PlatformConfig {
  const boxes: BoxConfig[] = [];
  const seen = new Set<string>();
  for (const entry of Array.isArray(raw.boxes) ? raw.boxes : []) {
    const id = typeof entry?.id === 'string' ? normalizeBoxId(entry.id) : '';
    const name = typeof entry?.name === 'string' && entry.name.trim() ? entry.name.trim() : 'Toniebox';
    if (!id) {
      warn(`Box "${name}" has no ID and is left out.`);
      continue;
    }
    if (seen.has(id)) {
      warn(`Box ID ${id} is configured twice; the second is left out.`);
      continue;
    }
    seen.add(id);
    boxes.push({ name, id });
  }
  const username = typeof raw.username === 'string' ? raw.username.trim() : '';
  const password = typeof raw.password === 'string' ? raw.password : '';
  return { username, password, boxes, skipButtons: raw.skipButtons !== false };
}
