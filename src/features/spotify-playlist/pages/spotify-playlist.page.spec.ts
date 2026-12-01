import { TestBed } from '@angular/core/testing';
import { provideNativeDateAdapter } from '@angular/material/core';
import { provideRouter, Router } from '@angular/router';
import { NotificationService } from '@core/notifications/notification.service';
import { AuthFacade } from '@features/auth/application/auth.facade';
import { HistoryFacade } from '@features/history/application/history.facade';
import { ConfirmService } from '@shared/ui/confirm-dialog/confirm-dialog.component';
import { render, waitFor, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { createLastFmMock, type LastFmMock } from '@testing/lastfm-api.mock';
import { PLAYLIST_ID, SPOTIFY_FIXTURES, createSpotifyMock, makePlaylist, makeSummary, type SpotifyMock } from '@testing/spotify-api.mock';
import { FakeNavigator, provideTestDefaults } from '@testing/test-providers';
import { of } from 'rxjs';
import { SpotifyPlaylistFacade } from '../application/spotify-playlist.facade';
import type { SpotifyConnection } from '../domain/spotify.models';
import { SpotifyPlaylistPage, Step } from './spotify-playlist.page';

describe('SpotifyPlaylistPage', () => {
  let lastfm: LastFmMock;
  let spotify: SpotifyMock;
  let navigator: FakeNavigator;
  let notifications: jest.Mocked<NotificationService>;
  let confirm: jest.Mocked<ConfirmService>;

  async function setup(inputs: Record<string, unknown> = {}, connection: SpotifyConnection = SPOTIFY_FIXTURES.connected) {
    lastfm = createLastFmMock();
    spotify = createSpotifyMock();
    spotify.repository.summaries = [makeSummary(0, { id: PLAYLIST_ID, name: 'Minhas favoritas' }), makeSummary(1)];
    spotify.repository.playlists.set(PLAYLIST_ID, makePlaylist(10));
    spotify.repository.connection = connection;
    navigator = new FakeNavigator();
    notifications = { success: jest.fn(), error: jest.fn(), info: jest.fn() } as unknown as jest.Mocked<NotificationService>;
    confirm = { confirm: jest.fn().mockReturnValue(of(true)) } as unknown as jest.Mocked<ConfirmService>;

    const view = await render(SpotifyPlaylistPage, {
      inputs,
      providers: [
        ...provideTestDefaults({ navigator }),
        provideRouter([{ path: '**', children: [] }]),
        provideNativeDateAdapter(),
        ...lastfm.providers,
        ...spotify.providers,
        { provide: NotificationService, useValue: notifications },
        { provide: ConfirmService, useValue: confirm },
      ],
      configureTestBed: async (testBed) => {
        await testBed.inject(AuthFacade).init();
      },
    });
    const page = view.fixture.componentInstance as unknown as { step: () => number };
    const stable = async (): Promise<void> => {
      await view.fixture.whenStable();
      view.fixture.detectChanges();
    };
    await stable();
    return { ...view, page, stable, facade: view.fixture.debugElement.injector.get(SpotifyPlaylistFacade) };
  }

  const activeStep = (): HTMLElement => {
    return document.querySelector<HTMLElement>('.mat-horizontal-stepper-content-current') ?? document.body;
  };

  it('runs the whole flow: playlist → tracks → repetitions → preview → send', async () => {
    const { page, stable, facade } = await setup();
    expect(page.step()).toBe(Step.Playlist);
    expect(spotify.repository.calls.list).toEqual([0]);

    await userEvent.click(within(activeStep()).getByRole('button', { name: /Minhas favoritas/ }));
    await stable();
    expect(page.step()).toBe(Step.Tracks);
    expect(within(activeStep()).getByText(/10 de 10 selecionadas/)).toBeInTheDocument();

    await userEvent.click(within(activeStep()).getByRole('button', { name: 'Continuar' }));
    await stable();
    expect(page.step()).toBe(Step.Options);
    const repetitions = within(activeStep()).getByLabelText(/Repetições da seleção/);
    await userEvent.clear(repetitions);
    await userEvent.type(repetitions, '5');
    await stable();
    expect(within(activeStep()).getByText(/música\(s\) ×/)).toHaveTextContent('10 música(s) × 5 = 50 scrobbles');

    await userEvent.click(within(activeStep()).getByRole('button', { name: /Gerar prévia/ }));
    await stable();
    expect(page.step()).toBe(Step.Preview);
    expect(within(activeStep()).getByLabelText('Resumo da prévia')).toHaveTextContent('50');

    await userEvent.click(within(activeStep()).getByRole('button', { name: 'Continuar para envio' }));
    await stable();
    expect(page.step()).toBe(Step.Send);
    await userEvent.click(within(activeStep()).getByRole('button', { name: /Enviar 50 scrobble/ }));
    await waitFor(() => expect(notifications.success).toHaveBeenCalledWith('50 scrobble(s) enviados ao Last.fm!'));
    await stable();

    expect(confirm.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Enviar para o Last.fm' }));
    expect(lastfm.scrobbles.calls.map((c) => c.length)).toEqual([50]);
    expect(TestBed.inject(HistoryFacade).entries()[0]!.source).toBe('spotify-playlist');
    expect(facade.phase()).toBe('finished');

    await userEvent.click(within(activeStep()).getByRole('button', { name: 'Novo envio' }));
    await stable();
    expect(page.step()).toBe(Step.Options);
  });

  it('does not send when the confirmation is declined', async () => {
    const { facade, stable, fixture } = await setup();
    confirm.confirm.mockReturnValue(of(false));
    facade.openPlaylist(PLAYLIST_ID);
    facade.generatePreview();
    await stable();
    await (fixture.componentInstance as unknown as { submit: () => Promise<void> }).submit();
    await stable();
    expect(lastfm.scrobbles.calls.length).toBe(0);
  });

  it('starts the OAuth flow when disconnected', async () => {
    const view = await setup();
    spotify.repository.connection = SPOTIFY_FIXTURES.disconnected;
    await view.fixture.componentInstance.ngOnInit();
    await view.stable();
    expect(view.page.step()).toBe(Step.Connect);
    await userEvent.click(within(activeStep()).getByRole('button', { name: /Conectar Spotify/ }));
    expect(navigator.visited).toEqual(['/api/spotify/login?returnUrl=%2Fspotify']);
  });

  it('reports a successful OAuth callback and cleans the URL', async () => {
    const navigate = jest.spyOn(Router.prototype, 'navigate');
    await setup({ spotifyStatus: 'connected' });
    expect(notifications.success).toHaveBeenCalledWith('Spotify conectado com sucesso!');
    expect(navigate).toHaveBeenCalledWith([], { queryParams: {}, replaceUrl: true });
  });

  it('explains OAuth callback errors', async () => {
    await setup({ spotifyError: 'not_allowlisted' }, SPOTIFY_FIXTURES.disconnected);
    expect(notifications.error).toHaveBeenCalledWith(expect.stringContaining('User Management'));
    expect(within(activeStep()).getByText(/User Management/)).toBeInTheDocument();
  });

  it('uses a generic message for unknown callback errors', async () => {
    await setup({ spotifyError: 'weird' });
    expect(notifications.error).toHaveBeenLastCalledWith('Não foi possível conectar ao Spotify.');
  });

  it('disconnects after confirmation', async () => {
    const view = await setup();
    await (view.fixture.componentInstance as unknown as { disconnect: () => Promise<void> }).disconnect();
    await view.stable();
    expect(spotify.repository.calls.disconnect).toBe(1);
    expect(view.page.step()).toBe(Step.Connect);
    expect(notifications.info).toHaveBeenCalledWith('Spotify desconectado.');
  });

  it('sends the user back to the options when the preview became stale', async () => {
    const { facade, stable, page, fixture } = await setup();
    facade.openPlaylist(PLAYLIST_ID);
    facade.generatePreview();
    jest.spyOn(facade, 'issues').mockReturnValue([{ severity: 'error', code: 'too-old', message: 'velho' }]);
    await (fixture.componentInstance as unknown as { submit: () => Promise<void> }).submit();
    await stable();
    expect(notifications.error).toHaveBeenCalledWith('A prévia ficou desatualizada. Gere a prévia novamente.');
    expect(page.step()).toBe(Step.Options);
  });
});
