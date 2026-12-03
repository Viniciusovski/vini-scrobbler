import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import express, { type Express } from 'express';
import type { ServerConfig } from './config/env.js';
import { csrfGuard, errorHandler, inboundRateLimit, requestLogger, securityHeaders, sendError, sessionReader } from './http/middleware.js';
import { LastFmClient } from './lastfm/lastfm-client.js';
import { LastFmService } from './lastfm/lastfm.service.js';
import { RateLimiter } from './lastfm/rate-limiter.js';
import type { Logger } from './logging/logger.js';
import { createAuthRoutes } from './routes/auth.routes.js';
import { createCatalogRoutes } from './routes/catalog.routes.js';
import { createScrobbleRoutes } from './routes/scrobble.routes.js';
import { DeezerClient } from './catalog/deezer.client.js';
import { TrackCatalogService } from './catalog/track-catalog.service.js';
import { createSpotifyRoutes, type SpotifyIntegration } from './routes/spotify.routes.js';
import { SessionCipher } from './session/session-cipher.js';
import { SpotifyApiClient } from './spotify/spotify-api.client.js';
import { SpotifyAuthClient } from './spotify/spotify-auth.client.js';
import { SpotifySessionCipher, SpotifyTokenRefresher } from './spotify/spotify-session.js';
import { SpotifyService } from './spotify/spotify.service.js';

export interface AppDeps {
  readonly config: ServerConfig;
  readonly logger: Logger;
  /** Injected in tests to simulate the Last.fm and Spotify APIs. */
  readonly fetchFn?: typeof fetch;
  readonly lastfmRetryBaseDelayMs?: number;
  readonly spotifyRetryBaseDelayMs?: number;
}

function createSpotifyIntegration({ config, logger, fetchFn, spotifyRetryBaseDelayMs }: AppDeps): SpotifyIntegration | null {
  const spotify = config.spotify;
  if (!spotify) return null;
  const auth = new SpotifyAuthClient({ ...spotify, ...(fetchFn ? { fetchFn } : {}) });
  const api = new SpotifyApiClient({
    apiRoot: spotify.apiRoot,
    requestTimeoutMs: spotify.requestTimeoutMs,
    logger,
    ...(fetchFn ? { fetchFn } : {}),
    ...(spotifyRetryBaseDelayMs !== undefined ? { retryBaseDelayMs: spotifyRetryBaseDelayMs } : {}),
  });
  return {
    auth,
    service: new SpotifyService(api),
    cipher: new SpotifySessionCipher(config.sessionSecret, spotify.sessionMaxAgeSeconds),
    refresher: new SpotifyTokenRefresher(auth),
    sessionMaxAgeSeconds: spotify.sessionMaxAgeSeconds,
    redirectUri: spotify.redirectUri,
  };
}

/** Composition root: wires every dependency explicitly (no hidden singletons). */
export function createApp(deps: AppDeps): Express {
  const { config, logger, fetchFn, lastfmRetryBaseDelayMs } = deps;
  const client = new LastFmClient({
    apiKey: config.lastfm.apiKey,
    sharedSecret: config.lastfm.sharedSecret,
    apiRoot: config.lastfm.apiRoot,
    requestTimeoutMs: config.lastfm.requestTimeoutMs,
    rateLimiter: new RateLimiter(config.lastfm.maxRequestsPerSecond),
    logger,
    ...(fetchFn ? { fetchFn } : {}),
    ...(lastfmRetryBaseDelayMs !== undefined ? { retryBaseDelayMs: lastfmRetryBaseDelayMs } : {}),
  });
  const lastfm = new LastFmService(client, config.lastfm.authUrl);
  const deezer = new DeezerClient({ requestTimeoutMs: config.lastfm.requestTimeoutMs, logger, ...(fetchFn ? { fetchFn } : {}) });
  const catalog = new TrackCatalogService(lastfm, deezer, logger);
  const cipher = new SessionCipher(config.sessionSecret, config.sessionMaxAgeSeconds);
  const secureCookies = config.appBaseUrl.startsWith('https://');
  const spotify = createSpotifyIntegration(deps);

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback');
  app.use(securityHeaders(config.isProduction));

  const api = express.Router();
  api.use(requestLogger(logger));
  api.use(express.json({ limit: '256kb' }));
  api.use(inboundRateLimit({ windowMs: 60_000, max: 120 }));
  api.use(csrfGuard());
  api.use(sessionReader(cipher));
  api.get('/health', (_req, res) => {
    res.json({ status: 'ok', spotify: spotify ? 'configured' : 'disabled' });
  });
  api.use(
    '/auth',
    createAuthRoutes({ lastfm, cipher, logger, appBaseUrl: config.appBaseUrl, secureCookies, sessionMaxAgeSeconds: config.sessionMaxAgeSeconds }),
  );
  api.use('/spotify', createSpotifyRoutes({ spotify, logger, appBaseUrl: config.appBaseUrl, secureCookies }));
  api.use('/catalog', createCatalogRoutes({ deezer }));
  api.use(createScrobbleRoutes({ lastfm, catalog, logger, secureCookies }));
  api.use((_req, res) => sendError(res, 404, 'not_found', 'Rota não encontrada'));
  api.use(errorHandler(logger));
  app.use('/api', api);

  if (config.staticDir) {
    const staticDir = resolve(config.staticDir);
    if (existsSync(staticDir)) {
      app.use(express.static(staticDir, { index: false, maxAge: '1y', immutable: true }));
      // SPA fallback: every non-API route renders index.html (never cached so deploys are picked up).
      app.get(/^(?!\/api\/).*/, (_req, res) => {
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(resolve(staticDir, 'index.html'));
      });
    } else {
      logger.warn('static.missing', { staticDir, hint: 'Run "npm run build" first' });
    }
  }

  return app;
}
