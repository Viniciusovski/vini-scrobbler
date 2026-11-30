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
import { createScrobbleRoutes } from './routes/scrobble.routes.js';
import { SessionCipher } from './session/session-cipher.js';

export interface AppDeps {
  readonly config: ServerConfig;
  readonly logger: Logger;
  /** Injected in tests to simulate the Last.fm API. */
  readonly fetchFn?: typeof fetch;
  readonly lastfmRetryBaseDelayMs?: number;
}

/** Composition root: wires every dependency explicitly (no hidden singletons). */
export function createApp({ config, logger, fetchFn, lastfmRetryBaseDelayMs }: AppDeps): Express {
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
  const cipher = new SessionCipher(config.sessionSecret, config.sessionMaxAgeSeconds);
  const secureCookies = config.appBaseUrl.startsWith('https://');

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
    res.json({ status: 'ok' });
  });
  api.use('/auth', createAuthRoutes({ lastfm, cipher, logger, appBaseUrl: config.appBaseUrl, secureCookies, sessionMaxAgeSeconds: config.sessionMaxAgeSeconds }));
  api.use(createScrobbleRoutes({ lastfm, logger, secureCookies }));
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
