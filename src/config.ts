export interface PlatformConfig {
  /** The tonies account. */
  username: string;
  password: string;
  /** Add switches for next and previous chapter. */
  skipButtons: boolean;
}

/**
 * Reads the user's config. The boxes are not configured: they are the
 * account's own, as the tonies cloud lists them.
 */
export function parseConfig(raw: Record<string, unknown>): PlatformConfig {
  const username = typeof raw.username === 'string' ? raw.username.trim() : '';
  const password = typeof raw.password === 'string' ? raw.password : '';
  return { username, password, skipButtons: raw.skipButtons !== false };
}
