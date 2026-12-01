/**
 * Normalised Spotify failure. Each kind maps to one BFF error code (`spotify_<kind>`), so the SPA
 * can react precisely (reconnect, explain a permission problem, wait for a rate limit...).
 */
export type SpotifyErrorKind =
  'unauthenticated' | 'forbidden' | 'playlist_forbidden' | 'not_found' | 'rate_limited' | 'unavailable' | 'upstream' | 'not_configured' | 'validation';

const HTTP_STATUS: Readonly<Record<SpotifyErrorKind, number>> = {
  unauthenticated: 401,
  forbidden: 403,
  playlist_forbidden: 403,
  not_found: 404,
  rate_limited: 429,
  unavailable: 503,
  upstream: 502,
  // 501 instead of 503: the feature is switched off, retrying will not help.
  not_configured: 501,
  validation: 400,
};

const RETRYABLE: ReadonlySet<SpotifyErrorKind> = new Set(['rate_limited', 'unavailable']);

export class SpotifyApiError extends Error {
  readonly httpStatus: number;
  readonly retryable: boolean;

  constructor(
    readonly kind: SpotifyErrorKind,
    message: string,
    readonly options: {
      /** HTTP status Spotify answered with (`null` for network failures). */
      readonly upstreamStatus?: number | null;
      /** Seconds from Spotify's `Retry-After` header (429). */
      readonly retryAfterSeconds?: number | null;
      /** OAuth error code from the accounts service (e.g. `invalid_grant`). */
      readonly oauthError?: string | null;
    } = {},
  ) {
    super(message);
    this.name = 'SpotifyApiError';
    this.httpStatus = HTTP_STATUS[kind];
    this.retryable = RETRYABLE.has(kind);
  }

  get code(): string {
    return `spotify_${this.kind}`;
  }

  get retryAfterSeconds(): number | null {
    return this.options.retryAfterSeconds ?? null;
  }
}

/** Maps a non-2xx Web API answer to a domain error (messages are shown to the user, in pt-BR). */
export function spotifyErrorFromStatus(status: number, upstreamMessage: string | null, retryAfterSeconds: number | null): SpotifyApiError {
  const options = { upstreamStatus: status, retryAfterSeconds };
  if (status === 401) return new SpotifyApiError('unauthenticated', 'Sua conexão com o Spotify expirou. Conecte-se novamente.', options);
  if (status === 403) {
    return new SpotifyApiError(
      'forbidden',
      'O Spotify recusou o acesso. Se o app estiver em modo de desenvolvimento, sua conta precisa estar na lista de usuários do app no Spotify Developer Dashboard.',
      options,
    );
  }
  if (status === 404) return new SpotifyApiError('not_found', 'Recurso não encontrado no Spotify.', options);
  if (status === 429) return new SpotifyApiError('rate_limited', 'O Spotify limitou as requisições temporariamente. Aguarde alguns instantes.', options);
  if (status >= 500) return new SpotifyApiError('unavailable', 'O Spotify está temporariamente indisponível.', options);
  return new SpotifyApiError('upstream', `O Spotify rejeitou a requisição (HTTP ${status}${upstreamMessage ? `: ${upstreamMessage}` : ''}).`, options);
}

/** `Retry-After` is documented in seconds; also tolerate HTTP-date values. */
export function parseRetryAfter(value: string | null, now: () => number = Date.now): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, Math.ceil(seconds));
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, Math.ceil((date - now()) / 1000));
}
