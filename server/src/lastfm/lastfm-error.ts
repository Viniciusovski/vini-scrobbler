/**
 * Last.fm error codes (https://www.last.fm/api/errorcodes) and how the BFF reacts to each one.
 */
export const LastFmErrorCode = {
  InvalidService: 2,
  InvalidMethod: 3,
  AuthenticationFailed: 4,
  InvalidFormat: 5,
  InvalidParameters: 6,
  InvalidResource: 7,
  OperationFailed: 8,
  InvalidSessionKey: 9,
  InvalidApiKey: 10,
  ServiceOffline: 11,
  InvalidMethodSignature: 13,
  UnauthorizedToken: 14,
  TokenExpired: 15,
  TemporaryError: 16,
  SuspendedApiKey: 26,
  RateLimitExceeded: 29,
  /** Since 2026 most read methods require the API key owner to have Last.fm Pro. */
  ProRequired: 33,
} as const;

export type LastFmErrorKind = 'auth' | 'validation' | 'rate-limit' | 'unavailable' | 'configuration' | 'not-found' | 'upstream' | 'pro-required';

interface ErrorPolicy {
  readonly kind: LastFmErrorKind;
  readonly httpStatus: number;
  /** Safe to retry: Last.fm guarantees nothing was processed. */
  readonly retryable: boolean;
}

const POLICIES: Readonly<Record<number, ErrorPolicy>> = {
  [LastFmErrorCode.AuthenticationFailed]: { kind: 'auth', httpStatus: 401, retryable: false },
  [LastFmErrorCode.InvalidSessionKey]: { kind: 'auth', httpStatus: 401, retryable: false },
  [LastFmErrorCode.UnauthorizedToken]: { kind: 'auth', httpStatus: 401, retryable: false },
  [LastFmErrorCode.TokenExpired]: { kind: 'auth', httpStatus: 401, retryable: false },
  [LastFmErrorCode.InvalidParameters]: { kind: 'validation', httpStatus: 400, retryable: false },
  [LastFmErrorCode.InvalidResource]: { kind: 'not-found', httpStatus: 404, retryable: false },
  [LastFmErrorCode.RateLimitExceeded]: { kind: 'rate-limit', httpStatus: 429, retryable: true },
  // Permanent until the key owner subscribes: never retried.
  [LastFmErrorCode.ProRequired]: { kind: 'pro-required', httpStatus: 403, retryable: false },
  [LastFmErrorCode.ServiceOffline]: { kind: 'unavailable', httpStatus: 503, retryable: true },
  [LastFmErrorCode.TemporaryError]: { kind: 'unavailable', httpStatus: 503, retryable: true },
  [LastFmErrorCode.OperationFailed]: { kind: 'upstream', httpStatus: 502, retryable: false },
  [LastFmErrorCode.InvalidApiKey]: { kind: 'configuration', httpStatus: 500, retryable: false },
  [LastFmErrorCode.SuspendedApiKey]: { kind: 'configuration', httpStatus: 500, retryable: false },
  [LastFmErrorCode.InvalidMethodSignature]: { kind: 'configuration', httpStatus: 500, retryable: false },
  [LastFmErrorCode.InvalidService]: { kind: 'configuration', httpStatus: 500, retryable: false },
  [LastFmErrorCode.InvalidMethod]: { kind: 'configuration', httpStatus: 500, retryable: false },
  [LastFmErrorCode.InvalidFormat]: { kind: 'configuration', httpStatus: 500, retryable: false },
};

const DEFAULT_POLICY: ErrorPolicy = { kind: 'upstream', httpStatus: 502, retryable: false };

export class LastFmApiError extends Error {
  readonly kind: LastFmErrorKind;
  readonly httpStatus: number;
  readonly retryable: boolean;

  constructor(
    /** Last.fm error code, or `null` for transport-level failures (network, timeout, bad JSON). */
    readonly code: number | null,
    message: string,
    policy?: ErrorPolicy,
  ) {
    super(message);
    this.name = 'LastFmApiError';
    const resolved = policy ?? (code === null ? DEFAULT_POLICY : (POLICIES[code] ?? DEFAULT_POLICY));
    this.kind = resolved.kind;
    this.httpStatus = resolved.httpStatus;
    this.retryable = resolved.retryable;
  }

  static transport(message: string, retryable: boolean): LastFmApiError {
    return new LastFmApiError(null, message, { kind: 'unavailable', httpStatus: 503, retryable });
  }
}
