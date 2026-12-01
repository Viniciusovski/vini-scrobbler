import { Injectable, inject } from '@angular/core';
import { APP_CONFIG } from '@core/config/app-config';
import { toAppError, type AppError } from '@core/errors/app-error';
import { Logger } from '@core/logging/logger.service';
import { chunk } from '@shared/utils/array.utils';
import { toUnixSeconds } from '@shared/utils/time.utils';
import { type Observable, catchError, concat, concatMap, defer, from, map, of, switchMap, takeWhile, timer } from 'rxjs';
import { IGNORED_DAILY_LIMIT, toPayload, type PlanIssue, type ScrobbleBatchResult, type ScrobbleItem } from '../domain/scrobble.models';
import { ScrobbleRepository } from '../domain/scrobble.repository';
import type { ItemUpdate, SubmissionEvent } from '../domain/submission.models';

const DAY_SECONDS = 86_400;
/** Last.fm rejects timestamps ahead of its clock; allow the same skew as the BFF. */
const FUTURE_TOLERANCE_SECONDS = 5 * 60;

/**
 * Submission engine shared by every scrobbling use case (manual scrobbler, Spotify playlists).
 *
 * Responsibilities on the client side of the BFF:
 *  - pre-flight validation against Last.fm limits (RN09 / RN12);
 *  - a sequential queue of ≤ 50-item batches, paced to respect the API rate guidance (RN10);
 *  - automatic retries with backoff for temporary failures, honouring Retry-After (RN11);
 *  - halting on failures that would repeat for every remaining batch;
 *  - structured logging of failures.
 * Request signing, the API key/secret and Last.fm's own rate limiter live in the BFF, because
 * the shared secret must never reach the browser.
 *
 * The service is stateless: `submit` returns a cold stream of events, cancelled by unsubscribing.
 */
@Injectable({ providedIn: 'root' })
export class LastFmScrobbleService {
  private readonly repository = inject(ScrobbleRepository);
  private readonly logger = inject(Logger);
  private readonly rules = inject(APP_CONFIG).scrobble;

  /** Hard checks that must pass right before sending (the preview may have been built a while ago). */
  validate(items: readonly ScrobbleItem[], now: Date): PlanIssue[] {
    const issues: PlanIssue[] = [];
    const nowUnix = toUnixSeconds(now);
    const oldestAllowed = nowUnix - this.rules.maxPastDays * DAY_SECONDS;

    if (items.some((item) => item.timestamp > nowUnix + FUTURE_TOLERANCE_SECONDS)) {
      issues.push({ severity: 'error', code: 'future', message: 'Há scrobbles com horário no futuro. Gere a prévia novamente.' });
    }
    if (items.some((item) => item.timestamp < oldestAllowed)) {
      issues.push({
        severity: 'error',
        code: 'too-old',
        message: `Há scrobbles com mais de ${this.rules.maxPastDays} dias; o Last.fm os ignoraria. Gere a prévia novamente.`,
      });
    }
    if (items.length > this.rules.dailyScrobbleLimit) {
      issues.push({
        severity: 'error',
        code: 'daily-limit',
        message: `O Last.fm aceita cerca de ${this.rules.dailyScrobbleLimit} scrobbles por dia; reduza para no máximo ${this.rules.dailyScrobbleLimit}.`,
      });
    }
    return issues;
  }

  submit(items: readonly ScrobbleItem[]): Observable<SubmissionEvent> {
    const batches = chunk(items, this.rules.maxBatchSize);
    this.logger.info('Scrobble submission started', { items: items.length, batches: batches.length });

    return from(batches).pipe(
      concatMap((batch, index) => (index === 0 ? of(batch) : timer(this.rules.delayBetweenBatchesMs).pipe(map(() => batch)))),
      concatMap((batch, index) =>
        concat(
          of<SubmissionEvent>({ type: 'sending', ids: batch.map((item) => item.id), batch: index + 1, batches: batches.length }),
          this.sendBatch(batch, 0),
        ),
      ),
      // Stop pulling further batches once the run is halted (the halt event itself is emitted).
      takeWhile((event) => event.type !== 'halted', true),
    );
  }

  private sendBatch(batch: readonly ScrobbleItem[], attempt: number): Observable<SubmissionEvent> {
    const ids = batch.map((item) => item.id);
    return defer(() => this.repository.submitBatch(batch.map(toPayload))).pipe(
      concatMap((result) => this.onResult(batch, result)),
      catchError((error: unknown) => {
        const appError = toAppError(error);
        this.logger.warn('Scrobble batch failed', {
          size: batch.length,
          attempt,
          kind: appError.kind,
          status: appError.status,
          lastfmCode: appError.lastfmCode,
        });

        const failed: SubmissionEvent = { type: 'settled', updates: ids.map((id) => ({ id, status: 'failed', message: appError.message })) };
        if (this.isFatal(appError)) return of(failed, { type: 'halted', reason: appError.message } as const);
        if (!appError.retryable || attempt >= this.rules.batchRetries) return of(failed);

        const delayMs = this.retryDelay(appError, attempt);
        return concat(
          of<SubmissionEvent>({ type: 'retrying', ids, attempt: attempt + 1, delayMs, reason: appError.message }),
          timer(delayMs).pipe(switchMap(() => this.sendBatch(batch, attempt + 1))),
        );
      }),
    );
  }

  private onResult(batch: readonly ScrobbleItem[], result: ScrobbleBatchResult): Observable<SubmissionEvent> {
    const updates = batch.map((item, index): ItemUpdate => {
      const r = result.results[index];
      if (!r) return { id: item.id, status: 'failed', message: 'Sem resposta do Last.fm para este item' };
      return {
        id: item.id,
        status: r.accepted ? 'accepted' : 'ignored',
        message: r.accepted ? (r.corrected ? `Corrigido pelo Last.fm: ${r.artist} — ${r.track}` : null) : r.ignoredMessage,
        corrected: r.corrected,
      };
    });
    const settled: SubmissionEvent = { type: 'settled', updates };
    if (result.results.some((r) => r.ignoredCode === IGNORED_DAILY_LIMIT)) {
      this.logger.warn('Last.fm daily scrobble limit reached', { accepted: result.accepted, ignored: result.ignored });
      return of(settled, { type: 'halted', reason: 'Limite diário de scrobbles do Last.fm atingido. Os itens restantes ficaram pendentes.' } as const);
    }
    return of(settled);
  }

  /** Without a Last.fm session (or with a broken API key) every next batch would fail the same way. */
  private isFatal(error: AppError): boolean {
    return (error.kind === 'unauthorized' && !error.isSpotify) || (error.kind === 'server' && error.status === 500);
  }

  private retryDelay(error: AppError, attempt: number): number {
    const retryAfter = error.retryAfterSeconds;
    const base = retryAfter !== null && retryAfter > 0 ? retryAfter * 1000 : this.rules.batchRetryBaseDelayMs * 2 ** attempt;
    return Math.min(base, this.rules.batchRetryMaxDelayMs);
  }
}
