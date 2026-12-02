import type { TrackInfoDto, TrackSuggestionDto } from '../contracts/api.contracts.js';
import { RateLimiter } from '../lastfm/rate-limiter.js';
import type { Logger } from '../logging/logger.js';

/** Raw Deezer search payload (only consumed fields). */
interface DzTrack {
  readonly title: string;
  readonly title_short?: string;
  readonly duration?: number;
  readonly artist?: { readonly name?: string };
  readonly album?: { readonly title?: string; readonly cover_medium?: string; readonly cover_big?: string };
}

interface DzSearchResponse {
  readonly data?: readonly DzTrack[];
  /** Deezer reports errors (including quota) with HTTP 200 and this body. */
  readonly error?: { readonly type?: string; readonly message?: string; readonly code?: number };
}

export class CatalogUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CatalogUnavailableError';
  }
}

export interface DeezerClientOptions {
  readonly apiRoot?: string;
  readonly requestTimeoutMs: number;
  readonly logger: Logger;
  readonly fetchFn?: typeof fetch;
  /** Deezer allows 50 requests per 5 s per IP; stay well below. */
  readonly rateLimiter?: RateLimiter;
}

/** Lower-cases and drops decorations like "(Remastered 2021)" or "- Live" for matching. */
export function normalizeTitle(value: string): string {
  return value
    .toLocaleLowerCase('en')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s*[([].*?[)\]]\s*/g, ' ')
    .replace(/\s+-\s+.*$/, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * Public Deezer catalogue (no key, no user data besides the typed search text).
 * Used for autocomplete and track metadata (duration, album, cover) when Last.fm's read
 * methods are unavailable (they require a Last.fm Pro subscription since 2026).
 */
export class DeezerClient {
  private readonly apiRoot: string;
  private readonly fetchFn: typeof fetch;
  private readonly rateLimiter: RateLimiter;

  constructor(private readonly options: DeezerClientOptions) {
    this.apiRoot = (options.apiRoot ?? 'https://api.deezer.com').replace(/\/+$/, '');
    this.fetchFn = options.fetchFn ?? fetch;
    this.rateLimiter = options.rateLimiter ?? new RateLimiter(5);
  }

  async searchTracks(query: string, limit: number): Promise<TrackSuggestionDto[]> {
    const tracks = await this.search(query, limit);
    const seen = new Set<string>();
    const suggestions: TrackSuggestionDto[] = [];
    for (const track of tracks) {
      const artist = track.artist?.name?.trim();
      const title = (track.title_short ?? track.title).trim();
      const key = `${artist?.toLowerCase()}\u0000${title.toLowerCase()}`;
      if (!artist || !title || seen.has(key)) continue;
      seen.add(key);
      suggestions.push({ source: 'deezer', artist, track: title, listeners: null, imageUrl: track.album?.cover_medium ?? null });
    }
    return suggestions.slice(0, limit);
  }

  /** Best match for an exact artist + title, or `null` when Deezer has nothing close enough. */
  async getTrackInfo(artist: string, track: string): Promise<TrackInfoDto | null> {
    const results = await this.search(`${artist} ${track}`, 10);
    const wantedArtist = normalizeTitle(artist);
    const wantedTrack = normalizeTitle(track);
    const sameArtist = results.filter((r) => normalizeTitle(r.artist?.name ?? '') === wantedArtist);
    const exact = sameArtist.find((r) => normalizeTitle(r.title_short ?? r.title) === wantedTrack || normalizeTitle(r.title) === wantedTrack);
    const match = exact ?? sameArtist.find((r) => normalizeTitle(r.title).includes(wantedTrack));
    if (!match) return null;
    return {
      source: 'deezer',
      artist: match.artist?.name?.trim() || artist,
      track: (match.title_short ?? match.title).trim(),
      album: match.album?.title?.trim() || null,
      albumArtist: match.artist?.name?.trim() || null,
      durationSeconds: match.duration && match.duration > 0 ? match.duration : null,
      imageUrl: match.album?.cover_big ?? match.album?.cover_medium ?? null,
    };
  }

  private async search(query: string, limit: number): Promise<readonly DzTrack[]> {
    const url = new URL(`${this.apiRoot}/search/track`);
    url.searchParams.set('q', query);
    url.searchParams.set('limit', String(Math.min(Math.max(1, limit), 25)));

    let response: Response;
    try {
      response = await this.rateLimiter.schedule(() =>
        this.fetchFn(url, {
          headers: { Accept: 'application/json', 'User-Agent': 'vini_scrobbler/1.1' },
          signal: AbortSignal.timeout(this.options.requestTimeoutMs),
        }),
      );
    } catch {
      throw new CatalogUnavailableError('Não foi possível contatar o catálogo de músicas.');
    }
    const body = (await response.json().catch(() => null)) as DzSearchResponse | null;
    if (!response.ok || !body || body.error) {
      this.options.logger.warn('deezer.error', { status: response.status, type: body?.error?.type ?? null, code: body?.error?.code ?? null });
      throw new CatalogUnavailableError('O catálogo de músicas está temporariamente indisponível.');
    }
    return body.data ?? [];
  }
}
