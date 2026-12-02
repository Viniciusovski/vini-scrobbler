import { Router } from 'express';
import { serializeCookie } from '../http/cookies.js';
import { SESSION_COOKIE, asyncHandler, requireSession } from '../http/middleware.js';
import { parseQueryText, parseScrobbleBatch } from '../http/validation.js';
import { LastFmApiError } from '../lastfm/lastfm-error.js';
import type { LastFmService } from '../lastfm/lastfm.service.js';
import type { Logger } from '../logging/logger.js';
import type { TrackCatalogService } from '../catalog/track-catalog.service.js';

export interface ScrobbleRoutesDeps {
  readonly lastfm: LastFmService;
  readonly catalog: TrackCatalogService;
  readonly logger: Logger;
  readonly secureCookies: boolean;
}

export function createScrobbleRoutes(deps: ScrobbleRoutesDeps): Router {
  const router = Router();

  /** Submits up to 50 scrobbles in a single signed track.scrobble call. */
  router.post(
    '/scrobbles',
    requireSession,
    asyncHandler(async (req, res) => {
      const scrobbles = parseScrobbleBatch(req.body);
      try {
        const result = await deps.lastfm.scrobble(req.session!.sk, scrobbles);
        deps.logger.info('scrobble.batch', { user: req.session!.name, sent: scrobbles.length, accepted: result.accepted, ignored: result.ignored });
        res.json(result);
      } catch (error) {
        // The user revoked the app on last.fm: drop the dead session so the SPA re-authenticates.
        if (error instanceof LastFmApiError && error.kind === 'auth') {
          res.setHeader('Set-Cookie', serializeCookie(SESSION_COOKIE, '', { httpOnly: true, secure: deps.secureCookies, sameSite: 'Lax', maxAgeSeconds: 0 }));
        }
        throw error;
      }
    }),
  );

  /** The signed-in user's Last.fm listening history (newest first). Needs Last.fm Pro since 2026. */
  router.get(
    '/scrobbles/recent',
    requireSession,
    asyncHandler(async (req, res) => {
      const page = Math.min(1000, Math.max(1, Number.parseInt(String(req.query['page'] ?? '1'), 10) || 1));
      const limit = Math.min(200, Math.max(1, Number.parseInt(String(req.query['limit'] ?? '50'), 10) || 50));
      res.setHeader('Cache-Control', 'private, no-cache');
      res.json(await deps.lastfm.getRecentTracks(req.session!.name, page, limit));
    }),
  );

  router.get(
    '/tracks/info',
    requireSession,
    asyncHandler(async (req, res) => {
      const info = await deps.catalog.getTrackInfo(parseQueryText(req.query['artist'], 'artist'), parseQueryText(req.query['track'], 'track'));
      res.setHeader('Cache-Control', 'private, max-age=3600');
      if (!info) {
        res.status(404).json({ error: { code: 'track_not_found', message: 'Faixa não encontrada no catálogo', lastfmCode: null, retryable: false } });
        return;
      }
      res.json(info);
    }),
  );

  router.get(
    '/tracks/search',
    requireSession,
    asyncHandler(async (req, res) => {
      const limit = Math.min(20, Math.max(1, Number.parseInt(String(req.query['limit'] ?? '8'), 10) || 8));
      res.setHeader('Cache-Control', 'private, max-age=600');
      res.json(await deps.catalog.searchTracks(parseQueryText(req.query['q'], 'q'), limit));
    }),
  );

  return router;
}
