import { DestroyRef, computed, inject, signal } from '@angular/core';
import { CLOCK } from '@core/browser/browser.tokens';
import { APP_CONFIG } from '@core/config/app-config';
import { Logger } from '@core/logging/logger.service';
import { StorageService } from '@core/storage/storage.service';
import { HistoryFacade } from '@features/history/application/history.facade';
import type { HistorySource } from '@features/history/domain/history.models';
import { floorToMinutes } from '@shared/utils/time.utils';
import { Subject, type Subscription, finalize, takeUntil, tap } from 'rxjs';
import type { PlanIssue, ScrobbleItem, ScrobbleStatus } from '../domain/scrobble.models';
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
} from '../domain/submission.models';
import { TrackListPlanner, type TrackListPlanStats } from '../domain/track-list-planner';
import type { PlannableTrack, TimingMode, TrackListOptions } from '../domain/track-list.models';
import { LastFmScrobbleService } from './lastfm-scrobble.service';

const SETTINGS_VERSION = 1;

/** User preferences remembered between visits (never anything sensitive). */
interface StoredSettings {
  readonly repetitions: number;
  readonly mode: TimingMode;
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

export interface TrackListSessionConfig {
  /** localStorage key for the remembered options (repetitions, timing mode, gap). */
  readonly settingsKey: string;
  readonly historySource: HistorySource;
  /** History label of a finished run, e.g. "Playlist · 10 música(s) × 5". */
  readonly historyLabel: (stats: TrackListPlanStats | null) => string | null;
}

/**
 * State and behaviour shared by every "scrobble a list of tracks" use case (Spotify playlists,
 * albums): track selection, repetition/timing options, the full preview and the paced
 * submission with progress, cancellation and history.
 *
 * Must be created in an injection context (e.g. as a field of an injectable facade).
 */
export class TrackListSession<T extends PlannableTrack> {
  private readonly planner = inject(TrackListPlanner);
  private readonly engine = inject(LastFmScrobbleService);
  private readonly history = inject(HistoryFacade);
  private readonly storage = inject(StorageService);
  private readonly logger = inject(Logger);
  private readonly clock = inject(CLOCK);
  readonly maxRepetitions = inject(APP_CONFIG).scrobble.maxRepetitions;

  // --- Tracks & selection --------------------------------------------------------------------
  private readonly tracksState = signal<readonly T[]>([]);
  private readonly selectedState = signal<ReadonlySet<number>>(new Set());
  readonly tracks = this.tracksState.asReadonly();
  readonly selectedPositions = this.selectedState.asReadonly();
  readonly selectedTracks = computed<readonly T[]>(() => {
    const selected = this.selectedState();
    return this.tracksState().filter((track) => selected.has(track.position));
  });
  readonly selectionCount = computed(() => this.selectedState().size);

  // --- Options --------------------------------------------------------------------------------
  // Filled in the constructor: field initializers run before `config` is assigned.
  private readonly optionsState = signal<TrackListOptions>({ repetitions: 1, mode: 'end-now', anchor: null, gapSeconds: 0 });
  readonly options = this.optionsState.asReadonly();
  /** Live estimate shown while the user tweaks the options. */
  readonly estimate = computed(() => this.planner.plan(this.selectedTracks(), this.optionsState(), this.clock()));

  // --- Preview & submission -------------------------------------------------------------------
  private readonly itemsState = signal<readonly ScrobbleItem[]>([]);
  private readonly statsState = signal<TrackListPlanStats | null>(null);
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

  constructor(private readonly config: TrackListSessionConfig) {
    this.optionsState.set(this.loadSettings());
    inject(DestroyRef).onDestroy(() => this.submission?.unsubscribe());
  }

  /** Replaces the list (selecting every track) unless `keepSelection` and the user picked some. */
  setTracks(tracks: readonly T[], keepSelection = false): void {
    if (this.isSubmitting()) return;
    this.tracksState.set(tracks);
    if (keepSelection && this.selectedState().size > 0) return;
    this.selectedState.set(new Set(tracks.map((track) => track.position)));
    this.clearPreview();
  }

  reset(): void {
    if (this.isSubmitting()) return;
    this.tracksState.set([]);
    this.selectedState.set(new Set());
    this.clearPreview();
  }

  toggleTrack(position: number): void {
    if (this.isSubmitting()) return;
    const next = new Set(this.selectedState());
    if (next.has(position)) next.delete(position);
    else next.add(position);
    this.selectedState.set(next);
    this.clearPreview();
  }

  selectAll(): void {
    if (this.isSubmitting()) return;
    this.selectedState.set(new Set(this.tracksState().map((track) => track.position)));
    this.clearPreview();
  }

  clearSelection(): void {
    if (this.isSubmitting()) return;
    this.selectedState.set(new Set());
    this.clearPreview();
  }

  setOptions(changes: Partial<TrackListOptions>): void {
    if (this.isSubmitting()) return;
    this.optionsState.update((options) => ({ ...options, ...changes }));
    const { repetitions, mode, gapSeconds } = this.optionsState();
    this.storage.write<StoredSettings>(this.config.settingsKey, SETTINGS_VERSION, { repetitions, mode, gapSeconds });
    this.clearPreview();
  }

  /** Back to the default start time (times are never kept between visits of a page). */
  resetAnchor(): void {
    if (this.isSubmitting()) return;
    this.optionsState.update((options) => ({ ...options, anchor: this.defaultAnchor() }));
  }

  /** Builds the complete list of scrobbles that would be sent. */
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

  /** Sends pending/failed preview items to Last.fm. Resolves when the run ends (or is cancelled). */
  submit(): Promise<SubmissionSummary> {
    if (!this.canSubmit()) return Promise.resolve(EMPTY_SUMMARY);
    const queue = this.itemsState().filter((item) => item.status === 'pending' || item.status === 'failed');

    // The preview may be minutes old: re-check every Last.fm limit right before sending.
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
          error: (error: unknown) => this.logger.error('Unexpected submission failure', { error: String(error) }),
        });
    });
  }

  /** Stops after the batch in flight; unsent items stay pending. */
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
    this.logger.info('Track list submission finished', { source: this.config.historySource, ...summary });

    if (summary.accepted + summary.ignored + summary.failed > 0) {
      const runItems = this.itemsState().filter((item) => ids.has(item.id));
      this.history.record({
        source: this.config.historySource,
        label: this.config.historyLabel(this.statsState()),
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

  private patch(updates: readonly ItemUpdate[]): void {
    this.itemsState.update((items) => applyUpdates(items, updates));
  }

  private resetRun(): void {
    this.runIds.set(new Set());
    this.haltReasonState.set(null);
    this.summaryState.set(null);
    this.phaseState.set('idle');
  }

  private loadSettings(): TrackListOptions {
    const stored = this.storage.read(this.config.settingsKey, SETTINGS_VERSION, isStoredSettings);
    return {
      repetitions: stored ? Math.min(Math.max(1, stored.repetitions), this.maxRepetitions) : 1,
      mode: stored?.mode ?? 'end-now',
      gapSeconds: stored ? Math.max(0, stored.gapSeconds) : 0,
      // The anchor is deliberately not persisted (a stale date would be outside Last.fm's window).
      anchor: this.defaultAnchor(),
    };
  }

  /** One hour ago, rounded down to 5 minutes. */
  private defaultAnchor(): Date {
    return floorToMinutes(new Date(this.clock().getTime() - 60 * 60 * 1000), 5);
  }
}
