import type { Observable } from 'rxjs';
import type { AlbumDetails, AlbumPage, AlbumSummary, Artist } from './album.models';

/** Port: music catalogue used by the album scrobbler (artists, discographies, albums). */
export abstract class AlbumCatalogRepository {
  abstract searchArtists(query: string): Observable<Artist[]>;
  abstract getArtistAlbums(artistId: string, index: number, limit: number): Observable<AlbumPage>;
  abstract searchAlbums(query: string): Observable<AlbumSummary[]>;
  abstract getAlbum(albumId: string): Observable<AlbumDetails>;
}
