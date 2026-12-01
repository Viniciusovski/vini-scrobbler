import { LastFmApiError, LastFmErrorCode } from './lastfm-error.js';
import { type RateLimiter } from './rate-limiter.js';
import { buildApiSignature } from './signature.js';
import type { Logger } from '../logging/logger.js';

export interface LastFmClientOptions {
  readonly apiKey: string;
  readonly sharedSecret: string;
  readonly apiRoot: string;
  readonly requestTimeoutMs: number;
  readonly rateLimiter: RateLimiter;
  readonly logger: Logger;
  readonly fetchFn?: typeof fetch;
  readonly maxRetries?: number;
  readonly retryBaseDelayMs?: number;
  readonly sleep?: (ms: number) => Promise<void>;
}

export interface CallOptions {
  /** Adds `api_sig` (required by auth.* and every write method). */
  readonly signed?: boolean;
  /** Write methods (track.scrobble, track.updateNowPlaying) must be POSTed. */
  readonly httpMethod?: 'GET' | 'POST';
  /** Retry transient failures (codes 11/16/29, network errors). */
  readonly retry?: boolean;
}

type Params = Record<string, string>;

/**
 * Thin, typed gateway to the Last.fm 2.0 REST API.
 * Responsibilities: signing, rate limiting, timeouts, retries and error normalisation.
 * It knows nothing about HTTP routes or sessions (single responsibility).
 */
export class LastFmClient {
  private readonly fetchFn: typeof fetch;
  private readonly maxRetries: number;
  private readonly retryBaseDelayMs: number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly options: LastFmClientOptions) {
    this.fetchFn = options.fetchFn ?? fetch;
    this.maxRetries = options.maxRetries ?? 2;
    this.retryBaseDelayMs = options.retryBaseDelayMs ?? 1_000;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  get apiKey(): string {
    return this.options.apiKey;
  }

  async call<T>(method: string, params: Params, callOptions: CallOptions = {}): Promise<T> {
    const { signed = false, httpMethod = 'GET', retry = true } = callOptions;
    const payload: Params = { ...params, method, api_key: this.options.apiKey };
    if (signed) payload['api_sig'] = buildApiSignature(payload, this.options.sharedSecret);
    payload['format'] = 'json';

    let attempt = 0;
    for (;;) {
      try {
        return await this.options.rateLimiter.schedule(() => this.send<T>(method, payload, httpMethod));
      } catch (error) {
        const apiError = error instanceof LastFmApiError ? error : LastFmApiError.transport(String(error), false);
        if (!retry || !apiError.retryable || attempt >= this.maxRetries) throw apiError;

        const delay = this.retryBaseDelayMs * 2 ** attempt + Math.floor(Math.random() * 250);
        if (apiError.code === LastFmErrorCode.RateLimitExceeded) this.options.rateLimiter.penalize(delay);
        attempt += 1;
        this.options.logger.warn('lastfm.retry', { method, attempt, delayMs: delay, code: apiError.code, reason: apiError.message });
        await this.sleep(delay);
      }
    }
  }

  private async send<T>(method: string, payload: Params, httpMethod: 'GET' | 'POST'): Promise<T> {
    const body = new URLSearchParams(payload);
    const url = httpMethod === 'GET' ? `${this.options.apiRoot}?${body.toString()}` : this.options.apiRoot;
    const startedAt = Date.now();

    let response: Response;
    try {
      response = await this.fetchFn(url, {
        method: httpMethod,
        headers: {
          Accept: 'application/json',
          'User-Agent': 'vini_scrobbler/1.0',
          ...(httpMethod === 'POST' ? { 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8' } : {}),
        },
        body: httpMethod === 'POST' ? body.toString() : undefined,
        signal: AbortSignal.timeout(this.options.requestTimeoutMs),
      });
    } catch (error) {
      const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
      // A timed-out POST may have reached Last.fm, so it is not safe to resend automatically.
      throw LastFmApiError.transport(timedOut ? 'Last.fm request timed out' : 'Could not reach Last.fm', httpMethod === 'GET' || !timedOut);
    }

    let json: unknown;
    try {
      json = await response.json();
    } catch {
      throw LastFmApiError.transport(`Last.fm returned a non-JSON response (HTTP ${response.status})`, response.status >= 500 && httpMethod === 'GET');
    }

    this.options.logger.debug('lastfm.call', { method, status: response.status, durationMs: Date.now() - startedAt });

    if (isLastFmErrorBody(json)) throw new LastFmApiError(json.error, json.message);
    if (!response.ok) throw LastFmApiError.transport(`Last.fm responded with HTTP ${response.status}`, response.status >= 500 && httpMethod === 'GET');
    return json as T;
  }
}

function isLastFmErrorBody(value: unknown): value is { error: number; message: string } {
  return typeof value === 'object' && value !== null && typeof (value as { error?: unknown }).error === 'number';
}
