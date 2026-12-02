import { randomBytes, timingSafeEqual } from 'node:crypto';
import { Router, type RequestHandler, type Response } from 'express';
import type { SpotifyConnectionDto } from '../contracts/api.contracts.js';
import { parseCookies, serializeCookie, type CookieOptions } from '../http/cookies.js';
import { asyncHandler, requireSession } from '../http/middleware.js';
import type { Logger } from '../logging/logger.js';
import type { SpotifyAuthClient } from '../spotify/spotify-auth.client.js';
import { SpotifyApiError } from '../spotify/spotify-error.js';
import {
  SPOTIFY_COOKIE_PATH,
  SPOTIFY_SESSION_COOKIE,
  SPOTIFY_STATE_COOKIE,
  type SpotifySession,
  type SpotifySessionCipher,
  type SpotifyTokenRefresher,
} from '../spotify/spotify-session.js';
import { SPOTIFY_PAGE_SIZE, type SpotifyService } from '../spotify/spotify.service.js';

declare module 'express-serve-static-core' {
  interface Request {
    spotify?: SpotifySession;
  }
}

/** Everything the Spotify routes need when the feature is configured. */
export interface SpotifyIntegration {
  /** Exact redirect URI sent to Spotify (must match the Developer Dashboard). */
  readonly redirectUri: string;
  readonly auth: SpotifyAuthClient;
  readonly service: SpotifyService;
  readonly cipher: SpotifySessionCipher;
  readonly refresher: SpotifyTokenRefresher;
  readonly sessionMaxAgeSeconds: number;
}

export interface SpotifyRoutesDeps {
  /** `null` when SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET are not set. */
  readonly spotify: SpotifyIntegration | null;
  readonly logger: Logger;
  readonly appBaseUrl: string;
  readonly secureCookies: boolean;
}

const STATE_TTL_SECONDS = 10 * 60;
const SPOTIFY_PAGE_PATH = '/spotify';

/** Reasons sent back on `/spotify?spotifyError=` after the OAuth callback. */
export type SpotifyCallbackError = 'denied' | 'state' | 'session' | 'not_configured' | 'not_allowlisted' | 'token' | 'upstream';

/** Only same-app relative paths are accepted as post-connect destinations (no open redirect). */
export function sanitizeSpotifyReturnUrl(value: unknown): string {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || value.includes('\\') || value.length > 512) return SPOTIFY_PAGE_PATH;
  return value;
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function withQuery(path: string, key: string, value: string): string {
  return `${path}${path.includes('?') ? '&' : '?'}${key}=${encodeURIComponent(value)}`;
}

export function createSpotifyRoutes(deps: SpotifyRoutesDeps): Router {
  const router = Router();
  const cookieBase: CookieOptions = { httpOnly: true, secure: deps.secureCookies, sameSite: 'Lax' };
  const clearSessionCookie = serializeCookie(SPOTIFY_SESSION_COOKIE, '', { ...cookieBase, maxAgeSeconds: 0, path: SPOTIFY_COOKIE_PATH });
  const clearStateCookie = serializeCookie(SPOTIFY_STATE_COOKIE, '', { ...cookieBase, maxAgeSeconds: 0, path: '/api/spotify' });

  const sessionCookie = (integration: SpotifyIntegration, session: Omit<SpotifySession, 'iat'>): string =>
    serializeCookie(SPOTIFY_SESSION_COOKIE, integration.cipher.seal(session), {
      ...cookieBase,
      maxAgeSeconds: integration.sessionMaxAgeSeconds,
      path: SPOTIFY_COOKIE_PATH,
    });

  const redirectToPage = (res: Response, returnUrl: string, error: SpotifyCallbackError | null, cookies: string[]): void => {
    if (cookies.length) res.setHeader('Set-Cookie', cookies);
    const target = error ? withQuery(SPOTIFY_PAGE_PATH, 'spotifyError', error) : withQuery(sanitizeSpotifyReturnUrl(returnUrl), 'spotifyStatus', 'connected');
    res.redirect(302, `${deps.appBaseUrl}${target}`);
  };

  const requireConfigured: RequestHandler = (_req, _res, next) => {
    if (!deps.spotify) return next(new SpotifyApiError('not_configured', 'A integração com o Spotify não está configurada no servidor.'));
    next();
  };

  /**
   * Loads the Spotify session linked to the signed-in Last.fm user and refreshes the access
   * token transparently when it is about to expire (the browser just sees a rotated cookie).
   */
  const requireSpotifySession: RequestHandler = asyncHandler(async (req, res, next) => {
    const integration = deps.spotify!;
    const session = integration.cipher.open(parseCookies(req.headers.cookie)[SPOTIFY_SESSION_COOKIE], req.session!.name);
    if (!session) throw new SpotifyApiError('unauthenticated', 'Conecte sua conta do Spotify para continuar.');

    if (!integration.refresher.needsRefresh(session)) {
      req.spotify = session;
      return next();
    }
    try {
      const tokens = await integration.refresher.refresh(session.refreshToken);
      const { iat: _iat, ...rest } = session;
      const renewed = { ...rest, ...tokens };
      res.append('Set-Cookie', sessionCookie(integration, renewed));
      req.spotify = { ...renewed, iat: session.iat };
      deps.logger.info('spotify.token_refreshed', { user: req.session!.name });
      next();
    } catch (error) {
      if (error instanceof SpotifyApiError && error.kind === 'unauthenticated') res.append('Set-Cookie', clearSessionCookie);
      throw error;
    }
  });

  /** A 401 on a data call means the grant was revoked: forget the dead connection. */
  const forgetOnUnauthenticated = (res: Response, error: unknown): never => {
    if (error instanceof SpotifyApiError && error.kind === 'unauthenticated') res.append('Set-Cookie', clearSessionCookie);
    throw error;
  };

  /** Connection status. Never calls Spotify, so the SPA can poll it cheaply. */
  router.get('/status', requireSession, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const integration = deps.spotify;
    if (!integration) {
      res.json({ configured: false, connected: false, profile: null, redirectUri: null } satisfies SpotifyConnectionDto);
      return;
    }
    const session = integration.cipher.open(parseCookies(req.headers.cookie)[SPOTIFY_SESSION_COOKIE], req.session!.name);
    res.json({
      configured: true,
      connected: !!session,
      profile: session?.profile ?? null,
      redirectUri: integration.redirectUri,
    } satisfies SpotifyConnectionDto);
  });

  /** Step 1 — full-page redirect to Spotify's consent screen. */
  router.get('/login', (req, res) => {
    const returnUrl = sanitizeSpotifyReturnUrl(req.query['returnUrl']);
    if (!deps.spotify) return redirectToPage(res, returnUrl, 'not_configured', []);
    if (!req.session) return res.redirect(302, `${deps.appBaseUrl}/login?returnUrl=${encodeURIComponent(SPOTIFY_PAGE_PATH)}`);

    const state = randomBytes(16).toString('base64url');
    res.setHeader(
      'Set-Cookie',
      serializeCookie(SPOTIFY_STATE_COOKIE, `${state}|${returnUrl}`, { ...cookieBase, maxAgeSeconds: STATE_TTL_SECONDS, path: '/api/spotify' }),
    );
    res.redirect(302, deps.spotify.auth.buildAuthorizeUrl(state));
  });

  /** Step 2 — Spotify redirects back with ?code=&state= (or ?error=access_denied). */
  router.get(
    '/callback',
    asyncHandler(async (req, res) => {
      const [expectedState, returnUrl = SPOTIFY_PAGE_PATH] = (parseCookies(req.headers.cookie)[SPOTIFY_STATE_COOKIE] ?? '').split('|');
      const code = typeof req.query['code'] === 'string' ? req.query['code'] : null;
      const state = typeof req.query['state'] === 'string' ? req.query['state'] : null;
      const integration = deps.spotify;

      if (!integration) return redirectToPage(res, returnUrl, 'not_configured', [clearStateCookie]);
      if (!expectedState || !state || !safeEqual(state, expectedState)) {
        deps.logger.warn('spotify.state_mismatch', {});
        return redirectToPage(res, returnUrl, 'state', [clearStateCookie]);
      }
      if (req.query['error'] || !code) return redirectToPage(res, returnUrl, 'denied', [clearStateCookie]);
      if (!req.session) return redirectToPage(res, returnUrl, 'session', [clearStateCookie]);

      try {
        const tokens = await integration.auth.exchangeCode(code);
        const profile = await integration.service.getProfile(tokens.accessToken);
        const owner = req.session.name.toLowerCase();
        redirectToPage(res, returnUrl, null, [clearStateCookie, sessionCookie(integration, { ...tokens, owner, profile })]);
        deps.logger.info('spotify.connected', { user: req.session.name, spotifyUser: profile.id });
      } catch (error) {
        const kind = error instanceof SpotifyApiError ? error.kind : null;
        deps.logger.warn('spotify.connect_failed', { kind, reason: error instanceof Error ? error.message : String(error) });
        // Development Mode apps answer 403 for accounts missing from the app's user allowlist.
        const reason: SpotifyCallbackError = kind === 'forbidden' ? 'not_allowlisted' : kind === 'unauthenticated' ? 'token' : 'upstream';
        redirectToPage(res, returnUrl, reason, [clearStateCookie]);
      }
    }),
  );

  /** Unlinks the Spotify account (tokens are simply forgotten; access can be revoked on spotify.com). */
  router.post('/logout', requireSession, (_req, res) => {
    res.setHeader('Set-Cookie', clearSessionCookie);
    res.status(204).end();
  });

  router.get(
    '/playlists',
    requireSession,
    requireConfigured,
    requireSpotifySession,
    asyncHandler(async (req, res) => {
      const offset = Math.max(0, Number.parseInt(String(req.query['offset'] ?? '0'), 10) || 0);
      const limit = Math.min(SPOTIFY_PAGE_SIZE, Math.max(1, Number.parseInt(String(req.query['limit'] ?? SPOTIFY_PAGE_SIZE), 10) || SPOTIFY_PAGE_SIZE));
      const spotify = req.spotify!;
      const page = await deps
        .spotify!.service.listPlaylists(spotify.accessToken, spotify.profile.id, offset, limit)
        .catch((error: unknown) => forgetOnUnauthenticated(res, error));
      res.setHeader('Cache-Control', 'private, no-cache');
      res.json(page);
    }),
  );

  router.get(
    '/playlists/:id',
    requireSession,
    requireConfigured,
    requireSpotifySession,
    asyncHandler(async (req, res) => {
      const playlist = await deps
        .spotify!.service.getPlaylist(req.spotify!.accessToken, String(req.params['id']))
        .catch((error: unknown) => forgetOnUnauthenticated(res, error));
      res.setHeader('Cache-Control', 'private, no-cache');
      res.json(playlist);
    }),
  );

  return router;
}
