import { Injectable, inject } from '@angular/core';
import { ID_GENERATOR } from '@core/browser/browser.tokens';
import { APP_CONFIG } from '@core/config/app-config';
import { fromUnixSeconds, toUnixSeconds } from '@shared/utils/time.utils';
import type { PlanIssue, ScrobbleItem, ScrobblePlan, ScrobblePlanRequest } from './scrobble.models';

/** Last.fm only counts tracks longer than 30 seconds (scrobbling rules). */
export const MIN_TRACK_SECONDS = 31;

const DAY_SECONDS = 86_400;

const formatter = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const fmt = (unix: number): string => formatter.format(fromUnixSeconds(unix));

/**
 * Pure domain service: turns "N plays of a track starting at X" into concrete,
 * non-overlapping timestamps and reports every rule the plan would break.
 * No HTTP, no state — trivially unit-testable.
 */
@Injectable({ providedIn: 'root' })
export class ScrobblePlanner {
  private readonly rules = inject(APP_CONFIG).scrobble;
  private readonly newId = inject(ID_GENERATOR);

  plan(request: ScrobblePlanRequest, now: Date, queue: readonly ScrobbleItem[] = []): ScrobblePlan {
    const issues: PlanIssue[] = [];
    const quantity = Math.trunc(request.quantity);
    const duration = Math.max(MIN_TRACK_SECONDS, Math.trunc(request.durationSeconds));
    const step = duration + Math.max(0, Math.trunc(request.gapSeconds));

    if (quantity < 1 || quantity > this.rules.maxQuantityPerTrack) {
      issues.push({ severity: 'error', code: 'quantity', message: `A quantidade deve estar entre 1 e ${this.rules.maxQuantityPerTrack}.` });
      return { items: [], issues, valid: false };
    }
    if (queue.length + quantity > this.rules.maxQueueSize) {
      issues.push({ severity: 'error', code: 'queue-full', message: `A fila suporta até ${this.rules.maxQueueSize} scrobbles (há ${queue.length}).` });
      return { items: [], issues, valid: false };
    }

    const anchor = toUnixSeconds(request.anchor);
    const first = request.mode === 'forward' ? anchor : anchor - quantity * step;
    const timestamps = Array.from({ length: quantity }, (_, i) => first + i * step);
    const last = timestamps[timestamps.length - 1] ?? first;
    const nowUnix = toUnixSeconds(now);

    if (last > nowUnix) {
      issues.push({
        severity: 'error',
        code: 'future',
        message:
          `O último scrobble ficaria em ${fmt(last)}, no futuro. ` +
          (request.mode === 'forward'
            ? 'Escolha um horário inicial anterior, reduza a quantidade ou use "Terminando em".'
            : 'Escolha um horário final anterior.'),
      });
    }

    if (first < nowUnix - this.rules.maxPastDays * DAY_SECONDS) {
      issues.push({
        severity: 'warning',
        code: 'too-old',
        message: `Scrobbles com mais de ${this.rules.maxPastDays} dias podem ser ignorados pelo Last.fm ("timestamp too old").`,
      });
    }

    const recent = queue.filter((item) => item.timestamp > nowUnix - DAY_SECONDS).length + timestamps.filter((t) => t > nowUnix - DAY_SECONDS).length;
    if (recent > this.rules.dailyScrobbleLimit) {
      issues.push({
        severity: 'warning',
        code: 'daily-limit',
        message: `O Last.fm limita ~${this.rules.dailyScrobbleLimit} scrobbles por dia; os excedentes serão ignorados.`,
      });
    }

    const existing = new Set(queue.map((item) => item.timestamp));
    if (timestamps.some((t) => existing.has(t))) {
      issues.push({
        severity: 'warning',
        code: 'duplicate-timestamp',
        message: 'Há scrobbles com o mesmo horário de itens já na fila; o Last.fm pode tratá-los como duplicados.',
      });
    } else if (queue.some((item) => item.timestamp < last + step && item.timestamp + item.durationSeconds > first)) {
      issues.push({ severity: 'warning', code: 'overlap', message: 'O intervalo se sobrepõe a scrobbles já presentes na fila.' });
    }

    const valid = !issues.some((issue) => issue.severity === 'error');
    const items: ScrobbleItem[] = valid
      ? timestamps.map((timestamp) => ({
          id: this.newId(),
          artist: request.artist.trim(),
          track: request.track.trim(),
          album: request.album?.trim() || null,
          albumArtist: request.albumArtist?.trim() || null,
          timestamp,
          durationSeconds: duration,
          status: 'pending',
          message: null,
          corrected: false,
        }))
      : [];

    return { items, issues, valid };
  }
}
