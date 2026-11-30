import type { LogLevel } from '@core/logging/log-level';

export interface Environment {
  readonly production: boolean;
  /** Base path of the BFF API. Same origin, so the session cookie is sent automatically. */
  readonly apiBaseUrl: string;
  readonly logLevel: LogLevel;
}
