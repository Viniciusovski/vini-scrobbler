import { randomBytes, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { parseCookies, serializeCookie } from '../http/cookies.js';
import { OAUTH_STATE_COOKIE, SESSION_COOKIE, asyncHandler, requireSession } from '../http/middleware.js';
import { LastFmApiError } from '../lastfm/lastfm-error.js';
import type { LastFmService } from '../lastfm/lastfm.service.js';
import type { Logger } from '../logging/logger.js';
import type { SessionCipher } from '../session/session-cipher.js';
import { SPOTIFY_COOKIE_PATH, SPOTIFY_SESSION_COOKIE } from '../spotify/spotify-session.js';

export interface AuthRoutesDeps {
  readonly lastfm: LastFmService;
  readonly cipher: SessionCipher;
  readonly logger: Logger;
  readonly appBaseUrl: string;
  readonly secureCookies: boolean;
  readonly sessionMaxAgeSeconds: number;
}

const STATE_TTL_SECONDS = 10 * 60;

/** Only same-app relative paths are accepted as post-login destinations (no open redirect). */
export function sanitizeReturnUrl(value: unknown): string {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return '/scrobble';
  return value.length > 512 ? '/scrobble' : value;
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Tolerates providers that append `?token=` to a callback that already has a query string. */
export function extractCallbackParams(query: Record<string, unknown>): { token: string | null; state: string | null } {
  let token = typeof query['token'] === 'string' ? query['token'] : null;
  let state = typeof query['state'] === 'string' ? query['state'] : null;
  if (!token && state?.includes('?token=')) {
    const [cleanState, rawToken] = state.split('?token=');
    state = cleanState ?? null;
    token = rawToken ?? null;
  }
  return { token, state };
}

export function createAuthRoutes(deps: AuthRoutesDeps): Router {
  const router = Router();
  const cookieBase = { httpOnly: true, secure: deps.secureCookies, sameSite: 'Lax' as const };

  /** Step 1 — redirect the browser to Last.fm's consent screen. */
  router.get('/login', (req, res) => {
    const state = randomBytes(16).toString('base64url');
    const returnUrl = sanitizeReturnUrl(req.query['returnUrl']);
    res.setHeader(
      'Set-Cookie',
      serializeCookie(OAUTH_STATE_COOKIE, `${state}|${returnUrl}`, { ...cookieBase, maxAgeSeconds: STATE_TTL_SECONDS, path: '/api/auth' }),
    );
    const callback = `${deps.appBaseUrl}/api/auth/callback?state=${encodeURIComponent(state)}`;
    res.redirect(302, deps.lastfm.buildAuthorizeUrl(callback));
  });

  /** Step 2 — Last.fm redirects back with ?token=…; exchange it for a session key. */
  router.get(
    '/callback',
    asyncHandler(async (req, res) => {
      const { token, state } = extractCallbackParams(req.query as Record<string, unknown>);
      const [expectedState, returnUrl] = (parseCookies(req.headers.cookie)[OAUTH_STATE_COOKIE] ?? '').split('|');
      const clearState = serializeCookie(OAUTH_STATE_COOKIE, '', { ...cookieBase, maxAgeSeconds: 0, path: '/api/auth' });
      const fail = (reason: string): void => {
        res.setHeader('Set-Cookie', clearState);
        res.redirect(302, `${deps.appBaseUrl}/login?authError=${encodeURIComponent(reason)}`);
      };

      if (!token) return fail('denied');
      if (!expectedState || !state || !safeEqual(state, expectedState)) {
        deps.logger.warn('auth.state_mismatch', {});
        return fail('state');
      }

      try {
        const session = await deps.lastfm.getSession(token);
        res.setHeader('Set-Cookie', [
          clearState,
          serializeCookie(SESSION_COOKIE, deps.cipher.seal({ name: session.name, sk: session.key }), {
            ...cookieBase,
            maxAgeSeconds: deps.sessionMaxAgeSeconds,
          }),
        ]);
        deps.logger.info('auth.login', { user: session.name });
        res.redirect(302, `${deps.appBaseUrl}${sanitizeReturnUrl(returnUrl)}`);
      } catch (error) {
        deps.logger.warn('auth.get_session_failed', { code: error instanceof LastFmApiError ? error.code : null });
        fail(error instanceof LastFmApiError && error.kind === 'auth' ? 'token' : 'upstream');
      }
    }),
  );

  router.get(
    '/me',
    requireSession,
    asyncHandler(async (req, res) => {
      const name = req.session!.name;
      res.setHeader('Cache-Control', 'no-store');
      try {
        res.json(await deps.lastfm.getUserInfo(name));
      } catch (error) {
        // Profile enrichment is optional: never log the user out because user.getInfo failed.
        deps.logger.warn('auth.profile_unavailable', { reason: error instanceof Error ? error.message : String(error) });
        res.json({ name, realName: null, profileUrl: `https://www.last.fm/user/${encodeURIComponent(name)}`, avatarUrl: null, playCount: null });
      }
    }),
  );

  /** Signing out of Last.fm also unlinks the Spotify connection held by this browser. */
  router.post('/logout', (_req, res) => {
    res.setHeader('Set-Cookie', [
      serializeCookie(SESSION_COOKIE, '', { ...cookieBase, maxAgeSeconds: 0 }),
      serializeCookie(SPOTIFY_SESSION_COOKIE, '', { ...cookieBase, maxAgeSeconds: 0, path: SPOTIFY_COOKIE_PATH }),
    ]);
    res.status(204).end();
  });

  return router;
}
