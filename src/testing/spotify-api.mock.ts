import type { Provider } from '@angular/core';
import { AppError } from '@core/errors/app-error';
import type { PlaylistDetails, PlaylistPage, PlaylistSummary, PlaylistTrack, SpotifyConnection } from '@features/spotify-playlist/domain/spotify.models';
import { SpotifyRepository } from '@features/spotify-playlist/domain/spotify.repository';
import { type Observable, of, throwError } from 'rxjs';

/**
 * Mock of the Spotify integration as seen through the BFF contract
 * (server/src/contracts/api.contracts.ts). Fixtures mirror real normalised payloads.
 */
export const PLAYLIST_ID = '37i9dQZF1DXcBWIGoYBM5M';
export const OTHER_PLAYLIST_ID = '5ABHKGoOzxkaa28ttQV9sE';

export function makeTrack(position: number, overrides: Partial<PlaylistTrack> = {}): PlaylistTrack {
  return {
    position,
    id: `track${position}`,
    name: `Song ${position + 1}`,
    artists: [`Artist ${(position % 3) + 1}`, 'Feat'],
    album: `Album ${position + 1}`,
    albumArtist: `Artist ${(position % 3) + 1}`,
    durationMs: 200_000,
    imageUrl: null,
    isLocal: false,
    explicit: false,
    ...overrides,
  };
}

export function makePlaylist(trackCount: number, overrides: Partial<PlaylistDetails> = {}): PlaylistDetails {
  const tracks = Array.from({ length: Math.min(trackCount, 100) }, (_, i) => makeTrack(i));
  return {
    id: PLAYLIST_ID,
    name: 'Minhas favoritas',
    description: 'Só as melhores',
    imageUrl: 'https://mosaic.scdn.co/cover',
    externalUrl: `https://open.spotify.com/playlist/${PLAYLIST_ID}`,
    owner: { id: 'spotify-user', displayName: 'Vini no Spotify' },
    snapshotId: 'snap-1',
    totalItems: trackCount,
    tracks,
    itemLimit: 100,
    truncated: trackCount > 100,
    skipped: { episodes: 0, unavailable: 0 },
    ...overrides,
  };
}

export function makeSummary(index: number, overrides: Partial<PlaylistSummary> = {}): PlaylistSummary {
  return {
    id: `playlist${String(index).padStart(14, '0')}`,
    name: `Playlist ${index}`,
    imageUrl: null,
    owner: { id: 'spotify-user', displayName: 'Vini no Spotify' },
    trackCount: 10 + index,
    isOwner: true,
    collaborative: false,
    public: true,
    snapshotId: `snap-${index}`,
    ...overrides,
  };
}

export const SPOTIFY_FIXTURES = {
  connected: {
    configured: true,
    connected: true,
    profile: {
      id: 'spotify-user',
      displayName: 'Vini no Spotify',
      imageUrl: 'https://i.scdn.co/image/avatar',
      profileUrl: 'https://open.spotify.com/user/spotify-user',
    },
    redirectUri: 'http://127.0.0.1:4200/api/spotify/callback',
  } satisfies SpotifyConnection,
  disconnected: { configured: true, connected: false, profile: null, redirectUri: 'http://127.0.0.1:4200/api/spotify/callback' } satisfies SpotifyConnection,
  notConfigured: { configured: false, connected: false, profile: null, redirectUri: null } satisfies SpotifyConnection,
};

export const spotifyError = (code: string, message: string, kind: AppError['kind'], status: number): AppError =>
  new AppError(kind, message, { status, code, retryable: status === 429 || status >= 500 });

export const spotifyUnauthenticated = (): AppError =>
  spotifyError('spotify_unauthenticated', 'Conecte sua conta do Spotify para continuar.', 'unauthorized', 401);
export const spotifyPlaylistForbidden = (): AppError =>
  spotifyError('spotify_playlist_forbidden', 'O Spotify só libera as músicas de playlists que você criou ou nas quais colabora.', 'forbidden', 403);

export class FakeSpotifyRepository extends SpotifyRepository {
  connection: SpotifyConnection = SPOTIFY_FIXTURES.connected;
  connectionError: AppError | null = null;
  summaries: PlaylistSummary[] = Array.from({ length: 3 }, (_, i) => makeSummary(i));
  pageSize = 50;
  readonly playlists = new Map<string, PlaylistDetails>([[PLAYLIST_ID, makePlaylist(5)]]);
  readonly playlistErrors = new Map<string, AppError>();
  listError: AppError | null = null;
  readonly calls = { connection: 0, list: [] as number[], playlist: [] as string[], disconnect: 0 };

  getConnection(): Observable<SpotifyConnection> {
    this.calls.connection++;
    return this.connectionError ? throwError(() => this.connectionError) : of(this.connection);
  }

  listPlaylists(offset: number, limit: number): Observable<PlaylistPage> {
    this.calls.list.push(offset);
    if (this.listError) return throwError(() => this.listError);
    const items = this.summaries.slice(offset, offset + Math.min(limit, this.pageSize));
    const next = offset + items.length;
    return of({ items, total: this.summaries.length, offset, limit, nextOffset: next < this.summaries.length ? next : null });
  }

  getPlaylist(id: string): Observable<PlaylistDetails> {
    this.calls.playlist.push(id);
    const error = this.playlistErrors.get(id);
    if (error) return throwError(() => error);
    const playlist = this.playlists.get(id);
    return playlist ? of(playlist) : throwError(() => spotifyError('spotify_not_found', 'Playlist não encontrada.', 'not-found', 404));
  }

  disconnect(): Observable<void> {
    this.calls.disconnect++;
    return of(undefined);
  }

  buildConnectUrl(returnUrl: string): string {
    return `/api/spotify/login?returnUrl=${encodeURIComponent(returnUrl)}`;
  }
}

export interface SpotifyMock {
  readonly repository: FakeSpotifyRepository;
  readonly providers: Provider[];
}

export function createSpotifyMock(): SpotifyMock {
  const repository = new FakeSpotifyRepository();
  return { repository, providers: [{ provide: SpotifyRepository, useValue: repository }] };
}
