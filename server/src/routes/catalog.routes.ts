import { Router } from 'express';
import type { DeezerClient } from '../catalog/deezer.client.js';
import { asyncHandler, requireSession } from '../http/middleware.js';
import { ValidationError, parseQueryText } from '../http/validation.js';

export interface CatalogRoutesDeps {
  readonly deezer: DeezerClient;
}

/** Deezer ids are positive integers. */
function parseId(value: unknown): string {
  const id = String(value ?? '');
  if (!/^\d{1,15}$/.test(id)) throw new ValidationError('Identificador inválido');
  return id;
}

function parseInteger(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(parsed) ? Math.min(Math.max(min, parsed), max) : fallback;
}

/** Album scrobbler catalogue: artists, discographies, album search and track lists. */
export function createCatalogRoutes(deps: CatalogRoutesDeps): Router {
  const router = Router();
  const cache = (res: Parameters<Parameters<typeof router.get>[1]>[1], seconds: number): void => {
    res.setHeader('Cache-Control', `private, max-age=${seconds}`);
  };

  router.get(
    '/artists',
    requireSession,
    asyncHandler(async (req, res) => {
      cache(res, 600);
      res.json(await deps.deezer.searchArtists(parseQueryText(req.query['q'], 'q'), parseInteger(req.query['limit'], 12, 1, 25)));
    }),
  );

  router.get(
    '/artists/:id/albums',
    requireSession,
    asyncHandler(async (req, res) => {
      cache(res, 600);
      res.json(
        await deps.deezer.getArtistAlbums(
          parseId(req.params['id']),
          parseInteger(req.query['index'], 0, 0, 10_000),
          parseInteger(req.query['limit'], 50, 1, 100),
        ),
      );
    }),
  );

  router.get(
    '/albums',
    requireSession,
    asyncHandler(async (req, res) => {
      cache(res, 600);
      res.json(await deps.deezer.searchAlbums(parseQueryText(req.query['q'], 'q'), parseInteger(req.query['limit'], 24, 1, 50)));
    }),
  );

  router.get(
    '/albums/:id',
    requireSession,
    asyncHandler(async (req, res) => {
      cache(res, 3600);
      res.json(await deps.deezer.getAlbum(parseId(req.params['id'])));
    }),
  );

  return router;
}
