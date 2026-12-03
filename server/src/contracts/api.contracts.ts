/**
 * Public contract between the BFF and the Angular client.
 * Mirrored on the frontend in `src/features/** /domain` models; keep both in sync.
 */

export interface SessionUserDto {
  readonly name: string;
  readonly realName: string | null;
  readonly profileUrl: string | null;
  readonly avatarUrl: string | null;
  readonly playCount: number | null;
}

export interface ScrobbleInputDto {
  readonly artist: string;
  readonly track: string;
  readonly album?: string;
  readonly albumArtist?: string;
  /** UNIX seconds, UTC. */
  readonly timestamp: number;
  /** Seconds. */
  readonly duration?: number;
}

/** Last.fm "ignoredMessage" codes. */
export type IgnoredCode = 0 | 1 | 2 | 3 | 4 | 5;

export interface ScrobbleResultDto {
  readonly index: number;
  readonly accepted: boolean;
  readonly ignoredCode: IgnoredCode;
  readonly ignoredMessage: string | null;
  readonly artist: string;
  readonly track: string;
  readonly album: string | null;
  readonly timestamp: number;
  readonly corrected: boolean;
}

export interface ScrobbleBatchResponseDto {
  readonly accepted: number;
  readonly ignored: number;
  readonly results: readonly ScrobbleResultDto[];
}

/** Catalogue that answered a lookup (Last.fm needs Pro for reads since 2026; Deezer is the fallback). */
export type CatalogSource = 'lastfm' | 'deezer';

export interface TrackInfoDto {
  readonly source: CatalogSource;
  readonly artist: string;
  readonly track: string;
  readonly album: string | null;
  readonly albumArtist: string | null;
  readonly durationSeconds: number | null;
  readonly imageUrl: string | null;
}

export interface TrackSuggestionDto {
  readonly source: CatalogSource;
  readonly artist: string;
  readonly track: string;
  readonly listeners: number | null;
  readonly imageUrl: string | null;
}

// ---------------------------------------------------------------------------------------------
// Album catalogue (Deezer): artist discographies and album search for the album scrobbler.
// ---------------------------------------------------------------------------------------------

export interface ArtistDto {
  readonly id: string;
  readonly name: string;
  readonly imageUrl: string | null;
  readonly albumCount: number | null;
  readonly fans: number | null;
}

/** Deezer record types: `album`, `single`, `ep`, `compile`. */
export interface AlbumSummaryDto {
  readonly id: string;
  readonly title: string;
  readonly artist: string;
  readonly imageUrl: string | null;
  /** ISO date (yyyy-mm-dd). */
  readonly releaseDate: string | null;
  readonly recordType: string;
  readonly trackCount: number | null;
}

export interface AlbumPageDto {
  readonly items: readonly AlbumSummaryDto[];
  readonly total: number;
  /** Index of the next page, or `null` on the last page. */
  readonly nextIndex: number | null;
}

export interface AlbumTrackDto {
  /** 0-based position in the album (stable key for selection). */
  readonly position: number;
  /** Track number on its disc. */
  readonly number: number;
  readonly disc: number;
  readonly title: string;
  readonly artist: string;
  readonly durationSeconds: number;
}

export interface AlbumDetailsDto extends AlbumSummaryDto {
  readonly durationSeconds: number | null;
  readonly externalUrl: string | null;
  readonly tracks: readonly AlbumTrackDto[];
}

/** One play from the user's Last.fm listening history (user.getRecentTracks). */
export interface RecentScrobbleDto {
  readonly artist: string;
  readonly track: string;
  readonly album: string | null;
  /** UNIX seconds; `null` for the track playing right now. */
  readonly timestamp: number | null;
  readonly nowPlaying: boolean;
  readonly imageUrl: string | null;
  readonly url: string | null;
}

export interface RecentScrobblesPageDto {
  readonly items: readonly RecentScrobbleDto[];
  readonly page: number;
  readonly totalPages: number;
  readonly total: number;
}

// ---------------------------------------------------------------------------------------------
// Spotify (read-only playlist access). Tokens never leave the BFF.
// ---------------------------------------------------------------------------------------------

export interface SpotifyProfileDto {
  readonly id: string;
  readonly displayName: string;
  readonly imageUrl: string | null;
  readonly profileUrl: string | null;
}

export interface SpotifyConnectionDto {
  /** False when the server has no Spotify credentials (feature disabled). */
  readonly configured: boolean;
  readonly connected: boolean;
  readonly profile: SpotifyProfileDto | null;
  /** Redirect URI the server sends to Spotify; it must be registered verbatim in the Dashboard. */
  readonly redirectUri: string | null;
}

export interface SpotifyOwnerDto {
  readonly id: string;
  readonly displayName: string;
}

export interface SpotifyPlaylistSummaryDto {
  readonly id: string;
  readonly name: string;
  readonly imageUrl: string | null;
  readonly owner: SpotifyOwnerDto;
  /** `null` when Spotify omits the count (playlists the user neither owns nor collaborates on). */
  readonly trackCount: number | null;
  readonly isOwner: boolean;
  readonly collaborative: boolean;
  readonly public: boolean | null;
  readonly snapshotId: string;
}

export interface SpotifyPlaylistPageDto {
  readonly items: readonly SpotifyPlaylistSummaryDto[];
  readonly total: number;
  readonly offset: number;
  readonly limit: number;
  /** Offset of the next page, or `null` on the last page. */
  readonly nextOffset: number | null;
}

export interface SpotifyTrackDto {
  /** 0-based position in the playlist. */
  readonly position: number;
  /** `null` for local files (they have no Spotify id). */
  readonly id: string | null;
  readonly name: string;
  readonly artists: readonly string[];
  readonly album: string | null;
  readonly albumArtist: string | null;
  readonly durationMs: number;
  readonly imageUrl: string | null;
  readonly isLocal: boolean;
  readonly explicit: boolean;
}

export interface SpotifyPlaylistDetailsDto {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  readonly imageUrl: string | null;
  readonly externalUrl: string | null;
  readonly owner: SpotifyOwnerDto;
  readonly snapshotId: string;
  /** Items in the playlist according to Spotify (tracks + episodes + unavailable). */
  readonly totalItems: number;
  /** Usable music tracks of the playlist. */
  readonly tracks: readonly SpotifyTrackDto[];
  /** Safety ceiling of items the BFF reads (not a business limit). */
  readonly itemLimit: number;
  /** True when the playlist has more items than `itemLimit`. */
  readonly truncated: boolean;
  readonly skipped: { readonly episodes: number; readonly unavailable: number };
}

export interface ApiErrorDto {
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly lastfmCode: number | null;
    readonly retryable: boolean;
  };
}
