import { HttpErrorResponse } from '@angular/common/http';

export type AppErrorKind = 'network' | 'unauthorized' | 'forbidden' | 'validation' | 'not-found' | 'rate-limited' | 'unavailable' | 'server' | 'unknown';

/**
 * Single error type that crosses layer boundaries. Repositories and facades never leak
 * `HttpErrorResponse`, so UI code is decoupled from transport details.
 */
export class AppError extends Error {
  constructor(
    readonly kind: AppErrorKind,
    message: string,
    readonly options: {
      readonly status?: number;
      /** Machine-readable code from the BFF error body (e.g. `spotify_playlist_forbidden`). */
      readonly code?: string | null;
      readonly lastfmCode?: number | null;
      readonly retryable?: boolean;
      readonly retryAfterSeconds?: number | null;
      readonly cause?: unknown;
    } = {},
  ) {
    super(message);
    this.name = 'AppError';
  }

  get status(): number | undefined {
    return this.options.status;
  }

  get code(): string | null {
    return this.options.code ?? null;
  }

  get retryAfterSeconds(): number | null {
    return this.options.retryAfterSeconds ?? null;
  }

  /** Spotify failures must never be mistaken for an expired Last.fm session. */
  get isSpotify(): boolean {
    return this.code?.startsWith('spotify_') ?? false;
  }

  get lastfmCode(): number | null {
    return this.options.lastfmCode ?? null;
  }

  get retryable(): boolean {
    return this.options.retryable ?? false;
  }
}

interface ApiErrorBody {
  readonly error?: { readonly code?: string; readonly message?: string; readonly lastfmCode?: number | null; readonly retryable?: boolean };
}

const DEFAULT_MESSAGES: Readonly<Record<AppErrorKind, string>> = {
  network: 'Sem conexão com o servidor. Verifique sua internet.',
  unauthorized: 'Sua sessão expirou. Conecte-se novamente ao Last.fm.',
  forbidden: 'Operação não permitida.',
  validation: 'Dados inválidos.',
  'not-found': 'Recurso não encontrado.',
  'rate-limited': 'Muitas requisições. Aguarde alguns instantes.',
  unavailable: 'O serviço está temporariamente indisponível. Tente novamente em instantes.',
  server: 'Erro inesperado no servidor.',
  unknown: 'Ocorreu um erro inesperado.',
};

function kindFromStatus(status: number): AppErrorKind {
  if (status === 0) return 'network';
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  if (status === 400 || status === 422) return 'validation';
  if (status === 404) return 'not-found';
  if (status === 429) return 'rate-limited';
  if (status === 502 || status === 503 || status === 504) return 'unavailable';
  if (status >= 500) return 'server';
  return 'unknown';
}

function parseRetryAfter(value: string | null): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds);
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, Math.ceil((date - Date.now()) / 1000));
}

export function toAppError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof HttpErrorResponse) {
    const kind = kindFromStatus(error.status);
    const body = (error.error ?? null) as ApiErrorBody | null;
    const apiError = typeof body === 'object' && body !== null ? body.error : undefined;
    return new AppError(kind, apiError?.message || DEFAULT_MESSAGES[kind], {
      status: error.status,
      code: apiError?.code ?? null,
      lastfmCode: apiError?.lastfmCode ?? null,
      retryable: apiError?.retryable ?? (kind === 'network' || kind === 'rate-limited' || kind === 'unavailable'),
      retryAfterSeconds: parseRetryAfter(error.headers?.get('Retry-After') ?? null),
      cause: error,
    });
  }
  if (error instanceof Error) return new AppError('unknown', error.message || DEFAULT_MESSAGES.unknown, { cause: error });
  return new AppError('unknown', DEFAULT_MESSAGES.unknown, { cause: error });
}
