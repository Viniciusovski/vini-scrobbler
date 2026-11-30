import type { Observable } from 'rxjs';
import type { ScrobbleBatchResult, ScrobblePayload, TrackMetadata, TrackSuggestion } from './scrobble.models';

/** Port: sends one batch (≤ 50 items) to Last.fm's track.scrobble via the BFF. */
export abstract class ScrobbleRepository {
  abstract submitBatch(scrobbles: readonly ScrobblePayload[]): Observable<ScrobbleBatchResult>;
}

/** Port: read-only track catalogue (track.getInfo / track.search). */
export abstract class TrackCatalogRepository {
  /** `null` when Last.fm does not know the track. */
  abstract getTrackInfo(artist: string, track: string): Observable<TrackMetadata | null>;
  abstract search(query: string): Observable<TrackSuggestion[]>;
}
