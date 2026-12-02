import { provideNativeDateAdapter } from '@angular/material/core';
import { render, screen, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { makePlaylist, makeSummary, makeTrack, SPOTIFY_FIXTURES } from '@testing/spotify-api.mock';
import { TEST_NOW, provideTestDefaults } from '@testing/test-providers';
import { SkeletonComponent } from '@shared/ui/skeleton/skeleton.component';
import type { SpotifyConnectionStatus } from '../application/spotify-auth.service';
import type { PlaylistScrobblePlan } from '../domain/playlist-scrobble-planner';
import type { PlaylistScrobbleOptions, SpotifyProfile } from '../domain/spotify.models';
import { PlaylistOptionsComponent } from './playlist-options/playlist-options.component';
import { PlaylistPickerComponent } from './playlist-picker/playlist-picker.component';
import { SpotifyConnectCardComponent } from './spotify-connect-card/spotify-connect-card.component';
import { TrackSelectionComponent } from './track-selection/track-selection.component';

const ID = '37i9dQZF1DXcBWIGoYBM5M';

describe('SpotifyConnectCardComponent', () => {
  const setup = (
    inputs: Partial<{ status: SpotifyConnectionStatus; profile: SpotifyProfile | null; error: string | null; busy: boolean; redirectUri: string | null }>,
  ) => {
    const outputs = { connect: jest.fn(), disconnect: jest.fn(), retry: jest.fn(), continue: jest.fn() };
    return render(SpotifyConnectCardComponent, {
      providers: provideTestDefaults(),
      inputs: { status: 'unknown', ...inputs },
      on: { connect: outputs.connect, disconnect: outputs.disconnect, retry: outputs.retry, continue: outputs.continue },
    }).then((result) => ({ ...result, outputs }));
  };

  it('shows a skeleton while checking', async () => {
    await setup({ status: 'checking' });
    expect(screen.getByLabelText('Verificando conexão com o Spotify')).toHaveAttribute('aria-busy', 'true');
  });

  it('offers to connect and reports callback errors', async () => {
    const { outputs } = await setup({ status: 'disconnected', error: 'Conexão negada' });
    expect(screen.getByRole('alert')).toHaveTextContent('Conexão negada');
    await userEvent.click(screen.getByRole('button', { name: /Conectar Spotify/ }));
    expect(outputs.connect).toHaveBeenCalled();
  });

  it('shows the exact redirect URI to register in the Spotify Dashboard', async () => {
    await setup({ status: 'disconnected', redirectUri: 'http://127.0.0.1:4200/api/spotify/callback' });
    const note = screen.getByRole('note');
    expect(note).toHaveTextContent('http://127.0.0.1:4200/api/spotify/callback');
    expect(note).toHaveTextContent('Not matching configuration');
    expect(within(note).getByRole('button', { name: /Copiar/ })).toBeInTheDocument();
  });

  it('shows the linked profile with disconnect / continue', async () => {
    const { outputs } = await setup({ status: 'connected', profile: SPOTIFY_FIXTURES.connected.profile });
    expect(screen.getByText('Vini no Spotify')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Desconectar/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Continuar' }));
    expect(outputs.disconnect).toHaveBeenCalled();
    expect(outputs.continue).toHaveBeenCalled();
  });

  it('explains the server configuration and connection errors', async () => {
    const view = await setup({ status: 'not-configured' });
    expect(screen.getByRole('note')).toHaveTextContent('SPOTIFY_CLIENT_ID');
    view.fixture.componentRef.setInput('status', 'error');
    view.fixture.componentRef.setInput('error', 'offline');
    view.fixture.detectChanges();
    await userEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    expect(view.outputs.retry).toHaveBeenCalled();
  });
});

describe('PlaylistPickerComponent', () => {
  it('opens a pasted link and validates its format', async () => {
    const open = jest.fn();
    await render(PlaylistPickerComponent, { providers: provideTestDefaults(), inputs: { playlists: [] }, on: { open } });
    const input = screen.getByLabelText('Link, URI ou ID da playlist');
    await userEvent.type(input, 'bad link');
    expect(screen.getByText(/Formato não reconhecido/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Abrir' })).toBeDisabled();
    await userEvent.clear(input);
    await userEvent.type(input, `https://open.spotify.com/playlist/${ID}?si=1`);
    await userEvent.click(screen.getByRole('button', { name: 'Abrir' }));
    expect(open).toHaveBeenCalledWith(`https://open.spotify.com/playlist/${ID}?si=1`);
  });

  it('lists playlists, flags unreadable ones, filters and paginates', async () => {
    const open = jest.fn();
    const loadMore = jest.fn();
    const playlists = [
      ...Array.from({ length: 6 }, (_, i) => makeSummary(i)),
      makeSummary(9, { name: 'Top Brasil', isOwner: false, owner: { id: 'spotify', displayName: 'Spotify' } }),
    ];
    await render(PlaylistPickerComponent, {
      providers: provideTestDefaults(),
      inputs: { playlists, total: 70, hasMore: true, activeId: playlists[0]!.id },
      on: { open, loadMore },
    });
    expect(screen.getByText('(70)')).toBeInTheDocument();
    expect(screen.getByLabelText('Pode não ser legível')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Playlist 0/ })).toHaveAttribute('aria-pressed', 'true');

    await userEvent.type(screen.getByLabelText('Filtrar'), 'brasil');
    expect(screen.queryByText('Playlist 1')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /Top Brasil/ }));
    expect(open).toHaveBeenCalledWith(playlists[6]!.id);
    await userEvent.click(screen.getByRole('button', { name: /Carregar mais/ }));
    expect(loadMore).toHaveBeenCalled();
  });

  it('renders skeletons, errors and the empty state', async () => {
    const retry = jest.fn();
    const view = await render(PlaylistPickerComponent, { providers: provideTestDefaults(), inputs: { playlists: [], loading: true }, on: { retry } });
    expect(screen.getByLabelText('Playlists do Spotify')).toHaveAttribute('aria-busy', 'true');
    view.fixture.componentRef.setInput('loading', false);
    view.fixture.detectChanges();
    expect(screen.getByText(/Nenhuma playlist encontrada/)).toBeInTheDocument();
    view.fixture.componentRef.setInput('error', 'Falhou');
    view.fixture.detectChanges();
    await userEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    expect(retry).toHaveBeenCalled();
  });
});

describe('TrackSelectionComponent', () => {
  const setup = (inputs: Record<string, unknown>) => {
    const outputs = { toggle: jest.fn(), selectAll: jest.fn(), clearSelection: jest.fn(), reload: jest.fn(), continue: jest.fn() };
    return render(TrackSelectionComponent, {
      providers: provideTestDefaults(),
      inputs: { selected: new Set<number>(), ...inputs },
      on: outputs,
    }).then((view) => ({ ...view, outputs }));
  };

  it('lists tracks with selection controls and duration totals', async () => {
    const playlist = makePlaylist(3, { skipped: { episodes: 1, unavailable: 2 } });
    const { outputs } = await setup({ playlist, selected: new Set([0, 1]) });
    expect(screen.getByRole('heading', { name: 'Minhas favoritas' })).toBeInTheDocument();
    expect(screen.getByText(/2 de 3 selecionadas/)).toHaveTextContent('6:40');
    expect(screen.getByRole('note')).toHaveTextContent('1 episódio(s)');

    await userEvent.click(screen.getByRole('checkbox', { name: 'Selecionar Song 3 — Artist 3' }));
    expect(outputs.toggle).toHaveBeenCalledWith(2);
    await userEvent.click(screen.getByRole('checkbox', { name: /selecionadas/ }));
    expect(outputs.selectAll).toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Recarregar playlist' }));
    await userEvent.click(screen.getByRole('button', { name: 'Continuar' }));
    expect(outputs.reload).toHaveBeenCalled();
    expect(outputs.continue).toHaveBeenCalled();
  });

  it('clears the selection when everything is selected and filters tracks', async () => {
    const playlist = makePlaylist(3);
    const { outputs } = await setup({ playlist, selected: new Set([0, 1, 2]) });
    await userEvent.click(screen.getByRole('checkbox', { name: /3 de 3 selecionadas/ }));
    expect(outputs.clearSelection).toHaveBeenCalled();
    await userEvent.type(screen.getByLabelText('Filtrar músicas'), 'Song 2');
    expect(screen.getAllByRole('checkbox').length).toBe(2);
    await userEvent.clear(screen.getByLabelText('Filtrar músicas'));
    await userEvent.type(screen.getByLabelText('Filtrar músicas'), 'zzz');
    expect(screen.getByText('Nenhuma música corresponde ao filtro.')).toBeInTheDocument();
  });

  it('paginates large playlists 50 at a time, without a selection limit', async () => {
    const playlist = makePlaylist(130);
    const { outputs, fixture } = await setup({ playlist, selected: new Set([0]), limitWarning: 'Esta playlist tem 25000 itens.' });
    expect(screen.getByText('Esta playlist tem 25000 itens.')).toBeInTheDocument();
    expect(screen.getAllByRole('checkbox', { name: /^Selecionar / }).length).toBe(50);

    await userEvent.click(screen.getByRole('button', { name: /last page|Última página/i }));
    fixture.detectChanges();
    expect(screen.getAllByRole('checkbox', { name: /^Selecionar / }).length).toBe(30);
    const last = screen.getByRole('checkbox', { name: 'Selecionar Song 130 — Artist 1' });
    expect(last).toBeEnabled();
    await userEvent.click(last);
    expect(outputs.toggle).toHaveBeenCalledWith(129);

    // Filtering goes back to the first page.
    await userEvent.type(screen.getByLabelText('Filtrar músicas'), 'Song 1');
    expect(screen.getByRole('checkbox', { name: 'Selecionar Song 1 — Artist 1' })).toBeInTheDocument();
  });

  it('renders loading, permission errors and empty playlists', async () => {
    const view = await setup({ loading: true });
    expect(screen.getByLabelText('Carregando playlist')).toBeInTheDocument();
    view.fixture.componentRef.setInput('loading', false);
    view.fixture.componentRef.setInput('error', 'Sem permissão');
    view.fixture.componentRef.setInput('errorCode', 'spotify_playlist_forbidden');
    view.fixture.detectChanges();
    expect(screen.getByRole('alert')).toHaveTextContent('Playlist sem permissão de leitura');
    view.fixture.componentRef.setInput('error', null);
    view.fixture.componentRef.setInput('playlist', makePlaylist(0, { tracks: [], imageUrl: null, description: null, externalUrl: null }));
    view.fixture.detectChanges();
    expect(screen.getByText(/não tem músicas que possam ser scrobbladas/)).toBeInTheDocument();
  });

  it('marks explicit and local tracks', async () => {
    await setup({
      playlist: makePlaylist(1, { tracks: [makeTrack(0, { explicit: true, isLocal: true, imageUrl: 'https://i.scdn.co/x', album: null })] }),
      selected: new Set([0]),
    });
    expect(screen.getByLabelText('Explícita')).toBeInTheDocument();
    expect(screen.getByText(/arquivo local/)).toBeInTheDocument();
  });
});

describe('PlaylistOptionsComponent', () => {
  const options: PlaylistScrobbleOptions = { repetitions: 2, mode: 'end-now', anchor: null, gapSeconds: 0 };
  const nowUnix = Math.floor(TEST_NOW.getTime() / 1000);
  const validPlan: PlaylistScrobblePlan = {
    items: [],
    issues: [{ severity: 'warning', code: 'short-tracks', message: '1 música ignorada' }],
    valid: true,
    stats: { tracks: 10, repetitions: 5, scrobbles: 50, start: nowUnix - 10_000, end: nowUnix, spanSeconds: 10_000, skippedShort: 1 },
  };

  const setup = (inputs: Record<string, unknown> = {}) => {
    const changed = jest.fn();
    const preview = jest.fn();
    return render(PlaylistOptionsComponent, {
      providers: [...provideTestDefaults(), provideNativeDateAdapter()],
      inputs: { options, estimate: validPlan, maxRepetitions: 50, ...inputs },
      on: { changed, preview },
    }).then((view) => ({ ...view, changed, preview }));
  };

  it('shows the total (10 × 5 = 50), the time window and warnings', async () => {
    await setup();
    expect(screen.getByText(/música\(s\) ×/)).toHaveTextContent('10 música(s) × 5 = 50 scrobbles');
    expect(screen.getByText(/de audição/)).toHaveTextContent('2:46:40');
    expect(screen.getByRole('status')).toHaveTextContent('1 música ignorada');
  });

  it('emits option changes and the preview intent', async () => {
    const view = await setup();
    await new Promise((r) => setTimeout(r));
    view.changed.mockClear();
    const repetitions = screen.getByLabelText(/Repetições da seleção/);
    await userEvent.clear(repetitions);
    await userEvent.type(repetitions, '5');
    expect(view.changed).toHaveBeenLastCalledWith(expect.objectContaining({ repetitions: 5, mode: 'end-now' }));

    await userEvent.click(screen.getByRole('radio', { name: /Começando em/ }));
    expect(view.changed).toHaveBeenLastCalledWith(expect.objectContaining({ mode: 'start-at', anchor: expect.any(Date) }));
    expect(screen.getByLabelText(/Data/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /Gerar prévia/ }));
    expect(view.preview).toHaveBeenCalled();
  });

  it('validates the repetitions range and blocks invalid plans', async () => {
    await setup({ estimate: { items: [], issues: [{ severity: 'error', code: 'future', message: 'No futuro' }], valid: false, stats: null } });
    expect(screen.getByRole('alert')).toHaveTextContent('No futuro');
    expect(screen.getByRole('button', { name: /Gerar prévia/ })).toBeDisabled();
    const repetitions = screen.getByLabelText(/Repetições da seleção/);
    await userEvent.clear(repetitions);
    await userEvent.type(repetitions, '99');
    await userEvent.tab();
    expect(screen.getByText('Máximo 50')).toBeInTheDocument();
    await userEvent.clear(repetitions);
    await userEvent.tab();
    expect(screen.getByText('Campo obrigatório')).toBeInTheDocument();
  });
});

describe('SkeletonComponent', () => {
  it('renders an accessible-hidden placeholder with the requested size', async () => {
    const { fixture } = await render(SkeletonComponent, { inputs: { width: '40px', height: '40px', shape: 'circle' } });
    const host = fixture.nativeElement as HTMLElement;
    expect(host).toHaveAttribute('aria-hidden', 'true');
    expect(host.style.width).toBe('40px');
    expect(host.style.borderRadius).toBe('50%');
  });
});
