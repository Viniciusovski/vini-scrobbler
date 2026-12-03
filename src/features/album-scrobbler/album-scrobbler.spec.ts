import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideNativeDateAdapter } from '@angular/material/core';
import { provideRouter } from '@angular/router';
import { AppError } from '@core/errors/app-error';
import { NotificationService } from '@core/notifications/notification.service';
import { AuthFacade } from '@features/auth/application/auth.facade';
import { HistoryFacade } from '@features/history/application/history.facade';
import { ConfirmService } from '@shared/ui/confirm-dialog/confirm-dialog.component';
import { render, screen, waitFor } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { ARTIST, createAlbumCatalogMock, makeAlbum, makeAlbumSummary, type FakeAlbumCatalogRepository } from '@testing/album-catalog.mock';
import { provideHttpTesting } from '@testing/http-testing';
import { createLastFmMock, type LastFmMock } from '@testing/lastfm-api.mock';
import { provideTestDefaults } from '@testing/test-providers';
import { NEVER, firstValueFrom, of } from 'rxjs';
import { AlbumScrobblerFacade, DISCOGRAPHY_PAGE_SIZE } from './application/album-scrobbler.facade';
import { AlbumGridComponent } from './components/album-grid/album-grid.component';
import { ArtistGridComponent } from './components/artist-grid/artist-grid.component';
import { HttpAlbumCatalogRepository } from './data/http-album-catalog.repository';
import { recordTypeLabel, releaseYear, toAlbumTracks } from './domain/album.models';
import { AlbumScrobblerPage, AlbumStep } from './pages/album-scrobbler.page';

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve));

describe('album models', () => {
  it('turns album tracks into plannable tracks', () => {
    const tracks = toAlbumTracks(
      makeAlbum(2, { artist: 'Metallica', tracks: [{ position: 0, number: 1, disc: 1, title: 'Battery', artist: '', durationSeconds: 312 }] }),
    );
    expect(tracks).toEqual([
      {
        position: 0,
        number: 1,
        disc: 1,
        label: '1',
        name: 'Battery',
        artists: ['Metallica'],
        album: 'Master of Puppets',
        albumArtist: 'Metallica',
        durationMs: 312_000,
        imageUrl: null,
      },
    ]);
  });

  it('labels multi-disc tracks as disc-track', () => {
    const album = makeAlbum(0, {
      tracks: [
        { position: 0, number: 1, disc: 1, title: 'A', artist: 'X', durationSeconds: 100 },
        { position: 1, number: 3, disc: 2, title: 'B', artist: 'Y feat. Z', durationSeconds: 100 },
      ],
    });
    const tracks = toAlbumTracks(album);
    expect(tracks.map((t) => t.label)).toEqual(['1-01', '2-03']);
    expect(tracks[1]!.artists).toEqual(['Y feat. Z']);
  });

  it('formats record types and years', () => {
    expect(recordTypeLabel('compile')).toBe('Coletânea');
    expect(recordTypeLabel('weird')).toBe('Álbum');
    expect(releaseYear('1986-03-03')).toBe('1986');
    expect(releaseYear(null)).toBeNull();
    expect(releaseYear('n/a')).toBeNull();
  });
});

describe('HttpAlbumCatalogRepository', () => {
  it('calls the BFF catalogue routes', async () => {
    TestBed.configureTestingModule({ providers: [...provideTestDefaults(), ...provideHttpTesting(), HttpAlbumCatalogRepository] });
    const repo = TestBed.inject(HttpAlbumCatalogRepository);
    const http = TestBed.inject(HttpTestingController);

    const artists = firstValueFrom(repo.searchArtists('metallica'));
    http.expectOne((r) => r.url === '/api/catalog/artists' && r.params.get('q') === 'metallica').flush([ARTIST]);
    expect((await artists)[0]!.name).toBe('Metallica');

    const page = firstValueFrom(repo.getArtistAlbums('119', 50, 50));
    const req = http.expectOne((r) => r.url === '/api/catalog/artists/119/albums');
    expect([req.request.params.get('index'), req.request.params.get('limit')]).toEqual(['50', '50']);
    req.flush({ items: [], total: 0, nextIndex: null });
    await page;

    const albums = firstValueFrom(repo.searchAlbums('puppets'));
    http.expectOne((r) => r.url === '/api/catalog/albums').flush([makeAlbumSummary(0)]);
    expect((await albums).length).toBe(1);

    const album = firstValueFrom(repo.getAlbum('300'));
    http.expectOne('/api/catalog/albums/300').flush(makeAlbum());
    expect((await album).tracks.length).toBe(8);
    http.verify();
  });
});

describe('AlbumScrobblerFacade', () => {
  let catalog: FakeAlbumCatalogRepository;
  let lastfm: LastFmMock;
  let facade: AlbumScrobblerFacade;

  beforeEach(async () => {
    const mock = createAlbumCatalogMock();
    catalog = mock.repository;
    lastfm = createLastFmMock();
    TestBed.configureTestingModule({
      providers: [...provideTestDefaults(), provideRouter([{ path: '**', children: [] }]), ...lastfm.providers, ...mock.providers],
    });
    await TestBed.inject(AuthFacade).init();
    facade = TestBed.inject(AlbumScrobblerFacade);
    TestBed.tick();
  });

  it('searches artists, ignores short queries and switches to album search', () => {
    facade.search('m');
    expect(catalog.calls.artists).toEqual([]);
    expect(facade.searched()).toBe(false);

    facade.search('  metallica ');
    expect(catalog.calls.artists).toEqual(['metallica']);
    expect(facade.artists().length).toBe(2);
    expect(facade.albumResults()).toEqual([]);

    facade.setMode('album');
    expect(catalog.calls.albums).toEqual(['metallica']);
    expect(facade.albumResults().length).toBe(2);
    expect(facade.artists()).toEqual([]);
    facade.setMode('album'); // same mode: no new request
    expect(catalog.calls.albums.length).toBe(1);

    facade.search('');
    expect(facade.searched()).toBe(false);
  });

  it('keeps an open discography when the same search fires again (Enter + debounce)', () => {
    facade.search('metallica');
    facade.selectArtist(ARTIST);
    facade.search('Metallica ');
    expect(catalog.calls.artists).toEqual(['metallica']);
    expect(facade.discography()?.artist.id).toBe('119');
  });

  it('browses a discography page by page (50 per page)', () => {
    catalog.discography = Array.from({ length: 120 }, (_, i) => makeAlbumSummary(i));
    facade.selectArtist(ARTIST);
    expect(catalog.calls.discography).toEqual([['119', 0, DISCOGRAPHY_PAGE_SIZE]]);
    expect(facade.discography()?.items.length).toBe(50);
    expect(facade.discography()?.total).toBe(120);

    facade.goToDiscographyPage(2);
    expect(catalog.calls.discography.at(-1)).toEqual(['119', 100, 50]);
    expect(facade.discography()?.items.length).toBe(20);
    facade.goToDiscographyPage(2); // same page: ignored
    expect(catalog.calls.discography.length).toBe(2);

    facade.closeDiscography();
    expect(facade.discography()).toBeNull();
    facade.goToDiscographyPage(1); // no artist: ignored
    expect(catalog.calls.discography.length).toBe(2);
  });

  it('opens an album and selects every track', () => {
    expect(facade.openAlbum('300')).toBe(true);
    expect(facade.album()?.title).toBe('Master of Puppets');
    expect(facade.tracks().length).toBe(8);
    expect(facade.selectionCount()).toBe(8);
    facade.toggleTrack(0);
    expect(facade.selectionCount()).toBe(7);
    facade.clearSelection();
    facade.selectAll();
    expect(facade.selectionCount()).toBe(8);
  });

  it('reports catalogue errors in the matching section', () => {
    facade.openAlbum('999');
    expect(facade.album()).toBeNull();
    expect(facade.albumError()).toBe('Não encontrado no catálogo.');

    catalog.failWith = new AppError('unavailable', 'Catálogo fora do ar', { status: 503 });
    facade.search('metallica');
    expect(facade.searchError()).toBe('Catálogo fora do ar');
    facade.selectArtist(ARTIST);
    expect(facade.discographyError()).toBe('Catálogo fora do ar');
    expect(facade.discographyLoading()).toBe(false);
  });

  it('cancels a pending album request when another album is opened', async () => {
    catalog.albums.set('301', makeAlbum(3, { id: '301', title: 'Ride the Lightning' }));
    const original = catalog.getAlbum.bind(catalog);
    jest.spyOn(catalog, 'getAlbum').mockImplementation((id) => (id === '300' ? NEVER : original(id)));
    facade.openAlbum('300');
    expect(facade.albumLoading()).toBe(true);
    facade.openAlbum('301');
    await flush();
    expect(facade.album()?.title).toBe('Ride the Lightning');
  });

  it('plans, previews and sends the album with repetitions, recording history', async () => {
    facade.openAlbum('300');
    facade.setOptions({ repetitions: 3 });
    expect(facade.estimate().stats?.scrobbles).toBe(24);
    expect(facade.generatePreview()).toBe(true);
    expect(facade.items().length).toBe(24);
    expect(facade.items()[0]).toEqual(
      expect.objectContaining({ artist: 'Metallica', track: 'Track 1', album: 'Master of Puppets', albumArtist: 'Metallica', durationSeconds: 300 }),
    );
    facade.removeItem(facade.items()[0]!.id);

    const summary = await facade.submit();
    expect(summary.accepted).toBe(23);
    expect(lastfm.scrobbles.calls.map((c) => c.length)).toEqual([23]);
    const entry = TestBed.inject(HistoryFacade).entries()[0]!;
    expect(entry.source).toBe('album');
    expect(entry.label).toBe('Metallica — Master of Puppets · 8 música(s) × 3');
  });

  it('cancels a run and blocks changes while sending', async () => {
    facade.openAlbum('300');
    facade.generatePreview();
    lastfm.scrobbles.next(() => NEVER);
    const running = facade.submit();
    expect(facade.isSubmitting()).toBe(true);
    expect(facade.openAlbum('300')).toBe(false);
    facade.cancel();
    expect((await running).cancelled).toBe(true);
    facade.clearPreview();
    expect(facade.hasPreview()).toBe(false);
  });
});

describe('ArtistGridComponent / AlbumGridComponent', () => {
  it('lists artists and emits the selection', async () => {
    const select = jest.fn();
    await render(ArtistGridComponent, {
      providers: provideTestDefaults(),
      inputs: { artists: [ARTIST, { ...ARTIST, id: '2', name: 'Sem foto', imageUrl: null, albumCount: null }] },
      on: { select },
    });
    expect(screen.getByText('3 lançamento(s)')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Metallica/ }));
    expect(select).toHaveBeenCalledWith(ARTIST);
  });

  it('shows skeletons while loading', async () => {
    await render(ArtistGridComponent, { providers: provideTestDefaults(), inputs: { artists: [], loading: true } });
    expect(screen.getByLabelText('Artistas')).toHaveAttribute('aria-busy', 'true');
  });

  it('shows covers with type and year, paginates and emits the opened album', async () => {
    const open = jest.fn();
    const page = jest.fn();
    const albums = [makeAlbumSummary(0, { imageUrl: 'https://x/c.jpg' }), makeAlbumSummary(2, { releaseDate: null })];
    await render(AlbumGridComponent, { providers: provideTestDefaults(), inputs: { albums, total: 120, pageSize: 50, activeId: '300' }, on: { open, page } });
    expect(screen.getByRole('button', { name: /Album 1/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /Album 1/ })).toHaveTextContent('Metallica · Álbum · 2000');
    expect(screen.getByRole('button', { name: /Album 3/ })).toHaveTextContent('Single');
    await userEvent.click(screen.getByRole('button', { name: /Album 3/ }));
    expect(open).toHaveBeenCalledWith('302');
    await userEvent.click(screen.getByRole('button', { name: /next page|Próxima página/i }));
    expect(page).toHaveBeenCalledWith(1);
  });

  it('hides the artist on discography cards and renders loading cards', async () => {
    const view = await render(AlbumGridComponent, { providers: provideTestDefaults(), inputs: { albums: [makeAlbumSummary(0)], showArtist: false } });
    expect(screen.getByRole('button', { name: /Album 1/ })).not.toHaveTextContent('Metallica');
    view.fixture.componentRef.setInput('loading', true);
    view.fixture.detectChanges();
    expect(screen.getByLabelText('Álbuns')).toHaveAttribute('aria-busy', 'true');
  });
});

describe('AlbumScrobblerPage', () => {
  let catalog: FakeAlbumCatalogRepository;
  let lastfm: LastFmMock;
  let notifications: jest.Mocked<NotificationService>;

  async function setup(confirmed = true) {
    const mock = createAlbumCatalogMock();
    catalog = mock.repository;
    lastfm = createLastFmMock();
    notifications = { success: jest.fn(), error: jest.fn(), info: jest.fn() } as unknown as jest.Mocked<NotificationService>;
    const view = await render(AlbumScrobblerPage, {
      providers: [
        ...provideTestDefaults(),
        provideRouter([{ path: '**', children: [] }]),
        provideNativeDateAdapter(),
        ...lastfm.providers,
        ...mock.providers,
        { provide: NotificationService, useValue: notifications },
        { provide: ConfirmService, useValue: { confirm: () => of(confirmed) } },
      ],
      configureTestBed: async (testBed) => {
        await testBed.inject(AuthFacade).init();
      },
    });
    const stable = async (): Promise<void> => {
      await view.fixture.whenStable();
      view.fixture.detectChanges();
    };
    const page = view.fixture.componentInstance as unknown as { step: () => number };
    return { ...view, stable, page };
  }

  const current = (): HTMLElement => document.querySelector<HTMLElement>('.mat-horizontal-stepper-content-current') ?? document.body;
  const button = (name: string | RegExp): HTMLElement => {
    const all = Array.from(current().querySelectorAll<HTMLElement>('button'));
    const found = all.find((b) => (typeof name === 'string' ? b.textContent?.trim() === name : name.test(b.textContent ?? '')));
    if (!found) throw new Error(`button ${String(name)} not found`);
    return found;
  };

  it('runs artist → discography → album → repetitions → preview → send', async () => {
    const { stable, page } = await setup();
    await userEvent.type(screen.getByLabelText('Nome do artista'), 'metallica{Enter}');
    await stable();
    expect(catalog.calls.artists).toContain('metallica');

    await userEvent.click(button(/^Metallica/));
    await stable();
    expect(screen.getByRole('heading', { name: 'Metallica' })).toBeInTheDocument();

    await userEvent.click(button(/Album 1/));
    await stable();
    expect(page.step()).toBe(AlbumStep.Tracks);
    expect(screen.getByRole('heading', { name: 'Master of Puppets' })).toBeInTheDocument();
    expect(current()).toHaveTextContent('8 de 8 selecionadas');

    await userEvent.click(button('Continuar'));
    await stable();
    expect(page.step()).toBe(AlbumStep.Options);
    await userEvent.click(button(/Gerar prévia/));
    await stable();
    expect(page.step()).toBe(AlbumStep.Preview);
    await userEvent.click(button('Continuar para envio'));
    await stable();
    expect(page.step()).toBe(AlbumStep.Send);
    await userEvent.click(button(/Enviar 8 scrobble/));
    await waitFor(() => expect(notifications.success).toHaveBeenCalledWith('8 scrobble(s) enviados ao Last.fm!'));
    await stable();

    await userEvent.click(button('Novo envio'));
    await stable();
    expect(page.step()).toBe(AlbumStep.Options);
  });

  it('searches albums directly and shows empty results', async () => {
    const { stable } = await setup();
    await userEvent.click(screen.getByRole('radio', { name: /Álbum/ }));
    catalog.albumResults = [];
    await userEvent.type(screen.getByLabelText('Nome do álbum'), 'nada{Enter}');
    await stable();
    expect(catalog.calls.albums).toContain('nada');
    expect(screen.getByText('Nenhum álbum encontrado.')).toBeInTheDocument();
  });

  it('searches while typing (debounced) and shows when no artist matches', async () => {
    const { stable } = await setup();
    catalog.artists = [];
    await userEvent.type(screen.getByLabelText('Nome do artista'), 'zzz');
    await waitFor(() => expect(catalog.calls.artists).toEqual(['zzz']), { timeout: 2000 });
    await stable();
    expect(screen.getByText('Nenhum artista encontrado.')).toBeInTheDocument();
  });

  it('shows album errors on the tracks step', async () => {
    const { stable, page } = await setup();
    catalog.albumResults = [makeAlbumSummary(5)];
    await userEvent.click(screen.getByRole('radio', { name: /Álbum/ }));
    await userEvent.type(screen.getByLabelText('Nome do álbum'), 'xx{Enter}');
    await stable();
    await userEvent.click(button(/Album 6/));
    await stable();
    expect(page.step()).toBe(AlbumStep.Tracks);
    expect(screen.getByRole('alert')).toHaveTextContent('Não encontrado no catálogo.');
    await userEvent.click(button('Voltar à busca'));
    await stable();
    expect(page.step()).toBe(AlbumStep.Search);
  });

  it('does not send when the confirmation is declined', async () => {
    const view = await setup(false);
    const facade = view.fixture.debugElement.injector.get(AlbumScrobblerFacade);
    facade.openAlbum('300');
    facade.generatePreview();
    await (view.fixture.componentInstance as unknown as { submit: () => Promise<void> }).submit();
    expect(lastfm.scrobbles.calls.length).toBe(0);
  });

  it('asks to regenerate a stale preview and reports partial failures', async () => {
    const view = await setup();
    const facade = view.fixture.debugElement.injector.get(AlbumScrobblerFacade);
    const component = view.fixture.componentInstance as unknown as { submit: () => Promise<void>; generatePreview: () => void };
    facade.openAlbum('300');
    facade.setOptions({ repetitions: 0 });
    component.generatePreview();
    expect(notifications.error).toHaveBeenCalledWith('Não foi possível gerar a prévia. Revise as opções.');

    facade.setOptions({ repetitions: 1 });
    facade.generatePreview();
    jest.spyOn(facade, 'issues').mockReturnValue([{ severity: 'error', code: 'too-old', message: 'velho' }]);
    await component.submit();
    expect(notifications.error).toHaveBeenCalledWith('A prévia ficou desatualizada. Gere a prévia novamente.');
  });
});
