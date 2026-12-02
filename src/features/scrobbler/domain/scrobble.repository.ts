import type { Observable } from 'rxjs';
import type { RecentScrobblesPage, ScrobbleBatchResult, ScrobblePayload, TrackMetadata, TrackSuggestion } from './scrobble.models';

/** Port: sends one batch (≤ 50 items) to Last.fm's track.scrobble via the BFF. */
export abstract class ScrobbleRepository {
  abstract submitBatch(scrobbles: readonly ScrobblePayload[]): Observable<ScrobbleBatchResult>;
}

/** Port: read-only track catalogue (Last.fm, or Deezer when Last.fm reads need Pro). */
export abstract class TrackCatalogRepository {
  /** `null` when the catalogue does not know the track. */
  abstract getTrackInfo(artist: string, track: string): Observable<TrackMetadata | null>;
  abstract search(query: string): Observable<TrackSuggestion[]>;
}

/** Port: the signed-in user's Last.fm listening history (user.getRecentTracks), newest first. */
export abstract class RecentScrobblesRepository {
  abstract getRecent(page: number, limit: number): Observable<RecentScrobblesPage>;
}
