/**
 * Raw Spotify Web API payloads. Only the fields we consume are typed.
 *
 * Since the February 2026 Web API update, playlist objects expose their contents as `items`
 * (formerly `tracks`) and each playlist entry carries the media object in `item` (formerly
 * `track`). Both spellings are typed so the BFF works for Development Mode apps (new names)
 * and Extended Quota apps that may still receive the old ones.
 */

export interface SpImage {
  readonly url: string;
  readonly width?: number | null;
  readonly height?: number | null;
}

export interface SpTokenResponse {
  readonly access_token: string;
  readonly token_type: string;
  readonly scope?: string;
  readonly expires_in: number;
  /** Always present on the code exchange; only sometimes on refresh. */
  readonly refresh_token?: string;
}

export interface SpOAuthError {
  readonly error: string;
  readonly error_description?: string;
}

export interface SpApiErrorBody {
  readonly error: { readonly status: number; readonly message: string; readonly reason?: string };
}

export interface SpUser {
  readonly id: string;
  readonly display_name?: string | null;
  readonly images?: readonly SpImage[] | null;
  readonly external_urls?: { readonly spotify?: string };
}

export interface SpOwner {
  readonly id: string;
  readonly display_name?: string | null;
}

export interface SpCount {
  readonly total?: number;
}

export interface SpSimplifiedPlaylist {
  readonly id: string;
  readonly name: string;
  readonly description?: string | null;
  readonly images?: readonly SpImage[] | null;
  readonly owner: SpOwner;
  readonly collaborative?: boolean;
  readonly public?: boolean | null;
  readonly snapshot_id: string;
  readonly external_urls?: { readonly spotify?: string };
  readonly items?: SpCount | null;
  /** Deprecated alias of `items`. */
  readonly tracks?: SpCount | null;
}

export interface SpPaging<T> {
  readonly items: readonly T[];
  readonly total: number;
  readonly limit: number;
  readonly offset: number;
  readonly next: string | null;
}

export interface SpArtist {
  readonly name: string;
}

export interface SpAlbum {
  readonly name?: string | null;
  readonly images?: readonly SpImage[] | null;
  readonly artists?: readonly SpArtist[] | null;
}

export interface SpTrack {
  readonly type: 'track';
  readonly id: string | null;
  readonly name: string;
  readonly duration_ms: number;
  readonly explicit?: boolean;
  readonly is_local?: boolean;
  readonly artists: readonly SpArtist[];
  readonly album?: SpAlbum | null;
}

export interface SpEpisode {
  readonly type: 'episode';
  readonly id: string;
  readonly name: string;
  readonly duration_ms: number;
}

export interface SpPlaylistEntry {
  readonly is_local?: boolean;
  readonly item?: SpTrack | SpEpisode | null;
  /** Deprecated alias of `item`. */
  readonly track?: SpTrack | SpEpisode | null;
}
