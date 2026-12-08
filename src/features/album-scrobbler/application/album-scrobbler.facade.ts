import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { APP_CONFIG } from '@core/config/app-config';
import { toAppError } from '@core/errors/app-error';
import { Logger } from '@core/logging/logger.service';
import { TrackListSession } from '@features/scrobbler/application/track-list-session';
import type { TrackListOptions } from '@features/scrobbler/domain/track-list.models';
import { EMPTY, Subject, catchError, map, switchMap, tap } from 'rxjs';
import { AlbumCatalogRepository } from '../domain/album-catalog.repository';
import { toAlbumTracks, type AlbumDetails, type AlbumSearchMode, type AlbumSummary, type AlbumTrack, type Artist } from '../domain/album.models';

export const DISCOGRAPHY_PAGE_SIZE = 50;
const MIN_QUERY_LENGTH = 2;

interface Load<T> {
  readonly value: T;
  readonly loading: boolean;
  readonly error: string | null;
}

interface Discography {
  readonly artist: Artist;
  readonly items: readonly AlbumSummary[];
  readonly total: number;
  readonly pageIndex: number;
}

type SearchResult = { readonly mode: 'artist'; readonly artists: readonly Artist[] } | { readonly mode: 'album'; readonly albums: readonly AlbumSummary[] };

/**
 * Facade of the "Album Scrobbler": search an artist (then browse the discography) or search an
 * album directly, open it and scrobble its tracks with repetitions and timing, like any other
 * track list. Catalogue data comes from the BFF (Deezer); selection, preview and submission are
 * the shared TrackListSession.
 */
@Injectable({ providedIn: 'root' })
export class AlbumScrobblerFacade {
  private readonly catalog = inject(AlbumCatalogRepository);
  private readonly logger = inject(Logger);
  readonly trackPageSize = inject(APP_CONFIG).spotify.trackPageSize;
  readonly discographyPageSize = DISCOGRAPHY_PAGE_SIZE;

  // --- Search ------------------------------------------------------------------------------------
  private readonly modeState = signal<AlbumSearchMode>('artist');
  private readonly queryState = signal('');
  private readonly searchState = signal<Load<SearchResult | null>>({ value: null, loading: false, error: null });
  private readonly search$ = new Subject<{ mode: AlbumSearchMode; query: string }>();
  private lastSearchKey = '';

  readonly mode = this.modeState.asReadonly();
  readonly query = this.queryState.asReadonly();
  readonly searching = computed(() => this.searchState().loading);
  readonly searchError = computed(() => this.searchState().error);
  readonly artists = computed(() => {
    const value = this.searchState().value;
    return value?.mode === 'artist' ? value.artists : [];
  });
  readonly albumResults = computed(() => {
    const value = this.searchState().value;
    return value?.mode === 'album' ? value.albums : [];
  });
  /** True once a search finished (to tell "no results" apart from "not searched yet"). */
  readonly searched = computed(() => this.searchState().value !== null);

  // --- Discography ---------------------------------------------------------------------------------
  private readonly discographyState = signal<Load<Discography | null>>({ value: null, loading: false, error: null });
  private readonly discography$ = new Subject<{ artist: Artist; pageIndex: number }>();
  readonly discography = computed(() => this.discographyState().value);
  readonly discographyLoading = computed(() => this.discographyState().loading);
  readonly discographyError = computed(() => this.discographyState().error);

  // --- Album -----------------------------------------------------------------------------------------
  private readonly albumState = signal<Load<AlbumDetails | null>>({ value: null, loading: false, error: null });
  private readonly open$ = new Subject<string>();
  readonly album = computed(() => this.albumState().value);
  readonly albumLoading = computed(() => this.albumState().loading);
  readonly albumError = computed(() => this.albumState().error);

  // --- Selection, options, preview & submission (shared) ----------------------------------------------
  private readonly session = new TrackListSession<AlbumTrack>({
    settingsKey: 'album-scrobbler:settings',
    historySource: 'album',
    historyLabel: (stats) => {
      const album = this.albumState().value;
      return album ? `${album.artist} — ${album.title}${stats ? ` · ${stats.tracks} música(s) × ${stats.repetitions}` : ''}` : null;
    },
  });
  readonly maxRepetitions = this.session.maxRepetitions;
  readonly tracks = this.session.tracks;
  readonly selectedPositions = this.session.selectedPositions;
  readonly selectionCount = this.session.selectionCount;
  readonly options = this.session.options;
  readonly estimate = this.session.estimate;
  readonly items = this.session.items;
  readonly stats = this.session.stats;
  readonly issues = this.session.issues;
  readonly phase = this.session.phase;
  readonly haltReason = this.session.haltReason;
  readonly hasPreview = this.session.hasPreview;
  readonly isSubmitting = this.session.isSubmitting;
  readonly progress = this.session.progress;
  readonly counts = this.session.counts;
  readonly canSubmit = this.session.canSubmit;

  constructor() {
    const destroyRef = inject(DestroyRef);

    // switchMap everywhere: a newer request cancels the one still in flight.
    this.search$
      .pipe(
        tap(({ query }) => {
          if (query) this.searchState.update((s) => ({ ...s, loading: true, error: null }));
        }),
        switchMap(({ mode, query }) => {
          // An empty query only cancels the search still in flight.
          if (!query) return EMPTY;
          const request =
            mode === 'artist'
              ? this.catalog.searchArtists(query).pipe(map((artists): SearchResult => ({ mode, artists })))
              : this.catalog.searchAlbums(query).pipe(map((albums): SearchResult => ({ mode, albums })));
          return request.pipe(
            tap((value) => this.searchState.set({ value, loading: false, error: null })),
            catchError((error: unknown) => this.fail('search', error, (message) => this.searchState.set({ value: null, loading: false, error: message }))),
          );
        }),
        takeUntilDestroyed(destroyRef),
      )
      .subscribe();

    this.discography$
      .pipe(
        tap(() => this.discographyState.update((s) => ({ ...s, loading: true, error: null }))),
        switchMap(({ artist, pageIndex }) =>
          this.catalog.getArtistAlbums(artist.id, pageIndex * DISCOGRAPHY_PAGE_SIZE, DISCOGRAPHY_PAGE_SIZE).pipe(
            tap((page) => this.discographyState.set({ value: { artist, items: page.items, total: page.total, pageIndex }, loading: false, error: null })),
            catchError((error: unknown) =>
              this.fail('discography', error, (message) => this.discographyState.update((s) => ({ ...s, loading: false, error: message }))),
            ),
          ),
        ),
        takeUntilDestroyed(destroyRef),
      )
      .subscribe();

    this.open$
      .pipe(
        tap(() => this.albumState.update((s) => ({ ...s, loading: true, error: null }))),
        switchMap((id) =>
          this.catalog.getAlbum(id).pipe(
            tap((album) => {
              this.albumState.set({ value: album, loading: false, error: null });
              this.session.setTracks(toAlbumTracks(album));
            }),
            catchError((error: unknown) => this.fail('album', error, (message) => this.albumState.set({ value: null, loading: false, error: message }))),
          ),
        ),
        takeUntilDestroyed(destroyRef),
      )
      .subscribe();
  }

  // --- Search ---------------------------------------------------------------------------------------

  setMode(mode: AlbumSearchMode): void {
    if (mode === this.modeState()) return;
    this.modeState.set(mode);
    this.discographyState.set({ value: null, loading: false, error: null });
    this.search(this.queryState());
  }

  /** Searches artists or albums (depending on the mode); short queries clear the results. */
  search(query: string): void {
    const trimmed = query.trim();
    const key = `${this.modeState()}:${trimmed.toLocaleLowerCase('pt-BR')}`;
    // The same search again (Enter followed by the debounced keystroke) must not reset an open discography.
    if (key === this.lastSearchKey && !this.searchState().error) return;
    this.lastSearchKey = key;
    this.queryState.set(query);
    this.discographyState.set({ value: null, loading: false, error: null });
    if (trimmed.length < MIN_QUERY_LENGTH) {
      this.search$.next({ mode: this.modeState(), query: '' });
      this.searchState.set({ value: null, loading: false, error: null });
      return;
    }
    this.search$.next({ mode: this.modeState(), query: trimmed });
  }

  // --- Discography --------------------------------------------------------------------------------

  selectArtist(artist: Artist): void {
    this.discographyState.set({ value: { artist, items: [], total: 0, pageIndex: 0 }, loading: true, error: null });
    this.discography$.next({ artist, pageIndex: 0 });
  }

  goToDiscographyPage(pageIndex: number): void {
    const current = this.discographyState().value;
    if (current && pageIndex !== current.pageIndex && pageIndex >= 0) this.discography$.next({ artist: current.artist, pageIndex });
  }

  closeDiscography(): void {
    this.discographyState.set({ value: null, loading: false, error: null });
  }

  // --- Album --------------------------------------------------------------------------------------

  openAlbum(albumId: string): boolean {
    if (this.isSubmitting()) return false;
    this.open$.next(albumId);
    return true;
  }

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

  submit(): ReturnType<TrackListSession<AlbumTrack>['submit']> {
    return this.session.submit();
  }

  cancel(): void {
    this.session.cancel();
  }

  private fail(context: string, error: unknown, apply: (message: string) => void) {
    const appError = toAppError(error);
    this.logger.warn('Album catalogue request failed', { context, kind: appError.kind, code: appError.code });
    apply(appError.code === 'catalog_not_found' ? 'Não encontrado no catálogo.' : appError.message);
    return EMPTY;
  }
}
