import type { Observable } from 'rxjs';
import type { PlaylistDetails, PlaylistPage, SpotifyConnection } from './spotify.models';

/**
 * Port (Clean Architecture) for the Spotify integration. The application layer depends on
 * this abstraction; `HttpSpotifyRepository` (BFF adapter) is bound in app.config.ts.
 */
export abstract class SpotifyRepository {
  abstract getConnection(): Observable<SpotifyConnection>;
  abstract listPlaylists(offset: number, limit: number): Observable<PlaylistPage>;
  abstract getPlaylist(id: string): Observable<PlaylistDetails>;
  abstract disconnect(): Observable<void>;
  /** URL that starts the OAuth Authorization Code flow (full-page navigation). */
  abstract buildConnectUrl(returnUrl: string): string;
}
