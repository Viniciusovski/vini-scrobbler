import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CLOCK } from '@core/browser/browser.tokens';
import { APP_CONFIG } from '@core/config/app-config';
import { toAppError } from '@core/errors/app-error';
import { Logger } from '@core/logging/logger.service';
import { StorageService } from '@core/storage/storage.service';
import { floorToMinutes } from '@shared/utils/time.utils';
import { HistoryFacade } from '@features/history/application/history.facade';
import { LastFmScrobbleService } from '@features/scrobbler/application/lastfm-scrobble.service';
import type { PlanIssue, ScrobbleItem, ScrobbleStatus } from '@features/scrobbler/domain/scrobble.models';
import {
  EMPTY_SUMMARY,
  applyUpdates,
  computeProgress,
  settleInterrupted,
  summarize,
  toHistoryItem,
  type ItemUpdate,
  type SubmissionEvent,
  type SubmissionPhase,
  type SubmissionProgress,
  type SubmissionSummary,
} from '@features/scrobbler/domain/submission.models';
import { EMPTY, Subject, type Subscription, catchError, finalize, switchMap, takeUntil, tap } from 'rxjs';
import { parsePlaylistReference } from '../domain/playlist-reference';
import { PlaylistScrobblePlanner, type PlaylistPlanStats } from '../domain/playlist-scrobble-planner';
import type { PlaylistDetails, PlaylistScrobbleOptions, PlaylistSummary, PlaylistTimingMode, PlaylistTrack } from '../domain/spotify.models';
import { SpotifyAuthService } from './spotify-auth.service';
import { SpotifyPlaylistService } from './spotify-playlist.service';

const SETTINGS_KEY = 'spotify-playlist:settings';
const SETTINGS_VERSION = 1;

/** User preferences remembered between visits (never anything sensitive). */
interface StoredSettings {
  readonly repetitions: number;
  readonly mode: PlaylistTimingMode;
  readonly gapSeconds: number;
}

function isStoredSettings(value: unknown): value is StoredSettings {
  const v = value as Partial<StoredSettings> | null;
  return (
    typeof v === 'object' &&
    v !== null &&
    typeof v.repetitions === 'number' &&
    typeof v.gapSeconds === 'number' &&
    (v.mode === 'end-now' || v.mode === 'end-at' || v.mode === 'start-at')
  );
}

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
  private readonly planner = inject(PlaylistScrobblePlanner);
  private readonly engine = inject(LastFmScrobbleService);
  private readonly history = inject(HistoryFacade);
  private readonly storage = inject(StorageService);
  private readonly logger = inject(Logger);
  private readonly clock = inject(CLOCK);
  readonly rules = inject(APP_CONFIG).spotify;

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
  /** RN04: the playlist has more items than the app can use. */
  readonly limitWarning = computed(() => {
    const playlist = this.playlistState().value;
    if (!playlist?.truncated) return null;
    return `Esta playlist tem ${playlist.totalItems} itens. Por limite do app, apenas os primeiros ${playlist.itemLimit} foram carregados.`;
  });
  private readonly open$ = new Subject<{ id: string; forceReload: boolean }>();

  // --- Track selection (RN05) -------------------------------------------------------------
  private readonly selectedState = signal<ReadonlySet<number>>(new Set());
  readonly selectedPositions = this.selectedState.asReadonly();
  readonly selectedTracks = computed<readonly PlaylistTrack[]>(() => {
    const selected = this.selectedState();
    return (this.playlistState().value?.tracks ?? []).filter((track) => selected.has(track.position));
  });
  readonly selectionCount = computed(() => this.selectedState().size);
  readonly selectionFull = computed(() => this.selectedState().size >= this.rules.maxTracks);

  // --- Options (RN06) ---------------------------------------------------------------------
  private readonly optionsState = signal<PlaylistScrobbleOptions>(this.loadSettings());
  readonly options = this.optionsState.asReadonly();
  /** Live estimate shown while the user tweaks the options (RN08). */
  readonly estimate = computed(() => this.planner.plan(this.selectedTracks(), this.optionsState(), this.clock()));

  // --- Preview (RN07) & submission (RN10, RN13, RN14) ---------------------------------------
  private readonly itemsState = signal<readonly ScrobbleItem[]>([]);
  private readonly statsState = signal<PlaylistPlanStats | null>(null);
  private readonly issuesState = signal<readonly PlanIssue[]>([]);
  private readonly phaseState = signal<SubmissionPhase>('idle');
  private readonly runIds = signal<ReadonlySet<string>>(new Set());
  private readonly haltReasonState = signal<string | null>(null);
  private readonly summaryState = signal<SubmissionSummary | null>(null);
  private readonly cancel$ = new Subject<void>();
  private submission: Subscription | null = null;

  readonly items = this.itemsState.asReadonly();
  readonly stats = this.statsState.asReadonly();
  readonly issues = this.issuesState.asReadonly();
  readonly phase = this.phaseState.asReadonly();
  readonly haltReason = this.haltReasonState.asReadonly();
  readonly summary = this.summaryState.asReadonly();
  readonly hasPreview = computed(() => this.itemsState().length > 0);
  readonly isSubmitting = computed(() => this.phaseState() === 'submitting');
  readonly progress = computed<SubmissionProgress>(() => computeProgress(this.itemsState(), this.runIds()));
  readonly counts = computed(() => {
    const counts: Record<ScrobbleStatus, number> = { pending: 0, sending: 0, accepted: 0, ignored: 0, failed: 0 };
    for (const item of this.itemsState()) counts[item.status] += 1;
    return { ...counts, total: this.itemsState().length, sendable: counts.pending + counts.failed };
  });
  readonly canSubmit = computed(() => !this.isSubmitting() && this.counts().sendable > 0);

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
    inject(DestroyRef).onDestroy(() => this.submission?.unsubscribe());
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
    this.selectedState.set(new Set());
    this.clearPreview();
  }

  // --- Selection ---------------------------------------------------------------------------

  toggleTrack(position: number): void {
    if (this.isSubmitting()) return;
    const next = new Set(this.selectedState());
    if (next.has(position)) next.delete(position);
    else if (next.size < this.rules.maxTracks) next.add(position);
    this.selectedState.set(next);
    this.clearPreview();
  }

  /** Selects every loaded track, up to the RN03 limit. */
  selectAll(): void {
    if (this.isSubmitting()) return;
    const tracks = this.playlistState().value?.tracks ?? [];
    this.selectedState.set(new Set(tracks.slice(0, this.rules.maxTracks).map((track) => track.position)));
    this.clearPreview();
  }

  clearSelection(): void {
    if (this.isSubmitting()) return;
    this.selectedState.set(new Set());
    this.clearPreview();
  }

  // --- Options -----------------------------------------------------------------------------

  setOptions(changes: Partial<PlaylistScrobbleOptions>): void {
    if (this.isSubmitting()) return;
    this.optionsState.update((options) => ({ ...options, ...changes }));
    const { repetitions, mode, gapSeconds } = this.optionsState();
    this.storage.write<StoredSettings>(SETTINGS_KEY, SETTINGS_VERSION, { repetitions, mode, gapSeconds });
    this.clearPreview();
  }

  // --- Preview -----------------------------------------------------------------------------

  /** RN07: builds the complete list of scrobbles that would be sent. */
  generatePreview(): boolean {
    if (this.isSubmitting()) return false;
    const plan = this.planner.plan(this.selectedTracks(), this.optionsState(), this.clock());
    this.issuesState.set(plan.issues);
    this.resetRun();
    this.itemsState.set(plan.items);
    this.statsState.set(plan.valid ? plan.stats : null);
    return plan.valid;
  }

  removeItem(id: string): void {
    if (this.isSubmitting()) return;
    this.itemsState.update((items) => items.filter((item) => item.id !== id));
  }

  clearPreview(): void {
    if (this.isSubmitting()) return;
    this.itemsState.set([]);
    this.statsState.set(null);
    this.issuesState.set([]);
    this.resetRun();
  }

  // --- Submission --------------------------------------------------------------------------

  /** Sends pending/failed preview items to Last.fm. Resolves when the run ends (or is cancelled). */
  submit(): Promise<SubmissionSummary> {
    if (!this.canSubmit()) return Promise.resolve(EMPTY_SUMMARY);
    const queue = this.itemsState().filter((item) => item.status === 'pending' || item.status === 'failed');

    // RN09 / RN12: the preview may be minutes old; re-check every limit right before sending.
    const blocking = this.engine.validate(queue, this.clock());
    if (blocking.length > 0) {
      this.issuesState.set(blocking);
      return Promise.resolve(EMPTY_SUMMARY);
    }

    this.issuesState.set([]);
    this.runIds.set(new Set(queue.map((item) => item.id)));
    this.haltReasonState.set(null);
    this.summaryState.set(null);
    this.phaseState.set('submitting');
    this.patch(queue.map((item) => ({ id: item.id, status: 'pending', message: null })));

    let cancelled = false;
    return new Promise<SubmissionSummary>((resolve) => {
      this.submission = this.engine
        .submit(queue)
        .pipe(
          takeUntil(this.cancel$.pipe(tap(() => (cancelled = true)))),
          finalize(() => resolve(this.finishRun(cancelled))),
        )
        .subscribe({
          next: (event) => this.apply(event),
          error: (error: unknown) => this.logger.error('Unexpected playlist submission failure', { error: String(error) }),
        });
    });
  }

  /** RN14: stops after the batch in flight; unsent items stay pending. */
  cancel(): void {
    this.cancel$.next();
  }

  private apply(event: SubmissionEvent): void {
    switch (event.type) {
      case 'sending':
        this.patch(event.ids.map((id) => ({ id, status: 'sending' })));
        break;
      case 'retrying':
        this.patch(event.ids.map((id) => ({ id, status: 'sending', message: `Falha temporária, nova tentativa em ${Math.ceil(event.delayMs / 1000)}s…` })));
        break;
      case 'settled':
        this.patch(event.updates);
        break;
      case 'halted':
        this.haltReasonState.set(event.reason);
        break;
    }
  }

  private finishRun(cancelled: boolean): SubmissionSummary {
    this.submission = null;
    const ids = this.runIds();
    this.itemsState.update(settleInterrupted);
    const summary = summarize(this.itemsState(), ids, cancelled, this.haltReasonState());
    this.summaryState.set(summary);
    this.phaseState.set('finished');
    this.logger.info('Playlist submission finished', { ...summary });

    if (summary.accepted + summary.ignored + summary.failed > 0) {
      const runItems = this.itemsState().filter((item) => ids.has(item.id));
      const stats = this.statsState();
      const playlist = this.playlistState().value;
      this.history.record({
        source: 'spotify-playlist',
        label: playlist ? `${playlist.name}${stats ? ` · ${stats.tracks} música(s) × ${stats.repetitions}` : ''}` : null,
        total: runItems.length,
        accepted: summary.accepted,
        ignored: summary.ignored,
        failed: summary.failed,
        notSent: summary.notSent,
        haltReason: summary.haltReason,
        items: runItems.map(toHistoryItem),
      });
    }
    return summary;
  }

  private onPlaylistLoaded(playlist: PlaylistDetails): void {
    const previous = this.playlistState().value;
    this.playlistState.set({ value: playlist, loading: false, error: null, errorCode: null });
    // Keep the user's manual selection when the same playlist is merely reloaded.
    if (previous?.id === playlist.id && previous.snapshotId === playlist.snapshotId && this.selectedState().size > 0) return;
    this.selectedState.set(new Set(playlist.tracks.slice(0, this.rules.maxTracks).map((track) => track.position)));
    this.clearPreview();
  }

  private patch(updates: readonly ItemUpdate[]): void {
    this.itemsState.update((items) => applyUpdates(items, updates));
  }

  private resetRun(): void {
    this.runIds.set(new Set());
    this.haltReasonState.set(null);
    this.summaryState.set(null);
    this.phaseState.set('idle');
  }

  private loadSettings(): PlaylistScrobbleOptions {
    const stored = this.storage.read(SETTINGS_KEY, SETTINGS_VERSION, isStoredSettings);
    return {
      repetitions: stored ? Math.min(Math.max(1, stored.repetitions), this.rules.maxRepetitions) : 1,
      mode: stored?.mode ?? 'end-now',
      gapSeconds: stored ? Math.max(0, stored.gapSeconds) : 0,
      // The anchor is deliberately not persisted (a stale date would be outside Last.fm's window).
      anchor: floorToMinutes(new Date(this.clock().getTime() - 60 * 60 * 1000), 5),
    };
  }
}
