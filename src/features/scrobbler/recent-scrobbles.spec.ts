import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideNativeDateAdapter } from '@angular/material/core';
import { provideRouter } from '@angular/router';
import { NotificationService } from '@core/notifications/notification.service';
import { AuthFacade } from '@features/auth/application/auth.facade';
import { HistoryFacade } from '@features/history/application/history.facade';
import { ConfirmService } from '@shared/ui/confirm-dialog/confirm-dialog.component';
import { render, screen, waitFor, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { bffError, provideHttpTesting } from '@testing/http-testing';
import { createLastFmMock, makeRecentScrobble, proRequiredError, type LastFmMock } from '@testing/lastfm-api.mock';
import { provideTestDefaults } from '@testing/test-providers';
import { AppError } from '@core/errors/app-error';
import { firstValueFrom, of } from 'rxjs';
import { PRO_REQUIRED_NOTICE, RECENT_PAGE_SIZE, RecentScrobblesFacade } from './application/recent-scrobbles.facade';
import { RecentScrobblesComponent } from './components/recent-scrobbles/recent-scrobbles.component';
import { HttpRecentScrobblesRepository } from './data/http-scrobble.repository';
import { ScrobblerPage } from './pages/scrobbler.page';

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve));

describe('RecentScrobblesFacade', () => {
  let mock: LastFmMock;
  let facade: RecentScrobblesFacade;

  beforeEach(async () => {
    mock = createLastFmMock();
    TestBed.configureTestingModule({ providers: [...provideTestDefaults(), provideRouter([{ path: '**', children: [] }]), ...mock.providers] });
    await TestBed.inject(AuthFacade).init();
    facade = TestBed.inject(RecentScrobblesFacade);
    TestBed.tick();
  });

  it('loads the Last.fm history once and paginates', () => {
    mock.recent.items = Array.from({ length: RECENT_PAGE_SIZE + 10 }, (_, i) => makeRecentScrobble(i));
    facade.ensureLoaded();
    facade.ensureLoaded();
    expect(mock.recent.calls).toEqual([1]);
    expect(facade.items().length).toBe(RECENT_PAGE_SIZE);
    expect(facade.total()).toBe(RECENT_PAGE_SIZE + 10);
    expect(facade.hasMore()).toBe(true);
    expect(facade.source()).toBe('lastfm');
    expect(facade.notice()).toBeNull();

    facade.loadMore();
    expect(facade.items().length).toBe(RECENT_PAGE_SIZE + 10);
    expect(facade.hasMore()).toBe(false);
    facade.loadMore();
    expect(mock.recent.calls).toEqual([1, 2]);

    facade.load();
    expect(facade.items().length).toBe(RECENT_PAGE_SIZE);
  });

  it('falls back to the plays sent by this app when Last.fm requires Pro', async () => {
    const history = TestBed.inject(HistoryFacade);
    await history.whenLoaded();
    history.record({
      source: 'manual',
      label: null,
      total: 3,
      accepted: 2,
      ignored: 1,
      failed: 0,
      notSent: 0,
      haltReason: null,
      items: [
        { artist: 'Metallica', track: 'Old', album: null, timestamp: 100, status: 'accepted', message: null },
        { artist: 'Metallica', track: 'New', album: 'Black', timestamp: 200, status: 'accepted', message: null },
        { artist: 'Metallica', track: 'Ignored', album: null, timestamp: 300, status: 'ignored', message: 'x' },
      ],
    });
    mock.recent.failWith = proRequiredError();
    facade.load();
    expect(facade.source()).toBe('local');
    expect(facade.notice()).toBe(PRO_REQUIRED_NOTICE);
    expect(facade.error()).toBeNull();
    expect(facade.items().map((i) => i.track)).toEqual(['New', 'Old']);
    expect(facade.hasMore()).toBe(false);
  });

  it('exposes other errors and resets when the account changes', async () => {
    mock.recent.failWith = new AppError('unavailable', 'Last.fm fora do ar', { status: 503 });
    facade.load();
    expect(facade.error()).toBe('Last.fm fora do ar');
    expect(facade.loaded()).toBe(true);
    await TestBed.inject(AuthFacade).logout();
    TestBed.tick();
    expect(facade.loaded()).toBe(false);
    expect(facade.items()).toEqual([]);
  });
});

describe('HttpRecentScrobblesRepository', () => {
  it('requests a page and maps the Pro-required answer to an AppError code', async () => {
    TestBed.configureTestingModule({ providers: [...provideTestDefaults(), ...provideHttpTesting(), HttpRecentScrobblesRepository] });
    const repo = TestBed.inject(HttpRecentScrobblesRepository);
    const http = TestBed.inject(HttpTestingController);

    const page = firstValueFrom(repo.getRecent(2, 50));
    const req = http.expectOne((r) => r.url === '/api/scrobbles/recent');
    expect([req.request.params.get('page'), req.request.params.get('limit')]).toEqual(['2', '50']);
    req.flush({ items: [makeRecentScrobble(0)], page: 2, totalPages: 3, total: 101 });
    expect((await page).total).toBe(101);

    const pro = firstValueFrom(repo.getRecent(1, 50));
    http.expectOne((r) => r.url === '/api/scrobbles/recent').flush(bffError('lastfm_pro-required', 'Pro', 33), { status: 403, statusText: 'Forbidden' });
    await expect(pro).rejects.toEqual(expect.objectContaining({ code: 'lastfm_pro-required' }));
    http.verify();
  });
});

describe('RecentScrobblesComponent', () => {
  it('lists plays, shows now playing and emits the menu actions', async () => {
    const copy = jest.fn();
    const loadMore = jest.fn();
    const refresh = jest.fn();
    const items = [
      makeRecentScrobble(0, { nowPlaying: true, timestamp: null, imageUrl: 'https://img/x.png' }),
      makeRecentScrobble(1, { album: null, url: null }),
    ];
    await render(RecentScrobblesComponent, { providers: provideTestDefaults(), inputs: { items, total: 340, hasMore: true }, on: { copy, loadMore, refresh } });

    expect(screen.getByText(/340 scrobble\(s\) na sua conta do Last.fm/)).toBeInTheDocument();
    expect(screen.getByText(/Ouvindo agora/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Ações para Track 1 — Metallica' }));
    expect(screen.getByRole('menuitem', { name: /Abrir no Last.fm/ })).toHaveAttribute('href', items[0]!.url);
    await userEvent.click(screen.getByRole('menuitem', { name: /Copiar para o editor/ }));
    expect(copy).toHaveBeenCalledWith(items[0]);

    await userEvent.click(screen.getByRole('button', { name: 'Ações para Track 2 — Metallica' }));
    const panels = document.querySelectorAll<HTMLElement>('.mat-mdc-menu-panel');
    const latest = panels[panels.length - 1]!;
    expect(within(latest).getByRole('menuitem', { name: /Copiar para o editor/ })).toBeInTheDocument();
    expect(within(latest).queryByRole('menuitem', { name: /Abrir no Last.fm/ })).toBeNull();
    await userEvent.keyboard('{Escape}');

    await userEvent.click(screen.getByRole('button', { name: /Carregar mais/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Atualizar histórico de scrobbles' }));
    expect(loadMore).toHaveBeenCalled();
    expect(refresh).toHaveBeenCalled();
  });

  it('explains the local fallback, errors, loading and empty states', async () => {
    const refresh = jest.fn();
    const view = await render(RecentScrobblesComponent, {
      providers: provideTestDefaults(),
      inputs: { items: [], notice: PRO_REQUIRED_NOTICE, loading: true },
      on: { refresh },
    });
    expect(screen.getByRole('note')).toHaveTextContent('Pro');
    expect(screen.getByText(/0 scrobble\(s\) enviados por este app/)).toBeInTheDocument();
    expect(screen.getByLabelText('Histórico de scrobbles')).toHaveAttribute('aria-busy', 'true');

    view.fixture.componentRef.setInput('loading', false);
    view.fixture.detectChanges();
    expect(screen.getByText('Nenhum scrobble encontrado.')).toBeInTheDocument();

    view.fixture.componentRef.setInput('error', 'Falhou');
    view.fixture.detectChanges();
    await userEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    expect(refresh).toHaveBeenCalled();
  });
});

describe('ScrobblerPage history tab', () => {
  let mock: LastFmMock;
  let notifications: jest.Mocked<NotificationService>;

  const renderPage = () =>
    render(ScrobblerPage, {
      providers: [
        ...provideTestDefaults(),
        provideRouter([{ path: '**', children: [] }]),
        provideNativeDateAdapter(),
        ...mock.providers,
        { provide: NotificationService, useValue: notifications },
        { provide: ConfirmService, useValue: { confirm: () => of(true) } },
      ],
      configureTestBed: async (testBed) => {
        await testBed.inject(AuthFacade).init();
      },
    });

  beforeEach(() => {
    mock = createLastFmMock();
    notifications = { success: jest.fn(), error: jest.fn(), info: jest.fn() } as unknown as jest.Mocked<NotificationService>;
  });

  it('loads the history only when the tab is opened and copies a track to the editor', async () => {
    mock.recent.items = [makeRecentScrobble(0, { artist: 'Sigur Rós', track: 'Hoppípolla', album: 'Takk...' })];
    const view = await renderPage();
    expect(mock.recent.calls).toEqual([]);

    await userEvent.click(screen.getByRole('tab', { name: /Histórico de scrobbles/ }));
    await view.fixture.whenStable();
    expect(mock.recent.calls).toEqual([1]);

    view.fixture.detectChanges();
    await userEvent.click(await screen.findByRole('button', { name: 'Ações para Hoppípolla — Sigur Rós' }));
    await userEvent.click(screen.getByRole('menuitem', { name: /Copiar para o editor/ }));
    view.fixture.detectChanges();

    expect(screen.getByLabelText(/Música/)).toHaveValue('Hoppípolla');
    expect(screen.getByLabelText(/Artista/)).toHaveValue('Sigur Rós');
    expect(screen.getByLabelText(/Álbum/)).toHaveValue('Takk...');
    expect(notifications.success).toHaveBeenCalledWith('"Hoppípolla" copiada para o editor.');
    // The form looks the track up again (duration/cover), like when typing.
    await waitFor(() => expect(mock.catalog.infoCalls).toContainEqual(['Sigur Rós', 'Hoppípolla']));
  });

  it('shows the queue tab with its count by default', async () => {
    await renderPage();
    expect(screen.getByRole('tab', { name: /Fila/ })).toHaveAttribute('aria-selected', 'true');
    await flush();
  });
});
