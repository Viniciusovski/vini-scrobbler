/**
 * A list of tracks scrobbled together (a Spotify playlist, an album...). Feature models such as
 * `PlaylistTrack` or `AlbumTrack` satisfy this shape, so planning, selection and submission are
 * shared by every "scrobble a list of tracks" use case.
 */
export interface PlannableTrack {
  /** 0-based position in the list (stable key for selection). */
  readonly position: number;
  readonly name: string;
  /** Main artist first. */
  readonly artists: readonly string[];
  readonly album: string | null;
  readonly albumArtist: string | null;
  readonly durationMs: number;
}

/** Extra display fields used by the track picker. */
export interface PickableTrack extends PlannableTrack {
  readonly imageUrl?: string | null;
  readonly explicit?: boolean;
  readonly isLocal?: boolean;
  /** Optional prefix shown before the name (e.g. "1-03" for disc 1, track 3). */
  readonly label?: string | null;
}

/** How the scrobble timeline is anchored. */
export type TimingMode = 'end-now' | 'end-at' | 'start-at';

export interface TrackListOptions {
  readonly repetitions: number;
  readonly mode: TimingMode;
  /** Used by `end-at` / `start-at`. */
  readonly anchor: Date | null;
  /** Silence between consecutive plays, in seconds. */
  readonly gapSeconds: number;
}

/** Shows the main artist only: Last.fm matches "Artist" exactly, "A, B" would be a new artist. */
export function primaryArtist(track: Pick<PlannableTrack, 'artists'>): string {
  return track.artists[0] ?? '';
}
