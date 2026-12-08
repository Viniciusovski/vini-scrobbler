import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { APP_CONFIG } from '@core/config/app-config';
import { toAppError } from '@core/errors/app-error';
import { Logger } from '@core/logging/logger.service';
import { TrackListSession } from '@features/scrobbler/application/track-list-session';
import type { TrackListOptions } from '@features/scrobbler/domain/track-list.models';
import { EMPTY, Subject, catchError, switchMap, tap } from 'rxjs';
import { parsePlaylistReference } from '../domain/playlist-reference';
import type { PlaylistDetails, PlaylistSummary, PlaylistTrack } from '../domain/spotify.models';
import { SpotifyAuthService } from './spotify-auth.service';
import { SpotifyPlaylistService } from './spotify-playlist.service';

interface LoadState<T> {
  readonly value: T;
  readonly loading: boolean;
  readonly error: string | null;
  /** BFF error code (e.g. `spotify_playlist_forbidden`) for tailored UI. */
  readonly errorCode: string | null;
}

/**
 * Facade of the "Spotify Playlist Scrobbler" use case. Components read signals and call intents;
 * HTTP, caching, planning and submission are delegated to dedicated services.
 */
@Injectable({ providedIn: 'root' })
export class SpotifyPlaylistFacade {
  readonly spotify = inject(SpotifyAuthService);
  private readonly playlists = inject(SpotifyPlaylistService);
  private readonly logger = inject(Logger);
  readonly rules = inject(APP_CONFIG).spotify;

  /** Selection, options, preview and submission (shared with the album scrobbler). */
  private readonly session = new TrackListSession<PlaylistTrack>({
    settingsKey: 'spotify-playlist:settings',
    historySource: 'spotify-playlist',
    historyLabel: (stats) => {
      const playlist = this.playlistState().value;
      return playlist ? `${playlist.name}${stats ? ` · ${stats.tracks} música(s) × ${stats.repetitions}` : ''}` : null;
    },
  });
  readonly maxRepetitions = this.session.maxRepetitions;

  // --- Playlists of the user --------------------------------------------------------------
  private readonly libraryState = signal<LoadState<{ items: readonly PlaylistSummary[]; total: number; nextOffset: number | null }>>({
    value: { items: [], total: 0, nextOffset: 0 },
    loading: false,
    error: null,
    errorCode: null,
  });
  readonly library = this.libraryState.asReadonly();
  readonly hasMorePlaylists = computed(() => this.libraryState().value.nextOffset !== null && this.libraryState().value.items.length > 0);

  // --- Selected playlist ------------------------------------------------------------------
  private readonly playlistState = signal<LoadState<PlaylistDetails | null>>({ value: null, loading: false, error: null, errorCode: null });
  readonly playlist = computed(() => this.playlistState().value);
  readonly playlistLoading = computed(() => this.playlistState().loading);
  readonly playlistError = computed(() => this.playlistState().error);
  readonly playlistErrorCode = computed(() => this.playlistState().errorCode);
  /** Only for absurdly large playlists that hit the server's safety ceiling (no business limit). */
  readonly limitWarning = computed(() => {
    const playlist = this.playlistState().value;
    if (!playlist?.truncated) return null;
    return `Esta playlist tem ${playlist.totalItems} itens; foram carregados os primeiros ${playlist.itemLimit}.`;
  });
  private readonly open$ = new Subject<{ id: string; forceReload: boolean }>();

  // --- Selection, options, preview & submission (delegated) ---------------------------------
  readonly selectedPositions = this.session.selectedPositions;
  readonly selectedTracks = this.session.selectedTracks;
  readonly selectionCount = this.session.selectionCount;
  readonly options = this.session.options;
  readonly estimate = this.session.estimate;
  readonly items = this.session.items;
  readonly stats = this.session.stats;
  readonly issues = this.session.issues;
  readonly phase = this.session.phase;
  readonly haltReason = this.session.haltReason;
  readonly summary = this.session.summary;
  readonly hasPreview = this.session.hasPreview;
  readonly isSubmitting = this.session.isSubmitting;
  readonly progress = this.session.progress;
  readonly counts = this.session.counts;
  readonly canSubmit = this.session.canSubmit;

  constructor() {
    // switchMap: opening another playlist cancels the request still in flight for the previous one.
    this.open$
      .pipe(
        tap(() => this.playlistState.update((s) => ({ ...s, loading: true, error: null, errorCode: null }))),
        switchMap(({ id, forceReload }) =>
          this.playlists.getPlaylist(id, { forceReload }).pipe(
            tap((playlist) => this.onPlaylistLoaded(playlist)),
            catchError((error: unknown) => {
              const appError = toAppError(error);
              this.spotify.handleError(appError);
              this.logger.warn('Could not load playlist', { kind: appError.kind, code: appError.code });
              this.playlistState.set({ value: null, loading: false, error: appError.message, errorCode: appError.code });
              return EMPTY;
            }),
          ),
        ),
        takeUntilDestroyed(inject(DestroyRef)),
      )
      .subscribe();
  }

  // --- Library -----------------------------------------------------------------------------

  /** Loads the first page (reset) or the next page of the user's playlists. */
  loadPlaylists(reset = true): void {
    const current = this.libraryState();
    const offset = reset ? 0 : current.value.nextOffset;
    if (offset === null || current.loading) return;
    this.libraryState.update((s) => ({ ...s, loading: true, error: null, errorCode: null }));
    this.playlists.listPlaylists(offset).subscribe({
      next: (page) =>
        this.libraryState.set({
          value: { items: reset ? page.items : [...current.value.items, ...page.items], total: page.total, nextOffset: page.nextOffset },
          loading: false,
          error: null,
          errorCode: null,
        }),
      error: (error: unknown) => {
        const appError = toAppError(error);
        this.spotify.handleError(appError);
        this.libraryState.update((s) => ({ ...s, loading: false, error: appError.message, errorCode: appError.code }));
      },
    });
  }

  // --- Playlist ----------------------------------------------------------------------------

  /** Accepts a share link, a `spotify:playlist:` URI or a bare id. Returns false when unparsable. */
  openPlaylist(reference: string, options: { readonly forceReload?: boolean } = {}): boolean {
    if (this.isSubmitting()) return false;
    const id = parsePlaylistReference(reference);
    if (!id) {
      this.playlistState.set({ value: null, loading: false, error: 'Link ou ID de playlist inválido.', errorCode: 'invalid_reference' });
      return false;
    }
    this.open$.next({ id, forceReload: options.forceReload ?? false });
    return true;
  }

  reloadPlaylist(): void {
    const playlist = this.playlistState().value;
    if (playlist) this.openPlaylist(playlist.id, { forceReload: true });
  }

  closePlaylist(): void {
    if (this.isSubmitting()) return;
    this.playlistState.set({ value: null, loading: false, error: null, errorCode: null });
    this.session.reset();
  }

  // --- Selection, options, preview & submission ------------------------------------------------

  toggleTrack(position: number): void {
    this.session.toggleTrack(position);
  }

  selectAll(): void {
    this.session.selectAll();
  }

  clearSelection(): void {
    this.session.clearSelection();
  }

  /** Called when the page opens: the start time always begins at its default. */
  resetAnchor(): void {
    this.session.resetAnchor();
  }

  setOptions(changes: Partial<TrackListOptions>): void {
    this.session.setOptions(changes);
  }

  generatePreview(): boolean {
    return this.session.generatePreview();
  }

  removeItem(id: string): void {
    this.session.removeItem(id);
  }

  clearPreview(): void {
    this.session.clearPreview();
  }

  submit(): ReturnType<TrackListSession<PlaylistTrack>['submit']> {
    return this.session.submit();
  }

  cancel(): void {
    this.session.cancel();
  }

  private onPlaylistLoaded(playlist: PlaylistDetails): void {
    const previous = this.playlistState().value;
    this.playlistState.set({ value: playlist, loading: false, error: null, errorCode: null });
    // Keep the user's manual selection when the same playlist is merely reloaded.
    const sameSnapshot = previous?.id === playlist.id && previous.snapshotId === playlist.snapshotId;
    this.session.setTracks(playlist.tracks, sameSnapshot);
  }
}
