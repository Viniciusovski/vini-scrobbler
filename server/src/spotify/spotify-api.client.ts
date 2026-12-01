import type { Logger } from '../logging/logger.js';
import { SpotifyApiError, parseRetryAfter, spotifyErrorFromStatus } from './spotify-error.js';
import type { SpApiErrorBody } from './spotify.types.js';

export interface SpotifyApiClientOptions {
  readonly apiRoot: string;
  readonly requestTimeoutMs: number;
  readonly logger: Logger;
  readonly fetchFn?: typeof fetch;
  readonly sleep?: (ms: number) => Promise<void>;
  /** Extra attempts for transient failures (network, 5xx, short 429). */
  readonly maxRetries?: number;
  readonly retryBaseDelayMs?: number;
  /**
   * A 429 whose Retry-After is at most this long is waited out here. Longer waits are handed back
   * to the browser (HTTP 429 + Retry-After) instead of holding the request open.
   */
  readonly maxInlineRetryAfterSeconds?: number;
  readonly random?: () => number;
}

export type Query = Readonly<Record<string, string | number | undefined>>;

/**
 * Typed gateway to the Spotify Web API (read-only GETs).
 * Responsibilities: bearer auth, timeouts, retries with backoff, Retry-After and error mapping.
 */
export class SpotifyApiClient {
  private readonly fetchFn: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly maxRetries: number;
  private readonly retryBaseDelayMs: number;
  private readonly maxInlineRetryAfterSeconds: number;
  private readonly random: () => number;

  constructor(private readonly options: SpotifyApiClientOptions) {
    this.fetchFn = options.fetchFn ?? fetch;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.maxRetries = options.maxRetries ?? 2;
    this.retryBaseDelayMs = options.retryBaseDelayMs ?? 500;
    this.maxInlineRetryAfterSeconds = options.maxInlineRetryAfterSeconds ?? 5;
    this.random = options.random ?? Math.random;
  }

  async get<T>(path: string, accessToken: string, query: Query = {}): Promise<T> {
    const url = this.buildUrl(path, query);
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.send<T>(url, accessToken);
      } catch (error) {
        const apiError = error instanceof SpotifyApiError ? error : new SpotifyApiError('unavailable', 'Não foi possível contatar o Spotify.');
        const delayMs = this.retryDelay(apiError, attempt);
        if (delayMs === null) throw apiError;
        this.options.logger.warn('spotify.retry', {
          path,
          attempt: attempt + 1,
          delayMs,
          kind: apiError.kind,
          status: apiError.options.upstreamStatus ?? null,
        });
        await this.sleep(delayMs);
      }
    }
  }

  /** `null` = give up and surface the error. */
  private retryDelay(error: SpotifyApiError, attempt: number): number | null {
    if (attempt >= this.maxRetries || !error.retryable) return null;
    if (error.kind === 'rate_limited') {
      const retryAfter = error.retryAfterSeconds ?? 1;
      return retryAfter <= this.maxInlineRetryAfterSeconds ? retryAfter * 1000 : null;
    }
    const exponential = this.retryBaseDelayMs * 2 ** attempt;
    return Math.round(exponential / 2 + this.random() * (exponential / 2));
  }

  private buildUrl(path: string, query: Query): string {
    const url = new URL(`${this.options.apiRoot.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`);
    for (const [key, value] of Object.entries(query)) if (value !== undefined) url.searchParams.set(key, String(value));
    return url.toString();
  }

  private async send<T>(url: string, accessToken: string): Promise<T> {
    const startedAt = Date.now();
    let response: Response;
    try {
      response = await this.fetchFn(url, {
        headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(this.options.requestTimeoutMs),
      });
    } catch (error) {
      const timedOut = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
      throw new SpotifyApiError('unavailable', timedOut ? 'O Spotify demorou demais para responder.' : 'Não foi possível contatar o Spotify.', {
        upstreamStatus: null,
      });
    }

    this.options.logger.debug('spotify.call', { path: new URL(url).pathname, status: response.status, durationMs: Date.now() - startedAt });

    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as Partial<SpApiErrorBody> | null;
      throw spotifyErrorFromStatus(response.status, body?.error?.message ?? null, parseRetryAfter(response.headers.get('Retry-After')));
    }
    try {
      return (await response.json()) as T;
    } catch {
      throw new SpotifyApiError('upstream', 'O Spotify retornou uma resposta inválida.', { upstreamStatus: response.status });
    }
  }
}
