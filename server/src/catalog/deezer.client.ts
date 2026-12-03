import type { AlbumDetailsDto, AlbumPageDto, AlbumSummaryDto, AlbumTrackDto, ArtistDto, TrackInfoDto, TrackSuggestionDto } from '../contracts/api.contracts.js';
import { RateLimiter } from '../lastfm/rate-limiter.js';
import type { Logger } from '../logging/logger.js';

/** Raw Deezer payloads (only consumed fields). */
interface DzTrack {
  readonly title: string;
  readonly title_short?: string;
  readonly duration?: number;
  readonly track_position?: number;
  readonly disk_number?: number;
  readonly artist?: { readonly name?: string };
  readonly album?: { readonly title?: string; readonly cover_medium?: string; readonly cover_big?: string };
}

interface DzArtist {
  readonly id: number;
  readonly name: string;
  readonly picture_medium?: string;
  readonly nb_album?: number;
  readonly nb_fan?: number;
}

interface DzAlbum {
  readonly id: number;
  readonly title: string;
  readonly cover_medium?: string;
  readonly cover_big?: string;
  readonly release_date?: string;
  readonly record_type?: string;
  readonly nb_tracks?: number;
  readonly duration?: number;
  readonly link?: string;
  readonly artist?: { readonly name?: string };
}

interface DzList<T> {
  readonly data?: readonly T[];
  readonly total?: number;
  readonly next?: string;
}

interface DzError {
  /** Deezer reports errors (quota, not found...) with HTTP 200 and this body. */
  readonly error?: { readonly type?: string; readonly message?: string; readonly code?: number };
}

/** Deezer error code for "no data" (unknown id). */
const DZ_NOT_FOUND = 800;
const MAX_ALBUM_TRACKS = 1_000;

export class CatalogUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CatalogUnavailableError';
  }
}

export class CatalogNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CatalogNotFoundError';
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

function mapArtist(artist: DzArtist): ArtistDto {
  return {
    id: String(artist.id),
    name: artist.name,
    imageUrl: artist.picture_medium ?? null,
    albumCount: artist.nb_album ?? null,
    fans: artist.nb_fan ?? null,
  };
}

function mapAlbum(album: DzAlbum, fallbackArtist: string | null = null): AlbumSummaryDto {
  return {
    id: String(album.id),
    title: album.title.trim(),
    artist: album.artist?.name?.trim() || fallbackArtist || '',
    imageUrl: album.cover_medium ?? null,
    releaseDate: album.release_date || null,
    recordType: album.record_type ?? 'album',
    trackCount: album.nb_tracks ?? null,
  };
}

/**
 * Public Deezer catalogue (no key, no user data besides the typed search text).
 * Used for track autocomplete/metadata (Last.fm reads require Pro since 2026) and for the album
 * scrobbler: artist search, discographies, album search and album track lists.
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
    const tracks = await this.searchTrackData(query, limit);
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
    const results = await this.searchTrackData(`${artist} ${track}`, 10);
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

  async searchArtists(query: string, limit: number): Promise<ArtistDto[]> {
    const page = await this.get<DzList<DzArtist>>('/search/artist', { q: query, limit: clamp(limit, 1, 25) });
    return (page.data ?? []).map(mapArtist);
  }

  /** One page of an artist's releases, newest first (Deezer order). */
  async getArtistAlbums(artistId: string, index: number, limit: number): Promise<AlbumPageDto> {
    const page = await this.get<DzList<DzAlbum>>(`/artist/${artistId}/albums`, { index, limit: clamp(limit, 1, 100) });
    const items = (page.data ?? []).map((album) => mapAlbum(album));
    const total = page.total ?? items.length;
    return { items, total, nextIndex: page.next && index + items.length < total ? index + items.length : null };
  }

  async searchAlbums(query: string, limit: number): Promise<AlbumSummaryDto[]> {
    const page = await this.get<DzList<DzAlbum>>('/search/album', { q: query, limit: clamp(limit, 1, 50) });
    return (page.data ?? []).map((album) => mapAlbum(album));
  }

  /** Album metadata plus every track (the album endpoint embeds only the first 25). */
  async getAlbum(albumId: string): Promise<AlbumDetailsDto> {
    const album = await this.get<DzAlbum>(`/album/${albumId}`, {});
    const tracks: DzTrack[] = [];
    for (let index = 0; index < MAX_ALBUM_TRACKS;) {
      const page = await this.get<DzList<DzTrack>>(`/album/${albumId}/tracks`, { index, limit: 100 });
      const data = page.data ?? [];
      tracks.push(...data);
      if (!page.next || data.length === 0) break;
      index += data.length;
    }
    const albumArtist = album.artist?.name?.trim() || '';
    const summary = mapAlbum(album, albumArtist);
    return {
      ...summary,
      imageUrl: album.cover_big ?? album.cover_medium ?? null,
      durationSeconds: album.duration ?? null,
      externalUrl: album.link ?? null,
      tracks: tracks
        .filter((track) => track.title && (track.duration ?? 0) > 0)
        .map((track, position): AlbumTrackDto => ({
          position,
          number: track.track_position ?? position + 1,
          disc: track.disk_number ?? 1,
          title: (track.title_short ?? track.title).trim(),
          artist: track.artist?.name?.trim() || albumArtist,
          durationSeconds: track.duration ?? 0,
        })),
    };
  }

  private searchTrackData(query: string, limit: number): Promise<readonly DzTrack[]> {
    return this.get<DzList<DzTrack>>('/search/track', { q: query, limit: clamp(limit, 1, 25) }).then((page) => page.data ?? []);
  }

  private async get<T>(path: string, params: Readonly<Record<string, string | number>>): Promise<T> {
    const url = new URL(`${this.apiRoot}${path}`);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));

    let response: Response;
    try {
      response = await this.rateLimiter.schedule(() =>
        this.fetchFn(url, {
          headers: { Accept: 'application/json', 'User-Agent': 'vini_scrobbler/1.2' },
          signal: AbortSignal.timeout(this.options.requestTimeoutMs),
        }),
      );
    } catch {
      throw new CatalogUnavailableError('Não foi possível contatar o catálogo de músicas.');
    }
    const body = (await response.json().catch(() => null)) as (T & DzError) | null;
    if (body?.error?.code === DZ_NOT_FOUND || response.status === 404) throw new CatalogNotFoundError('Não encontrado no catálogo.');
    if (!response.ok || !body || body.error) {
      this.options.logger.warn('deezer.error', { path, status: response.status, type: body?.error?.type ?? null, code: body?.error?.code ?? null });
      throw new CatalogUnavailableError('O catálogo de músicas está temporariamente indisponível.');
    }
    return body;
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(min, Math.trunc(value) || min), max);
}
