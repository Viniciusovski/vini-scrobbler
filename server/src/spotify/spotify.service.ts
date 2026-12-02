import type { SpotifyPlaylistDetailsDto, SpotifyPlaylistPageDto, SpotifyProfileDto } from '../contracts/api.contracts.js';
import type { SpotifyApiClient } from './spotify-api.client.js';
import { SpotifyApiError } from './spotify-error.js';
import { buildPlaylistDetails, mapEntries, mapPlaylistPage, mapProfile, type MappedEntries } from './spotify.mapper.js';
import type { SpPaging, SpPlaylistEntry, SpSimplifiedPlaylist, SpUser } from './spotify.types.js';

/**
 * No business limit on playlist size: every item is read. This is only a safety ceiling against a
 * runaway pagination loop, far above real playlists (Spotify caps them around 10,000 items).
 */
export const PLAYLIST_ITEM_LIMIT = 20_000;
/** Spotify maximum page size for playlist lists and playlist items. */
export const SPOTIFY_PAGE_SIZE = 50;

/** Spotify ids are 22-character base-62 strings. */
const PLAYLIST_ID = /^[A-Za-z0-9]{22}$/;

const MEDIA_FIELDS = 'type,id,name,duration_ms,explicit,is_local,artists(name),album(name,images,artists(name))';
/** `fields` keeps payloads small; both the current (`item`) and the deprecated (`track`) names are requested. */
const ITEM_FIELDS = `items(is_local,item(${MEDIA_FIELDS}),track(${MEDIA_FIELDS})),total,limit,offset,next`;
const PLAYLIST_FIELDS = 'id,name,description,images,owner(id,display_name),collaborative,public,snapshot_id,external_urls,items(total),tracks(total)';

export function isPlaylistId(value: unknown): value is string {
  return typeof value === 'string' && PLAYLIST_ID.test(value);
}

/** Use cases over the Spotify Web API (read-only). Stateless: tokens are passed per call. */
export class SpotifyService {
  constructor(
    private readonly client: SpotifyApiClient,
    private readonly itemLimit: number = PLAYLIST_ITEM_LIMIT,
  ) {}

  async getProfile(accessToken: string): Promise<SpotifyProfileDto> {
    return mapProfile(await this.client.get<SpUser>('/me', accessToken));
  }

  /** One page of the playlists the user owns or follows (`GET /me/playlists`, max 50 per page). */
  async listPlaylists(accessToken: string, currentUserId: string, offset: number, limit: number): Promise<SpotifyPlaylistPageDto> {
    const page = await this.client.get<SpPaging<SpSimplifiedPlaylist | null>>('/me/playlists', accessToken, {
      offset,
      limit: Math.min(Math.max(1, limit), SPOTIFY_PAGE_SIZE),
    });
    return mapPlaylistPage(page, currentUserId);
  }

  /**
   * Playlist metadata plus all of its items, paginated 50 at a time (Spotify's maximum page size).
   * Spotify only exposes the items of playlists the user owns or collaborates on (403 otherwise
   * for Development Mode apps), which is translated into a dedicated, explanatory error.
   */
  async getPlaylist(accessToken: string, playlistId: string): Promise<SpotifyPlaylistDetailsDto> {
    if (!isPlaylistId(playlistId)) throw new SpotifyApiError('validation', 'Identificador de playlist inválido.');

    const playlist = await this.client
      .get<SpSimplifiedPlaylist>(`/playlists/${playlistId}`, accessToken, { fields: PLAYLIST_FIELDS })
      .catch((error: unknown) => {
        throw this.translateNotFound(error);
      });

    const tracks: MappedEntries['tracks'] = [];
    let episodes = 0;
    let unavailable = 0;
    let total = playlist.items?.total ?? playlist.tracks?.total ?? 0;
    let offset = 0;
    try {
      while (offset < this.itemLimit) {
        const limit = Math.min(SPOTIFY_PAGE_SIZE, this.itemLimit - offset);
        const page = await this.client.get<SpPaging<SpPlaylistEntry | null>>(`/playlists/${playlistId}/items`, accessToken, {
          offset,
          limit,
          fields: ITEM_FIELDS,
          additional_types: 'track',
        });
        total = page.total;
        const mapped = mapEntries(page.items, offset);
        tracks.push(...mapped.tracks);
        episodes += mapped.episodes;
        unavailable += mapped.unavailable;
        if (!page.next || page.items.length === 0) break;
        offset += page.items.length;
      }
    } catch (error) {
      if (error instanceof SpotifyApiError && error.kind === 'forbidden') {
        throw new SpotifyApiError(
          'playlist_forbidden',
          'O Spotify só libera as músicas de playlists que você criou ou nas quais colabora. Copie as faixas para uma playlist sua e tente novamente.',
          error.options,
        );
      }
      throw this.translateNotFound(error);
    }

    return buildPlaylistDetails(playlist, total, { tracks, episodes, unavailable }, this.itemLimit);
  }

  private translateNotFound(error: unknown): unknown {
    if (error instanceof SpotifyApiError && error.kind === 'not_found') {
      return new SpotifyApiError('not_found', 'Playlist não encontrada. Confira o link ou se ela ainda existe no Spotify.', error.options);
    }
    return error;
  }
}
