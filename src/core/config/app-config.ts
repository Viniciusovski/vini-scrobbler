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
  /** Extra attempts for a batch that failed with a temporary error (RN11), on top of HTTP retries. */
  readonly batchRetries: number;
  readonly batchRetryBaseDelayMs: number;
  readonly batchRetryMaxDelayMs: number;
  /** How many times a list of tracks (playlist, album) can be repeated in one run. */
  readonly maxRepetitions: number;
  /**
   * Safety margin kept away from Last.fm's 14-day window, so a preview generated now is still
   * valid when the last batch is sent minutes later (RN12).
   */
  readonly pastSafetyMarginMinutes: number;
}

export interface SpotifyPlaylistRules {
  /** Tracks shown per page in the selection list (large playlists stay light in memory/DOM). */
  readonly trackPageSize: number;
  /** `GET /me/playlists` page size (Spotify maximum: 50). */
  readonly playlistPageSize: number;
  /** In-memory cache of loaded playlists (contents rarely change within minutes). */
  readonly playlistCacheTtlMs: number;
  readonly maxCachedPlaylists: number;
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
  readonly spotify: SpotifyPlaylistRules;
  readonly history: {
    readonly maxEntries: number;
    /** Items stored per run (a playlist run can reach the daily limit, ~2800 items). */
    readonly maxItemsPerEntry: number;
    /** Rows per page in the "Histórico de scrobbles" tab. */
    readonly pageSize: number;
  };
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
    batchRetries: 2,
    batchRetryBaseDelayMs: 3_000,
    batchRetryMaxDelayMs: 30_000,
    maxRepetitions: 50,
    pastSafetyMarginMinutes: 30,
  },
  http: { maxRetries: 3, baseDelayMs: 800, maxDelayMs: 10_000 },
  spotify: {
    trackPageSize: 50,
    playlistPageSize: 50,
    playlistCacheTtlMs: 5 * 60_000,
    maxCachedPlaylists: 20,
  },
  history: { maxEntries: 100, maxItemsPerEntry: 3_000, pageSize: 50 },
};

export const APP_CONFIG = new InjectionToken<AppConfig>('APP_CONFIG', {
  providedIn: 'root',
  factory: () => DEFAULT_APP_CONFIG,
});
