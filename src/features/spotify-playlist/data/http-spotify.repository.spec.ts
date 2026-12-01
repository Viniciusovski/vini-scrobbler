import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { SessionEvents } from '@core/auth/session-events';
import { AppError } from '@core/errors/app-error';
import { bffError, provideHttpTesting } from '@testing/http-testing';
import { PLAYLIST_ID, SPOTIFY_FIXTURES, makePlaylist } from '@testing/spotify-api.mock';
import { provideTestDefaults } from '@testing/test-providers';
import { firstValueFrom } from 'rxjs';
import { HttpSpotifyRepository } from './http-spotify.repository';

describe('HttpSpotifyRepository', () => {
  let repo: HttpSpotifyRepository;
  let http: HttpTestingController;
  let expired: number;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [...provideTestDefaults(), ...provideHttpTesting(), HttpSpotifyRepository] });
    repo = TestBed.inject(HttpSpotifyRepository);
    http = TestBed.inject(HttpTestingController);
    expired = 0;
    TestBed.inject(SessionEvents).expired$.subscribe(() => expired++);
  });

  afterEach(() => http.verify());

  it('reads the connection status with credentials', async () => {
    const result = firstValueFrom(repo.getConnection());
    const req = http.expectOne('/api/spotify/status');
    expect(req.request.withCredentials).toBe(true);
    req.flush(SPOTIFY_FIXTURES.connected);
    expect((await result).connected).toBe(true);
  });

  it('lists playlists with offset/limit and fetches one playlist', async () => {
    const page = firstValueFrom(repo.listPlaylists(50, 50));
    const listReq = http.expectOne((r) => r.url === '/api/spotify/playlists');
    expect(listReq.request.params.get('offset')).toBe('50');
    expect(listReq.request.params.get('limit')).toBe('50');
    listReq.flush({ items: [], total: 0, offset: 50, limit: 50, nextOffset: null });
    expect((await page).nextOffset).toBeNull();

    const playlist = firstValueFrom(repo.getPlaylist(PLAYLIST_ID));
    http.expectOne(`/api/spotify/playlists/${PLAYLIST_ID}`).flush(makePlaylist(2));
    expect((await playlist).tracks.length).toBe(2);
  });

  it('disconnects with the anti-CSRF header and builds the connect URL', async () => {
    const done = firstValueFrom(repo.disconnect());
    const req = http.expectOne('/api/spotify/logout');
    expect(req.request.method).toBe('POST');
    expect(req.request.headers.get('X-Requested-With')).toBe('vini-scrobbler');
    req.flush(null, { status: 204, statusText: 'No Content' });
    await done;
    expect(repo.buildConnectUrl('/spotify?x=1')).toBe('/api/spotify/login?returnUrl=%2Fspotify%3Fx%3D1');
  });

  it('maps BFF errors with their code and never expires the Last.fm session for Spotify 401s', async () => {
    const result = firstValueFrom(repo.getPlaylist(PLAYLIST_ID));
    http
      .expectOne(`/api/spotify/playlists/${PLAYLIST_ID}`)
      .flush(bffError('spotify_unauthenticated', 'Conecte o Spotify'), { status: 401, statusText: 'Unauthorized' });
    const error = await result.catch((e: unknown) => e as AppError);
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe('spotify_unauthenticated');
    expect((error as AppError).isSpotify).toBe(true);
    expect(expired).toBe(0);

    const lastfm = firstValueFrom(repo.getConnection());
    http.expectOne('/api/spotify/status').flush(bffError('unauthenticated', 'Sessão inválida'), { status: 401, statusText: 'Unauthorized' });
    await expect(lastfm).rejects.toBeInstanceOf(AppError);
    expect(expired).toBe(1);
  });

  it('does not retry the "not configured" answer (HTTP 501)', async () => {
    const result = firstValueFrom(repo.listPlaylists(0, 50));
    http.expectOne((r) => r.url === '/api/spotify/playlists').flush(bffError('spotify_not_configured', 'off'), { status: 501, statusText: 'Not Implemented' });
    await expect(result).rejects.toEqual(expect.objectContaining({ code: 'spotify_not_configured' }));
  });
});
