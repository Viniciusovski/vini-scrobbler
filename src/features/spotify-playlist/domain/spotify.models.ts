/**
 * Spotify data as exposed by the BFF (mirrors server/src/contracts/api.contracts.ts).
 * No token ever reaches the browser: the BFF keeps them in an httpOnly encrypted cookie.
 */

export interface SpotifyProfile {
  readonly id: string;
  readonly displayName: string;
  readonly imageUrl: string | null;
  readonly profileUrl: string | null;
}

export interface SpotifyConnection {
  /** False when the server has no Spotify credentials (feature disabled). */
  readonly configured: boolean;
  readonly connected: boolean;
  readonly profile: SpotifyProfile | null;
  /** Redirect URI the server sends to Spotify; must be registered verbatim in the Dashboard. */
  readonly redirectUri: string | null;
}

export interface SpotifyOwner {
  readonly id: string;
  readonly displayName: string;
}

export interface PlaylistSummary {
  readonly id: string;
  readonly name: string;
  readonly imageUrl: string | null;
  readonly owner: SpotifyOwner;
  readonly trackCount: number | null;
  readonly isOwner: boolean;
  readonly collaborative: boolean;
  readonly public: boolean | null;
  readonly snapshotId: string;
}

export interface PlaylistPage {
  readonly items: readonly PlaylistSummary[];
  readonly total: number;
  readonly offset: number;
  readonly limit: number;
  readonly nextOffset: number | null;
}

export interface PlaylistTrack {
  /** 0-based position in the playlist (stable key for selection). */
  readonly position: number;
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

export interface PlaylistDetails {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  readonly imageUrl: string | null;
  readonly externalUrl: string | null;
  readonly owner: SpotifyOwner;
  readonly snapshotId: string;
  readonly totalItems: number;
  readonly tracks: readonly PlaylistTrack[];
  readonly itemLimit: number;
  readonly truncated: boolean;
  readonly skipped: { readonly episodes: number; readonly unavailable: number };
}

/** Reasons the BFF sends back on `/spotify?spotifyError=` after the OAuth callback. */
export type SpotifyCallbackError = 'denied' | 'state' | 'session' | 'not_configured' | 'not_allowlisted' | 'token' | 'upstream';

export const SPOTIFY_CALLBACK_MESSAGES: Readonly<Record<SpotifyCallbackError, string>> = {
  denied: 'A conexão com o Spotify não foi autorizada.',
  state: 'A tentativa de conexão expirou ou é inválida. Tente novamente.',
  session: 'Sua sessão do Last.fm expirou durante a conexão. Entre novamente e reconecte o Spotify.',
  not_configured: 'A integração com o Spotify não está configurada no servidor.',
  not_allowlisted:
    'O Spotify recusou sua conta: apps em modo de desenvolvimento só aceitam usuários cadastrados em "User Management" no Spotify Developer Dashboard.',
  token: 'O código de autorização do Spotify é inválido ou expirou. Tente novamente.',
  upstream: 'O Spotify não respondeu como esperado. Tente novamente em instantes.',
};

export function isSpotifyCallbackError(value: string | undefined | null): value is SpotifyCallbackError {
  return !!value && value in SPOTIFY_CALLBACK_MESSAGES;
}

/** How the scrobble timeline is anchored. */
export type PlaylistTimingMode = 'end-now' | 'end-at' | 'start-at';

export interface PlaylistScrobbleOptions {
  readonly repetitions: number;
  readonly mode: PlaylistTimingMode;
  /** Used by `end-at` / `start-at`. */
  readonly anchor: Date | null;
  /** Silence between consecutive plays, in seconds. */
  readonly gapSeconds: number;
}

/** Shows the main artist only: Last.fm matches "Artist" exactly, "A, B" would be a new artist. */
export function primaryArtist(track: Pick<PlaylistTrack, 'artists'>): string {
  return track.artists[0] ?? '';
}
