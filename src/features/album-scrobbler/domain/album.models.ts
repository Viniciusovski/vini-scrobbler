import type { PickableTrack } from '@features/scrobbler/domain/track-list.models';

/** Catalogue data as exposed by the BFF (mirrors server/src/contracts/api.contracts.ts). */
export interface Artist {
  readonly id: string;
  readonly name: string;
  readonly imageUrl: string | null;
  readonly albumCount: number | null;
  readonly fans: number | null;
}

export interface AlbumSummary {
  readonly id: string;
  readonly title: string;
  readonly artist: string;
  readonly imageUrl: string | null;
  /** ISO date (yyyy-mm-dd). */
  readonly releaseDate: string | null;
  /** `album`, `single`, `ep` or `compile`. */
  readonly recordType: string;
  readonly trackCount: number | null;
}

export interface AlbumPage {
  readonly items: readonly AlbumSummary[];
  readonly total: number;
  readonly nextIndex: number | null;
}

export interface AlbumTrackInfo {
  readonly position: number;
  readonly number: number;
  readonly disc: number;
  readonly title: string;
  readonly artist: string;
  readonly durationSeconds: number;
}

export interface AlbumDetails extends AlbumSummary {
  readonly durationSeconds: number | null;
  readonly externalUrl: string | null;
  readonly tracks: readonly AlbumTrackInfo[];
}

/** An album track ready to be selected and planned like any other track list. */
export interface AlbumTrack extends PickableTrack {
  readonly number: number;
  readonly disc: number;
}

export type AlbumSearchMode = 'artist' | 'album';

export const RECORD_TYPE_LABELS: Readonly<Record<string, string>> = {
  album: 'Álbum',
  single: 'Single',
  ep: 'EP',
  compile: 'Coletânea',
};

export function recordTypeLabel(type: string): string {
  return RECORD_TYPE_LABELS[type] ?? 'Álbum';
}

/** Release year from an ISO date ("2023-04-14" → "2023"). */
export function releaseYear(date: string | null): string | null {
  return date && /^\d{4}/.test(date) ? date.slice(0, 4) : null;
}

/**
 * Album tracks as plannable tracks. The album artist is scrobbled as `albumArtist`, each track
 * keeps its own artist (features, compilations). Multi-disc albums are labelled "disc-track".
 */
export function toAlbumTracks(album: AlbumDetails): AlbumTrack[] {
  const multiDisc = new Set(album.tracks.map((t) => t.disc)).size > 1;
  return album.tracks.map((track) => ({
    position: track.position,
    number: track.number,
    disc: track.disc,
    label: multiDisc ? `${track.disc}-${String(track.number).padStart(2, '0')}` : String(track.number),
    name: track.title,
    artists: [track.artist || album.artist],
    album: album.title,
    albumArtist: album.artist || null,
    durationMs: track.durationSeconds * 1000,
    imageUrl: null,
  }));
}
