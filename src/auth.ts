import { readFile } from 'node:fs/promises';

import { writeJsonFile } from './files.ts';

/** The tonies account login (OpenID Connect), as documented by tonie-api. */
export const TOKEN_URL = 'https://login.tonies.com/auth/realms/tonies/protocol/openid-connect/token';
const CLIENT_ID = 'my-tonies';

/**
 * Renew this long before the access token runs out: more than the cloud
 * connection's RENEW_BEFORE_MS, so that the token it renews with is a fresh
 * one. With less, it renewed with the old token, again every 10 seconds.
 */
export const MARGIN_MS = 120_000;

export interface Tokens {
  access: string;
  refresh?: string;
  /** When the access token runs out, ms since the epoch. */
  expires: number;
}

/** The login was refused: wrong user or password. Not to be retried on its own. */
export class LoginRefused extends Error {}

type Fetch = typeof fetch;

/** Turns a token response into Tokens. */
export function tokensFrom(body: Record<string, unknown>, now: number): Tokens {
  const access = typeof body.access_token === 'string' ? body.access_token : '';
  if (!access) {
    throw new Error('no access token in the answer');
  }
  const seconds = typeof body.expires_in === 'number' ? body.expires_in : 300;
  return {
    access,
    refresh: typeof body.refresh_token === 'string' ? body.refresh_token : undefined,
    expires: now + seconds * 1000,
  };
}

/**
 * Keeps a valid access token for one account. Signs in with the password only
 * when there is no refresh token that still works, keeps the refresh token in
 * a file readable by the owner only, and never retries a refused login.
 */
export class TonieAuth {
  private tokens?: Tokens;
  private refused = false;
  private readonly username: string;
  private readonly password: string;
  private readonly file: string | undefined;
  private readonly fetchFn: Fetch;
  private readonly now: () => number;

  constructor(options: { username: string; password: string; file?: string; fetch?: Fetch; now?: () => number }) {
    this.username = options.username;
    this.password = options.password;
    this.file = options.file;
    this.fetchFn = options.fetch ?? fetch;
    this.now = options.now ?? Date.now;
  }

  /** When the access token held runs out, ms since the epoch; 0 without one. */
  expires(): number {
    return this.tokens?.expires ?? 0;
  }

  /** A valid access token: the one held, renewed, or from a new login. */
  async token(): Promise<string> {
    if (this.refused) {
      throw new LoginRefused('login was refused before; check user and password, then restart Homebridge');
    }
    if (this.tokens && this.tokens.expires - MARGIN_MS > this.now()) {
      return this.tokens.access;
    }
    const refresh = this.tokens?.refresh ?? (await this.stored());
    if (refresh) {
      try {
        return await this.request({ grant_type: 'refresh_token', refresh_token: refresh });
      } catch (error) {
        if (!(error instanceof LoginRefused)) {
          throw error;
        }
        // The refresh token is no longer valid: sign in once with the password.
      }
    }
    try {
      return await this.request({ grant_type: 'password', scope: 'openid', username: this.username, password: this.password });
    } catch (error) {
      if (error instanceof LoginRefused) {
        this.refused = true;
      }
      throw error;
    }
  }

  private async request(fields: Record<string, string>): Promise<string> {
    const response = await this.fetchFn(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: CLIENT_ID, ...fields }),
    });
    if (response.status === 400 || response.status === 401) {
      throw new LoginRefused(`login refused (${response.status})`);
    }
    if (!response.ok) {
      throw new Error(`login server answered ${response.status}`);
    }
    this.tokens = tokensFrom((await response.json()) as Record<string, unknown>, this.now());
    await this.store();
    return this.tokens.access;
  }

  private async stored(): Promise<string | undefined> {
    if (!this.file) {
      return undefined;
    }
    try {
      const saved = JSON.parse(await readFile(this.file, 'utf8'));
      return saved.username === this.username && typeof saved.refresh === 'string' ? saved.refresh : undefined;
    } catch {
      return undefined;
    }
  }

  private async store(): Promise<void> {
    if (!this.file || !this.tokens?.refresh) {
      return;
    }
    await writeJsonFile(this.file, { username: this.username, refresh: this.tokens.refresh }, 0o600);
  }
}
