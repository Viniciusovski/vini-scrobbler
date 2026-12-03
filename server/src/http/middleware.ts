import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { ApiErrorDto } from '../contracts/api.contracts.js';
import { LastFmApiError } from '../lastfm/lastfm-error.js';
import type { Logger } from '../logging/logger.js';
import type { SessionCipher, SessionPayload } from '../session/session-cipher.js';
import { SpotifyApiError } from '../spotify/spotify-error.js';
import { CatalogNotFoundError, CatalogUnavailableError } from '../catalog/deezer.client.js';
import { parseCookies } from './cookies.js';
import { ValidationError } from './validation.js';

export const SESSION_COOKIE = 'vs_session';
export const OAUTH_STATE_COOKIE = 'vs_oauth_state';
/** Custom header the SPA sends; a cross-site form cannot set it (CSRF defence). */
export const CLIENT_HEADER = 'x-requested-with';
export const CLIENT_HEADER_VALUE = 'vini-scrobbler';

declare module 'express-serve-static-core' {
  interface Request {
    session?: SessionPayload;
  }
}

export function sendError(res: Response, status: number, code: string, message: string, lastfmCode: number | null = null, retryable = false): void {
  const body: ApiErrorDto = { error: { code, message, lastfmCode, retryable } };
  res.status(status).json(body);
}

export function securityHeaders(isProduction: boolean): RequestHandler {
  return (_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    if (isProduction) {
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; img-src 'self' https://lastfm.freetls.fastly.net https://*.scdn.co https://*.spotifycdn.com https://*.dzcdn.net data:; " +
          "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; " +
          "connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
      );
    }
    next();
  };
}

export function requestLogger(logger: Logger): RequestHandler {
  return (req, res, next) => {
    const startedAt = process.hrtime.bigint();
    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
      logger.info('http.request', { method: req.method, path: req.path, status: res.statusCode, durationMs: Math.round(durationMs) });
    });
    next();
  };
}

/** Rejects state-changing requests that do not come from our own SPA. */
export function csrfGuard(): RequestHandler {
  return (req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
    const fetchSite = req.get('sec-fetch-site');
    if (req.get(CLIENT_HEADER) !== CLIENT_HEADER_VALUE || (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none')) {
      return sendError(res, 403, 'csrf_rejected', 'Requisição rejeitada');
    }
    next();
  };
}

export function sessionReader(cipher: SessionCipher): RequestHandler {
  return (req, _res, next) => {
    const session = cipher.open(parseCookies(req.headers.cookie)[SESSION_COOKIE]);
    if (session) req.session = session;
    next();
  };
}

export const requireSession: RequestHandler = (req, res, next) => {
  if (!req.session) return sendError(res, 401, 'unauthenticated', 'Sessão inválida ou expirada. Conecte-se novamente ao Last.fm.');
  next();
};

/**
 * In-memory fixed-window limiter per client IP. Protects the shared Last.fm API key
 * from a single client flooding it. Use a shared store (Redis) when running multiple instances.
 */
export function inboundRateLimit(options: { windowMs: number; max: number; now?: () => number }): RequestHandler {
  const hits = new Map<string, { count: number; resetAt: number }>();
  const now = options.now ?? Date.now;
  return (req, res, next) => {
    const key = req.ip ?? 'unknown';
    const current = now();
    let bucket = hits.get(key);
    if (!bucket || bucket.resetAt <= current) {
      bucket = { count: 0, resetAt: current + options.windowMs };
      hits.set(key, bucket);
      if (hits.size > 10_000) for (const [k, b] of hits) if (b.resetAt <= current) hits.delete(k);
    }
    bucket.count += 1;
    res.setHeader('RateLimit-Limit', String(options.max));
    res.setHeader('RateLimit-Remaining', String(Math.max(0, options.max - bucket.count)));
    if (bucket.count > options.max) {
      res.setHeader('Retry-After', String(Math.ceil((bucket.resetAt - current) / 1000)));
      return sendError(res, 429, 'rate_limited', 'Muitas requisições. Aguarde alguns segundos.', null, true);
    }
    next();
  };
}

/** Wraps async handlers so rejections reach the error middleware. */
export function asyncHandler(handler: (req: Request, res: Response, next: NextFunction) => Promise<void>): RequestHandler {
  return (req, res, next) => {
    handler(req, res, next).catch(next);
  };
}

export function errorHandler(logger: Logger) {
  return (error: unknown, req: Request, res: Response, _next: NextFunction): void => {
    if (res.headersSent) return;
    if (error instanceof ValidationError) {
      sendError(res, 400, 'validation_error', error.message);
      return;
    }
    if (error instanceof LastFmApiError) {
      logger.warn('lastfm.error', { path: req.path, code: error.code, kind: error.kind, message: error.message });
      if (error.httpStatus === 429) res.setHeader('Retry-After', '30');
      const message =
        error.kind === 'configuration'
          ? 'Falha de configuração da integração com o Last.fm'
          : error.kind === 'pro-required'
            ? 'O Last.fm exige assinatura Pro do dono da API key para este recurso.'
            : error.message;
      sendError(res, error.httpStatus, `lastfm_${error.kind}`, message, error.code, error.retryable);
      return;
    }
    if (error instanceof CatalogNotFoundError) {
      sendError(res, 404, 'catalog_not_found', error.message);
      return;
    }
    if (error instanceof CatalogUnavailableError) {
      logger.warn('catalog.unavailable', { path: req.path, message: error.message });
      sendError(res, 503, 'catalog_unavailable', error.message, null, true);
      return;
    }
    if (error instanceof SpotifyApiError) {
      logger.warn('spotify.error', { path: req.path, kind: error.kind, upstreamStatus: error.options.upstreamStatus ?? null, message: error.message });
      if (error.retryAfterSeconds !== null) res.setHeader('Retry-After', String(error.retryAfterSeconds));
      sendError(res, error.httpStatus, error.code, error.message, null, error.retryable);
      return;
    }
    if (error instanceof SyntaxError) {
      sendError(res, 400, 'invalid_json', 'JSON inválido');
      return;
    }
    logger.error('http.unhandled', { path: req.path, error: error instanceof Error ? error.stack : String(error) });
    sendError(res, 500, 'internal_error', 'Erro interno inesperado');
  };
}
