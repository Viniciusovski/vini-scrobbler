import type { Provider } from '@angular/core';
import { AppError } from '@core/errors/app-error';
import { AlbumCatalogRepository } from '@features/album-scrobbler/domain/album-catalog.repository';
import type { AlbumDetails, AlbumPage, AlbumSummary, Artist } from '@features/album-scrobbler/domain/album.models';
import { type Observable, of, throwError } from 'rxjs';

/** Mock of the album catalogue as exposed by the BFF (`/api/catalog`, Deezer-backed). */
export const ARTIST: Artist = { id: '119', name: 'Metallica', imageUrl: 'https://e-cdns-images.dzcdn.net/a.jpg', albumCount: 3, fans: 1000 };

export function makeAlbumSummary(index: number, overrides: Partial<AlbumSummary> = {}): AlbumSummary {
  return {
    id: String(300 + index),
    title: `Album ${index + 1}`,
    artist: 'Metallica',
    imageUrl: null,
    releaseDate: `${2000 + index}-01-01`,
    recordType: index % 3 === 2 ? 'single' : 'album',
    trackCount: 10,
    ...overrides,
  };
}

export function makeAlbum(trackCount = 8, overrides: Partial<AlbumDetails> = {}): AlbumDetails {
  return {
    ...makeAlbumSummary(0, { title: 'Master of Puppets', releaseDate: '1986-03-03' }),
    durationSeconds: trackCount * 300,
    externalUrl: 'https://www.deezer.com/album/300',
    tracks: Array.from({ length: trackCount }, (_, i) => ({
      position: i,
      number: i + 1,
      disc: 1,
      title: `Track ${i + 1}`,
      artist: 'Metallica',
      durationSeconds: 300,
    })),
    ...overrides,
  };
}

export class FakeAlbumCatalogRepository extends AlbumCatalogRepository {
  artists: Artist[] = [ARTIST, { id: '120', name: 'Metallica Tribute', imageUrl: null, albumCount: null, fans: null }];
  discography: AlbumSummary[] = Array.from({ length: 3 }, (_, i) => makeAlbumSummary(i, { artist: '' }));
  albumResults: AlbumSummary[] = [makeAlbumSummary(0), makeAlbumSummary(1, { artist: 'Other' })];
  readonly albums = new Map<string, AlbumDetails>([['300', makeAlbum()]]);
  failWith: AppError | null = null;
  readonly calls = { artists: [] as string[], discography: [] as [string, number, number][], albums: [] as string[], album: [] as string[] };

  searchArtists(query: string): Observable<Artist[]> {
    this.calls.artists.push(query);
    return this.failWith ? throwError(() => this.failWith) : of(this.artists);
  }

  getArtistAlbums(artistId: string, index: number, limit: number): Observable<AlbumPage> {
    this.calls.discography.push([artistId, index, limit]);
    if (this.failWith) return throwError(() => this.failWith);
    const items = this.discography.slice(index, index + limit);
    return of({ items, total: this.discography.length, nextIndex: index + limit < this.discography.length ? index + limit : null });
  }

  searchAlbums(query: string): Observable<AlbumSummary[]> {
    this.calls.albums.push(query);
    return this.failWith ? throwError(() => this.failWith) : of(this.albumResults);
  }

  getAlbum(albumId: string): Observable<AlbumDetails> {
    this.calls.album.push(albumId);
    if (this.failWith) return throwError(() => this.failWith);
    const album = this.albums.get(albumId);
    return album ? of(album) : throwError(() => new AppError('not-found', 'Não encontrado no catálogo.', { status: 404, code: 'catalog_not_found' }));
  }
}

export function createAlbumCatalogMock(): { readonly repository: FakeAlbumCatalogRepository; readonly providers: Provider[] } {
  const repository = new FakeAlbumCatalogRepository();
  return { repository, providers: [{ provide: AlbumCatalogRepository, useValue: repository }] };
}
