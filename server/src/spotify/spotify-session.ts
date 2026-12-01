import type { SpotifyProfileDto } from '../contracts/api.contracts.js';
import { SealedBox } from '../session/sealed-box.js';
import type { SpotifyAuthClient, SpotifyTokens } from './spotify-auth.client.js';

export const SPOTIFY_SESSION_COOKIE = 'vs_spotify';
export const SPOTIFY_STATE_COOKIE = 'vs_spotify_state';
/** The token cookie is only ever needed by API calls. */
export const SPOTIFY_COOKIE_PATH = '/api';

/**
 * Everything needed to call Spotify on the user's behalf, sealed in an httpOnly cookie.
 * `owner` links the Spotify account to the Last.fm account that connected it: the session is
 * ignored when another Last.fm user is signed in on the same browser.
 */
export interface SpotifySession extends SpotifyTokens {
  /** Last.fm username (lower case) this Spotify connection belongs to. */
  readonly owner: string;
  readonly profile: SpotifyProfileDto;
  /** Issued-at, UNIX seconds. */
  readonly iat: number;
}

function isProfile(value: unknown): value is SpotifyProfileDto {
  const p = value as Partial<SpotifyProfileDto> | null;
  return typeof p === 'object' && p !== null && typeof p.id === 'string' && typeof p.displayName === 'string';
}

export class SpotifySessionCipher {
  private readonly box: SealedBox;

  constructor(
    secret: string,
    private readonly maxAgeSeconds: number,
    private readonly now: () => number = () => Math.floor(Date.now() / 1000),
  ) {
    this.box = new SealedBox(secret, 'spotify-session-v1');
  }

  seal(session: Omit<SpotifySession, 'iat'>): string {
    return this.box.seal({ ...session, iat: this.now() } satisfies SpotifySession);
  }

  /** `null` when missing, tampered with, too old, or linked to another Last.fm account. */
  open(value: string | undefined, lastfmUser: string): SpotifySession | null {
    const s = this.box.open(value) as Partial<SpotifySession> | null;
    if (
      !s ||
      typeof s.owner !== 'string' ||
      typeof s.accessToken !== 'string' ||
      typeof s.refreshToken !== 'string' ||
      typeof s.expiresAt !== 'number' ||
      typeof s.iat !== 'number' ||
      !isProfile(s.profile)
    ) {
      return null;
    }
    if (s.owner !== lastfmUser.toLowerCase()) return null;
    if (this.now() - s.iat > this.maxAgeSeconds) return null;
    return {
      owner: s.owner,
      profile: s.profile,
      accessToken: s.accessToken,
      refreshToken: s.refreshToken,
      expiresAt: s.expiresAt,
      scope: typeof s.scope === 'string' ? s.scope : '',
      iat: s.iat,
    };
  }
}

/**
 * Renews access tokens shortly before they expire (they last one hour).
 *
 * Concurrent requests carrying the same expiring cookie share ONE refresh call: Spotify may
 * rotate the refresh token, and firing parallel refreshes with the old one would be wasteful
 * at best and rejected at worst. Results are kept briefly so late requests reuse them.
 */
export class SpotifyTokenRefresher {
  private readonly inFlight = new Map<string, { readonly promise: Promise<SpotifyTokens>; readonly expiresAt: number }>();

  constructor(
    private readonly auth: SpotifyAuthClient,
    private readonly now: () => number = () => Math.floor(Date.now() / 1000),
    /** Refresh this many seconds before the real expiry to absorb clock skew and latency. */
    private readonly skewSeconds = 60,
    private readonly reuseSeconds = 30,
  ) {}

  needsRefresh(session: Pick<SpotifySession, 'expiresAt'>): boolean {
    return session.expiresAt - this.skewSeconds <= this.now();
  }

  refresh(refreshToken: string): Promise<SpotifyTokens> {
    const current = this.now();
    for (const [key, entry] of this.inFlight) if (entry.expiresAt <= current) this.inFlight.delete(key);

    const existing = this.inFlight.get(refreshToken);
    if (existing) return existing.promise;

    const promise = this.auth.refresh(refreshToken);
    this.inFlight.set(refreshToken, { promise, expiresAt: current + this.reuseSeconds });
    // Failures must not be cached: the next request should be able to try again.
    promise.catch(() => this.inFlight.delete(refreshToken));
    return promise;
  }
}
