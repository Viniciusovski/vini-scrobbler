import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { CLOCK } from '@core/browser/browser.tokens';
import { APP_CONFIG } from '@core/config/app-config';
import { toAppError } from '@core/errors/app-error';
import { Logger } from '@core/logging/logger.service';
import { HistoryFacade } from '@features/history/application/history.facade';
import type { HistoryItem } from '@features/history/domain/history.models';
import { chunk } from '@shared/utils/array.utils';
import { EMPTY, Subject, Subscription, catchError, concatMap, defer, finalize, from, map, of, takeUntil, tap, throwError, timer } from 'rxjs';
import { ScrobblePlanner } from '../domain/scrobble-planner';
import {
  IGNORED_DAILY_LIMIT,
  toPayload,
  type PlanIssue,
  type ScrobbleBatchResult,
  type ScrobbleItem,
  type ScrobblePlan,
  type ScrobblePlanRequest,
  type ScrobbleStatus,
} from '../domain/scrobble.models';
import { ScrobbleRepository } from '../domain/scrobble.repository';

export type SubmissionPhase = 'idle' | 'submitting' | 'finished';

export interface SubmissionProgress {
  readonly total: number;
  readonly processed: number;
  readonly accepted: number;
  readonly ignored: number;
  readonly failed: number;
  readonly percent: number;
}

export interface SubmissionSummary {
  readonly accepted: number;
  readonly ignored: number;
  readonly failed: number;
  readonly notSent: number;
  readonly cancelled: boolean;
  readonly haltReason: string | null;
}

const SENDABLE: ReadonlySet<ScrobbleStatus> = new Set(['pending', 'failed']);

/** Stops the run without failing the items that were not attempted. */
class HaltSubmission extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}

/**
 * Facade for the scrobbling use case: owns the preview queue and the batch submission.
 * Components only read signals and call intent methods (generate, remove, submit, cancel).
 */
@Injectable({ providedIn: 'root' })
export class ScrobblerFacade {
  private readonly planner = inject(ScrobblePlanner);
  private readonly repository = inject(ScrobbleRepository);
  private readonly history = inject(HistoryFacade);
  private readonly logger = inject(Logger);
  private readonly clock = inject(CLOCK);
  private readonly rules = inject(APP_CONFIG).scrobble;

  private readonly itemsState = signal<readonly ScrobbleItem[]>([]);
  private readonly phaseState = signal<SubmissionPhase>('idle');
  private readonly issuesState = signal<readonly PlanIssue[]>([]);
  private readonly runIds = signal<ReadonlySet<string>>(new Set());
  private readonly haltReasonState = signal<string | null>(null);

  private readonly cancel$ = new Subject<void>();
  private subscription: Subscription | null = null;

  /** Queue sorted chronologically. */
  readonly items = this.itemsState.asReadonly();
  readonly phase = this.phaseState.asReadonly();
  readonly lastIssues = this.issuesState.asReadonly();
  readonly haltReason = this.haltReasonState.asReadonly();
  readonly isSubmitting = computed(() => this.phaseState() === 'submitting');

  readonly counts = computed(() => {
    const counts: Record<ScrobbleStatus, number> = { pending: 0, sending: 0, accepted: 0, ignored: 0, failed: 0 };
    for (const item of this.itemsState()) counts[item.status] += 1;
    return { ...counts, total: this.itemsState().length, sendable: counts.pending + counts.failed };
  });

  readonly canSubmit = computed(() => !this.isSubmitting() && this.counts().sendable > 0);
  readonly hasCompleted = computed(() => this.counts().accepted + this.counts().ignored > 0);

  /** Progress of the current (or last) run only. */
  readonly progress = computed<SubmissionProgress>(() => {
    const ids = this.runIds();
    let accepted = 0;
    let ignored = 0;
    let failed = 0;
    for (const item of this.itemsState()) {
      if (!ids.has(item.id)) continue;
      if (item.status === 'accepted') accepted++;
      else if (item.status === 'ignored') ignored++;
      else if (item.status === 'failed') failed++;
    }
    const processed = accepted + ignored + failed;
    const total = ids.size;
    return { total, processed, accepted, ignored, failed, percent: total === 0 ? 0 : Math.round((processed / total) * 100) };
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => this.subscription?.unsubscribe());
  }

  /** "Adicionar Scrobbles": plans the timestamps and appends them to the preview. */
  addToQueue(request: ScrobblePlanRequest): ScrobblePlan {
    const plan = this.planner.plan(request, this.clock(), this.itemsState());
    this.issuesState.set(plan.issues);
    if (plan.valid) {
      this.itemsState.update((items) => [...items, ...plan.items].sort((a, b) => a.timestamp - b.timestamp));
      if (this.phaseState() === 'finished') this.phaseState.set('idle');
    }
    return plan;
  }

  remove(id: string): void {
    if (this.isSubmitting()) return;
    this.itemsState.update((items) => items.filter((item) => item.id !== id));
  }

  clearQueue(): void {
    if (this.isSubmitting()) return;
    this.itemsState.set([]);
    this.issuesState.set([]);
    this.resetRun();
  }

  clearCompleted(): void {
    if (this.isSubmitting()) return;
    this.itemsState.update((items) => items.filter((item) => item.status !== 'accepted' && item.status !== 'ignored'));
    this.resetRun();
  }

  dismissIssues(): void {
    this.issuesState.set([]);
  }

  /** Sends every pending/failed item in sequential batches. Resolves when the run ends. */
  submit(): Promise<SubmissionSummary> {
    if (!this.canSubmit()) return Promise.resolve({ accepted: 0, ignored: 0, failed: 0, notSent: 0, cancelled: false, haltReason: null });

    const queue = this.itemsState().filter((item) => SENDABLE.has(item.status));
    const batches = chunk(queue, this.rules.maxBatchSize);
    this.runIds.set(new Set(queue.map((item) => item.id)));
    this.haltReasonState.set(null);
    this.phaseState.set('submitting');
    this.patch(queue.map((item) => item.id), { status: 'pending', message: null });
    this.logger.info('Scrobble submission started', { items: queue.length, batches: batches.length });

    let cancelled = false;
    return new Promise<SubmissionSummary>((resolve) => {
      this.subscription = from(batches)
        .pipe(
          concatMap((batch, index) => (index === 0 ? of(batch) : timer(this.rules.delayBetweenBatchesMs).pipe(map(() => batch)))),
          concatMap((batch) => this.sendBatch(batch)),
          takeUntil(this.cancel$.pipe(tap(() => (cancelled = true)))),
          catchError((error: unknown) => {
            if (error instanceof HaltSubmission) {
              this.haltReasonState.set(error.reason);
              return EMPTY;
            }
            return throwError(() => error);
          }),
          finalize(() => resolve(this.finishRun(cancelled))),
        )
        .subscribe({ error: (error: unknown) => this.logger.error('Unexpected submission failure', { error: String(error) }) });
    });
  }

  cancel(): void {
    this.cancel$.next();
  }

  private sendBatch(batch: readonly ScrobbleItem[]) {
    const ids = batch.map((item) => item.id);
    return defer(() => {
      this.patch(ids, { status: 'sending' });
      return this.repository.submitBatch(batch.map(toPayload));
    }).pipe(
      tap((result) => this.applyResult(batch, result)),
      concatMap((result) =>
        result.results.some((r) => r.ignoredCode === IGNORED_DAILY_LIMIT)
          ? throwError(() => new HaltSubmission('Limite diário de scrobbles do Last.fm atingido. Os itens restantes ficaram pendentes.'))
          : of(result),
      ),
      catchError((error: unknown) => {
        if (error instanceof HaltSubmission) return throwError(() => error);
        const appError = toAppError(error);
        this.patch(ids, { status: 'failed', message: appError.message });
        this.logger.warn('Scrobble batch failed', { size: batch.length, kind: appError.kind, lastfmCode: appError.lastfmCode });
        // Without a session (or with a broken API key) every next batch would fail the same way.
        if (appError.kind === 'unauthorized' || (appError.kind === 'server' && appError.status === 500)) {
          return throwError(() => new HaltSubmission(appError.message));
        }
        return of(null);
      }),
    );
  }

  private applyResult(batch: readonly ScrobbleItem[], result: ScrobbleBatchResult): void {
    const byId = new Map<string, Partial<ScrobbleItem>>();
    batch.forEach((item, index) => {
      const r = result.results[index];
      if (!r) {
        byId.set(item.id, { status: 'failed', message: 'Sem resposta do Last.fm para este item' });
        return;
      }
      byId.set(item.id, {
        status: r.accepted ? 'accepted' : 'ignored',
        message: r.accepted ? (r.corrected ? `Corrigido pelo Last.fm: ${r.artist} — ${r.track}` : null) : r.ignoredMessage,
        corrected: r.corrected,
      });
    });
    this.itemsState.update((items) => items.map((item) => (byId.has(item.id) ? { ...item, ...byId.get(item.id) } : item)));
  }

  private finishRun(cancelled: boolean): SubmissionSummary {
    this.subscription = null;
    const ids = this.runIds();
    // Anything still "sending" was interrupted before an answer arrived.
    this.itemsState.update((items) => items.map((item) => (item.status === 'sending' ? { ...item, status: 'pending', message: 'Envio interrompido — confira no Last.fm antes de reenviar' } : item)));

    const runItems = this.itemsState().filter((item) => ids.has(item.id));
    const progress = this.progress();
    const summary: SubmissionSummary = {
      accepted: progress.accepted,
      ignored: progress.ignored,
      failed: progress.failed,
      notSent: runItems.filter((item) => item.status === 'pending').length,
      cancelled,
      haltReason: cancelled ? 'Envio cancelado pelo usuário.' : this.haltReasonState(),
    };
    this.phaseState.set('finished');
    this.logger.info('Scrobble submission finished', { ...summary });

    if (summary.accepted + summary.ignored + summary.failed > 0) {
      this.history.record({
        total: runItems.length,
        accepted: summary.accepted,
        ignored: summary.ignored,
        failed: summary.failed,
        notSent: summary.notSent,
        haltReason: summary.haltReason,
        items: runItems.map(
          (item): HistoryItem => ({
            artist: item.artist,
            track: item.track,
            album: item.album,
            timestamp: item.timestamp,
            status: item.status === 'sending' ? 'pending' : item.status,
            message: item.message,
          }),
        ),
      });
    }
    return summary;
  }

  private patch(ids: readonly string[], changes: Partial<Pick<ScrobbleItem, 'status' | 'message'>>): void {
    const set = new Set(ids);
    this.itemsState.update((items) => items.map((item) => (set.has(item.id) ? { ...item, ...changes } : item)));
  }

  private resetRun(): void {
    this.runIds.set(new Set());
    this.haltReasonState.set(null);
    this.phaseState.set('idle');
  }
}

