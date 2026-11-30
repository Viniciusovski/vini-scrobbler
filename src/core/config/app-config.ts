import { InjectionToken } from '@angular/core';
import { environment } from '@env/environment';

export interface ScrobbleRules {
  /** Hard limit of Last.fm's track.scrobble (scrobbles per request). */
  readonly maxBatchSize: number;
  /** Maximum scrobbles generated per "Adicionar Scrobbles" action. */
  readonly maxQuantityPerTrack: number;
  /** Maximum items held in the preview queue. */
  readonly maxQueueSize: number;
  /** Used when Last.fm has no duration for the track. */
  readonly defaultTrackDurationSeconds: number;
  /** Last.fm historically ignores scrobbles older than this (ignoredMessage code 3). */
  readonly maxPastDays: number;
  /** Last.fm's documented daily cap; used for warnings. */
  readonly dailyScrobbleLimit: number;
  /** Pause between consecutive batches to respect the API rate guidance. */
  readonly delayBetweenBatchesMs: number;
}

export interface HttpRetryRules {
  readonly maxRetries: number;
  readonly baseDelayMs: number;
  readonly maxDelayMs: number;
}

export interface AppConfig {
  readonly apiBaseUrl: string;
  readonly scrobble: ScrobbleRules;
  readonly http: HttpRetryRules;
  readonly history: { readonly maxEntries: number };
}

export const DEFAULT_APP_CONFIG: AppConfig = {
  apiBaseUrl: environment.apiBaseUrl,
  scrobble: {
    maxBatchSize: 50,
    maxQuantityPerTrack: 500,
    maxQueueSize: 2000,
    defaultTrackDurationSeconds: 210,
    maxPastDays: 14,
    dailyScrobbleLimit: 2800,
    delayBetweenBatchesMs: 400,
  },
  http: { maxRetries: 3, baseDelayMs: 800, maxDelayMs: 10_000 },
  history: { maxEntries: 100 },
};

export const APP_CONFIG = new InjectionToken<AppConfig>('APP_CONFIG', {
  providedIn: 'root',
  factory: () => DEFAULT_APP_CONFIG,
});
