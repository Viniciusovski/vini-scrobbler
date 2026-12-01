import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { CLOCK } from '@core/browser/browser.tokens';
import { Logger } from '@core/logging/logger.service';
import { HistoryFacade } from '@features/history/application/history.facade';
import { Subject, type Subscription, finalize, takeUntil, tap } from 'rxjs';
import { ScrobblePlanner } from '../domain/scrobble-planner';
import type { PlanIssue, ScrobbleItem, ScrobblePlan, ScrobblePlanRequest, ScrobbleStatus } from '../domain/scrobble.models';
import {
  EMPTY_SUMMARY,
  SENDABLE_STATUSES,
  applyUpdates,
  computeProgress,
  settleInterrupted,
  summarize,
  toHistoryItem,
  type SubmissionEvent,
  type SubmissionPhase,
  type SubmissionProgress,
  type SubmissionSummary,
} from '../domain/submission.models';
import { LastFmScrobbleService } from './lastfm-scrobble.service';

export type { SubmissionPhase, SubmissionProgress, SubmissionSummary } from '../domain/submission.models';

/**
 * Facade for the manual scrobbling use case: owns the preview queue and the batch submission.
 * Components only read signals and call intent methods (generate, remove, submit, cancel).
 * Sending itself is delegated to the shared LastFmScrobbleService.
 */
@Injectable({ providedIn: 'root' })
export class ScrobblerFacade {
  private readonly planner = inject(ScrobblePlanner);
  private readonly engine = inject(LastFmScrobbleService);
  private readonly history = inject(HistoryFacade);
  private readonly logger = inject(Logger);
  private readonly clock = inject(CLOCK);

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
  readonly progress = computed<SubmissionProgress>(() => computeProgress(this.itemsState(), this.runIds()));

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
    if (!this.canSubmit()) return Promise.resolve(EMPTY_SUMMARY);

    const queue = this.itemsState().filter((item) => SENDABLE_STATUSES.has(item.status));
    this.runIds.set(new Set(queue.map((item) => item.id)));
    this.haltReasonState.set(null);
    this.phaseState.set('submitting');
    this.patch(queue.map((item) => ({ id: item.id, status: 'pending', message: null })));

    let cancelled = false;
    return new Promise<SubmissionSummary>((resolve) => {
      this.subscription = this.engine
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
    this.subscription = null;
    const ids = this.runIds();
    this.itemsState.update(settleInterrupted);

    const runItems = this.itemsState().filter((item) => ids.has(item.id));
    const summary = summarize(this.itemsState(), ids, cancelled, this.haltReasonState());
    this.phaseState.set('finished');
    this.logger.info('Scrobble submission finished', { ...summary });

    if (summary.accepted + summary.ignored + summary.failed > 0) {
      this.history.record({
        source: 'manual',
        label: null,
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

  private patch(updates: Parameters<typeof applyUpdates>[1]): void {
    this.itemsState.update((items) => applyUpdates(items, updates));
  }

  private resetRun(): void {
    this.runIds.set(new Set());
    this.haltReasonState.set(null);
    this.phaseState.set('idle');
  }
}
