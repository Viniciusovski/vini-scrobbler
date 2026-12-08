import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { CLOCK } from '@core/browser/browser.tokens';
import { AppError } from '@core/errors/app-error';
import { MemoryStore } from '@core/storage/storage.service';
import { AuthFacade } from '@features/auth/application/auth.facade';
import { HistoryFacade } from '@features/history/application/history.facade';
import { batchResult, createLastFmMock, unauthorizedError, unavailableError, type LastFmMock } from '@testing/lastfm-api.mock';
import {
  OTHER_PLAYLIST_ID,
  PLAYLIST_ID,
  SPOTIFY_FIXTURES,
  createSpotifyMock,
  makePlaylist,
  makeSummary,
  makeTrack,
  spotifyPlaylistForbidden,
  spotifyUnauthenticated,
  type SpotifyMock,
} from '@testing/spotify-api.mock';
import { FakeNavigator, TEST_CONFIG, TEST_NOW, provideTestDefaults } from '@testing/test-providers';
import { NEVER, firstValueFrom, of, throwError } from 'rxjs';
import { SpotifyAuthService } from './spotify-auth.service';
import { SpotifyPlaylistFacade } from './spotify-playlist.facade';
import { SpotifyPlaylistService } from './spotify-playlist.service';

interface Ctx {
  readonly lastfm: LastFmMock;
  readonly spotify: SpotifyMock;
  readonly navigator: FakeNavigator;
  readonly storage: MemoryStore;
  readonly clock: { now: Date };
}

async function setup(storage = new MemoryStore()): Promise<Ctx> {
  const lastfm = createLastFmMock();
  const spotify = createSpotifyMock();
  const navigator = new FakeNavigator();
  const clock = { now: TEST_NOW };
  TestBed.configureTestingModule({
    providers: [
      ...provideTestDefaults({ navigator, storage }),
      provideRouter([{ path: '**', children: [] }]),
      ...lastfm.providers,
      ...spotify.providers,
      { provide: CLOCK, useValue: () => new Date(clock.now.getTime()) },
    ],
  });
  await TestBed.inject(AuthFacade).init();
  TestBed.tick();
  return { lastfm, spotify, navigator, storage, clock };
}

const flush = (ms = 0): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe('SpotifyAuthService', () => {
  let ctx: Ctx;
  let service: SpotifyAuthService;

  beforeEach(async () => {
    ctx = await setup();
    service = TestBed.inject(SpotifyAuthService);
    TestBed.tick();
  });

  it('reads a connected account', async () => {
    expect(service.status()).toBe('unknown');
    expect(await service.refresh()).toBe('connected');
    expect(service.isConnected()).toBe(true);
    expect(service.profile()?.displayName).toBe('Vini no Spotify');
  });

  it('distinguishes disconnected, not configured and errors', async () => {
    ctx.spotify.repository.connection = SPOTIFY_FIXTURES.disconnected;
    expect(await service.refresh()).toBe('disconnected');
    ctx.spotify.repository.connection = SPOTIFY_FIXTURES.notConfigured;
    expect(await service.refresh()).toBe('not-configured');
    expect(service.isConfigured()).toBe(false);
    ctx.spotify.repository.connectionError = new AppError('network', 'offline');
    expect(await service.refresh()).toBe('error');
    expect(service.error()).toBe('offline');
  });

  it('starts the OAuth flow with a full-page navigation', () => {
    service.connect('/spotify');
    expect(ctx.navigator.visited).toEqual(['/api/spotify/login?returnUrl=%2Fspotify']);
  });

  it('disconnects even when the request fails', async () => {
    await service.refresh();
    jest.spyOn(ctx.spotify.repository, 'disconnect').mockReturnValue(throwError(() => new AppError('network', 'offline')));
    await service.disconnect();
    expect(service.status()).toBe('disconnected');
  });

  it('reacts to Spotify auth errors only', async () => {
    await service.refresh();
    expect(service.handleError(new AppError('unavailable', 'x', { code: 'spotify_unavailable' }))).toBe(false);
    expect(service.handleError(spotifyUnauthenticated())).toBe(true);
    expect(service.status()).toBe('disconnected');
    expect(service.handleError(new AppError('server', 'x', { code: 'spotify_not_configured' }))).toBe(true);
    expect(service.status()).toBe('not-configured');
  });

  it('forgets the connection when the Last.fm user changes', async () => {
    await service.refresh();
    await TestBed.inject(AuthFacade).logout();
    TestBed.tick();
    expect(service.status()).toBe('unknown');
  });
});

describe('SpotifyPlaylistService', () => {
  let ctx: Ctx;
  let service: SpotifyPlaylistService;

  beforeEach(async () => {
    ctx = await setup();
    service = TestBed.inject(SpotifyPlaylistService);
  });

  it('pages playlists with the configured page size', async () => {
    ctx.spotify.repository.summaries = Array.from({ length: 3 }, (_, i) => makeSummary(i));
    const page = await firstValueFrom(service.listPlaylists(0));
    expect(page.items.length).toBe(3);
    expect(page.nextOffset).toBeNull();
  });

  it('caches playlists, shares in-flight requests and expires entries', async () => {
    await firstValueFrom(service.getPlaylist(PLAYLIST_ID));
    await firstValueFrom(service.getPlaylist(PLAYLIST_ID));
    expect(ctx.spotify.repository.calls.playlist).toEqual([PLAYLIST_ID]);

    await firstValueFrom(service.getPlaylist(PLAYLIST_ID, { forceReload: true }));
    expect(ctx.spotify.repository.calls.playlist.length).toBe(2);

    ctx.clock.now = new Date(TEST_NOW.getTime() + TEST_CONFIG.spotify.playlistCacheTtlMs + 1);
    await firstValueFrom(service.getPlaylist(PLAYLIST_ID));
    expect(ctx.spotify.repository.calls.playlist.length).toBe(3);

    service.invalidate(PLAYLIST_ID);
    await firstValueFrom(service.getPlaylist(PLAYLIST_ID));
    service.invalidate();
    await firstValueFrom(service.getPlaylist(PLAYLIST_ID));
    expect(ctx.spotify.repository.calls.playlist.length).toBe(5);
  });

  it('never caches failures and evicts the least recently used entry', async () => {
    ctx.spotify.repository.playlistErrors.set(OTHER_PLAYLIST_ID, spotifyPlaylistForbidden());
    await expect(firstValueFrom(service.getPlaylist(OTHER_PLAYLIST_ID))).rejects.toBeInstanceOf(AppError);
    ctx.spotify.repository.playlistErrors.clear();
    ctx.spotify.repository.playlists.set(OTHER_PLAYLIST_ID, makePlaylist(2, { id: OTHER_PLAYLIST_ID }));
    expect((await firstValueFrom(service.getPlaylist(OTHER_PLAYLIST_ID))).id).toBe(OTHER_PLAYLIST_ID);

    const max = TEST_CONFIG.spotify.maxCachedPlaylists;
    for (let i = 0; i < max + 1; i++) {
      const id = `x${String(i).padStart(21, '0')}`;
      ctx.spotify.repository.playlists.set(id, makePlaylist(1, { id }));
      await firstValueFrom(service.getPlaylist(id));
    }
    const before = ctx.spotify.repository.calls.playlist.length;
    await firstValueFrom(service.getPlaylist(OTHER_PLAYLIST_ID));
    expect(ctx.spotify.repository.calls.playlist.length).toBe(before + 1);
  });
});

describe('SpotifyPlaylistFacade', () => {
  let ctx: Ctx;
  let facade: SpotifyPlaylistFacade;
  let history: HistoryFacade;

  beforeEach(async () => {
    ctx = await setup();
    facade = TestBed.inject(SpotifyPlaylistFacade);
    history = TestBed.inject(HistoryFacade);
    TestBed.tick();
    await history.whenLoaded();
  });

  const openDefault = (trackCount = 10): void => {
    ctx.spotify.repository.playlists.set(PLAYLIST_ID, makePlaylist(trackCount));
    expect(facade.openPlaylist(`https://open.spotify.com/playlist/${PLAYLIST_ID}?si=1`)).toBe(true);
  };

  it('loads and paginates the library', () => {
    ctx.spotify.repository.summaries = Array.from({ length: 5 }, (_, i) => makeSummary(i));
    ctx.spotify.repository.pageSize = 2;
    facade.loadPlaylists();
    expect(facade.library().value.items.length).toBe(2);
    expect(facade.hasMorePlaylists()).toBe(true);
    facade.loadPlaylists(false);
    facade.loadPlaylists(false);
    expect(facade.library().value.items.length).toBe(5);
    expect(facade.hasMorePlaylists()).toBe(false);
    facade.loadPlaylists(false); // nothing left
    expect(ctx.spotify.repository.calls.list).toEqual([0, 2, 4]);
  });

  it('exposes library errors and reconnect needs', () => {
    ctx.spotify.repository.listError = spotifyUnauthenticated();
    facade.loadPlaylists();
    expect(facade.library().errorCode).toBe('spotify_unauthenticated');
    expect(facade.spotify.status()).toBe('disconnected');
  });

  it('opens a playlist and selects every track', () => {
    openDefault(10);
    expect(facade.playlist()?.name).toBe('Minhas favoritas');
    expect(facade.selectionCount()).toBe(10);
    expect(facade.limitWarning()).toBeNull();
  });

  it('has no track limit: large playlists are fully selectable', () => {
    openDefault(130);
    expect(facade.limitWarning()).toBeNull();
    expect(facade.selectionCount()).toBe(130);
    facade.clearSelection();
    facade.toggleTrack(129);
    facade.selectAll();
    expect(facade.selectionCount()).toBe(130);
  });

  it('only warns when the server hit its safety ceiling', () => {
    ctx.spotify.repository.playlists.set(PLAYLIST_ID, makePlaylist(3, { totalItems: 25_000, itemLimit: 20_000, truncated: true }));
    facade.openPlaylist(PLAYLIST_ID);
    expect(facade.limitWarning()).toContain('25000 itens');
  });

  it('rejects unparsable references and explains forbidden playlists', () => {
    expect(facade.openPlaylist('nope')).toBe(false);
    expect(facade.playlistErrorCode()).toBe('invalid_reference');
    ctx.spotify.repository.playlistErrors.set(OTHER_PLAYLIST_ID, spotifyPlaylistForbidden());
    facade.openPlaylist(OTHER_PLAYLIST_ID);
    expect(facade.playlist()).toBeNull();
    expect(facade.playlistErrorCode()).toBe('spotify_playlist_forbidden');
    expect(facade.playlistError()).toContain('criou ou nas quais colabora');
  });

  it('lets the user select fewer tracks (RN05) and keeps the selection on reload', () => {
    openDefault(10);
    facade.clearSelection();
    facade.toggleTrack(2);
    facade.toggleTrack(5);
    expect(facade.selectedTracks().map((t) => t.position)).toEqual([2, 5]);
    facade.reloadPlaylist();
    expect(facade.selectionCount()).toBe(2);
    facade.selectAll();
    expect(facade.selectionCount()).toBe(10);
  });

  it('computes the total live and builds the full preview (RN06, RN07, RN08)', () => {
    openDefault(10);
    facade.setOptions({ repetitions: 5 });
    expect(facade.estimate().stats?.scrobbles).toBe(50);
    expect(facade.generatePreview()).toBe(true);
    expect(facade.items().length).toBe(50);
    expect(facade.counts().sendable).toBe(50);
    facade.removeItem(facade.items()[0]!.id);
    expect(facade.items().length).toBe(49);
    // Any change of selection/options invalidates the preview.
    facade.toggleTrack(0);
    expect(facade.hasPreview()).toBe(false);
  });

  it('resets the start time to its default when asked (page opened again)', () => {
    facade.setOptions({ mode: 'start-at', anchor: new Date(2025, 0, 1, 8, 0), repetitions: 3 });
    facade.resetAnchor();
    expect(facade.options()).toEqual(expect.objectContaining({ mode: 'start-at', repetitions: 3, anchor: new Date(2025, 0, 10, 11, 0) }));
  });

  it('remembers the options between visits (without the anchor)', async () => {
    const storage = new MemoryStore();
    TestBed.resetTestingModule();
    await setup(storage);
    TestBed.inject(SpotifyPlaylistFacade).setOptions({ repetitions: 7, mode: 'start-at', gapSeconds: 5, anchor: new Date() });
    TestBed.resetTestingModule();
    await setup(storage);
    expect(TestBed.inject(SpotifyPlaylistFacade).options()).toEqual({ repetitions: 7, mode: 'start-at', gapSeconds: 5, anchor: new Date(2025, 0, 10, 11, 0) });
  });

  it('refuses an invalid preview', () => {
    openDefault(1);
    facade.setOptions({ repetitions: 0 });
    expect(facade.generatePreview()).toBe(false);
    expect(facade.issues()[0]!.code).toBe('repetitions');
  });

  it('submits in batches, reports progress and records history (RN10, RN13, RN15)', async () => {
    openDefault(30);
    facade.setOptions({ repetitions: 4 });
    facade.generatePreview();
    const summary = await facade.submit();
    expect(ctx.lastfm.scrobbles.calls.map((c) => c.length)).toEqual([50, 50, 20]);
    expect(summary).toEqual({ accepted: 120, ignored: 0, failed: 0, notSent: 0, cancelled: false, haltReason: null });
    expect(facade.progress()).toEqual(expect.objectContaining({ total: 120, processed: 120, percent: 100 }));
    expect(facade.phase()).toBe('finished');
    expect(facade.summary()).toEqual(summary);
    const entry = history.entries()[0]!;
    expect(entry.source).toBe('spotify-playlist');
    expect(entry.label).toBe('Minhas favoritas · 30 música(s) × 4');
    expect(entry.total).toBe(120);
    expect(ctx.lastfm.scrobbles.calls[0]![0]).toEqual(expect.objectContaining({ artist: 'Artist 1', track: 'Song 1', album: 'Album 1', duration: 200 }));
  });

  it('retries temporary failures automatically (RN11)', async () => {
    openDefault(2);
    facade.generatePreview();
    ctx.lastfm.scrobbles.failNext(unavailableError());
    const summary = await facade.submit();
    expect(ctx.lastfm.scrobbles.calls.length).toBe(2);
    expect(summary.accepted).toBe(2);
  });

  it('halts on an expired Last.fm session and on the daily limit', async () => {
    openDefault(60);
    facade.generatePreview();
    ctx.lastfm.scrobbles.failNext(unauthorizedError());
    const halted = await facade.submit();
    expect(halted.haltReason).toBe('Sessão expirada');
    expect(halted.notSent).toBe(10);

    ctx.lastfm.scrobbles.next((p) => of(batchResult(p, { 0: { code: 5, message: 'Limite diário' } })));
    const limited = await facade.submit();
    expect(limited.haltReason).toContain('Limite diário');
  });

  it('cancels a run in progress (RN14)', async () => {
    openDefault(3);
    facade.generatePreview();
    ctx.lastfm.scrobbles.next(() => NEVER);
    const running = facade.submit();
    expect(facade.isSubmitting()).toBe(true);
    // Mutations are ignored while sending.
    facade.toggleTrack(0);
    facade.setOptions({ repetitions: 9 });
    facade.removeItem(facade.items()[0]!.id);
    expect(facade.openPlaylist(PLAYLIST_ID)).toBe(false);
    expect(await facade.generatePreview()).toBe(false);
    expect(facade.items().length).toBe(3);

    facade.cancel();
    const summary = await running;
    expect(summary.cancelled).toBe(true);
    expect(summary.notSent).toBe(3);
    expect(history.entries().length).toBe(0);
  });

  it('re-validates timestamps right before sending (RN09, RN12)', async () => {
    openDefault(2);
    facade.generatePreview();
    ctx.clock.now = new Date(TEST_NOW.getTime() + 15 * 86_400_000);
    const summary = await facade.submit();
    expect(summary.accepted).toBe(0);
    expect(ctx.lastfm.scrobbles.calls.length).toBe(0);
    expect(facade.issues()[0]!.code).toBe('too-old');
  });

  it('resolves immediately when there is nothing to send and can be reset', async () => {
    expect((await facade.submit()).accepted).toBe(0);
    openDefault(2);
    facade.closePlaylist();
    expect(facade.playlist()).toBeNull();
    expect(facade.selectionCount()).toBe(0);
  });

  it('cancels the previous playlist request when another is opened', async () => {
    ctx.spotify.repository.playlists.set(OTHER_PLAYLIST_ID, makePlaylist(3, { id: OTHER_PLAYLIST_ID, name: 'Outra', tracks: [makeTrack(0)] }));
    const original = ctx.spotify.repository.getPlaylist.bind(ctx.spotify.repository);
    jest.spyOn(ctx.spotify.repository, 'getPlaylist').mockImplementation((id) => (id === PLAYLIST_ID ? NEVER : original(id)));
    facade.openPlaylist(PLAYLIST_ID);
    expect(facade.playlistLoading()).toBe(true);
    facade.openPlaylist(OTHER_PLAYLIST_ID);
    await flush();
    expect(facade.playlist()?.name).toBe('Outra');
    expect(facade.playlistLoading()).toBe(false);
  });
});
