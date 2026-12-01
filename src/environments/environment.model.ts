import type { LogLevel } from '@core/logging/log-level';

/**
 * Build-time settings of the Angular client.
 *
 * Deliberately NO credentials here (Last.fm API key / shared secret, Spotify client id / secret):
 * everything in this file ends up in a public JavaScript bundle. Credentials are OS environment
 * variables read only by the BFF (see server/src/config/env.ts and the README).
 */
export interface Environment {
  readonly production: boolean;
  /** Base path of the BFF API. Same origin, so the httpOnly session cookies are sent automatically. */
  readonly apiBaseUrl: string;
  readonly logLevel: LogLevel;
}
