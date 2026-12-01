import { SpotifyApiError, parseRetryAfter } from './spotify-error.js';
import type { SpOAuthError, SpTokenResponse } from './spotify.types.js';

export interface SpotifyTokens {
  readonly accessToken: string;
  readonly refreshToken: string;
  /** UNIX seconds at which the access token stops working. */
  readonly expiresAt: number;
  readonly scope: string;
}

export interface SpotifyAuthClientOptions {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly redirectUri: string;
  readonly accountsUrl: string;
  readonly scopes: readonly string[];
  readonly requestTimeoutMs: number;
  readonly fetchFn?: typeof fetch;
  readonly now?: () => number;
}

/**
 * OAuth 2.0 Authorization Code flow against accounts.spotify.com.
 *
 * The confidential variant (client secret, server side) is used instead of PKCE because the BFF
 * already exists: tokens and the secret never reach the browser, and refreshes happen here.
 */
export class SpotifyAuthClient {
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly options: SpotifyAuthClientOptions) {
    this.fetchFn = options.fetchFn ?? fetch;
    this.now = options.now ?? Date.now;
  }

  /** Step 1: consent screen URL. `state` binds the callback to this browser (CSRF defence). */
  buildAuthorizeUrl(state: string): string {
    const url = new URL('/authorize', this.options.accountsUrl);
    url.searchParams.set('client_id', this.options.clientId);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('redirect_uri', this.options.redirectUri);
    url.searchParams.set('scope', this.options.scopes.join(' '));
    url.searchParams.set('state', state);
    return url.toString();
  }

  /** Step 2: one-shot authorization code → access + refresh tokens. Never retried (codes are single-use). */
  async exchangeCode(code: string): Promise<SpotifyTokens> {
    const response = await this.requestToken({ grant_type: 'authorization_code', code, redirect_uri: this.options.redirectUri });
    if (!response.refresh_token) throw new SpotifyApiError('upstream', 'O Spotify não retornou um refresh token.');
    return this.toTokens(response, response.refresh_token);
  }

  /**
   * Renews an expired access token. Spotify only sometimes rotates the refresh token:
   * "When a refresh token is not returned, continue using the existing token."
   */
  async refresh(refreshToken: string): Promise<SpotifyTokens> {
    const response = await this.requestToken({ grant_type: 'refresh_token', refresh_token: refreshToken });
    return this.toTokens(response, response.refresh_token ?? refreshToken);
  }

  private toTokens(response: SpTokenResponse, refreshToken: string): SpotifyTokens {
    return {
      accessToken: response.access_token,
      refreshToken,
      expiresAt: Math.floor(this.now() / 1000) + Math.max(0, Math.floor(response.expires_in)),
      scope: response.scope ?? this.options.scopes.join(' '),
    };
  }

  private async requestToken(body: Record<string, string>): Promise<SpTokenResponse> {
    const credentials = Buffer.from(`${this.options.clientId}:${this.options.clientSecret}`).toString('base64');
    let response: Response;
    try {
      response = await this.fetchFn(new URL('/api/token', this.options.accountsUrl), {
        method: 'POST',
        headers: {
          Authorization: `Basic ${credentials}`,
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: new URLSearchParams(body).toString(),
        signal: AbortSignal.timeout(this.options.requestTimeoutMs),
      });
    } catch {
      throw new SpotifyApiError('unavailable', 'Não foi possível contatar o Spotify.', { upstreamStatus: null });
    }

    const json = (await response.json().catch(() => null)) as (SpTokenResponse & Partial<SpOAuthError>) | null;
    if (response.ok && json?.access_token) return json;

    const oauthError = json?.error ?? null;
    const options = { upstreamStatus: response.status, oauthError, retryAfterSeconds: parseRetryAfter(response.headers.get('Retry-After')) };
    if (response.status === 429) throw new SpotifyApiError('rate_limited', 'O Spotify limitou as requisições temporariamente.', options);
    if (response.status >= 500) throw new SpotifyApiError('unavailable', 'O Spotify está temporariamente indisponível.', options);
    if (oauthError === 'invalid_grant') {
      // Expired/revoked refresh token, or a reused/expired authorization code: the user must re-consent.
      throw new SpotifyApiError('unauthenticated', 'A autorização do Spotify expirou ou foi revogada. Conecte-se novamente.', options);
    }
    if (oauthError === 'invalid_client') {
      throw new SpotifyApiError('upstream', 'Credenciais do Spotify inválidas no servidor (verifique SPOTIFY_CLIENT_ID e SPOTIFY_CLIENT_SECRET).', options);
    }
    throw new SpotifyApiError('upstream', `O Spotify recusou a autorização (${oauthError ?? `HTTP ${response.status}`}).`, options);
  }
}
