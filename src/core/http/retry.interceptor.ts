import { HttpErrorResponse, type HttpInterceptorFn, type HttpRequest } from '@angular/common/http';
import { inject } from '@angular/core';
import { APP_CONFIG, type HttpRetryRules } from '@core/config/app-config';
import { Logger } from '@core/logging/logger.service';
import { retry, throwError, timer } from 'rxjs';
import { RETRY_POLICY } from './http-context';

const RETRYABLE_STATUSES: ReadonlySet<number> = new Set([0, 429, 502, 503, 504]);
const IDEMPOTENT_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS', 'PUT', 'DELETE']);

export function shouldRetry(req: HttpRequest<unknown>, error: unknown): boolean {
  if (!(error instanceof HttpErrorResponse) || !RETRYABLE_STATUSES.has(error.status)) return false;
  const policy = req.context.get(RETRY_POLICY);
  if (!policy.enabled) return false;
  if (IDEMPOTENT_METHODS.has(req.method)) return true;
  // POST: only when the BFF explicitly says nothing was processed.
  const body = error.error as { error?: { retryable?: boolean } } | null;
  return policy.allowNonIdempotent && body?.error?.retryable === true;
}

/** Exponential backoff with full jitter; honours `Retry-After` when the server sends one. */
export function computeDelay(error: unknown, attempt: number, rules: HttpRetryRules, random: () => number = Math.random): number {
  const retryAfter = error instanceof HttpErrorResponse ? Number(error.headers.get('Retry-After')) : NaN;
  if (Number.isFinite(retryAfter) && retryAfter > 0) return Math.min(retryAfter * 1000, rules.maxDelayMs);
  const exponential = rules.baseDelayMs * 2 ** (attempt - 1);
  return Math.min(Math.round(exponential / 2 + random() * (exponential / 2)), rules.maxDelayMs);
}

export const retryInterceptor: HttpInterceptorFn = (req, next) => {
  const { http: rules } = inject(APP_CONFIG);
  const logger = inject(Logger);
  const policy = req.context.get(RETRY_POLICY);

  return next(req).pipe(
    retry({
      count: policy.maxRetries ?? rules.maxRetries,
      delay: (error: unknown, attempt: number) => {
        if (!shouldRetry(req, error)) return throwError(() => error);
        const delayMs = computeDelay(error, attempt, rules);
        logger.info('Retrying HTTP request', { method: req.method, url: req.url.split('?')[0], attempt, delayMs });
        return timer(delayMs);
      },
    }),
  );
};
