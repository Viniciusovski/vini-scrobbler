import type { TrackInfoDto, TrackSuggestionDto } from '../contracts/api.contracts.js';
import { LastFmApiError } from '../lastfm/lastfm-error.js';
import type { LastFmService } from '../lastfm/lastfm.service.js';
import type { Logger } from '../logging/logger.js';
import type { DeezerClient } from './deezer.client.js';

/** How long to skip Last.fm after it answered "Pro Required" (the key owner may subscribe later). */
const PRO_RETRY_AFTER_MS = 6 * 60 * 60 * 1000;

/**
 * Track metadata for autocomplete and form autofill.
 *
 * Last.fm is preferred (its names match what will be scrobbled), but since 2026 every Last.fm
 * read method requires the API key owner to have Last.fm Pro (error 33). When that happens the
 * service switches to Deezer's public catalogue and stops asking Last.fm for a few hours, so
 * users keep their suggestions and Last.fm is not hammered with calls that cannot succeed.
 */
export class TrackCatalogService {
  private lastfmBlockedUntil = 0;

  constructor(
    private readonly lastfm: LastFmService,
    private readonly deezer: DeezerClient,
    private readonly logger: Logger,
    private readonly now: () => number = Date.now,
  ) {}

  searchTracks(query: string, limit: number): Promise<TrackSuggestionDto[]> {
    return this.withFallback(
      () => this.lastfm.searchTracks(query, limit),
      () => this.deezer.searchTracks(query, limit),
    );
  }

  getTrackInfo(artist: string, track: string): Promise<TrackInfoDto | null> {
    return this.withFallback(
      () => this.lastfm.getTrackInfo(artist, track),
      () => this.deezer.getTrackInfo(artist, track),
    );
  }

  private async withFallback<T>(primary: () => Promise<T>, fallback: () => Promise<T>): Promise<T> {
    if (this.now() < this.lastfmBlockedUntil) return fallback();
    try {
      return await primary();
    } catch (error) {
      if (error instanceof LastFmApiError && error.kind === 'pro-required') {
        this.lastfmBlockedUntil = this.now() + PRO_RETRY_AFTER_MS;
        this.logger.warn('catalog.lastfm_pro_required', { fallback: 'deezer', retryInMinutes: PRO_RETRY_AFTER_MS / 60_000 });
        return fallback();
      }
      throw error;
    }
  }
}
