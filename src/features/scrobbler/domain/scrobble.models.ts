/**
 * How timestamps are laid out from the chosen date/time:
 *  - `forward`:  the date/time is when the FIRST play started; plays follow one another.
 *  - `backward`: the date/time is when the LAST play ended; plays are stacked before it
 *                (handy for "I just listened to this 5 times").
 */
export type DistributionMode = 'forward' | 'backward';

export interface ScrobblePlanRequest {
  readonly artist: string;
  readonly track: string;
  readonly album: string | null;
  readonly albumArtist: string | null;
  readonly anchor: Date;
  readonly quantity: number;
  readonly durationSeconds: number;
  /** Silence between plays. */
  readonly gapSeconds: number;
  readonly mode: DistributionMode;
}

export type ScrobbleStatus = 'pending' | 'sending' | 'accepted' | 'ignored' | 'failed';

/** One scrobble in the preview queue. Immutable: state changes create new objects. */
export interface ScrobbleItem {
  readonly id: string;
  readonly artist: string;
  readonly track: string;
  readonly album: string | null;
  readonly albumArtist: string | null;
  /** UNIX seconds (UTC) — when the play started. */
  readonly timestamp: number;
  readonly durationSeconds: number;
  readonly status: ScrobbleStatus;
  readonly message: string | null;
  /** Last.fm auto-corrected artist/track/album names. */
  readonly corrected: boolean;
}

export type PlanIssueCode =
  | 'future'
  | 'too-old'
  | 'quantity'
  | 'queue-full'
  | 'daily-limit'
  | 'overlap'
  | 'duplicate-timestamp'
  | 'empty-selection'
  | 'too-many-tracks'
  | 'repetitions'
  | 'short-tracks'
  | 'anchor';

export interface PlanIssue {
  readonly severity: 'error' | 'warning';
  readonly code: PlanIssueCode;
  readonly message: string;
}

export interface ScrobblePlan {
  readonly items: readonly ScrobbleItem[];
  readonly issues: readonly PlanIssue[];
  /** False when at least one issue is an error. */
  readonly valid: boolean;
}

/** Payload of a single scrobble sent to the BFF (mirrors server ScrobbleInputDto). */
export interface ScrobblePayload {
  readonly artist: string;
  readonly track: string;
  readonly album?: string;
  readonly albumArtist?: string;
  readonly timestamp: number;
  readonly duration?: number;
}

/** Last.fm ignoredMessage codes: 0 ok, 1 artist, 2 track, 3 too old, 4 too new, 5 daily limit. */
export type IgnoredCode = 0 | 1 | 2 | 3 | 4 | 5;

export const IGNORED_DAILY_LIMIT: IgnoredCode = 5;

export interface ScrobbleItemResult {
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

export interface ScrobbleBatchResult {
  readonly accepted: number;
  readonly ignored: number;
  readonly results: readonly ScrobbleItemResult[];
}

/** Catalogue that answered (Last.fm needs Pro for reads since 2026; Deezer is the fallback). */
export type CatalogSource = 'lastfm' | 'deezer';

export const CATALOG_LABELS: Readonly<Record<CatalogSource, string>> = { lastfm: 'Last.fm', deezer: 'Deezer' };

export interface TrackMetadata {
  readonly source: CatalogSource;
  readonly artist: string;
  readonly track: string;
  readonly album: string | null;
  readonly albumArtist: string | null;
  readonly durationSeconds: number | null;
  readonly imageUrl: string | null;
}

export interface TrackSuggestion {
  readonly source: CatalogSource;
  readonly artist: string;
  readonly track: string;
  readonly listeners: number | null;
  readonly imageUrl: string | null;
}

export function toPayload(item: ScrobbleItem): ScrobblePayload {
  return {
    artist: item.artist,
    track: item.track,
    timestamp: item.timestamp,
    duration: item.durationSeconds,
    ...(item.album ? { album: item.album } : {}),
    ...(item.albumArtist ? { albumArtist: item.albumArtist } : {}),
  };
}

/** One play from the user's Last.fm listening history (or, as a fallback, sent by this app). */
export interface RecentScrobble {
  readonly artist: string;
  readonly track: string;
  readonly album: string | null;
  /** UNIX seconds; `null` while the track is playing now. */
  readonly timestamp: number | null;
  readonly nowPlaying: boolean;
  readonly imageUrl: string | null;
  readonly url: string | null;
}

export interface RecentScrobblesPage {
  readonly items: readonly RecentScrobble[];
  readonly page: number;
  readonly totalPages: number;
  readonly total: number;
}

/** What "Copiar para o editor" puts in the scrobble form. */
export interface TrackDraft {
  readonly artist: string;
  readonly track: string;
  readonly album: string | null;
}
