import { HttpContext, HttpContextToken } from '@angular/common/http';

export interface RetryPolicy {
  /** `false` disables retries for the request. */
  readonly enabled: boolean;
  /**
   * Non-idempotent requests (POST) are only retried when the server marks the failure
   * as safe (`retryable: true`, e.g. Last.fm error 29 / 11 / 16 → nothing was processed).
   */
  readonly allowNonIdempotent: boolean;
  readonly maxRetries?: number;
}

export const RETRY_POLICY = new HttpContextToken<RetryPolicy>(() => ({ enabled: true, allowNonIdempotent: false }));

/** Set on calls where a 401 is an expected answer (e.g. "who am I?") rather than an expired session. */
export const SKIP_SESSION_EXPIRED = new HttpContextToken<boolean>(() => false);

export function withRetryPolicy(policy: RetryPolicy, context = new HttpContext()): HttpContext {
  return context.set(RETRY_POLICY, policy);
}
