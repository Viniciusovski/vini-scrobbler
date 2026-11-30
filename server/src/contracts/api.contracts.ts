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

export interface TrackInfoDto {
  readonly artist: string;
  readonly track: string;
  readonly album: string | null;
  readonly albumArtist: string | null;
  readonly durationSeconds: number | null;
  readonly imageUrl: string | null;
}

export interface TrackSuggestionDto {
  readonly artist: string;
  readonly track: string;
  readonly listeners: number | null;
  readonly imageUrl: string | null;
}

export interface ApiErrorDto {
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly lastfmCode: number | null;
    readonly retryable: boolean;
  };
}
